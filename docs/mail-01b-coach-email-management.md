# MAIL-01B Coach email management

## Existing workflows

Coach Inbox has email composition, the eight-second undo, a recent-email list and a resend action for accepted manual mail. Communications settings already has a delivery queue, configurable batching and structured automation rules with timing, previews and templates. System Health shows Gmail authorization, manual availability and the automation hold. Campaigns and direct gift delivery have separate workflows.

The two delivery lists currently show different subsets of outgoing mail. The queue lacks comprehensive search, clear historical review, delivery receipts and state-specific actions. Existing delivery commands do some recipient and condition validation, but sending and scheduling use several paths. Bulk retry changes a second selection after checking the first. Rule, lesson and payment updates can touch historical outbox rows. A global worker switch still couples routine email with unrelated work.

## Implementation scope

- Extend the existing Communications delivery workspace as the Outbox. Route Inbox history links there and keep existing composition and undo. Show draft, scheduled, queued, processing, historical or Coach hold, failed before provider submission, delivery uncertain, Gmail accepted and canceled. Use concise row metadata, filters, and a detail view with safe previews and receipts.
- Add Coach-scoped, versioned transitions through the existing outbox command handler. Coordinate cancellation, holding and scheduling with claims, provider starts and batch leases. Keep receipts and the underlying business records intact. Bulk cancellation should be bounded and verified against the selected versions. Keep retry individual.
- Keep historical messages out of all future automated claims and guard their rows from ordinary producer suppression. Only explicit Coach dispositions may change pending historical rows. Check current recipient and source conditions before any supported replacement. A stale record can be canceled, or regenerated from the current source if a safe producer exists. Audit the link to the old message and reconcile its earlier receipts and batch before regenerating.
- Add studio-level category controls to Communications settings, with legacy automation rules still controlling content and timing. Enabling a category sets a forward-only cutoff for both the outbox row and the source event. Keep a separate infrastructure delivery hold and the existing Gmail emergency shutdown. Apply current recipient preferences at delivery and leave transactional, security and direct gift controls independent.
- Verify scheduled and targeted timed claims, individual and batched sends, category pauses, historical mutation protection, changed recipients, missed reminder windows and ambiguous provider acceptance. Use isolated test mail and capture the requested desktop and mobile screens in protected staging.

## Coach decisions before production activation

- Confirm which categories to activate first and which reminders and intervals the studio wants.
- Confirm the existing direct student and guardian routing for minors, including default behavior when a preference is absent and mandatory booking notices. Retain the configured policy until then.
- Approve historical dispositions, any fresh replacements, the forward-only pilot boundary, and whether batching may participate in the pilot.
- Confirm what should happen when Gmail acceptance cannot be independently reconciled. Require evidence of a non-send before exposing retry.

## Initial implementation boundary

The independent lane covers booking confirmations, lesson changes, lesson reminders, published feedback and assignments. Missing source provenance keeps a message outside that lane. A separately approved release sets the infrastructure start time. The worker requires both that start time and the studio category cutoff, so mail created while infrastructure was held stays outside the release. Financial and package category activation, account-access email and legacy gift delivery remain under existing controls pending the category decisions. Direct gift email, manual email and campaign workflows are retained. A combined email with a protected or paused member stays held until its membership can be safely reviewed. A changed lesson reminder can be regenerated as a draft for the same eligible recipient and enabled future interval. Other historical items can be reviewed and canceled while their category-specific regeneration is prepared.

The current review images use the actual Outbox component in an access-controlled loopback staging harness with synthetic records and intercepted provider and data requests. Hosted protected staging and a full previous-app and candidate compatibility rehearsal remain release gates.
