import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool, withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalMoneySchema, positiveQtySchema } from "@/lib/contracts";

const createPoSchema = z.object({
  supplierId: z.string().optional().nullable(),
  note: z.string().max(400).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        orderedQty: positiveQtySchema,
        unitCost: decimalMoneySchema,
      })
    )
    .min(1),
});

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { rows } = await getPool().query(
    `SELECT po.id, po.po_no, po.status, po.note, po.created_at, po.updated_at,
            s.name AS supplier_name,
            COALESCE(
              json_agg(
                json_build_object(
                  'productId', poi.product_id,
                  'sku', p.sku,
                  'name', p.name,
                  'orderedQty', poi.ordered_qty,
                  'receivedQty', poi.received_qty,
                  'unitCost', poi.unit_cost
                )
              ) FILTER (WHERE poi.id IS NOT NULL), '[]'
            ) AS items
     FROM purchase_orders po
     LEFT JOIN suppliers s ON s.id = po.supplier_id
     LEFT JOIN purchase_order_items poi ON poi.po_id = po.id
     LEFT JOIN products p ON p.id = poi.product_id
     WHERE po.branch_id = $1
     GROUP BY po.id, s.name
     ORDER BY po.created_at DESC
     LIMIT 100`,
    [session.branchId]
  );

  return NextResponse.json({ purchaseOrders: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = createPoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_PO", details: parsed.error.flatten() }, { status: 400 });
  }

  const poNo = `PO-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}`;
  const created = await withTransaction(async (client) => {
    const res = await client.query(
      `INSERT INTO purchase_orders (po_no, branch_id, supplier_id, status, created_by, note)
       VALUES ($1, $2, $3, 'DRAFT', $4, $5)
       RETURNING id, po_no, status`,
      [poNo, guard.user.branchId, parsed.data.supplierId ?? null, guard.user.userId, parsed.data.note ?? null]
    );
    const poId = String(res.rows[0].id);
    for (const item of parsed.data.items) {
      await client.query(
        `INSERT INTO purchase_order_items (po_id, product_id, ordered_qty, unit_cost)
         VALUES ($1, $2, $3, $4)`,
        [poId, item.productId, item.orderedQty, item.unitCost]
      );
    }
    return res.rows[0];
  });

  return NextResponse.json({ purchaseOrder: created }, { status: 201 });
}
