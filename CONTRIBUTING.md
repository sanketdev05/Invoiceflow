# Contributing

## Before changing the project

- Read [AGENTS.md](AGENTS.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and [README.md](README.md).
- Use small, focused changes.
- Preserve workspace isolation, server-side entitlements, Stripe webhook idempotency, and invoice email idempotency.
- Never commit `.env` files, credentials, database dumps, or generated directories.

## Local setup

Run setup commands from the repository root:

```powershell
cd backend
npm install
npm run db:setup
npm run dev
```

In another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Use [README.md](README.md) for prerequisites and environment configuration.

## Validation

Run the smallest relevant backend and frontend checks:

```powershell
cd backend
npm run build
npx prisma validate
npm run test:security
npm run test:operations
npm run test:invoice
```

```powershell
cd frontend
npm run build
```

PostgreSQL integration tests use the dedicated local `invoiceflow_constraint_test` database. Set `TEST_DATABASE_URL` and `DATABASE_URL` only to that local test database. Never run integration tests against a development or production database.

## Change expectations

- Add focused tests for behavior that is introduced or fixed.
- Update directly related documentation and `.env.example`.
- Do not create migrations or provider infrastructure unless the change requires it and the impact is understood.
- Do not claim live Stripe, Gmail, database, or browser verification unless it was actually performed.
- For migrations, billing incidents, database recovery, or secret rotation, follow [docs/OPERATIONS.md](docs/OPERATIONS.md).
