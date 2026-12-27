import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import {
  generateOpaqueToken,
  getSessionFromRequest,
  hashToken,
  requireRoles,
} from "@/lib/auth/session";

const enrollSchema = z.object({
  action: z.enum(["enroll", "revoke"]).default("enroll"),
  deviceId: z.string().min(3).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  branchId: z.string().optional(),
  label: z.string().min(1).max(80).optional(),
});

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const { rows } = await getPool().query(
    `SELECT device_id, branch_id, label, last_synced_at, pending_queue, revoked_at, created_at
     FROM devices
     WHERE branch_id = $1
     ORDER BY created_at DESC`,
    [guard.user.branchId]
  );

  return NextResponse.json({ devices: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = enrollSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_REQUEST", details: parsed.error.flatten() }, { status: 400 });
  }

  const branchId = parsed.data.branchId || guard.user.branchId;
  if (parsed.data.action === "revoke") {
    const { rowCount } = await getPool().query(
      `UPDATE devices SET revoked_at = NOW(), updated_at = NOW()
       WHERE device_id = $1 AND branch_id = $2`,
      [parsed.data.deviceId, branchId]
    );
    if (!rowCount) {
      return NextResponse.json({ error: "DEVICE_NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ deviceId: parsed.data.deviceId, status: "REVOKED" });
  }

  const rawToken = generateOpaqueToken("sp_dev");
  const tokenHash = hashToken(rawToken);
  await getPool().query(
    `INSERT INTO devices (device_id, branch_id, label, token_hash, revoked_at)
     VALUES ($1, $2, $3, $4, NULL)
     ON CONFLICT (device_id) DO UPDATE
       SET token_hash = EXCLUDED.token_hash,
           label = EXCLUDED.label,
           revoked_at = NULL,
           updated_at = NOW()`,
    [parsed.data.deviceId, branchId, parsed.data.label || "Store Terminal", tokenHash]
  );

  return NextResponse.json({
    deviceId: parsed.data.deviceId,
    branchId,
    deviceToken: rawToken, // returned once on enrollment
  });
}
