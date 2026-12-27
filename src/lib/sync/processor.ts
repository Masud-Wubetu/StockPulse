import type { z } from "zod";
import { withTransaction } from "@/lib/db/pool";
import {
  saleEventPayloadSchema,
  expenseEventPayloadSchema,
  damageEventPayloadSchema,
  syncEventSchema,
  type SyncEventResult,
} from "@/lib/contracts";
import { addMoney, fromMilli, mulQtyMoney, subMoney, toCents, toMilli } from "@/lib/decimal";
import {
  appendMovement,
  lockBalancesOrdered,
  recordAuditLog,
  InsufficientStockError,
} from "@/lib/ledger/service";
import { getNotificationAdapter } from "@/lib/notifications/adapter";

type SyncEvent = z.infer<typeof syncEventSchema>;

const CLOCK_DRIFT_MS = 15 * 60 * 1000;

export async function processSyncEvent(
  branchId: string,
  deviceId: string,
  event: SyncEvent
): Promise<SyncEventResult> {
  if (event.eventType === "SALE") {
    return processSaleEvent(branchId, deviceId, event);
  }
  if (event.eventType === "EXPENSE") {
    return processExpenseEvent(branchId, deviceId, event);
  }
  if (event.eventType === "DAMAGE") {
    return processDamageEvent(branchId, deviceId, event);
  }
  return {
    idempotencyKey: event.idempotencyKey,
    status: "REJECTED",
    conflictId: null,
    errorCode: "UNSUPPORTED_EVENT_TYPE",
  };
}

