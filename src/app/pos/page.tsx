"use client";

import React, { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { Trash2, Plus, Minus, Printer, CheckCircle2, ShoppingBag } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { ScannerBar } from "@/components/ScannerBar";
import { useToast } from "@/components/ToastProvider";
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
  const { showToast } = useToast();
  const [products, setProducts] = useState<EdgeProduct[]>([]);
  const [codes, setCodes] = useState<EdgeProductCode[]>([]);
  const [customers, setCustomers] = useState<EdgeCustomer[]>([]);
  const [floorLocationId, setFloorLocationId] = useState<string>("1");
  const [floorBalances, setFloorBalances] = useState<Map<string, string>>(new Map());

  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("0.00");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "TRANSFER" | "CREDIT" | "SPLIT">("CASH");
  const [cashTendered, setCashTendered] = useState("");
  const [customerId, setCustomerId] = useState<string>("");
  const [splitCash, setSplitCash] = useState("0.00");
  const [splitTransfer, setSplitTransfer] = useState("0.00");
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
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
        if (b.locationId === floor.id) map.set(b.productId, b.onHand);
      }
      setFloorBalances(map);
    }
  }, []);

  useEffect(() => {
    loadEdgeData();
    // Auto-refresh catalog/stock when opening POS while online
    if (navigator.onLine) {
      runSyncCycle()
        .then(() => loadEdgeData())
        .catch(() => {});
    }
    const h = () => loadEdgeData();
    window.addEventListener("stockpulse:sync-updated", h);
    return () => window.removeEventListener("stockpulse:sync-updated", h);
  }, [loadEdgeData]);

  const categories = useMemo(() => {
    const set = new Set<string>(["All"]);
    for (const p of products) set.add(p.category || "General");
    return Array.from(set);
  }, [products]);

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
        showToast(`Could not read barcode: "${raw}"`, "error");
        return;
      }
      const matchCode = codes.find((c) => c.code.toUpperCase() === parsed.raw.toUpperCase());
      if (matchCode) {
        const prod = products.find((p) => p.id === matchCode.productId);
        if (prod) {
          addProductToCart(prod, matchCode.packMultiplier, matchCode.code);
          showToast(`Added ${Number(matchCode.packMultiplier)} × ${prod.name}`, "success");
          return;
        }
      }
      const bySku = products.find(
        (p) =>
          p.sku.toUpperCase() === parsed.raw.toUpperCase() ||
          p.sku.toUpperCase() === parsed.identifier.toUpperCase()
      );
      if (bySku) {
        addProductToCart(bySku, "1.000", parsed.raw);
        showToast(`Added ${bySku.name}`, "success");
        return;
      }
      showToast(`Item not found for "${parsed.raw}". Ask a manager to link this code.`, "error");
    },
    [codes, products, addProductToCart, showToast]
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
  const total = subMoney(subtotal, discount && /^\d+(\.\d{1,2})?$/.test(discount) ? discount : "0.00");

  // Live change calculator for CASH payments
  const changeDue = useMemo(() => {
    if (paymentMethod !== "CASH" || !cashTendered || !/^\d+(\.\d{1,2})?$/.test(cashTendered)) {
      return null;
    }
    const diff = toCents(cashTendered) - toCents(total);
    return diff >= 0n ? subMoney(cashTendered, total) : null;
  }, [paymentMethod, cashTendered, total]);

  const handleCompleteSale = async () => {
    if (committing) return;
    if (cart.length === 0) {
      showToast("Add at least one item to complete a sale.", "error");
      return;
    }
    if (toCents(total) <= 0n) {
      showToast("Sale total must be greater than $0.00.", "error");
      return;
    }
    if (paymentMethod === "CREDIT" && !customerId) {
      showToast("Please choose a customer for a credit sale.", "error");
      return;
    }

    setCommitting(true);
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
        showToast("Enter payment amounts for split payment.", "error");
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
      setCashTendered("");
      showToast(`Sale complete! Receipt ${receiptNo}`, "success");
      await loadEdgeData();
      window.dispatchEvent(new CustomEvent("stockpulse:sync-updated"));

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

  const filteredProducts = products.filter((p) => {
    const matchCat = selectedCategory === "All" || (p.category || "General") === selectedCategory;
    const matchSearch =
      !search ||
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.sku.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  return (
    <AppShell title="Checkout (POS)" subtitle="Scan or tap items — stock updates when you complete the sale">
      <div className="no-print grid lg:grid-cols-3 gap-5">
        {/* Left: Scan + Category Pills + Product Grid */}
        <div className="lg:col-span-2 space-y-4">
          <ScannerBar onScan={handleScan} placeholder="Scan barcode or type item name / SKU" />

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products…"
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
          </div>

          {categories.length > 1 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition min-h-0 ${
                    selectedCategory === cat
                      ? "bg-slate-900 text-white"
                      : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {products.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-3">
              <ShoppingBag className="h-10 w-10 text-slate-300 mx-auto" />
              <h3 className="text-base font-bold text-slate-900">No products loaded yet</h3>
              <p className="text-sm text-slate-500">
                Sign in on the Home screen once so your products are saved for offline checkout.
              </p>
              <Link
                href="/app"
                className="inline-flex items-center rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700"
              >
                Go to Home &amp; Sign In
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredProducts.map((p) => {
                const bal = Number(floorBalances.get(p.id) ?? "0");
                const low = bal <= Number(p.reorderPt || 0);
                return (
                  <button
                    key={p.id}
                    onClick={() => addProductToCart(p, "1.000")}
                    className="flex flex-col items-start justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-xs hover:border-sky-400 hover:shadow active:scale-[0.98] transition"
                  >
                    <div className="w-full">
                      <p className="text-[11px] font-medium text-slate-400 truncate">{p.category}</p>
                      <h3 className="text-sm font-bold text-slate-900 leading-snug mt-0.5 line-clamp-2">
                        {p.name}
                      </h3>
                    </div>
                    <div className="mt-4 flex w-full items-center justify-between">
                      <span className="text-base font-extrabold text-sky-700">${p.sellPrice}</span>
                      <span
                        className={`text-[11px] font-semibold rounded-full px-2 py-0.5 ${
                          low ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {bal} left
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Cart & Checkout */}
        <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5 flex flex-col gap-4 h-fit sticky top-28">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">
              Cart {cart.length > 0 && <span className="text-sky-600">({cart.length})</span>}
            </h2>
            {cart.length > 0 && (
              <button
                onClick={() => setCart([])}
                className="text-xs font-semibold text-rose-600 hover:underline min-h-0"
              >
                Clear all
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <div className="py-8 text-center space-y-1">
              <p className="text-sm font-semibold text-slate-400">Cart is empty</p>
              <p className="text-xs text-slate-400">Tap a product or scan a barcode to start</p>
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {cart.map((l) => (
                <div
                  key={l.product.id}
                  className="flex items-center justify-between gap-2 rounded-2xl bg-slate-50 p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-slate-900">{l.product.name}</p>
                    <p className="text-[11px] text-slate-500">
                      ${l.product.sellPrice} × {Number(l.qty)} ={" "}
                      <strong className="text-slate-800">${mulQtyMoney(l.qty, l.product.sellPrice)}</strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={() => updateQty(l.product.id, -1)}
                      className="h-9 w-9 rounded-xl border border-slate-200 bg-white flex items-center justify-center hover:bg-slate-100 min-h-0"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-7 text-center text-xs font-bold">{Number(l.qty)}</span>
                    <button
                      onClick={() => updateQty(l.product.id, 1)}
                      className="h-9 w-9 rounded-xl border border-slate-200 bg-white flex items-center justify-center hover:bg-slate-100 min-h-0"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => setCart((p) => p.filter((x) => x.product.id !== l.product.id))}
                      className="h-9 w-9 rounded-xl text-rose-500 flex items-center justify-center hover:bg-rose-50 min-h-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2 border-t border-slate-100 pt-3 text-sm">
            <div className="flex justify-between text-slate-500">
              <span>Subtotal</span>
              <span className="font-semibold text-slate-800">${subtotal}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-slate-500">
              <span>Discount ($)</span>
              <input
                type="text"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
                className="w-24 rounded-lg border border-slate-300 px-2.5 py-1 text-right text-xs font-semibold text-slate-800"
              />
            </div>
            <div className="flex justify-between text-xl font-extrabold text-slate-900 pt-2 border-t border-slate-100">
              <span>Total</span>
              <span>${total}</span>
            </div>
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-3">
            <div className="grid grid-cols-4 gap-1.5">
              {(["CASH", "TRANSFER", "CREDIT", "SPLIT"] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setPaymentMethod(m)}
                  className={`rounded-xl py-2 text-[11px] font-bold border transition min-h-0 ${
                    paymentMethod === m
                      ? "bg-sky-600 text-white border-sky-600 shadow-xs"
                      : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {m === "TRANSFER" ? "BANK" : m}
                </button>
              ))}
            </div>

            {/* Live Cash & Change Calculator */}
            {paymentMethod === "CASH" && cart.length > 0 && (
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">Cash Received</span>
                  <input
                    type="text"
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    placeholder={total}
                    className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-right text-xs font-bold"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCashTendered(total)}
                    className="rounded-lg bg-white border border-slate-300 px-2.5 py-1 text-[11px] font-semibold hover:bg-sky-50 min-h-0"
                  >
                    Exact
                  </button>
                  {["10.00", "20.00", "50.00", "100.00"].map((bill) => (
                    <button
                      key={bill}
                      type="button"
                      onClick={() => setCashTendered(bill)}
                      className="rounded-lg bg-white border border-slate-300 px-2.5 py-1 text-[11px] font-semibold hover:bg-sky-50 min-h-0"
                    >
                      ${Number(bill)}
                    </button>
                  ))}
                </div>
                {changeDue !== null && (
                  <div className="flex items-center justify-between pt-1 border-t border-slate-200">
                    <span className="text-xs font-bold text-emerald-700">Change Due</span>
                    <span className="text-lg font-extrabold text-emerald-700">${changeDue}</span>
                  </div>
                )}
              </div>
            )}

            {paymentMethod === "CREDIT" && (
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs bg-white"
              >
                <option value="">Choose customer…</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} (Owes: ${c.balanceDue} / Limit: ${c.creditLimit})
                  </option>
                ))}
              </select>
            )}

            {paymentMethod === "SPLIT" && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Cash ($)</label>
                  <input
                    type="text"
                    value={splitCash}
                    onChange={(e) => setSplitCash(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold text-slate-500 mb-1">Bank ($)</label>
                  <input
                    type="text"
                    value={splitTransfer}
                    onChange={(e) => setSplitTransfer(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}
          </div>

          <button
            onClick={handleCompleteSale}
            disabled={committing || cart.length === 0}
            className="w-full rounded-2xl bg-emerald-600 py-3.5 text-base font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition"
          >
            {committing ? "Saving sale…" : `Complete Sale · $${total}`}
          </button>

          {lastReceipt && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800 truncate">
                <CheckCircle2 className="h-4 w-4 shrink-0" /> {lastReceipt.receiptNo}
              </span>
              <button
                onClick={() => window.print()}
                className="inline-flex items-center gap-1 rounded-xl bg-white px-3 py-1.5 border border-emerald-300 font-semibold text-emerald-800 hover:bg-emerald-100 min-h-0"
              >
                <Printer className="h-3.5 w-3.5" /> Print
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Thermal Receipt Print Layout */}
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
          <p className="mt-4 text-center">Thank you for shopping with us!</p>
        </div>
      )}
    </AppShell>
  );
}
