import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, hashSecret, requireRoles } from "@/lib/auth/session";

const createStaffSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email(),
  password: z.string().min(6).max(100),
  role: z.enum(["MANAGER", "STOREKEEPER", "CASHIER"]),
});

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const { rows } = await getPool().query(
    `SELECT id, name, email, role, is_active, created_at
     FROM users
     WHERE branch_id = $1
     ORDER BY role ASC, name ASC`,
    [guard.user.branchId]
  );

  return NextResponse.json({ staff: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  // Only Owner (ADMIN) can hire/add staff accounts
  const guard = requireRoles(session, ["ADMIN"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = createStaffSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_STAFF_INPUT", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const passwordHash = await hashSecret(parsed.data.password);
  try {
    const { rows } = await getPool().query(
      `INSERT INTO users (branch_id, email, name, role, password_hash, is_active)
       VALUES ($1, LOWER($2), $3, $4::user_role, $5, TRUE)
       RETURNING id, name, email, role, is_active, created_at`,
      [
        guard.user.branchId,
        parsed.data.email.trim(),
        parsed.data.name.trim(),
        parsed.data.role,
        passwordHash,
      ]
    );
    return NextResponse.json({ member: rows[0] }, { status: 201 });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json({ error: "EMAIL_ALREADY_EXISTS" }, { status: 409 });
    }
    throw err;
  }
}
