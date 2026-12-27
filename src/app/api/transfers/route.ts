import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool, withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { positiveQtySchema } from "@/lib/contracts";
import { applyBalanceDeltaStrictTx, InsufficientStockError } from "@/lib/ledger/service";

const dispatchSchema = z.object({
  fromLocationId: z.string().min(1),
  toLocationId: z.string().min(1),
  note: z.string().max(300).optional(),
  idempotencyKey: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        qty: positiveQtySchema,
        lotCode: z.string().max(64).optional(),
      })
    )
    .min(1),
});

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { rows } = await getPool().query(
    `SELECT t.id, t.transfer_no, t.status, t.note, t.dispatched_at, t.received_at,
            fl.code AS from_code, fl.name AS from_name,
            tl.code AS to_code, tl.name AS to_name,
            COALESCE(
              json_agg(
                json_build_object(
                  'productId', ti.product_id,
                  'sku', p.sku,
                  'name', p.name,
                  'dispatchedQty', ti.dispatched_qty,
                  'receivedQty', ti.received_qty,
                  'lotCode', ti.lot_code
                )
              ) FILTER (WHERE ti.id IS NOT NULL), '[]'
            ) AS items
     FROM transfers t
     JOIN locations fl ON fl.id = t.from_location
     JOIN locations tl ON tl.id = t.to_location
     LEFT JOIN transfer_items ti ON ti.transfer_id = t.id
     LEFT JOIN products p ON p.id = ti.product_id
     WHERE t.branch_id = $1
     GROUP BY t.id, fl.code, fl.name, tl.code, tl.name
     ORDER BY t.dispatched_at DESC
     LIMIT 100`,
    [session.branchId]
  );
  return NextResponse.json({ transfers: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "STOREKEEPER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = dispatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_TRANSFER", details: parsed.error.flatten() }, { status: 400 });
  }

  const batchKey = parsed.data.idempotencyKey || crypto.randomUUID();
  const transferNo = `TRF-${String(Date.now()).slice(-6)}`;

  try {
    const created = await withTransaction(async (client) => {
      const transitRes = await client.query(
        `SELECT id FROM locations WHERE branch_id = $1 AND type = 'IN_TRANSIT' LIMIT 1`,
        [guard.user.branchId]
      );
      if (transitRes.rows.length === 0) {
        throw new Error("IN_TRANSIT_LOCATION_MISSING");
      }
      const inTransitId = String(transitRes.rows[0].id);

      const trfRes = await client.query(
        `INSERT INTO transfers (transfer_no, branch_id, from_location, to_location, in_transit_location, status, dispatched_by, note)
         VALUES ($1, $2, $3, $4, $5, 'IN_TRANSIT', $6, $7)
         RETURNING id, transfer_no, status`,
        [
          transferNo,
          guard.user.branchId,
          parsed.data.fromLocationId,
          parsed.data.toLocationId,
          inTransitId,
          guard.user.userId,
          parsed.data.note ?? null,
        ]
      );
      const transferId = String(trfRes.rows[0].id);

      for (const item of parsed.data.items) {
        await client.query(
          `INSERT INTO transfer_items (transfer_id, product_id, dispatched_qty, lot_code)
           VALUES ($1, $2, $3, $4)`,
          [transferId, item.productId, item.qty, item.lotCode ?? null]
        );
        // Move stock from source -> IN_TRANSIT
        await applyBalanceDeltaStrictTx(client, {
          productId: item.productId,
          locationId: parsed.data.fromLocationId,
          type: "TRANSFER_OUT",
          qtyDelta: `-${item.qty}`,
          referenceType: "TRANSFER",
          referenceId: transferNo,
          idempotencyKey: `${batchKey}:out:${item.productId}`,
          actorId: guard.user.userId,
          note: `Dispatch ${transferNo}`,
        });
        await applyBalanceDeltaStrictTx(client, {
          productId: item.productId,
          locationId: inTransitId,
          type: "TRANSFER_IN",
          qtyDelta: item.qty,
          referenceType: "TRANSFER",
          referenceId: transferNo,
          idempotencyKey: `${batchKey}:transit:${item.productId}`,
          actorId: guard.user.userId,
          note: `In-transit ${transferNo}`,
        });
      }

      return trfRes.rows[0];
    });

    return NextResponse.json({ transfer: created, qrPayload: `INV:T:${created.transfer_no}` }, { status: 201 });
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return NextResponse.json({ error: "INSUFFICIENT_STOCK", message: err.message }, { status: 409 });
    }
    throw err;
  }
}
