import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { verifySecret } from "@/lib/auth/session";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/security/rate-limit";

const shiftLoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = shiftLoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const ip = getClientIp(req);
  const rl = await checkRateLimit(`shift:${ip}:${parsed.data.email.toLowerCase()}`, 10, 15 * 60);
  if (!rl.allowed) return rateLimitResponse(rl);

  const { rows } = await getPool().query(
    `SELECT id, tenant_id, branch_id, email, name, role, password_hash, is_active
     FROM users WHERE LOWER(email) = LOWER($1)`,
    [parsed.data.email]
  );
  if (rows.length === 0 || !rows[0].is_active) {
    return NextResponse.json({ error: "INVALID_CREDENTIALS" }, { status: 401 });
  }
  const u = rows[0];
  const valid = await verifySecret(parsed.data.password, String(u.password_hash));
  if (!valid) {
    return NextResponse.json({ error: "INVALID_CREDENTIALS" }, { status: 401 });
  }

  const rosterRes = await getPool().query(
    `SELECT id, name, role, shift_pin_hash
     FROM users
     WHERE branch_id = $1 AND is_active = TRUE AND shift_pin_hash IS NOT NULL`,
    [u.branch_id]
  );

  return NextResponse.json({
    user: {
      userId: String(u.id),
      tenantId: String(u.tenant_id ?? "1"),
      branchId: String(u.branch_id),
      name: String(u.name),
      role: u.role,
    },
    shiftRosterHashes: rosterRes.rows.map((r) => ({
      userId: String(r.id),
      name: String(r.name),
      role: r.role,
      pinHash: String(r.shift_pin_hash),
    })),
  });
}
