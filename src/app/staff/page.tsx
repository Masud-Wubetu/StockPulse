"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { UserPlus, X, Shield, UserCheck, UserX } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useToast } from "@/components/ToastProvider";

interface StaffMember {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "MANAGER" | "STOREKEEPER" | "CASHIER";
  is_active: boolean;
  created_at: string;
}

const ROLE_INFO: Record<string, { label: string; desc: string; badge: string }> = {
  ADMIN: {
    label: "Owner",
    desc: "Full control: profits, reports, prices, staff & remote alerts.",
    badge: "bg-slate-900 text-white",
  },
  MANAGER: {
    label: "Manager",
    desc: "Can edit prices, add stock, view reports & approve counts.",
    badge: "bg-sky-100 text-sky-800",
  },
  STOREKEEPER: {
    label: "Storekeeper",
    desc: "Can receive deliveries, add/move stock & count shelves. Cannot see profits.",
    badge: "bg-indigo-100 text-indigo-800",
  },
  CASHIER: {
    label: "Cashier",
    desc: "Simple view: only sells items & counts cash drawer. Cannot see profits or edit prices.",
    badge: "bg-emerald-100 text-emerald-800",
  },
};

export default function StaffPage() {
  const { showToast } = useToast();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"CASHIER" | "STOREKEEPER" | "MANAGER">("CASHIER");

  const load = async () => {
    const res = await fetch("/api/staff");
    if (res.status === 401 || res.status === 403) {
      setNeedsAuth(true);
      return;
    }
    setNeedsAuth(false);
    const d = await res.json();
    setStaff(d.staff || []);
  };

  useEffect(() => {
    load();
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password, role }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(
        d.error === "EMAIL_ALREADY_EXISTS"
          ? "An employee with that email already exists."
          : d.error === "FORBIDDEN"
          ? "Only the Owner account can add new employees."
          : "Could not add employee. Password must be at least 6 characters.",
        "error"
      );
      return;
    }
    showToast(`Added ${name} as ${ROLE_INFO[role]?.label}!`, "success");
    setModalOpen(false);
    setName("");
    setEmail("");
    setPassword("");
    await load();
  };

  const toggleActive = async (m: StaffMember) => {
    const res = await fetch(`/api/staff/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !m.is_active }),
    });
    if (!res.ok) {
      showToast("Only the Owner can change employee access.", "error");
      return;
    }
    showToast(
      m.is_active ? `${m.name} can no longer sign in.` : `${m.name} can sign in again.`,
      "success"
    );
    await load();
  };

  return (
    <AppShell title="My Team" subtitle="Add employees and control what they can see and do">
      {needsAuth ? (
        <div className="max-w-md mx-auto rounded-3xl bg-white border border-slate-200 p-8 text-center space-y-4">
          <Shield className="h-10 w-10 text-slate-400 mx-auto" />
          <h2 className="text-lg font-bold text-slate-900">Owner access required</h2>
          <p className="text-sm text-slate-500">Sign in with the Owner account to manage your staff.</p>
          <Link href="/app" className="inline-flex rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white">
            Go to Sign In
          </Link>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-sky-50 border border-sky-200 p-4">
            <div className="text-xs sm:text-sm text-sky-900">
              <strong>Remote Control Tip:</strong> Give hired staff a <strong>Cashier</strong> or{" "}
              <strong>Storekeeper</strong> account — they can&apos;t change prices, see profit, or
              delete sales.
            </div>
            <button
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-sky-700 shrink-0"
            >
              <UserPlus className="h-4 w-4" /> Add Employee
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {staff.map((m) => {
              const info = ROLE_INFO[m.role] || ROLE_INFO.CASHIER!;
              return (
                <div
                  key={m.id}
                  className={`rounded-2xl bg-white border p-4 shadow-xs flex flex-col justify-between gap-3 ${
                    m.is_active ? "border-slate-200" : "border-rose-200 bg-rose-50/30 opacity-75"
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">{m.name}</h3>
                        <p className="text-xs text-slate-500">{m.email}</p>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${info.badge}`}>
                        {info.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-2">{info.desc}</p>
                  </div>

                  {m.role !== "ADMIN" && (
                    <button
                      onClick={() => toggleActive(m)}
                      className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold border min-h-0 ${
                        m.is_active
                          ? "border-rose-200 text-rose-700 hover:bg-rose-50"
                          : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                      }`}
                    >
                      {m.is_active ? (
                        <>
                          <UserX className="h-3.5 w-3.5" /> Disable Access
                        </>
                      ) : (
                        <>
                          <UserCheck className="h-3.5 w-3.5" /> Re-enable Access
                        </>
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleAdd} className="w-full max-w-md rounded-3xl bg-white p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Add New Employee</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 min-h-0">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ali Hassan" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Login Email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="ali@yourshop.com" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Password (min 6 characters)</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" minLength={6} required />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Job Role</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as "CASHIER" | "STOREKEEPER" | "MANAGER")}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white"
              >
                <option value="CASHIER">Cashier — Sells items &amp; counts cash drawer</option>
                <option value="STOREKEEPER">Storekeeper — Receives, adds &amp; moves stock</option>
                <option value="MANAGER">Manager — Prices, reports &amp; approvals</option>
              </select>
            </div>
            <button type="submit" className="w-full rounded-xl bg-sky-600 py-3 text-sm font-bold text-white hover:bg-sky-700">
              Create Employee Account
            </button>
          </form>
        </div>
      )}
    </AppShell>
  );
}
