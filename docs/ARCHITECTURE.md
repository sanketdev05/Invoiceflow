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
  ├─ routes (auth, billing, webhooks, clients, invoices, analytics, notifications)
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

- **User**: email, name, passwordHash, owns one workspace, has notifications.
- **Workspace**: owned by user; has billing customer, subscription, clients, invoices.
- **Plan**: key (`FREE/PRO/BUSINESS`), price, invoiceLimit, feature JSON.
- **BillingCustomer**: maps workspace to provider customer ID.
- **Subscription**: workspace plan/status/provider IDs, period/grace/cancel/payment error fields.
- **WebhookEvent**: provider + externalId unique; payload, processedAt, processingError; supports idempotency.
- **Notification**: user-facing in-app notification records.
- **Client**: workspace client records; `(workspaceId, id)` is a composite unique key for workspace-scoped invoice references.
- **Invoice**: workspace/client invoice records; a composite foreign key ensures the client and invoice share a workspace, and invoice numbers are unique per workspace.

### Important enums

- `SubscriptionStatus`: `INCOMPLETE`, `ACTIVE`, `PAST_DUE`, `CANCELED`, `TRIALING`
- `BillingProvider`: `MOCK`, `STRIPE`
- `NotificationType`: payment/subscription/general events
- `InvoiceStatus`: `DRAFT`, `SENT`, `PAID`, `OVERDUE`, `VOID`

## Key flows

### 1. Authentication

1. User registers or logs in via `/api/auth/register` or `/api/auth/login`.
2. Backend validates input, hashes/verifies password with bcryptjs.
3. Backend creates/finds workspace and ensures FREE subscription exists.
4. JWT is signed and set as httpOnly cookie.
5. Frontend `AuthContext` loads `/api/auth/me` on startup.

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
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`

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
- `POST /api/invoices/:id/send` (stub)
- `POST /api/invoices/:id/pdf` (stub)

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
- **DashboardPage**: plan/status/entitlements summary, recent notifications.
- **BillingPage**: plans, checkout, mock lifecycle actions, notifications.
- **MockCheckoutPage**: simulates hosted checkout completion/cancel.
- **ClientsPage**: basic client create/list.
- **InvoicesPage**: basic invoice create/list, stub send/PDF actions.
- **AnalyticsPage**: gated summary and export.

## Responsiveness

The UI is responsive from mobile to large monitors via [frontend/src/styles/app.css](../frontend/src/styles/app.css):
- sidebar collapses to top navigation on smaller screens
- grids collapse 3→2→1 / 2→1
- tables use `.table-wrap` for horizontal scroll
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
