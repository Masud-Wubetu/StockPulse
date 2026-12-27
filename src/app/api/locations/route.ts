import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";

const createLocSchema = z.object({
  code: z.string().min(2).max(32).regex(/^[A-Z0-9_-]+$/i),
  name: z.string().min(2).max(80),
  type: z.enum(["SHOP_FLOOR", "STORAGE", "IN_TRANSIT"]),
});

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });

  const { rows } = await getPool().query(
    `SELECT id, branch_id, code, name, type, is_active
     FROM locations
     WHERE branch_id = $1
     ORDER BY type ASC, code ASC`,
    [session.branchId]
  );
  return NextResponse.json({ locations: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const body = await req.json().catch(() => null);
  const parsed = createLocSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_LOCATION" }, { status: 400 });
  }

  try {
    const { rows } = await getPool().query(
      `INSERT INTO locations (branch_id, code, name, type)
       VALUES ($1, $2, $3, $4::location_type)
       RETURNING id, branch_id, code, name, type`,
      [guard.user.branchId, parsed.data.code.toUpperCase(), parsed.data.name, parsed.data.type]
    );
    return NextResponse.json({ location: rows[0] }, { status: 201 });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json({ error: "LOCATION_EXISTS" }, { status: 409 });
    }
    throw err;
  }
}
