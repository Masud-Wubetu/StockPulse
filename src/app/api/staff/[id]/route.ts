import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, hashSecret, requireRoles } from "@/lib/auth/session";

const updateStaffSchema = z.object({
  isActive: z.boolean().optional(),
  role: z.enum(["MANAGER", "STOREKEEPER", "CASHIER"]).optional(),
  newPassword: z.string().min(6).max(100).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  if (id === guard.user.userId) {
    return NextResponse.json({ error: "CANNOT_MODIFY_SELF" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateStaffSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_UPDATE" }, { status: 400 });
  }

  const sets: string[] = [];
  const params: unknown[] = [];

  if (parsed.data.isActive !== undefined) {
    params.push(parsed.data.isActive);
    sets.push(`is_active = $${params.length}`);
  }
  if (parsed.data.role !== undefined) {
    params.push(parsed.data.role);
    sets.push(`role = $${params.length}::user_role`);
  }
  if (parsed.data.newPassword) {
    const hash = await hashSecret(parsed.data.newPassword);
    params.push(hash);
    sets.push(`password_hash = $${params.length}`);
  }

  if (sets.length === 0) {
    return NextResponse.json({ error: "NO_CHANGES" }, { status: 400 });
  }

  sets.push(`updated_at = NOW()`);
  params.push(id, guard.user.branchId);

  const { rows } = await getPool().query(
    `UPDATE users
     SET ${sets.join(", ")}
     WHERE id = $${params.length - 1} AND branch_id = $${params.length} AND role != 'ADMIN'
     RETURNING id, name, email, role, is_active`,
    params
  );

  if (rows.length === 0) {
    return NextResponse.json({ error: "STAFF_NOT_FOUND" }, { status: 404 });
  }
  return NextResponse.json({ member: rows[0] });
}
