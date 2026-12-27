import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { Pool } from "pg";

function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

async function seed() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PROD_SEED !== "true") {
    throw new Error(
      "Refusing to run demo seed script in production! Set ALLOW_PROD_SEED=true to override."
    );
  }
  const connectionString =
    process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/stockpulse";
  const pool = new Pool({ connectionString });
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1. Branch
    const branchRes = await client.query(`
      INSERT INTO branches (code, name)
      VALUES ('BR1', 'Main Street Flagship')
      ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
      RETURNING id;
    `);
    const branchId = Number(branchRes.rows[0].id);

    // 2. Locations (SHOP_FLOOR, STORAGE, IN_TRANSIT)
    const locData = [
      { code: "FLOOR-A1", name: "Main Shop Floor", type: "SHOP_FLOOR" },
      { code: "BACK-A2", name: "Backroom Warehouse", type: "STORAGE" },
      { code: "TRANSIT-01", name: "In-Transit Staging", type: "IN_TRANSIT" },
    ];
    const locMap: Record<string, number> = {};
    for (const loc of locData) {
      const r = await client.query(
        `INSERT INTO locations (branch_id, code, name, type)
         VALUES ($1, $2, $3, $4::location_type)
         ON CONFLICT (branch_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [branchId, loc.code, loc.name, loc.type]
      );
      locMap[loc.code] = Number(r.rows[0].id);
    }

    // 3. Users (bcrypt cost >= 10 per NFR-08)
    const adminPass = await bcrypt.hash("Admin123!", 10);
    const staffPass = await bcrypt.hash("Staff123!", 10);
    const pin1234 = await bcrypt.hash("1234", 10);
    const pin2345 = await bcrypt.hash("2345", 10);
    const pin3456 = await bcrypt.hash("3456", 10);
    const pin4567 = await bcrypt.hash("4567", 10);

    const userData = [
      { email: "owner@stockpulse.local", name: "Amina Owner", role: "ADMIN", pass: adminPass, pin: pin1234 },
      { email: "manager@stockpulse.local", name: "Dawit Manager", role: "MANAGER", pass: staffPass, pin: pin2345 },
      { email: "store@stockpulse.local", name: "Sara Storekeeper", role: "STOREKEEPER", pass: staffPass, pin: pin3456 },
      { email: "cashier@stockpulse.local", name: "Yonas Cashier", role: "CASHIER", pass: staffPass, pin: pin4567 },
    ];
    let adminId = 0;
    for (const u of userData) {
      const r = await client.query(
        `INSERT INTO users (branch_id, email, name, role, password_hash, shift_pin_hash)
         VALUES ($1, $2, $3, $4::user_role, $5, $6)
         ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [branchId, u.email, u.name, u.role, u.pass, u.pin]
      );
      if (u.role === "ADMIN") adminId = Number(r.rows[0].id);
    }

    // 4. Default Edge Device
    const demoDeviceToken = "sp_dev_demo_token_br1_tab01";
    await client.query(
      `INSERT INTO devices (device_id, branch_id, label, token_hash, last_synced_at)
       VALUES ('dev_br1_tab01', $1, 'Front Counter Tablet', $2, NOW())
       ON CONFLICT (device_id) DO NOTHING`,
      [branchId, hashToken(demoDeviceToken)]
    );

    // 5. Suppliers
    const supCheck = await client.query("SELECT id FROM suppliers WHERE name = 'Metro Wholesale' LIMIT 1");
    let supplierId: number;
    if (supCheck.rows.length > 0) {
      supplierId = Number(supCheck.rows[0].id);
    } else {
      const supRes = await client.query(
        `INSERT INTO suppliers (name, contact_name, phone, email)
         VALUES ('Metro Wholesale', 'Abebe T.', '+1-555-0101', 'orders@metrowholesale.local')
         RETURNING id`
      );
      supplierId = Number(supRes.rows[0].id);
    }

    // 6. Products & Multi-pack QR/EAN codes
    const products = [
      { sku: "SKU-00412", name: "Premium Arabica Coffee 500g", category: "Beverages", unit: "pcs", sell: "12.50", cost: "7.80", rop: "20", safety: "8", expiry: true, floorQty: "24.000", backQty: "60.000", ean: "6291041500213", carton: "INV:C:CTN-00412-12", mult: "12" },
      { sku: "SKU-00413", name: "Organic Whole Milk 1L", category: "Dairy", unit: "ltr", sell: "3.20", cost: "2.10", rop: "30", safety: "10", expiry: true, floorQty: "18.000", backQty: "40.000", ean: "6291041500220", carton: "INV:C:CTN-00413-12", mult: "12" },
      { sku: "SKU-00414", name: "Basmati Rice 5kg Bag", category: "Grains", unit: "bag", sell: "14.00", cost: "9.50", rop: "15", safety: "5", expiry: false, floorQty: "12.000", backQty: "35.000", ean: "6291041500237", carton: "INV:C:CTN-00414-6", mult: "6" },
      { sku: "SKU-00415", name: "Sunflower Cooking Oil 2L", category: "Pantry", unit: "btl", sell: "8.75", cost: "6.00", rop: "18", safety: "6", expiry: true, floorQty: "16.000", backQty: "30.000", ean: "6291041500244", carton: "INV:C:CTN-00415-6", mult: "6" },
      { sku: "SKU-00416", name: "Refined White Sugar 1kg", category: "Pantry", unit: "kg", sell: "2.40", cost: "1.65", rop: "40", safety: "15", expiry: false, floorQty: "32.000", backQty: "80.000", ean: "6291041500251", carton: "INV:C:CTN-00416-20", mult: "20" },
      { sku: "SKU-00417", name: "Fresh Brown Eggs Tray", category: "Dairy", unit: "tray", sell: "6.50", cost: "4.60", rop: "10", safety: "4", expiry: true, floorQty: "5.000", backQty: "4.000", ean: "6291041500268", carton: "INV:C:CTN-00417-10", mult: "10" },
      { sku: "SKU-00418", name: "Sparkling Mineral Water 500ml", category: "Beverages", unit: "btl", sell: "1.10", cost: "0.55", rop: "60", safety: "24", expiry: false, floorQty: "48.000", backQty: "120.000", ean: "6291041500275", carton: "INV:C:CTN-00418-24", mult: "24" },
      { sku: "SKU-00419", name: "Laundry Detergent 3kg", category: "Household", unit: "box", sell: "11.20", cost: "7.40", rop: "12", safety: "4", expiry: false, floorQty: "9.000", backQty: "20.000", ean: "6291041500282", carton: "INV:C:CTN-00419-6", mult: "6" },
    ];

    for (const p of products) {
      const pr = await client.query(
        `INSERT INTO products (sku, name, category, unit, sell_price, unit_cost, reorder_pt, safety_stk, avg_daily_use, lead_time_days, track_expiry)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 2.0, 3, $9)
         ON CONFLICT (sku) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [p.sku, p.name, p.category, p.unit, p.sell, p.cost, p.rop, p.safety, p.expiry]
      );
      const productId = Number(pr.rows[0].id);

      // Product codes (Unit QR, Carton QR, EAN-13)
      await client.query(
        `INSERT INTO product_codes (code, product_id, code_type, pack_multiplier)
         VALUES ($1, $2, 'QR_UNIT', 1)
         ON CONFLICT (code) DO NOTHING`,
        [`INV:P:${p.sku}`, productId]
      );
      await client.query(
        `INSERT INTO product_codes (code, product_id, code_type, pack_multiplier)
         VALUES ($1, $2, 'QR_CARTON', $3)
         ON CONFLICT (code) DO NOTHING`,
        [p.carton, productId, p.mult]
      );
      await client.query(
        `INSERT INTO product_codes (code, product_id, code_type, pack_multiplier)
         VALUES ($1, $2, 'EAN_13', 1)
         ON CONFLICT (code) DO NOTHING`,
        [p.ean, productId]
      );

      // Initial ledger balances (idempotent via idempotency_key)
      const floorId = locMap["FLOOR-A1"]!;
      const backId = locMap["BACK-A2"]!;
      const transitId = locMap["TRANSIT-01"]!;

      await client.query(
        `INSERT INTO stock_balances (product_id, location_id, on_hand, reserved)
         VALUES ($1, $2, 0, 0), ($1, $3, 0, 0), ($1, $4, 0, 0)
         ON CONFLICT (product_id, location_id) DO NOTHING`,
        [productId, floorId, backId, transitId]
      );

      const floorKey = `seed:${p.sku}:floor`;
      const floorMov = await client.query(
        `INSERT INTO stock_movements (product_id, location_id, type, qty_delta, reference_type, reference_id, idempotency_key, actor_id, note)
         VALUES ($1, $2, 'RECEIPT', $3, 'SEED', 'INIT', $4, $5, 'Opening floor stock')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [productId, floorId, p.floorQty, floorKey, adminId]
      );
      if (floorMov.rows.length > 0) {
        await client.query(
          `UPDATE stock_balances SET on_hand = on_hand + $1, updated_at = NOW()
           WHERE product_id = $2 AND location_id = $3`,
          [p.floorQty, productId, floorId]
        );
      }

      const backKey = `seed:${p.sku}:back`;
      const backMov = await client.query(
        `INSERT INTO stock_movements (product_id, location_id, type, qty_delta, reference_type, reference_id, idempotency_key, actor_id, note)
         VALUES ($1, $2, 'RECEIPT', $3, 'SEED', 'INIT', $4, $5, 'Opening backroom stock')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [productId, backId, p.backQty, backKey, adminId]
      );
      if (backMov.rows.length > 0) {
        await client.query(
          `UPDATE stock_balances SET on_hand = on_hand + $1, updated_at = NOW()
           WHERE product_id = $2 AND location_id = $3`,
          [p.backQty, productId, backId]
        );
      }

      if (p.expiry) {
        const expDate = p.sku === "SKU-00417" ? "2027-01-05" : "2027-06-30";
        await client.query(
          `INSERT INTO batch_lots (product_id, location_id, lot_code, expires_at, on_hand)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (product_id, location_id, lot_code) DO NOTHING`,
          [productId, floorId, `${p.sku}-2612A`, expDate, p.floorQty]
        );
      }
    }

    // 7. Customers
    const custExists = await client.query("SELECT id FROM customers WHERE branch_id = $1 LIMIT 1", [branchId]);
    if (custExists.rows.length === 0) {
      await client.query(
        `INSERT INTO customers (branch_id, name, phone, credit_limit, balance_due)
         VALUES
           ($1, 'Cafe Selam', '+1-555-0201', 500.00, 0.00),
           ($1, 'Green Basket Mart', '+1-555-0202', 1200.00, 0.00),
           ($1, 'Walk-in Credit Account', '+1-555-0203', 150.00, 0.00)`,
        [branchId]
      );
    }

    // 8. Sample Approved PO ready for receiving demo
    const poRes = await client.query(
      `INSERT INTO purchase_orders (po_no, branch_id, supplier_id, status, created_by, approved_by, note)
       VALUES ('PO-2026-041', $1, $2, 'ON_ORDER', $3, $3, 'Weekly replenishment order')
       ON CONFLICT (po_no) DO NOTHING
       RETURNING id`,
      [branchId, supplierId, adminId]
    );
    if (poRes.rows.length > 0) {
      const poId = Number(poRes.rows[0].id);
      const eggs = await client.query("SELECT id FROM products WHERE sku = 'SKU-00417'");
      const coffee = await client.query("SELECT id FROM products WHERE sku = 'SKU-00412'");
      await client.query(
        `INSERT INTO purchase_order_items (po_id, product_id, ordered_qty, unit_cost)
         VALUES ($1, $2, 20.000, 4.50), ($1, $3, 30.000, 7.60)`,
        [poId, Number(eggs.rows[0].id), Number(coffee.rows[0].id)]
      );
    }

    await client.query("COMMIT");
    console.log("Seed complete!");
    console.log("Demo accounts:");
    console.log("  Owner:       owner@stockpulse.local / Admin123! (PIN: 1234)");
    console.log("  Manager:     manager@stockpulse.local / Staff123! (PIN: 2345)");
    console.log("  Storekeeper: store@stockpulse.local / Staff123! (PIN: 3456)");
    console.log("  Cashier:     cashier@stockpulse.local / Staff123! (PIN: 4567)");
    console.log("  Device ID:   dev_br1_tab01 | Token: " + demoDeviceToken);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});

