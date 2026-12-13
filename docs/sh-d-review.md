# SH-D · Final coach review

Use only synthetic staging accounts. Do not send email or complete a provider payment.

1. **Start a coaching day.** From Today open the featured student and return. Open the lesson, review preparation and billing, then open the student’s work, feedback and materials. Check that each action stays with the right learner.
2. **Follow a family.** Open Named Household. Use a learner’s Lessons, Billing and Account shortcuts, then return. Compare the payer and access settings for the other learner without changing either.
3. **Correct an invoice.** In Taylor Chen’s Billing open E2E-SHD-101. Edit the service amount or due date, review and save a synthetic correction. Verify the same number, old amount in Correction history, and no automatic email. Check that linked or settled items are protected.
4. **Review as a student.** Find the schedule and feedback from Home. Check Payments, the amount due and original currency. Use Settings → Payment settings to review future billing details. Verify an older invoice keeps its original details.
5. **Switch learners.** From guardian Payments switch between Riley and Jordan. Check each learner’s invoices and household breakdown. Switch from a lesson to the other learner’s schedule. Personal display preferences stay with the account.
6. **Review as a payer.** Open Avery’s invoice from Family Hub. Confirm the payment currency and check billing details. Scheduling and training should remain absent. Try a phone and keyboard, including closing a dialog and returning to the starting record.

## Release boundary

Production baseline d3b8f4cf6f66e697b5e7a235342136959415b323, locked deploy 6b1e3594b726421dab02b28c. No dependency, worker, automation, provider or notification configuration changes. Two compatible expansions add private future billing details, a snapshot on issuance, and a coach-only invoice correction operation. No backfill. Apply 20261213071000 before 20261213072000 and verify grants and the refreshed schema before switching applications. Existing invoice and payment readers use the same tables, totals and version contracts. Roll back to the locked artifact with both expansions retained. Earlier clients cannot show private address snapshots or edit corrections. If an invoice differs from its history or a delivery is uncertain, pause the affected action and reconcile before retrying.

Record exact candidate, protected deployment, required verify, migrations and smoke results and independent review on the pull request. Final coach approval and separate production authorization are required. [Operations guide](sh-d-operations.md)
