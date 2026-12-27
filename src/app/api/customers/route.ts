import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalMoneySchema } from "@/lib/contracts";

const createCustomerSchema = z.object({
  name: z.string().min(2).max(120),
  phone: z.string().max(40).optional(),
  creditLimit: decimalMoneySchema.default("0.00"),
});

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { rows } = await getPool().query(
    `SELECT id, name, phone, credit_limit, balance_due, is_active, updated_at
     FROM customers
     WHERE branch_id = $1
     ORDER BY name ASC`,
    [session.branchId]
  );
  return NextResponse.json({ customers: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = createCustomerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_CUSTOMER" }, { status: 400 });
  }

  const { rows } = await getPool().query(
    `INSERT INTO customers (branch_id, name, phone, credit_limit)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, phone, credit_limit, balance_due`,
    [guard.user.branchId, parsed.data.name, parsed.data.phone ?? null, parsed.data.creditLimit]
  );
  return NextResponse.json({ customer: rows[0] }, { status: 201 });
}
