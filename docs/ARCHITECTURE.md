# Architecture

## High-level architecture

```text
Browser (React/Vite)
  ├─ AuthContext + pages
  ├─ /api/* fetch calls (cookie auth)
  │
  ▼
Vite dev server (5173) proxy /api -> backend (4000)
  │
  ▼
Express app
  ├─ routes (auth, workspaces, dashboard, billing, webhooks, clients, invoices, analytics, notifications)
  ├─ middleware (auth, error, feature gating)
  ├─ services (subscription lifecycle, entitlements, notifications, email)
  ├─ billing providers (mock, stripe skeleton)
  ├─ jobs (grace period enforcement)
  │
  ▼
Prisma Client (+ PG adapter)
  │
  ▼
PostgreSQL
```

## Backend structure

| Path | Responsibility |
|---|---|
| `backend/src/index.ts` | Process entry; connects Prisma, starts HTTP server, starts grace-period job |
| `backend/src/app.ts` | Express app wiring, CORS/cookies/json, route mounting, error handler |
| `backend/src/config/env.ts` | Environment loading/validation/defaults |
| `backend/src/lib/prisma.ts` | Prisma client singleton using Prisma 7 PG adapter |
| `backend/src/middleware/*` | Auth cookie verification, error handling, feature gating |
| `backend/src/routes/*` | HTTP endpoints; request validation; orchestration |
| `backend/src/services/*` | Business logic: subscriptions, entitlements, notifications, email |
| `backend/src/billing/*` | Provider abstraction, mock provider, Stripe skeleton, normalized event types |
| `backend/src/jobs/gracePeriodJob.ts` | Periodic grace-period enforcement |
| `backend/src/utils/*` | async handler, password/JWT/cookie helpers |
| `backend/prisma/schema.prisma` | Data model |
| `backend/prisma.config.ts` | Prisma 7 datasource/migration/seed config |
| `backend/prisma/seed.ts` | Seeds FREE/PRO/BUSINESS plans |

## Frontend structure

| Path | Responsibility |
|---|---|
| `frontend/src/main.tsx` | React bootstrap, router, auth provider |
| `frontend/src/App.tsx` | Route map and protected route wrapper |
| `frontend/src/api/client.ts` | Small fetch wrapper with credentials and JSON parsing |
| `frontend/src/context/AuthContext.tsx` | Session state (`/api/auth/me`, login/register/logout) |
| `frontend/src/components/Layout.tsx` | App shell/sidebar/topbar |
| `frontend/src/pages/*` | Feature pages: auth, dashboard, billing, mock checkout, clients, invoices, analytics |
| `frontend/src/styles/app.css` | Responsive global styling |

## Data model (Prisma)

### Core entities

- **User**: email, name, passwordHash, owns one or more workspaces, has notifications.
- **Workspace**: owned by one user; has billing customer, subscription, clients, and invoices.
- **Plan**: key (`FREE/PRO/BUSINESS`), price, invoiceLimit, feature JSON.
- **BillingCustomer**: maps workspace to provider customer ID.
- **Subscription**: workspace plan/status/provider IDs, period/grace/cancel/payment error fields.
- **WebhookEvent**: provider + externalId unique; payload, processedAt, processingError; supports idempotency.
- **Notification**: user-facing in-app notification records.
- **Client**: workspace client records; `(workspaceId, id)` is a composite unique key for workspace-scoped invoice references.
- **Invoice**: workspace/client invoice records; a composite foreign key ensures the client and invoice share a workspace, and invoice numbers are unique per workspace.
- **InvoiceEmailDeliveryAttempt**: durable send attempts with a workspace-scoped request key, a unique active-attempt lock per invoice, request hash, status, and Resend message ID. Accepted IDs are persisted before invoice status reconciliation; ambiguous requests reuse the provider key and are blocked after its safe retry window.

### Important enums

- `SubscriptionStatus`: `INCOMPLETE`, `ACTIVE`, `PAST_DUE`, `CANCELED`, `TRIALING`
- `BillingProvider`: `MOCK`, `STRIPE`
- `NotificationType`: payment/subscription/general events
- `InvoiceStatus`: `DRAFT`, `SENT`, `PAID`, `OVERDUE`, `VOID`

## Key flows

### 1. Authentication

1. User registers via `/api/auth/register` or logs in via `/api/auth/login`.
2. Backend validates input, hashes/verifies password with bcryptjs.
3. Registration creates the user's first workspace and its FREE subscription. Login returns a workspace choice when the owner has multiple workspaces; the user must select one before a session is issued.
4. The selected workspace is checked against the signed-in user's owned workspaces before a JWT is signed and set as an httpOnly cookie.
5. Workspace switches and workspace creation issue a new session only after checking ownership; workspace-scoped endpoints use that verified workspace claim.
6. Frontend `AuthContext` loads the active workspace and the owner's workspace list from `/api/auth/me`.

### Dashboard summary

- `GET /api/dashboard` returns operational metrics for every plan, plus the active workspace's five most recent invoices and plan usage.
- Dashboard and gated Analytics financial totals, plus the twelve-month paid-revenue series, use the selected invoice currency; no currency conversion or cross-currency total is performed.
- Monthly collected revenue is grouped by `paidAt`. Full Analytics and CSV export remain plan-gated.

