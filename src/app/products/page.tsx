"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Pencil, Barcode, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useToast } from "@/components/ToastProvider";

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
}

export default function ProductsPage() {
  const { showToast } = useToast();
  const [products, setProducts] = useState<ProductRow[]>([]);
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

  // Barcode modal
  const [codeTarget, setCodeTarget] = useState<ProductRow | null>(null);
  const [newCode, setNewCode] = useState("");
  const [newCodeType, setNewCodeType] = useState<"EAN_13" | "QR_CARTON" | "QR_UNIT" | "CODE_128">("EAN_13");
  const [newMult, setNewMult] = useState("1");

  const load = async () => {
    const res = await fetch("/api/products");
    if (res.status === 401) {
      setNeedsAuth(true);
      return;
    }
    setNeedsAuth(false);
    const d = await res.json();
    setProducts(d.products || []);
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setSku(`SKU-${String(Date.now()).slice(-5)}`);
    setName("");
    setCategory("General");
    setUnit("pcs");
    setSellPrice("");
    setUnitCost("");
    setReorderPt("10");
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
        body: JSON.stringify({ sku, name, category, unit, sellPrice, unitCost, reorderPt }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showToast(d.error === "SKU_ALREADY_EXISTS" ? "That SKU already exists." : "Could not add product.", "error");
        return;
      }
      showToast(`Added ${name} to catalog!`, "success");
    }
    setModalOpen(false);
    await load();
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
  };

  const filtered = products.filter(
    (p) =>
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      p.sku.toLowerCase().includes(query.toLowerCase()) ||
      p.category.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <AppShell title="Products" subtitle="Add items, update prices & link barcodes or cartons">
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

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((p) => (
              <div key={p.id} className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-semibold text-slate-400">{p.category} · {p.sku}</p>
                      <h3 className="text-sm font-bold text-slate-900 mt-0.5">{p.name}</h3>
                    </div>
                    <span className="text-base font-extrabold text-sky-700">${p.sellPrice}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                    {p.unitCost !== undefined && <span>Cost: ${p.unitCost}</span>}
                    <span>· Unit: {p.unit}</span>
                    <span>· Low alert at {Number(p.reorderPt)}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {p.codes.map((c) => (
                      <span key={c.code} className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-mono text-slate-600">
                        {c.code} {Number(c.packMultiplier) > 1 ? `(×${Number(c.packMultiplier)})` : ""}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2 pt-2 border-t border-slate-100">
                  <button
                    onClick={() => openEdit(p)}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-0"
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit Price
                  </button>
                  <button
                    onClick={() => setCodeTarget(p)}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-0"
                  >
                    <Barcode className="h-3.5 w-3.5" /> Link Code
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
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
