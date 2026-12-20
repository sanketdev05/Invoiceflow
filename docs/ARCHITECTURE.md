# Architecture

## System

```text
Browser -> React/Vite -> Express API -> services -> Prisma -> PostgreSQL
                         |
                         +-> Stripe Checkout/webhooks
                         +-> Gmail OAuth/Gmail API
```

The frontend sends cookie-authenticated requests to the backend. Stripe webhook requests use the raw JSON body for signature verification.

## Backend

| Path | Responsibility |
|---|---|
| `backend/src/app.ts` | Express setup, middleware, route mounting |
| `backend/src/routes/*` | HTTP validation and orchestration |
| `backend/src/services/*` | Billing, entitlements, notifications, and email logic |
| `backend/src/billing/*` | Stripe provider and normalized webhook events |
| `backend/src/middleware/*` | Authentication, CSRF, security headers, and errors |
| `backend/src/jobs/gracePeriodJob.ts` | Past-due subscription enforcement |
| `backend/prisma/schema.prisma` | Data model |
| `backend/prisma.config.ts` | Prisma 7 migration and seed configuration |

## Frontend

| Path | Responsibility |
|---|---|
| `frontend/src/App.tsx` | Route map and protected routes |
| `frontend/src/context/AuthContext.tsx` | Login state and active workspace |
| `frontend/src/api/client.ts` | Credentials-based JSON API wrapper |
| `frontend/src/components/Layout.tsx` | Application shell and navigation |
| `frontend/src/pages/*` | Auth, dashboard, billing, clients, invoices, analytics, settings |
| `frontend/src/styles/app.css` | Shared responsive styling |

## Core data

- `User` owns workspaces and persists authentication sessions.
- `Workspace` owns billing, clients, invoices, notifications, and Gmail connection state.
- `Plan` defines price, invoice limit, and feature entitlements.
- `Subscription` stores provider status, plan, billing periods, grace period, and cancellation state.
- `Invoice` belongs to a client and workspace; a composite foreign key prevents workspace mismatches.
- `WebhookEvent` is unique by provider and external event ID for idempotency.
- `InvoiceEmailDeliveryAttempt` stores delivery status, request key, and Gmail message ID.

## Authentication

Registration and workspace creation provision the initial Free subscription in the same database transaction. Passwords are hashed; JWT cookies reference persisted, unexpired, unrevoked `AuthSession` records. Logout revokes only the current session.

State-changing routes use CSRF protection and Origin validation. Login and registration use PostgreSQL-backed IP rate limits.

## Billing lifecycle

1. The user selects Pro or Business in the Billing page.
2. The backend validates the selected price against the seeded catalog and creates Stripe Checkout.
3. Stripe signed webhooks reconcile the customer, subscription, workspace, plan, and event ID.
4. Duplicate events are ignored by the provider/external-event idempotency key.
5. Paid-plan switches use Checkout without requiring cancellation.
6. Payment failure sets `PAST_DUE` and starts the grace period.
7. Grace-period expiry cancels through Stripe before the local plan downgrades to Free.
8. Customer cancellation is scheduled for period end and becomes a Free downgrade after Stripe confirms deletion.

## Entitlements and lists

Entitlements are resolved server-side for every protected feature. Paid features must never rely only on frontend gating. Invoice creation checks the configured plan limit.

Client and invoice lists use page-number pagination. Client search is server-side. Analytics financial totals are scoped to one currency. CSV exports stream the workspace in bounded batches.

## Invoices and email

PDFKit generates invoice PDFs. Gmail delivery uses the workspace owner's OAuth credentials and persists request/attempt state. A send requires explicit confirmation and a UUID idempotency key. Accepted sends reconcile only after provider acceptance; uncertain outcomes require manual reconciliation.

## Operations

- `/api/health` reports liveness.
- `/api/ready` verifies database connectivity.
- SIGINT/SIGTERM stop scheduled work, drain HTTP requests, and disconnect Prisma.
- Stripe and Gmail credentials must be configured outside source control.
- Destructive migration and database recovery procedures require approval and a verified backup.
