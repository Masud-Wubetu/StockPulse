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
} from "lucide-react";
import { SyncTriggerButton } from "./PwaProvider";

const EDGE_LINKS = [
  { href: "/app", label: "Shell", icon: Home },
  { href: "/pos", label: "POS", icon: ShoppingCart },
  { href: "/receive", label: "Receive", icon: PackageCheck },
  { href: "/transfer", label: "Transfer", icon: ArrowLeftRight },
  { href: "/count", label: "Count", icon: ClipboardCheck },
  { href: "/closeout", label: "Closeout", icon: Wallet },
  { href: "/lookup", label: "Lookup", icon: Search },
];

const OWNER_LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/ledger", label: "Ledger", icon: ScrollText },
  { href: "/conflicts", label: "Conflicts", icon: AlertTriangle },
  { href: "/labels", label: "Labels", icon: QrCode },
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

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <header className="no-print sticky top-0 z-30 bg-slate-900 text-white border-b border-slate-800">
        <div className="mx-auto max-w-7xl px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/app"
              className="flex items-center gap-2 font-bold tracking-tight text-sky-400 shrink-0"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300 text-xs font-black">
                SP
              </span>
              <span className="hidden sm:inline text-white">StockPulse</span>
            </Link>
            <div className="min-w-0">
              <h1 className="truncate text-sm sm:text-base font-semibold leading-tight">{title}</h1>
              {subtitle && <p className="truncate text-xs text-slate-400">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                online
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "bg-rose-500/20 text-rose-200 border border-rose-500/30"
              }`}
            >
              {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              {online ? "Online" : "Offline"}
            </span>
            <SyncTriggerButton />
          </div>
        </div>

        <nav className="mx-auto max-w-7xl px-2 pb-2 flex items-center gap-1 overflow-x-auto">
          {[...EDGE_LINKS, ...OWNER_LINKS].map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap transition ${
                  active
                    ? "bg-sky-600 text-white shadow-sm"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 mx-auto w-full max-w-7xl p-4 sm:p-6">{children}</main>
    </div>
  );
}
