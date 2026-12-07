# MAIL-01 production acceptance

This procedure requires production release approval and a separate explicit approval for one controlled email to coach@d-a-j.com. Retain the existing queue and any unresolved delivery outcomes for individual review.

## Prepare the release

1. Confirm the production Git source and deploy, record the current Functions environment settings, and capture the current migration version. The candidate is based on production revision 349a0855d08d.
2. Take a private, read-only baseline of queued outbox IDs and row digests, excluding only the new delivery_mode field when comparing the post-migration state. Record attempt counts and provider receipts for those exact IDs. Verify that no individual or batch delivery is in progress.
3. Verify the candidate in an isolated environment. Exercise the compose command and repeat its idempotency key with a simulated provider. Check the held historical queue and one due reminder after the worker runs. The same command must return the existing record, with one claimed row, one provider submission and one successful receipt.
4. Apply only 20261207151755_manual_email_delivery_controls.sql to production. Confirm that existing rows read as held and that their previous fields and attempt records match the baseline. Take a fresh before-publish inventory of any new entries produced after the migration.
5. Leave WORKER_AUTOMATIONS_ENABLED=false. Set production Functions variables EMAIL_MANUAL_DELIVERY_ENABLED=true and EMAIL_TRANSACTIONAL_DELIVERY_ENABLED=false. The global Gmail override may remain unset. Leave NOTIFICATION_BATCHES_ENABLED, GIFT_TRANSACTIONAL_EMAIL_ENABLED, provider intake, Calendar, booking maintenance and Training autopay controls at their previous values.
6. Publish the exact approved Git candidate through the normal Netlify production build and confirm its deployed revision. Check Settings → Integrations → Gmail. It should show manual email enabled and automated email held. Run the no-send Gmail authorization check if the earlier verification needs refreshing.

## Send one approved test

1. From the production coach Inbox, open a new custom email without a student or household selected. Use only coach@d-a-j.com as recipient and a unique subject “MAIL-01 manual delivery check” followed by the UTC timestamp. Use the body “Controlled Coach’D manual delivery check.” Send once and allow the eight-second undo period to expire.
2. During the undo period confirm Queued. After Gmail accepts the message, confirm Accepted by Gmail in Delivery and sent on the outbox record.
3. Confirm the controlled inbox contains exactly one message with the unique subject. Record the one outbox ID, Gmail provider receipt and queue audit event. If the request or receipt is uncertain, reconcile the existing row and Gmail mailbox before taking another action.
4. Observe at least one five-minute worker cycle. Confirm the same historical IDs remain held and received no new attempts or receipts. Confirm that automation and batching remain paused, and compare unrelated worker settings to the before-image. Avoid forcing a run of another worker.
5. If delivery fails, preserve the row and provider evidence. If containment fails, use the previously verified deployment with automation paused or publish a deployment with EMAIL_MANUAL_DELIVERY_ENABLED=false. For a Gmail-wide stop, set EMAIL_DELIVERY_ENABLED=false and publish the control change. Requests already accepted by Gmail cannot be recalled.

Add the tested worker separation, historical hold behavior and this verification procedure to OPS-01 once production acceptance passes.
