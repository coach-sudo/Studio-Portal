# IP-01 · In-person lessons

SH-D baseline `22e9d7015cf293cdc2bfb32d97b1bb2ec5592f29` matches locked production deployment `6b1e582621fe1448d740e352`. Production migration history ends at `20261213072000`. Use the draft PR for the exact review commit, protected alias and latest checks.

## Coach review

Use only synthetic identities and fictional addresses on the team-protected staging alias. Leave all delivery and provider holds in place.

- [ ] Open Booking → Scheduling configuration → Public booking setup → In-person sessions. Expand Availability. Check that incomplete information cannot be enabled.
- [ ] Enter a studio name, street, city, country and multiline entry instructions. Check the private preview, directions and copy action.
- [ ] Preview the public location, override it, change the city and reset to the city. Replace the whole public message. Keep private information out of both public fields.
- [ ] Review the existing default surcharge and applicable service or student override. Enable booking and save. Check both previews again after reload.
- [ ] Choose an eligible service and In person. Confirm the public message, general area, rate, surcharge and original currency before continuing.
- [ ] Review a synthetic unpaid appointment, payment action and payer-only account. Check the address stays locked. Verify a scheduling guardian can see the authorized lesson.
- [ ] Review a fully covered lesson. Verify directions exclude entry codes. Try Release arrival details on an unpaid appointment, then revoke and reopen. Check the balance is unchanged.
- [ ] Disable new bookings and verify existing appointments. Edit the location, review affected lessons, apply to one appointment and review the separate notification action.
- [ ] Review confirmation, reminder and reschedule templates. The provider request adds directions only after a fresh check. Outbox previews intentionally omit secrets. Check cancellation and reversal behavior using a capture provider.
- [ ] Review the narrow mobile and desktop views, keyboard, long content and focus. Check a virtual lesson still follows its joining window.

## Evidence

Synthetic component captures use the application components with fixture responses. They do not certify hosted login, payment or delivery.

[Settings](settings1280.png) · [Mobile settings](settings390.png) · [Booking](book1280.png) · [Mobile booking](book390.png) · [Unpaid](unpaid390.png) · [Authorized](paid390.png) · [Household](family390.png)

The rollback SQL fixture exercises service-only grants, ownership, payer denial, scheduling permission removal, guest credentials, payment states, credit reservations, surcharge exceptions, location snapshots and revocation. The mail tests check provider-only rendering, retries, escaping and URL contents. Run the full required CI checks on the review commit.

## Release controls

Migration `20261213195745_ip01_arrivals.sql` adds private configuration, per-lesson snapshots, release audit, checkout review holds, booking and lesson triggers, and one service-only RPC. No backfill. Public labels remain on lessons. The existing automation worker removes expired snapshots after 30 days and queues eligible updates through the existing outbox. Old messages and copied details cannot be recalled.

Keep production on SH-D pending independent review, coach acceptance and separate release authorization. The new public handler requires a current location revision. Trusted legacy writers without a revision retain their service-role path. Retire candidate writes before reverting the app and pause public in-person booking during rollback. Do not drop audit data or silently revert pricing. Verify generated types, migration replay, grants, deployed browser results, held provider behavior, delayed settlements, refunds and disputes before a production decision.

## Scope and follow-up

Existing issued gift terms and the account-free gift flow are virtual-only. In-person gifts require separately approved terms and support for collecting an uncovered surcharge. New service-specific schedules, transition buffers and conversion of committed appointments remain deferred. Existing format and conflict rules continue. Review an unsafe change with the coach before replacing a lesson. An override applies to the whole lesson, including eligible scheduling participants. Revocation removes the exception and preserves independently paid access. A checkout under dispute stays locked pending reconciliation.
