import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, verifyDeviceToken } from "@/lib/auth/session";
import { syncPullQuerySchema } from "@/lib/contracts";

function encodeCursor(updatedAt: string, id: string): string {
  return Buffer.from(`${updatedAt}|${id}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string | undefined): { updatedAt: string; id: string } | null {
  if (!cursor) return null;
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const [updatedAt, id] = decoded.split("|");
    if (!updatedAt || !id) return null;
    return { updatedAt, id };
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  // Allow either a valid enrolled device token or an authenticated session
  let branchId: string | null = null;
  const deviceCheck = await verifyDeviceToken(req);
  if (deviceCheck.ok) {
    branchId = deviceCheck.device.branchId;
  } else if (deviceCheck.error === "DEVICE_REVOKED") {
    return NextResponse.json({ error: "DEVICE_REVOKED" }, { status: 401 });
  } else {
    const session = await getSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }
    branchId = session.branchId;
  }

  const sp = req.nextUrl.searchParams;
  const parsed = syncPullQuerySchema.safeParse({
    branchId: sp.get("branchId") || branchId,
    cursor: sp.get("cursor") || undefined,
    limit: sp.get("limit") || 500,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_QUERY" }, { status: 400 });
  }

  // Enforce branch isolation (NFR-09)
  if (parsed.data.branchId !== branchId) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }

  const cur = decodeCursor(parsed.data.cursor);
  const since = cur?.updatedAt ?? "1970-01-01T00:00:00.000Z";
  const limit = parsed.data.limit;
  const pool = getPool();

  const [productsRes, codesRes, locationsRes, customersRes, balancesRes, shiftRes] =
    await Promise.all([
      pool.query(
        `SELECT id, sku, name, category, unit, sell_price, unit_cost, reorder_pt, safety_stk, track_expiry, is_active, updated_at
         FROM products
         WHERE updated_at > $1::timestamptz
         ORDER BY updated_at ASC, id ASC
         LIMIT $2`,
        [since, limit]
      ),
      pool.query(
        `SELECT code, product_id, code_type, pack_multiplier, is_active, updated_at
         FROM product_codes
         WHERE updated_at > $1::timestamptz
         ORDER BY updated_at ASC, code ASC
         LIMIT $2`,
        [since, limit]
      ),
      pool.query(
        `SELECT id, branch_id, code, name, type, is_active, updated_at
         FROM locations
         WHERE branch_id = $1 AND updated_at > $2::timestamptz
         ORDER BY updated_at ASC, id ASC`,
        [branchId, since]
      ),
      pool.query(
        `SELECT id, name, phone, credit_limit, balance_due, is_active, updated_at
         FROM customers
         WHERE branch_id = $1 AND updated_at > $2::timestamptz
         ORDER BY updated_at ASC, id ASC`,
        [branchId, since]
      ),
      pool.query(
        `SELECT sb.product_id, sb.location_id, sb.on_hand, sb.reserved, sb.has_conflict, sb.updated_at
         FROM stock_balances sb
         JOIN locations l ON l.id = sb.location_id
         WHERE l.branch_id = $1 AND sb.updated_at > $2::timestamptz
         ORDER BY sb.updated_at ASC, sb.product_id ASC, sb.location_id ASC
         LIMIT $3`,
        [branchId, since, limit]
      ),
      pool.query(
        `SELECT id, name, role, shift_pin_hash
         FROM users
         WHERE branch_id = $1 AND is_active = TRUE AND shift_pin_hash IS NOT NULL`,
        [branchId]
      ),
    ]);

  // Calculate next composite cursor from latest updated_at seen
  let latestTs = since;
  let latestId = cur?.id ?? "0";
  const trackLatest = (tsVal: unknown, idVal: unknown) => {
    const iso = new Date(String(tsVal)).toISOString();
    if (iso > latestTs) {
      latestTs = iso;
      latestId = String(idVal);
    }
  };
  for (const r of productsRes.rows) trackLatest(r.updated_at, r.id);
  for (const r of codesRes.rows) trackLatest(r.updated_at, r.code);
  for (const r of balancesRes.rows) trackLatest(r.updated_at, `${r.product_id}:${r.location_id}`);

  if (deviceCheck.ok) {
    await pool.query(
      `UPDATE devices SET last_synced_at = NOW(), updated_at = NOW() WHERE device_id = $1`,
      [deviceCheck.device.deviceId]
    );
  }

  return NextResponse.json({
    serverTime: new Date().toISOString(),
    nextCursor: encodeCursor(latestTs, latestId),
    hasMore: productsRes.rows.length === limit || balancesRes.rows.length === limit,
    products: productsRes.rows.map((p) => ({
      id: String(p.id),
      sku: String(p.sku),
      name: String(p.name),
      category: String(p.category),
      unit: String(p.unit),
      sellPrice: String(p.sell_price),
      costSnapshot: String(p.unit_cost),
      reorderPt: String(p.reorder_pt),
      safetyStk: String(p.safety_stk),
      trackExpiry: Boolean(p.track_expiry),
      isActive: Boolean(p.is_active),
      updatedAt: new Date(String(p.updated_at)).toISOString(),
    })),
    productCodes: codesRes.rows.map((c) => ({
      code: String(c.code),
      productId: String(c.product_id),
      codeType: String(c.code_type),
      packMultiplier: String(c.pack_multiplier),
      isActive: Boolean(c.is_active),
    })),
    locations: locationsRes.rows.map((l) => ({
      id: String(l.id),
      branchId: String(l.branch_id),
      code: String(l.code),
      name: String(l.name),
      type: String(l.type),
    })),
    customers: customersRes.rows.map((c) => ({
      id: String(c.id),
      name: String(c.name),
      phone: c.phone ? String(c.phone) : null,
      creditLimit: String(c.credit_limit),
      balanceDue: String(c.balance_due),
    })),
    balances: balancesRes.rows.map((b) => ({
      productId: String(b.product_id),
      locationId: String(b.location_id),
      onHand: String(b.on_hand),
      reserved: String(b.reserved),
      hasConflict: Boolean(b.has_conflict),
      updatedAt: new Date(String(b.updated_at)).toISOString(),
    })),
    shiftRosterHashes: shiftRes.rows.map((u) => ({
      userId: String(u.id),
      name: String(u.name),
      role: String(u.role),
      pinHash: String(u.shift_pin_hash),
    })),
  });
}
