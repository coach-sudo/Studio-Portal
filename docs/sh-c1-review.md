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

SH-C2b must also verify that voiding or failed payment releases pending coverage and that recovery of existing invoices requires the coach to approve the exact eligible lessons. Keep **My packages** and **Buy packages** distinct when unifying package details, usage, credits, and payments.

### SH-C2c-2 — Preferred currency and localized financial presentation

- **Studio base currency.** Studio Settings already provides a default for future transactions. Use it as the default for applicable pricing and studio-wide reports, with a documented reporting date for each conversion. Existing service, invoice, payment and package currency codes remain explicit.
- **Individual display currency.** Provide an account-scoped Settings preference for coaches, independent students, guardians and authorized payers. A guardian’s display preference follows their account when switching learners and preserves each learner’s financial permissions. Use studio currency as the fallback. Amounts rendered in a preferred currency are estimates and show their source date where relevant.
- **Original currency.** Keep the issued invoice, accepted quote, payment, refund and ledger amounts authoritative in their original currencies. Retain the actual payable amount beside any converted display amount at review and settlement. Preserve SH-C1’s separate totals by original currency and clearly identify converted reporting totals.
- **Rate and precision decisions.** Choose a documented rate source, freshness threshold, unavailable-rate fallback and reproducible historical reporting date. Define conversion precision and currency-specific rounding, including refunds and currencies with different minor units. Preserve the original view when an appropriate rate is unavailable.
- **Current dependencies.** The portal currently formats amounts in their recorded currencies. It has no user-level currency preference or shared FX conversion store. Stripe accepts the explicit price currency supplied by the existing payment workflows. Charging in a preferred currency, provider-localized prices, and FX pricing rules require separate approval.
- **SH-D acceptance.** Verify consistent preferred-currency presentation across coach and portal workspaces, learner switching, invoices, packages, credits, payments, refunds, and mobile. Confirm original currencies, access rules, historical reports and payable amounts remain clear throughout.

### SH-D — Billing contact self-service

Keep the existing profile contact update and authorized Stripe payment-method links discoverable. Review prospective billing name, address and recipient self-service as a separate product decision. Specify whose information may be edited and how edits affect future invoice recipient selection. Preserve issued invoice snapshots, payer responsibility and login identity.

### Mandatory SH-C2b gate for actionable credit reconciliation

When a credit account or package requires review, surface each independent reason and identify the affected package, invoice, reservation, or lesson. Keep package details, credit history, and reconciliation evidence available for inspection when financial actions are restricted. Present a direct link to the authorized review workflow from the status that blocks coverage. If there is no safe coach action, explain the blocker and provide a studio support handoff with record references.

Keep viewing evidence separate from financial corrections. Before confirmation, show which lessons and package will change, the effect on available, reserved, and consumed credits, and any existing payment or invoice conflicts. Revalidate the reviewed inputs before the canonical command commits. Preserve receipts, ledger history, authorization, and an auditable reason for the change. Refresh the package, account, lesson, invoice, and payment views after success.

Reproduce an isolated pre-SH-C2b purchase. Schedule nine payable lessons, issue an eleven-credit package invoice without pending coverage, then settle it once. Use a fixture where both mixed automatic preferences and unrelated historical ledger findings require review. Confirm all eleven new credits exist and no affected lesson is covered prematurely. Open the credit account, verify each blocker explains what requires attention, and use the authorized workflow to review the exact package and eligible lessons. Confirm canonical reservations for the nine selected lessons, two available credits on the purchased package, one issuance, one settlement, and zero independently payable covered lesson obligations. Preserve the original invoice, payments, and historical ledger entries. Repeating confirmation must preserve those results.

Test mixed preferences independently from ledger defects. Test inaccessible or unverified legacy terms, competing reservations, issued lesson invoices, pending payments, partial package settlement, expiry at or before the lesson, and finance-only versus unauthorized payer access. Apply automatic recovery only when canonical evidence identifies a unique safe association. Require explicit coach review whenever terms, ownership, payment, or lesson associations are ambiguous. A separate valid paid lot may be considered for scoped recovery only after proving that its ownership, issuance, accepted terms, and selected lessons are independent of unresolved history. A historical correction requires source evidence and its own reviewed authorization.

A passing recovery test for existing paid packages is required to complete SH-C2b. Passing tests that demonstrate the current safeguards or show the review screen do not establish that recovery works.

The [SQL recovery fixture](../supabase/tests/sh_c2b_paid_package_recovery.sql) reproduces the historical block, verifies the reviewed recovery, and checks the clean control. It covers invoice settlement replay, partial payment without issuance, mixed preferences, ambiguous legacy corrections, pending lesson payment, expiry, competing reservations, and unrelated identity denial. Run it only in an isolated database. Protected browser acceptance remains required.

In the protected coach review, start with eight upcoming lessons selected. Open **Review past lessons** and confirm the exact lesson only if the purchase was intended to cover it. A past lesson still marked scheduled gets a reservation. A past lesson already recorded as completed uses one credit immediately. Check that the ninth selection leaves two credits available and keeps the recorded lesson and participant status. Verify that the command rejects a past lesson without explicit confirmation and rechecks payment and credit conflicts before writing.

## Modernization finish line

Complete SH-C2a technical release acceptance and seek separate publication authorization. Within SH-C2b, review and release the scoped paid-package recovery first, then finish automatic coverage, contextual purchases, and unified credit administration. Keep ordinary package actions together and use an account-level automatic-use preference for future changes where existing behavior permits. Resolve mixed preferences through explicit coach review. Preserve intentional historical choices until a coach makes a new decision.

SH-C2c completes individualized and grandfathered lesson pricing and SH-C2c-2 preferred currency presentation. Locale-aware display preserves original transaction currencies. Charging policy and material pricing decisions retain their approval gates. SH-D completes navigation, portal consistency, mobile efficiency, accessibility, approved billing contact self-service, and end-to-end operational acceptance. SH-C3 is deferred. After SH-D, freeze feature expansion and maintain actual reliability, security, provider compatibility, and operational defects.

The final acceptance walks through student and household setup, permissions, packages and invoices, payment and coverage, credit adjustments, pricing and currency, integrated scheduling and delivery, and the authorized portal experience. Retain a concise operations runbook for genuine financial exceptions and integration recovery.
