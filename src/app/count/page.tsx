"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";

interface CountItem {
  productId: string;
  sku: string;
  name: string;
  countedQty?: string | null;
  systemQty?: string | null;
  variance?: string | null;
}

interface CycleCount {
  id: string;
  count_no: string;
  status: string;
  location_code: string;
  items: CountItem[];
}

interface Location {
  id: string;
  code: string;
  type: string;
}

export default function BlindCountPage() {
  const [counts, setCounts] = useState<CycleCount[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [locationId, setLocationId] = useState("");
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const [cRes, lRes] = await Promise.all([fetch("/api/counts"), fetch("/api/locations")]);
    if (cRes.ok) {
      const d = await cRes.json();
      setCounts(d.counts || []);
    }
    if (lRes.ok) {
      const d = await lRes.json();
      const locs = ((d.locations || []) as Location[]).filter((l) => l.type !== "IN_TRANSIT");
      setLocations(locs);
      if (locs.length && !locationId) setLocationId(String(locs[0]!.id));
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startCount = async () => {
    const res = await fetch("/api/counts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locationId }),
    });
    const d = await res.json();
    if (!res.ok) return setMsg(`Error: ${d.error}`);
    setMsg(`Created blind count ${d.count.count_no}. System quantities are withheld.`);
    await load();
  };

  const submitCount = async (cc: CycleCount) => {
    const items = cc.items.map((it) => ({
      productId: String(it.productId),
      countedQty: entries[`${cc.id}:${it.productId}`] ?? "0",
    }));
    const res = await fetch(`/api/counts/${cc.id}/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const d = await res.json();
    if (!res.ok) return setMsg(`Error: ${d.error}`);
    setMsg(`Submitted ${cc.count_no} for manager review.`);
    await load();
  };

  const approveCount = async (cc: CycleCount) => {
    const res = await fetch(`/api/counts/${cc.id}/approve`, { method: "POST" });
    const d = await res.json();
    if (!res.ok) return setMsg(`Error: ${d.error}`);
    setMsg(`Approved ${cc.count_no} — ADJUSTMENT movements posted.`);
    await load();
  };

  return (
    <AppShell title="Stock Count" subtitle="Enter what you count on the shelf — system totals stay hidden until submitted">
      <div className="space-y-4">
        {msg && <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2 text-sm text-amber-900">{msg}</div>}

        <div className="rounded-2xl bg-white border border-slate-200 p-4 flex flex-wrap items-center gap-3">
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
            {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
          </select>
          <button onClick={startCount} className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700">
            Start New Blind Count
          </button>
        </div>

        <div className="space-y-4">
          {counts.map((cc) => (
            <div key={cc.id} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono text-sm font-bold">{cc.count_no}</span>
                  <span className="ml-2 text-xs text-slate-500">Zone: {cc.location_code}</span>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold">{cc.status}</span>
              </div>

              <div className="space-y-2">
                {cc.items.map((it) => (
                  <div key={it.productId} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
                    <span>{it.sku} — {it.name}</span>
                    {cc.status === "OPEN" ? (
                      <input
                        type="text"
                        placeholder="Counted qty"
                        value={entries[`${cc.id}:${it.productId}`] ?? ""}
                        onChange={(e) => setEntries((p) => ({ ...p, [`${cc.id}:${it.productId}`]: e.target.value }))}
                        className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right"
                      />
                    ) : (
                      <span className="font-mono">
                        Counted: {it.countedQty}
                        {it.systemQty !== undefined && it.systemQty !== null ? ` · Sys: ${it.systemQty} · Var: ${it.variance}` : ""}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex gap-2">
                {cc.status === "OPEN" && (
                  <button onClick={() => submitCount(cc)} className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white">
                    Submit Blind Count
                  </button>
                )}
                {cc.status === "SUBMITTED" && (
                  <button onClick={() => approveCount(cc)} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white">
                    Approve &amp; Post Adjustments (Manager/Admin)
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}