### 2. Checkout (mock)

1. Authenticated user selects PRO/BUSINESS in Billing page.
2. Frontend calls `POST /api/billing/checkout`.
3. Backend creates provider checkout session via `BillingProvider`.
4. Backend upserts `BillingCustomer`, ensures subscription, sets subscription to `INCOMPLETE` with provider IDs.
5. Frontend navigates to mock checkout page URL.
6. Mock checkout completion calls `POST /api/billing/mock/complete-checkout`.
7. Backend builds signed mock event and posts it to `/api/webhooks/billing`.

### 3. Webhook processing

1. `/api/webhooks/billing` receives raw body (mounted before `express.json()`).
2. Provider verifies signature and normalizes event(s).
3. `processNormalizedEvent` records event in `WebhookEvent` by `(provider, externalId)`.
4. Duplicate processed events return early (idempotent).
5. Event type/status drives subscription updates:
   - checkout completed / active subscription update -> `ACTIVE`, set plan, clear grace/cancel/payment error
   - payment failed -> `PAST_DUE`, set grace period, notify user, send stub email
   - subscription deleted/canceled -> `CANCELED`, downgrade to FREE, notify
6. Event marked processed.

### 4. Grace period enforcement

- `startGracePeriodJob()` runs periodically (default 60s) and calls `enforceGracePeriods()`.
- It finds `PAST_DUE` subscriptions whose `gracePeriodEndsAt <= now`.
- It downgrades them to FREE, sets `CANCELED`, clears grace period, and creates in-app notification.
- Billing page also has a manual "Enforce grace period now" mock action.

### 5. Entitlements / feature gating

- `getWorkspaceEntitlements()` resolves plan features from subscription.
- Non-active/non-trialing subscriptions fall back to FREE entitlements (while preserving status).
- Server-side enforcement:
  - Analytics endpoints require analytics entitlement.
  - Invoice creation checks invoice limit.
- Frontend also displays locked/available features for UX.

## API overview

### Auth
- `POST /api/auth/register`
- `POST /api/auth/login` (returns a workspace choice if the owner has multiple)
- `POST /api/auth/logout`
- `GET /api/auth/me`

### Workspaces
- `GET /api/workspaces` (owned workspaces)
- `POST /api/workspaces` (create and activate a workspace)
- `POST /api/workspaces/:id/select` (verify ownership and activate)

### Dashboard
- `GET /api/dashboard` (all-plan operational metrics; optional `currency` query parameter)

### Billing
- `GET /api/billing/plans`
- `GET /api/billing/subscription`
- `POST /api/billing/checkout`
- `POST /api/billing/mock/complete-checkout`
- `POST /api/billing/mock/fail-payment`
- `POST /api/billing/mock/cancel-subscription`
- `POST /api/billing/mock/enforce-grace-period`

### Webhooks
- `POST /api/webhooks/billing` (raw body, signature verified, idempotent)

### Clients
- `GET /api/clients`
- `POST /api/clients`

### Invoices
- `GET /api/invoices`
- `POST /api/invoices`
- `PATCH /api/invoices/:id` (update due date for unpaid invoices)
- `POST /api/invoices/:id/send` (Resend email with generated PDF attachment; requires a UUID `Idempotency-Key` header and configured sender/API key)
- `POST /api/invoices/:id/mark-paid` (records a manual payment status/date; does not collect money)
- `POST /api/invoices/:id/pdf` (generates and downloads a PDF)

### Analytics
- `GET /api/analytics/summary` (plan-gated)
- `GET /api/analytics/export` (plan-gated CSV)

### Notifications
- `GET /api/notifications`
- `POST /api/notifications/:id/read`

### Health
- `GET /api/health`

## Frontend UX structure

- **AuthPage**: login/register.
- **DashboardPage**: greeting and actions, first-run steps, business metrics, currency-scoped revenue chart, recent invoices, and compact plan usage.
- **BillingPage**: plans, checkout, mock lifecycle actions, notifications.
- **MockCheckoutPage**: simulates hosted checkout completion/cancel.
- **ClientsPage**: basic client create/list.
- **InvoicesPage**: create invoices with due dates, edit due dates on unpaid invoices, download PDFs, and send confirmed Resend emails with PDF attachments.
- **AnalyticsPage**: gated summary/export; Business-plan status counts are presented as a chart and table, not raw JSON.

## Responsiveness

The UI is responsive from mobile to large monitors via [frontend/src/styles/app.css](../frontend/src/styles/app.css):
- desktop sidebar includes an owner-only workspace switcher and collapsible mobile navigation
- grids collapse 3→2→1 / 2→1
- invoice tables become compact invoice cards on phones; other tables use `.table-wrap` for horizontal scroll
- topbar/actions/forms stack on small screens
- large-screen max width/padding for readability
- focus outlines and reduced-motion support

## Security and reliability notes

- Auth uses httpOnly cookies; CORS configured with credentials.
- Webhook signature verification is required before processing.
- Webhook idempotency uses unique `(provider, externalId)`.
- Server-side entitlement checks gate sensitive/paid features.
- Error handler avoids leaking internal 5xx details.
- No rate limiting, CSRF strategy beyond same-site cookie defaults, or production hardening is fully implemented (MVP).