async function processSaleEvent(
  branchId: string,
  deviceId: string,
  event: SyncEvent
): Promise<SyncEventResult> {
  const parsed = saleEventPayloadSchema.safeParse(event.payload);
  if (!parsed.success) {
    return {
      idempotencyKey: event.idempotencyKey,
      status: "REJECTED",
      conflictId: null,
      errorCode: "INVALID_SALE_PAYLOAD",
    };
  }

  const data = parsed.data;
  const notifier = getNotificationAdapter();

  let conflictToAlert: { reason: string; receiptNo: string; conflictId: string } | null = null;

  const result = await withTransaction(async (client): Promise<SyncEventResult> => {
    // 1. Check idempotency key FIRST (INV-03)
    const existing = await client.query(
      "SELECT id FROM sales WHERE idempotency_key = $1",
      [event.idempotencyKey]
    );
    if (existing.rows.length > 0) {
      return {
        idempotencyKey: event.idempotencyKey,
        status: "DUPLICATE",
        conflictId: null,
        errorCode: null,
      };
    }

    // 2. Lock all affected (product_id, location_id) pairs in deterministic order (INV-05)
    const locks = await lockBalancesOrdered(
      client,
      data.items.map((item) => ({
        productId: item.productId,
        locationId: data.locationId,
      }))
    );

    // 3. Look up authoritative product costs for cost_snapshot (INV-06)
    const productIds = Array.from(new Set(data.items.map((i) => i.productId)));
    const prodRes = await client.query(
      `SELECT id, unit_cost, sell_price FROM products WHERE id = ANY($1::bigint[])`,
      [productIds]
    );
    const prodMap = new Map<string, { unitCost: string; sellPrice: string }>();
    for (const row of prodRes.rows) {
      prodMap.set(String(row.id), {
        unitCost: String(row.unit_cost),
        sellPrice: String(row.sell_price),
      });
    }

    // Validate all products exist
    for (const item of data.items) {
      if (!prodMap.has(String(item.productId))) {
        return {
          idempotencyKey: event.idempotencyKey,
          status: "REJECTED",
          conflictId: null,
          errorCode: "PRODUCT_NOT_FOUND",
        };
      }
    }

    // Compute totals with fixed-point decimal math (INV-09)
    let subtotal = "0.00";
    for (const item of data.items) {
      subtotal = addMoney(subtotal, mulQtyMoney(item.qty, item.soldUnitPrice));
    }
    const discount = data.discountAmount ?? "0.00";
    const total = subMoney(subtotal, discount);
    if (toCents(total) <= 0n) {
      return {
        idempotencyKey: event.idempotencyKey,
        status: "REJECTED",
        conflictId: null,
        errorCode: "INVALID_SALE_TOTAL",
      };
    }

    // Validate CREDIT sale has customerId (FR-POS-01)
    const hasCredit = data.payments.some((p) => p.method === "CREDIT");
    if (hasCredit && !data.customerId) {
      return {
        idempotencyKey: event.idempotencyKey,
        status: "REJECTED",
        conflictId: null,
        errorCode: "CUSTOMER_REQUIRED_FOR_CREDIT",
      };
    }

    // 4. Insert sale row idempotently
    const saleInsert = await client.query(
      `INSERT INTO sales (
         receipt_no, branch_id, device_id, cashier_id, customer_id, location_id,
         subtotal, discount_amount, total_amount, payment_method, status,
         idempotency_key, sold_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::payment_method, 'COMPLETED', $11, $12::timestamptz)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [
        data.receiptNo,
        branchId,
        deviceId,
        event.actorId,
        data.customerId ?? null,
        data.locationId,
        subtotal,
        discount,
        total,
        data.paymentMethod,
        event.idempotencyKey,
        event.occurredAt,
      ]
    );
    if (saleInsert.rows.length === 0) {
      return {
        idempotencyKey: event.idempotencyKey,
        status: "DUPLICATE",
        conflictId: null,
        errorCode: null,
      };
    }
    const saleId = String(saleInsert.rows[0].id);

    // 5. Insert payments
    for (const p of data.payments) {
      await client.query(
        `INSERT INTO sale_payments (sale_id, method, amount) VALUES ($1, $2, $3)`,
        [saleId, p.method, p.amount]
      );
      if (p.method === "CREDIT" && data.customerId) {
        await client.query(
          `INSERT INTO customer_ledger (customer_id, entry_type, amount, reference_id, idempotency_key, actor_id, note)
           VALUES ($1, 'CREDIT_SALE', $2, $3, $4, $5, 'POS credit sale')
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            data.customerId,
            p.amount,
            saleId,
            `${event.idempotencyKey}:credit:${p.amount}`,
            event.actorId,
          ]
        );
        await client.query(
          `UPDATE customers SET balance_due = balance_due + $1, updated_at = NOW() WHERE id = $2`,
          [p.amount, data.customerId]
        );
      }
    }

    // 6. Insert sale items, append stock movements, update balances or park offline oversell conflict
    let hadOversell = false;
    const oversellDetails: Array<{ productId: string; requested: string; onHandBefore: string }> = [];

    // Aggregate qty per productId in case duplicate lines exist
    const qtyByProduct = new Map<string, bigint>();
    for (const item of data.items) {
      const prod = prodMap.get(String(item.productId))!;
      await client.query(
        `INSERT INTO sale_items (sale_id, product_id, scanned_code, qty, sold_unit_price, cost_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [saleId, item.productId, item.scannedCode ?? null, item.qty, item.soldUnitPrice, prod.unitCost]
      );
      qtyByProduct.set(
        String(item.productId),
        (qtyByProduct.get(String(item.productId)) ?? 0n) + toMilli(item.qty)
      );
    }

    for (const [productId, totalMilli] of qtyByProduct.entries()) {
      const key = `${BigInt(productId)}:${BigInt(data.locationId)}`;
      const bal = locks.get(key)!;
      const beforeMilli = toMilli(bal.onHand);
      const afterMilli = beforeMilli - totalMilli;

      // Always append the truthful movement to the immutable ledger (INV-01, INV-04)
      await appendMovement(client, {
        productId,
        locationId: data.locationId,
        type: "SALE_DISPATCH",
        qtyDelta: `-${fromMilli(totalMilli)}`,
        referenceType: "SALE",
        referenceId: saleId,
        idempotencyKey: `${event.idempotencyKey}:mov:${productId}`,
        actorId: event.actorId,
        deviceId,
        occurredAt: event.occurredAt,
        note: `POS receipt ${data.receiptNo}`,
      });

      if (afterMilli < 0n) {
        hadOversell = true;
        oversellDetails.push({
          productId,
          requested: fromMilli(totalMilli),
          onHandBefore: bal.onHand,
        });
        // Park discrepancy: keep DB non-negative constraint satisfied, flag balance for reconciliation
        await client.query(
          `UPDATE stock_balances
           SET on_hand = 0, reserved = 0, has_conflict = TRUE, updated_at = NOW()
           WHERE product_id = $1 AND location_id = $2`,
          [productId, data.locationId]
        );
      } else {
        await client.query(
          `UPDATE stock_balances
           SET on_hand = $1, updated_at = NOW()
           WHERE product_id = $2 AND location_id = $3`,
          [fromMilli(afterMilli), productId, data.locationId]
        );
      }
    }

    let conflictId: string | null = null;
    if (hadOversell) {
      const cRes = await client.query(
        `INSERT INTO sync_conflicts (branch_id, idempotency_key, device_id, reason, payload)
         VALUES ($1, $2, $3, 'NEGATIVE_STOCK_ON_OFFLINE_SALE', $4::jsonb)
         RETURNING id`,
        [
          branchId,
          event.idempotencyKey,
          deviceId,
          JSON.stringify({ receiptNo: data.receiptNo, saleId, oversellDetails }),
        ]
      );
      conflictId = String(cRes.rows[0].id);
      conflictToAlert = {
        reason: "NEGATIVE_STOCK_ON_OFFLINE_SALE",
        receiptNo: data.receiptNo,
        conflictId,
      };
    }

    // 7. Clock-drift check (FR-SYN-05)
    const driftMs = Math.abs(Date.now() - new Date(event.occurredAt).getTime());
    if (driftMs > CLOCK_DRIFT_MS) {
      await client.query(
        `INSERT INTO sync_conflicts (branch_id, idempotency_key, device_id, reason, payload)
         VALUES ($1, $2, $3, 'CLOCK_DRIFT', $4::jsonb)`,
        [
          branchId,
          event.idempotencyKey,
          deviceId,
          JSON.stringify({
            receiptNo: data.receiptNo,
            occurredAt: event.occurredAt,
            driftMinutes: Math.round(driftMs / 60000),
          }),
        ]
      );
    }

    await recordAuditLog(client, {
      branchId,
      actorId: event.actorId,
      deviceId,
      action: hadOversell ? "OFFLINE_SALE_CONFLICT" : "OFFLINE_SALE_SYNCED",
      entityType: "SALE",
      entityId: saleId,
      details: { receiptNo: data.receiptNo, total, conflictId },
    });

    return {
      idempotencyKey: event.idempotencyKey,
      status: hadOversell ? "CONFLICT" : "SYNCED",
      conflictId,
      errorCode: null,
    };
  });

  if (conflictToAlert) {
    const c = conflictToAlert as { reason: string; receiptNo: string; conflictId: string };
    await notifier.send({
      title: `Offline Oversell Conflict (${c.receiptNo})`,
      body: `Device ${deviceId} synced a sale driving stock negative. Conflict #${c.conflictId} requires reconciliation.`,
      severity: "CRITICAL",
      branchId,
      metadata: c,
    });
  }

  return result;
}

