import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { recordAuditLog } from "@/lib/ledger/service";

const resolveSchema = z.object({
  resolutionNote: z.string().min(2).max(500),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = resolveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_RESOLUTION" }, { status: 400 });
  }

  const out = await withTransaction(async (client) => {
    const res = await client.query(
      `UPDATE sync_conflicts
       SET resolved = TRUE, resolved_by = $1, resolution_note = $2, resolved_at = NOW()
       WHERE id = $3 AND branch_id = $4 AND resolved = FALSE
       RETURNING id, reason, payload`,
      [guard.user.userId, parsed.data.resolutionNote, id, guard.user.branchId]
    );
    if (res.rows.length === 0) return null;

    await recordAuditLog(client, {
      branchId: guard.user.branchId,
      actorId: guard.user.userId,
      action: "CONFLICT_RESOLVED",
      entityType: "SYNC_CONFLICT",
      entityId: String(id),
      details: { reason: res.rows[0].reason, note: parsed.data.resolutionNote },
    });
    return res.rows[0];
  });

  if (!out) return NextResponse.json({ error: "CONFLICT_NOT_FOUND" }, { status: 404 });
  return NextResponse.json({ ok: true, conflict: out });
}
