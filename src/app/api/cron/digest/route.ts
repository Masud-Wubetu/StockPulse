import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest } from "@/lib/auth/session";
import { getCronSecret, timingSafeEqualStrings } from "@/lib/env";
import { getNotificationAdapter } from "@/lib/notifications/adapter";

export async function POST(req: NextRequest) {
  const cronSecret = getCronSecret();
  const authHeader = req.headers.get("authorization") || "";
  const expected = `Bearer ${cronSecret}`;
  const hasCronSecret = timingSafeEqualStrings(authHeader, expected);

  if (!hasCronSecret) {
    const session = await getSessionFromRequest(req);
    if (!session || (session.role !== "ADMIN" && session.role !== "MANAGER")) {
      return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }
  }

  const pool = getPool();
  const branches = await pool.query(`SELECT id, code, name FROM branches`);
  const digests = [];

  for (const branch of branches.rows) {
    const branchId = String(branch.id);
    const [salesRes, expRes, conflictRes, staleRes, lowRes] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(total_amount), 0) AS total_sales, COUNT(*)::int AS count
         FROM sales
         WHERE branch_id = $1 AND status = 'COMPLETED' AND sold_at >= CURRENT_DATE`,
        [branchId]
      ),
      pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS total_expenses
         FROM expenses
         WHERE branch_id = $1 AND occurred_at >= CURRENT_DATE`,
        [branchId]
      ),
      pool.query(
        `SELECT COUNT(*)::int AS open_conflicts
         FROM sync_conflicts WHERE branch_id = $1 AND resolved = FALSE`,
        [branchId]
      ),
      pool.query(
        `SELECT device_id, label, last_synced_at
         FROM devices
         WHERE branch_id = $1 AND revoked_at IS NULL
           AND (last_synced_at IS NULL OR last_synced_at < NOW() - INTERVAL '6 hours')`,
        [branchId]
      ),
      pool.query(
        `SELECT p.id, p.sku, p.name, p.reorder_pt, p.unit_cost,
                COALESCE(SUM(sb.on_hand - sb.reserved), 0) AS available
         FROM products p
         LEFT JOIN stock_balances sb ON sb.product_id = p.id
         LEFT JOIN locations l ON l.id = sb.location_id AND l.branch_id = $1
         WHERE p.is_active = TRUE
         GROUP BY p.id
         HAVING COALESCE(SUM(sb.on_hand - sb.reserved), 0) <= p.reorder_pt`,
        [branchId]
      ),
    ]);

    const digest = {
      branchId,
      branchCode: String(branch.code),
      salesToday: String(salesRes.rows[0].total_sales),
      saleCountToday: Number(salesRes.rows[0].count),
      expensesToday: String(expRes.rows[0].total_expenses),
      openConflicts: Number(conflictRes.rows[0].open_conflicts),
      staleDevices: staleRes.rows.map((d) => ({
        deviceId: String(d.device_id),
        label: String(d.label),
        lastSyncedAt: d.last_synced_at,
      })),
      lowStockCount: lowRes.rows.length,
    };
    digests.push(digest);

    const staleNote =
      digest.staleDevices.length > 0
        ? ` | WARNING: ${digest.staleDevices.length} offline/stale device(s)`
        : "";
    await getNotificationAdapter().send({
      title: `EOD Digest — ${digest.branchCode}`,
      body: `Sales: ${digest.salesToday} (${digest.saleCountToday}) | Expenses: ${digest.expensesToday} | Low Stock: ${digest.lowStockCount} | Conflicts: ${digest.openConflicts}${staleNote}`,
      severity: digest.staleDevices.length > 0 || digest.openConflicts > 0 ? "WARNING" : "INFO",
      branchId,
      metadata: digest,
    });
  }

  return NextResponse.json({
    ok: true,
    generatedAt: new Date().toISOString(),
    digests,
  });
}

