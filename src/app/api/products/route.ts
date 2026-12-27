import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { createProductSchema } from "@/lib/contracts";
import { buildProductQR } from "@/lib/qr/grammar";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const { rows } = await getPool().query(
    `SELECT p.id, p.sku, p.name, p.category, p.unit, p.sell_price, p.unit_cost,
            p.reorder_pt, p.safety_stk, p.avg_daily_use, p.lead_time_days,
            p.track_expiry, p.is_active, p.updated_at,
            COALESCE(
              json_agg(
                json_build_object('code', pc.code, 'codeType', pc.code_type, 'packMultiplier', pc.pack_multiplier)
              ) FILTER (WHERE pc.code IS NOT NULL), '[]'
            ) AS codes
     FROM products p
     LEFT JOIN product_codes pc ON pc.product_id = p.id AND pc.is_active = TRUE
     GROUP BY p.id
     ORDER BY p.name ASC`
  );

  // Hide profit margin cost from CASHIER and STOREKEEPER (RBAC matrix Section 2.3)
  const canSeeCost = session.role === "ADMIN" || session.role === "MANAGER";
  return NextResponse.json({
    products: rows.map((r) => ({
      id: String(r.id),
      sku: String(r.sku),
      name: String(r.name),
      category: String(r.category),
      unit: String(r.unit),
      sellPrice: String(r.sell_price),
      unitCost: canSeeCost ? String(r.unit_cost) : undefined,
      reorderPt: String(r.reorder_pt),
      safetyStk: String(r.safety_stk),
      trackExpiry: Boolean(r.track_expiry),
      isActive: Boolean(r.is_active),
      codes: r.codes,
    })),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = createProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_PRODUCT", details: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const sku = d.sku.toUpperCase();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const res = await client.query(
      `INSERT INTO products (sku, name, category, unit, sell_price, unit_cost, reorder_pt, safety_stk, avg_daily_use, lead_time_days, track_expiry)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, sku, name`,
      [sku, d.name, d.category, d.unit, d.sellPrice, d.unitCost, d.reorderPt, d.safetyStk, d.avgDailyUse, d.leadTimeDays, d.trackExpiry]
    );
    const productId = String(res.rows[0].id);

    await client.query(
      `INSERT INTO product_codes (code, product_id, code_type, pack_multiplier)
       VALUES ($1, $2, 'QR_UNIT', 1)`,
      [buildProductQR(sku), productId]
    );
    await client.query("COMMIT");
    return NextResponse.json({ product: res.rows[0] }, { status: 201 });
  } catch (err: unknown) {
    await client.query("ROLLBACK");
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json({ error: "SKU_ALREADY_EXISTS" }, { status: 409 });
    }
    throw err;
  } finally {
    client.release();
  }
}
