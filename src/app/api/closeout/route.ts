import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalMoneySchema } from "@/lib/contracts";
import { addMoney, subMoney, toCents } from "@/lib/decimal";
import { getNotificationAdapter } from "@/lib/notifications/adapter";

const closeoutSchema = z.object({
  openingFloat: decimalMoneySchema.default("0.00"),
  countedCash: decimalMoneySchema,
  note: z.string().max(300).optional(),
  idempotencyKey: z.string().uuid().optional(),
});

/**
 * GET /api/closeout — Blind Integrity (INV-07, TC-07):
 * Withholds expected_cash from CASHIER/STOREKEEPER clients prior to submission.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const isPrivileged = session.role === "ADMIN" || session.role === "MANAGER";
  const { rows } = await getPool().query(
    `SELECT id, cashier_id, opening_float, counted_cash, expected_cash, variance, note, closed_at
     FROM cash_reconciliations
     WHERE branch_id = $1
     ORDER BY closed_at DESC
     LIMIT 30`,
    [session.branchId]
  );

  return NextResponse.json({
    closeouts: rows.map((r) =>
      isPrivileged
        ? r
        : {
            id: r.id,
            counted_cash: r.counted_cash,
            note: r.note,
            closed_at: r.closed_at,
          }
    ),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "CASHIER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = closeoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_CLOSEOUT" }, { status: 400 });
  }

  const pool = getPool();
  // Calculate today's cash sales and drawer expenses server-side
  const [cashSalesRes, drawerExpRes, branchRes] = await Promise.all([
    pool.query(
      `SELECT COALESCE(SUM(sp.amount), 0) AS total
       FROM sale_payments sp
       JOIN sales s ON s.id = sp.sale_id
       WHERE s.branch_id = $1 AND s.status = 'COMPLETED'
         AND sp.method = 'CASH' AND s.sold_at >= CURRENT_DATE`,
      [guard.user.branchId]
    ),
    pool.query(
      `SELECT COALESCE(SUM(amount), 0) AS total
       FROM expenses
       WHERE branch_id = $1 AND paid_from = 'DRAWER_CASH'
         AND occurred_at >= CURRENT_DATE`,
      [guard.user.branchId]
    ),
    pool.query(`SELECT settings FROM branches WHERE id = $1`, [guard.user.branchId]),
  ]);

  const cashSales = String(cashSalesRes.rows[0].total);
  const drawerExpenses = String(drawerExpRes.rows[0].total);
  const expectedCash = subMoney(addMoney(parsed.data.openingFloat, cashSales), drawerExpenses);
  const variance = subMoney(parsed.data.countedCash, expectedCash);
  const tolerance = String(branchRes.rows[0]?.settings?.cashVarianceTolerance ?? "5.00");

  const key = parsed.data.idempotencyKey || crypto.randomUUID();
  const { rows } = await pool.query(
    `INSERT INTO cash_reconciliations (branch_id, cashier_id, opening_float, expected_cash, counted_cash, variance, note, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id, closed_at`,
    [
      guard.user.branchId,
      guard.user.userId,
      parsed.data.openingFloat,
      expectedCash,
      parsed.data.countedCash,
      variance,
      parsed.data.note ?? null,
      key,
    ]
  );

  const absVar = toCents(variance) < 0n ? -toCents(variance) : toCents(variance);
  if (absVar > toCents(tolerance)) {
    await getNotificationAdapter().send({
      title: `Cash Drawer Variance Alert`,
      body: `Cashier ${guard.user.name} closed with variance ${variance} (tolerance ±${tolerance}).`,
      severity: "CRITICAL",
      branchId: guard.user.branchId,
    });
  }

  // Only return expected_cash & variance to privileged roles or after submission
  const isPrivileged = guard.user.role === "ADMIN" || guard.user.role === "MANAGER";
  return NextResponse.json(
    {
      ok: true,
      closeoutId: rows[0]?.id ? String(rows[0].id) : null,
      countedCash: parsed.data.countedCash,
      ...(isPrivileged ? { expectedCash, variance } : { status: "RECORDED_BLIND" }),
    },
    { status: 201 }
  );
}
