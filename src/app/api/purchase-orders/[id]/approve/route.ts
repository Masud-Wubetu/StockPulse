import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  // Strict server-side RBAC (FR-AUTH-03, TC-10): only ADMIN can approve POs
  const guard = requireRoles(session, ["ADMIN"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const { rows } = await getPool().query(
    `UPDATE purchase_orders
     SET status = 'ON_ORDER', approved_by = $1, updated_at = NOW()
     WHERE id = $2 AND branch_id = $3 AND status IN ('DRAFT', 'APPROVED')
     RETURNING id, po_no, status`,
    [guard.user.userId, id, guard.user.branchId]
  );

  if (rows.length === 0) {
    return NextResponse.json({ error: "PO_NOT_FOUND_OR_INVALID_STATE" }, { status: 404 });
  }
  return NextResponse.json({ purchaseOrder: rows[0] });
}