async function processExpenseEvent(
  branchId: string,
  deviceId: string,
  event: SyncEvent
): Promise<SyncEventResult> {
  const parsed = expenseEventPayloadSchema.safeParse(event.payload);
  if (!parsed.success) {
    return {
      idempotencyKey: event.idempotencyKey,
      status: "REJECTED",
      conflictId: null,
      errorCode: "INVALID_EXPENSE_PAYLOAD",
    };
  }
  const d = parsed.data;
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO expenses (branch_id, category, amount, paid_from, note, recorded_by, device_id, idempotency_key, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [
        branchId,
        d.category,
        d.amount,
        d.paidFrom,
        d.note ?? null,
        event.actorId,
        deviceId,
        event.idempotencyKey,
        event.occurredAt,
      ]
    );
    if (rows.length === 0) {
      return {
        idempotencyKey: event.idempotencyKey,
        status: "DUPLICATE",
        conflictId: null,
        errorCode: null,
      };
    }
    return {
      idempotencyKey: event.idempotencyKey,
      status: "SYNCED",
      conflictId: null,
      errorCode: null,
    };
  });
}

async function processDamageEvent(
  branchId: string,
  deviceId: string,
  event: SyncEvent
): Promise<SyncEventResult> {
  const parsed = damageEventPayloadSchema.safeParse(event.payload);
  if (!parsed.success) {
    return {
      idempotencyKey: event.idempotencyKey,
      status: "REJECTED",
      conflictId: null,
      errorCode: "INVALID_DAMAGE_PAYLOAD",
    };
  }
  const d = parsed.data;
  try {
    return await withTransaction(async (client) => {
      const locks = await lockBalancesOrdered(client, [
        { productId: d.productId, locationId: d.locationId },
      ]);
      const bal = locks.get(`${BigInt(d.productId)}:${BigInt(d.locationId)}`)!;
      const mov = await appendMovement(client, {
        productId: d.productId,
        locationId: d.locationId,
        type: "DAMAGE",
        qtyDelta: `-${d.qty}`,
        referenceType: "DAMAGE",
        referenceId: event.idempotencyKey,
        idempotencyKey: event.idempotencyKey,
        actorId: event.actorId,
        deviceId,
        occurredAt: event.occurredAt,
        note: `${d.reasonCode}${d.note ? `: ${d.note}` : ""}`,
      });
      if (!mov.inserted) {
        return {
          idempotencyKey: event.idempotencyKey,
          status: "DUPLICATE",
          conflictId: null,
          errorCode: null,
        };
      }
      const next = toMilli(bal.onHand) - toMilli(d.qty);
      if (next < 0n) {
        throw new InsufficientStockError(d.productId, d.locationId, d.qty, bal.onHand);
      }
      await client.query(
        `UPDATE stock_balances SET on_hand = $1, updated_at = NOW()
         WHERE product_id = $2 AND location_id = $3`,
        [fromMilli(next), d.productId, d.locationId]
      );
      return {
        idempotencyKey: event.idempotencyKey,
        status: "SYNCED",
        conflictId: null,
        errorCode: null,
      };
    });
  } catch (err) {
    if (err instanceof InsufficientStockError) {
      return {
        idempotencyKey: event.idempotencyKey,
        status: "CONFLICT",
        conflictId: null,
        errorCode: "INSUFFICIENT_STOCK",
      };
    }
    throw err;
  }
}
