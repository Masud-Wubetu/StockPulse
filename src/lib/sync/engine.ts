"use client";

import { edgeDb, type EdgeOutboxEvent } from "@/lib/db/dexie";

export interface SyncStatusSnapshot {
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  conflictCount: number;
  lastSyncedAt: string | null;
  revoked: boolean;
  lastError: string | null;
}

const DEFAULT_META_KEY = "primary";
const BACKOFF_MS = [15_000, 30_000, 60_000, 120_000];

export async function getSyncMeta() {
  return edgeDb.syncMeta.get(DEFAULT_META_KEY);
}

export async function saveSyncMeta(meta: {
  deviceId: string;
  branchId: string;
  deviceToken?: string;
  pullCursor?: string | null;
  lastSyncedAt?: string | null;
}) {
  const existing = await edgeDb.syncMeta.get(DEFAULT_META_KEY);
  await edgeDb.syncMeta.put({
    key: DEFAULT_META_KEY,
    deviceId: meta.deviceId,
    branchId: meta.branchId,
    deviceToken: meta.deviceToken ?? existing?.deviceToken,
    pullCursor: meta.pullCursor !== undefined ? meta.pullCursor : existing?.pullCursor ?? null,
    lastSyncedAt: meta.lastSyncedAt !== undefined ? meta.lastSyncedAt : existing?.lastSyncedAt ?? null,
  });
}

export async function getPendingOutboxCount(): Promise<number> {
  return edgeDb.outbox.where("status").anyOf(["PENDING", "SYNCING", "FAILED"]).count();
}

/**
 * Outbox-guarded logout backup export (FR-AUTH-04, INV-08, TC-08).
 */
export async function exportOutboxBackupJson(): Promise<string> {
  const events = await edgeDb.outbox.toArray();
  const meta = await edgeDb.syncMeta.get(DEFAULT_META_KEY);
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      deviceId: meta?.deviceId ?? "unknown",
      branchId: meta?.branchId ?? "unknown",
      pendingCount: events.filter((e) => e.status === "PENDING").length,
      events,
    },
    null,
    2
  );
}

