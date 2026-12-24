# Redesign progress

The [portal density review](VISUAL_ACCEPTANCE.md#portal-density-review-following-prc-011) builds on PRC-01.1 (#161, `7209c18eac4b`, locked Git deploy `6b292bc9653956a129671387`). It covers public catalog and registration hierarchy, service administration, classrooms, active work, packages, Actor identities and rule spacing. No schema, dependency, worker, authorization or integration change. The protected PR records review, checks, publication and rollback evidence.

The portal-wide modernization is complete. The owner accepted production revision `042833e3c586` as the studio-wide baseline. See the [final release record](#accepted-studio-wide-baseline) for operational follow-ups and the [visual acceptance record](VISUAL_ACCEPTANCE.md#pr-133-final-production-acceptance) for evidence.

| Work                                       | Status                                                                                                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 · Lesson History                        | [Scoped #118](https://github.com/coach-sudo/Studio-Portal/pull/118). Local matrix and required GitHub checks passed. The 10 broader failures match the original layout by test and assertion. |
| A2 · Package and payment layout            | [Scoped #119](https://github.com/coach-sudo/Studio-Portal/pull/119). The local matrix, all required GitHub checks, ephemeral browser job and artifact packaging passed.                       |
| A3 · Actor preview                         | [Scoped #120](https://github.com/coach-sudo/Studio-Portal/pull/120). The local matrix, all required GitHub checks, ephemeral browser job and artifact packaging passed.                       |
| Actor API privacy                          | Published independently on main `8a0925e`; privacy-safe production containment remains in force.                                                                                              |
| Release B · Shared foundations             | [Merged #126](https://github.com/coach-sudo/Studio-Portal/pull/126). Hosted and mobile acceptance are recorded below.                                                                         |
| Roles, connected workspaces, notifications | Follow approval of shared foundations. Use the existing route inventory and preserve delivery controls.                                                                                       |

The exact combined candidate `218b7767b3ec` passed 54 local browser cases in Chromium and WebKit, 57 finance, booking, and publication checks, and the protected Linux build. The staging health response confirmed the revision. Authenticated Student and Household staging journeys passed, and the owner confirmed the Android checklist. The physical iOS Safari check remains outstanding. See the [preview, phone checklist and screenshot evidence](VISUAL_ACCEPTANCE.md#protected-candidate-and-phone-acceptance).

The two tracked dark-mode Actor Builder Axe checks are repaired in the Release B candidate. The `Wave 5 authoring and contrast` checks at 390 and 1440 CSS px now pass in light and dark themes. Paired foreground/surface tokens fix the title, Edit tab, form controls and viewport buttons. Visual inspection also caught a clipped long private-preview title at tablet width; a scoped stacked hero and title-fit regression cover that case.

Release B extends existing tokens and components with editorial headings, warm canvas, forest navigation, paired disabled states, pending actions, wrapping record rows, and responsive Coach priorities. The 18 new role/width/browser cases and 38 existing lesson/package contracts passed together; all 16 Actor preview cases, both Actor contrast checks, 21 primitive/content/Actor tests and branding tests passed. No production changes were made from this branch. See [B evidence and limits](VISUAL_ACCEPTANCE.md#release-b-foundation-pilots).

Release A integration [#125](https://github.com/coach-sudo/Studio-Portal/pull/125) merged by rebase into main `f9fc64d10558f44e467eb096fcdc0e83a480fa5b`; its tree matches the verified combined candidate `a04aba2`. The coordinated production deploy `6b0871c359ec737f4657d524` is published and verified; automatic builds remain stopped and the published revision is locked. Its privacy function bundle matches the independent privacy release. Release B preserved that tree through its separate approval and publication. If a UI repair regresses, revert its scoped change or restore a known privacy-safe deploy. Keep the privacy and Calendar repairs in place.

## Release B · Published

[PR #126](https://github.com/coach-sudo/Studio-Portal/pull/126) passed the required verification, migrations and browser smoke checks. The owner approved the actual protected preview and mobile experience. The squash merge `73693d9ab316` matches the approved source tree.

The single production deployment `6b089767d3f364a950eac72e` is published and locked. Production health reports `73693d9ab316`, and automated builds are stopped. The Actor API function digest matches the privacy-safe Release A deployment. The previous production deploy URL returned 404 under historical deployment containment, and the staging candidate returned 401 without team sign-in. The Calendar tests passed as part of required browser CI. The preceding privacy-safe production deployment `6b0871c359ec737f4657d524` is the independent UI rollback target.

## Release C · Published

[PR #127](https://github.com/coach-sudo/Studio-Portal/pull/127) passed required CI on the approved staging tree. Production health reports `dde13dc045a6` from the single locked deployment `6b09f66dd53496de60245825`. All four approved additive migrations are present. The prior production deployment URLs remain contained. Keep the privacy-safe Release B deployment available for a UI rollback and retain the additive migrations.

Staging verified the Gmail callback, sender identity, token refresh and Vault storage with delivery held. Dedicated Gmail recovery remains inactive in production, which retains its existing legacy authorization. Release D now includes the published Release C commit in its isolated history.

On November 26, 2026, the owner reviewed and approved the visual appearance and interaction direction of the pilots at `4362852`. This approval covers unchanged pilots. Review new visuals only where later work materially changes the approved experience. Assignment access, draft recovery, device behavior and release readiness have separate technical gates.

Release C branches from the approved Release B tree. The coach lesson composer reuses the current note format and the shared overlay. The plain-text `WritingArea` serves the Actor biography and simple fields. Journal responses can switch to the shared rich editor and retain their plain-text response alongside formatted content in the existing response record. The Professional canvas adds exact lesson context, focus mode, a full-screen phone layout, explicit private save and publication review, and access to the existing resource picker.

Confirmed lesson draft saves use the existing note record. An interrupted create retries against the same note ID. Version conflicts keep the writer's text in view and require reconciliation with the current note. Draft saves leave lesson status, credits and recommendations alone. The publication review shows the intended student, lesson and attached resources before the separate confirm action.

Coach attachment flows reuse the existing authenticated file assets and the resource command. The file queue reports byte progress while transferring, reports attachment separately, and reuses the retained object when only attachment needs a retry. The existing hash and ownership scope still govern reuse. New resources attached to a note stay scoped to that note.

Assignment attachments use a private bucket with the existing studio formats and 50 MB file limit. The upload and attachment are separate. Hash reuse is scoped to the exact assignment. The student owns pending files and can remove their links before submission. An explicit assignment completion makes those files available to the authorized coach and household members with work access. Reopening preserves prior submissions. Storage rechecks the same relationship on download. Unlinking revokes access and retains the object for safe retry. Assignment files stay outside the shared Library and Actor media.

The additive `20261127211000_guard_assignment_attachment_reassignment.sql` migration keeps linked assignment files in their original student scope. A roster merge that would move such an assignment rolls back the entire transaction. Merges can still move assignments that have no linked files. Retain the guard during a UI rollback to protect existing attachments.

Private note recovery uses a separate record scoped to the authenticated coach, studio, student and note. Debounced changes have versioned write receipts. A recovery record can precede the first explicit save or hold unpublished changes to an existing live note. It expires after 30 days without a new save, and a service-only maintenance routine can prune expired rows. A live note remains readable from its published record until explicit publication. The application keeps unacknowledged changes in memory.

The core additive migrations are `20261126204459_release_c_lesson_note_recovery.sql` and `20261126204511_assignment_attachment_access.sql`. For a UI rollback, deploy the accepted Release B revision and retain the additive records and private storage policies. Review retention before any later removal. Dropping an attachment link or recovery table would discard recorded state.

TypeScript, the production-mode build, bundle gates, 67 focused tests and ten browser cases across Chromium and WebKit passed for the approved pilots. The browser cases included a loopback upload with actual multipart bytes and retry of the same uploaded asset after attachment failed. See [Release C pilot captures](VISUAL_ACCEPTANCE.md#release-c-writing-and-upload-evidence). Physical keyboard tests and real staged file authorization remain integration checks before broader use in dashboards or the full Actor Page redesign.

On November 27, the owner approved the corrected Coach editor at `ee09da34165c` and reaffirmed the Student and Household approvals. The shared editor provides semantic headings, nested lists, active formatting, keyboard navigation and a compact visual-viewport mode. Chromium and WebKit emulation verified the canvas and draft action in light and dark appearance. Separate publication review and private recovery remain in place. Physical Android Chrome and iOS Safari verification are tracked separately from visual approval.

### Gmail connection recovery

Studio Settings → Integrations → Gmail reports the latest Gmail provider acceptance and the automated delivery hold separately. The authorization check refreshes the active outbound grant, checks its reported send scope, and reads the mailbox address if an already granted scope permits that lookup. It sends no message and reads no message content. Otherwise it distinguishes the configured account from a verified account. Coach access is scoped to the deployment's configured studio.

Gmail reauthorization uses offline consent, PKCE, one-time browser-bound state, and a verified match to the configured sender. It supports the existing Google Web OAuth client or a separate client for isolated environments. The already applied `20261126223935_gmail_delivery_oauth.sql` migration stores the outbound refresh grant in Vault with service-role access. The outbound sender uses its existing grant until successful consent. A recovered grant is used only for outbound delivery in the configured studio. Calendar and Gmail inbox import continue to use their existing credentials. A stored outbound grant with mismatched configuration fails closed for that studio.

For production recovery, confirm the sender from the authorization check or existing sender records. On the existing Google OAuth Web client, add `https://portal.d-a-j.com/api/v2/gmail/oauth/callback` to Authorized redirect URIs if absent. Retain the current Calendar URI. Set the server-side `GOOGLE_GMAIL_OAUTH_CLIENT_MODE=legacy`, `GOOGLE_GMAIL_OAUTH_REDIRECT_URI`, and `GOOGLE_GMAIL_ACCOUNT_EMAIL`. Opt-in uses the existing OAuth client ID and secret. Isolated deployments can continue using their dedicated Gmail configuration. Enable the recovery path separately from a consent run. A later consent run requires a delivery hold and leaves it in place. Preferences and queue state are unaffected.

Before new consent, disabling the Gmail callback preserves the working legacy sender. After consent with the reused client, retain the recovery build and Vault access until a rollback can verify which sender grant will be selected. Keep delivery held during any grant switch. Avoid Google grant revocation on the shared client because it can affect Calendar or inbox access. No migration rollback is needed.

The existing production Google Web client now accepts both exact callbacks. [PR #130](https://github.com/coach-sudo/Studio-Portal/pull/130) is live at `a69c436683d6` on locked deploy `6b0fca777d2a42ce1583ece2`. Google verified send access and confirmed the mailbox matches the configured recovery account. The original grant remains active and no email or consent was requested during the check.

## Release F · Smart Notification Batching

Release F uses the existing outbox for immediate and batched email. It groups authorized notifications by studio, learner, recipient identity and mailbox, starts the window on the first qualifying event, and replaces superseded scheduling updates for the same occurrence and participation. Receipt, account access, reminder, and urgent schedule intents retain their immediate delivery path. No production dispatch changes are active.

- Start a configurable collection window with the first qualifying event. Default to 15 minutes.
- Consolidate compatible emails for bookings, cancellations, rescheduling, assignments, shared materials, published feedback, and other qualifying events.
- Use singular or plural subjects and content with relevant record details.
- Group only within the correct recipient, student, studio, and permission boundaries. Offer household consolidation only where explicitly authorized.
- Reconcile contradictory or superseded events before delivery.
- Deliver urgent schedule changes, security alerts, payment receipts, and other time-sensitive transactional notices immediately.
- Use the existing outbox for durable batching, safe retries, concurrency control, and duplicate prevention.
- Provide batching preferences and delivery queue visibility in Studio Settings → Communications.
- Continue delivering prompt in-app notifications independently of email batching.

Atomic collection and lease claims preserve the first event’s deadline and fence each authorized record before Gmail submission. Preflight and explicit rate-limit rejections can retry. An interrupted or ambiguous provider request stays held for review. The existing delivery hold remains authoritative. Batching and household consolidation are off by default. Household consolidation requires both studio opt-in and a verified contact identity with the current permission for each learner and event. Urgent changes bypass collection if either affected start time is within an hour of the collection deadline or prior timing is unavailable.

Communications shows queue activity and batching preferences together. The notification bell keeps unread updates and filtered history separate and refreshes independently of email. The shared layout uses the lookbook’s warm surfaces, gold selection marker, and compact record rows. [Singular email](evidence/f/single-update.html) · [Consolidated email](evidence/f/consolidated-updates.html)

Production rollout requires approval for the additive migration, published code, and `NOTIFICATION_BATCHES_ENABLED` worker setting. Enable the worker only after verifying the configured delivery hold and the opt-in settings. For rollback, disable batching collection and let unfenced batches split back to legacy single emails under the existing hold. Keep provider-fenced records and delivery evidence intact until outcomes are verified.

## Release D · Dashboard compositions

On December 1, 2026, the owner completed review of protected staging revision `310b022932cd` and approved its visual direction and functionality. The approval covers Coach Today, Training Home, Family Hub, the Actor workspace and publishing index, and the public portfolio. Device-specific evidence and the technical release gates are tracked separately.

The owner confirmed that review on a physical Android phone. Physical iOS Safari remains unverified. The desktop WebKit keyboard flow passed three consecutive checks after the test began verifying the active option before opening the exact student record. The release candidate updates React Router from 7.18.2 to the security-patched 7.18.5 and retains the accepted application presentation.

The owner's Android captures identified gaps in the December 1 candidate. The mobile Coach masthead lacked the studio identity, the preparation label broke within a word, the next lesson's payment coverage read like part of a contradictory readiness badge, and the empty schedule used a full card. The correction restores the branded header, keeps preparation labels intact, puts the lesson and note actions on one row where they fit, and gives an empty day a compact timeline state. The expanded queue uses flat, browsable sections. Training Home consolidates its header actions, and Family Hub gives the learner filter and next exact lesson a visual anchor.

The December 1 reconstruction makes the upcoming lesson the Coach focal point, uses connected timeline markers for schedule rows, and limits the home view to the three approved regions. Training Home separates rehearsal tasks, resource types and published feedback. Family Hub uses the same authorized timeline for the household and a selected learner, with work and payment actions attached to their learner context.

The owner reviewed and rejected the first Release D visual candidate. The revised Coach composition pairs a learner-led featured lesson and actionable preparation with the schedule, then limits the attention area to three priorities. Notes in Up Next resolve against the exact learner and lesson plus the signed-in coach's recovery state. The Student view features the next lesson, current material and one published feedback excerpt. The Family Hub separates the learner filter, schedule, responsibilities and permission-gated links. Real authorized profile photos occupy the featured portrait space when available. The application uses initials when a photo is absent.

The Coach dashboard uses three areas from the Adaptive Command Center direction. Up Next carries the exact lesson, prep and financial context. Today's Schedule retains lesson actions. Needs Attention displays up to three prioritized entries and links to the underlying queues.

Training Home groups the next lesson, active practice, assigned resources, published feedback and permission-aware payment actions. Family Hub combines authorized schedules and work across learners. It reuses learner-scoped reads, hides restricted actions and omits the learner filter for single-student households.

Synthetic captures show all three dashboards at 390, 768 and 1440 CSS pixels. The mobile navigation remains fixed while the content scrolls. Hosted acceptance verified household permissions. The owner confirmed physical Android acceptance. [Dashboard evidence](evidence/d-dashboards/)

## Release D · Actor Page Builder

The initial comparison missed the Coach publishing index and the hosted fixture's missing portrait. The v4 audit now includes the publishing index and Coach actor workspace. The index separates the live revision from the edit draft and gives review, live view, and workspace navigation distinct positions. The staging fixture formerly pointed to an older protected deploy that required sign-in for the image. Its generated portrait is now approved storage-backed media in a new synthetic published revision. The synthetic student's profile photo uses a separate private object. Existing published and draft text were preserved.

The December 1 candidate gives Build, Preview and Review a full-viewport workspace using the existing focus and close behavior. Selected sections retain draft content across stages. The public portfolio keeps the existing portrait and editorial treatment, with a single discreet studio attribution in the footer. The owner accepted this direction in the revised candidate.

The revised Build stage gives the six workspaces distinct entry points and a private draft portrait summary. The selected workspace, section index and private preview sit alongside one another where width allows. Preview and Review retain their own actions. The public portfolio gives the biography a featured position only when the actor chooses it first, and displays credits in separate text rows.

The Actor Builder moves through Build, Preview and Review. Build groups identity and headshot, biography, credits, media and résumé, appearance and contact visibility into six focused editors. The private preview keeps unsaved edits in context and has a visible return to Build. Review keeps draft saving and submission explicit. The builder reuses the released overlay, current writing area, and Actor media picker.

The additive `20261126204952_actor_explicit_review_intents.sql` migration separates Request changes from Unpublish. A request for changes retains the current public revision and its approved media. Unpublish explicitly removes visibility. The legacy operation keeps its prior behavior for older clients. The existing anonymous response and historical deployment containment carry through.

Synthetic browser captures at 390, 768 and 1440 CSS pixels use the actual builder. The permission and review pgTAP matrix passed against the isolated migration. The final hosted candidate passed and the owner completed physical Android review. [Actor evidence](evidence/d-actor/)

The integrated D worktree combines the dashboards and Actor Builder on the reviewed Release C candidate. The public portfolio adds a forest studio header, links to available sections, compact editorial headings, and a portrait-first phone layout from the v4 references. The page retains the actor's selected layout and section order. The references use illustrative credits and media. The portal renders the actor's existing published text and approved media. Browser evidence uses a synthetic portrait. [Public portfolio evidence](evidence/d-actor/)

## Release D · Production acceptance

The owner accepted revision `310b022932cd` on a physical Android phone. The verified production revision `85a1e94d37b9` is live in one locked deployment, `6b0f5273c10f034045a41c19`. The squash merge matches [PR #128](https://github.com/coach-sudo/Studio-Portal/pull/128). Required CI passed 64 deployed browser checks and 20 Calendar focus repetitions. The Actor review migration is applied, anonymous review remains denied, and the four Release C migrations are present. The prior B and C deploy URLs return 404, and Google and delivery configuration matches its pre-release snapshot. Live Coach Today, Actor publishing, and Calendar rendered in a signed-in session. Physical iOS Safari testing remains outstanding.

## Release E · Connected workspaces

Use the accepted Release D compositions as the benchmark for the remaining routes. Each workspace should establish a clear primary action, readable record hierarchy, explicit learner or access context, and responsive secondary actions. Carry forward the same exact-record navigation, overlay behavior, and permission checks on phone, tablet, and desktop. Use v3.1 for the visual compositions and v4.0 for touch, focus, state, and wrapping behavior.

The first slice is the Coach Materials workspace. It moves Add material into the shared page header, gives search and filtering dedicated space, and presents continuous library rows with explicit access labels. The existing resource results, collection and classification tools, upload, assignment, and exact-record detail flows remain in use. This slice is isolated from production. Continue with the existing Materials, Assignments, Calendar, Payments, Messages, and Settings roadmap. Smart Notification Batching remains in Release F.

The first slice passed local Chromium and WebKit checks at 390, 768, and 1440 CSS pixels. Search and access filters survive opening an exact resource and returning. The Add material drawer remains accessible from the header. The build stayed within the existing bundle failure limits.

Release E connects the workspaces on the Release D production ancestry. A single-recipient library assignment returns its existing resource-link ID, and the coach can reopen that exact assignment. Calendar appointment links carry the appointment as the return target. Student lesson links open the exact assignment, payment, or private Inbox thread for that learner. A selected assignment remains scoped to the existing student authorization, and completed responses stay read-only. Payment settings opens the existing billing controls directly. My Settings is separate from Studio Settings and keeps unsaved fields in the active form when navigating between its sections.

The Materials catalog continues to use server-side search and pagination, multi-select classifications, existing resource references, and optional library inclusion. Assignment responses and attachments use the Release C controls. Lesson notes keep the existing professional editor and authorized draft recovery. The Release E changes add no schema or provider configuration.

The protected preview serves `addaac81d3df` and requires Netlify team sign-in followed by the existing synthetic Coach, Student, or Household login. The staged rehearsal, linked journal, original library resources, and private conversation support a single review session. Hosted checks verified Coach search and exact resource return, Calendar appointment return, Student lesson and Inbox continuity, and read-only Household work scoped to the selected learner. [Protected preview](https://release-e-review--coachd-staging.netlify.app/login)

The owner approved Release E after hosted acceptance. Required CI passed on `7308902e733d`, including 64 deployed browser checks and 20 Calendar focus repetitions. Production serves the matching tree at `94a6b22d989c` on locked deploy `6b0fc2865c42d9f5a10c0921`. The public Actor function digest matches Release D, the older deployment remains contained, and seven provider and delivery settings match their pre-release snapshot. The live Gmail authorization check refreshed successfully without sending a message.

Local visual evidence uses the actual app with synthetic fixtures. [Desktop Materials](evidence/e/materials-desktop.png) · [Desktop Calendar](evidence/e/calendar-desktop.png) · [Tablet billing settings](evidence/e/payment-settings-tablet.png) · [Phone assignment](evidence/e/assignment-phone.png)

## Lookbook fidelity · Integrated review

The pass starts from published Release F at `aa56579a72ce`. It carries the accepted studio navigation and warm editorial hierarchy through Coach workspaces, with compact page introductions and a consistent tool header. The Coach dashboard keeps its three regions. Training Home opens the exact current script and Family Hub identifies each learner within their authorized records.

The Materials catalog keeps its search, taxonomy, pagination, canonical resource and permission contracts. Search and removable filters now sit together. Selecting a title keeps the resource beside results at wide widths and gives it a focused view at narrower widths. The existing exact resource reader remains available. Thumbnails are represented by file-type illustrations where the catalog has no authorized preview source.

Studio Settings brings the selected category forward. Communications exposes batching preferences before queue rows and keeps authorization and delivery-hold indicators separate. Notification categories use existing activity data, and history identifies its recent coverage. The approved email designs and delivery logic are outside the presentation pass.

The Calendar appointment drawer places exact actions with the appointment facts. Student assignments keep lesson context beside the response. The Actor Builder labels the private preview and the draft and live states separately. The public portfolio retains published media authorization and section order.

[Comparison and device checklist](VISUAL_ACCEPTANCE.md#lookbook-fidelity-pass)

## Portal-wide visual reconciliation

The correction starts from production 581d91d7e11a. The retained audited v3.1 and v4 archives remain the source references. This pass changes workspace presentation and contextual imagery. The existing authorization, writing, bookings, finance, delivery and publication paths still own their data and actions.

The Coach account toolbar uses an account icon. The compact, named sidebar identity can still show the coach photo. A learner’s record uses only that learner’s authorized profile photo. Actor review uses the selected Actor asset. Public portfolios use published media and collapse to an editorial text layout when the headshot is missing or fails to load.

See [coverage and design evidence](VISUAL_ACCEPTANCE.md#portal-wide-reconciliation). Owner review of the integrated corrective candidate remains pending.

## Integrated visual acceptance reset

The owner declined the integrated protected preview at `1efa12fd81c6` and reset approval for PR #133. Prior release approvals preserve the accepted functionality and writing interactions. The renewed candidate is for protected staging review. Production publication requires separate explicit approval.

The correction uses a shared portrait-free toolbar, distinct feature, directory, ledger, conversation and settings compositions, and learner-specific actions. The [route and evidence register](VISUAL_ACCEPTANCE.md#portal-wide-reconciliation) records remaining gaps on staged Finance, booking, tokens and device inspection.

### PR #133 interaction acceptance

The owner identified four interaction defects during device review of `7b04104c0513`. Exact Coach Today notes now dismiss through the same URL update from the footer, header, Escape, or backdrop. Writing uses the italic font face and permits italic synthesis in writing and note content when a face is unavailable. Coach Actor review keeps confirmation outside the scrolling preview and shows version conflicts and save errors in the review. The session gate defers role lookups until the auth callback completes, ignores superseded checks, and offers a retry at the same URL when access verification is temporarily unavailable. Physical Request Desktop Site and Netlify perimeter continuity still require a device check.

The disposable local acceptance database replayed all 110 migration versions recorded in production with no production data or credentials. All 1,029 database assertions passed, including shared-credit reservation and settlement, booking replay, and populated Finance. The existing staging database is retained for recovery. Its earlier ledger and access policies make the proposed three-migration replay unsafe.

Use the shared protected preview for interaction checks. For hosted Finance, select a separate synthetic Supabase project or a data-free temporary branch built from the verified migration chain once compute is approved. Use only that database’s project-scoped URL and keys on a dedicated protected preview, verify the build and server function both target its project reference, and keep worker and provider credentials absent. Return to the existing protected preview to roll back environment selection, and retire the isolated branch after acceptance. The current Stripe credential’s mode needs confirmation before a fresh hosted checkout.

### Accepted studio-wide baseline

The owner approved the visual and functional experience at `87adeff8a840` and confirmed physical-device acceptance. The confirmation for this revision did not name device models or browsers. Chromium and WebKit verification is recorded separately as automated evidence. The accepted tree merged in PR #133 as `042833e3c586`.

Production serves `042833e3c586` from locked Netlify deployment `6b11c01e4da0cb4b526c6937`. The previous privacy-safe deploy `6b10b95420298a04ff632c4e` is the application rollback target. Automatic builds are stopped and the Git-only production policy remains enforced. The production migration count, outbound settings and queued delivery counts matched before and after publication. The temporary acceptance previews and database were retired after verification.

### Operational follow-ups

- **Stripe sandbox.** Journey 08 passed a Stripe Checkout handoff using the restricted test key in ephemeral CI. The shared staging credential is masked. Confirm its sandbox provenance before a fresh hosted handoff. That verification was independent of PR #133 publication.
- **Notification delivery.** Existing holds and batching preferences were preserved. The release readback recorded 47 queued emails, matching the pre-release count. That number is a release snapshot. Worker activation or release of held messages requires separate authorization.
- **Shared staging drift.** The shared database retains an older credit ledger with `used_by_student_id` and `settles_entry_id`, different credit policies and triggers, and missing production prerequisites including `lessons.direct_checkout_id`. It also lacks `covered_student_id` and both Finance reporting functions. Leave that database available for recovery. Use a data-free environment for production-parity checks.

### Reproducing synthetic migration parity

For Finance parity, compare migration version lists and storage and credit ledger policies with production using read-only queries. Create a data-free branch, prove the target by its new project reference, then replay the exact migration directory from the accepted revision in a clean environment. Use a verified disposable target if the initial branch has schema drift despite matching migration records. Run the database and concurrency suites before exposing the branch through a protected preview. Seed synthetic Auth identities, Coach membership, learner and Household links, an upcoming lesson, a published note, private Actor drafts, a package ledger, a payment, a refund, and a partially paid overdue invoice. Scope browser and server keys to the disposable project. Keep provider credentials absent and workers disabled. Verify populated Finance and direct deny cases, then disconnect the preview and retire the branch. The PR #133 rehearsal passed 1,029 assertions against all 110 production migrations.

## PRC-01 · Published

[PR #160](https://github.com/coach-sudo/Studio-Portal/pull/160) passed protected review and merged as `c2813d5d460c8b36f08fea33621c896b2a29212f`. The reviewed and merged trees matched (`8bae7d9163616fe1943ac32c11cc1e45e3dc36cf`). Git deployment `6b28a1de2038b3ca6202078c` was published and locked on December 20, 2026 (Eastern).

Application-only work based on #158. No migration, package, worker, hold, signing or scheduling changes. The release record retains the verification and rollback evidence.

The configured build reduced entry CSS from 24,708 to 21,775 gzip bytes. Entry JS changed from 101,658 to 101,820. Rich writing remains near the regular chunk limit at 129,016. Retain the immediately usable learner journal and the separate PDF budgets. In matched query-v2 Chromium fixtures the coach record requested 848,877 JS bytes before editing, down from 1,301,569. These are local asset sizes, not compressed network transfers. The editor now incurs a first-open import. See [visual checks](VISUAL_ACCEPTANCE.md#prc-01-synthetic-comparison).

## PRC-01.1 · Consolidation

At #160 a denied storage read could prevent booking from rendering. A denied reward removal could replace an accepted result with a client error. Isolated fault injection demonstrated both paths. No production incident or duplicate payment was established. The catalog now retains active input in memory, treats tab storage as optional and keeps the response authoritative. A fresh document cannot recover edits if the browser refused persistence.

Student and household shells now show the authorized studio. Public navigation around Terms uses a neutral fallback while the existing operator’s document remains unchanged. Independent studios still need their own approved legal text and acceptance mapping before offering their own terms. Keep the existing public introduction compatibility path until persistence is separately established.

The [visual comparison](VISUAL_ACCEPTANCE.md#prc-011-synthetic-comparison) covers receipts, material choices and branding. Readiness results now separate the historical heading or catalog milestone from task controls, same-session Back and first editable note focus. Keep eager learner journaling and deferred coach editing. No change to dependencies, data, schedules, permissions or payment rules. Use the protected PR for the approved tree, release and rollback evidence.
