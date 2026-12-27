import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";

function csvCell(val: unknown): string {
  const s = val == null ? "" : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const type = req.nextUrl.searchParams.get("type") || "ledger";
  const pool = getPool();
  const branchId = guard.user.branchId;

  let header = "";
  let rows: Array<Array<unknown>> = [];

  if (type === "sales") {
    const res = await pool.query(
      `SELECT s.receipt_no, s.sold_at, s.payment_method, s.subtotal, s.discount_amount, s.total_amount, s.status, u.name AS cashier
       FROM sales s
       JOIN users u ON u.id = s.cashier_id
       WHERE s.branch_id = $1
       ORDER BY s.sold_at DESC
       LIMIT 10000`,
      [branchId]
    );
    header = "receipt_no,sold_at,payment_method,subtotal,discount_amount,total_amount,status,cashier";
    rows = res.rows.map((r) => [
      r.receipt_no,
      new Date(String(r.sold_at)).toISOString(),
      r.payment_method,
      r.subtotal,
      r.discount_amount,
      r.total_amount,
      r.status,
      r.cashier,
    ]);
  } else if (type === "valuation") {
    const res = await pool.query(
      `SELECT p.sku, p.name, p.unit, p.unit_cost, l.code AS location_code, sb.on_hand, sb.reserved,
              (sb.on_hand * p.unit_cost) AS value
       FROM stock_balances sb
       JOIN products p ON p.id = sb.product_id
       JOIN locations l ON l.id = sb.location_id
       WHERE l.branch_id = $1
       ORDER BY p.sku ASC, l.code ASC`,
      [branchId]
    );
    header = "sku,name,unit,unit_cost,location_code,on_hand,reserved,value";
    rows = res.rows.map((r) => [
      r.sku,
      r.name,
      r.unit,
      r.unit_cost,
      r.location_code,
      r.on_hand,
      r.reserved,
      r.value,
    ]);
  } else {
    const res = await pool.query(
      `SELECT sm.id, sm.occurred_at, sm.type, p.sku, l.code AS location_code, sm.qty_delta, sm.reference_type, sm.reference_id, u.name AS actor, sm.note
       FROM stock_movements sm
       JOIN products p ON p.id = sm.product_id
       JOIN locations l ON l.id = sm.location_id
       JOIN users u ON u.id = sm.actor_id
       WHERE l.branch_id = $1
       ORDER BY sm.created_at DESC, sm.id DESC
       LIMIT 10000`,
      [branchId]
    );
    header = "id,occurred_at,type,sku,location_code,qty_delta,reference_type,reference_id,actor,note";
    rows = res.rows.map((r) => [
      r.id,
      new Date(String(r.occurred_at)).toISOString(),
      r.type,
      r.sku,
      r.location_code,
      r.qty_delta,
      r.reference_type,
      r.reference_id,
      r.actor,
      r.note,
    ]);
  }

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(header + "\n"));
      for (const row of rows) {
        controller.enqueue(encoder.encode(row.map(csvCell).join(",") + "\n"));
      }
      controller.close();
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="stockpulse-${type}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
