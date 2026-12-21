# Coach’D design baseline

Start UI work with the [design authority](docs/redesign/DESIGN_AUTHORITY.md), [design decisions](docs/redesign/DESIGN_DECISIONS.md), and [component registry](docs/redesign/COMPONENT_REGISTRY.md). PR #133 at production revision `042833e3c586` is the owner-accepted baseline.

Preserve purpose-built workspace compositions, scoped identity imagery, exact-record navigation, and the accepted responsive and keyboard behavior. Extend the shared components where their contracts fit. Use the [visual evidence](docs/redesign/VISUAL_ACCEPTANCE.md) to check a change against its composition and interaction context.

The [redesign register](docs/redesign/REDESIGN_PROGRESS.md) records staging parity and operational follow-ups. Keep synthetic validation isolated and follow [release safety](docs/release-safety.md) for production work.

## Release work

Follow the [canonical release procedure](docs/release-safety.md) before proposing a production release. Record the exact published and candidate revisions, dependency changes, migration risk, required CI and independent review, affected workers, and production authorization needed.

For a migration, prove affected previous and candidate app contracts against the transitional schema in isolation, including rollback after candidate writes. A PostgREST-wide hook requires explicit written approval and an isolated rehearsal of application and removal. For worker changes or operational holds, verify eligibility, in-flight work, recovery and rollback. Document each temporary hold's scope, reason, purpose, responsible operation, restoration condition, verification requirement, and current state. Update the existing release or incident record with the evidence.

Stop before any production mutation, merge intended for publication, publication, or live acceptance action unless that action is authorized. After authorized publication, verify the exact locked deployment and observe the next natural cycle for the affected workers. Record durable business outcomes and any evidence still missing.

## Reviewing AI-assisted changes

Identify the observed defect and keep a failing example. Review generated code against its real callers, including draft recovery and permission boundaries. Check grouped selectors, specificity, dynamic markup and route order before removing styles. Compare synthetic screens at phone and desktop sizes, including keyboard use, slow responses and a second studio. Keep configured copy, meaningful status and exact destinations. Record retained exceptions and gaps in the existing registers.
