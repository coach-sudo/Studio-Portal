# Release safety and staging

The repository is the release source of truth. Production changes are published from a protected `main` commit through Netlify's Git integration; production must not be deployed from an unrecorded local CLI build.

## GitHub ruleset for `main`

Create a branch ruleset in **Repository settings → Rules → Rulesets** targeting `main`:

1. Require a pull request with at least one approval.
2. Dismiss stale approvals after new commits and require all conversations to be resolved.
3. Require the `verify`, `migrations`, and `smoke` checks.
4. Block force pushes and branch deletion, require linear history, and apply the rules to administrators.
5. Do not grant direct-push bypasses for ordinary release work.

Apply and verify these settings in GitHub because repository rules live outside the source tree.

## Netlify projects

Use two Git-connected Netlify projects for the same repository:

### Production

- Production branch: `main`.
- Automatic production deploys: enabled only for `main`.
- Deploy Previews and branch deploys: disabled in **Project configuration → Build & deploy → Continuous deployment → Branches and deploy contexts**.
- Environment variables: production browser-safe Supabase values and server-only production provider secrets.
- Do not put secrets in `netlify.toml` or GitHub Actions output.

### Staging

- Site: `https://coachd-staging.netlify.app` (`coachd-staging`).
- Production branch: `main`; Deploy Previews: enabled for pull requests.
- Environment variables: dedicated staging Supabase project, Stripe test-mode restricted key and webhook secret, and an optional isolated Google test calendar/account.
- Never point staging at production Supabase, Stripe live mode, or the production Google account.
- Protect preview URLs with Netlify preview access controls when the plan supports them.

Netlify supplies `COMMIT_REF` and `CONTEXT`; Coach’D exposes only the shortened commit and context from `/api/healthz` and the coach-authenticated provider-health response.

## Supabase staging

1. Create a separate project and keep production data out of it.
2. Apply migrations in order and verify them with `npm run supabase:verify` against a local stack before pushing.
3. Keep `auto_expose_new_tables = false`; every exposed table must have explicit grants and RLS.
4. Store test identities and fixture records only in staging. Names must use the `e2e-` prefix and cleanup must be idempotent.
5. Generate committed database types with `npm run supabase:types` locally or `npm run supabase:types:linked` only against the intended non-production linked project.

Never run `supabase db reset --linked` against production.

## Stripe and Google staging

- Use a staging-specific Stripe restricted test key and test webhook endpoint. Keep the webhook signing secret server-only.
- Browser tests may create Stripe Checkout Sessions only in test mode. Tests that lack configured payment infrastructure must report `blocked`, not pass or silently skip.
- Google journeys require an isolated test calendar and least-privilege OAuth scopes. Until configured, Google-dependent journeys remain explicitly blocked.

## Classify the release

Record the exact published commit and locked deploy, candidate commit and PR, migration versions, changed data contracts, affected entry points, and relevant environment settings in the release record. Verify the required `verify`, `migrations`, and `smoke` checks and independent approval against the exact candidate.

| Risk                   | Examples                                                                                                                                               | Release evidence                                                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Application only       | No database change and no change to worker eligibility, permissions, or provider effects                                                               | CI and focused checks of changed entry points, with the previous artifact identified for rollback.                                                                                                                                                                    |
| Compatible expansion   | A new column, table, or versioned RPC. Defaults, grants, and behavior preserve the previous contract.                                                  | Rehearse the exact migration from the published schema with representative existing data. Prove previous and candidate behavior on the migrated schema and rollback after candidate writes. Capture migration duration and check migration state at cutover.          |
| Coordinated transition | An incompatible contract, data backfill, long lock, permission change, or change to worker claims, retries, holds, or financial and scheduling effects | Require an individually reviewed cutover and rollback plan in addition to the expansion checks. Demonstrate bounded transitions, interruption recovery, and provider reconciliation in isolation. Define the stop conditions and authorized actions before execution. |

Classify by behavior as well as SQL shape. An additive migration can change old writes through a default, trigger, policy, grant, or RPC. Review lock duration, schema cache visibility, existing data, and both versions' callers for every affected contract.

