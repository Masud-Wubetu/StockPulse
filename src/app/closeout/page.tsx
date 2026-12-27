"use client";

import React, { useState } from "react";
import { AppShell } from "@/components/AppShell";

export default function CloseoutPage() {
  const [openingFloat, setOpeningFloat] = useState("100.00");
  const [countedCash, setCountedCash] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [closeResult, setCloseResult] = useState<string | null>(null);

  const [category, setCategory] = useState("TRANSPORT");
  const [amount, setAmount] = useState("");
  const [paidFrom, setPaidFrom] = useState("DRAWER_CASH");
  const [expNote, setExpNote] = useState("");
  const [expResult, setExpResult] = useState<string | null>(null);

  const submitCloseout = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/closeout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ openingFloat, countedCash, note: closeNote }),
    });
    const d = await res.json();
    if (!res.ok) {
      setCloseResult(`Error: ${d.error}`);
      return;
    }
    setCloseResult(
      d.variance !== undefined
        ? `Closed. Expected: $${d.expectedCash}, Counted: $${d.countedCash}, Variance: $${d.variance}`
        : `Blind closeout recorded ($${d.countedCash}). Expected cash withheld from cashier view.`
    );
    setCountedCash("");
  };

  const submitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/expenses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, amount, paidFrom, note: expNote }),
    });
    const d = await res.json();
    if (!res.ok) {
      setExpResult(`Error: ${d.error}`);
      return;
    }
    setExpResult(`Logged expense $${amount} (${category} / ${paidFrom}).`);
    setAmount("");
    setExpNote("");
  };

  return (
    <AppShell title="Blind Cash Closeout & Expenses" subtitle="INV-07: expected_cash hidden from cashiers before submission">
      <div className="grid md:grid-cols-2 gap-6">
        <form onSubmit={submitCloseout} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4 shadow-sm">
          <h2 className="text-base font-bold text-slate-900">End-of-Day Blind Drawer Count</h2>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Opening Float</label>
            <input type="text" value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Counted Drawer Cash</label>
            <input type="text" value={countedCash} onChange={(e) => setCountedCash(e.target.value)} placeholder="e.g. 425.50" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Note</label>
            <input type="text" value={closeNote} onChange={(e) => setCloseNote(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-bold text-white hover:bg-rose-700">
            Submit Blind Closeout
          </button>
          {closeResult && <p className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-800">{closeResult}</p>}
        </form>

        <form onSubmit={submitExpense} className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4 shadow-sm">
          <h2 className="text-base font-bold text-slate-900">Daily Operating Expense (FR-FIN-03)</h2>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
                <option value="TRANSPORT">TRANSPORT</option>
                <option value="RENT">RENT</option>
                <option value="UTILITIES">UTILITIES</option>
                <option value="SUPPLIES">SUPPLIES</option>
                <option value="DAMAGE">DAMAGE</option>
                <option value="OTHER">OTHER</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Paid From</label>
              <select value={paidFrom} onChange={(e) => setPaidFrom(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">
                <option value="DRAWER_CASH">DRAWER_CASH</option>
                <option value="BANK">BANK</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Amount</label>
            <input type="text" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 15.00" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Note</label>
            <input type="text" value={expNote} onChange={(e) => setExpNote(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-bold text-white hover:bg-slate-800">
            Log Expense
          </button>
          {expResult && <p className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">{expResult}</p>}
        </form>
      </div>
    </AppShell>
  );
}
