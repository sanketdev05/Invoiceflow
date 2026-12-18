# Email Reconciliation Runbook

## Scope

Use for accepted, ambiguous, failed, or delayed Gmail invoice email attempts. This runbook does not resend a message solely because application status is uncertain. Check the workspace owner's Sent Mail when possible, then update or reconcile only with the operator's approval.

## Triage

1. Identify the workspace, invoice, and persisted delivery attempt/request key.
2. Compare local attempt status and provider message ID with provider delivery records available through approved tooling.
3. Determine whether the attempt was accepted, definitively failed, or remains ambiguous.

## Recovery

- A retry must reuse the persisted request key until the system or provider permits a fresh attempt.
- Do not clear a failed key until the provider state supports a fresh send.
- Do not update invoice state to sent based only on operator assumptions; use confirmed provider/local records.
- Accepted or definitive-failure events should reconcile only the corresponding attempt and invoice state.
- Repeated ambiguity requires manual review and a recorded decision; never automatically resend an uncertain attempt.
