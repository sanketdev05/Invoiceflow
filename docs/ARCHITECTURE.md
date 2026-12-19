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
  ├─ Stripe billing provider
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
| `backend/src/billing/*` | Stripe provider, checkout/webhook integration, normalized event types |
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
| `frontend/src/pages/*` | Feature pages: auth, dashboard, billing, clients, invoices, analytics |
| `frontend/src/styles/app.css` | Responsive global styling |

## Data model (Prisma)

### Core entities

- **User**: email, name, passwordHash, owns one or more workspaces, has notifications and authentication sessions.
- **AuthSession**: JWT session ID, owning user, expiry, and optional revocation timestamp; logout revokes only the presented session.
- **Workspace**: owned by one user; has billing customer, subscription, clients, and invoices.
- **Plan**: key (`FREE/PRO/BUSINESS`), price, invoiceLimit, feature JSON.
- **BillingCustomer**: maps workspace to Stripe customer ID.
- **Subscription**: workspace plan/status/provider IDs, period/grace/cancel/payment error fields.
- **WebhookEvent**: provider + externalId unique; payload, processedAt, processingError; supports idempotency.
- **Notification**: user-facing in-app notification records.
- **Client**: workspace client records; `(workspaceId, id)` is a composite unique key for workspace-scoped invoice references.
- **Invoice**: workspace/client invoice records; a composite foreign key ensures the client and invoice share a workspace, and invoice numbers are unique per workspace.
- **GmailConnection**: workspace-owned Google Gmail sender credentials, with encrypted access/refresh tokens, connected email, scopes, and status.
- **GmailOAuthState**: short-lived signed OAuth state binding a Gmail authorization to an authenticated user and workspace.
- **InvoiceEmailDeliveryAttempt**: durable send attempts with a workspace-scoped request key, a unique active-attempt lock per invoice, request hash, status, and Gmail message ID. Accepted IDs are persisted before invoice status reconciliation; uncertain requests require reconciliation and are never retried automatically.

### Important enums

- `SubscriptionStatus`: `INCOMPLETE`, `ACTIVE`, `PAST_DUE`, `CANCELED`, `TRIALING`
- `BillingProvider`: `MOCK` (retained for historical rows), `STRIPE` (only runtime provider)
- `NotificationType`: payment/subscription/general events
- `InvoiceStatus`: `DRAFT`, `SENT`, `PAID`, `OVERDUE`, `VOID`

## Key flows

### 1. Authentication

1. User registers via `/api/auth/register` or logs in via `/api/auth/login`.
2. Registration and login are rate-limited per client IP using PostgreSQL-backed fixed-window buckets (5 registrations/hour; 10 login attempts/15 minutes).
3. Backend validates input with Zod, hashes/verifies password with bcryptjs, and maps Zod failures to structured 400 responses.
4. Registration creates the user, first workspace, FREE subscription, and persisted session in one transaction. Workspace creation likewise provisions the workspace and FREE subscription atomically.
5. Login returns a workspace choice when the owner has multiple workspaces; the user must select one before a session is issued.
6. The selected workspace is checked against the signed-in user's owned workspaces before a session-backed JWT is signed and set as an httpOnly cookie. Authenticated requests reject missing, expired, or revoked sessions.
7. Workspace switches and workspace creation issue a new session only after checking ownership; workspace-scoped endpoints use that verified workspace claim.
8. Frontend `AuthContext` loads the active workspace and the owner's workspace list from `/api/auth/me`.

### Dashboard summary

- `GET /api/dashboard` returns operational metrics for every plan, plus the active workspace's five most recent invoices and plan usage.
- Dashboard and gated Analytics financial totals, plus the twelve-month paid-revenue series, use the selected invoice currency; no currency conversion or cross-currency total is performed.
- Monthly collected revenue is grouped by `paidAt`. Full Analytics and CSV export remain plan-gated.

### Paginated lists and analytics

- Client and invoice lists use page-number pagination: `page` defaults to 1 (maximum 10,000) and `pageSize` defaults to 50 (maximum 100). Responses include `pagination` metadata.
- Client listing accepts a bounded `search` query applied to name, email, and company.
- Invoice list responses also include workspace-wide invoice and overdue counts.
- Analytics summaries use database aggregates and grouped status counts; the CSV export streams the full workspace in ordered batches of 500.

### 2. Stripe Checkout

1. Authenticated user selects PRO/BUSINESS in Billing page.
2. Frontend calls `POST /api/billing/checkout`.
3. Backend verifies the configured Stripe Price matches the catalog amount/currency/interval, reuses or creates a workspace Stripe customer, then creates a Stripe-hosted subscription Checkout Session.
4. Backend persists the customer, checkout session ID, and `INCOMPLETE` subscription before returning the Stripe URL. The subscription ID is linked when Stripe reports it in a webhook.
5. Frontend navigates to Stripe Checkout.

