import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { applyBalanceDeltaStrictTx, recordAuditLog } from "@/lib/ledger/service";
import { toMilli } from "@/lib/decimal";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const batchKey = crypto.randomUUID();

  const out = await withTransaction(async (client) => {
    const ccRes = await client.query(
      `SELECT id, count_no, branch_id, location_id, status FROM cycle_counts WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (ccRes.rows.length === 0) return { status: 404 as const, error: "COUNT_NOT_FOUND" };
    const cc = ccRes.rows[0];
    if (String(cc.branch_id) !== guard.user.branchId) return { status: 403 as const, error: "FORBIDDEN" };
    if (cc.status !== "SUBMITTED") return { status: 409 as const, error: "COUNT_NOT_SUBMITTED" };

    const itemsRes = await client.query(
      `SELECT product_id, variance FROM cycle_count_items WHERE count_id = $1 AND variance IS NOT NULL`,
      [id]
    );

    for (const item of itemsRes.rows) {
      const varStr = String(item.variance);
      if (toMilli(varStr) === 0n) continue;
      await applyBalanceDeltaStrictTx(client, {
        productId: String(item.product_id),
        locationId: String(cc.location_id),
        type: "ADJUSTMENT",
        qtyDelta: varStr,
        referenceType: "STOCKTAKE",
        referenceId: String(cc.count_no),
        idempotencyKey: `${batchKey}:adj:${item.product_id}`,
        actorId: guard.user.userId,
        note: `Approved cycle count ${cc.count_no}`,
      });
    }

    await client.query(
      `UPDATE cycle_counts
       SET status = 'APPROVED', approved_by = $1, approved_at = NOW(), updated_at = NOW()
       WHERE id = $2`,
      [guard.user.userId, id]
    );

    await recordAuditLog(client, {
      branchId: guard.user.branchId,
      actorId: guard.user.userId,
      action: "CYCLE_COUNT_APPROVED",
      entityType: "CYCLE_COUNT",
      entityId: String(id),
      details: { countNo: cc.count_no },
    });

    return { status: 200 as const };
  });

  if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true, status: "APPROVED" });
}
