begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('e6100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email,email_confirmed_at) values
  (pg_temp.id(1),'e2e-gift-coach@example.test',now()),
  (pg_temp.id(2),'e2e-gift-actor@example.test',now()),
  (pg_temp.id(3),'e2e-gift-guardian@example.test',now()),
  (pg_temp.id(4),'e2e-gift-other@example.test',now());
insert into public.studios(id,name,slug) values
  (pg_temp.id(10),'E2E gifts','e2e-gifts'),(pg_temp.id(11),'E2E other','e2e-gifts-other');
insert into public.memberships(studio_id,user_id,role,display_name) values
  (pg_temp.id(10),pg_temp.id(1),'coach','E2E coach'),(pg_temp.id(11),pg_temp.id(4),'coach','E2E other');
insert into public.students(id,studio_id,user_id,full_name,email,is_minor,guardian_email,portal_enabled) values
  (pg_temp.id(20),pg_temp.id(10),pg_temp.id(2),'E2E actor','e2e-gift-actor@example.test',false,null,true),
  (pg_temp.id(21),pg_temp.id(10),null,'E2E minor',null,true,'e2e-gift-guardian@example.test',true);
insert into public.student_relationships(student_id,user_id,relationship,can_manage_lessons,can_view_finance)
values(pg_temp.id(21),pg_temp.id(3),'guardian',true,true);
insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,published,location_options,payment_policies)
values (pg_temp.id(30),pg_temp.id(10),'e2e-virtual','E2E 60 minute','private',60,6000,true,
          array['google_meet','in_person'],array['pay_now','credits']),
       (pg_temp.id(31),pg_temp.id(10),'e2e-short','E2E 30 minute','private',30,4000,true,
          array['google_meet'],array['pay_now','credits']);
insert into public.packages(id,student_id,name,price_minor,credit_quantity) values
  (pg_temp.id(40),pg_temp.id(20),'E2E previously purchased',10000,2);
insert into public.package_credit_entries(package_id,kind,quantity,reason)
  values(pg_temp.id(40),'purchase',2,'E2E previously purchased');
insert into public.payment_entries(student_id,package_id,kind,amount_minor,reason)
  values(pg_temp.id(20),pg_temp.id(40),'payment',10000,'E2E previously purchased');

create function pg_temp.issue(code_number integer, quantity integer) returns uuid language sql as $$
  select (public.gift_manage_command('create',jsonb_build_object('certificateId','E2E-GIFT-'||code_number,
    'codeHash',repeat(code_number::text,64),'serviceId',pg_temp.id(30),'title','E2E gift',
    'occasion','E2E raffle','category','Raffle','quantity',quantity,'retailMinor',6000*quantity,
    'claimBy',(now() at time zone 'America/New_York')::date+7,'transferable',true),pg_temp.id(1))->>'id')::uuid
$$;
create function pg_temp.open_gift(code_number integer, session_label text) returns jsonb language sql as $$
  select public.gift_claim_command('open_code',jsonb_build_object('sourceHash',repeat(code_number::text,64),
    'sessionHash',session_label),null)
$$;
create function pg_temp.submit(session_label text, claim jsonb, actor integer default null, transfer_hash text default null)
returns jsonb language sql as $$
  select public.gift_claim_command('submit',jsonb_build_object('sessionHash',session_label,
    'claim',claim,'transferHash',transfer_hash),pg_temp.id(actor))
$$;
create function pg_temp.coach(action text, cert uuid, payload jsonb default '{}'::jsonb)
returns jsonb language sql as $$
  select public.gift_manage_command(action,jsonb_build_object('id',cert)||payload,pg_temp.id(1))
$$;

