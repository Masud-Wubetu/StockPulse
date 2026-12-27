import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalQtySchema } from "@/lib/contracts";
import { applyBalanceDeltaStrictTx, recordAuditLog } from "@/lib/ledger/service";
import { toMilli, fromMilli } from "@/lib/decimal";
import { getNotificationAdapter } from "@/lib/notifications/adapter";

const receiveTransferSchema = z.object({
  idempotencyKey: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        receivedQty: decimalQtySchema,
      })
    )
    .min(1),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "STOREKEEPER", "CASHIER"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = receiveTransferSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_TRANSFER_RECEIPT" }, { status: 400 });
  }

  const batchKey = parsed.data.idempotencyKey || crypto.randomUUID();
  let discrepancyAlert: { transferNo: string; variances: unknown[] } | null = null;

  const out = await withTransaction(async (client) => {
    const trfRes = await client.query(
      `SELECT id, transfer_no, branch_id, to_location, in_transit_location, status
       FROM transfers WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (trfRes.rows.length === 0) return { status: 404 as const, error: "TRANSFER_NOT_FOUND" };
    const trf = trfRes.rows[0];
    if (String(trf.branch_id) !== guard.user.branchId) return { status: 403 as const, error: "FORBIDDEN" };
    if (trf.status !== "IN_TRANSIT") return { status: 409 as const, error: "TRANSFER_ALREADY_CLOSED" };

    const variances: Array<{ productId: string; dispatchedQty: string; receivedQty: string; diff: string }> = [];

    for (const item of parsed.data.items) {
      const tiRes = await client.query(
        `SELECT id, dispatched_qty FROM transfer_items WHERE transfer_id = $1 AND product_id = $2 FOR UPDATE`,
        [id, item.productId]
      );
      if (tiRes.rows.length === 0) return { status: 400 as const, error: "ITEM_NOT_IN_TRANSFER" };
      const dispatchedQty = String(tiRes.rows[0].dispatched_qty);
      const diffMilli = toMilli(item.receivedQty) - toMilli(dispatchedQty);

      await client.query(
        `UPDATE transfer_items SET received_qty = $1 WHERE id = $2`,
        [item.receivedQty, tiRes.rows[0].id]
      );

      // Clear dispatched qty out of IN_TRANSIT
      await applyBalanceDeltaStrictTx(client, {
        productId: item.productId,
        locationId: String(trf.in_transit_location),
        type: "TRANSFER_OUT",
        qtyDelta: `-${dispatchedQty}`,
        referenceType: "TRANSFER",
        referenceId: String(trf.transfer_no),
        idempotencyKey: `${batchKey}:tclear:${item.productId}`,
        actorId: guard.user.userId,
        note: `Confirm ${trf.transfer_no}`,
      });

      // Add confirmed received qty to destination
      if (toMilli(item.receivedQty) > 0n) {
        await applyBalanceDeltaStrictTx(client, {
          productId: item.productId,
          locationId: String(trf.to_location),
          type: "TRANSFER_IN",
          qtyDelta: item.receivedQty,
          referenceType: "TRANSFER",
          referenceId: String(trf.transfer_no),
          idempotencyKey: `${batchKey}:in:${item.productId}`,
          actorId: guard.user.userId,
          note: `Received ${trf.transfer_no}`,
        });
      }

      if (diffMilli !== 0n) {
        variances.push({
          productId: item.productId,
          dispatchedQty,
          receivedQty: item.receivedQty,
          diff: fromMilli(diffMilli),
        });
      }
    }

    const nextStatus = variances.length > 0 ? "DISPUTED" : "RECEIVED";
    await client.query(
      `UPDATE transfers
       SET status = $1::transfer_status, received_by = $2, received_at = NOW(), updated_at = NOW()
       WHERE id = $3`,
      [nextStatus, guard.user.userId, id]
    );

    if (variances.length > 0) {
      await client.query(
        `INSERT INTO sync_conflicts (branch_id, idempotency_key, device_id, reason, payload)
         VALUES ($1, $2, 'web-transfer', 'TRANSFER_DISCREPANCY', $3::jsonb)`,
        [guard.user.branchId, batchKey, JSON.stringify({ transferNo: trf.transfer_no, variances })]
      );
      discrepancyAlert = { transferNo: String(trf.transfer_no), variances };
    }

    await recordAuditLog(client, {
      branchId: guard.user.branchId,
      actorId: guard.user.userId,
      action: nextStatus === "DISPUTED" ? "TRANSFER_DISPUTED" : "TRANSFER_RECEIVED",
      entityType: "TRANSFER",
      entityId: String(id),
      details: { transferNo: trf.transfer_no, variances },
    });

    return { status: 200 as const, transferStatus: nextStatus, variances };
  });

  if (discrepancyAlert) {
    const a = discrepancyAlert as { transferNo: string; variances: unknown[] };
    await getNotificationAdapter().send({
      title: `Transfer Discrepancy (${a.transferNo})`,
      body: `Received quantities did not match dispatched quantities. Flagged DISPUTED.`,
      severity: "CRITICAL",
      branchId: guard.user.branchId,
      metadata: a,
    });
  }

  if (out.status !== 200) {
    return NextResponse.json({ error: out.error }, { status: out.status });
  }
  return NextResponse.json({ ok: true, status: out.transferStatus, variances: out.variances });
}
