# StockPulse PWA — Implementation Plan

## Slice Breakdown (Vertical Commits)
1. **Bootstrap & Config**: Git repo, Next.js App Router + TypeScript strict + Tailwind CSS, OWASP security headers, Vitest.
2. **Database & Migrations**: PostgreSQL schema (`db/migrations/001_initial_schema.sql`), migration runner, seed script with realistic demo branch, users, SKUs, codes, locations, suppliers, customers, and balances.
3. **Domain & Core Services**:
   - Decimal arithmetic helpers (`NUMERIC(12,2)` / `NUMERIC(12,3)` string-safe math)
   - QR & barcode payload grammar validator (`^INV:P:`, `^INV:C:`, `^INV:B:`, `^INV:L:`, `^INV:T:`, `^INV:PO:`, EAN-13/8, UPC-A, Code 128)
   - Zod wire contracts matching SRS Section 7
   - Auth, RBAC, bcrypt password/PIN hashing, signed session tokens, revocable device tokens
   - Atomic ledger engine (`SELECT ... FOR UPDATE` with sorted lock ordering, INV-01..INV-09)
   - WAC calculation, ROP draft PO engine, NotificationAdapter (Telegram/Web Push/log)
4. **REST API Routes**:
   - Auth: `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/device`, `/api/auth/shift-login`
   - Catalog: `/api/products`, `/api/products/[id]`, `/api/products/[id]/codes`, `/api/locations`, `/api/customers`, `/api/customers/[id]/repay`
   - Sync: `/api/sync/push` (idempotent FIFO batch), `/api/sync/pull` (composite cursor)
   - Operations: `/api/purchase-orders`, `/api/transfers`, `/api/counts`, `/api/closeout`, `/api/expenses`
   - Reporting & Alerts: `/api/ledger`, `/api/conflicts`, `/api/reports/dashboard`, `/api/reports/export` (streaming CSV), `/api/notifications/subscribe`, `/api/cron/digest`
5. **Offline PWA & Edge Engine**:
   - `public/manifest.webmanifest`, `public/sw.js` (`skipWaiting: false`), `/offline` fallback, SVG app icons
   - `src/lib/db/dexie.ts` (`InventoryEdgeDB`)
   - `src/lib/sync/engine.ts` (hybrid trigger loop, exponential backoff, outbox guard, JSON backup export)
   - `src/lib/scanner/index.ts` (keyboard-wedge burst detector + camera BarcodeDetector/fallback + torch + debounce)
   - Shared UI shell components (UpdateBanner, OfflineStatusBar, ScannerBar, ReceiptPrinter)
6. **Store Edge UI Routes**: `/app`, `/pos`, `/receive`, `/transfer`, `/count`, `/closeout`, `/lookup`
7. **Remote Owner UI Routes**: `/dashboard`, `/ledger`, `/conflicts`, `/labels`
8. **Verification**: Automated Vitest suite covering TC-01 through TC-11, typecheck, and production build.