Treat a PostgREST-wide request hook, including an authenticator `pgrst.db_pre_request` setting, as a coordinated transition. Use scoped controls when they can protect the affected work. If a shared hook is necessary, require explicit written approval for its scope, duration, application, and removal. In isolation, verify the expected effects on public and protected endpoints, all affected workers and provider callbacks, including requests already in flight. Rehearse checking the effective role setting and PostgREST configuration and schema reload after applying and removing the hook. Verify restored request behavior and the next natural worker cycles after removal. The December 6 incident demonstrated that a shared hook can interrupt unrelated operations across the studio. [OPS-01A evidence](ops-01a-december-6-reconciliation.md)

## Rehearse the transition

1. Use an isolated environment with the published schema and representative fixtures. Run the published artifact or its affected entry points to establish the before-state. Reuse committed SQL, worker, and staging harnesses and any valid evidence for the exact candidate. The existing local production-prefix upgrade harness proves its audited fixture and schema invariants. Exercise changed application contracts separately against the current published schema and migration sequence.
2. Apply only the intended migrations. While the old version is still active, exercise its affected reads, writes, RPCs, authorization, and worker claims. Check data and permission invariants and confirm the upgraded PostgREST contract is visible. Where the old version cannot safely run during the migration, split the change into compatible releases or obtain specific approval for a bounded cutover with its own containment plan.
3. Run the candidate against the migrated schema under settings representative of production, including operational holds. Test a known eligible fixture and protected, duplicate, or otherwise ineligible fixtures where the worker processes durable work. Check that the intended worker sees the right rows, that authorization and claims hold, and that the result has a durable business outcome.
4. Rehearse the previous artifact against the migrated database after candidate writes. Verify it understands the resulting data and that required controls remain effective. Record where rollback is safe, the exact deploy or revert and settings required, and any condition that calls for a forward fix or a scoped stop first.

Expand the database first with both contracts available. Migrate callers and backfill in bounded, resumable steps. Contract in a later approved release, after old app versions, worker invocations, and rollback dependencies have cleared. Retain additive schema during an application rollback when rehearsal shows it is safe.

## Protect work in progress

Inventory affected schedules and background entry points, active claims and lease age, checkpoints, pending or held work, and external provider operations already in progress. Establish the cutover condition for each affected worker. For a changed claim or coordination contract, demonstrate safe overlap and recovery with both versions, or arrange an authorized, scoped pause and verify the affected work has drained or reached a known durable checkpoint.

Before retrying an interrupted operation, reconcile the claim, durable result, idempotency key, and provider reference. Treat a lost response after a possible payment, booking, Calendar update, or email submission as an uncertain outcome and use the existing reconciliation path. Require separate authorization to replay a real production operation or send real test email. A scheduled request accepted by Netlify establishes invocation, and a durable downstream result establishes completion.

## Publish and verify

Keep the approved Netlify deployment locked and use the Git-connected path to publish the exact authorized candidate. Production configuration changes, migrations, merges intended for publication, publication, and live acceptance actions require explicit authorization. Capture the approved scope and before-state privately, including a redacted configuration comparison, pending work, and the latest worker outcomes. Stop if required checks fail, the approved candidate changes materially, or the migration or after-state differs from rehearsal.

After any production migration, confirm migration history and run the approved safe compatibility probes against the still-published app before switching. After publication, confirm full commit and deploy identity, lock, migration state, effective Functions settings, and public and authenticated health. Compare unrelated settings and schedules to the before-state.

Observe the next natural cycle for each affected worker. Correlate the scheduler invocation with the worker execution ID, terminal stage, duration, durable receipt or checkpoint, and actual work counts. Reconcile output with the relevant application and provider records. A successful no-work run requires evidence that no records were eligible. A deliberate hold requires evidence that the protected work had no new claims, attempts, or receipts. If real work cannot be observed or safely authorized, record the isolated proof, production observation, and missing outcome separately. Leave acceptance pending when a required outcome remains unverified.

## Track temporary operational holds

Record each temporary hold in the canonical release or incident record when placing it. Include the purpose, effective scope and setting, reason, restoration condition, responsible release or operation, verification requirement, and current status. Test effective behavior for deliberate Coach actions, scheduled work, and unrelated operations before introducing or changing a shared flag. Obtain separate authorization for restoration and update the record with the verified restoration outcome.

### MAIL-01 transition and follow-up

