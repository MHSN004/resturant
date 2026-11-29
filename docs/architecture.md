# DineFlow — Architecture

## System overview

```mermaid
flowchart LR
  subgraph Clients["Next.js web app (Vercel)"]
    C[Customer QR menu<br>/t/:qrToken]
    K[Kitchen board<br>/kitchen]
    W[Waiter floor<br>/waiter]
    D[Manager / owner dashboard<br>/dashboard]
    A[Super admin<br>/admin]
  end
  subgraph API["NestJS API (Railway)"]
    REST[REST /api/v1]
    RT[Socket.IO /rt]
  end
  DB[(PostgreSQL 16<br>Row-Level Security)]
  C -- session token --> REST
  K & W & D & A -- JWT --> REST
  C & K & W & D -. live events .- RT
  REST --> DB
  REST -- broadcast after commit --> RT
```

| Layer | Choice | Why |
|---|---|---|
| Monorepo | pnpm workspaces + Turborepo | One repo, shared types, same layout as Hostel Hub |
| API | NestJS 11, Prisma 6, class-validator, Swagger at `/api/docs` | Modules per domain, DI, validation at the edge |
| Realtime | Socket.IO namespace `/rt` | Rooms per restaurant and per table session; auto-reconnect |
| Database | PostgreSQL 16 with RLS | Tenant isolation enforced by the database, not only by code |
| Web | Next.js 15 App Router, React 19, Tailwind 4 | One responsive app for every role and device |
| Shared | `@dineflow/shared` | Money maths, order state machine, loyalty rules, wire types, used by API and web |

## Repository layout

```
apps/api       NestJS API (auth, dining, management, admin, realtime) + Prisma schema & migrations
apps/web       Next.js app (customer, kitchen, waiter, dashboard, admin)
packages/shared Domain logic + wire types (unit-tested with node:test)
docs/          requirements.md, architecture.md, roadmap.md
docker/        Postgres role bootstrap (also used by CI)
```

## Multi-tenancy and security

- **Tenant = restaurant.** Every tenant table has `restaurant_id`.
- **RLS fails closed.** The API connects as `dineflow_app` (NOSUPERUSER, NOBYPASSRLS). Each request runs inside a
  transaction that sets `app.current_restaurant_id` with `set_config(..., true)` (transaction-local, safe with pooling).
  No context = zero rows. The API refuses to boot if its role could bypass RLS; CI checks this too.
- **Platform scope** (`app.scope = 'platform'`) is used only for sign-in lookups, QR-code resolution and super-admin
  screens.
- **Two migration roles:** `dineflow_migrator` owns the schema; `dineflow_app` only has DML. The audit log is
  append-only (trigger + revoked UPDATE/DELETE).
- **Auth:** Argon2id passwords; 15-minute HS256 access JWT; 7-day opaque refresh tokens stored as HMAC, rotated on every
  use with family-wide revocation on reuse; account lock after 5 failures. Owners/admin sign in by email; staff by
  restaurant code + username.
- **RBAC:** global `JwtAuthGuard` + `RolesGuard`. A route without `@Roles` is open only to OWNER/SUPER_ADMIN (default
  deny for kitchen/waiter). Super-admin routes also require a token without a restaurant.
- **Customers** have no accounts: the QR code holds a 128-bit random token; joining returns a signed session token
  (separate secret, 12 h) bound to one restaurant + table + session.

## Core flows

### Order lifecycle

```mermaid
stateDiagram-v2
  [*] --> PLACED: customer / waiter places
  PLACED --> PREPARING: kitchen
  PREPARING --> READY: kitchen
  READY --> SERVED: waiter
  PLACED --> CANCELLED: kitchen / manager (reason)
  PREPARING --> CANCELLED: kitchen / manager (reason)
```

Rules live in `packages/shared/src/order-flow.ts` and are enforced by the API (optimistic update guards against two
devices changing the same order).

### Table session and bill

```mermaid
stateDiagram-v2
  [*] --> OPEN: first scan (or waiter opens)
  OPEN --> BILL_REQUESTED: guest asks for bill / starts payment
  BILL_REQUESTED --> OPEN: guest orders more
  OPEN --> CLOSED: confirmed payments cover total
  BILL_REQUESTED --> CLOSED: confirmed payments cover total
```

- One open session per table (partial unique index; concurrent scans join the same session).
- Bill = active items of non-cancelled orders → discounts → service charge → tax (`packages/shared/src/billing.ts`).
- Payment states: `PENDING → CONFIRMED | REJECTED`. Only confirmed money counts. A new payment can never exceed
  `balance − pending`, so double payment is impossible. Money changes lock the session row (`SELECT … FOR UPDATE`).
- Cash: guest taps "Pay cash" → pending payment + waiter alert → waiter enters cash received (change shown) → confirmed.
- Digital (until a gateway is connected): guest sends money using the restaurant's payment details, enters the
  transaction ID → staff verify → confirmed. A gateway adapter will confirm automatically later.

### Loyalty

On confirmation of a **digital** payment with a phone number: points = floor(amount / Rs 100) × rate; customer record
upserted; one coupon from the newest active offer per paid visit. Coupons are single-use, phone-bound, expire after the
offer's validity, and are applied as a fixed bill discount before payment.

## Reliability

- **Idempotency:** orders and payments carry a client-generated `clientRequestId` (unique per restaurant); resending
  returns the original.
- **Realtime safety net:** clients resync on (re)connect and poll every 20–30 s, so a dropped socket never leaves a stale
  screen. Events are broadcast only after the transaction commits.
- **Errors:** one global filter maps validation, Prisma and PostgreSQL errors to stable `{ code, message }` bodies
  without leaking SQL.

## Deployment

| Piece | Where | Notes |
|---|---|---|
| API | Railway, `apps/api/Dockerfile`, `apps/api/railway.json` | Pre-deploy runs `scripts/release.sh`: role bootstrap (first deploy), `prisma migrate deploy`, super admin, optional demo seed |
| Database | Railway PostgreSQL | `DATABASE_URL` → `dineflow_app`, `MIGRATION_DATABASE_URL` → `dineflow_migrator` |
| Web | Vercel, root `apps/web` (`vercel.json`) | `NEXT_PUBLIC_API_URL` = public API URL |

Required API variables: `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
`SESSION_TOKEN_SECRET` (all three different, 32+ chars), `CORS_ORIGINS` (the Vercel URL), `APP_WEB_URL`. First deploy
only: `DATABASE_ADMIN_URL`, `DINEFLOW_MIGRATOR_PASSWORD`, `DINEFLOW_APP_PASSWORD`; optional `SUPER_ADMIN_EMAIL`,
`SUPER_ADMIN_PASSWORD`, `SEED_DEMO=true`.

## Testing

- `packages/shared`: unit tests for money, bill, order flow, loyalty, phone validation (`pnpm --filter @dineflow/shared test`).
- `apps/api`: Jest unit tests and an end-to-end test (`test/flow.e2e-spec.ts`) that boots the real app against
  PostgreSQL and runs onboarding → menu → QR order → kitchen → waiter → digital payment → loyalty → review → coupon
  redemption → cash payment, plus tenant-isolation and suspension checks.
- CI also verifies migrations match `schema.prisma` (drift check), the runtime role cannot bypass RLS, the demo seed
  runs twice, the web app builds, and the Docker image builds.
