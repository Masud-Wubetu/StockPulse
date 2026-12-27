"use client";

import React, { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { AppShell } from "@/components/AppShell";

interface Movement {
  id: string;
  type: string;
  qty_delta: string;
  reference_type: string;
  reference_id: string;
  sku: string;
  product_name: string;
  location_code: string;
  actor_name: string;
  note: string | null;
  occurred_at: string;
}

export default function LedgerPage() {
  const [movements, setMovements] = useState<Movement[]>([]);
  const [typeFilter, setTypeFilter] = useState("");
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (typeFilter) params.set("type", typeFilter);
    if (q) params.set("q", q);
    const res = await fetch(`/api/ledger?${params.toString()}`);
    if (!res.ok) {
      setError("Sign in as Admin, Manager, or Storekeeper on /app to view the movement ledger.");
      return;
    }
    setError(null);
    const d = await res.json();
    setMovements(d.movements || []);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter]);

  return (
    <AppShell title="Immutable Movement Ledger" subtitle="INV-01 append-only stock audit trail with streaming CSV export">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter SKU, product, or reference…"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs flex-1 min-w-[200px]"
          />
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="">All types</option>
            <option value="RECEIPT">RECEIPT</option>
            <option value="SALE_DISPATCH">SALE_DISPATCH</option>
            <option value="TRANSFER_OUT">TRANSFER_OUT</option>
            <option value="TRANSFER_IN">TRANSFER_IN</option>
            <option value="ADJUSTMENT">ADJUSTMENT</option>
            <option value="DAMAGE">DAMAGE</option>
            <option value="RESERVE">RESERVE</option>
            <option value="RELEASE">RELEASE</option>
          </select>
          <button onClick={load} className="rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white">
            Filter
          </button>
          <a
            href="/api/reports/export?type=ledger"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> CSV
          </a>
        </div>

        {error && <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">{error}</div>}

        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5">Time</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5">SKU / Product</th>
                <th className="px-3 py-2.5">Zone</th>
                <th className="px-3 py-2.5 text-right">Delta</th>
                <th className="px-3 py-2.5">Reference</th>
                <th className="px-3 py-2.5">Actor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 whitespace-nowrap text-slate-500">
                    {new Date(m.occurred_at).toLocaleString()}
                  </td>
                  <td className="px-3 py-2">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold">
                      {m.type}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-mono text-slate-400 mr-1.5">{m.sku}</span>
                    {m.product_name}
                  </td>
                  <td className="px-3 py-2 font-mono">{m.location_code}</td>
                  <td className={`px-3 py-2 text-right font-mono font-bold ${Number(m.qty_delta) < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                    {Number(m.qty_delta) > 0 ? `+${Number(m.qty_delta)}` : Number(m.qty_delta)}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{m.reference_type}: {m.reference_id}</td>
                  <td className="px-3 py-2 text-slate-600">{m.actor_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
