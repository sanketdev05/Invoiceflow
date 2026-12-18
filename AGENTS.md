# AGENTS.md

This file is the quick-start guide for AI agents and developers working in this repository.

## Project summary

**InvoiceFlow** is a SaaS billing and invoicing platform for freelancers/small businesses. It demonstrates auth, workspace-scoped data, plan-based entitlements, Stripe subscription billing, webhook idempotency, and a responsive React frontend.

- **Backend**: Node.js, Express 5, TypeScript 7, Prisma 7, PostgreSQL
- **Frontend**: Vite 8, React 19, TypeScript 7, React Router 7
- **Billing**: Stripe-hosted subscription checkout, signed webhooks, billing-portal payment updates, and immediate cancellation

## Read first

| Document                                                         | Purpose                                               |
| ---------------------------------------------------------------- | ----------------------------------------------------- |
| [README.md](README.md)                                           | Original quick setup and product scope               |
| [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md)             | What the product does, setup, scripts, environment    |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                     | Code structure, data model, API, flows                |
| [docs/DECISIONS.md](docs/DECISIONS.md)                           | User decisions, AI decisions, engineering tradeoffs   |
| [docs/FUTURE_WORK.md](docs/FUTURE_WORK.md)                       | Known gaps, restrictions, and safe next steps         |
| [docs/code-review-guidelines.md](docs/code-review-guidelines.md) | Review-specific scope, priorities, and finding format |

## Repository layout

```text
InvoiceFlow/
  AGENTS.md
  README.md
  docs/                    # Project knowledge base (this documentation set)
  backend/                 # Express + Prisma API
    prisma/                # Prisma schema, seed
    prisma.config.ts       # Prisma 7 datasource/migration config
    src/                   # Backend source
  frontend/                # Vite + React app
    src/                   # Frontend source
```

## Key commands

### Backend (`backend/`)

```powershell
npm install
npm run db:setup      # prisma generate + migrate dev + seed
npm run dev           # tsx watch src/index.ts
npm run build         # clean dist + tsc -p tsconfig.build.json
npm start             # node dist/index.js
npx prisma validate
npx prisma generate
```

For PostgreSQL integration tests, use a dedicated local PostgreSQL database named `invoiceflow_constraint_test`. The tests cover invoice workspace integrity, owner-only workspace selection, and dashboard data isolation. Set both URLs to that database before applying migrations and running the tests:

```powershell
$env:TEST_DATABASE_URL = "postgresql://<user>:<password>@localhost:5432/invoiceflow_constraint_test?schema=public"
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npx prisma migrate deploy
npm run test:integration
```

Run these commands from `backend/`. The test refuses non-local hosts or any database with a different name. Never point either URL at a development or production database.

### Frontend (`frontend/`)

```powershell
npm install
npm run dev           # Vite dev server on :5173
npm run build         # tsc -b && vite build
npm run preview
```

## Important constraints

- **Do not commit secrets**. Use `.env.example` as reference; real values go in `backend/.env` (gitignored).
- **Do not commit generated artifacts** unless explicitly requested: `node_modules/`, `dist/`, `build/`, `coverage/`, `*.tsbuildinfo` are gitignored.
- **PostgreSQL is required** for runtime DB flows. Prisma schema validates without a live DB, but app runtime/migrations need `DATABASE_URL`.
- **Prisma 7** uses `backend/prisma.config.ts` for datasource URL/migrations; `schema.prisma` datasource has no `url`.
- **Prisma 7 runtime** requires a driver adapter; backend uses `@prisma/adapter-pg` in `backend/src/lib/prisma.ts` and `backend/prisma/seed.ts`.
- **Backend TypeScript** uses `NodeNext` module resolution; relative imports in backend `.ts` source use `.js` extensions.
- **Stripe is the only runtime billing provider**. Production requires live Stripe credentials and configured Price IDs; retain the `MOCK` enum only for historical billing records and audit history.
- Invoice PDFs are implemented with PDFKit. Invoice email delivery uses workspace-owned Gmail OAuth credentials and the Gmail API; configure Google OAuth credentials and `GMAIL_TOKEN_ENCRYPTION_KEY` in `backend/.env`. Email notifications for subscription events, billing-period metering, and advanced reporting remain simplified.
- **Existing database migrations**: a populated schema without matching Prisma migration history is not automatically adopted; `prisma migrate deploy` reports P3005 and requires a deliberate baseline. Do not reset or baseline a valuable database without verifying its schema, migration history, and backup.
- **Invoice workspace constraint**: the migration rolls back its DDL if existing invoices mismatch their clients' workspaces. Correct any offending data and explicitly resolve a recorded failed migration before retrying; do not modify an existing database without approval.
- **Auth sessions**: JWTs must reference a persisted, unexpired, unrevoked `AuthSession`; logout revokes only that session. Registration and workspace provisioning must create the initial subscription in the same transaction as the workspace.
- **API validation**: route input schemas should use Zod, with validation failures flowing through the shared 400-response handler. Keep values within database-supported bounds and validate invoice currencies as supported ISO 4217 codes.

## Git/workflow notes

- At documentation time, the repo had no commits on `master`; most files were staged and 3 frontend responsive files had unstaged modifications. Check `git status` before committing.
- Prefer logical commits over one giant commit. See [docs/DECISIONS.md](docs/DECISIONS.md) for the discussed commit split.
- When creating commits, include: `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` unless explicitly asked not to.

## Safe change guidelines for agents

- Read relevant docs before making assumptions.
- For review tasks, follow [docs/code-review-guidelines.md](docs/code-review-guidelines.md); this document governs review findings only and does not replace these change/workflow instructions.
- Preserve Stripe webhook idempotency, workspace/customer/subscription identity checks, immediate customer cancellation, and provider cancellation before grace-period downgrade.
- Keep webhook processing idempotent (`WebhookEvent.provider + externalId` unique).
- Keep invoice email delivery idempotent: persist each attempt and provider message ID before reconciling invoice state, and never automatically retry a Gmail request after its outcome becomes uncertain.
- Keep plan/entitlement checks server-side; frontend gating is UX only.
- When upgrading dependencies, check breaking changes (Prisma, Express, React Router, TypeScript module resolution, Vite).
- Prefer small, verifiable changes; run targeted builds/typechecks.
- Update docs when behavior, commands, architecture, or key decisions change.

## Engineering Guidelines for agents

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

Tradeoff: These guidelines bias toward caution over speed. For trivial tasks, use judgment.

### 1. Think Before Coding

Don't assume. Don't hide confusion. Surface tradeoffs.

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity First

Minimum code that solves the problem. Nothing speculative.
- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.
Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

### 3. Surgical Changes

Touch only what you must. Clean up only your own mess.
When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

### 4. Goal-Driven Execution

Define success criteria. Loop until verified.

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

<!-- ### 5. Project-Specific Priority

These guidelines must be applied alongside InvoiceFlow's existing instructions.
- Existing architecture, security requirements, billing behavior, database integrity constraints, and documented engineering decisions take priority over generic preferences.
- Do not sacrifice correctness, security, maintainability, or necessary engineering quality merely to minimize code.
- Ask for approval before making significant architectural changes or destructive database operations.
- Explicit user instructions may authorize broader changes when their scope is clear. -->
