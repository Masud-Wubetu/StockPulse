import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalQtySchema } from "@/lib/contracts";
import { toMilli, fromMilli } from "@/lib/decimal";

const submitCountSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        countedQty: decimalQtySchema,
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
  const parsed = submitCountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_SUBMIT" }, { status: 400 });
  }

  const out = await withTransaction(async (client) => {
    const ccRes = await client.query(
      `SELECT id, branch_id, location_id, status FROM cycle_counts WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (ccRes.rows.length === 0) return { status: 404 as const, error: "COUNT_NOT_FOUND" };
    const cc = ccRes.rows[0];
    if (String(cc.branch_id) !== guard.user.branchId) return { status: 403 as const, error: "FORBIDDEN" };
    if (cc.status !== "OPEN") return { status: 409 as const, error: "COUNT_NOT_OPEN" };

    for (const item of parsed.data.items) {
      const balRes = await client.query(
        `SELECT on_hand FROM stock_balances WHERE product_id = $1 AND location_id = $2`,
        [item.productId, cc.location_id]
      );
      const sysQty = balRes.rows.length > 0 ? String(balRes.rows[0].on_hand) : "0.000";
      const variance = fromMilli(toMilli(item.countedQty) - toMilli(sysQty));

      await client.query(
        `UPDATE cycle_count_items
         SET system_qty = $1, counted_qty = $2, variance = $3
         WHERE count_id = $4 AND product_id = $5`,
        [sysQty, item.countedQty, variance, id, item.productId]
      );
    }

    await client.query(
      `UPDATE cycle_counts SET status = 'SUBMITTED', submitted_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [id]
    );
    return { status: 200 as const };
  });

  if (out.status !== 200) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true, status: "SUBMITTED" });
}
