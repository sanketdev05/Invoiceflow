# Decisions Log

This document records decisions made by the user and by the AI assistant during the session, plus key engineering tradeoffs. It is intended for future maintainers and AI agents.

## Session context

- Date: 2026-11-25 (session timezone: +05:30)
- Repository: `C:\Users\sanke\WebDevelopmentProjects\InvoiceFlow`
- Initial git state observed early in session: fresh repo, no commits on `master`.
- Git state at documentation time: no commits on `master`; 3 modified files unstaged (`frontend/src/pages/ClientsPage.tsx`, `frontend/src/pages/InvoicesPage.tsx`, `frontend/src/styles/app.css`); `AGENTS.md` and `docs/` are untracked; nothing staged.
- User request progression:
  1. Identify errors in the repo and fix them while following latest dependency versions.
  2. Make CSS/styling responsive for all screen sizes from mobile to big monitor.
  3. Create a small commit comment.
  4. Ask whether changes can be committed separately in order.
  5. Request to create those commits (permission denied by user at execution time).
  6. Request granular 10-commit messages in order, starting with an initial project configuration commit.
  7. Request comprehensive markdown documentation (this documentation set).

## User decisions

| Decision | User direction | Impact |
|---|---|---|
| Fix errors + upgrade deps | "indetify the error in this repo and fix them while follow the latest version of each dependecy to make proper code" | Triggered code audit, bug fixes, dependency upgrades, and migration work |
| Responsive UI | "make css file or styling responsive..." | Reworked global CSS and added table wrappers for small-screen overflow |
| Commit message | Asked for a small commit comment | Provided concise commit message summarizing work |
| Split commits | Asked if changes can be committed separately in order | Explained staged/unstaged state and safe split strategies |
| Do not auto-commit after denial | User denied commit execution; later asked for messages only | No commits created by assistant; user will commit manually |
| Granular commit plan | Asked for at least 10 commits, first being initial project configuration | Provided 10-commit ordered plan with safe patch workflow for responsive changes |
| Documentation | Requested comprehensive MD docs, no code changes, ask if decision needed | Created AGENTS/docs markdown files only |

## AI engineering decisions

### 1. Dependency upgrade strategy

**Decision:** Upgrade dependencies to latest stable versions, not RCs.

**Details:**
- Backend: Express 5, Prisma 7.10.1, Zod 4, bcryptjs 3, dotenv 17, jsonwebtoken 9.0.3, TypeScript 7, tsx latest, latest @types.
- Frontend: React 19, React DOM 19, React Router 7, Vite 8, @vitejs/plugin-react 6, TypeScript 7, latest React types.
- Prisma 8.0.0 RC was observed during validation; stayed on stable Prisma 7.10.1.

**Why:** User requested latest dependencies; stable latest avoids unnecessary RC risk while honoring intent.

### 2. Prisma 7 migration approach

**Decision:** Migrate to Prisma 7 properly instead of pinning older Prisma.

**Changes made:**
- Added `backend/prisma.config.ts` with datasource/migrations/seed config.
- Removed `url` from `backend/prisma/schema.prisma` datasource (Prisma 7 requirement).
- Used `@prisma/adapter-pg` + `pg` in `backend/src/lib/prisma.ts`.
- Updated `backend/prisma/seed.ts` to use the same adapter pattern and load dotenv.

**Why:** Prisma 7 runtime/client behavior required adapter/config migration; pinning Prisma 5/6 would avoid work but conflict with "latest dependency" request.

### 3. TypeScript 7 / NodeNext backend migration

**Decision:** Move backend TS config to `NodeNext` and add `.js` extensions to relative imports.

**Changes made:**
- `backend/tsconfig.json` became typecheck config (includes src, prisma, prisma.config.ts).
- Added `backend/tsconfig.build.json` for build output (`rootDir: src`, `outDir: dist`).
- Updated build script to clean `dist/` before compile.
- Updated relative imports/ dynamic import paths in backend source to `.js`.

**Why:** TypeScript 7 removed `moduleResolution=node10`; NodeNext is the correct modern Node setting. The build config also fixed the dist layout/start-script mismatch.

### 4. Bug fixes

| Bug | Decision | Rationale |
|---|---|---|
| Backend build/start mismatch (`dist/src/index.js` vs `dist/index.js`) | Separate build tsconfig with `rootDir: src` and clean build | Reliable `npm run build && npm start` behavior |
| Error handler always returned 400 | Return real status when present; 500 for unknown; hide internal 5xx message | Correct HTTP semantics and less leakage |
| Invoice number generation used `count + 1` | Use `INV-<uuid8>` | Avoids race/collision issues with unique `(workspaceId, number)` |
| CSV export unescaped | Added CSV escaping helper | Prevents broken CSV/injection of CSV structure by commas/quotes/newlines |
| Express 5 `req.params` typing | Normalize `id` param to string | Compatible with Express 5 types and safe runtime handling |
| Unused imports/`as any` | Removed/ tightened types | Cleaner code, better type safety |

### 5. Frontend upgrade decisions

**Decision:** Keep app structure, upgrade libraries, and make minimal compatibility fixes.

**Changes made:**
- Updated package versions for React 19, React Router 7, Vite 8, TS 7.
- Added `frontend/src/vite-env.d.ts` for Vite client/CSS module typing under TS 7.
- Changed `JSX.Element` to `ReactElement` in `App.tsx` for React 19 typing.

**Why:** Minimal-risk migration; existing simple router/component patterns remained compatible.

### 6. Responsive design decisions