create temp table gift_fixtures as
select pg_temp.issue(1,1) single_id,pg_temp.issue(2,4) package_id,pg_temp.issue(3,1) expired_id;
select is(pg_temp.open_gift(9,'invalid-session'),null::jsonb,'An invalid hash returns no certificate details');
select is(pg_temp.open_gift(1,'single-session')->>'quantity','1','Code validation finds the one-lesson gift');
select is(pg_temp.open_gift(2,'package-session')->>'duration','60','The package is virtual 60-minute service scope');
select is((select count(*) from public.packages where student_id=pg_temp.id(20)),1::bigint,'Opening a code issues no credit');
select is(pg_temp.submit('single-session','{"mode":"self","name":"E2E actor","email":"e2e-gift-actor@example.test","adult":true}',2)->>'state','claim_pending','An authenticated actor submits a claim for review');
select is((select count(*) from public.packages where student_id=pg_temp.id(20)),1::bigint,'Claim submission issues no credit');
select is(pg_temp.submit('single-session','{"mode":"self","name":"E2E actor","email":"e2e-gift-actor@example.test","adult":true}',2)->>'replayed','true','A repeated submission has no new effect');
select is(pg_temp.submit('package-session','{"mode":"transfer","name":"E2E donor","email":"e2e-gift-donor@example.test","actor":"E2E minor"}',null,'transfer-hash')->>'state','transfer_pending','Transfer initiation creates no credit');
select is(pg_temp.open_gift(2,'code-replayed'),null::jsonb,'The original code cannot create a second claim after transfer');
select is(public.gift_claim_command('open_transfer','{"sourceHash":"transfer-hash","sessionHash":"guardian-session"}',null)->>'quantity','4','Transfer link opens the four-lesson gift');
select is(pg_temp.submit('guardian-session','{"mode":"guardian","name":"E2E guardian","email":"e2e-gift-guardian@example.test","actor":"E2E minor","consent":true}')->>'state','claim_pending','An anonymous guardian submits consent and awaits verification');
select throws_ok(
  $$select pg_temp.coach('approve',(select package_id from gift_fixtures),jsonb_build_object('studentId',pg_temp.id(21)))$$,
  'P0001','REVIEW_REQUIRED','Unverified guardian cannot receive credits');
select is(pg_temp.coach('verification_link',(select package_id from gift_fixtures),'{"tokenHash":"verify-hash"}')->>'state','claim_pending','Coach creates a manual verification link');
select is(public.gift_claim_command('verify','{"sourceHash":"verify-hash"}',null)->>'state','verified','Recipient consumes the verification link');
select is(public.gift_claim_command('verify','{"sourceHash":"verify-hash"}',null),null::jsonb,'The verification link is one-time');
select throws_ok(
  $$select pg_temp.coach('approve',(select package_id from gift_fixtures),jsonb_build_object('studentId',pg_temp.id(20)))$$,
  'P0001','REVIEW_REQUIRED','Guardian gift cannot be redirected to an adult learner');
select throws_ok(
  $$select public.gift_manage_command('detail',jsonb_build_object('id',(select single_id from gift_fixtures)),pg_temp.id(4))$$,
  'P0001','FORBIDDEN','A coach in another studio cannot read the claim');
select ok(not has_function_privilege('anon','public.gift_claim_command(text,jsonb,uuid)','EXECUTE'),'Anonymous users cannot call the private commands directly');
select ok(not has_function_privilege('authenticated','public.gift_manage_command(text,jsonb,uuid)','EXECUTE'),'An authenticated learner cannot spoof a coach at the Data API');
select ok(not has_table_privilege('authenticated','credit_internal.gift_certificates','SELECT'),'Sensitive records have no client read grants');

select is(pg_temp.coach('approve',(select single_id from gift_fixtures),jsonb_build_object('studentId',pg_temp.id(20)))->>'state','redeemed','Coach approves the verified adult');
select is(pg_temp.coach('approve',(select package_id from gift_fixtures),jsonb_build_object('studentId',pg_temp.id(21)))->>'state','redeemed','Coach approves the verified guardian and authorized learner');
select is(pg_temp.coach('approve',(select single_id from gift_fixtures),jsonb_build_object('studentId',pg_temp.id(20)))->>'replayed','true','Approval replay returns the committed result');
select is((select array_agg(e.quantity order by e.quantity) from public.package_credit_entries e
  join credit_internal.gift_certificates g on g.package_id=e.package_id where g.studio_id=pg_temp.id(10)),array[1,4],'Only one and four complimentary ledger credits exist');
