import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { decimalMoneySchema, decimalQtySchema } from "@/lib/contracts";

const updateProductSchema = z.object({
  name: z.string().min(2).max(160).optional(),
  category: z.string().min(1).max(80).optional(),
  unit: z.string().min(1).max(16).optional(),
  sellPrice: decimalMoneySchema.optional(),
  unitCost: decimalMoneySchema.optional(),
  reorderPt: decimalQtySchema.optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = updateProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_UPDATE", details: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const sets: string[] = [];
  const params: unknown[] = [];

  if (d.name !== undefined) {
    params.push(d.name);
    sets.push(`name = $${params.length}`);
  }
  if (d.category !== undefined) {
    params.push(d.category);
    sets.push(`category = $${params.length}`);
  }
  if (d.unit !== undefined) {
    params.push(d.unit);
    sets.push(`unit = $${params.length}`);
  }
  if (d.sellPrice !== undefined) {
    params.push(d.sellPrice);
    sets.push(`sell_price = $${params.length}`);
  }
  if (d.unitCost !== undefined) {
    params.push(d.unitCost);
    sets.push(`unit_cost = $${params.length}`);
  }
  if (d.reorderPt !== undefined) {
    params.push(d.reorderPt);
    sets.push(`reorder_pt = $${params.length}`);
  }
  if (d.isActive !== undefined) {
    params.push(d.isActive);
    sets.push(`is_active = $${params.length}`);
  }

  if (sets.length === 0) {
    return NextResponse.json({ error: "NO_FIELDS_PROVIDED" }, { status: 400 });
  }

  sets.push(`updated_at = NOW()`);
  params.push(id);

  const { rows } = await getPool().query(
    `UPDATE products SET ${sets.join(", ")} WHERE id = $${params.length}
     RETURNING id, sku, name, category, unit, sell_price, unit_cost, reorder_pt, is_active`,
    params
  );

  if (rows.length === 0) {
    return NextResponse.json({ error: "PRODUCT_NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ product: rows[0] });
}