export async function runSyncCycle(): Promise<{
  ok: boolean;
  pushed: number;
  pulled: number;
  revoked?: boolean;
  error?: string;
}> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, pushed: 0, pulled: 0, error: "OFFLINE" };
  }

  const meta = await edgeDb.syncMeta.get(DEFAULT_META_KEY);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (meta?.deviceToken) {
    headers["X-Device-Token"] = meta.deviceToken;
  }

  let pushed = 0;
  let pulled = 0;

  // 1. Push pending outbox events FIFO (25-50 per batch per FR-SYN-02)
  if (meta?.deviceToken) {
    const pending: EdgeOutboxEvent[] = await edgeDb.outbox
      .where("status")
      .equals("PENDING")
      .sortBy("seq");

    if (pending.length > 0) {
      const batch = pending.slice(0, 50);
      const res = await fetch("/api/sync/push", {
        method: "POST",
        headers,
        body: JSON.stringify({
          deviceId: meta.deviceId,
          branchId: meta.branchId,
          pendingQueueCount: pending.length,
          events: batch.map((e) => ({
            idempotencyKey: e.idempotencyKey,
            eventType: e.eventType,
            actorId: e.actorId,
            occurredAt: e.occurredAt,
            payload: e.payload,
          })),
        }),
      });

      if (res.status === 401) {
        const body = await res.json().catch(() => ({}));
        if (body.error === "DEVICE_REVOKED") {
          return { ok: false, pushed: 0, pulled: 0, revoked: true, error: "DEVICE_REVOKED" };
        }
      }

      if (!res.ok) {
        for (const e of batch) {
          if (e.seq != null) {
            await edgeDb.outbox.update(e.seq, {
              retryCount: e.retryCount + 1,
              lastError: `HTTP_${res.status}`,
            });
          }
        }
        return { ok: false, pushed: 0, pulled: 0, error: `PUSH_FAILED_${res.status}` };
      }

      const data = (await res.json()) as {
        results: Array<{ idempotencyKey: string; status: string; errorCode: string | null }>;
      };

      for (const r of data.results) {
        const target = batch.find((b) => b.idempotencyKey === r.idempotencyKey);
        if (!target || target.seq == null) continue;
        if (r.status === "SYNCED" || r.status === "DUPLICATE") {
          await edgeDb.outbox.update(target.seq, { status: "SYNCED" });
          pushed++;
        } else if (r.status === "CONFLICT") {
          await edgeDb.outbox.update(target.seq, {
            status: "CONFLICT",
            lastError: r.errorCode ?? "CONFLICT",
          });
          pushed++;
        } else {
          await edgeDb.outbox.update(target.seq, {
            status: "FAILED",
            lastError: r.errorCode ?? "REJECTED",
          });
        }
      }
    }
  }

  // 2. Pull delta updates using composite cursor (FR-SYN-04)
  const branchParam = meta?.branchId ? `?branchId=${encodeURIComponent(meta.branchId)}` : "";
  const cursorParam = meta?.pullCursor
    ? `${branchParam ? "&" : "?"}cursor=${encodeURIComponent(meta.pullCursor)}`
    : "";
  const pullRes = await fetch(`/api/sync/pull${branchParam}${cursorParam}`, {
    method: "GET",
    headers,
  });

  if (pullRes.ok) {
    const pull = await pullRes.json();
    await edgeDb.transaction(
      "rw",
      [
        edgeDb.products,
        edgeDb.productCodes,
        edgeDb.locations,
        edgeDb.customers,
        edgeDb.balances,
        edgeDb.shiftRoster,
        edgeDb.syncMeta,
      ],
      async () => {
        if (pull.products?.length) {
          await edgeDb.products.bulkPut(pull.products);
          pulled += pull.products.length;
        }
        if (pull.productCodes?.length) {
          await edgeDb.productCodes.bulkPut(pull.productCodes);
        }
        if (pull.locations?.length) {
          await edgeDb.locations.bulkPut(pull.locations);
        }
        if (pull.customers?.length) {
          await edgeDb.customers.bulkPut(pull.customers);
        }
        if (pull.balances?.length) {
          await edgeDb.balances.bulkPut(pull.balances);
        }
        if (pull.shiftRosterHashes?.length) {
          await edgeDb.shiftRoster.bulkPut(pull.shiftRosterHashes);
        }
        const currentMeta = await edgeDb.syncMeta.get(DEFAULT_META_KEY);
        await edgeDb.syncMeta.put({
          key: DEFAULT_META_KEY,
          deviceId: currentMeta?.deviceId ?? "web-client",
          branchId: currentMeta?.branchId ?? "1",
          deviceToken: currentMeta?.deviceToken,
          pullCursor: pull.nextCursor ?? currentMeta?.pullCursor ?? null,
          lastSyncedAt: pull.serverTime ?? new Date().toISOString(),
        });
      }
    );
  }

  return { ok: true, pushed, pulled };
}

/**
 * Starts the hybrid background sync loop with exponential backoff (FR-SYN-01).
 */
export function startSyncLoop(onUpdate: () => void): () => void {
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const schedule = (ms: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      const res = await runSyncCycle().catch(() => ({ ok: false, pushed: 0, pulled: 0 }));
      onUpdate();
      if (res.ok) {
        attempt = 0;
      } else {
        attempt = Math.min(attempt + 1, BACKOFF_MS.length - 1);
        schedule(BACKOFF_MS[attempt]!);
      }
    }, ms);
  };

  const handleOnline = () => {
    attempt = 0;
    schedule(500);
  };
  const handleVisibility = () => {
    if (document.visibilityState === "visible" && navigator.onLine) {
      schedule(1000);
    }
  };

  window.addEventListener("online", handleOnline);
  document.addEventListener("visibilitychange", handleVisibility);

  // Initial sync on boot
  schedule(1200);

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    window.removeEventListener("online", handleOnline);
    document.removeEventListener("visibilitychange", handleVisibility);
  };
}
