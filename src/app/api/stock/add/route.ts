import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { positiveQtySchema } from "@/lib/contracts";
import { applyBalanceDeltaStrictTx, recordAuditLog } from "@/lib/ledger/service";

const addStockSchema = z.object({
  productId: z.string().min(1),
  locationId: z.string().min(1).optional(),
  qty: positiveQtySchema,
  note: z.string().max(300).optional(),
  idempotencyKey: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "STOREKEEPER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = addStockSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_STOCK_ADD", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const key = parsed.data.idempotencyKey || crypto.randomUUID();
  const out = await withTransaction(async (client) => {
    // Default to SHOP_FLOOR if no location specified
    let locId = parsed.data.locationId;
    if (!locId) {
      const lRes = await client.query(
        `SELECT id FROM locations WHERE branch_id = $1 AND type = 'SHOP_FLOOR' ORDER BY id ASC LIMIT 1`,
        [guard.user.branchId]
      );
      if (lRes.rows.length === 0) return { status: 404 as const, error: "LOCATION_NOT_FOUND" };
      locId = String(lRes.rows[0].id);
    }

    const result = await applyBalanceDeltaStrictTx(client, {
      productId: parsed.data.productId,
      locationId: locId,
      type: "RECEIPT",
      qtyDelta: parsed.data.qty,
      referenceType: "QUICK_ADD",
      referenceId: key.slice(0, 8).toUpperCase(),
      idempotencyKey: key,
      actorId: guard.user.userId,
      note: parsed.data.note || "Quick stock added",
    });

    await recordAuditLog(client, {
      branchId: guard.user.branchId,
      actorId: guard.user.userId,
      action: "QUICK_STOCK_ADDED",
      entityType: "PRODUCT",
      entityId: parsed.data.productId,
      details: { locationId: locId, qty: parsed.data.qty, newOnHand: result.newOnHand },
    });

    return { status: 200 as const, newOnHand: result.newOnHand, locationId: locId };
  });

  if (out.status !== 200) {
    return NextResponse.json({ error: out.error }, { status: out.status });
  }
  return NextResponse.json({ ok: true, newOnHand: out.newOnHand, locationId: out.locationId });
}
