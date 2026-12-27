"use client";

import React, { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";

interface ConflictRow {
  id: string;
  device_id: string;
  reason: string;
  payload: Record<string, unknown>;
  resolved: boolean;
  resolution_note: string | null;
  created_at: string;
}

export default function ConflictsPage() {
  const [conflicts, setConflicts] = useState<ConflictRow[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const res = await fetch(`/api/conflicts?all=${showAll}`);
    if (!res.ok) {
      setMsg("Sign in as Admin or Manager on /app to view sync conflicts.");
      return;
    }
    const d = await res.json();
    setConflicts(d.conflicts || []);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showAll]);

  const handleResolve = async (id: string) => {
    const note = notes[id] || "Reviewed and reconciled";
    const res = await fetch(`/api/conflicts/${id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resolutionNote: note }),
    });
    if (!res.ok) {
      setMsg("Failed to resolve conflict.");
      return;
    }
    setMsg(`Conflict #${id} marked resolved.`);
    await load();
  };

  return (
    <AppShell title="Conflicts & Exceptions Queue" subtitle="Offline oversells, clock-drift flags & transfer discrepancies">
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
            Show resolved conflicts
          </label>
        </div>

        {msg && <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2 text-sm text-sky-900">{msg}</div>}

        {conflicts.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-sm text-slate-400">
            No conflicts to review.
          </div>
        ) : (
          <div className="space-y-3">
            {conflicts.map((c) => (
              <div key={c.id} className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="rounded-full bg-orange-100 text-orange-800 px-2.5 py-0.5 text-xs font-bold">
                      {c.reason}
                    </span>
                    <span className="ml-2 font-mono text-xs text-slate-500">
                      Device: {c.device_id} · {new Date(c.created_at).toLocaleString()}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-slate-500">
                    {c.resolved ? "RESOLVED" : "OPEN"}
                  </span>
                </div>

                <pre className="overflow-x-auto rounded-lg bg-slate-50 p-2.5 text-[11px] font-mono text-slate-700">
                  {JSON.stringify(c.payload, null, 2)}
                </pre>

                {!c.resolved ? (
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      placeholder="Resolution note…"
                      value={notes[c.id] || ""}
                      onChange={(e) => setNotes((p) => ({ ...p, [c.id]: e.target.value }))}
                      className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                    />
                    <button
                      onClick={() => handleResolve(c.id)}
                      className="rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white"
                    >
                      Mark Resolved
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-emerald-700">Resolution: {c.resolution_note}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
