# Booking installments

## Studio setup

In Settings → Booking rules, turn on automatic installments. Choose two or three payments. At checkout, students can choose weekly, biweekly or monthly payments when the dates fit. Changing frequency updates the schedule and requires fresh consent. Save the rules. In Settings → Services, enable both Pay now and Installments on each participating service. Turning the setting off stops new plans. Accepted schedules keep running.

The payer pays the first part by card at registration and authorizes the remaining amounts and dates before opening Checkout. The total is for one lesson or the entire multi-day class. The last part includes any rounding cents. Monthly dates use the original registration day or the last day of a shorter month. Subsequent charges are scheduled around 9 a.m. in the studio time zone. The payer sees local dates and times. If the final date would fall within 24 hours of the first session, use another payment option. The scheduler reserves a 15-minute processing window at the boundary. Failed charges require follow-up. A scheduled charge cannot guarantee collection.

The plan is for single bookings, excludes ongoing series, gift payments and discount codes, and requires at least 50 minor currency units per part. Check the supported Stripe minimum in the studio currency before enabling. Payment details are shown on the booking management page.

## Release checks

Migration 20261218000200 adds a private charge queue and a service-only command. It narrows the existing insert block to allow explicit finite agreements. It does not convert prior bookings. Existing subscription invoice settlement remains separate. The new booking-installments function checks once per minute. It needs the same approved Stripe environment and webhook secret as Checkout and permission to create, retrieve and confirm PaymentIntents. Checkout payment mode saves a card for authorized charges. The signed checkout.session.completed handler checks the paid intent before activating the remaining parts. The saved intent ID precedes off-session confirmation. Failed or ambiguous outcomes need review before collecting any balance manually.

Before enabling, verify these steps in an isolated Stripe sandbox with a disposable database.

1. Verify the full migration chain and legacy installment guards. Exercise a two-part private lesson and a three-part multi-day class. Confirm amounts, currency, time zones, consent, Checkout, signed webhook delivery, and exactly one registration.
2. Exercise the scheduled worker with due test rows. Verify one charge and ledger entry per part, including replay after a timeout. Check decline, authentication, cancellation, dispute, refund and rescheduling scenarios. Verify no late charges or additional payments after completion.
3. Confirm no overlap with other automatic payment workers and verify failure notifications. Check both management links and coach payment history.
4. If stopping rollout, disable new plans in Booking rules. Preserve the worker, webhook and database for existing agreements until all submitted intents and outstanding schedules have been reconciled. Rolling back those handlers with active agreements can strand payments.
