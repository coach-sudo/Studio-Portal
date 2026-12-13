# SH-D · Final coach review

Use only synthetic staging accounts. Do not send email or complete a provider payment.

1. **Start a coaching day.** From Today open the featured student and return. Open the lesson, review preparation and billing, then open the student’s work, feedback and materials. Check that each action stays with the right learner.
2. **Follow a family.** Open Named Household. Use a learner’s Lessons, Billing and Account shortcuts, then return. Compare the payer and access settings for the other learner without changing either.
3. **Correct an invoice.** In Taylor Chen’s Billing open E2E-SHD-101. Edit the service amount or due date, review and save a synthetic correction. Verify the same number, old amount in Correction history, and no automatic email. Check that linked or settled items are protected.
4. **Review as a student.** Find the schedule and feedback from Home. Check Payments, the amount due and original currency. Use Settings → Payment settings to review future billing details. Verify an older invoice keeps its original details.
5. **Switch learners.** From guardian Payments switch between Riley and Jordan. Check each learner’s invoices and household breakdown. Switch from a lesson to the other learner’s schedule. In Settings → Preferences, select **Original amounts only** to disable estimates. Choose a currency to restore them. Personal display preferences stay with the account.
6. **Review as a payer.** Open Avery’s invoice from Family Hub. Confirm the payment currency and check billing details. Scheduling and training should remain absent. Try a phone and keyboard, including closing a dialog and returning to the starting record.

## Cross-release checks

Use the production SH-C2c baseline and the current pull request’s verification, database and browser jobs for the checks below. Keep the coach walkthrough above short. Use fictional records only.

| Scope  | What must still work                                                                                                                          | Evidence to check                                                                                                                                        |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SH-0   | Removal and merge preserve sibling lessons, private content, history and access boundaries                                                    | `supabase/tests/sh_0_targeted_safety.sql`, occurrence safety and workspace tests                                                                         |
| SH-A   | Exact learner, section, related household and return path survive edits                                                                       | `student-household-workspaces.spec.ts`, workspace and keyboard suites                                                                                    |
| SH-B   | Explicit dated membership, one active household, no implicit grants, learner-specific revocation and unrelated account denial                 | `sh_b_households.sql`, `sh-b-household-administration.spec.ts`, deployed authorization checks                                                            |
| SH-C1  | Scoped multi-currency balances, partial payments, credits, receipts and invoice-first Payments with only the next eligible lesson as fallback | `sh-c1-billing.spec.ts`, `sh-c1-coach-billing-review.spec.ts`, invoice and credit journeys                                                               |
| SH-C2a | Eligible catalog and quote, consent before Checkout, exact accepted terms and issuance on replay                                              | `sh-c2a-package-purchase.spec.ts`, `sh_c2a_purchase_acceptance.sql`, package purchase tests                                                              |
| SH-C2b | Private package terms, coverage before and after settlement, manual adjustments, automatic use and recovery                                   | All three `sh_c2b_*.sql` fixtures, coverage and credit lifecycle checks                                                                                  |
| SH-C2c | Scheduled-date rates, historical prices, original charge, optional dated estimates and fallback                                               | `sh_c2c_pricing_arrangements.sql`, pricing, currency and booking suites                                                                                  |
| SH-D   | Lesson, student, household, coaching work, role switching, payments, payer details, corrections and original document access                  | Connected coaching, deployed browser suite, `connected-experience.test.ts`, `sh_d_invoice_controls.sql`, signed synthetic walkthrough and rollback reads |

Use the same provider contracts and existing evidence for unchanged live integrations. Retain the original currency, accepted package commitments and delivery records. An invoice edit never authorizes a charge or email. The only new payer edits are the verified payer’s future billing name and address per learner. Recipient changes still require studio review.

Record physical iOS and Android, assistive technology, keyboard and enlarged-text results separately. Browser emulation and automated accessibility checks do not certify device behavior or full screen-reader usability. SH-C3 is deferred.

## Release boundary

Production baseline d3b8f4cf6f66e697b5e7a235342136959415b323, locked deploy 6b1e3594b726421dab02b28c. No dependency, worker, automation, provider or notification configuration changes. Two compatible expansions add private future billing details, a snapshot on issuance, and a coach-only invoice correction operation. No backfill. Apply 20261213071000 before 20261213072000 and verify grants and the refreshed schema before switching applications. Existing invoice and payment readers use the same tables, totals and version contracts. Roll back to the locked artifact with both expansions retained. Earlier clients cannot show private address snapshots or edit corrections. If an invoice differs from its history or a delivery is uncertain, pause the affected action and reconcile before retrying.

Record exact candidate, protected deployment, required verify, migrations and smoke results and independent review on the pull request. Final coach approval and separate production authorization are required. [Operations guide](sh-d-operations.md)
