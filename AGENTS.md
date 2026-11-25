# AGENTS.md

This file is the quick-start guide for AI agents and developers working in this repository.

## Project summary

**InvoiceFlow** is a SaaS billing-lifecycle MVP for freelancers/small businesses. It demonstrates auth, workspace-scoped data, plan-based entitlements, mock Stripe-like subscription lifecycle, webhook idempotency, and a responsive React frontend.

- **Backend**: Node.js, Express 5, TypeScript 7, Prisma 7, PostgreSQL
- **Frontend**: Vite 8, React 19, TypeScript 7, React Router 7
- **Billing**: Mock provider (Stripe-like events/signatures) with a Stripe adapter skeleton

## Read first

| Document | Purpose |
|---|---|
| [README.md](README.md) | Original quick setup and MVP scope |
| [docs/PROJECT_OVERVIEW.md](docs/PROJECT_OVERVIEW.md) | What the product does, setup, scripts, environment |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Code structure, data model, API, flows |
| [docs/DECISIONS.md](docs/DECISIONS.md) | User decisions, AI decisions, engineering tradeoffs |
| [docs/FUTURE_WORK.md](docs/FUTURE_WORK.md) | Known gaps, restrictions, and safe next steps |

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
- **Mock billing is the default**. Real Stripe is a skeleton adapter, not a complete integration.
- **This is an MVP**. PDF generation, invoice email delivery, exports/reporting, and billing-period metering are intentionally stubbed/minimal.

## Git/workflow notes

- At documentation time, the repo had no commits on `master`; most files were staged and 3 frontend responsive files had unstaged modifications. Check `git status` before committing.
- Prefer logical commits over one giant commit. See [docs/DECISIONS.md](docs/DECISIONS.md) for the discussed commit split.
- When creating commits, include: `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` unless explicitly asked not to.

## Safe change guidelines for agents

- Read relevant docs before making assumptions.
- Preserve the mock billing lifecycle behavior unless the task explicitly changes it.
- Keep webhook processing idempotent (`WebhookEvent.provider + externalId` unique).
- Keep plan/entitlement checks server-side; frontend gating is UX only.
- When upgrading dependencies, check breaking changes (Prisma, Express, React Router, TypeScript module resolution, Vite).
- Prefer small, verifiable changes; run targeted builds/typechecks.
- Update docs when behavior, commands, architecture, or key decisions change.
