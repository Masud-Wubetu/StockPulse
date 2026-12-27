import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { verifyDeviceToken } from "@/lib/auth/session";
import { syncPushRequestSchema } from "@/lib/contracts";
import { processSyncEvent } from "@/lib/sync/processor";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/security/rate-limit";
import { logEvent } from "@/lib/logger";

export async function POST(req: NextRequest) {
  const deviceCheck = await verifyDeviceToken(req);
  if (!deviceCheck.ok) {
    return NextResponse.json({ error: deviceCheck.error }, { status: deviceCheck.status });
  }

  const ip = getClientIp(req);
  const rl = await checkRateLimit(`sync:${deviceCheck.device.deviceId}:${ip}`, 60, 60);
  if (!rl.allowed) return rateLimitResponse(rl);

  const body = await req.json().catch(() => null);
  const parsed = syncPushRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_SYNC_PAYLOAD", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const payload = parsed.data;
  if (payload.deviceId !== deviceCheck.device.deviceId) {
    return NextResponse.json({ error: "DEVICE_ID_MISMATCH" }, { status: 403 });
  }

  const results = [];
  for (const event of payload.events) {
    const res = await processSyncEvent(
      deviceCheck.device.branchId,
      deviceCheck.device.deviceId,
      event
    );
    results.push(res);
  }

  // Update device heartbeat (FR-SYN-05)
  await getPool().query(
    `UPDATE devices
     SET last_synced_at = NOW(), pending_queue = $1, updated_at = NOW()
     WHERE device_id = $2`,
    [payload.pendingQueueCount, deviceCheck.device.deviceId]
  );

  logEvent("info", "Sync push batch processed", {
    deviceId: deviceCheck.device.deviceId,
    branchId: deviceCheck.device.branchId,
    eventCount: payload.events.length,
  });

  return NextResponse.json({
    serverTime: new Date().toISOString(),
    results,
  });
}