### 3. Webhook processing

1. `/api/webhooks/billing` receives the raw body (mounted before `express.json()`).
2. Stripe SDK verifies the timestamped signature and normalizes supported events; stale signatures are rejected.
3. `processNormalizedEvent` validates the Stripe customer, subscription, checkout, workspace, and plan against stored records before recording the event by `(provider, externalId)`.
4. Duplicate processed events return early (idempotent).
5. Event type/status drives subscription updates:
   - checkout completed / active subscription update -> set Stripe status/plan, clear grace/cancel/payment error
   - payment failed -> `PAST_DUE`, set grace period, notify user, send stub email
   - subscription deleted/canceled -> `CANCELED`, downgrade to FREE, notify
6. Event marked processed.

### 4. Grace period enforcement

- `startGracePeriodJob()` runs periodically (default 60s) and calls `enforceGracePeriods()`.
- It finds `PAST_DUE` subscriptions whose `gracePeriodEndsAt <= now`.
- `PAST_DUE` subscriptions receive Free entitlements immediately while retaining their stored paid plan during the grace period.
- It first cancels the subscription through Stripe, then downgrades locally to FREE/`CANCELED` after Stripe confirms.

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
- Logout revokes the current server-side session; other sessions for the same user remain valid.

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
- `POST /api/billing/cancel` (immediate cancellation)
- `POST /api/billing/portal` (payment-method and invoice management)

### Webhooks
- `POST /api/webhooks/billing` (raw body, signature verified, idempotent)

### Clients
- `GET /api/clients?page=1&pageSize=50&search=...` (returns `clients` and pagination metadata)
- `POST /api/clients`
- `PATCH /api/clients/:id` (workspace-scoped name, email, and company update)

### Invoices
- `GET /api/invoices?page=1&pageSize=50` (returns `invoices`, workspace stats, and pagination metadata)
- `POST /api/invoices`
- `PATCH /api/invoices/:id` (update due date for unpaid invoices)
- `POST /api/invoices/:id/send` (Gmail email with generated PDF attachment; requires a UUID `Idempotency-Key` header and the workspace owner's Gmail connection)
- `GET /api/gmail/connection`
- `POST /api/gmail/connect`
- `GET /api/gmail/oauth/callback`
- `DELETE /api/gmail/connection`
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
- `GET /api/ready` (checks database connectivity; returns 503 when unavailable)

On SIGINT/SIGTERM, the process stops the grace-period timer, closes the HTTP server to new requests while active requests drain, then disconnects Prisma.

## Frontend UX structure

- **AuthPage**: login/register.
- **DashboardPage**: greeting and actions, first-run steps, business metrics, currency-scoped revenue chart, recent invoices, and compact plan usage.
- **BillingPage**: plans, Stripe Checkout, payment-method management, immediate cancellation, notifications.
- **ClientsPage**: create/search/edit clients and navigate server-paginated results.
- **InvoicesPage**: create invoices with due dates, navigate paginated results, search the client selector, edit due dates on unpaid invoices, download PDFs, and send confirmed Gmail emails with PDF attachments.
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
- Production/staging require PostgreSQL `sslmode=require` or `sslmode=verify-full`; proxy trust is limited to exact IPs in `TRUSTED_PROXIES`.
- State-changing API routes require a signed double-submit CSRF token, plus matching Origin validation.
- API responses include security headers; PDF and CSV downloads use `Cache-Control: no-store`.
- Request logs are structured JSON and include a request ID response/header.
- Login and registration have PostgreSQL-backed IP rate limits. Invoice email sends are limited to 20 new idempotency keys per workspace per rolling 24 hours; same-key retries do not count again.
- Stripe webhook signature verification with timestamp freshness, normalized payload validation, and stored provider/customer/subscription/workspace identity checks are required before processing.
- Webhook idempotency uses unique `(provider, externalId)`.
- Server-side entitlement checks gate sensitive/paid features.
- Error handler avoids leaking internal 5xx details.
- Password changes revoke other sessions; email changes require the current password; password-reset tokens are single-use and account-email-bound.
- Gmail sends require confirmed provider acceptance; uncertain outcomes are never retried automatically and require reconciliation.
- Stripe is the only runtime billing provider. Production and staging require configured Stripe credentials and Prices; production requires a live secret key. The `MOCK` enum remains for historical data only. CSRF protection beyond same-site cookie defaults and other production hardening remain incomplete.
