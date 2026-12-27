import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalMoneySchema } from "@/lib/contracts";

const repaySchema = z.object({
  amount: decimalMoneySchema.refine((v) => Number(v) > 0, "Amount must be > 0"),
  idempotencyKey: z.string().uuid().optional(),
  note: z.string().max(300).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "CASHIER"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = repaySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_REPAYMENT" }, { status: 400 });
  }

  const key = parsed.data.idempotencyKey || crypto.randomUUID();

  const res = await withTransaction(async (client) => {
    const custCheck = await client.query(
      "SELECT id, branch_id, balance_due FROM customers WHERE id = $1 FOR UPDATE",
      [id]
    );
    if (custCheck.rows.length === 0) return { status: 404 as const, error: "CUSTOMER_NOT_FOUND" };
    if (String(custCheck.rows[0].branch_id) !== guard.user.branchId) {
      return { status: 403 as const, error: "FORBIDDEN" };
    }

    const ins = await client.query(
      `INSERT INTO customer_ledger (customer_id, entry_type, amount, reference_id, idempotency_key, actor_id, note)
       VALUES ($1, 'REPAYMENT', $2, 'REPAY', $3, $4, $5)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [id, `-${parsed.data.amount}`, key, guard.user.userId, parsed.data.note ?? "Customer repayment"]
    );
    if (ins.rows.length === 0) {
      return { status: 200 as const, duplicate: true, balanceDue: String(custCheck.rows[0].balance_due) };
    }

    const upd = await client.query(
      `UPDATE customers
       SET balance_due = balance_due - $1, updated_at = NOW()
       WHERE id = $2
       RETURNING balance_due`,
      [parsed.data.amount, id]
    );
    return { status: 200 as const, duplicate: false, balanceDue: String(upd.rows[0].balance_due) };
  });

  if (res.status !== 200) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }
  return NextResponse.json({ ok: true, duplicate: res.duplicate, balanceDue: res.balanceDue });
}
