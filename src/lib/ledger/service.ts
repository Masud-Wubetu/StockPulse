import type { PoolClient } from "pg";
import { toMilli, fromMilli } from "@/lib/decimal";

export type MovementType =
  | "RECEIPT"
  | "RESERVE"
  | "RELEASE"
  | "DISPATCH"
  | "SALE_DISPATCH"
  | "RETURN"
  | "VOID"
  | "TRANSFER_IN"
  | "TRANSFER_OUT"
  | "DAMAGE"
  | "ADJUSTMENT";

export interface StockMovementInput {
  productId: string | number;
  locationId: string | number;
  type: MovementType;
  qtyDelta: string; // positive or negative decimal string
  referenceType: string;
  referenceId: string;
  idempotencyKey: string;
  actorId: string | number;
  deviceId?: string | null;
  note?: string | null;
  occurredAt?: string | null;
}

export interface LockedBalance {
  productId: string;
  locationId: string;
  onHand: string;
  reserved: string;
  available: string;
}

export class InsufficientStockError extends Error {
  constructor(
    public readonly productId: string,
    public readonly locationId: string,
    public readonly requested: string,
    public readonly available: string
  ) {
    super(
      `Insufficient available stock for product ${productId} at location ${locationId}: requested ${requested}, available ${available}`
    );
    this.name = "InsufficientStockError";
  }
}

/**
 * Deterministic lock ordering (INV-05):
 * Sorts unique (product_id, location_id) pairs ascending, ensures rows exist,
 * then issues SELECT ... FOR UPDATE in that exact order to prevent deadlocks.
 */
export async function lockBalancesOrdered(
  client: PoolClient,
  pairs: Array<{ productId: string | number; locationId: string | number }>
): Promise<Map<string, LockedBalance>> {
  const uniqueMap = new Map<string, { productId: bigint; locationId: bigint }>();
  for (const p of pairs) {
    const prod = BigInt(p.productId);
    const loc = BigInt(p.locationId);
    uniqueMap.set(`${prod}:${loc}`, { productId: prod, locationId: loc });
  }

  const sorted = Array.from(uniqueMap.values()).sort((a, b) => {
    if (a.productId !== b.productId) return a.productId < b.productId ? -1 : 1;
    if (a.locationId !== b.locationId) return a.locationId < b.locationId ? -1 : 1;
    return 0;
  });

  const result = new Map<string, LockedBalance>();
  for (const pair of sorted) {
    await client.query(
      `INSERT INTO stock_balances (product_id, location_id, on_hand, reserved)
       VALUES ($1, $2, 0, 0)
       ON CONFLICT (product_id, location_id) DO NOTHING`,
      [pair.productId.toString(), pair.locationId.toString()]
    );
    const { rows } = await client.query(
      `SELECT product_id, location_id, on_hand, reserved
       FROM stock_balances
       WHERE product_id = $1 AND location_id = $2
       FOR UPDATE`,
      [pair.productId.toString(), pair.locationId.toString()]
    );
    const r = rows[0];
    const onHand = String(r.on_hand);
    const reserved = String(r.reserved);
    const available = fromMilli(toMilli(onHand) - toMilli(reserved));
    result.set(`${pair.productId}:${pair.locationId}`, {
      productId: String(r.product_id),
      locationId: String(r.location_id),
      onHand,
      reserved,
      available,
    });
  }
  return result;
}

/**
 * Append a stock movement idempotently (INV-01, INV-03).
 * Returns true if newly inserted, false if duplicate idempotency_key.
 */
