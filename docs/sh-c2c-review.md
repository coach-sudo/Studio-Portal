# SH-C2c review guide

Open the protected review deployment and use the existing isolated coach, independent student, guardian, and finance-only payer accounts. The review data is synthetic.

1. Open Taylor Chen’s **Billing**, then **Student pricing**. Compare the recorded standard and individualized rates for Synthetic coaching. Open the arrangement, review its dates and coach-only reason, and preview an edit before saving. Compare the quote with the studio standard after the temporary rate expires.
2. In coach **Settings**, compare the studio’s base currency with the personal display preference. Set a personal preference and check Student Billing, Household Billing and Global Finance. Expand **Original balances** for a mixed-currency total.
3. Sign in as the independent student and set GBP in **Settings**. Check the estimated display amounts in Payments, then open a USD invoice or package offer. Verify the actual payment amount and currency before continuing. Leave the confirmation without paying.
4. Sign in as the guardian, choose EUR and switch between authorized learners. Check that the preference follows the signed-in guardian and the financial and booking information follows the selected learner. A finance-only payer can set a display preference and review permitted payments. Scheduling, training and private rate reasons remain restricted.
5. On mobile, review the pricing preview, account setting and payment confirmation. The effective price and charge currency should be quick to find and the main actions should remain readable in both themes.

## Pricing and historical records

New lesson bookings resolve individualized prices using the scheduled occurrence date. An authorized coach-entered transaction override keeps its existing precedence. Temporary rates have explicit dates, and the coach can review the prospective change before saving. Booked lessons, existing invoices, accepted quotes, payments, credit reservations and package terms retain their recorded values. Existing package quote inheritance and discount rules continue to apply.

A new online fixed-payment series requires the same unit price across its dates. If the series crosses a price change, choose dates with one rate or ask the coach to schedule it. Lessons already accepted under recurring terms retain those terms.

## What learners see in Payments

Payments shows open invoices in their recorded currency. When none are open, it shows the next upcoming lesson whose amount and payer are verified by the existing payment rules. A lesson covered by a pending package invoice remains part of that invoice. Later lessons stay in the schedule, and their prices are excluded from the portal payment summary. Household invoice totals include only visible authorized learners and issued invoices. The coach’s billing workspace keeps its full recorded-obligations view.

## Display basis

The account preference falls back to the studio’s existing base currency. Settlements, refunds and invoices keep their recorded currency. Payments and purchase confirmations identify that actual amount first.

The display uses European Central Bank daily euro reference rates for USD, EUR, GBP, CAD, AUD, NZD, CHF, JPY, SEK, NOK and DKK. A converted line uses the latest ECB rate on or before its reporting day (UTC) and up to seven calendar days old. Transaction rows use the recorded event day where available, reports use the selected period end, capped at today, and current balances use today. Estimates round to the target currency’s ISO minor unit, with ties rounded away from zero. Mixed-currency estimates convert each original-currency subtotal before combining it. The original balance groups and rate date remain available.

The app shares one cache entry per month and uses the existing Netlify function and CDN. If a usable rate is missing, amounts remain in their original currency. No credentials or transaction records are sent to the ECB. See the [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) and [ECB Data API](https://data.ecb.europa.eu/help/api/data-examples).

## Migration

Migration `20261213025010_sh_c2c_pricing_arrangements.sql` adds service-only pricing functions and updates the existing coach booking price lookup. It preserves the existing rule and audit tables and requires no conversion of historical records. Currency preferences use the signed-in account’s existing profile metadata. The ECB read path introduces no worker or schedule.
