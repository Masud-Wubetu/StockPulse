import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalMoneySchema } from "@/lib/contracts";

const expenseSchema = z.object({
  category: z.enum(["TRANSPORT", "RENT", "UTILITIES", "SUPPLIES", "DAMAGE", "OTHER"]),
  amount: decimalMoneySchema.refine((v) => Number(v) > 0, "Amount must be > 0"),
  paidFrom: z.enum(["DRAWER_CASH", "BANK"]),
  note: z.string().max(400).optional(),
  idempotencyKey: z.string().uuid().optional(),
});

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { rows } = await getPool().query(
    `SELECT e.id, e.category, e.amount, e.paid_from, e.note, e.occurred_at, u.name AS recorded_by_name
     FROM expenses e
     JOIN users u ON u.id = e.recorded_by
     WHERE e.branch_id = $1
     ORDER BY e.occurred_at DESC
     LIMIT 100`,
    [session.branchId]
  );
  return NextResponse.json({ expenses: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "STOREKEEPER", "CASHIER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = expenseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_EXPENSE" }, { status: 400 });
  }

  const key = parsed.data.idempotencyKey || crypto.randomUUID();
  const { rows } = await getPool().query(
    `INSERT INTO expenses (branch_id, category, amount, paid_from, note, recorded_by, idempotency_key, occurred_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id, category, amount, paid_from, occurred_at`,
    [
      guard.user.branchId,
      parsed.data.category,
      parsed.data.amount,
      parsed.data.paidFrom,
      parsed.data.note ?? null,
      guard.user.userId,
      key,
    ]
  );

  return NextResponse.json({ expense: rows[0] ?? null }, { status: 201 });
}
