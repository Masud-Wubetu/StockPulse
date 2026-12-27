import Link from "next/link";

export default function OfflinePage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-900 p-6 text-white">
      <div className="max-w-md w-full rounded-2xl bg-slate-800 border border-slate-700 p-6 text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-sky-500/20 text-sky-400 font-bold text-lg">
          SP
        </div>
        <h1 className="text-xl font-bold">You are currently offline</h1>
        <p className="text-sm text-slate-300">
          This route isn&apos;t cached yet, but your Store Edge POS, Lookup, Receive, Transfer,
          Count, and Closeout tools remain available offline.
        </p>
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <Link
            href="/pos"
            className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
          >
            Open Offline POS
          </Link>
          <Link
            href="/app"
            className="rounded-xl border border-slate-600 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-700"
          >
            Store Shell
          </Link>
        </div>
      </div>
    </div>
  );
}