select is((select sum(amount_minor) from public.payment_entries where student_id in (pg_temp.id(20),pg_temp.id(21))),10000::numeric,'Collected revenue remains the prior real purchase only');
select is(public.package_credit_balance(pg_temp.id(40)),2,'The previously purchased balance is intact');
select is((select count(*) from public.packages p join credit_internal.gift_certificates g on g.package_id=p.id
  where g.studio_id=pg_temp.id(10) and p.expires_at is not null),0::bigint,'Gift credits have no usage expiry');
select is(public.gift_credit_wallet(pg_temp.id(21),pg_temp.id(2)),'[]'::jsonb,'Another student cannot read the guardian gift balance');
select is(public.gift_credit_wallet(pg_temp.id(21),pg_temp.id(3))->0->>'available','4','Authorized guardian sees the canonical gift balance');
select is(public.gift_booking_recipient((select package_id from credit_internal.gift_certificates where id=(select package_id from gift_fixtures)),pg_temp.id(31),pg_temp.id(3)),null::jsonb,'An ineligible service cannot book the gift');

insert into public.lessons(id,studio_id,student_id,topic,starts_at,ends_at,status,location_type,location_label,service_id)
values(pg_temp.id(50),pg_temp.id(10),pg_temp.id(21),'E2E physical lesson',date_trunc('day',now())+interval '3 days',
  date_trunc('day',now())+interval '3 days 1 hour','scheduled','in_person','E2E studio',pg_temp.id(30));
select is(public.reserve_student_lesson_credit(pg_temp.id(50),pg_temp.id(21),null,true),null::uuid,'Gift credit cannot cover an in-person lesson');

insert into public.bookings(id,studio_id,student_id,service_id,reference,guest_name,guest_email,guardian_name,guardian_email,
  for_minor,starts_at,ends_at,timezone,location,status,payment_policy,total_minor,policy_snapshot,manage_token_hash)
values(pg_temp.id(60),pg_temp.id(10),pg_temp.id(21),pg_temp.id(30),'E2E-GIFT-BOOKING','E2E minor',
  'e2e-gift-guardian@example.test','E2E guardian','e2e-gift-guardian@example.test',true,
  date_trunc('day',now())+interval '4 days',date_trunc('day',now())+interval '4 days 1 hour','America/New_York','google_meet',
  'held','credits',0,jsonb_build_object('giftPackageId',(select package_id from credit_internal.gift_certificates where id=(select package_id from gift_fixtures))),'e2e-gift-booking-hash');
select is(public.confirm_booking(pg_temp.id(60),null,0,null)->>'bookingId',pg_temp.id(60)::text,'Canonical confirmation books the authorized gift for zero dollars');
select is(public.gift_credit_wallet(pg_temp.id(21),pg_temp.id(3))->0->>'reserved','1','The canonical ledger has exactly one reserved credit');
select is(public.gift_credit_wallet(pg_temp.id(21),pg_temp.id(3))->0->>'available','3','Three credits remain available');
select lives_ok($$update public.lessons set starts_at=starts_at+interval '1 day',ends_at=ends_at+interval '1 day'
  where id=(select lesson_id from public.lesson_participants where booking_id=pg_temp.id(60))$$,'Moving a gifted virtual lesson preserves the linked credit');
select throws_ok($$update public.lessons set location_type='in_person'
  where id=(select lesson_id from public.lesson_participants where booking_id=pg_temp.id(60))$$,
  'P0001','INVALID_TRANSITION: Release the virtual gift credit before changing the lesson format.','A reserved gift cannot carry over to in-person');
