# SH-C2a package catalog review

Use the protected staging deployment and the synthetic accounts shared through the established private staging account process.

## Focused portal re-review

1. As the independent student, open Payments and select **Buy packages**. Find **Buy 10, Get 1 Free** and confirm the total and currency, eleven credits, price per lesson, lesson length and expiry. Choose **Buy package** to review the terms, then cancel.
2. As the guardian, switch to Riley and review the package. Confirm Riley is named as the learner. Switch to Jordan and check that the existing financial view still opens and the purchase action is absent.
3. As Avery’s separate payer, open Payments and review a package for Avery. Open **My packages** to see the assigned package and its credit balance. Scheduling and training remain outside this account’s permissions.
4. Open **Payment settings**, then **Edit your contact details**. The existing profile form edits your own contact email. For a billing address or invoice recipient change, contact the studio. Payment methods use the existing secure Stripe links when configured. Repeat the purchase review at phone width.

Checkout is unavailable on the protected review build until isolated Stripe credentials are configured. The offer and review terms remain visible.

## Prior coach catalog acceptance

Open Finance → Packages with the synthetic coach login. The coach catalog was accepted before the portal re-review.

1. Find Buy 10, Get 1 Free. Check its eleven credits, total and currency, effective rate, eligibility and expiry. Compare public, private and archived rows.
2. Edit a synthetic private offering. Review the price and terms, then save. Duplicate it and verify the copy opens as a private draft with direct purchase and gift eligibility off. Cancel or save the synthetic draft.
3. Archive or reactivate a synthetic private offering. Open Payments with a synthetic learner or authorized guardian and check availability. A finance-only payer retains the existing learner-specific financial view.
4. Repeat the catalog and editor steps at mobile width. Check that price, status, details, Save and Cancel are easy to find.

This isolated review has delivery and automated workers disabled. Provider-dependent purchase and publishing checks require individually verified Stripe test credentials and webhook delivery for this environment.

## Database and release notes

- `20261211210000_sh_c2a_invoice_package_terms.sql` snapshots package eligibility for newly issued invoices and uses it on full settlement. Previously issued invoices continue to use the compatibility fallback where historical terms were never recorded.
- `20261211210001_sh_c2a_purchase_attempts.sql` adds protected, durable Checkout attempts. Canonical settlement validates accepted terms and provider evidence, then records payment and grants credits in one transaction. The previous settlement procedure signature remains available during rollout and rollback.
- Existing expiration policy is preserved. Direct purchases use their accepted Checkout terms. Invoice purchases start at settlement. Any change to those policies requires a separate decision.
- Before a production release, reconcile pre-release open package Checkout sessions and complete actual Stripe sandbox Checkout and webhook acceptance. Production release also requires independent review and separate publication approval.
- The portal revision adds a read-only quote lookup when an offering’s pricing service is unavailable to the viewer. It returns the authorized package total, currency and discount through the existing canonical pricing logic. It adds no migration and leaves Checkout and settlement unchanged.
- Pending coverage for exact payable lessons remains a [mandatory SH-C2b gate](sh-c1-review.md#mandatory-sh-c2b-gate-for-pending-lesson-coverage). Individualized lesson pricing remains in SH-C2c.
