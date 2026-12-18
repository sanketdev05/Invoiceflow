# Database Recovery Runbook

## Activation

Database recovery requires approval, a named incident owner, a verified backup or replica, and confirmation of the target environment and database name.

## Recovery

1. Stop writes and application traffic, or place the service in a maintenance mode.
2. Identify the recovery point and validate backup age and integrity.
3. Restore to a new or isolated target first; never restore over an unknown live database.
4. Apply migration reconciliation only after comparing migration history and the restored schema.
5. Run health/readiness and bounded data-integrity checks.
6. Redirect application traffic only after sign-off; update DNS/load-balancer configuration through the normal deployment process.

## Reconciliation

- Compare user/workspace, invoice, billing, webhook, and email attempt state around the recovery point.
- Do not delete audit events or ambiguous email/billing attempts while deciding.
- Record data that was restored, repaired, replayed, or accepted with residual loss.
