import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { positiveQtySchema, decimalMoneySchema } from "@/lib/contracts";
import { applyBalanceDeltaStrictTx, recordAuditLog } from "@/lib/ledger/service";
import { calculateWAC, toMilli, fromMilli } from "@/lib/decimal";

const receiveSchema = z.object({
  locationId: z.string().min(1),
  idempotencyKey: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        receivedQty: positiveQtySchema,
        unitCost: decimalMoneySchema.optional(),
        lotCode: z.string().max(64).optional(),
        expiresAt: z.string().optional(),
      })
    )
    .min(1),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "STOREKEEPER"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = receiveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_RECEIPT", details: parsed.error.flatten() }, { status: 400 });
  }

  const batchKey = parsed.data.idempotencyKey || crypto.randomUUID();

  const out = await withTransaction(async (client) => {
    const poRes = await client.query(
      `SELECT id, po_no, status, branch_id FROM purchase_orders WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (poRes.rows.length === 0) return { status: 404 as const, error: "PO_NOT_FOUND" };
    const po = poRes.rows[0];
    if (String(po.branch_id) !== guard.user.branchId) return { status: 403 as const, error: "FORBIDDEN" };
    if (!["APPROVED", "ON_ORDER", "PARTIAL"].includes(String(po.status))) {
      return { status: 409 as const, error: "PO_NOT_RECEIVABLE" };
    }

    for (const item of parsed.data.items) {
      const poiRes = await client.query(
        `SELECT id, ordered_qty, received_qty, unit_cost
         FROM purchase_order_items
         WHERE po_id = $1 AND product_id = $2
         FOR UPDATE`,
        [id, item.productId]
      );
      if (poiRes.rows.length === 0) {
        return { status: 400 as const, error: "PRODUCT_NOT_ON_PO" };
      }
      const poi = poiRes.rows[0];
      const nextRecv = toMilli(String(poi.received_qty)) + toMilli(item.receivedQty);
      if (nextRecv > toMilli(String(poi.ordered_qty))) {
        return { status: 409 as const, error: "EXCESS_QUANTITY_REJECTED" };
      }

      // Compute updated WAC (FR-PUR-01 & Section 3.2)
      const prodRes = await client.query(
        `SELECT unit_cost,
                COALESCE((SELECT SUM(on_hand) FROM stock_balances WHERE product_id = $1), 0) AS total_qty
         FROM products WHERE id = $1 FOR UPDATE`,
        [item.productId]
      );
      const currentCost = String(prodRes.rows[0].unit_cost);
      const currentQty = String(prodRes.rows[0].total_qty);
      const batchCost = item.unitCost ?? String(poi.unit_cost);
      const newWac = calculateWAC(currentQty, currentCost, item.receivedQty, batchCost);

      // Apply RECEIPT to immutable ledger and stock_balances
      await applyBalanceDeltaStrictTx(client, {
        productId: item.productId,
        locationId: parsed.data.locationId,
        type: "RECEIPT",
        qtyDelta: item.receivedQty,
        referenceType: "PO",
        referenceId: String(po.po_no),
        idempotencyKey: `${batchKey}:${item.productId}`,
        actorId: guard.user.userId,
        note: `PO receive ${po.po_no}`,
      });

      await client.query(
        `UPDATE purchase_order_items SET received_qty = $1 WHERE id = $2`,
        [fromMilli(nextRecv), poi.id]
      );
      await client.query(
        `UPDATE products SET unit_cost = $1, updated_at = NOW() WHERE id = $2`,
        [newWac, item.productId]
      );

      if (item.lotCode) {
        await client.query(
          `INSERT INTO batch_lots (product_id, location_id, lot_code, expires_at, on_hand)
           VALUES ($1, $2, $3, $4::date, $5)
           ON CONFLICT (product_id, location_id, lot_code)
           DO UPDATE SET on_hand = batch_lots.on_hand + EXCLUDED.on_hand, updated_at = NOW()`,
          [item.productId, parsed.data.locationId, item.lotCode, item.expiresAt ?? null, item.receivedQty]
        );
      }
    }

    const remRes = await client.query(
      `SELECT COUNT(*) FILTER (WHERE received_qty < ordered_qty) AS remaining
       FROM purchase_order_items WHERE po_id = $1`,
      [id]
    );
    const nextStatus = Number(remRes.rows[0].remaining) === 0 ? "RECEIVED" : "PARTIAL";
    await client.query(
      `UPDATE purchase_orders SET status = $1::po_status, updated_at = NOW() WHERE id = $2`,
      [nextStatus, id]
    );

    await recordAuditLog(client, {
      branchId: guard.user.branchId,
      actorId: guard.user.userId,
      action: "PO_RECEIVED",
      entityType: "PURCHASE_ORDER",
      entityId: String(id),
      details: { poNo: po.po_no, nextStatus },
    });

    return { status: 200 as const, poStatus: nextStatus };
  });

  if (out.status !== 200) {
    return NextResponse.json({ error: out.error }, { status: out.status });
  }
  return NextResponse.json({ ok: true, status: out.poStatus });
}
