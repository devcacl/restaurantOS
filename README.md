# RestaurantOS

[![CI](https://github.com/devcacl/restaurantos/actions/workflows/ci.yml/badge.svg)](https://github.com/devcacl/restaurantos/actions/workflows/ci.yml)

A multi-tenant restaurant management system: point of sale with table billing,
a live kitchen display, menu, inventory with stock that moves on every sale,
purchasing, a sales dashboard and an audit log. Each restaurant only ever sees
its own data, and each role only sees the screens it needs.

**Live demo:** _coming soon_ (free hosting: the first request after 15 idle
minutes takes about a minute while the server wakes up).

| Role   | Email                     | Password    | Sees                  |
| ------ | ------------------------- | ----------- | --------------------- |
| Owner  | `admin@restaurantos.com`  | `admin123`  | everything            |
| Waiter | `waiter@restaurantos.com` | `waiter123` | POS and table billing |
| Cook   | `cook@restaurantos.com`   | `cook123`   | kitchen display       |

The login screen has one-click buttons for each role. The demo data is
rebuilt every night, so feel free to break things.

## Stack

- **API:** NestJS 10, Prisma 5, PostgreSQL, JWT auth, Socket.IO
- **Web:** React 18, Vite, Tailwind CSS
- **Infra:** Docker, GitHub Actions, Render (API + static site), Neon (Postgres)

```mermaid
graph LR
  Web["React SPA<br/>(Render static site)"] -->|REST /api/v1| API["NestJS API<br/>(Render web service)"]
  Web -->|Socket.IO /realtime| API
  API -->|Prisma| DB[("PostgreSQL<br/>(Neon)")]
  GH["GitHub Actions"] -->|tests on every PR| API
  GH -->|nightly demo reset| DB
```

## What it does

- **POS:** pick a table, add dishes, send the order to the kitchen. Prices and
  totals are always calculated on the server, never taken from the client.
- **Table billing:** charge cash, card or transfer, partially or in full. A
  table can't be freed while it still has an open bill.
- **Kitchen display:** orders flow `PENDING → CONFIRMED → PREPARING → READY →
  DELIVERED`, updated live over WebSockets with a polling fallback.
- **Inventory:** every sale takes stock out, cancelling before cooking puts it
  back, and receiving a purchase adds it. Low stock raises a live alert.
- **Dashboard:** revenue, orders, average ticket and top sellers.
- **Audit log:** who changed what, with secrets redacted.

## Security: what was broken and how it was fixed

This project started as a prototype that looked finished but wasn't safe to
put online. The main problems, and the fix for each:

| Problem | Fix |
| ------- | --- |
| Login accepted **any password** for an existing email, and unknown emails were silently created as users. | Real bcrypt check, with the same timing for unknown emails; sign-up is its own endpoint. |
| Any logged-in user could read or change **another restaurant's** orders, tables or payments by changing an id in the URL. | A guard chain on every route: `JwtAuthGuard → TenantGuard → PermissionsGuard`. Ids from another tenant return 404. A unit test walks every controller and fails if a route is missing a guard. |
| Roles were defined but not enforced on most routes. | Permissions per role, synced to the database on start and checked per route. |
| CORS was open to every origin, and the WebSocket let anyone join any branch's live feed. | CORS limited to configured origins; sockets need a valid JWT and can only join their own restaurant's branches. |
| Order and audit responses included users' **password hashes**. | Responses select only public user fields; e2e tests check for leaks. |
| Paying the same order twice at the same moment created two payments. | Row locking (`SELECT … FOR UPDATE`) inside the payment transaction; a test fires 5 payments at once and expects exactly 1. |
| A weak default JWT secret in Docker Compose. | The API refuses to start in production with a secret under 32 characters, and Compose requires one. |
| Supabase's public Data API could read every table. | Row Level Security enabled in a migration, so only the API (the table owner) has access. |

## Run it locally

### Option A: Docker (everything in one command)

```bash
JWT_SECRET=$(openssl rand -hex 32) docker compose up --build
```

Web: http://localhost:8080 · API docs: http://localhost:3000/api/docs

### Option B: Node 22 and a local Postgres

```bash
# API
cd backend
cp .env.example .env          # point DATABASE_URL and DIRECT_URL at your Postgres
npm ci
npx prisma migrate deploy
npm run prisma:seed
npm run start:dev             # http://localhost:3000

# Web (another terminal)
cd frontend
npm ci
npm run dev                   # http://localhost:5173, proxies the API
```

## Tests

```bash
cd backend
npm test            # 111 unit tests: guards, permissions, order rules, redaction
npm run test:e2e    # 20 end-to-end tests against a real Postgres
```

The e2e suite needs a database with migrations applied and the seed loaded.
It covers authentication, tenant isolation, role permissions, server-side
pricing, the full order → kitchen → payment flow, overpayment, concurrent
payments, stock movements and socket authentication.

## CI/CD

- **`ci.yml`** runs on every pull request and push to `main`: typecheck,
  unit tests, migrations and seed on a Postgres service container, e2e tests,
  production builds of both apps and both Docker images.
- **Render** deploys `main` only after those checks pass (`render.yaml`).
  Migrations run when the API starts; `prisma migrate deploy` does nothing when
  there is nothing new.
- **`reset-demo.yml`** rebuilds the demo restaurant every night. The seed only
  touches the demo tenant, so other restaurants are never affected.

## Deploy your own

Any Postgres works; the live demo uses Neon's free plan.

1. Create a Neon project in AWS us-east-1 and copy two connection strings:
   the pooled one (host contains `-pooler`) as `DATABASE_URL` and the direct
   one as `DIRECT_URL`. End both with `?sslmode=require&connect_timeout=15`,
   and add `&pgbouncer=true` to the pooled one.
   With Supabase instead, use the transaction pooler (port 6543,
   `?pgbouncer=true`) and the session pooler (port 5432).
2. In Render, choose *New → Blueprint* and pick this repository. Fill in
   `DATABASE_URL`, `DIRECT_URL`, `CORS_ORIGINS` (the static site's URL) and
   `VITE_API_URL` (the API's URL). `JWT_SECRET` is generated for you.
3. Add `DATABASE_URL` and `DIRECT_URL` as GitHub Actions secrets and run the
   *Reset demo data* workflow once to load the demo restaurant.

Product image upload uses Supabase Storage when `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` are set on the API; without them it stores a
placeholder image.

## Project structure

```
backend/
  prisma/            schema, migrations, demo seed
  src/common/        guards, permissions, config, audit interceptor
  src/modules/       auth, orders, payments, tables, products, inventory,
                     purchases, dashboard, audit, realtime, health, …
  test/              e2e tests
frontend/
  src/views/         POS, kitchen, menu, inventory, purchases, dashboard, audit, team
  src/components/    table bill, login, layout
.github/workflows/   CI and nightly demo reset
render.yaml          Render Blueprint
docker-compose.yml   local full stack
```

## Known limitations and next steps

- **Money is stored as `Float`.** Fine for a demo, wrong for real accounting;
  it should be `Decimal` (or integer cents) end to end.
- **No refresh tokens.** Access tokens last 7 days and live in `localStorage`;
  a real deployment should use short-lived tokens with refresh, ideally in an
  httpOnly cookie.
- **No linting in CI yet** (ESLint isn't set up).
- **The frontend has no automated tests.** It's covered by type-checking, the
  production build and the API e2e suite; Playwright tests for the POS flow
  are next.
- **One 700 kB JavaScript bundle;** screens should be code-split.
- **Free hosting cold starts** of about a minute.
