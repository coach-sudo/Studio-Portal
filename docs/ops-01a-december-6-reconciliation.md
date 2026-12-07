# OPS-01A · December 6 production incident

## MAIL-01 follow-up

Manual-only mail went live on December 7 at 11:21:44 a.m. ET on production commit c14c6d7d2d97a9dbc7757358b2cf45d963af26f0 and locked Netlify deploy 6b16dca5301bd2a267cef7ea. Only migration 20261207151755 was added to production. Before the app switched, the previous production revision continued to serve public and authenticated coach health views against the migrated database. [Release PR](https://github.com/coach-sudo/Studio-Portal/pull/142) · [Netlify deployment](https://app.netlify.com/projects/studio-portal/deploys/6b16dca5301bd2a267cef7ea)

Production held ordinary automations and transactional outbox delivery and enabled manual delivery. Unrelated Netlify environment entries retained their baseline fingerprint and all six scheduled function definitions matched the old deployment. The existing direct gift control stayed enabled. Independent review and offline tests checked the direct gift path with transactional outbox mail off and the shared Gmail emergency hold. The public gift claim page returned 200. No production gift was sent. [Operational acceptance procedure](mail-01-production-acceptance.md)

The authorized Coach Inbox test was sent to the controlled studio mailbox at 11:23:06 a.m. ET. It produced one audited outbox row, one successful Gmail receipt and one inbox copy with the same Gmail message ID. Coach’D initially showed Queued and Undo, then Sent. The 11:25 a.m. scheduled worker returned 200. After the run, all 53 original rows stayed queued and held, with an unchanged original-field fingerprint and zero attempts. This cohort includes all 47 future reminders.

For automated restoration, review the six overdue dispositions individually and recheck the 47 scheduled reminders against current timing, participation and recipient policies. Keep those originals held. Prove new reminders and batches in an isolated environment, then request separate approval for a bounded production test of newly generated automated email. Observe provider receipts and queue growth through the next scheduler cycle before broadening delivery. Regenerate only notices the coach still wants sent.

## December 6 evidence

Window reviewed was 5:10–6:15 p.m. ET. Netlify returned 64 request errors in this window, with no continuation page. Counts represent requests, including repeated invocations within some scheduler ticks.

| Function                       | Response and count | First to last error, ET |
| ------------------------------ | ------------------ | ----------------------- |
| Training lesson autopay        | 30 HTTP 502        | 5:18:05–6:00:14 p.m.    |
| Booking maintenance dispatcher | 14 HTTP 502        | 5:20:13–5:55:12 p.m.    |
| Calendar worker                | 14 HTTP 502        | 5:20:13–5:55:12 p.m.    |
| Studio health monitor          | 6 HTTP 503         | 5:30:35–5:45:32 p.m.    |

### Confirmed initiating cause

At 5:17:48 p.m. ET, a production management SQL transaction installed the SH-0 release maintenance hook. It created `public.sh0_release_maintenance()`, set the `authenticator` role’s `pgrst.db_pre_request` to that function and asked PostgREST to reload its configuration. The function raised SQLSTATE `PT503` with the message “Temporary scheduled maintenance” before PostgREST processed the request. PostgREST logged the reload and the same exception message, followed by overlapping service failures. This database-wide pre-request hook explains why unrelated workers failed together. The PostgreSQL missing-column error at 5:24:20 p.m. ET was a separate logged event with no demonstrated contribution to this cluster. [Supabase logs](https://supabase.com/dashboard/project/htwthzshhilrjtqwprlo/logs)

PostgREST logged 399 HTTP 503 responses in the cluster. The Netlify request total counts edge requests at a different layer. Booking maintenance recorded database failures in dispatch. Calendar and autopay errors collapsed to “[object Object]”. The published application changed to SH-0 deploy 6b15e8850a769ee6f40bbdbd at 5:59:53 p.m. ET. At 6:00:20 p.m. ET, production SQL reset the role’s hook, dropped the function and requested a configuration reload. A read-only inspection verified that both the role setting and helper function are absent. [Netlify observability](https://app.netlify.com/projects/studio-portal/observability) · [SH-0 deployment](https://app.netlify.com/projects/studio-portal/deploys/6b15e8850a769ee6f40bbdbd) · [Supabase logs](https://supabase.com/dashboard/project/htwthzshhilrjtqwprlo/logs)

### Seven-day audit totals

A Netlify read covering November 30 at 12:00 a.m. through December 7 at 8:00 a.m. ET reproduced the original 74 errors by status and endpoint. The 64 requests above are the December 6 cluster. The 10 additional requests reconcile as follows. Both totals count HTTP requests, including multiple invocations in the same scheduler tick. [Netlify observability](https://app.netlify.com/projects/studio-portal/observability)

| Status | Endpoint                       | Additional requests                                                    |
| ------ | ------------------------------ | ---------------------------------------------------------------------- |
| 502    | Booking maintenance dispatcher | 2 on December 4                                                        |
| 503    | Studio health monitor          | 1 each on November 30, December 1 and December 2, plus 2 on December 4 |
| 504    | Invoice command endpoint       | 2 on December 4                                                        |
| 504    | Gift wallet endpoint           | 1 on December 4                                                        |

### December 4 timeouts

Two `POST /api/v2/invoices` requests and one `POST /api/v2/gift-certificates/wallet` returned 504 at 8:21:51 p.m. ET. The deployed wallet route used a read-only `STABLE` query to show existing balances. The timed-out wallet operation could not change redemption, balance or delivery state. [Gift wallet handler](https://github.com/coach-sudo/Studio-Portal/blob/fb58d3a/netlify/functions/gift-certificates.ts#L404) · [Gift wallet SQL](https://github.com/coach-sudo/Studio-Portal/blob/fb58d3a/supabase/migrations/20261204175141_gift_certificates.sql#L357)

The invoice route accepts read and write commands. Netlify retained no linked function invocation, application log or command body for either timeout. Student-portal referrers and query traffic support a read-timeout hypothesis. A bounded check from 8:19 to 9:00 p.m. ET found no invoice writes, settlement or payment rows, lesson checkout changes, invoice audit entries, retained matching idempotency records or Stripe webhook receipts. No partial or duplicate invoice operation is evidenced in the application. The exact commands and the external provider’s independent records remain unverified. [Invoice handler](https://github.com/coach-sudo/Studio-Portal/blob/fb58d3a/netlify/functions/_v2/invoices.ts) · [Netlify observability](https://app.netlify.com/projects/studio-portal/observability)

## Recovery and remaining evidence

- **Autopay and Stripe.** The scheduler returned 502 during the incident and returned 200 at 6:02:06 p.m. ET. Planning requires an active mandate, claims require a durable attempt linked to a mandate, and application cancellation and replacement retain mandate rows. Production has zero mandate and attempt rows today, with zero incident autopay audit events or Stripe webhook receipts. This supports zero eligible autopay obligations during the outage. The failed requests confirm interrupted processing and the records contain no recovered charge. There is no point-in-time eligibility snapshot for the failed ticks or independent Stripe ledger reconciliation.
- **Calendar.** The worker returned to HTTP 200. The projection table has 115 projected records and two reviewed records, with no unresolved projections, active claims or duplicate provider event IDs at inspection. The table did not record a new completed projection during the recovery window, so this is evidence of a clear queue and worker recovery. It does not independently establish a write to Google Calendar.
- **Booking maintenance.** The background endpoint accepted a request at 6:00:21 p.m. ET. The singleton receipt verified successful execution at 11:25:27 a.m. and again at 12:00:27 p.m. ET on December 7. Maintenance sweeps current work, including expired holds, a rolling series horizon and credit coverage. The bounded read found zero unresolved pre-cutoff expired holds, manual or lesson effects, incomplete credit coverage jobs, stale package renewal claims, due unassigned package gifts or qualifying recurring series short of their horizon. Five older pending bulk items belong to one November 24 review that was never accepted, with zero claim attempts. The evidence supports recovery of current eligible work with no uncovered December 6 business backlog in the checked paths. The rotating receipt cannot establish the exact outcome of every missed interval or historical provider operation.
- **Follow-up.** Use structured dependency codes and business outcome counts to trace completed, deferred and interrupted runs. Verify migration compatibility under the previous app and candidate before production publication, and confirm actual custody and completion after switching. A full 48-hour observation window had not elapsed at this checkpoint.
