# Operations

This document combines the project's production and incident procedures. Never run destructive or provider-side recovery actions without approval and an environment-specific plan.

## Billing incidents

1. Confirm application impact from logs and `/api/ready`; separate an application failure from a Stripe or network failure.
2. Preserve request IDs and webhook event IDs. Do not edit or delete billing audit rows during triage.
3. Verify provider mode, signing secret, Price IDs, and callback URLs from approved secret storage.
4. Check duplicate delivery and idempotency state before replaying any event.
5. Reconcile only by stored customer, subscription, checkout, and workspace IDs.
6. For plan switches, verify the replacement Checkout session and provider subscription before reconciliation.
7. For grace-period or cancellation disputes, verify Stripe state before changing local state.

Replay or reconciliation must use the approved provider process. Do not fabricate events or infer workspace ownership from user input.

## Migrations and rollback

Before applying a migration:

1. Record the target environment, database name, migration, schema diff, migration history, and verified backup.
2. Confirm `DATABASE_URL` and run `npx prisma validate` and `npx prisma generate`.
3. Deploy with the normal environment process.
4. Verify startup, `/api/health`, `/api/ready`, and a focused smoke flow.

Prefer a forward fix or approved additive repair migration. Do not run `prisma migrate reset`, drop a database, or restore over an unknown live database without explicit approval.

A restore affects writes made after the backup. Record and reconcile restored, repaired, or replayed records separately.

For the existing invoice workspace constraint migration, correct conflicting invoice/client workspace data before retrying and resolve a recorded failed migration deliberately.

## Database recovery

1. Stop writes or place the application in maintenance mode.
2. Confirm the named incident owner, target environment, recovery point, and backup or replica.
3. Restore to a new or isolated target.
4. Compare migration history and the restored schema before reconciliation.
5. Run readiness and bounded data-integrity checks.
6. Redirect traffic only after sign-off.

Compare users, workspaces, invoices, billing records, webhook events, and email attempts around the recovery point. Preserve ambiguous audit and delivery records until an operator decision is documented.

## Gmail invoice reconciliation

Use this procedure for accepted, ambiguous, failed, or delayed invoice delivery attempts.

1. Identify the workspace, invoice, persisted attempt, and request key.
2. Compare local status and provider message ID with approved Gmail records.
3. Classify the attempt as accepted, definitively failed, or ambiguous.
4. Reuse the existing request key until a fresh attempt is explicitly permitted.
5. Do not mark an invoice sent from assumptions alone.
6. Do not automatically resend an uncertain or accepted attempt.

If provider state remains ambiguous, leave it for manual review and record the operator decision.

## Secret rotation

1. Identify every environment and service that uses the secret.
2. Generate the replacement in the approved secret store or provider console.
3. Stage or add the replacement while the old value remains available.
4. Deploy and restart the backend or workers if required.
5. Verify health, authentication, and the smallest affected integration flow.
6. Revoke the old value only after verification.
7. Record the rotation time and owner without recording the secret itself.

Rotate `JWT_SECRET`, database credentials, Stripe secrets, Gmail/Google credentials, encryption keys, and SMTP credentials independently. Rotating `JWT_SECRET` invalidates existing JWT sessions.
