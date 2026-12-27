import { NextRequest, NextResponse } from "next/server";
import { getPool } from "@/lib/db/pool";
import { getSessionFromRequest, requireRoles } from "@/lib/auth/session";
import { addProductCodeSchema } from "@/lib/contracts";
import { parseScannedCode } from "@/lib/qr/grammar";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSessionFromRequest(req);
  const guard = requireRoles(session, ["ADMIN", "MANAGER"]);
  if (!guard.ok) return guard.response;

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = addProductCodeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "INVALID_CODE", details: parsed.error.flatten() }, { status: 400 });
  }

  const scan = parseScannedCode(parsed.data.code);
  if (!scan.valid) {
    return NextResponse.json({ error: "INVALID_CODE_GRAMMAR" }, { status: 400 });
  }

  try {
    const { rows } = await getPool().query(
      `INSERT INTO product_codes (code, product_id, code_type, pack_multiplier)
       VALUES ($1, $2, $3::code_type, $4)
       RETURNING code, product_id, code_type, pack_multiplier`,
      [scan.raw, id, parsed.data.codeType, parsed.data.packMultiplier]
    );
    return NextResponse.json({ code: rows[0] }, { status: 201 });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json({ error: "CODE_ALREADY_ASSIGNED" }, { status: 409 });
    }
    throw err;
  }
}
