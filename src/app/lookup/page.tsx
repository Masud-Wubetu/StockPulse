"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { ScannerBar } from "@/components/ScannerBar";
import { edgeDb, type EdgeProduct, type EdgeProductCode, type EdgeLocation, type EdgeBalance } from "@/lib/db/dexie";

export default function LookupPage() {
  const [products, setProducts] = useState<EdgeProduct[]>([]);
  const [codes, setCodes] = useState<EdgeProductCode[]>([]);
  const [locations, setLocations] = useState<EdgeLocation[]>([]);
  const [balances, setBalances] = useState<EdgeBalance[]>([]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const load = async () => {
      const [p, c, l, b] = await Promise.all([
        edgeDb.products.toArray(),
        edgeDb.productCodes.toArray(),
        edgeDb.locations.toArray(),
        edgeDb.balances.toArray(),
      ]);
      setProducts(p);
      setCodes(c);
      setLocations(l);
      setBalances(b);
    };
    load();
    window.addEventListener("stockpulse:sync-updated", load);
    return () => window.removeEventListener("stockpulse:sync-updated", load);
  }, []);

  const handleScan = (raw: string) => {
    const codeMatch = codes.find((c) => c.code.toUpperCase() === raw.toUpperCase());
    if (codeMatch) {
      const prod = products.find((p) => p.id === codeMatch.productId);
      if (prod) {
        setQuery(prod.sku);
        return;
      }
    }
    setQuery(raw);
  };

  const results = products.filter(
    (p) =>
      p.sku.toLowerCase().includes(query.toLowerCase()) ||
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      codes.some((c) => c.productId === p.id && c.code.toLowerCase().includes(query.toLowerCase()))
  );

  return (
    <AppShell title="Instant SKU Lookup" subtitle="Offline cached prices, multi-pack codes & zone balances">
      <div className="space-y-4">
        <ScannerBar onScan={handleScan} placeholder="Scan product/carton QR or EAN-13…" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search SKU, name, or barcode…"
          className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm"
        />

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {results.map((p) => {
            const pCodes = codes.filter((c) => c.productId === p.id);
            const pBals = balances.filter((b) => b.productId === p.id);
            return (
              <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-mono text-slate-400">{p.sku}</p>
                    <h3 className="text-sm font-bold text-slate-900">{p.name}</h3>
                    <p className="text-xs text-slate-500">{p.category} · {p.unit}</p>
                  </div>
                  <span className="text-lg font-bold text-sky-700">${p.sellPrice}</span>
                </div>

                <div className="space-y-1">
                  <p className="text-[11px] font-semibold uppercase text-slate-400">Stock by Zone</p>
                  {pBals.map((b) => {
                    const loc = locations.find((l) => l.id === b.locationId);
                    return (
                      <div key={b.locationId} className="flex justify-between text-xs bg-slate-50 rounded-lg px-2.5 py-1.5">
                        <span>{loc?.code || `Loc #${b.locationId}`}</span>
                        <span className="font-semibold">
                          {Number(b.onHand)} on hand ({Number(b.reserved)} rsv)
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="space-y-1">
                  <p className="text-[11px] font-semibold uppercase text-slate-400">Mapped Codes</p>
                  <div className="flex flex-wrap gap-1">
                    {pCodes.map((c) => (
                      <span key={c.code} className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-mono text-slate-700">
                        {c.code} (×{Number(c.packMultiplier)})
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </AppShell>
  );
}
