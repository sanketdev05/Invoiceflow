# Project Overview

## What InvoiceFlow is

InvoiceFlow is a **SaaS billing and invoicing platform** for freelancers and small businesses. The goal of this repository is to demonstrate a realistic end-to-end subscription lifecycle:

- user registration/login
- workspace-scoped data
- plan catalog (Free/Pro/Business)
- Stripe-hosted checkout and signed webhooks
- subscription state transitions
- grace-period handling
- plan-based feature gating
- basic client/invoice/analytics UI

Some capabilities remain intentionally simplified while the core billing and invoicing workflows are complete.

## Current stack

| Area              | Technology                                 | Notes                                                         |
| ----------------- | ------------------------------------------ | ------------------------------------------------------------- |
| Backend runtime   | Node.js (tested with Node 24.x in session) | Prisma 7 requires Node 20.19+/22.12+/24+                      |
| Backend framework | Express 5                                  | Async handler still used; error handler returns proper status |
| Language          | TypeScript 7                               | Backend uses `NodeNext`; frontend uses `Bundler` resolution   |
| ORM/DB            | Prisma 7 + PostgreSQL                      | Driver adapter via `@prisma/adapter-pg` + `pg`                |
| Validation        | Zod 4                                      | Used in route input schemas                                   |
| Auth              | JWT in httpOnly cookie + bcryptjs          | Persisted per-session revocation; each user owns one or more workspaces |
| Frontend          | React 19 + Vite 8                          | React Router 7                                                |
| Styling           | Plain CSS                                  | Responsive custom CSS in `frontend/src/styles/app.css`        |

## Product capabilities

### Implemented

- **Auth**: register, login, logout, `/me` session endpoint; each JWT is backed by an expiring server-side session that logout revokes individually.
- **Workspace model**: one user owns multiple private workspaces; login asks the owner to choose when there is more than one.
- **Plans**: FREE ($0, 5 invoices), PRO ($15/mo), BUSINESS ($49/mo), seeded by Prisma seed.
- **Billing lifecycle (Stripe)**: hosted checkout, signed webhooks, immediate cancellation, billing-portal payment-method management, and idempotent webhook processing.
- **Subscription states**: `INCOMPLETE`, `ACTIVE`, `PAST_DUE`, `CANCELED`, `TRIALING` enum exists; lifecycle uses core states.
- **Grace period**: payment failure sets `PAST_DUE` + `gracePeriodEndsAt`; job/enforcement endpoint cancels overdue subscriptions and downgrades to FREE.
- **Entitlements**: analytics, custom branding, multiple users, team management, advanced analytics, invoice limit.
- **Notifications**: in-app notifications; optional email stub on payment failure.
- **Account recovery**: password reset and verification links are available only when a transactional email provider is configured in production/staging; development/test may use the redacted stub.
- **Dashboard**: all-plan operational metrics, a currency-scoped 12-month paid-revenue chart, recent invoices, and first-run guidance.
- **Currency handling**: Dashboard and gated Analytics totals are scoped to one selected currency; the app does not convert or sum different currencies together.
- **Clients/Invoices**: create/list with page-number pagination (default 50, maximum 100); client search is server-side. Due dates can be edited on unpaid invoices. Owners can record that a sent or overdue invoice was paid (this does not collect money). Invoice PDFs download directly and can be attached to a Gmail email after the workspace owner connects Gmail.
- **Input validation**: Zod request failures return structured 400 responses; invoice amount bounds match PostgreSQL `Int`, and invoice currencies are validated against supported ISO 4217 codes.
- **Analytics**: database aggregates provide the currency-scoped financial summary and Business-plan invoice counts by status shown as a chart and table; the analytics-gated CSV export streams the full workspace in batches of 500.
- **Operations**: `/api/health` is a liveness check; `/api/ready` verifies database connectivity. SIGINT/SIGTERM stop the grace-period timer, close HTTP intake, and disconnect Prisma after active requests drain.

### Stubbed / simplified

- **Subscription email notifications**: remain stubbed; invoice delivery uses Gmail OAuth.
- **Invoice delivery tracking**: attempts and Gmail message IDs are persisted with idempotent retries; ambiguous attempts beyond the provider retry window need manual reconciliation. Bounce handling and delivery webhooks are not implemented.
- **Stripe integration**: hosted subscription checkout, webhook verification/event reconciliation, customer cancellation, and optional payment-method portal; test/live Stripe account configuration is external.
- **Invoice limit enforcement**: Free plans use calendar-month counting; paid plans use synchronized Stripe billing periods.
- **Stripe test/live account setup and webhook delivery** must be configured outside the application.
- **Workspace sharing**: invitations, roles, and collaboration are not implemented; workspaces are owner-only.

## Setup

### Prerequisites

- Node.js compatible with dependencies (Node 20.19+/22.12+/24+ recommended for Prisma 7)
- npm
- PostgreSQL running locally

### 1. Create database

```sql
CREATE DATABASE invoiceflow;
```

### 2. Configure backend environment

```powershell
cd backend
Copy-Item .env.example .env
```

Update `backend/.env` as needed, especially `DATABASE_URL` and `JWT_SECRET`.

### 3. Install dependencies

```powershell
cd backend
npm install

cd ..\frontend
npm install
```

### 4. Initialize database

```powershell
cd backend
npm run db:setup
```

`db:setup` runs Prisma generate, migrations, and seed.

### 5. Run locally

Backend:

```powershell
cd backend
npm run dev
```

Frontend (new terminal):

```powershell
cd frontend
npm run dev
```

- Frontend: http://localhost:5173
- Backend health: http://localhost:4000/api/health
- Backend readiness: http://localhost:4000/api/ready

