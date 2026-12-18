# Future Work, Restrictions, and Instructions

This document captures known gaps, constraints, and recommended next steps for InvoiceFlow. It is written for both humans and AI agents.

## Current status

### What is production-ready today

- Auth flow with httpOnly cookie JWT and per-session server-side revocation
- Workspace-scoped basic data model
- Prisma schema and seeded plans
- Stripe-hosted subscription checkout and signed webhook lifecycle
- Idempotent webhook event recording
- PostgreSQL-backed IP rate limits for login/registration and workspace invoice-email volume limits
- Webhook timestamp freshness, normalized-payload, and stored billing-identity validation
- Grace-period enforcement path
- Plan-based entitlement checks on server
- Responsive frontend layout for mobile through large screens
- Invoice PDF generation and Gmail OAuth email delivery with a PDF attachment
- Due dates on creation and editing for unpaid invoices
- Backend/frontend build and typecheck pass on upgraded dependencies

### What is intentionally incomplete

- Subscription-event email delivery (stub)
- Invoice delivery logs, bounce handling, and automated retry workflow
- Billing-period-aware invoice metering
- Production security hardening and observability
- Broad browser/E2E coverage; focused unit and PostgreSQL integration tests cover readiness/shutdown, auth throttling, webhook retry/concurrency, grace-period recovery ordering, invoice-limit concurrency, and invoice email retry caps

## Restrictions and guardrails

### Do not do without explicit approval

- **Do not commit secrets** or real credentials into `.env`, source, docs, or tests.
- **Do not enable live Stripe billing** without verifying the Stripe account configuration, webhook delivery, secrets management, and migration plan in the target environment.
- **Do not remove webhook idempotency**. `WebhookEvent.provider_externalId` uniqueness and processed checks are critical.
- **Do not rely on frontend-only gating** for paid features. Server-side checks must remain authoritative.
- **Do not downgrade dependencies** just to silence audit warnings unless the tradeoff is reviewed.
- **Do not claim E2E verification** if live DB/Stripe/email integrations were not actually run.

### Dependency/tooling constraints

- **Prisma 7**: keep `backend/prisma.config.ts`; datasource URL is not in `schema.prisma`. Runtime PrismaClient uses PG adapter.
- **Node version**: Prisma 7 requires Node 20.19+/22.12+/24+. Use a compatible Node in CI/dev.
- **TypeScript 7 backend**: `NodeNext` requires `.js` extensions in relative imports from `.ts` source.
- **Vite 8/React 19**: verify plugin compatibility when upgrading; keep `frontend/src/vite-env.d.ts`.
- **Express 5**: `req.params` values may be typed as `string | string[]`; normalize where needed.
- **Dependency advisories**: the Prisma CLI/effect advisory is development-tooling reachability; keep it separate from runtime `@prisma/client`/PG/Stripe production dependencies. Do not downgrade Prisma solely to silence the advisory; reassess after an updated secure Prisma release is compatible.

## Historical billing status

The Prisma `BillingProvider` enum retains `MOCK` so existing historical billing rows and audit records remain valid. It is not a runtime provider: configuration rejects mock billing, mock checkout and webhook controls do not exist, and Stripe is the only supported runtime provider. Legacy mock-paid subscriptions are converted by the Stripe migration; that migration does not remove retained `WebhookEvent` history or the enum value.

## Operational runbooks

- [Migration and rollback](runbooks/migration-rollback.md)
- [Billing incident handling](runbooks/billing-incidents.md)
- [Database recovery](runbooks/database-recovery.md)
- [Email reconciliation](runbooks/email-reconciliation.md)
- [Secret rotation](runbooks/secret-rotation.md)

## Known issues / technical debt

| Area | Issue | Risk | Suggested direction |
|---|---|---|---|
| Invoice limit | Free plans use calendar-month counting; paid plans use the stored Stripe period when available | Billing-period accuracy depends on Stripe period fields staying synchronized | Add a dedicated usage ledger if usage must be retained independently of subscription period changes |
| Invoice delivery | Attempts and Gmail message IDs are persisted; uncertain outcomes require manual reconciliation, and delivery/bounce events are not tracked | Uncertain sends require operator follow-up; bounces may go unnoticed | Add Gmail/delivery webhooks and a supported reconciliation workflow |
| Invoice template | Uses current workspace/client/invoice fields only | Cannot show issuer address, logo, tax, or payment instructions | Add invoice/business profile fields before expanding the PDF template |
| Auth/security | No account lockout, MFA, password reset, or session-management UI; auth rate limits remain IP-based and fixed-window | Abuse/security gaps, including distributed attacks and shared-NAT effects | Add account recovery, MFA/session controls, and deployment-specific trusted-proxy monitoring |
| Observability | Structured request logs and request IDs exist; external dashboards, alerting, and tracing are not configured | Harder to detect incidents and investigate trends in production | Add centralized log ingestion, metrics, alerting, and error tracking |
| Tests | Focused PostgreSQL integration coverage includes workspace/dashboard isolation, auth and email limits, webhook retries/concurrency, grace-period recovery, and invoice-limit concurrency | Most browser/UI flows and provider integrations remain untested | Add focused integration/E2E tests for remaining billing lifecycle and entitlements flows |
| Webhook processing | Minimal processing error handling | Failed events may need replay strategy | Persist processing errors/retries/dead-letter workflow |
| Workspace collaboration | Users can own multiple private workspaces, but cannot share them | Product limitation | Add invitations, roles, and workspace membership model if team collaboration is required |
| Accessibility | Basic focus/reduced-motion added; no full audit | Usability gaps | Run accessibility audit, keyboard/screen-reader checks |

## Recommended next steps (priority order)

1. **Add automated tests for billing lifecycle**
   - Register/login, checkout, webhook idempotency, payment failure, grace enforcement, cancellation, entitlement gating.
2. **Make invoice limit period-aware**
   - Track invoice usage by billing cycle; keep plan limits configurable.
3. **Improve invoice delivery reliability**
   - Add delivery logs, bounce handling, and retry/reconciliation without resending accepted messages.
4. **Expand invoice details**
   - Add business profile, tax, and payment-instruction fields before extending PDF content.
5. **Production hardening**
   - Add CSRF protection, structured logs, monitoring, secrets management, and migration/backup strategy. Validate live Stripe setup and webhook delivery in the deployment environment before enabling charges.

## Instructions for future AI agents

- Start by reading [AGENTS.md](../AGENTS.md) and docs in this folder.
- Check `git status` before editing; do not assume a clean tree.
- Do not modify unrelated user changes.
- For dependency upgrades, update code for breaking changes and run builds/typechecks.
- For billing changes, preserve idempotency and server-side entitlement enforcement.
- For UI changes, verify mobile and large-screen layouts.
- When adding docs, keep them factual and update them when behavior changes.
- If a request is ambiguous or risky (real payments, data deletion, auth/security model changes), ask for user confirmation.

## Instructions for maintainers

- Keep `.env.example` updated when adding env vars.
- Keep Prisma migrations and seed in sync with schema changes.
- Document any behavior changes in README/docs.
- Prefer small logical commits; include co-author trailer when using Copilot assistance if desired.
- Validate with at least: backend typecheck/build, frontend build, and relevant runtime tests.

## Documentation maintenance

Update these docs when any of the following change:
- setup commands or prerequisites
- environment variables
- data model or migrations
- API routes/contracts
- billing lifecycle behavior
- dependency major versions or tooling constraints
- security model or production assumptions
