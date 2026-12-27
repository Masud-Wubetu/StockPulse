import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "STOREKEEPER"]);
  if (!guard.ok) return guard.response;

  const sp = req.nextUrl.searchParams;
  const type = sp.get("type") || "";
  const search = sp.get("q") || "";
  const limit = Math.min(Math.max(Number(sp.get("limit") || 100), 1), 500);
  const offset = Math.max(Number(sp.get("offset") || 0), 0);

  const params: unknown[] = [guard.user.branchId];
  const where: string[] = ["l.branch_id = $1"];

  if (type) {
    params.push(type);
    where.push(`sm.type = $${params.length}::movement_type`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(p.sku ILIKE $${params.length} OR p.name ILIKE $${params.length} OR sm.reference_id ILIKE $${params.length})`
    );
  }

  params.push(limit, offset);
  const { rows } = await getPool().query(
    `SELECT sm.id, sm.type, sm.qty_delta, sm.reference_type, sm.reference_id,
            sm.idempotency_key, sm.device_id, sm.note, sm.occurred_at, sm.synced_at,
            p.sku, p.name AS product_name,
            l.code AS location_code,
            u.name AS actor_name
     FROM stock_movements sm
     JOIN products p ON p.id = sm.product_id
     JOIN locations l ON l.id = sm.location_id
     JOIN users u ON u.id = sm.actor_id
     WHERE ${where.join(" AND ")}
     ORDER BY sm.created_at DESC, sm.id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return NextResponse.json({ movements: rows, limit, offset });
}
