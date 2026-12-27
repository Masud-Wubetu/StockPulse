"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ShoppingCart,
  Search,
  PackageCheck,
  ArrowLeftRight,
  ClipboardCheck,
  Wallet,
  LayoutDashboard,
  ScrollText,
  AlertTriangle,
  QrCode,
  Boxes,
  Download,
  LogOut,
  ChevronDown,
  ChevronUp,
  Settings,
  HelpCircle,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useToast } from "@/components/ToastProvider";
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

const isDemoMode =
  process.env.NODE_ENV !== "production" ||
  process.env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === "true";

export default function HomeDashboardPage() {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [email, setEmail] = useState(isDemoMode ? "owner@stockpulse.local" : "");
  const [password, setPassword] = useState(isDemoMode ? "Admin123!" : "");
  const [busy, setBusy] = useState(false);
  const [showGuide, setShowGuide] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [pendingCount, setPendingCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState(isDemoMode ? "dev_br1_tab01" : "");
  const [deviceToken, setDeviceToken] = useState(isDemoMode ? "sp_dev_demo_token_br1_tab01" : "");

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
    const h = () => refreshLocalState();
    window.addEventListener("stockpulse:sync-updated", h);
    return () => window.removeEventListener("stockpulse:sync-updated", h);
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("Incorrect email or password. Please try again.", "error");
        return;
      }
      setUser(data.user);
      // Automatically bind edge device behind the scenes so clients never copy tokens
      await saveSyncMeta({
        deviceId,
        branchId: data.user.branchId,
        deviceToken: deviceToken || undefined,
      });
      const syncRes = await runSyncCycle();
      await refreshLocalState();
      showToast(
        syncRes.ok
          ? `Welcome, ${data.user.name}! Loaded ${syncRes.pulled} product(s).`
          : `Welcome back, ${data.user.name}!`,
        "success"
      );
    } catch {
      showToast("Cannot reach the server. Check your internet connection.", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadBackup = async () => {
    const json = await exportOutboxBackupJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stockpulse-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Backup file downloaded.", "success");
  };

  const handleLogout = async () => {
    const pending = await getPendingOutboxCount();
    if (pending > 0) {
      await handleDownloadBackup();
      showToast(
        `Cannot sign out yet: ${pending} sale(s) haven't synced. A backup file was downloaded for safety.`,
        "error"
      );
      return;
    }
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    showToast("Signed out safely.", "info");
  };

  const handleSaveDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveSyncMeta({
      deviceId,
      branchId: user?.branchId || "1",
      deviceToken,
    });
    const res = await runSyncCycle();
    await refreshLocalState();
    showToast(
      res.revoked
        ? "This device was removed by an admin. Please contact your manager."
        : res.ok
        ? "Device settings saved and synced!"
        : `Sync paused: ${res.error}`,
      res.ok ? "success" : "error"
    );
  };

  return (
    <AppShell
      title={user ? `Welcome, ${user.name}` : "Sign in to StockPulse"}
      subtitle={user ? `${user.role} · Main Street Flagship` : "Simple offline POS & stock control"}
    >
      {!user ? (
        <div className="max-w-md mx-auto py-4 sm:py-10 space-y-5">
          <div className="rounded-3xl bg-white border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
            <div className="text-center space-y-2">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-600 text-white font-black text-lg shadow-sm">
                SP
              </div>
              <h2 className="text-xl font-bold text-slate-900">Sign in to your store</h2>
              <p className="text-sm text-slate-500">
                Everything syncs automatically, even when the internet drops.
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-xl bg-sky-600 py-3 text-sm font-bold text-white shadow-sm hover:bg-sky-700 disabled:opacity-60 transition"
              >
                {busy ? "Signing in & loading products…" : "Sign In"}
              </button>
            </form>

            {isDemoMode && (
              <div className="pt-4 border-t border-slate-100 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 text-center">
                  Quick Demo Accounts (dev only)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: "Owner", e: "owner@stockpulse.local", p: "Admin123!" },
                    { label: "Manager", e: "manager@stockpulse.local", p: "Staff123!" },
                    { label: "Cashier", e: "cashier@stockpulse.local", p: "Staff123!" },
                  ].map((acc) => (
                    <button
                      key={acc.label}
                      type="button"
                      onClick={() => {
                        setEmail(acc.e);
                        setPassword(acc.p);
                      }}
                      className="rounded-xl border border-slate-200 bg-slate-50 py-2 text-xs font-semibold text-slate-700 hover:bg-sky-50 hover:border-sky-300 hover:text-sky-700"
                    >
                      {acc.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <p className="text-center text-xs text-slate-500">
            Already signed in earlier? You can still open{" "}
            <Link href="/pos" className="font-semibold text-sky-600 hover:underline">
              Offline Checkout
            </Link>{" "}
            right away.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Primary 3 Giant Actions */}
          <div className="grid sm:grid-cols-3 gap-4">
            <Link
              href="/pos"
              className="group rounded-3xl bg-sky-600 p-6 text-white shadow-sm hover:bg-sky-700 transition flex flex-col justify-between min-h-[140px]"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20">
                <ShoppingCart className="h-6 w-6" />
              </div>
              <div className="mt-4">
                <h2 className="text-lg font-bold">Start Selling (POS)</h2>
                <p className="text-xs text-sky-100 mt-0.5">Scan items, take payment &amp; print receipts</p>
              </div>
            </Link>

            <Link
              href="/lookup"
              className="group rounded-3xl bg-white border border-slate-200 p-6 shadow-sm hover:border-emerald-400 hover:shadow transition flex flex-col justify-between min-h-[140px]"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
                <Search className="h-6 w-6" />
              </div>
              <div className="mt-4">
                <h2 className="text-lg font-bold text-slate-900">Find Item &amp; Price</h2>
                <p className="text-xs text-slate-500 mt-0.5">Check shelf stock &amp; barcode offline</p>
              </div>
            </Link>

            <Link
              href="/receive"
              className="group rounded-3xl bg-white border border-slate-200 p-6 shadow-sm hover:border-indigo-400 hover:shadow transition flex flex-col justify-between min-h-[140px]"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-700">
                <PackageCheck className="h-6 w-6" />
              </div>
              <div className="mt-4">
                <h2 className="text-lg font-bold text-slate-900">Receive Delivery</h2>
                <p className="text-xs text-slate-500 mt-0.5">Add supplier orders to your stock</p>
              </div>
            </Link>
          </div>

          {/* Quick Status Strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-2xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Waiting to Sync</p>
              <p className={`text-2xl font-bold mt-0.5 ${pendingCount > 0 ? "text-amber-600" : "text-emerald-600"}`}>
                {pendingCount}
              </p>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Items Needing Review</p>
              <p className={`text-2xl font-bold mt-0.5 ${conflictCount > 0 ? "text-rose-600" : "text-slate-900"}`}>
                {conflictCount}
              </p>
            </div>
            <div className="rounded-2xl bg-white border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Last Updated</p>
              <p className="text-sm font-bold text-slate-900 mt-1.5 truncate">
                {lastSyncedAt ? new Date(lastSyncedAt).toLocaleTimeString() : "Just now"}
              </p>
            </div>
          </div>

          {/* Visual 4-Step "How Stock Works" Guide */}
          {showGuide && (
            <div className="rounded-3xl bg-white border border-sky-200 p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <HelpCircle className="h-4 w-4 text-sky-600" /> How StockPulse Works (4 Simple Steps)
                </h3>
                <button
                  onClick={() => setShowGuide(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 min-h-0"
                >
                  Hide
                </button>
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    step: "1",
                    title: "Add Product",
                    desc: "Create the item name & price in Products.",
                    href: "/products",
                    color: "bg-sky-50 border-sky-200 text-sky-900",
                    badge: "bg-sky-600",
                  },
                  {
                    step: "2",
                    title: "Add Stock",
                    desc: "Put starting stock in Shop Floor or Backroom.",
                    href: "/products",
                    color: "bg-emerald-50 border-emerald-200 text-emerald-900",
                    badge: "bg-emerald-600",
                  },
                  {
                    step: "3",
                    title: "Move Stock",
                    desc: "Move items from Backroom → Shop Floor.",
                    href: "/transfer",
                    color: "bg-violet-50 border-violet-200 text-violet-900",
                    badge: "bg-violet-600",
                  },
                  {
                    step: "4",
                    title: "Sell (POS)",
                    desc: "Floor stock goes down automatically on each sale.",
                    href: "/pos",
                    color: "bg-amber-50 border-amber-200 text-amber-900",
                    badge: "bg-amber-600",
                  },
                ].map((s) => (
                  <Link
                    key={s.step}
                    href={s.href}
                    className={`rounded-2xl border p-3.5 transition hover:shadow-sm ${s.color}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-black text-white ${s.badge}`}>
                        {s.step}
                      </span>
                      <span className="text-sm font-bold">{s.title}</span>
                    </div>
                    <p className="text-xs opacity-85 mt-1.5 leading-snug">{s.desc}</p>
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Everyday Tools Grid */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">
              Store Operations &amp; Reports
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {[
                { href: "/products", title: "Products", desc: "Add items & edit prices", icon: Boxes },
                { href: "/staff", title: "My Team", desc: "Add cashiers & staff", icon: Users },
                { href: "/transfer", title: "Move Stock", desc: "Backroom to shop floor", icon: ArrowLeftRight },
                { href: "/count", title: "Stock Count", desc: "Check shelf quantities", icon: ClipboardCheck },
                { href: "/closeout", title: "End of Day", desc: "Cash drawer & expenses", icon: Wallet },
                { href: "/dashboard", title: "Reports", desc: "Sales, profit & alerts", icon: LayoutDashboard },
                { href: "/ledger", title: "History", desc: "Every stock change", icon: ScrollText },
                { href: "/conflicts", title: "Issues", desc: "Review alerts", icon: AlertTriangle },
                { href: "/labels", title: "Print Labels", desc: "QR & barcode stickers", icon: QrCode },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="rounded-2xl bg-white border border-slate-200 p-4 hover:border-sky-300 hover:shadow-sm transition flex flex-col gap-2"
                  >
                    <Icon className="h-5 w-5 text-slate-700" />
                    <div>
                      <h4 className="text-sm font-bold text-slate-900">{item.title}</h4>
                      <p className="text-xs text-slate-500">{item.desc}</p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Account & Advanced Device Settings (tucked away cleanly) */}
          <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <button
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <Settings className="h-4 w-4" />
                Device &amp; Backup Settings
                {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDownloadBackup}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" /> Backup Data
                </button>
                <button
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </button>
              </div>
            </div>

            {showAdvanced && (
              <form
                onSubmit={handleSaveDevice}
                className="border-t border-slate-100 bg-slate-50 p-4 grid sm:grid-cols-3 gap-3 items-end"
              >
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Terminal Name / ID
                  </label>
                  <input
                    type="text"
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Sync Access Key
                  </label>
                  <input
                    type="password"
                    value={deviceToken}
                    onChange={(e) => setDeviceToken(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800"
                >
                  Save &amp; Sync Now
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
