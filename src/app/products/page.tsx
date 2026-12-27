"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Pencil, Barcode, X, PackagePlus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useToast } from "@/components/ToastProvider";
import { runSyncCycle } from "@/lib/sync/engine";

interface LocationRow {
  id: string;
  code: string;
  name: string;
  type: string;
}

interface ProductBalance {
  locationId: string;
  code: string;
  name: string;
  type: string;
  onHand: string;
}

interface ProductRow {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  sellPrice: string;
  unitCost?: string;
  reorderPt: string;
  isActive: boolean;
  codes: Array<{ code: string; codeType: string; packMultiplier: string }>;
  balances: ProductBalance[];
}

export default function ProductsPage() {
  const { showToast } = useToast();
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [query, setQuery] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);

  // Add/Edit form fields
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("General");
  const [unit, setUnit] = useState("pcs");
  const [sellPrice, setSellPrice] = useState("");
  const [unitCost, setUnitCost] = useState("");
  const [reorderPt, setReorderPt] = useState("10");
  const [openingQty, setOpeningQty] = useState("0");
  const [openingLocationId, setOpeningLocationId] = useState("");

  // Quick Add Stock modal
  const [stockTarget, setStockTarget] = useState<ProductRow | null>(null);
  const [stockQty, setStockQty] = useState("10");
  const [stockLocId, setStockLocId] = useState("");
  const [stockNote, setStockNote] = useState("");

  // Barcode modal
  const [codeTarget, setCodeTarget] = useState<ProductRow | null>(null);
  const [newCode, setNewCode] = useState("");
  const [newCodeType, setNewCodeType] = useState<"EAN_13" | "QR_CARTON" | "QR_UNIT" | "CODE_128">("EAN_13");
  const [newMult, setNewMult] = useState("1");

  const load = async () => {
    const [pRes, lRes] = await Promise.all([
      fetch("/api/products"),
      fetch("/api/locations"),
    ]);
    if (pRes.status === 401) {
      setNeedsAuth(true);
      return;
    }
    setNeedsAuth(false);
    const pd = await pRes.json();
    setProducts(pd.products || []);
    if (lRes.ok) {
      const ld = await lRes.json();
      const usable = ((ld.locations || []) as LocationRow[]).filter((l) => l.type !== "IN_TRANSIT");
      setLocations(usable);
      const floor = usable.find((l) => l.type === "SHOP_FLOOR") || usable[0];
      if (floor) {
        setOpeningLocationId((prev) => prev || String(floor.id));
        setStockLocId((prev) => prev || String(floor.id));
      }
    }
  };

  useEffect(() => {
    load();
  }, []);

  const syncOfflineCache = async () => {
    if (navigator.onLine) {
      await runSyncCycle().catch(() => {});
      window.dispatchEvent(new CustomEvent("stockpulse:sync-updated"));
    }
  };

  const openCreate = () => {
    setEditing(null);
    setSku(`SKU-${String(Date.now()).slice(-5)}`);
    setName("");
    setCategory("General");
    setUnit("pcs");
    setSellPrice("");
    setUnitCost("");
    setReorderPt("10");
    setOpeningQty("0");
    setModalOpen(true);
  };

  const openEdit = (p: ProductRow) => {
    setEditing(p);
    setSku(p.sku);
    setName(p.name);
    setCategory(p.category);
    setUnit(p.unit);
    setSellPrice(p.sellPrice);
    setUnitCost(p.unitCost ?? "0.00");
    setReorderPt(String(Number(p.reorderPt)));
    setModalOpen(true);
  };

  const openAddStock = (p: ProductRow) => {
    setStockTarget(p);
    setStockQty("10");
    setStockNote("");
    const floor = locations.find((l) => l.type === "SHOP_FLOOR") || locations[0];
    if (floor) setStockLocId(String(floor.id));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editing) {
      const res = await fetch(`/api/products/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, category, unit, sellPrice, unitCost, reorderPt }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showToast(d.error === "FORBIDDEN" ? "Only managers/owners can edit products." : "Could not update product.", "error");
        return;
      }
      showToast(`Updated ${name}`, "success");
    } else {
      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku,
          name,
          category,
          unit,
          sellPrice,
          unitCost,
          reorderPt,
          openingQty: Number(openingQty) > 0 ? openingQty : undefined,
          openingLocationId: Number(openingQty) > 0 ? openingLocationId : undefined,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showToast(d.error === "SKU_ALREADY_EXISTS" ? "That SKU already exists." : "Could not add product.", "error");
        return;
      }
      showToast(
        Number(openingQty) > 0
          ? `Added ${name} with ${openingQty} in stock — ready to sell!`
          : `Added ${name}! Tap "+ Add Stock" when you're ready to sell it.`,
        "success"
      );
    }
    setModalOpen(false);
    await load();
    await syncOfflineCache();
  };

  const handleAddStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockTarget) return;
    const res = await fetch("/api/stock/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: stockTarget.id,
        locationId: stockLocId || undefined,
        qty: stockQty,
        note: stockNote || undefined,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(d.error === "FORBIDDEN" ? "Only managers/storekeepers can add stock." : "Could not add stock.", "error");
      return;
    }
    showToast(`Added +${stockQty} to ${stockTarget.name}! Ready on Checkout.`, "success");
    setStockTarget(null);
    await load();
    await syncOfflineCache();
  };

  const handleAddCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeTarget) return;
    const res = await fetch(`/api/products/${codeTarget.id}/codes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: newCode,
        codeType: newCodeType,
        packMultiplier: newMult,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(d.error === "CODE_ALREADY_ASSIGNED" ? "That barcode is already linked to another item." : "Invalid barcode format.", "error");
      return;
    }
    showToast(`Linked ${newCode} to ${codeTarget.name}`, "success");
    setCodeTarget(null);
    setNewCode("");
    setNewMult("1");
    await load();
    await syncOfflineCache();
  };

  const filtered = products.filter(
    (p) =>
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      p.sku.toLowerCase().includes(query.toLowerCase()) ||
      p.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <AppShell title="Products & Stock" subtitle="1. Add your item → 2. Add stock → 3. Sell in Checkout (POS)">
      {needsAuth ? (
        <div className="max-w-md mx-auto rounded-3xl bg-white border border-slate-200 p-8 text-center space-y-4">
          <h2 className="text-lg font-bold text-slate-900">Sign in to manage products</h2>
          <p className="text-sm text-slate-500">Sign in as a Manager or Owner to add or edit items.</p>
          <Link href="/app" className="inline-flex rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white">
            Go to Sign In
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search products by name, category, or SKU…"
              className="flex-1 min-w-[220px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm"
            />
            <button
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-sky-700 shadow-sm"
            >
              <Plus className="h-4 w-4" /> Add Product
            </button>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-3">
              <h3 className="text-base font-bold text-slate-900">No products yet</h3>
              <p className="text-sm text-slate-500">
                Tap <strong>Add Product</strong> to add your first item with a starting stock count.
              </p>
              <button
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white"
              >
                <Plus className="h-4 w-4" /> Add First Product
              </button>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filtered.map((p) => {
                const totalStock = (p.balances || []).reduce((acc, b) => acc + Number(b.onHand), 0);
                return (
                  <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs flex flex-col justify-between gap-3">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[11px] font-semibold text-slate-400">{p.category} · {p.sku}</p>
                          <h3 className="text-sm font-bold text-slate-900 mt-0.5">{p.name}</h3>
                        </div>
                        <span className="text-base font-extrabold text-sky-700">${p.sellPrice}</span>
                      </div>

                      {/* Clear live stock summary */}
                      <div className="mt-3 rounded-xl bg-slate-50 border border-slate-100 p-2.5 space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500 font-medium">Total in store</span>
                          <span className={`font-bold ${totalStock === 0 ? "text-rose-600" : totalStock <= Number(p.reorderPt) ? "text-amber-600" : "text-emerald-700"}`}>
                            {totalStock} {p.unit}
                          </span>
                        </div>
                        {p.balances?.map((b) => (
                          <div key={b.locationId} className="flex items-center justify-between text-[11px] text-slate-500">
                            <span>{b.type === "SHOP_FLOOR" ? "Shop Floor (for sale)" : "Backroom Storage"}</span>
                            <span className="font-semibold text-slate-700">{Number(b.onHand)}</span>
                          </div>
                        ))}
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1">
                        {p.codes.map((c) => (
                          <span key={c.code} className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-mono text-slate-600">
                            {c.code} {Number(c.packMultiplier) > 1 ? `(×${Number(c.packMultiplier)})` : ""}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 pt-2 border-t border-slate-100">
                      <button
                        onClick={() => openAddStock(p)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 min-h-0"
                      >
                        <PackagePlus className="h-3.5 w-3.5" /> Add Stock
                      </button>
                      <div className="flex gap-2">
                        <button
                          onClick={() => openEdit(p)}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-0"
                        >
                          <Pencil className="h-3 w-3" /> Edit Price
                        </button>
                        <button
                          onClick={() => setCodeTarget(p)}
                          className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-0"
                        >
                          <Barcode className="h-3 w-3" /> Link Code
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form onSubmit={handleSave} className="w-full max-w-md rounded-3xl bg-white p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{editing ? "Edit Product" : "Add New Product"}</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 min-h-0">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">SKU Code</label>
                <input value={sku} onChange={(e) => setSku(e.target.value)} disabled={!!editing} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100" required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Category</label>
                <input value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Product Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Organic Honey 500g" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Sell Price ($)</label>
                <input value={sellPrice} onChange={(e) => setSellPrice(e.target.value)} placeholder="12.50" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Cost ($)</label>
                <input value={unitCost} onChange={(e) => setUnitCost(e.target.value)} placeholder="8.00" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Unit</label>
                <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="pcs" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
              </div>
            </div>

            {!editing && (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-emerald-900 mb-1">Starting Stock</label>
                  <input value={openingQty} onChange={(e) => setOpeningQty(e.target.value)} placeholder="e.g. 20" className="w-full rounded-xl border border-emerald-300 bg-white px-3 py-2 text-sm font-bold" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-emerald-900 mb-1">Put it in</label>
                  <select value={openingLocationId} onChange={(e) => setOpeningLocationId(e.target.value)} className="w-full rounded-xl border border-emerald-300 bg-white px-2.5 py-2 text-xs">
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.type === "SHOP_FLOOR" ? "Shop Floor (Ready to sell)" : "Backroom Storage"}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Alert me when stock falls to</label>
              <input value={reorderPt} onChange={(e) => setReorderPt(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <button type="submit" className="w-full rounded-xl bg-sky-600 py-3 text-sm font-bold text-white hover:bg-sky-700">
              {editing ? "Save Changes" : "Add Product"}
            </button>
          </form>
        </div>
      )}

      {/* Quick Add Stock Modal */}
      {stockTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleAddStock} className="w-full max-w-sm rounded-3xl bg-white p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Add Stock</h2>
              <button type="button" onClick={() => setStockTarget(null)} className="p-1.5 rounded-lg hover:bg-slate-100 min-h-0">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Adding stock for <strong>{stockTarget.name}</strong>
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">How many to add? ({stockTarget.unit})</label>
              <input value={stockQty} onChange={(e) => setStockQty(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base font-bold" required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Where are you putting it?</label>
              <select value={stockLocId} onChange={(e) => setStockLocId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white">
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.type === "SHOP_FLOOR" ? "Shop Floor (Ready to sell)" : "Backroom Storage"}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Note (optional)</label>
              <input value={stockNote} onChange={(e) => setStockNote(e.target.value)} placeholder="e.g. Bought from wholesaler" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <button type="submit" className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700">
              Add +{stockQty} {stockTarget.unit}
            </button>
          </form>
        </div>
      )}

      {/* Link Barcode / Carton Modal */}
      {codeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleAddCode} className="w-full max-w-sm rounded-3xl bg-white p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Link Barcode / Carton</h2>
              <button type="button" onClick={() => setCodeTarget(null)} className="p-1.5 rounded-lg hover:bg-slate-100 min-h-0">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">Product: <strong>{codeTarget.name}</strong></p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Barcode / QR Value</label>
              <input value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="e.g. 6291041500999 or INV:C:CTN-12" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono" required />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Type</label>
                <select value={newCodeType} onChange={(e) => setNewCodeType(e.target.value as "EAN_13" | "QR_CARTON" | "QR_UNIT" | "CODE_128")} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs">
                  <option value="EAN_13">EAN-13 Barcode</option>
                  <option value="QR_CARTON">Carton / Box QR</option>
                  <option value="QR_UNIT">Unit QR</option>
                  <option value="CODE_128">Code 128</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Items per scan</label>
                <input value={newMult} onChange={(e) => setNewMult(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
              </div>
            </div>
            <button type="submit" className="w-full rounded-xl bg-slate-900 py-3 text-sm font-bold text-white hover:bg-slate-800">
              Link Code
            </button>
          </form>
        </div>
      )}
    </AppShell>
  );
}
