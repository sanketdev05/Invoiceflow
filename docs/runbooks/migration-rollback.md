# Migration and Rollback Runbook

## Before change

- Obtain written approval and an environment-specific maintenance window.
- Record the target database name, migration, schema diff, migration history, and a verified backup.
- Never point migration commands at an undeclared database. The project migration tests refuse databases outside `invoiceflow_constraint_test`.
- On valuable databases, verify the existing schema and migration history; do not reset or baseline without a deliberate P3005 recovery plan.

## Apply

1. Confirm `DATABASE_URL` and the migration target.
2. Run `npx prisma validate`, `npx prisma generate`, and deploy the migration using the normal environment process.
3. Verify application startup, `/api/health`, `/api/ready`, and the focused smoke flow.
4. Keep the migration record and backup reference with the change.

## Roll back

- Prefer a forward fix or an approved additive repair migration.
- Restore from backup only with explicit approval and a maintenance window.
- A restore affects all writes made after the backup; record and reconcile those records separately.
- Resolve failed-migration records only after reviewing the SQL and correcting any data conflicts.
- Never auto-run `migrate reset` or drop the database.
