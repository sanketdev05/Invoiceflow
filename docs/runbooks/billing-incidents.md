# Billing Incident Runbook

## Scope

Use this runbook for checkout, webhook, entitlement, payment failure, cancellation, or billing-portal incidents. It does not authorize live billing changes or credential access by default.

## Triage

1. Confirm impact using application logs and `/api/ready`; separate application failure from provider or network failure.
2. Preserve request IDs and webhook event identifiers. Do not modify or delete audit/event rows during triage.
3. Verify configuration from approved secret storage: provider mode, signing secret, Price/plan configuration, and callback URLs.
4. Check duplicate delivery and idempotency state before replaying any event.

## Recovery

- Pause only the affected billing surface (for example new Checkout) if the team can do so safely.
- Replay provider events only through an approved provider reconciliation process; do not fabricate events or change identity mappings.
- Reconcile locally by workspace and stored customer/subscription IDs; do not infer ownership from user-provided values.
- For grace-period or cancellation disputes, verify provider state and subscription records before local state changes.
- Confirm entitlement behavior after the incident and document which records were reconciled.
