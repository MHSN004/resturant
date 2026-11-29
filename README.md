# DineFlow

Multi-tenant SaaS for restaurants: guests scan the table QR code to order and pay, the kitchen and waiters work from live
screens, managers and owners run the restaurant, and the platform owner runs many restaurants on one system.
Built for Pakistan (PKR, JazzCash, Easypaisa, Raast). "DineFlow" is a working name, set in `packages/shared/src/brand.ts`.

- Web: https://dineflow-web-xi.vercel.app (Vercel project `dineflow-web`)
- API: https://api-production-31617528.up.railway.app/api/docs (Railway project `dineflow`)
- [Requirements](docs/requirements.md)
- [Architecture](docs/architecture.md)
- [Roadmap](docs/roadmap.md)

## Screens

| Who | Where | What |
|---|---|---|
| Guest | `/t/<qr-token>` | Menu, order, live status, call waiter, bill, pay, coupon, review, loyalty |
| Kitchen | `/kitchen` | Live ticket rail with timers, start/ready, remove item, sold-out switch |
| Waiter | `/waiter` | Calls from tables, cash collection, ready-to-serve by table, tables, assisted ordering |
| Manager / owner | `/dashboard` | Today, tables & bills, menu, QR codes, reviews, loyalty, staff; owner also money and settings |
| Platform admin | `/admin` | Restaurants, plans, suspensions, subscriptions |

## Run locally

Requires Node 22, pnpm 10 and Docker.

```bash
cp .env.example .env            # set passwords and three different 32+ char secrets
pnpm install
pnpm infra:up                   # PostgreSQL with the two database roles
pnpm db:generate && pnpm db:migrate
pnpm db:seed                    # demo restaurant (see below)
pnpm dev                        # API on :3001 (docs at /api/docs), web on :3000
```

Demo logins created by the seed:

| Role | Sign-in |
|---|---|
| Owner | `owner@demo.test` / `DemoOwner123` (Owner tab) |
| Manager | restaurant `demo-bistro`, user `manager` / `DemoStaff123` |
| Kitchen | restaurant `demo-bistro`, user `chef` / `DemoStaff123` |
| Waiter | restaurant `demo-bistro`, user `waiter` / `DemoStaff123` |
| Platform admin | set `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` before seeding |

The seed prints the guest menu link for table T1. The QR codes page prints cards for every table.

## Tests

```bash
pnpm --filter @dineflow/shared test     # domain rules
pnpm --filter @dineflow/api test        # API unit tests
pnpm test:e2e                           # full flow against the database in .env
```

## Deploy

API and database on Railway, web on Vercel. Environment variables and the release step are described in
[docs/architecture.md](docs/architecture.md#deployment).
