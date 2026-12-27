"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { ScannerBar } from "@/components/ScannerBar";

interface PoItem {
  productId: string;
  sku: string;
  name: string;
  orderedQty: string;
  receivedQty: string;
  unitCost: string;
}

interface PurchaseOrder {
  id: string;
  po_no: string;
  status: string;
  supplier_name: string | null;
  items: PoItem[];
}

interface Location {
  id: string;
  code: string;
  name: string;
  type: string;
}

export default function ReceivePage() {
  const [pos, setPos] = useState<PurchaseOrder[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [selectedPoId, setSelectedPoId] = useState<string>("");
  const [locationId, setLocationId] = useState<string>("");
  const [recvQty, setRecvQty] = useState<Record<string, string>>({});
  const [lotCode, setLotCode] = useState<Record<string, string>>({});
  const [expiresAt, setExpiresAt] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const [poRes, locRes] = await Promise.all([
      fetch("/api/purchase-orders"),
      fetch("/api/locations"),
    ]);
    if (poRes.ok) {
      const d = await poRes.json();
      setPos(d.purchaseOrders || []);
    }
    if (locRes.ok) {
      const d = await locRes.json();
      const locs = (d.locations || []) as Location[];
      setLocations(locs);
      const storage = locs.find((l) => l.type === "STORAGE") || locs[0];
      if (storage && !locationId) setLocationId(String(storage.id));
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedPo = pos.find((p) => String(p.id) === selectedPoId);

  const handleScan = (raw: string) => {
    const poMatch = pos.find(
      (p) => `INV:PO:${p.po_no}`.toUpperCase() === raw.toUpperCase() || p.po_no.toUpperCase() === raw.toUpperCase()
    );
    if (poMatch) {
      setSelectedPoId(String(poMatch.id));
      setMsg(`Loaded PO ${poMatch.po_no}`);
      return;
    }
    setMsg(`Scanned: ${raw}`);
  };

  const handleReceive = async () => {
    if (!selectedPo || !locationId) return;
    const items = selectedPo.items
      .filter((it) => Number(recvQty[String(it.productId)] || 0) > 0)
      .map((it) => ({
        productId: String(it.productId),
        receivedQty: recvQty[String(it.productId)]!,
        unitCost: String(it.unitCost),
        lotCode: lotCode[String(it.productId)] || undefined,
        expiresAt: expiresAt[String(it.productId)] || undefined,
      }));
    if (items.length === 0) {
      setMsg("Enter at least one received quantity > 0.");
      return;
    }
    const res = await fetch(`/api/purchase-orders/${selectedPo.id}/receive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locationId, items }),
    });
    const d = await res.json();
    if (!res.ok) {
      setMsg(`Error: ${d.error}`);
      return;
    }
    setMsg(`PO ${selectedPo.po_no} updated to ${d.status}. WAC recalculated.`);
    setRecvQty({});
    await load();
  };

  return (
    <AppShell title="Purchasing & Receiving" subtitle="PO lookup, partial receipts, batch lots & automatic WAC updates">
      <div className="space-y-4">
        <ScannerBar onScan={handleScan} placeholder="Scan INV:PO:... barcode or SKU" />
        {msg && <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2 text-sm text-sky-900">{msg}</div>}

        <div className="grid lg:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2">
            <h2 className="text-sm font-bold text-slate-900">Purchase Orders</h2>
            {pos.length === 0 ? (
              <p className="text-xs text-slate-400">Sign in to view purchase orders.</p>
            ) : (
              pos.map((po) => (
                <button
                  key={po.id}
                  onClick={() => setSelectedPoId(String(po.id))}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    selectedPoId === String(po.id)
                      ? "border-sky-500 bg-sky-50"
                      : "border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold">{po.po_no}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold">
                      {po.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">{po.supplier_name || "Default Supplier"}</p>
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-2 rounded-2xl bg-white border border-slate-200 p-4 space-y-4">
            {!selectedPo ? (
              <p className="text-sm text-slate-400 py-8 text-center">Select or scan a Purchase Order to receive.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-bold">{selectedPo.po_no}</h2>
                    <p className="text-xs text-slate-500">Status: {selectedPo.status}</p>
                  </div>
                  <select
                    value={locationId}
                    onChange={(e) => setLocationId(e.target.value)}
                    className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  >
                    {locations
                      .filter((l) => l.type !== "IN_TRANSIT")
                      .map((l) => (
                        <option key={l.id} value={l.id}>
                          Receive into: {l.code} ({l.name})
                        </option>
                      ))}
                  </select>
                </div>

                <div className="space-y-3">
                  {selectedPo.items.map((item) => {
                    const pid = String(item.productId);
                    const rem = Number(item.orderedQty) - Number(item.receivedQty);
                    return (
                      <div key={pid} className="rounded-xl border border-slate-200 p-3 space-y-2">
                        <div className="flex justify-between text-sm">
                          <span className="font-semibold">{item.name}</span>
                          <span className="text-xs text-slate-500">
                            Ordered: {Number(item.orderedQty)} · Received: {Number(item.receivedQty)} · Remaining: {rem}
                          </span>
                        </div>
                        <div className="grid sm:grid-cols-3 gap-2">
                          <input
                            type="text"
                            placeholder="Receive qty"
                            value={recvQty[pid] || ""}
                            onChange={(e) => setRecvQty((p) => ({ ...p, [pid]: e.target.value }))}
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="text"
                            placeholder="Lot code (optional)"
                            value={lotCode[pid] || ""}
                            onChange={(e) => setLotCode((p) => ({ ...p, [pid]: e.target.value }))}
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <input
                            type="date"
                            value={expiresAt[pid] || ""}
                            onChange={(e) => setExpiresAt((p) => ({ ...p, [pid]: e.target.value }))}
                            className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <button
                  onClick={handleReceive}
                  className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  Confirm Receipt &amp; Update WAC
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
