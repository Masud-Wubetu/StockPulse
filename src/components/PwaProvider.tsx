"use client";

import React, { useEffect, useState } from "react";
import { requestPersistentStorage } from "@/lib/db/dexie";
import { getPendingOutboxCount, runSyncCycle, startSyncLoop } from "@/lib/sync/engine";

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const [updateWaiting, setUpdateWaiting] = useState<ServiceWorker | null>(null);
  const [showSafariWarning, setShowSafariWarning] = useState(false);

  useEffect(() => {
    // 1. Register Service Worker with skipWaiting: false update banner (SRS Section 4.1)
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/" })
        .then((reg) => {
          if (reg.waiting) {
            setUpdateWaiting(reg.waiting);
          }
          reg.addEventListener("updatefound", () => {
            const nw = reg.installing;
            if (!nw) return;
            nw.addEventListener("statechange", () => {
              if (nw.state === "installed" && navigator.serviceWorker.controller) {
                setUpdateWaiting(nw);
              }
            });
          });
        })
        .catch(() => {});
    }

    // 2. Request persistent storage (NFR-07) & warn non-installed iOS Safari tabs
    requestPersistentStorage();
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (isIos && !isStandalone) {
      setShowSafariWarning(true);
    }

    // 3. Start hybrid sync engine loop (FR-SYN-01)
    const stop = startSyncLoop(() => {
      window.dispatchEvent(new CustomEvent("stockpulse:sync-updated"));
    });
    return stop;
  }, []);

  const handleReloadUpdate = () => {
    if (updateWaiting) {
      updateWaiting.postMessage({ type: "SKIP_WAITING" });
      window.location.reload();
    }
  };

  return (
    <>
      {updateWaiting && (
        <div className="no-print sticky top-0 z-50 flex items-center justify-between bg-sky-700 px-4 py-2 text-sm text-white shadow">
          <span>Update ready — reload after checkout</span>
          <button
            onClick={handleReloadUpdate}
            className="rounded-md bg-white px-3 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-50"
          >
            Reload now
          </button>
        </div>
      )}
      {showSafariWarning && (
        <div className="no-print flex items-center justify-between bg-amber-100 px-4 py-2 text-xs text-amber-900 border-b border-amber-200">
          <span>
            Install to Home Screen on iOS to prevent Safari from clearing offline data after 7 days.
          </span>
          <button
            onClick={() => setShowSafariWarning(false)}
            className="ml-3 font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}
      {children}
    </>
  );
}

export function SyncTriggerButton({ onSynced }: { onSynced?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(0);

  useEffect(() => {
    const refresh = () => {
      getPendingOutboxCount().then(setPending).catch(() => {});
    };
    refresh();
    window.addEventListener("stockpulse:sync-updated", refresh);
    return () => window.removeEventListener("stockpulse:sync-updated", refresh);
  }, []);

  const handleClick = async () => {
    setBusy(true);
    try {
      await runSyncCycle();
      setPending(await getPendingOutboxCount());
      window.dispatchEvent(new CustomEvent("stockpulse:sync-updated"));
      onSynced?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={busy}
      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
      title={pending > 0 ? `${pending} unsent item(s) waiting to sync` : "All caught up"}
    >
      <span
        className={`h-2 w-2 rounded-full ${
          pending > 0 ? "bg-amber-500 animate-pulse" : "bg-emerald-500"
        }`}
      />
      {busy ? "Syncing…" : pending > 0 ? `Sync (${pending})` : "Up to date"}
    </button>
  );
}

