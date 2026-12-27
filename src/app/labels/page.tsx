"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Printer } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { edgeDb } from "@/lib/db/dexie";

interface LabelEntry {
  title: string;
  code: string;
  svg: string;
}

export default function LabelsPage() {
  const [layout, setLayout] = useState<"a4" | "thermal">("a4");
  const [ecc, setEcc] = useState<"M" | "Q">("M");
  const [labels, setLabels] = useState<LabelEntry[]>([]);

  useEffect(() => {
    const build = async () => {
      const products = await edgeDb.products.toArray();
      const codes = await edgeDb.productCodes.toArray();
      const items: LabelEntry[] = [];

      const source =
        products.length > 0
          ? products.slice(0, 24).map((p) => {
              const unitCode = codes.find((c) => c.productId === p.id && c.codeType === "QR_UNIT");
              return { title: p.name, code: unitCode?.code || `INV:P:${p.sku}` };
            })
          : [
              { title: "Sample Coffee 500g", code: "INV:P:SKU-00412" },
              { title: "Sample Carton (×12)", code: "INV:C:CTN-00412-12" },
              { title: "Backroom Zone A2", code: "INV:L:BR1:BACK-A2" },
            ];

      for (const s of source) {
        const svg = await QRCode.toString(s.code, {
          type: "svg",
          errorCorrectionLevel: ecc,
          margin: 4, // quiet zone >= 4 modules (SRS Section 3.3)
          width: 140,
        });
        items.push({ ...s, svg });
      }
      setLabels(items);
    };
    build();
  }, [ecc]);

  return (
    <AppShell title="Printable QR Label Sheets" subtitle="FR-QR-03: ECC M/Q, 4-module quiet zone, A4 & thermal roll templates">
      <div className="space-y-4">
        <div className="no-print flex flex-wrap items-center gap-3 rounded-2xl bg-white border border-slate-200 p-4">
          <select
            value={layout}
            onChange={(e) => setLayout(e.target.value as "a4" | "thermal")}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="a4">A4 Sticker Grid (3 columns)</option>
            <option value="thermal">Thermal Roll (50×30 mm)</option>
          </select>
          <select
            value={ecc}
            onChange={(e) => setEcc(e.target.value as "M" | "Q")}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
          >
            <option value="M">ECC M (15% — clean shelves)</option>
            <option value="Q">ECC Q (25% — dusty warehouse)</option>
          </select>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700"
          >
            <Printer className="h-4 w-4" /> Print Labels
          </button>
        </div>

        <div
          className={
            layout === "a4"
              ? "label-grid-a4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
              : "label-grid-thermal flex flex-col gap-3 max-w-xs"
          }
        >
          {labels.map((l, idx) => (
            <div
              key={`${l.code}-${idx}`}
              className="label-card rounded-xl bg-white border border-slate-300 p-4 flex flex-col items-center text-center shadow-sm"
            >
              <div
                className="w-32 h-32 [&>svg]:w-full [&>svg]:h-full"
                dangerouslySetInnerHTML={{ __html: l.svg }}
              />
              <p className="mt-2 text-xs font-bold text-slate-900">{l.title}</p>
              <p className="font-mono text-[11px] text-slate-600">{l.code}</p>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
