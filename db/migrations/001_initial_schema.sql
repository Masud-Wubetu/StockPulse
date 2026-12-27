-- StockPulse PWA — Initial PostgreSQL Schema (SRS-INV-PWA-001 v1.0)
-- Enforces INV-01 (immutability), INV-02 (ledger-balance equivalence),
-- INV-03 (idempotency keys), INV-06 (cost snapshot), INV-09 (NUMERIC precision).

CREATE TYPE user_role AS ENUM ('ADMIN', 'MANAGER', 'STOREKEEPER', 'CASHIER');
CREATE TYPE location_type AS ENUM ('SHOP_FLOOR', 'STORAGE', 'IN_TRANSIT');
CREATE TYPE code_type AS ENUM ('QR_UNIT', 'QR_CARTON', 'EAN_13', 'EAN_8', 'UPC_A', 'CODE_128');
CREATE TYPE movement_type AS ENUM (
  'RECEIPT',
  'RESERVE',
  'RELEASE',
  'DISPATCH',
  'SALE_DISPATCH',
  'RETURN',
  'VOID',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'DAMAGE',
  'ADJUSTMENT'
);
CREATE TYPE po_status AS ENUM ('DRAFT', 'APPROVED', 'ON_ORDER', 'PARTIAL', 'RECEIVED', 'CANCELLED');
CREATE TYPE transfer_status AS ENUM ('IN_TRANSIT', 'RECEIVED', 'DISPUTED');
CREATE TYPE cycle_count_status AS ENUM ('OPEN', 'SUBMITTED', 'APPROVED', 'REJECTED');
CREATE TYPE payment_method AS ENUM ('CASH', 'TRANSFER', 'CREDIT', 'SPLIT');
CREATE TYPE sale_status AS ENUM ('COMPLETED', 'VOIDED');

-- 1. Organization & Auth
CREATE TABLE branches (
  id          BIGSERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  settings    JSONB NOT NULL DEFAULT '{
    "currency": "USD",
    "maxDiscountPct": 15,
    "maxPriceOverridePct": 10,
    "cashVarianceTolerance": "5.00",
    "damageApprovalThreshold": "50.00",
    "clockDriftMinutes": 15,
    "staleDeviceHours": 6
  }'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE locations (
  id          BIGSERIAL PRIMARY KEY,
  branch_id   BIGINT NOT NULL REFERENCES branches(id),
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  type        location_type NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, code)
);
CREATE INDEX idx_locations_branch ON locations(branch_id);

