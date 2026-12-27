"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";

interface Location {
  id: string;
  code: string;
  name: string;
  type: string;
}

interface Product {
  id: string;
  sku: string;
  name: string;
}

interface Transfer {
  id: string;
  transfer_no: string;
  status: string;
  from_code: string;
  to_code: string;
  items: Array<{ productId: string; sku: string; name: string; dispatchedQty: string; receivedQty: string }>;
}

export default function TransferPage() {
  const [locations, setLocations] = useState<Location[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);

  const [fromLocationId, setFromLocationId] = useState("");
  const [toLocationId, setToLocationId] = useState("");
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("10");
  const [recvMap, setRecvMap] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const [lRes, pRes, tRes] = await Promise.all([
      fetch("/api/locations"),
      fetch("/api/products"),
      fetch("/api/transfers"),
    ]);
    if (lRes.ok) {
      const d = await lRes.json();
      const locs = ((d.locations || []) as Location[]).filter((l) => l.type !== "IN_TRANSIT");
      setLocations(locs);
      const storage = locs.find((l) => l.type === "STORAGE") || locs[0];
      const floor = locs.find((l) => l.type === "SHOP_FLOOR") || locs[1] || locs[0];
      if (storage && !fromLocationId) setFromLocationId(String(storage.id));
      if (floor && !toLocationId) setToLocationId(String(floor.id));
    }
    if (pRes.ok) {
      const d = await pRes.json();
      setProducts(d.products || []);
      if (d.products?.length && !productId) setProductId(String(d.products[0].id));
    }
    if (tRes.ok) {
      const d = await tRes.json();
      setTransfers(d.transfers || []);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/transfers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fromLocationId,
        toLocationId,
        items: [{ productId, qty }],
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      setMsg(`Error: ${d.error}`);
      return;
    }
    setMsg(`Dispatched ${d.transfer.transfer_no} into IN_TRANSIT (${d.qrPayload})`);
    await load();
  };

  const handleConfirm = async (t: Transfer) => {
    const items = t.items.map((it) => ({
      productId: String(it.productId),
      receivedQty: recvMap[`${t.id}:${it.productId}`] ?? String(it.dispatchedQty),
    }));
    const res = await fetch(`/api/transfers/${t.id}/receive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const d = await res.json();
    if (!res.ok) {
      setMsg(`Error: ${d.error}`);
      return;
    }
    setMsg(`Transfer ${t.transfer_no} marked ${d.status}.`);
    await load();
  };

  return (
    <AppShell title="Two-Step Transfers" subtitle="Dispatch TRANSFER_OUT → IN_TRANSIT → Confirm TRANSFER_IN">
      <div className="space-y-6">
        {msg && <div className="rounded-xl bg-violet-50 border border-violet-200 px-4 py-2 text-sm text-violet-900">{msg}</div>}

        <form onSubmit={handleDispatch} className="rounded-2xl bg-white border border-slate-200 p-4 grid sm:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">From Zone</label>
            <select value={fromLocationId} onChange={(e) => setFromLocationId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs">
              {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">To Zone</label>
            <select value={toLocationId} onChange={(e) => setToLocationId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs">
              {locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Product</label>
            <select value={productId} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs">
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Qty</label>
            <input type="text" value={qty} onChange={(e) => setQty(e.target.value)} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs" />
          </div>
          <button type="submit" className="rounded-xl bg-violet-600 py-2.5 px-4 text-xs font-bold text-white hover:bg-violet-700">
            Dispatch Transfer
          </button>
        </form>

        <div className="space-y-3">
          {transfers.map((t) => (
            <div key={t.id} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono text-sm font-bold">{t.transfer_no}</span>
                  <span className="ml-2 text-xs text-slate-500">{t.from_code} → IN_TRANSIT → {t.to_code}</span>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                  t.status === "DISPUTED"
                    ? "bg-rose-100 text-rose-700"
                    : t.status === "RECEIVED"
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-amber-100 text-amber-800"
                }`}>
                  {t.status}
                </span>
              </div>
              {t.items.map((it) => (
                <div key={it.productId} className="flex items-center justify-between gap-3 text-xs bg-slate-50 rounded-lg px-3 py-2">
                  <span>{it.name} (dispatched: {Number(it.dispatchedQty)})</span>
                  {t.status === "IN_TRANSIT" ? (
                    <input
                      type="text"
                      placeholder="Received qty"
                      value={recvMap[`${t.id}:${it.productId}`] ?? String(it.dispatchedQty)}
                      onChange={(e) => setRecvMap((p) => ({ ...p, [`${t.id}:${it.productId}`]: e.target.value }))}
                      className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-right"
                    />
                  ) : (
                    <span className="font-semibold">Received: {Number(it.receivedQty)}</span>
                  )}
                </div>
              ))}
              {t.status === "IN_TRANSIT" && (
                <button onClick={() => handleConfirm(t)} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700">
                  Confirm Receipt (TRANSFER_IN)
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
