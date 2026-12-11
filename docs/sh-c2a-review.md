# SH-C2a package catalog review

Open Finance → Packages in the protected staging deployment. Use the synthetic coach login shared through the established private staging account process.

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
- Pending coverage for exact payable lessons remains a [mandatory SH-C2b gate](sh-c1-review.md#mandatory-sh-c2b-gate-for-pending-lesson-coverage). Individualized lesson pricing remains in SH-C2c.
