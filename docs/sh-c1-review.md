# SH-C1 billing review

Start with the exact protected Netlify deployment linked in the pull request. Sign in to Netlify with team access, then use the synthetic portal accounts provided privately.

- **Coach.** Open Students, Households, Named Household, then Billing. Compare Jordan and Riley. Filter to Riley and EUR, open Household payment history, and open the refund entry. Return to the household. Choose Prepare invoice for Jordan and cancel after confirming the learner and payer.
- **Coach, learner detail.** Open Jordan’s Billing workspace. Check the partially paid invoice, its remaining amount, the payment history entry, and the shared package. Open Manage credits to review the existing package details. The Grant package credits confirmation explains when credits become available.
- **Independent student.** Sign in as Taylor and open Payments. Check the account credit and open invoice `SHC1-103`. Review payment history and invoice details.
- **Guardian.** Sign in as the Morgan guardian and open Payments. Compare the two learners, keep currencies separate, filter history, and switch to Riley’s exact Payments page. Review the shared and expired package details.
- **Separate payer.** Sign in as the authorized payer for Avery. Open Payments and invoice `SHC1-104`. Review the finance-only view, including the absence of learning and scheduling links.
- **Phone.** Repeat the household filter and invoice navigation at a narrow width or increased text size.

The staging workspace has provider delivery disabled. Review or cancel financial dialogs in staging. Household totals represent the learners shown when the member list spans multiple pages. A balance marked for review is excluded from a confirmed household total.

SH-C1 uses the existing invoice, payment, finance summary and credit contracts. Pricing changes and new package sales workflows belong to later releases.

## Focused coach re-review

1. In household Billing, identify each currency in the amount due. Filter to one learner and check that the total label changes. A paginated list labels the amount as covering the learners shown.
2. Open Jordan’s Billing at phone width. Find the amount due, overdue invoice, payer, available credits, and payment actions without opening a disclosure.
3. Scan a refund and an overdue invoice. Each row identifies the transaction or status and displays the currency code.
4. Open Payment history under Payment activity, then open a billing tool. Check that the collapsed rows are easy to scan and that their controls remain reachable.

## Acceptance carried into later releases

| Release | Design acceptance                                                                                                                                                                                          |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SH-C2a  | Review a cohesive catalog with compact offering administration and approachable management workflows.                                                                                                      |
| SH-C2b  | Review contextual package creation and management. Bring package details, usage, credits, and payment history together and replace fragmented administration where appropriate.                            |
| SH-C2c  | Review cohesive student pricing and financial arrangements. Keep advanced pricing configuration separate from routine billing actions.                                                                     |
| SH-C3   | Evaluate any proposed financial or redemption expansion through the roadmap’s separate policy approval.                                                                                                    |
| SH-D    | Review hierarchy and terminology across the coach, student, guardian, and payer workspaces. Assess mobile efficiency and reduce repeated cards, oversized sections, excess copy, and redundant navigation. |

### Mandatory SH-C2b gate for pending lesson coverage

Reproduce the reported case with nine future payable lessons and an eleven-credit Buy 10, Get 1 Free package. Review and confirm the exact nine lessons and the single pending package amount that will cover them. Verify the nine amounts are excluded from the ordinary payable total exactly once while coverage is pending and that no spendable credits exist yet. Settle the package and verify eleven credits are issued once, nine are reserved for the confirmed lessons, and two remain unassigned. Verify failures and cancellation unwind pending coverage without rewriting financial history.

The SH-C2a investigation found an open package-only invoice and nine upcoming lessons without invoice links. The invoice records the package purchase. It has no stored allocation of these lessons. An early balance adjustment would infer financial intent from coincident records. SH-C2b must supply explicit, reviewed pending coverage.
