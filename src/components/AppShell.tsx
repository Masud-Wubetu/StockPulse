"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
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
  Home,
  Wifi,
  WifiOff,
  Boxes,
  Menu,
  X,
  Users,
} from "lucide-react";
import { SyncTriggerButton } from "./PwaProvider";
import { InstallAppButton } from "./InstallAppButton";

const PRIMARY_LINKS = [
  { href: "/app", label: "Home", icon: Home },
  { href: "/pos", label: "Sell (POS)", icon: ShoppingCart },
  { href: "/lookup", label: "Find Item", icon: Search },
  { href: "/products", label: "Products", icon: Boxes },
  { href: "/receive", label: "Receive", icon: PackageCheck },
];

const MORE_LINKS = [
  { href: "/staff", label: "My Team", desc: "Hire & control employee access", icon: Users },
  { href: "/transfer", label: "Move Stock", desc: "Backroom to shop floor", icon: ArrowLeftRight },
  { href: "/count", label: "Stock Count", desc: "Count items on shelves", icon: ClipboardCheck },
  { href: "/closeout", label: "End of Day", desc: "Cash drawer & expenses", icon: Wallet },
  { href: "/dashboard", label: "Reports", desc: "Sales, profit & alerts", icon: LayoutDashboard },
  { href: "/ledger", label: "History", desc: "Every stock change", icon: ScrollText },
  { href: "/conflicts", label: "Issues", desc: "Items needing review", icon: AlertTriangle },
  { href: "/labels", label: "Print Labels", desc: "QR & barcode stickers", icon: QrCode },
];

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [online, setOnline] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    setOnline(navigator.onLine);
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      {/* Top Bar */}
      <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200 shadow-xs">
        <div className="mx-auto max-w-7xl px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/app"
              className="flex items-center gap-2.5 font-bold tracking-tight text-slate-900 shrink-0"
            >
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-sky-600 text-white text-xs font-black shadow-sm">
                SP
              </span>
              <span className="hidden sm:inline text-base">StockPulse</span>
            </Link>
            <div className="h-6 w-px bg-slate-200 hidden sm:block" />
            <div className="min-w-0">
              <h1 className="truncate text-sm sm:text-base font-bold text-slate-900 leading-tight">
                {title}
              </h1>
              {subtitle && <p className="truncate text-xs text-slate-500 hidden sm:block">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                online
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-rose-50 text-rose-700 border border-rose-200"
              }`}
              title={online ? "Connected to internet" : "Working offline — sales save locally"}
            >
              {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{online ? "Online" : "Offline"}</span>
            </span>
            <InstallAppButton />
            <SyncTriggerButton />
            <button
              onClick={() => setMoreOpen(true)}
              className="hidden md:inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <Menu className="h-4 w-4" /> More
            </button>
          </div>
        </div>

        {/* Clean Desktop Navigation */}
        <nav className="hidden md:flex mx-auto max-w-7xl px-4 pb-2.5 items-center gap-1.5">
          {PRIMARY_LINKS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? "bg-sky-600 text-white shadow-sm"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          <Link
            href="/closeout"
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              pathname === "/closeout"
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <Wallet className="h-4 w-4" /> End of Day
          </Link>
          <Link
            href="/dashboard"
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
              pathname === "/dashboard"
                ? "bg-sky-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            <LayoutDashboard className="h-4 w-4" /> Reports
          </Link>
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-5 pb-24 md:pb-8 sm:px-6">
        {children}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="no-print md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200 px-1 py-1.5 flex items-center justify-around shadow-[0_-4px_12px_rgba(0,0,0,0.04)]">
        {[
          { href: "/app", label: "Home", icon: Home },
          { href: "/pos", label: "Sell", icon: ShoppingCart },
          { href: "/lookup", label: "Find", icon: Search },
          { href: "/receive", label: "Stock", icon: PackageCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold ${
                active ? "text-sky-600 bg-sky-50" : "text-slate-500"
              }`}
            >
              <Icon className="h-5 w-5" />
              {item.label}
            </Link>
          );
        })}
        <button
          onClick={() => setMoreOpen(true)}
          className="flex flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-slate-500 min-h-0"
        >
          <Menu className="h-5 w-5" />
          More
        </button>
      </nav>

      {/* Slide-over More Menu Drawer */}
      {moreOpen && (
        <div className="no-print fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
          <div
            className="flex-1"
            onClick={() => setMoreOpen(false)}
          />
          <div className="w-80 max-w-[90vw] bg-white h-full shadow-2xl p-5 flex flex-col gap-4 overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">All Tools</h2>
                <p className="text-xs text-slate-500">Everything else in StockPulse</p>
              </div>
              <button
                onClick={() => setMoreOpen(false)}
                className="rounded-xl p-2 hover:bg-slate-100 min-h-0"
                aria-label="Close menu"
              >
                <X className="h-5 w-5 text-slate-600" />
              </button>
            </div>

            <div className="space-y-1">
              <p className="px-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Daily Counter
              </p>
              {PRIMARY_LINKS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold ${
                      active ? "bg-sky-50 text-sky-700" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </div>

            <div className="space-y-1 pt-2 border-t border-slate-100">
              <p className="px-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Operations &amp; Reports
              </p>
              {MORE_LINKS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-start gap-3 rounded-xl px-3 py-2.5 transition ${
                      active ? "bg-sky-50 text-sky-700" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className="h-4 w-4 mt-0.5 shrink-0" />
                    <div>
                      <p className="text-sm font-semibold leading-tight">{item.label}</p>
                      <p className="text-xs text-slate-500">{item.desc}</p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
