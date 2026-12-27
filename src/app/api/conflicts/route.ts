import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const includeResolved = req.nextUrl.searchParams.get("all") === "true";
  const { rows } = await getPool().query(
    `SELECT id, idempotency_key, device_id, reason, payload, resolved, resolution_note, resolved_at, created_at
     FROM sync_conflicts
     WHERE branch_id = $1 ${includeResolved ? "" : "AND resolved = FALSE"}
     ORDER BY resolved ASC, created_at DESC
     LIMIT 200`,
    [guard.user.branchId]
  );

  return NextResponse.json({ conflicts: rows });
}
