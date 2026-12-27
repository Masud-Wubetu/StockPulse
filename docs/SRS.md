# StockPulse PWA — Software Requirements Specification Baseline

Document ID: `SRS-INV-PWA-001` v1.0 (ISO/IEC/IEEE 29148:2018 & ISO/IEC 25010:2023)

This living repository specification tracks the working decisions and invariants implemented from the baseline SRS PDF.

## Working Decisions (Section 10 Open Issues)
- **OI-01 (ORM / DB Layer)**: Using `pg` (node-postgres) with pure parameterized SQL migrations in `db/migrations/` matching Appendix A DDL directly for exact `NUMERIC(12,3)` / `NUMERIC(12,2)` precision, `CHECK` constraints, `SELECT ... FOR UPDATE` deterministic lock ordering, and `ON CONFLICT (idempotency_key) DO NOTHING`.
- **OI-02 (QR / Barcode Library)**: Dual QR + 1D support via `barcode-detector` (self-hosted fallback friendly) + HID USB/BT keyboard-wedge burst detection + manual code/search fallback + `qrcode` for printable SVG/PNG label generation.
- **OI-03 (Currency & Tax)**: Single configurable currency per branch in `branches.settings` (default `USD`), non-fiscal internal receipts.
- **OI-04 (Notifications & Language)**: Provider-agnostic `NotificationAdapter` supporting Telegram Bot API, console/mock adapter, and Web Push subscriptions.
- **OI-05 (Caps & Tolerances)**: Configurable per-branch JSON in `branches.settings` (`maxDiscountPct`, `maxPriceOverridePct`, `cashVarianceTolerance`, `clockDriftMinutes`, `damageApprovalThreshold`).
- **OI-06 (Tenancy Model)**: Single-company multi-branch `branch_id` scoping with strict server-side RBAC enforcement.
- **OI-07 (Conflict / Backdate SLA)**: Offline sales that would push `on_hand < 0` persist the financial sale and park `NEGATIVE_STOCK_ON_OFFLINE_SALE` in `sync_conflicts`; events drifting > ±15 minutes from server arrival are flagged in `sync_conflicts` (`CLOCK_DRIFT`).

## Mandatory Invariants (INV-01 to INV-09)
- **INV-01**: Ledger Immutability — `stock_movements`, `sales`, `audit_logs` are append-only.
- **INV-02**: Ledger-Balance Equivalence — `SUM(qty_delta)` equals `stock_balances.on_hand` for all non-conflicted pairs.
- **INV-03**: Idempotent Ingestion — replaying `idempotency_key` never duplicates records.
- **INV-04**: Online Non-Negativity vs. Offline Truth.
- **INV-05**: Deadlock-Free Lock Ordering — deterministically sort `(product_id, location_id)` before `SELECT ... FOR UPDATE`.
- **INV-06**: Cost Snapshot Isolation — `sale_items.cost_snapshot` locked at sale time.
- **INV-07**: Blind Integrity — withhold `system_qty` and `expected_cash` from Cashier/Storekeeper API responses before submit.
- **INV-08**: Zero Silent Data Loss — block logout/reset when outbox has `PENDING` items unless Admin exports backup JSON.
- **INV-09**: Numeric Precision — `NUMERIC(12,3)` for quantities, `NUMERIC(12,2)` for money, string-encoded decimals on the wire.
