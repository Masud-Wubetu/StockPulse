"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Trash2, Plus, Minus, Printer, CheckCircle2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ScannerBar } from "@/components/ScannerBar";
import {
  edgeDb,
  type EdgeProduct,
  type EdgeProductCode,
  type EdgeCustomer,
  type EdgeReceipt,
} from "@/lib/db/dexie";
import { addMoney, fromMilli, mulQtyMoney, subMoney, toCents, toMilli } from "@/lib/decimal";
import { parseScannedCode } from "@/lib/qr/grammar";
import { runSyncCycle } from "@/lib/sync/engine";

interface CartLine {
  product: EdgeProduct;
  qty: string;
  scannedCode?: string;
}

export default function PosPage() {
  const [products, setProducts] = useState<EdgeProduct[]>([]);
  const [codes, setCodes] = useState<EdgeProductCode[]>([]);
  const [customers, setCustomers] = useState<EdgeCustomer[]>([]);
  const [floorLocationId, setFloorLocationId] = useState<string>("1");
  const [floorBalances, setFloorBalances] = useState<Map<string, string>>(new Map());

  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("0.00");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "TRANSFER" | "CREDIT" | "SPLIT">("CASH");
  const [customerId, setCustomerId] = useState<string>("");
  const [splitCash, setSplitCash] = useState("0.00");
  const [splitTransfer, setSplitTransfer] = useState("0.00");
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [committing, setCommitting] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<EdgeReceipt | null>(null);

  const loadEdgeData = useCallback(async () => {
    const [prods, pcs, locs, custs, bals] = await Promise.all([
      edgeDb.products.toArray(),
      edgeDb.productCodes.toArray(),
      edgeDb.locations.toArray(),
      edgeDb.customers.toArray(),
      edgeDb.balances.toArray(),
    ]);
    setProducts(prods.filter((p) => p.isActive));
    setCodes(pcs);
    setCustomers(custs);
    const floor = locs.find((l) => l.type === "SHOP_FLOOR") || locs[0];
    if (floor) {
      setFloorLocationId(floor.id);
      const map = new Map<string, string>();
      for (const b of bals) {
        if (b.locationId === floor.id) {
          map.set(b.productId, b.onHand);
        }
      }
      setFloorBalances(map);
    }
  }, []);

  useEffect(() => {
    loadEdgeData();
    const h = () => loadEdgeData();
    window.addEventListener("stockpulse:sync-updated", h);
    return () => window.removeEventListener("stockpulse:sync-updated", h);
  }, [loadEdgeData]);

  // Cart scan non-deduction (FR-POS-02): never mutates stock_balances until Complete Sale!
  const addProductToCart = useCallback(
    (product: EdgeProduct, multiplier = "1.000", scannedCode?: string) => {
      setCart((prev) => {
        const idx = prev.findIndex((l) => l.product.id === product.id);
        if (idx >= 0) {
          const next = [...prev];
          const existing = next[idx]!;
          next[idx] = {
            ...existing,
            qty: fromMilli(toMilli(existing.qty) + toMilli(multiplier)),
          };
          return next;
        }
        return [...prev, { product, qty: multiplier, scannedCode }];
      });
    },
    []
  );

  const handleScan = useCallback(
    (raw: string) => {
      const parsed = parseScannedCode(raw);
      if (!parsed.valid) {
        setMessage({ kind: "err", text: `Unrecognized / invalid code: ${raw}` });
        return;
      }
      const matchCode = codes.find((c) => c.code.toUpperCase() === parsed.raw.toUpperCase());
      if (matchCode) {
        const prod = products.find((p) => p.id === matchCode.productId);
        if (prod) {
          addProductToCart(prod, matchCode.packMultiplier, matchCode.code);
          setMessage({
            kind: "ok",
            text: `Added ${matchCode.packMultiplier} × ${prod.name}`,
          });
          return;
        }
      }
      // Fallback: match by SKU
      const bySku = products.find(
        (p) =>
          p.sku.toUpperCase() === parsed.raw.toUpperCase() ||
          p.sku.toUpperCase() === parsed.identifier.toUpperCase()
      );
      if (bySku) {
        addProductToCart(bySku, "1.000", parsed.raw);
        setMessage({ kind: "ok", text: `Added 1 × ${bySku.name}` });
        return;
      }
      setMessage({ kind: "err", text: `Unrecognized code "${parsed.raw}" — ask Manager to map to SKU.` });
    },
    [codes, products, addProductToCart]
  );

  const updateQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) => {
          if (l.product.id !== productId) return l;
          const next = toMilli(l.qty) + BigInt(delta) * 1000n;
          return { ...l, qty: fromMilli(next > 0n ? next : 0n) };
        })
        .filter((l) => toMilli(l.qty) > 0n)
    );
  };

  const subtotal = cart.reduce(
    (acc, l) => addMoney(acc, mulQtyMoney(l.qty, l.product.sellPrice)),
    "0.00"
  );
  const total = subMoney(subtotal, discount || "0.00");

  const handleCompleteSale = async () => {
    if (committing) return;
    if (cart.length === 0) {
      setMessage({ kind: "err", text: "Cart is empty." });
      return;
    }
    if (toCents(total) <= 0n) {
      setMessage({ kind: "err", text: "Total must be greater than 0." });
      return;
    }
    if (paymentMethod === "CREDIT" && !customerId) {
      setMessage({ kind: "err", text: "Select a customer for CREDIT sale." });
      return;
    }

    setCommitting(true);
    setMessage(null);
    try {
      const meta = await edgeDb.syncMeta.get("primary");
      const seq = (await edgeDb.receipts.count()) + 1;
      const year = new Date().getFullYear();
      const devShort = (meta?.deviceId || "TAB01").slice(-5).toUpperCase();
      const receiptNo = `BR1-${devShort}-${year}-${String(seq).padStart(5, "0")}`;
      const idempotencyKey = crypto.randomUUID();
      const occurredAt = new Date().toISOString();

      const payments =
        paymentMethod === "SPLIT"
          ? [
              ...(toCents(splitCash || "0") > 0n ? [{ method: "CASH", amount: splitCash }] : []),
              ...(toCents(splitTransfer || "0") > 0n
                ? [{ method: "TRANSFER", amount: splitTransfer }]
                : []),
            ]
          : [{ method: paymentMethod, amount: total }];

      if (payments.length === 0) {
        setMessage({ kind: "err", text: "Enter split payment amounts." });
        return;
      }

      const receipt: EdgeReceipt = {
        receiptNo,
        soldAt: occurredAt,
        cashierName: "Active Cashier",
        paymentMethod,
        items: cart.map((l) => ({
          name: l.product.name,
          sku: l.product.sku,
          qty: l.qty,
          unitPrice: l.product.sellPrice,
          lineTotal: mulQtyMoney(l.qty, l.product.sellPrice),
        })),
        subtotal,
        discount: discount || "0.00",
        total,
        synced: false,
      };

      // Atomic local commit to IndexedDB (FR-POS-01): receipt + decremented floor balance + outbox event
      await edgeDb.transaction(
        "rw",
        [edgeDb.outbox, edgeDb.balances, edgeDb.receipts],
        async () => {
          await edgeDb.receipts.put(receipt);
          await edgeDb.outbox.add({
            idempotencyKey,
            eventType: "SALE",
            actorId: "1",
            occurredAt,
            payload: {
              receiptNo,
              locationId: floorLocationId,
              customerId: customerId || null,
              discountAmount: discount || "0.00",
              paymentMethod,
              payments,
              items: cart.map((l) => ({
                productId: l.product.id,
                scannedCode: l.scannedCode,
                qty: l.qty,
                soldUnitPrice: l.product.sellPrice,
              })),
            },
            status: "PENDING",
            retryCount: 0,
            createdAt: occurredAt,
          });

          for (const l of cart) {
            const bal = await edgeDb.balances.get([l.product.id, floorLocationId]);
            if (bal) {
              const nextMilli = toMilli(bal.onHand) - toMilli(l.qty);
              await edgeDb.balances.put({
                ...bal,
                onHand: fromMilli(nextMilli > 0n ? nextMilli : 0n),
                updatedAt: occurredAt,
              });
            }
          }
        }
      );

      setLastReceipt(receipt);
      setCart([]);
      setDiscount("0.00");
      setMessage({ kind: "ok", text: `Receipt ${receiptNo} committed locally. Queued for sync.` });
      await loadEdgeData();
      window.dispatchEvent(new CustomEvent("stockpulse:sync-updated"));

      // Trigger immediate push if online (FR-SYN-01)
      if (navigator.onLine) {
        runSyncCycle().then(() => {
          loadEdgeData();
          window.dispatchEvent(new CustomEvent("stockpulse:sync-updated"));
        });
      }
    } finally {
      setCommitting(false);
    }
  };

  const filteredProducts = products.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.sku.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <AppShell title="Offline QR POS" subtitle="Cart scans never deduct stock until Complete Sale">
      <div className="no-print grid lg:grid-cols-3 gap-6">
        {/* Left: Scanner + Product Tiles */}
        <div className="lg:col-span-2 space-y-4">
          <ScannerBar onScan={handleScan} />

          {message && (
            <div
              className={`rounded-xl px-4 py-2 text-sm border ${
                message.kind === "ok"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                  : "bg-rose-50 border-rose-200 text-rose-800"
              }`}
            >
              {message.text}
            </div>
          )}

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter catalog tiles by name or SKU…"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          />

          {filteredProducts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              No products cached yet. Sign in &amp; click <strong>Sync</strong> on the Shell page to pull the catalog.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredProducts.map((p) => {
                const bal = floorBalances.get(p.id) ?? "0.000";
                return (
                  <button
                    key={p.id}
                    onClick={() => addProductToCart(p, "1.000")}
                    className="flex flex-col items-start justify-between rounded-2xl border border-slate-200 bg-white p-3.5 text-left shadow-sm hover:border-sky-400 hover:shadow active:scale-[0.99] transition"
                  >
                    <div>
                      <span className="text-[10px] font-mono text-slate-400">{p.sku}</span>
                      <h3 className="text-sm font-semibold text-slate-900 leading-snug mt-0.5">
                        {p.name}
                      </h3>
                    </div>
                    <div className="mt-3 flex w-full items-center justify-between">
                      <span className="text-sm font-bold text-sky-700">${p.sellPrice}</span>
                      <span className="text-[11px] rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">
                        {Number(bal)} {p.unit}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Cart & Payment */}
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 flex flex-col gap-4 h-fit">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h2 className="text-sm font-bold text-slate-900">Active Cart ({cart.length})</h2>
            {cart.length > 0 && (
              <button
                onClick={() => setCart([])}
                className="text-xs font-medium text-rose-600 hover:underline"
              >
                Clear
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-400">Scan a barcode or tap a product tile.</p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {cart.map((l) => (
                <div
                  key={l.product.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 p-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-900">{l.product.name}</p>
                    <p className="text-[11px] text-slate-500">
                      ${l.product.sellPrice} × {Number(l.qty)} = $
                      {mulQtyMoney(l.qty, l.product.sellPrice)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => updateQty(l.product.id, -1)}
                      className="h-8 w-8 rounded-lg border border-slate-300 bg-white flex items-center justify-center"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-7 text-center text-xs font-bold">{Number(l.qty)}</span>
                    <button
                      onClick={() => updateQty(l.product.id, 1)}
                      className="h-8 w-8 rounded-lg border border-slate-300 bg-white flex items-center justify-center"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => setCart((p) => p.filter((x) => x.product.id !== l.product.id))}
                      className="h-8 w-8 rounded-lg text-rose-500 flex items-center justify-center hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2 border-t border-slate-100 pt-3 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-500">Subtotal</span>
              <span className="font-semibold">${subtotal}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Discount</span>
              <input
                type="text"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right text-xs"
              />
            </div>
            <div className="flex justify-between text-base font-bold text-slate-900 pt-1">
              <span>Total</span>
              <span>${total}</span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-4 gap-1">
              {(["CASH", "TRANSFER", "CREDIT", "SPLIT"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setPaymentMethod(m)}
                  className={`rounded-lg py-2 text-[11px] font-bold border ${
                    paymentMethod === m
                      ? "bg-sky-600 text-white border-sky-600"
                      : "bg-white text-slate-700 border-slate-300"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            {paymentMethod === "CREDIT" && (
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="">Select credit customer…</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} (Due: ${c.balanceDue} / Limit: ${c.creditLimit})
                  </option>
                ))}
              </select>
            )}

            {paymentMethod === "SPLIT" && (
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={splitCash}
                  onChange={(e) => setSplitCash(e.target.value)}
                  placeholder="Cash amount"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <input
                  type="text"
                  value={splitTransfer}
                  onChange={(e) => setSplitTransfer(e.target.value)}
                  placeholder="Transfer amount"
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            )}
          </div>

          <button
            onClick={handleCompleteSale}
            disabled={committing || cart.length === 0}
            className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
          >
            {committing ? "Committing…" : `Complete Sale ($${total})`}
          </button>

          {lastReceipt && (
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-2">
              <div className="flex items-center justify-between font-semibold text-emerald-800">
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="h-4 w-4" /> {lastReceipt.receiptNo}
                </span>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 border border-emerald-300 text-emerald-800"
                >
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Thermal Receipt Print View (58mm/80mm) */}
      {lastReceipt && (
        <div className="hidden print:block print-receipt">
          <h2 className="text-center font-bold text-sm">STOCKPULSE STORE</h2>
          <p className="text-center">{lastReceipt.receiptNo}</p>
          <p className="text-center">{new Date(lastReceipt.soldAt).toLocaleString()}</p>
          <hr className="my-2 border-dashed border-black" />
          {lastReceipt.items.map((item, i) => (
            <div key={i} className="flex justify-between">
              <span>
                {Number(item.qty)}× {item.name.slice(0, 18)}
              </span>
              <span>${item.lineTotal}</span>
            </div>
          ))}
          <hr className="my-2 border-dashed border-black" />
          <div className="flex justify-between font-bold">
            <span>TOTAL ({lastReceipt.paymentMethod})</span>
            <span>${lastReceipt.total}</span>
          </div>
          <p className="mt-4 text-center">Thank you!</p>
        </div>
      )}
    </AppShell>
  );
}
