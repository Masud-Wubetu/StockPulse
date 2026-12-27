import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionSecret, timingSafeEqualStrings } from "@/lib/env";

export type UserRole = "ADMIN" | "MANAGER" | "STOREKEEPER" | "CASHIER";

export interface SessionUser {
  userId: string;
  tenantId: string;
  branchId: string;
  email: string;
  name: string;
  role: UserRole;
  exp: number;
}

export const SESSION_COOKIE_NAME = "sp_session";

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateOpaqueToken(prefix = "sp_dev"): string {
  return `${prefix}_${crypto.randomBytes(24).toString("base64url")}`;
}

export async function hashSecret(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifySecret(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function signSession(user: Omit<SessionUser, "exp">, ttlSeconds = 60 * 60 * 24): string {
  const payload: SessionUser = {
    ...user,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts as [string, string];
  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(encoded)
    .digest("base64url");
  try {
    if (!timingSafeEqualStrings(sig, expectedSig)) return null;
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionUser;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    // Normalize tenantId for backwards compatibility with any pre-migration session
    if (!payload.tenantId) payload.tenantId = "1";
    return payload;
  } catch {
    return null;
  }
}

export async function getSessionFromRequest(req: NextRequest): Promise<SessionUser | null> {
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (cookieToken) {
    const user = verifySessionToken(cookieToken);
    if (user) return user;
  }
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const user = verifySessionToken(authHeader.slice(7).trim());
    if (user) return user;
  }
  return null;
}

export async function getServerSession(): Promise<SessionUser | null> {
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE_NAME)?.value);
}

export function requireRoles(
  user: SessionUser | null,
  allowed: UserRole[]
): { ok: true; user: SessionUser } | { ok: false; response: NextResponse } {
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 }),
    };
  }
  if (!allowed.includes(user.role)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "FORBIDDEN" }, { status: 403 }),
    };
  }
  return { ok: true, user };
}

export interface VerifiedDevice {
  deviceId: string;
  tenantId: string;
  branchId: string;
  label: string;
  revokedAt: string | null;
}

export async function verifyDeviceToken(
  req: NextRequest
): Promise<
  | { ok: true; device: VerifiedDevice }
  | { ok: false; status: number; error: string }
> {
  const rawToken =
    req.headers.get("x-device-token") ||
    (req.headers.get("authorization")?.startsWith("Device ")
      ? req.headers.get("authorization")!.slice(7).trim()
      : null);

  if (!rawToken) {
    return { ok: false, status: 401, error: "DEVICE_TOKEN_REQUIRED" };
  }

  const hash = hashToken(rawToken);
  const { rows } = await getPool().query(
    `SELECT device_id, tenant_id, branch_id, label, revoked_at
     FROM devices
     WHERE token_hash = $1`,
    [hash]
  );

  if (rows.length === 0) {
    return { ok: false, status: 401, error: "DEVICE_NOT_FOUND" };
  }

  const row = rows[0];
  if (row.revoked_at) {
    return { ok: false, status: 401, error: "DEVICE_REVOKED" };
  }

  return {
    ok: true,
    device: {
      deviceId: String(row.device_id),
      tenantId: String(row.tenant_id ?? "1"),
      branchId: String(row.branch_id),
      label: String(row.label),
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    },
  };
}
