# InvoiceFlow (MVP)

InvoiceFlow is a SaaS billing-lifecycle MVP for freelancers/small businesses. This delivery focuses on the core subscription lifecycle with a Stripe-like mock provider that can be swapped for real Stripe later.

## What’s included

- **Auth**: Email/password, JWT stored in httpOnly cookie, single user per workspace.
- **Plans**: FREE ($0, 5 invoices/month), PRO ($15/mo), BUSINESS ($49/mo) seeded in Postgres.
- **Mock billing (Stripe-like)**: Checkout session creation, signed webhook events, idempotent webhook processing.
- **Subscription lifecycle**: `checkout.session.completed` / `customer.subscription.updated` -> active, `invoice.payment_failed` -> `past_due` + grace period + notification, grace expiry or cancellation webhook -> `canceled` + downgrade to FREE.
- **Feature gating**: Plan/status-based entitlements for analytics, branding, team/advanced features, and invoice limits.
- **Invoices**: Client-scoped invoice creation with due dates, editable due dates on unpaid invoices, generated PDF downloads, and confirmed Resend email delivery with PDF attachments.
- **Notifications**: In-app notifications; subscription payment-failure email remains a stub.

## Stack

- Backend: Node.js, Express, TypeScript, Prisma, PostgreSQL
- Frontend: Vite, React, TypeScript
- Billing: Mock provider with Stripe-like events/signatures (`BILLING_PROVIDER=mock`), Stripe adapter skeleton (`BILLING_PROVIDER=stripe`)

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

- Node.js 18+ (Node 20+ recommended)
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

Update `backend/.env` values as needed, especially `DATABASE_URL` and `JWT_SECRET`.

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

## Mock subscription lifecycle test flow

1. Register/login.
2. Go to **Billing** and choose PRO or BUSINESS.
3. Mock checkout page opens; click **Complete payment & send webhook**.
4. Backend receives signed Stripe-like `checkout.session.completed` webhook and marks subscription `ACTIVE`.
5. Use **Simulate payment failure** to emit `invoice.payment_failed`; subscription becomes `PAST_DUE`, grace period is set, in-app notification is created, stub email is logged.
6. Use **Enforce grace period now** (or wait for background checker) to cancel past-due subscriptions after grace period.
7. Use **Simulate cancellation webhook** to emit `customer.subscription.deleted`.

## Stripe swap notes

The billing layer is behind `backend/src/billing/BillingProvider.ts`.

- `MockBillingProvider` implements Stripe-like event generation/signature verification.
- `StripeBillingProvider` is a skeleton adapter. To go live:
  1. Install/configure Stripe SDK.
  2. Implement `createCheckoutSession`, `cancelSubscription`, and `verifyAndParseWebhook` with real Stripe calls.
  3. Normalize Stripe events into the same `NormalizedBillingEvent` shape.
  4. Set `BILLING_PROVIDER=stripe` and Stripe env vars.
  5. Keep webhook processing/service logic unchanged where possible.

## Email provider notes

Invoice email delivery uses Resend. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and a verified `EMAIL_FROM` in `backend/.env`; see [backend/.env.example](backend/.env.example). Sending requires an explicit confirmation in the UI and attaches the generated invoice PDF. Each send requires a UUID `Idempotency-Key`; attempts and Resend message IDs are persisted. Uncertain attempts reuse the same key and are blocked after Resend's safe retry window. Subscription payment-failure emails remain stubbed.

## Important MVP limitations

- Subscription email notifications and advanced reporting remain stubbed/minimal.
- Invoice limit enforcement is a simple MVP rule (total invoice count check) and should be replaced with billing-period-aware metering.
- No real payment capture; mock provider simulates lifecycle.
- No git commit/push was performed.
