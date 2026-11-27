# Code Review Guidelines

These guidelines apply when reviewing proposed changes. They define how to assess and report findings; repository-wide implementation and workflow instructions remain in [AGENTS.md](../AGENTS.md).

## Review priorities

Prioritize concrete defects that could:

1. Break existing behavior or fail an explicit requirement.
2. Violate workspace isolation, authorization, data integrity, or billing invariants.
3. Cause data loss, unsafe migrations, incorrect error handling, or unreliable retries.
4. Introduce type, build, or test failures.

Check related callers, database constraints, migrations, and tests when they are relevant to the changed behavior. Do not expand a review into unrelated cleanup or speculative redesign.

## Reportable findings

- Report only actionable issues introduced by the change.
- Include the affected file and line, the failure scenario, and the practical impact.
- Assign a severity:
  - **Critical**: likely severe security exposure, unrecoverable data loss, or major production outage.
  - **High**: substantial user or data impact, or a core flow that fails.
  - **Medium**: a meaningful but limited behavior or reliability defect.
  - **Low**: a minor, concrete defect with limited impact.
- State uncertainty explicitly and distinguish verified behavior from a possible risk.
- Omit style preferences, naming opinions, and hypothetical issues without a credible failure path.
- If no actionable findings are identified, say so and note any important validation that was not run.

## Scope and validation

Review the diff and its relevant context. Do not modify code as part of a review unless implementation is separately requested. Never claim a test, build, database migration, or runtime check passed unless it was actually run.
