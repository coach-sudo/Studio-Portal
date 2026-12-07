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

PostgREST recorded 399 HTTP 503 log lines during the cluster. These backend calls are distinct from the 64 Netlify requests. It received schema-cache reload messages at 5:17:48, 5:58:11 and 6:00:20 p.m. ET. Booking maintenance reported a database failure during dispatch. Calendar and autopay errors collapsed to “[object Object]”. A PostgreSQL entry at 5:24:20 p.m. reported a missing created_at column. The available logs do not link that entry to the worker failures. [Netlify observability](https://app.netlify.com/projects/studio-portal/observability) · [Supabase logs](https://supabase.com/dashboard/project/htwthzshhilrjtqwprlo/logs)

SH-0 deploy 6b15e8850a769ee6f40bbdbd was published at 5:59:53 p.m. ET. Calendar recovered at 6:00:19, the health monitor at 6:00:44 and autopay at 6:02:06. Booking maintenance’s background endpoint accepted work at 6:00:21. Its durable receipt later showed a successful run at 11:25:27 a.m. on December 7. The timing supports release and database access as the investigation focus. The evidence does not establish the initiating cause or link every HTTP error to a specific migration statement. [SH-0 deployment](https://app.netlify.com/projects/studio-portal/deploys/6b15e8850a769ee6f40bbdbd)

## Recovery and remaining evidence

- **Autopay and Stripe.** Production has zero training autopay mandates and attempts. No Stripe webhook receipt was recorded in the incident window. No autopay charge or duplicate appears in the local ledger. The read-only pass did not independently reconcile the Stripe account beyond these application records.
- **Calendar.** The worker returned to HTTP 200. The projection table has 115 projected records and two reviewed records, with no unresolved projections, active claims or duplicate provider event IDs at inspection. The table did not record a new completed projection during the recovery window, so this is evidence of a clear queue and worker recovery. It does not independently establish a write to Google Calendar.
- **Booking maintenance.** The background request was accepted at recovery and the current durable receipt shows success. The latest receipt does not preserve enough detail to prove replay of every interrupted interval. Booking, credit, and provider state were left untouched during reconciliation.
- **Follow-up.** Correlate schema reloads with deployment and database change receipts. Preserve structured database error codes and scheduler completion records so future recovery can be matched to each affected interval. A full 48-hour observation window had not elapsed at this checkpoint.
