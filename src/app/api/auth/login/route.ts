import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { SESSION_COOKIE_NAME, signSession, verifySecret } from "@/lib/auth/session";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/security/rate-limit";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_CREDENTIALS_FORMAT" }, { status: 400 });
  }

  const ip = getClientIp(req);
  const rl = await checkRateLimit(`login:${ip}:${parsed.data.email.toLowerCase()}`, 10, 15 * 60);
  if (!rl.allowed) return rateLimitResponse(rl);

  const { rows } = await getPool().query(
    `SELECT id, tenant_id, branch_id, email, name, role, password_hash, is_active
     FROM users
     WHERE LOWER(email) = LOWER($1)`,
    [parsed.data.email]
  );

  if (rows.length === 0 || !rows[0].is_active) {
    return NextResponse.json({ error: "INVALID_CREDENTIALS" }, { status: 401 });
  }

  const user = rows[0];
  const valid = await verifySecret(parsed.data.password, String(user.password_hash));
  if (!valid) {
    return NextResponse.json({ error: "INVALID_CREDENTIALS" }, { status: 401 });
  }

  const sessionPayload = {
    userId: String(user.id),
    tenantId: String(user.tenant_id ?? "1"),
    branchId: String(user.branch_id),
    email: String(user.email),
    name: String(user.name),
    role: user.role,
  };

  const token = signSession(sessionPayload);
  const res = NextResponse.json({ user: sessionPayload });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24,
  });
  return res;
}