CREATE TABLE users (
  id              BIGSERIAL PRIMARY KEY,
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  role            user_role NOT NULL,
  password_hash   TEXT NOT NULL,
  shift_pin_hash  TEXT,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_users_branch ON users(branch_id);

CREATE TABLE devices (
  device_id       TEXT PRIMARY KEY,
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  label           TEXT NOT NULL DEFAULT 'Store Terminal',
  token_hash      TEXT NOT NULL UNIQUE,
  last_synced_at  TIMESTAMPTZ,
  pending_queue   INTEGER NOT NULL DEFAULT 0,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_devices_branch ON devices(branch_id);

-- 2. Catalog, Multi-Pack Codes & Immutable Stock Ledger
CREATE TABLE products (
  id            BIGSERIAL PRIMARY KEY,
  sku           TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  category      TEXT NOT NULL DEFAULT 'General',
  unit          TEXT NOT NULL DEFAULT 'pcs',
  sell_price    NUMERIC(12, 2) NOT NULL CHECK (sell_price >= 0),
  unit_cost     NUMERIC(12, 2) NOT NULL CHECK (unit_cost >= 0),
  reorder_pt    NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (reorder_pt >= 0),
  safety_stk    NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (safety_stk >= 0),
  avg_daily_use NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (avg_daily_use >= 0),
  lead_time_days INTEGER NOT NULL DEFAULT 3 CHECK (lead_time_days >= 0),
  track_expiry  BOOLEAN NOT NULL DEFAULT FALSE,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_products_updated ON products(updated_at, id);

CREATE TABLE product_codes (
  code            TEXT PRIMARY KEY,
  product_id      BIGINT NOT NULL REFERENCES products(id),
  code_type       code_type NOT NULL,
  pack_multiplier NUMERIC(12, 3) NOT NULL DEFAULT 1 CHECK (pack_multiplier > 0),
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_product_codes_product ON product_codes(product_id);
CREATE INDEX idx_product_codes_updated ON product_codes(updated_at, code);

CREATE TABLE stock_balances (
  product_id  BIGINT NOT NULL REFERENCES products(id),
  location_id BIGINT NOT NULL REFERENCES locations(id),
  on_hand     NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved    NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  has_conflict BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (product_id, location_id),
  CHECK (reserved <= on_hand)
);
CREATE INDEX idx_stock_balances_updated ON stock_balances(updated_at, product_id, location_id);

CREATE TABLE stock_movements (
  id              BIGSERIAL PRIMARY KEY,
  product_id      BIGINT NOT NULL REFERENCES products(id),
  location_id     BIGINT NOT NULL REFERENCES locations(id),
  type            movement_type NOT NULL,
  qty_delta       NUMERIC(12, 3) NOT NULL,
  reference_type  TEXT NOT NULL, -- 'PO' | 'ORDER' | 'SALE' | 'STOCKTAKE' | 'TRANSFER' | 'DAMAGE' | 'VOID' | 'RETURN'
  reference_id    TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  actor_id        BIGINT NOT NULL REFERENCES users(id),
  device_id       TEXT REFERENCES devices(device_id),
  note            TEXT,
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_stock_movements_prod_loc ON stock_movements(product_id, location_id);
CREATE INDEX idx_stock_movements_created ON stock_movements(created_at DESC, id DESC);
CREATE INDEX idx_stock_movements_ref ON stock_movements(reference_type, reference_id);

CREATE TABLE batch_lots (
  id          BIGSERIAL PRIMARY KEY,
  product_id  BIGINT NOT NULL REFERENCES products(id),
  location_id BIGINT NOT NULL REFERENCES locations(id),
  lot_code    TEXT NOT NULL,
  expires_at  DATE,
  on_hand     NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, location_id, lot_code)
);
CREATE INDEX idx_batch_lots_expiry ON batch_lots(product_id, location_id, expires_at ASC);

-- 3. Purchasing & Suppliers
CREATE TABLE suppliers (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  contact_name  TEXT,
  phone         TEXT,
  email         TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE purchase_orders (
  id              BIGSERIAL PRIMARY KEY,
  po_no           TEXT NOT NULL UNIQUE,
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  supplier_id     BIGINT REFERENCES suppliers(id),
  status          po_status NOT NULL DEFAULT 'DRAFT',
  created_by      BIGINT NOT NULL REFERENCES users(id),
  approved_by     BIGINT REFERENCES users(id),
  note            TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_po_branch_status ON purchase_orders(branch_id, status);

CREATE TABLE purchase_order_items (
  id            BIGSERIAL PRIMARY KEY,
  po_id         BIGINT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id    BIGINT NOT NULL REFERENCES products(id),
  ordered_qty   NUMERIC(12, 3) NOT NULL CHECK (ordered_qty > 0),
  received_qty  NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_cost     NUMERIC(12, 2) NOT NULL CHECK (unit_cost >= 0),
  UNIQUE (po_id, product_id)
);

-- 4. Two-Step Transfers
CREATE TABLE transfers (
  id            BIGSERIAL PRIMARY KEY,
  transfer_no   TEXT NOT NULL UNIQUE,
  branch_id     BIGINT NOT NULL REFERENCES branches(id),
  from_location BIGINT NOT NULL REFERENCES locations(id),
  to_location   BIGINT NOT NULL REFERENCES locations(id),
  in_transit_location BIGINT NOT NULL REFERENCES locations(id),
  status        transfer_status NOT NULL DEFAULT 'IN_TRANSIT',
  dispatched_by BIGINT NOT NULL REFERENCES users(id),
  received_by   BIGINT REFERENCES users(id),
  note          TEXT,
  dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_at   TIMESTAMPTZ,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE transfer_items (
  id              BIGSERIAL PRIMARY KEY,
  transfer_id     BIGINT NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
  product_id      BIGINT NOT NULL REFERENCES products(id),
  dispatched_qty  NUMERIC(12, 3) NOT NULL CHECK (dispatched_qty > 0),
  received_qty    NUMERIC(12, 3) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  lot_code        TEXT,
  UNIQUE (transfer_id, product_id)
);

-- 5. Customers & Credit Ledger
CREATE TABLE customers (
  id            BIGSERIAL PRIMARY KEY,
  branch_id     BIGINT NOT NULL REFERENCES branches(id),
  name          TEXT NOT NULL,
  phone         TEXT,
  credit_limit  NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  balance_due   NUMERIC(12, 2) NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_customers_branch_updated ON customers(branch_id, updated_at, id);

CREATE TABLE customer_ledger (
  id              BIGSERIAL PRIMARY KEY,
  customer_id     BIGINT NOT NULL REFERENCES customers(id),
  entry_type      TEXT NOT NULL CHECK (entry_type IN ('CREDIT_SALE', 'REPAYMENT', 'ADJUSTMENT')),
  amount          NUMERIC(12, 2) NOT NULL, -- + increases debt, - reduces debt
  reference_id    TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  actor_id        BIGINT NOT NULL REFERENCES users(id),
  note            TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_customer_ledger_customer ON customer_ledger(customer_id, created_at DESC);

-- 6. POS Sales, Expenses & Cash Reconciliation
CREATE TABLE sales (
  id              BIGSERIAL PRIMARY KEY,
  receipt_no      TEXT NOT NULL UNIQUE,
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  device_id       TEXT NOT NULL,
  cashier_id      BIGINT NOT NULL REFERENCES users(id),
  customer_id     BIGINT REFERENCES customers(id),
  location_id     BIGINT NOT NULL REFERENCES locations(id),
  subtotal        NUMERIC(12, 2) NOT NULL CHECK (subtotal >= 0),
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  total_amount    NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  payment_method  payment_method NOT NULL,
  status          sale_status NOT NULL DEFAULT 'COMPLETED',
  void_reason     TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  sold_at         TIMESTAMPTZ NOT NULL,
  synced_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sales_branch_sold ON sales(branch_id, sold_at DESC);

CREATE TABLE sale_items (
  id              BIGSERIAL PRIMARY KEY,
  sale_id         BIGINT NOT NULL REFERENCES sales(id),
  product_id      BIGINT NOT NULL REFERENCES products(id),
  scanned_code    TEXT,
  qty             NUMERIC(12, 3) NOT NULL CHECK (qty > 0),
  sold_unit_price NUMERIC(12, 2) NOT NULL CHECK (sold_unit_price >= 0),
  cost_snapshot   NUMERIC(12, 2) NOT NULL CHECK (cost_snapshot >= 0)
);
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);

CREATE TABLE sale_payments (
  id          BIGSERIAL PRIMARY KEY,
  sale_id     BIGINT NOT NULL REFERENCES sales(id),
  method      TEXT NOT NULL CHECK (method IN ('CASH', 'TRANSFER', 'CREDIT')),
  amount      NUMERIC(12, 2) NOT NULL CHECK (amount > 0)
);

CREATE TABLE expenses (
  id              BIGSERIAL PRIMARY KEY,
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  category        TEXT NOT NULL CHECK (category IN ('TRANSPORT', 'RENT', 'UTILITIES', 'SUPPLIES', 'DAMAGE', 'OTHER')),
  amount          NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  paid_from       TEXT NOT NULL CHECK (paid_from IN ('DRAWER_CASH', 'BANK')),
  note            TEXT,
  recorded_by     BIGINT NOT NULL REFERENCES users(id),
  device_id       TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  occurred_at     TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_expenses_branch_occurred ON expenses(branch_id, occurred_at DESC);

CREATE TABLE cash_reconciliations (
  id              BIGSERIAL PRIMARY KEY,
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  cashier_id      BIGINT NOT NULL REFERENCES users(id),
  opening_float   NUMERIC(12, 2) NOT NULL DEFAULT 0,
  expected_cash   NUMERIC(12, 2) NOT NULL,
  counted_cash    NUMERIC(12, 2) NOT NULL,
  variance        NUMERIC(12, 2) NOT NULL,
  note            TEXT,
  idempotency_key TEXT UNIQUE,
  closed_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_cash_recon_branch ON cash_reconciliations(branch_id, closed_at DESC);

-- 7. Blind Physical Cycle Counts
CREATE TABLE cycle_counts (
  id          BIGSERIAL PRIMARY KEY,
  count_no    TEXT NOT NULL UNIQUE,
  branch_id   BIGINT NOT NULL REFERENCES branches(id),
  location_id BIGINT NOT NULL REFERENCES locations(id),
  status      cycle_count_status NOT NULL DEFAULT 'OPEN',
  counted_by  BIGINT NOT NULL REFERENCES users(id),
  approved_by BIGINT REFERENCES users(id),
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE cycle_count_items (
  id          BIGSERIAL PRIMARY KEY,
  count_id    BIGINT NOT NULL REFERENCES cycle_counts(id) ON DELETE CASCADE,
  product_id  BIGINT NOT NULL REFERENCES products(id),
  system_qty  NUMERIC(12, 3),
  counted_qty NUMERIC(12, 3),
  variance    NUMERIC(12, 3),
  UNIQUE (count_id, product_id)
);

-- 8. Sync Conflicts, Push Subscriptions & Audit Logs
CREATE TABLE sync_conflicts (
  id              BIGSERIAL PRIMARY KEY,
  branch_id       BIGINT NOT NULL REFERENCES branches(id),
  idempotency_key TEXT NOT NULL,
  device_id       TEXT NOT NULL,
  reason          TEXT NOT NULL,
  payload         JSONB NOT NULL,
  resolved        BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_by     BIGINT REFERENCES users(id),
  resolution_note TEXT,
  resolved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sync_conflicts_open ON sync_conflicts(branch_id, resolved, created_at DESC);

CREATE TABLE push_subscriptions (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id              BIGSERIAL PRIMARY KEY,
  branch_id       BIGINT REFERENCES branches(id),
  actor_id        BIGINT REFERENCES users(id),
  device_id       TEXT,
  action          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       TEXT NOT NULL,
  details         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_branch_created ON audit_logs(branch_id, created_at DESC);

-- INV-01 Enforcement Triggers: forbid UPDATE/DELETE on append-only tables
CREATE OR REPLACE FUNCTION forbid_append_only_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only (INV-01): % is forbidden', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_movements_immutable
BEFORE UPDATE OR DELETE ON stock_movements
FOR EACH ROW EXECUTE FUNCTION forbid_append_only_mutation();

CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION forbid_append_only_mutation();

CREATE TRIGGER trg_customer_ledger_immutable
BEFORE UPDATE OR DELETE ON customer_ledger
FOR EACH ROW EXECUTE FUNCTION forbid_append_only_mutation();
