# Secret Rotation Runbook

## Before rotation

- Identify every deployed environment and the owning service for the secret.
- Keep old values available until the replacement is verified.
- Do not expose secrets in tickets, logs, source files, screenshots, or chat.

## Rotation

1. Generate the replacement in the approved secret store or account console.
2. Add or stage the replacement while preserving the old value.
3. Deploy the replacement to the backend runtime and restart/recreate workers if required.
4. Verify health, authentication, and the smallest affected integration flow.
5. Revoke or remove the old value after verification.
6. Record rotation time, owner, and affected component without recording the secret itself.

## Sensitive keys

Rotate `JWT_SECRET`, database credentials, webhook signing secrets, billing API keys, email provider keys, and sender configuration independently. Rotating `JWT_SECRET` may invalidate existing signed sessions; plan that user impact explicitly.