select lives_ok($$select public.settle_lesson_credits((select lesson_id from public.lesson_participants where booking_id=pg_temp.id(60)),false,pg_temp.id(21))$$,'Canonical cancellation releases the reservation');
select is(public.gift_credit_wallet(pg_temp.id(21),pg_temp.id(3))->0->>'available','4','Cancellation returns one credit');

update credit_internal.gift_certificates set issued_on=(now() at time zone 'America/New_York')::date-5,
  claim_by=(now() at time zone 'America/New_York')::date-1 where id=(select expired_id from gift_fixtures);
select is(pg_temp.open_gift(3,'expired-session'),null::jsonb,'A passed Eastern claim date returns no gift details');
select is(pg_temp.coach('extend',(select expired_id from gift_fixtures),jsonb_build_object('claimBy',(now() at time zone 'America/New_York')::date))->>'state','issued','Coach can extend an unclaimed gift');
select is(pg_temp.open_gift(3,'extended-session')->>'quantity','1','The Eastern deadline date is inclusive');

-- Exercise the exact batch shape with synthetic hashes, never the printed secrets.
insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,published,payment_policies)
values(pg_temp.id(32),pg_temp.id(10),'60-min-private-acting-coachings','E2E manifest service','private',60,6000,true,array['credits']);
create temp table synthetic_manifest as
select jsonb_agg(jsonb_build_object('certificateId','HPAC-2026-0'||n,
  'codeHash',repeat(case when n=1 then 'c' else 'd' end,64),'serviceId',pg_temp.id(32),
  'title',case when n=1 then 'The Actor''s Session' else 'The Actor''s Intensive' end,
  'occasion','E2E printed raffle','category','Raffle','quantity',case when n=1 then 1 else 4 end,
  'retailMinor',case when n=1 then 6000 else 24000 end,
  'issuedOn','2026-12-05','claimBy','2027-03-05','transferable',true) order by n) records
from generate_series(1,2) n;
select is(jsonb_array_length(public.gift_manage_command('register_batch',(select records from synthetic_manifest),pg_temp.id(1))),2,'The two manifest entries register in one command');
select is(public.gift_manage_command('register_batch',(select records from synthetic_manifest),pg_temp.id(1))->1->>'replayed','true','Repeating the same batch does not replace either code');
select is((select array_agg(quantity order by certificate_id) from credit_internal.gift_certificates
  where studio_id=pg_temp.id(10) and certificate_id like 'HPAC-%' and state='issued' and package_id is null),
  array[1,4],'Exact manifest quantities remain unclaimed with no issued credits');

select ok(not has_function_privilege('authenticated','public.gift_followup(text,jsonb,uuid)','EXECUTE'),
  'Gift communication remains service-only');
create temp table followup_gift as select (public.gift_followup('create_named',
  jsonb_build_object('certificateId','E2E-DIRECT-MAIL','codeHash',repeat('a',64),'serviceId',pg_temp.id(30),
    'title','Direct gift','occasion','E2E','category','Complimentary gift','quantity',1,'retailMinor',6000,
    'claimBy',(now() at time zone 'America/New_York')::date+7,'transferable',true,
    'intendedActor','E2E actor','recipientEmail','e2e-gift-actor@example.test'),pg_temp.id(1))->>'id')::uuid cert;
select is(public.gift_followup('start_delivery',jsonb_build_object('id',(select cert from followup_gift),
  'kind','certificate','attempt','direct-1','tokenHash',repeat('a',64)),pg_temp.id(1))#>>'{contact,email}',
  'e2e-gift-actor@example.test','Named certificate is sent only to its stored recipient');
select is(public.gift_followup('start_delivery',jsonb_build_object('id',(select cert from followup_gift),
  'kind','certificate','attempt','direct-2','tokenHash',repeat('a',64)),pg_temp.id(1))->>'send',null,
  'An automatic issuance retry cannot send a second certificate');