MAIL-01 demonstrated a compatible schema expansion during a coordinated worker transition. The published `349a0855d08d` revision continued to serve public and authenticated Coach health against the migrated database before cutover. Migration `20261207151755_manual_email_delivery_controls.sql` marked historical rows as held without changing their original fields. Production moved to `c14c6d7d2d97a9dbc7757358b2cf45d963af26f0` on locked deployment `6b16dca5301bd2a267cef7ea`. The authorized manual test produced one Gmail receipt and one inbox copy. All 53 original rows remained held with zero attempts through the next scheduler cycle. Use the acceptance record for evidence and verify applicable safeguards on each new candidate. [OPS-01A evidence](ops-01a-december-6-reconciliation.md) · [MAIL-01 procedure](mail-01-production-acceptance.md)

| Hold and status                                       | Purpose and reason                                                                  | Scope                                                                                                                                                       | Restoration condition and responsible operation                                                                                                                           | Verification                                                                                                                                                                                                                                                       |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Active · `WORKER_AUTOMATIONS_ENABLED=false`           | Preserve the approved pause while automated messages and coupled work are reviewed. | General automation, including scheduled notices and notification batches, plus automation-gated booking effects. Manual mail remains independently enabled. | MAIL-01B verifies and separately obtains authorization for a bounded automated communications restoration. Reassess coupled work before proposing any global flag change. | Exercise eligible and protected categories and permissions in isolation. In authorized production, verify the bounded cohort, preserved historical attempts and receipts, manual and direct gift behavior, unrelated worker state, and the next scheduled outcome. |
| Active · `EMAIL_TRANSACTIONAL_DELIVERY_ENABLED=false` | Restrict the MAIL-01 outbox release to manual email.                                | Transactional outbox lane. Direct gift delivery remains on its existing independent control and honors the Gmail emergency shutdown.                        | MAIL-01B identifies the transactional categories and flows, verifies them, and requests separate approval for any restoration.                                            | Exercise transactional flows and the direct gift path in isolation, then verify approved production scope through receipts and a natural worker cycle.                                                                                                             |
| Active · 53 historical outbox rows held               | Protect historical communications from unreviewed or stale delivery.                | Six overdue messages and 47 scheduled reminders held as their original records.                                                                             | MAIL-01B reviews dispositions against current booking state, recipients, timing, and receipts. The Coach approves any individual disposition or regeneration separately.  | Confirm original IDs, fields, attempts, and receipts. Verify approval and deduplication for any newly generated communications before delivery.                                                                                                                    |

The MAIL-01 production baseline supports Gmail-wide shutdown with `EMAIL_DELIVERY_ENABLED=false`. The previous revision's direct gift sender checks only its gift-specific delivery setting and the isolated test guard. Use a MAIL-01-compatible artifact when both direct gift delivery and the Gmail-wide shutdown must be preserved. Verify emergency controls on any proposed rollback artifact before relying on them. A provider submission already accepted can still complete. [Previous gift sender](https://github.com/coach-sudo/Studio-Portal/blob/349a0855d08d3e7bce80f0cef68967749a3f38f0/netlify/functions/_shared/gift-communication.ts) · [MAIL-01 gift sender](https://github.com/coach-sudo/Studio-Portal/blob/c14c6d7d2d97a9dbc7757358b2cf45d963af26f0/netlify/functions/_shared/gift-communication.ts)

### Invoice email restoration

The manual-first MAIL-01 rollout held transactional delivery while the studio verified Gmail and protected its historical queue. The current transactional producer is invoice email. Direct gifts, manual messages, and routine automation use separate controls.

Invoice issuance must leave delivery unapproved unless explicitly requested. Issue from Coach’D, review the current authorized payer, and approve separately. A repeated approval for the same invoice revision and recipient reuses the existing outbox outcome. For an uncertain Gmail outcome, reconcile it before approving another delivery. The payer signs in to view or download their invoice from Payments.

Before opening the transactional lane, verify that invoice email remains its only producer and there is no queued, failed, or in-progress transactional work. Keep the historical hold, manual and gift settings, broad worker hold and Gmail emergency stop in place. Verify the production recipient-review screen without approving a real invoice, confirm the historical cohort after a natural outbox cycle, and use the existing transactional hold to contain a regression. Emergency control and distinct application rollback must remain available.
