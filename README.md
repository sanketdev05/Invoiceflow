# InvoiceFlow

InvoiceFlow is a full-stack SaaS invoicing webapplication for freelancers and small businesses. It includes workspace-scoped authentication, Stripe subscriptions, plan entitlements, clients, invoices, analytics, PDF export, Gmail delivery, and account recovery.

## Technology

- Backend: Node.js, Express 5, TypeScript, Prisma 7, PostgreSQL
- Frontend: React 19, React Router, Vite 8, custom responsive CSS
- Billing: Stripe Checkout, webhooks, customer portal, and server-side entitlements
- Invoice delivery: PDFKit and Gmail OAuth

## Features

- Registration, login, logout, email verification, password reset, and per-session revocation
- Multiple owner workspaces with workspace selection
- Free, Pro, and Business plans with server-side feature and invoice-limit enforcement
- Stripe Checkout, signed webhook reconciliation, paid-plan switches, grace periods, and period-end cancellation
- Client search and editing
- Paginated clients and invoices, due dates, manual paid status, PDF downloads, and confirmed Gmail delivery
- Currency-scoped dashboard and Business analytics, plus streamed CSV export
- Health/readiness endpoints, structured logs, CSRF and Origin validation, and PostgreSQL-backed rate limits

## Prerequisites

- Node.js 20.19+, 22.12+, or 24+
- npm
- PostgreSQL
- Stripe credentials for billing flows
- Google OAuth and Gmail credentials only for invoice email delivery

## Quick start

Run these commands from the repository root.

### 1. Create PostgreSQL database

```sql
CREATE DATABASE invoiceflow;
```

### 2. Configure the backend

```powershell
cd backend
Copy-Item .env.example .env
npm install
```

Update `backend/.env`, especially `DATABASE_URL`, `JWT_SECRET`, and Stripe settings. Copy `.env.example` for the complete variable list.

### 3. Initialize the database

```powershell
npm run db:setup
```

This generates Prisma Client, applies migrations, and seeds the plan catalog.

### 4. Start the backend

```powershell
npm run dev
```

### 5. Start the frontend

In another terminal, from the repository root:

```powershell
cd frontend
npm install
npm run dev
```

- Application: http://localhost:5173
- Health: http://localhost:4000/api/health
- Readiness: http://localhost:4000/api/ready

## Stripe test setup

1. Create a Stripe test account.
2. Create recurring monthly USD prices for Pro at $15 and Business at $49.
3. Set `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PRO_ID`, and `STRIPE_PRICE_BUSINESS_ID` in `backend/.env`.
4. Set `STRIPE_WEBHOOK_SECRET` to the signing secret from Stripe CLI or the Stripe Dashboard.
5. Forward webhooks:

```powershell
stripe listen --forward-to localhost:4000/api/webhooks/billing
```

The webhook handler accepts `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, and `invoice.payment_failed`.

Paid-plan switches use Stripe Checkout and do not require cancellation. Cancellation is scheduled for the end of the billing period. The Stripe Billing Portal can be enabled for payment-method and invoice management only; it must not allow cancellation or plan changes.

## Gmail delivery setup

Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and a base64-encoded 32-byte `GMAIL_TOKEN_ENCRYPTION_KEY`. Connect Gmail from **Settings**. Invoice sends require confirmation and an `Idempotency-Key`; uncertain provider outcomes require reconciliation and are never retried automatically.

SMTP variables support password reset and account verification email. If SMTP is not configured, development delivery uses a redacted console stub.

## Validation

```powershell
cd backend
npm run build
npx prisma validate
npm run test:security
npm run test:operations
npm run test:invoice
```

```powershell
cd frontend
npm run build
```

PostgreSQL integration tests require only the dedicated local `invoiceflow_constraint_test` database. Never point them at a development or production database. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and [docs/OPERATIONS.md](docs/OPERATIONS.md) for database safety.

## Current limitations

- Subscription-event email and delivery/bounce webhooks remain limited.
- Free-plan limits use calendar-month counting; paid-plan limits use Stripe billing periods.
- Billing-period metering does not have a separate usage ledger.
- Workspace collaboration and team membership are not implemented.
- Live provider transactions and browser/E2E flows require separate external verification.

## Documentation

- [Architecture](docs/ARCHITECTURE.md): system structure, data model, API flows, and security behavior
- [Operations](docs/OPERATIONS.md): billing incidents, migrations, database recovery, email reconciliation, and secret rotation
- [Contributing](CONTRIBUTING.md): setup, validation, and change requirements
- [Security](SECURITY.md): vulnerability reporting and repository security rules
- [Changelog](CHANGELOG.md): notable changes