**Decision:** Implement responsive behavior primarily in `frontend/src/styles/app.css`, with minimal markup changes only where necessary.

**Changes made:**
- Added breakpoints for mobile/tablet/desktop/large screens.
- Sidebar becomes top navigation on smaller screens.
- Grids collapse (`3->2->1`, `2->1`).
- Added `.table-wrap` and wrapped tables in Clients/Invoices pages.
- Topbar/actions/forms/buttons stack/full-width on small screens.
- Fluid spacing/typography with `clamp()`, overflow-wrap, focus outlines, reduced-motion support.

**Why:** CSS-first keeps behavior intact and avoids unnecessary component refactors. Table wrappers were needed for reliable small-screen overflow.

### 7. Git/commit guidance decisions

**Decision:** Recommend logical commits; do not force-commit after denial.

**Details:**
- User denied the assistant's commit command execution.
- Assistant provided 2-commit and 10-commit message plans.
- 10-commit plan includes safe handling of staged vs unstaged responsive changes via `responsive.patch`.

**Why:** Respect user control over git actions; preserve clean separation where possible.

### 8. Documentation decisions

**Decision:** Create multiple markdown docs rather than one huge file.

**Files created:**
- `AGENTS.md` - agent/developer quick guide
- `docs/PROJECT_OVERVIEW.md` - product/setup/scripts
- `docs/ARCHITECTURE.md` - structure/model/flows/API
- `docs/DECISIONS.md` - this file
- `docs/FUTURE_WORK.md` - gaps, restrictions, next steps

**Why:** Improves discoverability and keeps concerns separated for humans and AI tools.

## Tradeoffs and known compromises

- **Prisma CLI audit warnings**: `npm audit --omit=dev` reported high issues in Prisma CLI toolchain (`effect` via `@prisma/config`/`prisma`). `npm audit fix --force` suggests downgrading Prisma, which conflicts with latest-stable upgrade. Runtime app code was not downgraded.
- **No live DB E2E run**: builds/typechecks/prisma validate passed, but no live Postgres migration/runtime flow was executed in this session.
- **Invoice limit rule**: Free plans use calendar-month invoice counting and paid plans use synchronized Stripe subscription period boundaries. A dedicated billing-period usage ledger remains future work.
- **Invoice PDF/email delivery implemented narrowly**: PDFKit supports invoice downloads and confirmed Gmail PDF sending; subscription-event email and delivery webhooks remain future work.
- **Focused tests added**: PDF generation and mocked Gmail MIME/request behavior have unit tests; broader OAuth/UI coverage remains future work.
- **Commit granularity limitation**: because files were modified before any initial commit, historical separation of "bugfix vs dep upgrade" inside same file is imperfect unless reconstructing old versions.

## Stripe billing integration

The user approved replacing mock billing with Stripe and selected these lifecycle rules:

- PRO and BUSINESS resolve to `STRIPE_PRICE_PRO_ID` and `STRIPE_PRICE_BUSINESS_ID`; checkout rejects Prices that do not match the seeded monthly USD catalog.
- Legacy mock-paid subscriptions downgrade to Free/canceled through an additive migration. Existing `WebhookEvent` audit rows and the `MOCK` enum value remain intact.
- Customer cancellation is immediate in Stripe. Local state downgrades to Free only after Stripe confirms cancellation.
- A payment failure removes paid entitlements immediately while the subscription is `PAST_DUE`; after the existing seven-day grace period, the backend cancels the Stripe subscription before local downgrade.
- Stripe Checkout, signed webhook verification, and the optional Billing Portal replace all mock checkout routes and UI. Portal cancellation and plan changes must remain disabled so cancellation follows the approved immediate policy.
- Production requires all Stripe settings and a live `sk_live_` key. No live Stripe transaction or database migration was run during implementation.

## API correctness and session revocation

The user requested shared client-error handling for invalid inputs, transactional workspace provisioning, and server-side session revocation. The user selected **per-session revocation**: logout revokes only the current session, not every session owned by the user.

- Persist a random session ID with its user and seven-day expiry; JWT auth middleware checks that the session exists, belongs to the token user, and is neither expired nor revoked.
- Existing JWT cookies without a session ID are rejected after deploying the new migration and code; users must authenticate again.
- Registration provisions the user, initial workspace, Free subscription, and session in one transaction. Workspace creation provisions its workspace, Free subscription, and session transactionally.
- Zod errors return structured HTTP 400 responses. Schemas trim and bound user-controlled values, enforce Prisma `Int` limits for invoice amounts, and validate invoice currencies against supported ISO 4217 codes.
- Prisma unique conflicts return 409 and missing-record errors return 404 from the shared error handler.
- An additive `AuthSession` migration is included. It has not been applied to any database in this implementation.

## Scaling and operations

The user selected page-number pagination (`page` starts at 1; default `pageSize` 50; maximum 100) and full-workspace CSV exports streamed in bounded batches.

- Client and invoice list endpoints paginate in PostgreSQL and return page metadata; client search is applied server-side.
- Analytics summaries use database aggregates/grouping rather than materializing all invoices. CSV export fetches ordered batches of 500.
- `/api/ready` checks database connectivity independently of the liveness endpoint `/api/health`.
- SIGINT/SIGTERM stop the grace-period timer, close the HTTP server and drain active requests, then disconnect Prisma.
- Invoice-limit checks, webhook processing, and grace-period cancellation use PostgreSQL transactions/locks to serialize concurrent operations. PostgreSQL integration tests require the dedicated local `invoiceflow_constraint_test` database.
