# InvoiceFlow

InvoiceFlow is a SaaS billing and invoicing platform for freelancers and small businesses. Billing uses Stripe-hosted subscription checkout, signed webhooks, billing-portal payment-method management, and server-side subscription entitlements.

## What’s included

- **Auth**: Email/password, JWT stored in httpOnly cookie, single user per workspace.
- **Plans**: FREE ($0, 5 invoices/month), PRO ($15/mo), BUSINESS ($49/mo) seeded in Postgres.
- **Stripe billing**: Hosted subscription checkout, Stripe-signed webhook verification, idempotent webhook processing, and Stripe billing portal for payment-method management.
- **Subscription lifecycle**: Checkout/subscription events update paid entitlements; `invoice.payment_failed` immediately removes paid entitlements and starts a grace period; grace expiry cancels through Stripe; customer cancellation is immediate and downgrades to FREE after Stripe confirms.
- **Feature gating**: Plan/status-based entitlements for analytics, branding, team/advanced features, and invoice limits.
- **Clients and invoices**: Page-number list pagination (50 items by default, 100 maximum); client search is applied server-side.
- **Analytics**: Database aggregates for summaries and full-workspace CSV exports streamed in bounded batches.
- **Invoices**: Client-scoped invoice creation with due dates, editable due dates on unpaid invoices, generated PDF downloads, and confirmed Gmail email delivery with PDF attachments.
- **Notifications**: In-app notifications; subscription payment-failure email remains a stub.
- **Operations**: Liveness and database-backed readiness endpoints; graceful shutdown stops the grace-period timer, drains HTTP requests, and disconnects Prisma.

## Stack

- Backend: Node.js, Express, TypeScript, Prisma, PostgreSQL
- Frontend: Vite, React, TypeScript
- Billing: Stripe subscriptions (`BILLING_PROVIDER=stripe`, the only supported provider)

## Project structure

```text
InvoiceFlow/
  backend/    # Express + Prisma API
  frontend/   # Vite React app
  .gitignore
  .copilotignore
  README.md
```

## Prerequisites

- Node.js 20.19+/22.12+/24+ (as required by Prisma 7)
- npm
- Local PostgreSQL installed and running

## Setup

### 1. Create database

Create a Postgres database named `invoiceflow` (or update `DATABASE_URL`).

```sql
CREATE DATABASE invoiceflow;
```

### 2. Configure backend env

```powershell
cd C:\Users\sanke\WebDevelopmentProjects\InvoiceFlow\backend
Copy-Item .env.example .env
```

Update `backend/.env` values as needed, especially `DATABASE_URL`, `JWT_SECRET`, and the Stripe test credentials/Price IDs described below. Replace any legacy `BILLING_PROVIDER=mock` setting with `stripe`.

### 3. Install dependencies

```powershell
cd C:\Users\sanke\WebDevelopmentProjects\InvoiceFlow\backend
npm install

cd ..\frontend
npm install
```

### 4. Setup Prisma / DB

```powershell
cd C:\Users\sanke\WebDevelopmentProjects\InvoiceFlow\backend
npm run db:setup
```

This runs Prisma generate, migrations, and seeds plans.

## Run locally

Start backend:

```powershell
cd C:\Users\sanke\WebDevelopmentProjects\InvoiceFlow\backend
npm run dev
```

Start frontend in another terminal:

```powershell
cd C:\Users\sanke\WebDevelopmentProjects\InvoiceFlow\frontend
npm run dev
```

- Frontend: http://localhost:5173
- Backend: http://localhost:4000/api/health
- Readiness: http://localhost:4000/api/ready

The clients and invoices APIs accept `page` (starting at 1) and `pageSize` (default 50, maximum 100). Client listing also accepts a `search` query. Analytics CSV export includes the full workspace and fetches rows in batches of 500.

## Stripe test-mode setup

1. Create a Stripe account and use its test mode.
2. Create monthly recurring USD Prices for PRO ($15) and BUSINESS ($49); set their IDs as `STRIPE_PRICE_PRO_ID` and `STRIPE_PRICE_BUSINESS_ID`.
3. Set `STRIPE_SECRET_KEY` to a test secret key in `backend/.env`.
4. Forward Stripe test webhooks to the local backend and copy the emitted signing secret into `STRIPE_WEBHOOK_SECRET`:

   ```powershell
   stripe listen --forward-to localhost:4000/api/webhooks/billing
   ```

5. In the Stripe Dashboard or CLI, enable delivery of `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, and `invoice.payment_failed`.
6. Register/login, open **Billing**, and choose PRO or BUSINESS. Stripe Checkout handles payment and returns to Billing; subscription state is reconciled from signed webhooks.

The configured Stripe Prices must be active monthly USD prices matching the seeded plan amounts. To enable the optional Stripe Billing Portal, configure it to allow payment-method updates and invoice history only, disable cancellation and plan changes, and set its ID as `STRIPE_BILLING_PORTAL_CONFIGURATION_ID`. The backend verifies those portal features before issuing a session.

Production startup requires all four Stripe settings and a live `sk_live_` key. Never put real Stripe credentials in source control. The `MOCK` enum value remains only to preserve historical billing records; mock checkout, webhook, and UI controls have been removed. The Stripe migration downgrades legacy mock-paid subscriptions to Free/canceled without deleting webhook audit events.

## Email provider notes

Invoice email delivery uses each workspace owner's connected Gmail account. Configure Google OAuth credentials and `GMAIL_TOKEN_ENCRYPTION_KEY` in `backend/.env`; see [backend/.env.example](backend/.env.example). Open **Settings** and choose **Connect Gmail** to request Gmail send plus Google identity scopes. Sending requires explicit confirmation and attaches the generated invoice PDF. Each send requires a UUID `Idempotency-Key`; attempts and Gmail message IDs are persisted. Uncertain attempts require reconciliation and are never retried automatically. Subscription payment-failure emails remain stubbed unless a transactional email provider is configured.

Password-reset and account-verification emails use SMTP when `SMTP_HOST` is configured. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` in `backend/.env`. If SMTP is not configured, development/test email delivery remains a redacted console stub.

## Current product limitations

- Subscription email notifications and advanced reporting remain stubbed/minimal.
- Invoice limit enforcement uses Free-plan calendar-month counting and Stripe subscription periods for paid plans.
- Stripe test-mode setup and webhook delivery are external prerequisites; no live Stripe transaction was performed by automated tests.
- Production and staging startup require the Stripe secret, webhook signing secret, and both configured recurring Price IDs.
- Login and registration use PostgreSQL-backed IP rate limits. Invoice email sending is limited to 20 new idempotency keys per workspace per rolling 24 hours; retries with the same key do not use another slot.
- Run backend unit tests with `npm run test:security`, `npm run test:operations`, and `npm run test:invoice`. PostgreSQL integration tests (including auth throttling, webhook/grace-period races, and invoice-limit concurrency) must use only the dedicated local `invoiceflow_constraint_test` database; see [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md).
- No git commit/push was performed.
