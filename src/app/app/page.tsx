"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ShoppingCart,
  PackageCheck,
  ArrowLeftRight,
  ClipboardCheck,
  Wallet,
  Search,
  LayoutDashboard,
  ScrollText,
  AlertTriangle,
  QrCode,
  Download,
  LogOut,
  ShieldCheck,
  RefreshCw,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { edgeDb } from "@/lib/db/dexie";
import {
  exportOutboxBackupJson,
  getPendingOutboxCount,
  getSyncMeta,
  runSyncCycle,
  saveSyncMeta,
} from "@/lib/sync/engine";

interface SessionUser {
  userId: string;
  branchId: string;
  email?: string;
  name: string;
  role: string;
}

export default function StoreEdgeShellPage() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [email, setEmail] = useState("owner@stockpulse.local");
  const [password, setPassword] = useState("Admin123!");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [pendingCount, setPendingCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState("dev_br1_tab01");
  const [deviceToken, setDeviceToken] = useState("sp_dev_demo_token_br1_tab01");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const refreshLocalState = async () => {
    const [pending, conflicts, meta] = await Promise.all([
      getPendingOutboxCount(),
      edgeDb.outbox.where("status").equals("CONFLICT").count(),
      getSyncMeta(),
    ]);
    setPendingCount(pending);
    setConflictCount(conflicts);
    setLastSyncedAt(meta?.lastSyncedAt ?? null);
    if (meta?.deviceId) setDeviceId(meta.deviceId);
    if (meta?.deviceToken) setDeviceToken(meta.deviceToken);
  };

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.user) setUser(d.user);
      })
      .catch(() => {});
    refreshLocalState();
    const handler = () => refreshLocalState();
    window.addEventListener("stockpulse:sync-updated", handler);
    return () => window.removeEventListener("stockpulse:sync-updated", handler);
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setLoginError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoginError(data.error || "Sign-in failed");
        return;
      }
      setUser(data.user);
      // Save default branch meta and pull catalog into IndexedDB
      await saveSyncMeta({
        deviceId,
        branchId: data.user.branchId,
        deviceToken: deviceToken || undefined,
      });
      const syncRes = await runSyncCycle();
      await refreshLocalState();
      setStatusMsg(syncRes.ok ? `Signed in & synced ${syncRes.pulled} catalog rows.` : "Signed in.");
    } catch {
      setLoginError("Network error — cannot reach server.");
    } finally {
      setBusy(false);
    }
  };

  const handleBindDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveSyncMeta({
      deviceId,
      branchId: user?.branchId || "1",
      deviceToken,
    });
    const res = await runSyncCycle();
    await refreshLocalState();
    setStatusMsg(
      res.revoked
        ? "DEVICE_REVOKED: uploads halted. Re-enroll device."
        : res.ok
        ? `Device bound & synced (${res.pushed} pushed, ${res.pulled} pulled).`
        : `Sync status: ${res.error}`
    );
  };

  const handleDownloadBackup = async () => {
    const json = await exportOutboxBackupJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stockpulse-outbox-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Outbox-guarded logout (FR-AUTH-04, INV-08, TC-08)
  const handleLogout = async () => {
    const pending = await getPendingOutboxCount();
    if (pending > 0) {
      const ok = window.confirm(
        `Warning (INV-08): You have ${pending} unsent PENDING outbox event(s).\nClick OK to download a JSON backup first; logout is blocked until synced.`
      );
      if (ok) await handleDownloadBackup();
      setStatusMsg(`Logout blocked: ${pending} unsent outbox event(s) must sync first.`);
      return;
    }
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setStatusMsg("Signed out cleanly.");
  };

  const modes = [
    { href: "/pos", title: "POS Checkout", desc: "Offline QR/wedge cart, split pay & receipts", icon: ShoppingCart, color: "bg-sky-50 text-sky-700 border-sky-200" },
    { href: "/lookup", title: "SKU Lookup", desc: "Instant offline price, floor & backroom stock", icon: Search, color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
    { href: "/receive", title: "Receive PO", desc: "PO lookup, partial receipt & WAC updates", icon: PackageCheck, color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
    { href: "/transfer", title: "Transfers", desc: "Two-step IN_TRANSIT dispatch & confirm", icon: ArrowLeftRight, color: "bg-violet-50 text-violet-700 border-violet-200" },
    { href: "/count", title: "Blind Count", desc: "Physical cycle counts with hidden system qty", icon: ClipboardCheck, color: "bg-amber-50 text-amber-700 border-amber-200" },
    { href: "/closeout", title: "Cash Closeout", desc: "Blind EOD drawer count & daily expenses", icon: Wallet, color: "bg-rose-50 text-rose-700 border-rose-200" },
    { href: "/dashboard", title: "Owner Dashboard", desc: "Branch KPIs, profit, low stock & stale devices", icon: LayoutDashboard, color: "bg-slate-100 text-slate-800 border-slate-300" },
    { href: "/ledger", title: "Movement Ledger", desc: "Immutable audit trail & CSV export", icon: ScrollText, color: "bg-slate-100 text-slate-800 border-slate-300" },
    { href: "/conflicts", title: "Conflicts Queue", desc: "Oversells, clock drift & transfer disputes", icon: AlertTriangle, color: "bg-orange-50 text-orange-700 border-orange-200" },
    { href: "/labels", title: "QR Label Sheets", desc: "Printable A4 grid & thermal sticker rolls", icon: QrCode, color: "bg-cyan-50 text-cyan-700 border-cyan-200" },
  ];

  return (
    <AppShell
      title="Store Edge Shell"
      subtitle={user ? `${user.name} (${user.role})` : "Not signed in — online auth required for owner/admin APIs"}
    >
      <div className="space-y-6">
        {statusMsg && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900">
            {statusMsg}
          </div>
        )}

        {/* Sync Health Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl bg-white p-4 border border-slate-200 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Outbox Pending</p>
            <p className={`mt-1 text-2xl font-bold ${pendingCount > 0 ? "text-amber-600" : "text-emerald-600"}`}>
              {pendingCount}
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4 border border-slate-200 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Local Conflicts</p>
            <p className={`mt-1 text-2xl font-bold ${conflictCount > 0 ? "text-rose-600" : "text-slate-900"}`}>
              {conflictCount}
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4 border border-slate-200 shadow-sm">
            <p className="text-xs font-medium text-slate-500">Last Synced</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : "Never"}
            </p>
          </div>
          <div className="rounded-2xl bg-white p-4 border border-slate-200 shadow-sm flex flex-col justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Active Shift</p>
            <p className="text-sm font-semibold text-slate-900 truncate">
              {user ? `${user.name} · ${user.role}` : "Offline / Guest"}
            </p>
          </div>
        </div>

        {/* Auth & Device Binding Panels */}
        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-white p-5 border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-sky-600" />
                User Session &amp; Guarded Logout
              </h2>
              {user && (
                <button
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </button>
              )}
            </div>
            {!user ? (
              <form onSubmit={handleLogin} className="space-y-3">
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  required
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  required
                />
                {loginError && <p className="text-xs text-rose-600">{loginError}</p>}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-xl bg-sky-600 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                >
                  {busy ? "Signing in…" : "Sign In & Pull Catalog"}
                </button>
                <p className="text-[11px] text-slate-500">
                  Demo: owner@stockpulse.local / Admin123! · cashier@stockpulse.local / Staff123!
                </p>
              </form>
            ) : (
              <div className="space-y-3 text-sm text-slate-600">
                <p>
                  Signed in as <strong>{user.name}</strong> ({user.role}) in Branch #{user.branchId}.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleDownloadBackup}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" /> Export Outbox Backup JSON
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white p-5 border border-slate-200 shadow-sm space-y-3">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-emerald-600" />
              Edge Device Binding (FR-AUTH-01)
            </h2>
            <form onSubmit={handleBindDevice} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Device ID</label>
                <input
                  type="text"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Device Token</label>
                <input
                  type="password"
                  value={deviceToken}
                  onChange={(e) => setDeviceToken(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
              >
                Bind Device &amp; Sync Now
              </button>
            </form>
          </div>
        </div>

        {/* Mode Switcher Grid */}
        <div>
          <h2 className="text-sm font-bold text-slate-800 mb-3">Workflows &amp; Modules</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {modes.map((m) => {
              const Icon = m.icon;
              return (
                <Link
                  key={m.href}
                  href={m.href}
                  className={`flex items-start gap-3 rounded-2xl border p-4 transition hover:shadow-md ${m.color}`}
                >
                  <span className="rounded-xl bg-white/80 p-2 shadow-sm">
                    <Icon className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold">{m.title}</h3>
                    <p className="text-xs opacity-80 mt-0.5">{m.desc}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
