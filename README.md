# StockPulse PWA

Offline-first inventory management, QR-driven stock control, Point of Sale (POS), and remote branch visibility platform built from `SRS-INV-PWA-001 v1.0`.

## Stack
- **Frontend / API**: Next.js 16 (App Router, Turbopack, TypeScript strict mode, Tailwind CSS v4)
- **Database**: PostgreSQL with pure parameterized SQL migrations (`db/migrations/001_initial_schema.sql`) and append-only triggers enforcing **INV-01**
- **Offline Edge & PWA**: Dexie.js 4 (`InventoryEdgeDB`), Service Worker (`public/sw.js` with `skipWaiting: false`), `manifest.webmanifest`, `/offline` fallback, HID keyboard-wedge scanner burst detection, and `qrcode` SVG label generation
- **Testing**: Vitest (unit + real PostgreSQL integration tests)

## Quickstart
```bash
# 1. Start PostgreSQL (or use docker compose up -d)
cp .env.example .env.local

# 2. Install, migrate & seed
npm install
npm run db:migrate
npm run db:seed

# 3. Run dev server
npm run dev
```

## Demo Credentials (seeded)
| Role | Email | Password | Shift PIN |
|------|-------|----------|-----------|
| Owner (`ADMIN`) | `owner@stockpulse.local` | `Admin123!` | `1234` |
| Manager (`MANAGER`) | `manager@stockpulse.local` | `Staff123!` | `2345` |
| Storekeeper | `store@stockpulse.local` | `Staff123!` | `3456` |
| Cashier | `cashier@stockpulse.local` | `Staff123!` | `4567` |

- Default edge device ID: `dev_br1_tab01`
- Default edge device token: `sp_dev_demo_token_br1_tab01`

## Verification
```bash
npm test            # Unit + PostgreSQL integration tests (TC-01..TC-05, TC-10, INV-01..INV-09)
npm run typecheck   # TypeScript strict check
npm run build       # Next.js production build
```

## Docs
- [docs/SRS.md](docs/SRS.md) — Living SRS baseline & invariants
- [docs/PLAN.md](docs/PLAN.md) — Vertical implementation slices
