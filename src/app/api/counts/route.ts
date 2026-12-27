import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool, withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";

const createCountSchema = z.object({
  locationId: z.string().min(1),
  productIds: z.array(z.string().min(1)).optional(),
  note: z.string().max(300).optional(),
});

/**
 * GET /api/counts — Blind Integrity (INV-07, TC-07):
 * Withholds system_qty and variance from CASHIER/STOREKEEPER while status is OPEN.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const isPrivileged = session.role === "ADMIN" || session.role === "MANAGER";
  const { rows } = await getPool().query(
    `SELECT cc.id, cc.count_no, cc.status, cc.note, cc.created_at, cc.submitted_at, cc.approved_at,
            l.code AS location_code, l.name AS location_name,
            COALESCE(
              json_agg(
                json_build_object(
                  'productId', cci.product_id,
                  'sku', p.sku,
                  'name', p.name,
                  'countedQty', cci.counted_qty,
                  'systemQty', CASE WHEN $2::boolean THEN cci.system_qty ELSE NULL END,
                  'variance', CASE WHEN $2::boolean THEN cci.variance ELSE NULL END
                )
              ) FILTER (WHERE cci.id IS NOT NULL), '[]'
            ) AS items
     FROM cycle_counts cc
     JOIN locations l ON l.id = cc.location_id
     LEFT JOIN cycle_count_items cci ON cci.count_id = cc.id
     LEFT JOIN products p ON p.id = cci.product_id
     WHERE cc.branch_id = $1
     GROUP BY cc.id, l.code, l.name
     ORDER BY cc.created_at DESC
     LIMIT 50`,
    [session.branchId, isPrivileged]
  );

  // Strip null keys completely for blind roles so API JSON never leaks system_qty (TC-07)
  const sanitized = rows.map((r) => ({
    ...r,
    items: (r.items as Array<Record<string, unknown>>).map((item) => {
      if (!isPrivileged && r.status === "OPEN") {
        return {
          productId: item.productId,
          sku: item.sku,
          name: item.name,
          countedQty: item.countedQty,
        };
      }
      return item;
    }),
  }));

  return NextResponse.json({ counts: sanitized });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER", "STOREKEEPER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = createCountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_COUNT" }, { status: 400 });
  }

  const countNo = `CNT-${String(Date.now()).slice(-6)}`;
  const created = await withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO cycle_counts (count_no, branch_id, location_id, status, counted_by, note)
       VALUES ($1, $2, $3, 'OPEN', $4, $5)
       RETURNING id, count_no, status`,
      [countNo, guard.user.branchId, parsed.data.locationId, guard.user.userId, parsed.data.note ?? null]
    );
    const countId = String(res.rows[0].id);

    const prods = parsed.data.productIds?.length
      ? await client.query(`SELECT id FROM products WHERE id = ANY($1::bigint[]) AND is_active = TRUE`, [
          parsed.data.productIds,
        ])
      : await client.query(`SELECT id FROM products WHERE is_active = TRUE`);

    for (const p of prods.rows) {
      await client.query(
        `INSERT INTO cycle_count_items (count_id, product_id) VALUES ($1, $2)`,
        [countId, p.id]
      );
    }
    return res.rows[0];
  });

  return NextResponse.json({ count: created }, { status: 201 });
}
