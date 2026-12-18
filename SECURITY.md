# Security Policy

## Reporting a vulnerability

Do not disclose suspected vulnerabilities in public issues or pull requests. Report them privately to the repository owner, with:

- a description and affected component;
- reproduction steps or a minimal proof of concept;
- potential impact and suggested remediation, if known.

Please allow reasonable time for investigation and a fix before public disclosure.

## Development requirements

- Never commit credentials, private keys, webhook signing secrets, database URLs containing secrets, or customer data.
- Keep authentication, workspace ownership, CSRF, Stripe event validation, entitlement checks, and retry/idempotency invariants server-side.
- Use environment variables for secrets and rotate exposed values promptly.
- Never run destructive migration, rollback, or database recovery commands against a development or production database without verified backup, target approval, and a reviewed runbook.
