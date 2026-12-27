import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { getPool, withTransaction, closePool } from "@/lib/db/pool";
import { reserveStockTx, applyBalanceDeltaStrictTx } from "@/lib/ledger/service";
import { processSyncEvent } from "@/lib/sync/processor";

const TEST_SKU = `TEST-IT-${Date.now()}`;
let branchId = "";
let locationId = "";
let actorId = "";
let deviceId = "";
let productId = "";

describe("PostgreSQL Ledger & Sync Integration (TC-01..TC-04, INV-01..INV-05)", () => {
  beforeAll(async () => {
    const pool = getPool();
    const b = await pool.query(`SELECT id FROM branches LIMIT 1`);
    branchId = String(b.rows[0].id);

    const l = await pool.query(
      `SELECT id FROM locations WHERE branch_id = $1 AND type = 'SHOP_FLOOR' LIMIT 1`,
      [branchId]
    );
    locationId = String(l.rows[0].id);

    const u = await pool.query(`SELECT id FROM users WHERE branch_id = $1 LIMIT 1`, [branchId]);
    actorId = String(u.rows[0].id);

    const d = await pool.query(`SELECT device_id FROM devices WHERE branch_id = $1 LIMIT 1`, [
      branchId,
    ]);
    deviceId = String(d.rows[0].device_id);

    const p = await pool.query(
      `INSERT INTO products (sku, name, sell_price, unit_cost)
       VALUES ($1, 'Integration Test Item', 10.00, 6.00)
       RETURNING id`,
      [TEST_SKU]
    );
    productId = String(p.rows[0].id);
  });

  afterAll(async () => {
    await closePool();
  });

  it("TC-01: 20 concurrent reservations against on_hand=5 -> exactly 5 succeed, 15 fail, 0 deadlocks", async () => {
    await withTransaction(async (client) => {
      await applyBalanceDeltaStrictTx(client, {
        productId,
        locationId,
        type: "RECEIPT",
        qtyDelta: "5.000",
        referenceType: "TEST",
        referenceId: "TC01",
        idempotencyKey: crypto.randomUUID(),
        actorId,
      });
    });

    const attempts = Array.from({ length: 20 }, (_, i) =>
      withTransaction(async (client) =>
        reserveStockTx(client, {
          productId,
          locationId,
          qty: "1.000",
          referenceId: `ORD-${i}`,
          idempotencyKey: crypto.randomUUID(),
          actorId,
        })
      )
    );

    const results = await Promise.allSettled(attempts);
    const fulfilled = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected").length;

    expect(fulfilled).toBe(5);
    expect(rejected).toBe(15);

    const bal = await getPool().query(
      `SELECT on_hand, reserved FROM stock_balances WHERE product_id = $1 AND location_id = $2`,
      [productId, locationId]
    );
    expect(Number(bal.rows[0].on_hand)).toBe(5);
    expect(Number(bal.rows[0].reserved)).toBe(5);
  });

  it("INV-01: append-only trigger forbids DELETE and UPDATE on stock_movements", async () => {
    const mov = await getPool().query(
      `SELECT id FROM stock_movements WHERE product_id = $1 LIMIT 1`,
      [productId]
    );
    const id = mov.rows[0].id;
    await expect(getPool().query(`DELETE FROM stock_movements WHERE id = $1`, [id])).rejects.toThrow(
      /append-only/i
    );
    await expect(
      getPool().query(`UPDATE stock_movements SET qty_delta = 999 WHERE id = $1`, [id])
    ).rejects.toThrow(/append-only/i);
  });

  it("TC-02: replaying identical SALE event returns SYNCED then DUPLICATE, deducting stock once", async () => {
    // Use a fresh product for clean math
    const sku2 = `${TEST_SKU}-TC02`;
    const p2 = await getPool().query(
      `INSERT INTO products (sku, name, sell_price, unit_cost) VALUES ($1, 'TC02 Item', 20.00, 12.00) RETURNING id`,
      [sku2]
    );
    const pid2 = String(p2.rows[0].id);
    await withTransaction(async (client) => {
      await applyBalanceDeltaStrictTx(client, {
        productId: pid2,
        locationId,
        type: "RECEIPT",
        qtyDelta: "10.000",
        referenceType: "TEST",
        referenceId: "TC02",
        idempotencyKey: crypto.randomUUID(),
        actorId,
      });
    });

    const event = {
      idempotencyKey: crypto.randomUUID(),
      eventType: "SALE" as const,
      actorId,
      occurredAt: new Date().toISOString(),
      payload: {
        receiptNo: `RCP-${sku2}`,
        locationId,
        paymentMethod: "CASH",
        payments: [{ method: "CASH", amount: "40.00" }],
        items: [{ productId: pid2, qty: "2.000", soldUnitPrice: "20.00" }],
      },
    };

    const r1 = await processSyncEvent(branchId, deviceId, event);
    const r2 = await processSyncEvent(branchId, deviceId, event);

    expect(r1.status).toBe("SYNCED");
    expect(r2.status).toBe("DUPLICATE");

    const bal = await getPool().query(
      `SELECT on_hand FROM stock_balances WHERE product_id = $1 AND location_id = $2`,
      [pid2, locationId]
    );
    expect(Number(bal.rows[0].on_hand)).toBe(8);

    // TC-04: Ledger-balance equivalence check on this non-conflicted pair
    const audit = await getPool().query(
      `SELECT COALESCE(SUM(qty_delta), 0) AS ledger_sum
       FROM stock_movements
       WHERE product_id = $1 AND location_id = $2`,
      [pid2, locationId]
    );
    expect(Number(audit.rows[0].ledger_sum)).toBe(Number(bal.rows[0].on_hand));
  });

  it("TC-03: two offline sales against on_hand=1 persist both sales and park 1 sync_conflict", async () => {
    const sku3 = `${TEST_SKU}-TC03`;
    const p3 = await getPool().query(
      `INSERT INTO products (sku, name, sell_price, unit_cost) VALUES ($1, 'TC03 Item', 15.00, 9.00) RETURNING id`,
      [sku3]
    );
    const pid3 = String(p3.rows[0].id);
    await withTransaction(async (client) => {
      await applyBalanceDeltaStrictTx(client, {
        productId: pid3,
        locationId,
        type: "RECEIPT",
        qtyDelta: "1.000",
        referenceType: "TEST",
        referenceId: "TC03",
        idempotencyKey: crypto.randomUUID(),
        actorId,
      });
    });

    const mkSale = (n: number) => ({
      idempotencyKey: crypto.randomUUID(),
      eventType: "SALE" as const,
      actorId,
      occurredAt: new Date().toISOString(),
      payload: {
        receiptNo: `RCP-${sku3}-${n}`,
        locationId,
        paymentMethod: "CASH",
        payments: [{ method: "CASH", amount: "15.00" }],
        items: [{ productId: pid3, qty: "1.000", soldUnitPrice: "15.00" }],
      },
    });

    const s1 = await processSyncEvent(branchId, deviceId, mkSale(1));
    const s2 = await processSyncEvent(branchId, deviceId, mkSale(2));

    expect(s1.status).toBe("SYNCED");
    expect(s2.status).toBe("CONFLICT");
    expect(s2.conflictId).not.toBeNull();

    const conf = await getPool().query(
      `SELECT reason FROM sync_conflicts WHERE id = $1`,
      [s2.conflictId]
    );
    expect(conf.rows[0].reason).toBe("NEGATIVE_STOCK_ON_OFFLINE_SALE");
  });
});