select lives_ok($$select public.gift_followup('finish_delivery',jsonb_build_object('id',(select cert from followup_gift),
  'kind','certificate','attempt','direct-1','status','accepted'),pg_temp.id(1))$$,'Only the matching attempt completes delivery');
select is(public.gift_claim_command('open_code',jsonb_build_object('sourceHash',repeat('a',64),
  'sessionHash','named-session'),null)->>'quantity','1','Issued recipient can open the unaltered gift code');
select is(pg_temp.submit('named-session','{"mode":"self","name":"E2E actor","email":"typo@example.test","adult":true}')->>'state',
  'claim_pending','An unsigned claimant can submit without issuing credits');
select is(public.gift_followup('start_delivery','{"sessionHash":"named-session","kind":"verification","attempt":"try-1","tokenHash":"synthetic-old"}',null)->>'send',
  'true','First verification reserves the private delivery attempt');
select lives_ok($$select public.gift_followup('finish_delivery','{"sessionHash":"named-session","kind":"verification",
  "attempt":"try-1","status":"accepted"}',null)$$,'A provider acceptance can be recorded separately from approval');
select is(public.gift_followup('correct','{"sessionHash":"named-session","email":"e2e-gift-actor@example.test"}',null)->>'email',
  'e2e-gift-actor@example.test','The submitted browser can correct an unverified claim');
select is(public.gift_followup('verify','{"sourceHash":"synthetic-old"}',null),null::jsonb,
  'Correcting the address invalidates the superseded link');
select is(public.gift_followup('start_delivery','{"sessionHash":"named-session","kind":"verification","attempt":"try-2",
  "tokenHash":"synthetic-cooldown","resend":true}',null)->>'retryAfter','120','Corrections cannot reset the delivery cooldown');
select lives_ok($$select pg_temp.coach('verification_link',(select cert from followup_gift),
  '{"tokenHash":"synthetic-correct"}')$$,'Manual fallback is independent of the provider cooldown');
select is(public.gift_followup('verify','{"sourceHash":"synthetic-correct"}',null)->>'state','verified',
  'Explicit verification opens a scoped status receipt');
select is(public.gift_followup('approve',jsonb_build_object('id',(select cert from followup_gift),'studentId',pg_temp.id(20)),pg_temp.id(1))->>'state',
  'redeemed','Follow-up approval commits credits using the established ledger function');
select is(public.gift_followup('verify','{"sourceHash":"synthetic-correct"}',null)->>'state','redeemed',
  'A used link only shows the current receipt without repeating verification');
select is(public.gift_followup('start_delivery',jsonb_build_object('id',(select cert from followup_gift),
  'kind','approval','attempt','approval-1'),pg_temp.id(1))#>>'{contact,email}',
  'e2e-gift-actor@example.test','Approval sends only to the verified recipient');
select is(public.gift_followup('start_delivery',jsonb_build_object('id',(select cert from followup_gift),
  'kind','approval','attempt','approval-2'),pg_temp.id(1))->>'send',null,
  'An approval retry does not create another delivery attempt');
select is((select count(*) from public.package_credit_entries e
  where e.package_id=(select package_id from credit_internal.gift_certificates where id=(select cert from followup_gift))),
  1::bigint,'Delivery attempts do not issue additional credits');

-- Personal links represent only booking authority over the already-issued lot.
select ok(not has_function_privilege('anon','public.gift_booking_access(text,jsonb)','EXECUTE'),
  'Anonymous callers have no direct access to booking credentials');
select ok(not has_table_privilege('authenticated','credit_internal.gift_booking_access','SELECT'),
  'Authenticated callers cannot inspect personal link hashes');
select is(public.gift_booking_access('manual_issue',jsonb_build_object('id',(select cert from followup_gift),
  'actor',pg_temp.id(4),'linkHash',repeat('b',64))),null::jsonb,'Another studio cannot issue a replacement link');
select is(public.gift_booking_access('issue',jsonb_build_object('id',(select cert from followup_gift),
  'attempt','approval-1','linkHash',repeat('b',64)))->>'issued','true','The committed approval authorizes one link');
select is(public.gift_booking_access('exchange',jsonb_build_object('linkHash',repeat('b',64),
  'sessionHash',repeat('c',64)))#>>'{recipient,id}',pg_temp.id(20)::text,'Explicit exchange uses the verified learner');
select is(public.gift_booking_access('exchange',jsonb_build_object('linkHash',repeat('b',64),
  'sessionHash',repeat('d',64))),null::jsonb,'A second browser cannot replay a consumed link');
select is(public.gift_booking_access('exchange',jsonb_build_object('linkHash',repeat('b',64),
  'sessionHash',repeat('d',64),'existingSessionHash',repeat('c',64)))->>'keepSession','true','A recipient can reopen the email in the same browser');
select is(public.gift_booking_access('session',jsonb_build_object('sessionHash',repeat('c',64)))->>'serviceId',
  pg_temp.id(30)::text,'Personal access is scoped to the exact eligible service');

insert into public.bookings(id,studio_id,student_id,service_id,reference,guest_name,guest_email,
  starts_at,ends_at,timezone,location,status,payment_policy,total_minor,policy_snapshot,manage_token_hash)
values(pg_temp.id(61),pg_temp.id(10),pg_temp.id(20),pg_temp.id(30),'E2E-PERSONAL-GIFT','E2E actor',
  'e2e-gift-actor@example.test',date_trunc('day',now())+interval '6 days',
  date_trunc('day',now())+interval '6 days 1 hour','America/New_York','google_meet','held','credits',0,
  jsonb_build_object('giftPackageId',(select package_id from credit_internal.gift_certificates where id=(select cert from followup_gift)),
    'giftBookingGrant',encode(sha256(repeat('c',64)::bytea),'hex')),'e2e-personal-token');
select is(public.gift_booking_access('mail_start',jsonb_build_object('sessionHash',repeat('c',64),
  'bookingId',pg_temp.id(61),'attempt',pg_temp.id(90))),null::jsonb,'Portal access mail cannot be prepared before booking');
select is(public.confirm_booking(pg_temp.id(61),null,0,null)->>'bookingId',pg_temp.id(61)::text,
  'Personal booking is confirmed through the canonical booking command');
select is(public.confirm_booking(pg_temp.id(61),null,0,null)->>'duplicate','true','Canonical confirmation is replay-safe');
select is(public.gift_booking_access('session',jsonb_build_object('sessionHash',repeat('c',64)))#>>'{recipient,available}',
  '0','The scoped booking reserves exactly one canonical credit');
select is(public.gift_booking_access('mail_start',jsonb_build_object('sessionHash',repeat('c',64),
  'bookingId',pg_temp.id(61),'attempt',pg_temp.id(90)))#>>'{contact,email}','e2e-gift-actor@example.test',
  'Confirmed booking delivers only to the verified recipient');
select is(public.gift_booking_access('mail_start',jsonb_build_object('sessionHash',repeat('c',64),
  'bookingId',pg_temp.id(61),'attempt',pg_temp.id(91),'resend',true))->>'status','sending','Concurrent mail retries are fenced');
select lives_ok($$select public.gift_booking_access('mail_finish',jsonb_build_object('sessionHash',repeat('c',64),
  'bookingId',pg_temp.id(61),'attempt',pg_temp.id(90),'status','accepted'))$$,'Delivery acceptance is independent of booking');
select is(public.gift_booking_access('mail_start',jsonb_build_object('sessionHash',repeat('c',64),
  'bookingId',pg_temp.id(61),'attempt',pg_temp.id(91),'resend',true))->>'status','accepted','Accepted mail does not resend');
update credit_internal.gift_booking_access set session_until=now()-interval '1 second' where session_hash=repeat('c',64);
select is(public.gift_booking_access('session',jsonb_build_object('sessionHash',repeat('c',64))),null::jsonb,
  'An expired booking session cannot authorize another lesson');
select * from finish();
rollback;
