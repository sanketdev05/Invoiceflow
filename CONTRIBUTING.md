# Contributing

## Development

- Read `AGENTS.md` and the documentation in `docs/` before changing architecture or security behavior.
- Use small, reviewable changes and preserve workspace isolation, billing invariants, and webhook/email idempotency.
- Do not commit `.env` files, credentials, database dumps, generated directories, or provider secrets.

## Setup

```powershell
cd backend
npm install
cd ..\frontend
npm install
```

Follow `docs/PROJECT_OVERVIEW.md` for PostgreSQL and environment setup.

## Validation

```powershell
cd backend
npm run build
npx prisma validate
npm run test:security
npm run test:operations
npm run test:invoice
```

Frontend:

```powershell
cd frontend
npm run build
```

PostgreSQL integration tests require the dedicated local `invoiceflow_constraint_test` database described in `AGENTS.md`; never point test URLs at a development or production database.

## Change expectations

- Add focused tests for new behavior.
- Update directly related README/docs and environment examples.
- Do not add database migrations or provider infrastructure unless the change explicitly requires and authorizes it.
