# Project Overview

## What InvoiceFlow is

InvoiceFlow is a **SaaS billing-lifecycle MVP** for freelancers and small businesses. The goal of this repository is to demonstrate a realistic end-to-end subscription lifecycle:

- user registration/login
- workspace-scoped data
- plan catalog (Free/Pro/Business)
- mock Stripe-like checkout and webhooks
- subscription state transitions
- grace-period handling
- plan-based feature gating
- basic client/invoice/analytics UI

It is intentionally an MVP: some capabilities are implemented as stubs or simplified rules.

## Current stack

| Area | Technology | Notes |
|---|---|---|
| Backend runtime | Node.js (tested with Node 24.x in session) | Prisma 7 requires Node 20.19+/22.12+/24+ |
| Backend framework | Express 5 | Async handler still used; error handler returns proper status |
| Language | TypeScript 7 | Backend uses `NodeNext`; frontend uses `Bundler` resolution |
| ORM/DB | Prisma 7 + PostgreSQL | Driver adapter via `@prisma/adapter-pg` + `pg` |
| Validation | Zod 4 | Used in route input schemas |
| Auth | JWT in httpOnly cookie + bcryptjs | Each user owns one or more workspaces |
| Frontend | React 19 + Vite 8 | React Router 7 |
| Styling | Plain CSS | Responsive custom CSS in `frontend/src/styles/app.css` |

## Product capabilities

### Implemented

- **Auth**: register, login, logout, `/me` session endpoint.
- **Workspace model**: one user owns multiple private workspaces; login asks the owner to choose when there is more than one.
- **Plans**: FREE ($0, 5 invoices), PRO ($15/mo), BUSINESS ($49/mo), seeded by Prisma seed.
- **Billing lifecycle (mock)**: checkout session creation, signed webhook events, idempotent webhook processing.
- **Subscription states**: `INCOMPLETE`, `ACTIVE`, `PAST_DUE`, `CANCELED`, `TRIALING` enum exists; lifecycle uses core states.
- **Grace period**: payment failure sets `PAST_DUE` + `gracePeriodEndsAt`; job/enforcement endpoint cancels overdue subscriptions and downgrades to FREE.
- **Entitlements**: analytics, custom branding, multiple users, team management, advanced analytics, invoice limit.
- **Notifications**: in-app notifications; optional email stub on payment failure.
- **Dashboard**: all-plan operational metrics, a currency-scoped 12-month paid-revenue chart, recent invoices, and first-run guidance.
- **Currency handling**: Dashboard and gated Analytics totals are scoped to one selected currency; the app does not convert or sum different currencies together.
- **Clients/Invoices**: create/list with due dates; due dates can be edited on unpaid invoices. Owners can record that a sent or overdue invoice was paid (this does not collect money). Invoice PDFs download directly and can be attached to a Resend email after recipient confirmation.
- **Analytics**: currency-scoped financial summary and Business-plan invoice counts by status shown as a chart and table; CSV export gated by analytics feature.

### Stubbed / simplified

- **Subscription email notifications**: remain stubbed; invoice delivery uses Resend.
- **Invoice delivery tracking**: attempts and Resend message IDs are persisted with idempotent retries; ambiguous attempts beyond the provider retry window need manual reconciliation. Bounce handling and delivery webhooks are not implemented.
- **Stripe real integration**: adapter skeleton only.
- **Invoice limit enforcement**: MVP total-invoice count check, not billing-period metering.
- **Real payment capture**: none; mock provider simulates events.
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

## Environment variables

See [backend/.env.example](../backend/.env.example). Key variables:

| Variable | Purpose | Default/example |
|---|---|---|
| `PORT` | Backend port | `4000` |
| `CLIENT_URL` | CORS origin / frontend URL | `http://localhost:5173` |
| `DATABASE_URL` | PostgreSQL connection string | local postgres example |
| `JWT_SECRET` | JWT signing secret | replace in real use |
| `JWT_EXPIRES_IN` | JWT expiry | `7d` |
| `COOKIE_NAME` | Auth cookie name | `invoiceflow_token` |
| `BILLING_PROVIDER` | `mock` or `stripe` | `mock` |
| `MOCK_WEBHOOK_SECRET` | Mock webhook signature secret | `mock_webhook_secret` |
| `GRACE_PERIOD_DAYS` | Days before past-due cancellation | `7` |
| `STRIPE_*` | Future Stripe integration | empty/placeholders |
| `EMAIL_PROVIDER` | Invoice email provider (`resend`) | `resend` |
| `RESEND_API_KEY` | Resend API key for invoice delivery | empty; configure locally |
| `EMAIL_FROM` | Verified sender identity for invoice emails | `InvoiceFlow <...>` |

## Scripts

### Backend

| Script | Command | Purpose |
|---|---|---|
| `dev` | `tsx watch src/index.ts` | Dev server with watch |
| `build` | clean dist + `tsc -p tsconfig.build.json` | Compile backend to `dist/` |
| `start` | `node dist/index.js` | Run compiled backend |
| `prisma:generate` | `prisma generate` | Generate Prisma client |
| `prisma:migrate` | `prisma migrate dev` | Dev migration |
| `prisma:seed` | `tsx prisma/seed.ts` | Seed plans |
| `db:setup` | generate + migrate + seed | Full local DB setup |
| `test:integration` | PostgreSQL integration tests | Test invoice workspace constraints, workspace selection, and dashboard isolation |

### Frontend

| Script | Command | Purpose |
|---|---|---|
| `dev` | `vite` | Dev server |
| `build` | `tsc -b && vite build` | Typecheck/build production bundle |
| `preview` | `vite preview` | Preview built frontend |

## Mock billing lifecycle test flow

1. Register/login.
2. Open Billing and choose PRO or BUSINESS.
3. Complete mock checkout; frontend calls backend mock-complete endpoint.
4. Backend generates signed mock webhook and processes `checkout.session.completed`.
5. Subscription becomes `ACTIVE`.
6. Simulate payment failure: `invoice.payment_failed` makes subscription `PAST_DUE`, sets grace period, creates notification, logs stub email.
7. Enforce grace period now or wait for job: overdue `PAST_DUE` becomes `CANCELED` and downgrades to FREE.
8. Simulate cancellation webhook: `customer.subscription.deleted` also downgrades to FREE.

## PostgreSQL integration tests

Use a dedicated local PostgreSQL database named `invoiceflow_constraint_test`. Set both `TEST_DATABASE_URL` and `DATABASE_URL` to that database, apply migrations with `npx prisma migrate deploy`, then run `npm run test:integration` from `backend/`. The integration tests refuse other database names and non-local hosts. Do not use a development or production database.

## Verification

The workspace/dashboard implementation was validated with:

- Prisma schema validation and client generation.
- Backend and frontend production builds.
- PostgreSQL integration tests against a disposable local `invoiceflow_constraint_test` database.
- Browser checks for first-run onboarding, client/invoice creation, workspace creation and login selection, and phone-width invoice cards without horizontal page overflow.

The PostgreSQL checks do not imply that any development or production database was migrated.
