import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const pool = getPool();
  const branchId = guard.user.branchId;

  const [kpiRes, lowStockRes, devicesRes, conflictRes, creditRes, expiringRes, valuationRes] =
    await Promise.all([
      pool.query(
        `SELECT
           COALESCE(SUM(s.total_amount), 0) AS revenue,
           COUNT(DISTINCT s.id) AS sale_count,
           COALESCE(SUM(si.qty * (si.sold_unit_price - si.cost_snapshot)), 0) AS gross_profit
         FROM sales s
         LEFT JOIN sale_items si ON si.sale_id = s.id
         WHERE s.branch_id = $1 AND s.status = 'COMPLETED'
           AND s.sold_at >= NOW() - INTERVAL '30 days'`,
        [branchId]
      ),
      pool.query(
        `SELECT p.id, p.sku, p.name, p.reorder_pt, p.unit,
                COALESCE(SUM(sb.on_hand - sb.reserved), 0) AS available
         FROM products p
         LEFT JOIN stock_balances sb ON sb.product_id = p.id
         LEFT JOIN locations l ON l.id = sb.location_id AND l.branch_id = $1
         WHERE p.is_active = TRUE
         GROUP BY p.id
         HAVING COALESCE(SUM(sb.on_hand - sb.reserved), 0) <= p.reorder_pt
         ORDER BY available ASC
         LIMIT 20`,
        [branchId]
      ),
      pool.query(
        `SELECT device_id, label, last_synced_at, pending_queue, revoked_at,
                (last_synced_at IS NULL OR last_synced_at < NOW() - INTERVAL '6 hours') AS is_stale
         FROM devices
         WHERE branch_id = $1
         ORDER BY last_synced_at ASC NULLS FIRST`,
        [branchId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS open_conflicts
         FROM sync_conflicts
         WHERE branch_id = $1 AND resolved = FALSE`,
        [branchId]
      ),
      pool.query(
        `SELECT COALESCE(SUM(balance_due), 0) AS total_credit_due,
                COUNT(*) FILTER (WHERE balance_due > 0)::int AS debtor_count
         FROM customers WHERE branch_id = $1`,
        [branchId]
      ),
      pool.query(
        `SELECT bl.lot_code, bl.expires_at, bl.on_hand, p.sku, p.name
         FROM batch_lots bl
         JOIN products p ON p.id = bl.product_id
         JOIN locations l ON l.id = bl.location_id
         WHERE l.branch_id = $1 AND bl.on_hand > 0 AND bl.expires_at IS NOT NULL
           AND bl.expires_at <= CURRENT_DATE + INTERVAL '30 days'
         ORDER BY bl.expires_at ASC
         LIMIT 10`,
        [branchId]
      ),
      pool.query(
        `SELECT COALESCE(SUM(sb.on_hand * p.unit_cost), 0) AS stock_valuation
         FROM stock_balances sb
         JOIN products p ON p.id = sb.product_id
         JOIN locations l ON l.id = sb.location_id
         WHERE l.branch_id = $1`,
        [branchId]
      ),
    ]);

  const expRes = await pool.query(
    `SELECT COALESCE(SUM(amount), 0) AS expenses_30d
     FROM expenses
     WHERE branch_id = $1 AND occurred_at >= NOW() - INTERVAL '30 days'`,
    [branchId]
  );

  return NextResponse.json({
    kpis: {
      revenue30d: String(kpiRes.rows[0].revenue),
      saleCount30d: Number(kpiRes.rows[0].sale_count),
      grossProfit30d: String(kpiRes.rows[0].gross_profit),
      expenses30d: String(expRes.rows[0].expenses_30d),
      stockValuation: String(valuationRes.rows[0].stock_valuation),
      openConflicts: Number(conflictRes.rows[0].open_conflicts),
      totalCreditDue: String(creditRes.rows[0].total_credit_due),
      debtorCount: Number(creditRes.rows[0].debtor_count),
    },
    lowStock: lowStockRes.rows,
    devices: devicesRes.rows,
    expiringLots: expiringRes.rows,
  });
}