export async function appendMovement(
  client: PoolClient,
  input: StockMovementInput
): Promise<{ inserted: boolean; movementId: string | null }> {
  const { rows } = await client.query(
    `INSERT INTO stock_movements (
       product_id, location_id, type, qty_delta, reference_type,
       reference_id, idempotency_key, actor_id, device_id, note, occurred_at
     )
     VALUES ($1, $2, $3::movement_type, $4, $5, $6, $7, $8, $9, $10, COALESCE($11::timestamptz, NOW()))
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      String(input.productId),
      String(input.locationId),
      input.type,
      input.qtyDelta,
      input.referenceType,
      input.referenceId,
      input.idempotencyKey,
      String(input.actorId),
      input.deviceId ?? null,
      input.note ?? null,
      input.occurredAt ?? null,
    ]
  );

  if (rows.length === 0) {
    return { inserted: false, movementId: null };
  }
  return { inserted: true, movementId: String(rows[0].id) };
}

/**
 * Reserve stock atomically inside an existing transaction (FR-INV-02, INV-04, INV-05).
 */
export async function reserveStockTx(
  client: PoolClient,
  params: {
    productId: string | number;
    locationId: string | number;
    qty: string;
    referenceId: string;
    idempotencyKey: string;
    actorId: string | number;
    note?: string;
  }
): Promise<{ status: "RESERVED" | "DUPLICATE"; availableAfter: string }> {
  const locks = await lockBalancesOrdered(client, [
    { productId: params.productId, locationId: params.locationId },
  ]);
  const key = `${BigInt(params.productId)}:${BigInt(params.locationId)}`;
  const bal = locks.get(key)!;
  const reqMilli = toMilli(params.qty);
  const availMilli = toMilli(bal.available);

  // Check duplicate first so replay is always idempotent
  const mov = await appendMovement(client, {
    productId: params.productId,
    locationId: params.locationId,
    type: "RESERVE",
    qtyDelta: "0.000", // reservation changes reserved, not on_hand
    referenceType: "ORDER",
    referenceId: params.referenceId,
    idempotencyKey: params.idempotencyKey,
    actorId: params.actorId,
    note: params.note ?? `Reserve ${params.qty}`,
  });

  if (!mov.inserted) {
    return { status: "DUPLICATE", availableAfter: bal.available };
  }

  if (reqMilli > availMilli) {
    throw new InsufficientStockError(
      String(params.productId),
      String(params.locationId),
      params.qty,
      bal.available
    );
  }

  await client.query(
    `UPDATE stock_balances
     SET reserved = reserved + $1, updated_at = NOW()
     WHERE product_id = $2 AND location_id = $3`,
    [params.qty, String(params.productId), String(params.locationId)]
  );

  return {
    status: "RESERVED",
    availableAfter: fromMilli(availMilli - reqMilli),
  };
}

/**
 * Release a reservation atomically inside an existing transaction (FR-INV-02).
 */
export async function releaseStockTx(
  client: PoolClient,
  params: {
    productId: string | number;
    locationId: string | number;
    qty: string;
    referenceId: string;
    idempotencyKey: string;
    actorId: string | number;
    note?: string;
  }
): Promise<{ status: "RELEASED" | "DUPLICATE" }> {
  const locks = await lockBalancesOrdered(client, [
    { productId: params.productId, locationId: params.locationId },
  ]);
  const key = `${BigInt(params.productId)}:${BigInt(params.locationId)}`;
  const bal = locks.get(key)!;

  const mov = await appendMovement(client, {
    productId: params.productId,
    locationId: params.locationId,
    type: "RELEASE",
    qtyDelta: "0.000",
    referenceType: "ORDER",
    referenceId: params.referenceId,
    idempotencyKey: params.idempotencyKey,
    actorId: params.actorId,
    note: params.note ?? `Release ${params.qty}`,
  });

  if (!mov.inserted) return { status: "DUPLICATE" };

  const newReserved = toMilli(bal.reserved) - toMilli(params.qty);
  const clamped = newReserved < 0n ? 0n : newReserved;

  await client.query(
    `UPDATE stock_balances
     SET reserved = $1, updated_at = NOW()
     WHERE product_id = $2 AND location_id = $3`,
    [fromMilli(clamped), String(params.productId), String(params.locationId)]
  );
  return { status: "RELEASED" };
}

/**
 * Adjust on_hand strictly (online operations: receiving, transfers, counts, damage).
 * Rejects if resulting on_hand < 0 or reserved > on_hand.
 */
export async function applyBalanceDeltaStrictTx(
  client: PoolClient,
  input: StockMovementInput
): Promise<{ inserted: boolean; newOnHand: string }> {
  const locks = await lockBalancesOrdered(client, [
    { productId: input.productId, locationId: input.locationId },
  ]);
  const key = `${BigInt(input.productId)}:${BigInt(input.locationId)}`;
  const bal = locks.get(key)!;

  const mov = await appendMovement(client, input);
  if (!mov.inserted) {
    return { inserted: false, newOnHand: bal.onHand };
  }

  const nextOnHandMilli = toMilli(bal.onHand) + toMilli(input.qtyDelta);
  if (nextOnHandMilli < toMilli(bal.reserved)) {
    throw new InsufficientStockError(
      String(input.productId),
      String(input.locationId),
      input.qtyDelta,
      bal.available
    );
  }

  const nextOnHand = fromMilli(nextOnHandMilli);
  await client.query(
    `UPDATE stock_balances
     SET on_hand = $1, updated_at = NOW()
     WHERE product_id = $2 AND location_id = $3`,
    [nextOnHand, String(input.productId), String(input.locationId)]
  );
  return { inserted: true, newOnHand: nextOnHand };
}

/**
 * Audit log helper (INV-01 append-only).
 */
export async function recordAuditLog(
  client: PoolClient,
  params: {
    branchId?: string | number | null;
    actorId?: string | number | null;
    deviceId?: string | null;
    action: string;
    entityType: string;
    entityId: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (branch_id, actor_id, device_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      params.branchId ? String(params.branchId) : null,
      params.actorId ? String(params.actorId) : null,
      params.deviceId ?? null,
      params.action,
      params.entityType,
      params.entityId,
      JSON.stringify(params.details ?? {}),
    ]
  );
}
