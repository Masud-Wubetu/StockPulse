"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";

interface DashboardData {
  kpis: {
    revenue30d: string;
    saleCount30d: number;
    grossProfit30d: string;
    expenses30d: string;
    stockValuation: string;
    openConflicts: number;
    totalCreditDue: string;
    debtorCount: number;
  };
  lowStock: Array<{ id: string; sku: string; name: string; reorder_pt: string; available: string; unit: string }>;
  devices: Array<{ device_id: string; label: string; last_synced_at: string | null; pending_queue: number; is_stale: boolean }>;
  expiringLots: Array<{ lot_code: string; expires_at: string; on_hand: string; sku: string; name: string }>;
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [digestMsg, setDigestMsg] = useState<string | null>(null);

  const load = async () => {
    const res = await fetch("/api/reports/dashboard");
    if (!res.ok) {
      setError("Sign in as Admin or Manager on /app to view owner KPIs.");
      return;
    }
    setError(null);
    setData(await res.json());
  };

  useEffect(() => {
    load();
  }, []);

  const triggerDigest = async () => {
    const res = await fetch("/api/cron/digest", { method: "POST" });
    if (!res.ok) {
      setDigestMsg("Failed to trigger digest (requires Admin/Manager session).");
      return;
    }
    const d = await res.json();
    setDigestMsg(`EOD Digest sent for ${d.digests.length} branch(es) at ${new Date(d.generatedAt).toLocaleTimeString()}.`);
  };

  return (
    <AppShell title="Remote Owner Dashboard" subtitle="Branch KPIs, gross profit (cost_snapshot), alerts & stale device monitor">
      <div className="space-y-6">
        {error && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900">
            {error}{" "}
            <Link href="/app" className="font-bold underline">Go to Shell</Link>
          </div>
        )}
        {digestMsg && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-2 text-sm text-emerald-800">
            {digestMsg}
          </div>
        )}

        {data && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <KpiCard label="30d Revenue" value={`$${Number(data.kpis.revenue30d).toFixed(2)}`} sub={`${data.kpis.saleCount30d} sales`} />
              <KpiCard label="30d Gross Profit" value={`$${Number(data.kpis.grossProfit30d).toFixed(2)}`} sub="Locked cost_snapshot" accent="text-emerald-700" />
              <KpiCard label="Stock Valuation (WAC)" value={`$${Number(data.kpis.stockValuation).toFixed(2)}`} sub={`30d Expenses: $${Number(data.kpis.expenses30d).toFixed(2)}`} />
              <KpiCard
                label="Open Conflicts"
                value={String(data.kpis.openConflicts)}
                sub={`Credit due: $${Number(data.kpis.totalCreditDue).toFixed(2)} (${data.kpis.debtorCount})`}
                accent={data.kpis.openConflicts > 0 ? "text-rose-600" : "text-slate-900"}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={triggerDigest}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                Send Low-Bandwidth EOD Digest Now
              </button>
              <a
                href="/api/reports/export?type=valuation"
                className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Export Stock Valuation CSV
              </a>
              <a
                href="/api/reports/export?type=sales"
                className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Export Sales CSV
              </a>
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Low-Stock / ROP Alerts ({data.lowStock.length})</h2>
                {data.lowStock.length === 0 ? (
                  <p className="text-xs text-slate-400">All SKUs are above reorder point.</p>
                ) : (
                  <div className="space-y-2">
                    {data.lowStock.map((item) => (
                      <div key={item.id} className="flex items-center justify-between rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs">
                        <div>
                          <span className="font-mono text-amber-700 mr-2">{item.sku}</span>
                          <span className="font-semibold text-slate-900">{item.name}</span>
                        </div>
                        <span className="font-bold text-amber-800">
                          {Number(item.available)} / ROP {Number(item.reorder_pt)} {item.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm space-y-3">
                <h2 className="text-sm font-bold text-slate-900">Edge Device Heartbeats</h2>
                <div className="space-y-2">
                  {data.devices.map((d) => (
                    <div key={d.device_id} className="flex items-center justify-between rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                      <div>
                        <p className="font-semibold text-slate-900">{d.label}</p>
                        <p className="font-mono text-[10px] text-slate-500">{d.device_id}</p>
                      </div>
                      <div className="text-right">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${d.is_stale ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"}`}>
                          {d.is_stale ? "STALE / OFFLINE" : "HEALTHY"}
                        </span>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          Queue: {d.pending_queue} · {d.last_synced_at ? new Date(d.last_synced_at).toLocaleString() : "Never"}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}

function KpiCard({
  label,
  value,
  sub,
  accent = "text-slate-900",
}: {
  label: string;
  value: string;
  sub: string;
  accent?: string;
}) {
  return (
    <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${accent}`}>{value}</p>
      <p className="mt-1 text-[11px] text-slate-400">{sub}</p>
    </div>
  );
}