## Environment variables

See [backend/.env.example](../backend/.env.example). Key variables:

| Variable              | Purpose                                     | Default/example          |
| --------------------- | ------------------------------------------- | ------------------------ |
| `PORT`                | Backend port                                | `4000`                   |
| `CLIENT_URL`          | CORS origin / frontend URL                  | `http://localhost:5173`  |
| `DATABASE_URL`        | PostgreSQL connection string                | local postgres example   |
| `JWT_SECRET`          | JWT signing secret                          | replace in real use      |
| `JWT_EXPIRES_IN`      | JWT expiry                                  | `7d`                     |
| `COOKIE_NAME`         | Auth cookie name                            | `invoiceflow_token`      |
| `BILLING_PROVIDER`    | Billing provider; only `stripe` is supported | `stripe`                 |
| `GRACE_PERIOD_DAYS`   | Days before past-due cancellation           | `7`                      |
| `STRIPE_SECRET_KEY`   | Stripe API secret key                       | empty in development     |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret             | empty in development     |
| `STRIPE_PRICE_PRO_ID` | Monthly USD Stripe Price for PRO             | empty in development     |
| `STRIPE_PRICE_BUSINESS_ID` | Monthly USD Stripe Price for BUSINESS  | empty in development     |
| `STRIPE_BILLING_PORTAL_CONFIGURATION_ID` | Optional payment-only portal configuration | empty |
| `BACKEND_URL`         | Public backend URL for OAuth callbacks      | `http://localhost:4000`  |
| `GOOGLE_CLIENT_ID`    | Google OAuth Web client ID                  | empty; configure locally |
| `GOOGLE_CLIENT_SECRET`| Google OAuth Web client secret              | empty; keep in `.env`    |
| `GOOGLE_OAUTH_REDIRECT_URL` | Gmail OAuth callback URL              | `<BACKEND_URL>/api/gmail/oauth/callback` |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte AES key        | empty; configure locally |
| `TRUSTED_PROXIES`     | Comma-separated reverse-proxy IP allowlist | empty (no trusted proxies) |

Production and staging startup require a valid HTTPS `CLIENT_URL`, PostgreSQL `DATABASE_URL`, a non-default `JWT_SECRET` of at least 32 bytes, and all four Stripe settings. Production also requires an `sk_live_` key. Unknown providers and mock billing are rejected.

Login and registration are limited per client IP using PostgreSQL-backed fixed windows (10 login attempts per 15 minutes; 5 registrations per hour). Invoice email delivery is limited to 20 distinct new idempotency keys per workspace per rolling 24 hours; retries with an existing key do not consume another slot. The historical `MOCK` database enum is retained, but mock checkout and webhook controls have been removed. Legacy mock-paid subscriptions are downgraded to Free/canceled by the Stripe migration while webhook audit events are retained.

## Scripts

### Backend

| Script             | Command                                   | Purpose                                                                          |
| ------------------ | ----------------------------------------- | -------------------------------------------------------------------------------- |
| `dev`              | `tsx watch src/index.ts`                  | Dev server with watch                                                            |
| `build`            | clean dist + `tsc -p tsconfig.build.json` | Compile backend to `dist/`                                                       |
| `start`            | `node dist/index.js`                      | Run compiled backend                                                             |
| `prisma:generate`  | `prisma generate`                         | Generate Prisma client                                                           |
| `prisma:migrate`   | `prisma migrate dev`                      | Dev migration                                                                    |
| `prisma:seed`      | `tsx prisma/seed.ts`                      | Seed plans                                                                       |
| `db:setup`         | generate + migrate + seed                 | Full local DB setup                                                              |
| `test:integration` | PostgreSQL integration tests              | Test workspace constraints/isolation, dashboard isolation, auth throttling, invoice email limits, webhook retries/concurrency, grace-period recovery, and invoice-limit concurrency |
| `test:security`   | focused configuration/webhook security tests | Validate production config and Stripe webhook verification |
| `test:operations` | `tsx --test tests/operations.test.ts`      | Test readiness and graceful shutdown without a database |

### Frontend

| Script    | Command                | Purpose                           |
| --------- | ---------------------- | --------------------------------- |
| `dev`     | `vite`                 | Dev server                        |
| `build`   | `tsc -b && vite build` | Typecheck/build production bundle |
| `preview` | `vite preview`         | Preview built frontend            |

## Stripe test-mode flow

Configure Stripe test-mode secret/webhook secrets and recurring Price IDs as described in the README. Use Stripe Checkout for signup and deliver the four supported subscription/payment events to `/api/webhooks/billing`. Automated tests validate signature handling and event normalization without making live Stripe requests.

## PostgreSQL integration tests

Use a dedicated local PostgreSQL database named `invoiceflow_constraint_test`. Set both `TEST_DATABASE_URL` and `DATABASE_URL` to that exact connection URL, apply migrations with `npx prisma migrate deploy`, then run `npm run test:integration` from `backend/`. The integration tests cover workspace integrity/isolation, dashboard isolation, auth throttling, invoice email limits, webhook retry/concurrency, grace-period recovery races, and invoice-limit concurrency; they refuse other database names and non-local hosts. Do not use a development or production database.

## Verification

The workspace/dashboard implementation was validated with:

- Prisma schema validation and client generation.
- Backend and frontend production builds.
- PostgreSQL integration tests against a disposable local `invoiceflow_constraint_test` database.
- Browser checks for first-run onboarding, client/invoice creation, workspace creation and login selection, and phone-width invoice cards without horizontal page overflow.

The PostgreSQL checks do not imply that any development or production database was migrated.
