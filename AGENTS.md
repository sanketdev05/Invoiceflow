# AGENTS.md

Quick guidance for AI agents working in InvoiceFlow.

## Read first

- [README.md](README.md): setup and public project overview
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): structure and core flows
- [docs/OPERATIONS.md](docs/OPERATIONS.md): billing, migration, recovery, email, and secret procedures
- [CONTRIBUTING.md](CONTRIBUTING.md): validation and change requirements

## Stack and layout

- Backend: Node.js, Express 5, TypeScript 7, Prisma 7, PostgreSQL
- Frontend: React 19, React Router 7, Vite 8
- Billing: Stripe only
- Invoice delivery: PDFKit and Gmail OAuth
- Backend source: `backend/src/`
- Database: `backend/prisma/schema.prisma`, `backend/prisma.config.ts`
- Frontend source: `frontend/src/`

## Required behavior

- Use Zod for route input and the shared error handler for validation failures.
- Preserve workspace ownership and server-side plan/entitlement checks.
- Preserve Stripe webhook idempotency and provider/customer/workspace identity validation.
- Keep invoice email attempts idempotent and do not retry uncertain Gmail outcomes.
- Use Prisma 7's PG adapter and `.js` extensions in relative backend TypeScript imports.
- Do not commit secrets or generated directories.
- Do not reset, baseline, migrate, restore, or recover a valuable database without approval and a documented backup.
- Run targeted tests/builds instead of claiming broader verification.

## Commands

Backend:

```powershell
cd backend
npm install
npm run db:setup
npm run dev
npm run build
npm run test:security
npm run test:operations
npm run test:invoice
```

Frontend:

```powershell
cd frontend
npm install
npm run dev
npm run build
```

Integration tests require the dedicated local `invoiceflow_constraint_test` database. Never point test URLs at another database.

## Change rules

Check `git status` before editing. Make surgical changes, preserve unrelated work, add focused tests for new behavior, and update README or architecture documentation when behavior, setup, or contracts change. Prefer logical commits and include the repository-standard Copilot co-author trailer unless the user explicitly declines it.
