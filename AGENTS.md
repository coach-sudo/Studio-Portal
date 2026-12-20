# Coach’D design baseline

Start UI work with the [design authority](docs/redesign/DESIGN_AUTHORITY.md), [design decisions](docs/redesign/DESIGN_DECISIONS.md), and [component registry](docs/redesign/COMPONENT_REGISTRY.md). PR #133 at production revision `042833e3c586` is the owner-accepted baseline.

Preserve purpose-built workspace compositions, scoped identity imagery, exact-record navigation, and the accepted responsive and keyboard behavior. Extend the shared components where their contracts fit. Use the [visual evidence](docs/redesign/VISUAL_ACCEPTANCE.md) to check a change against its composition and interaction context.

The [redesign register](docs/redesign/REDESIGN_PROGRESS.md) records staging parity and operational follow-ups. Keep synthetic validation isolated and follow [release safety](docs/release-safety.md) for production work.

## Release work

Follow the [canonical release procedure](docs/release-safety.md) before proposing a production release. Record the exact published and candidate revisions, dependency changes, migration risk, required CI and independent review, affected workers, and production authorization needed.

For a migration, prove affected previous and candidate app contracts against the transitional schema in isolation, including rollback after candidate writes. A PostgREST-wide hook requires explicit written approval and an isolated rehearsal of application and removal. For worker changes or operational holds, verify eligibility, in-flight work, recovery and rollback. Document each temporary hold's scope, reason, purpose, responsible operation, restoration condition, verification requirement, and current state. Update the existing release or incident record with the evidence.

Stop before any production mutation, merge intended for publication, publication, or live acceptance action unless that action is authorized. After authorized publication, verify the exact locked deployment and observe the next natural cycle for the affected workers. Record durable business outcomes and any evidence still missing.

## Supabase costs and test environments

- Run tests locally or in disposable CI databases with synthetic data. Use existing isolated staging only when the test needs hosted services. Confirm the target project and deployment context before connecting. If isolation is unavailable, report the affected check as blocked. Never substitute production.
- Get explicit owner approval before creating or restoring billable projects or branches, enabling automatic previews, upgrading compute, or adding paid services. Include the target organization, purpose, expected hourly and monthly cost, maximum duration, and cleanup plan. A spend cap does not cover branches. Check whether opening a pull request will provision a hosted database.
- For any approved temporary database, record its parent, identifier, owner, expiration, and authorized disposal plan. Check for dependents, unique data, and active work before cleanup. Remove disposable resources created for the task when work finishes, fails, or is abandoned, within the approved scope. Verify removal in Supabase and check for leftover deployment references. If cleanup is blocked, report the remaining cost, reason, and next action immediately. A failed migration can leave compute running.
- Keep credentials and private data out of logs, commits, and review notes. Report which environments were used, any ongoing charges added, and the cleanup result at handoff.

Keep the live portal and staging separate. Preserve the isolated migration and rollback checks in [release safety](docs/release-safety.md). Never reuse a retired preview for acceptance.
