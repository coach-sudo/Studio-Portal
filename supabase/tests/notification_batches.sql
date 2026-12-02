begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);
insert into public.studios(id,name,slug) values
 ('a8000000-0000-4000-8000-000000000001','Release F Test Studio','release-f-test');
insert into public.students(id,studio_id,full_name,email,status) values
 ('a8000000-0000-4000-8000-000000000002','a8000000-0000-4000-8000-000000000001','Morgan Reed','morgan@example.test','active');
insert into public.notification_batch_preferences(studio_id,enabled)
values ('a8000000-0000-4000-8000-000000000001',true);

insert into public.assignments(id,student_id,title,details,status)
values ('a8000000-0000-4000-8000-000000000010','a8000000-0000-4000-8000-000000000002',
 'Monologue objectives','Confidential instructions stay in the portal.','assigned');
insert into public.outbox_messages(studio_id,student_id,channel,recipient,subject,body,status,recipient_intent,event_key,dedupe_key,entity_snapshot)
select 'a8000000-0000-4000-8000-000000000001','a8000000-0000-4000-8000-000000000002','email','morgan@example.test',t,t,'queued',intent,ev,k,
 jsonb_build_object('startsAt',now()+ lead)
from (values
 ('Later rehearsal confirmed','lesson_confirmation','booking.confirmed.student','release-f:booking',interval '1 day'),
 ('Later rehearsal cancelled','cancellation','lesson.cancelled.student','release-f:cancel',interval '2 days'),
 ('Urgent rehearsal cancelled','cancellation','lesson.cancelled.student','release-f:urgent',interval '20 minutes'),
 ('Payment receipt','receipt','payment.received','release-f:receipt',interval '0')
) as records(t,intent,ev,k,lead);

select is((select count(distinct notification_batch_id)::integer from public.outbox_messages
  where studio_id='a8000000-0000-4000-8000-000000000001'),1,'compatible records share a durable batch');
select is((select count(*)::integer from public.outbox_messages
  where studio_id='a8000000-0000-4000-8000-000000000001' and notification_batch_id is not null),3,'three members are collected');
select is((select count(*)::integer from public.outbox_messages
  where dedupe_key in ('release-f:urgent','release-f:receipt') and notification_batch_id is null),2,'urgent and receipts bypass batching');
select is((select count(*)::integer from public.outbox_messages where body like '%Confidential instructions%'),0,'private assignment copy stays in the portal');
select is((select count(*)::integer from public.claim_notification_batches()),0,'an open collection cannot be claimed');
update workspace_internal.notification_batches set due_at=now()-interval '1 second'
 where studio_id='a8000000-0000-4000-8000-000000000001';
create temp table batch_lease as select * from public.claim_notification_batches();
select is((select count(*)::integer from batch_lease),1,'one worker claims the due batch');
select is((select count(*)::integer from public.claim_notification_batches()),0,'an active lease excludes another claimant');
select ok((select public.settle_notification_batch(id,lease_id,'retry') from batch_lease),'preflight failure schedules a retry');
select is((select count(*)::integer from public.claim_notification_batches()),0,'retry waits for its next attempt');
update workspace_internal.notification_batches set next_attempt_at=now()-interval '1 second'
 where studio_id='a8000000-0000-4000-8000-000000000001';
create temp table next_lease as select * from public.claim_notification_batches();
select isnt((select lease_id from next_lease),(select lease_id from batch_lease),'retry has a new fencing lease');
create temp view current_plan as
 select jsonb_agg(jsonb_build_object('id',o.id,'version',o.version,'reason',null)) as data
 from public.outbox_messages o join next_lease l on o.notification_batch_id=l.id;
select ok((select public.start_notification_batch(l.id,l.lease_id,p.data)
  from next_lease l cross join current_plan p),'current members acquire one provider fence');
update workspace_internal.notification_batches set lease_until=now()-interval '1 second'
 where studio_id='a8000000-0000-4000-8000-000000000001';
select is((select count(*)::integer from public.claim_notification_batches()),0,'interrupted provider request cannot be reclaimed');
select is((select count(*)::integer from public.outbox_messages
  where studio_id='a8000000-0000-4000-8000-000000000001' and last_error='delivery_outcome_unverified'),3,'uncertain provider outcomes are held for review');

insert into auth.users(id,email) values ('a8000000-0000-4000-8000-000000000030','casey@example.test');
insert into public.students(id,studio_id,full_name,status,is_minor) values
 ('a8000000-0000-4000-8000-000000000003','a8000000-0000-4000-8000-000000000001','Jamie Reed','active',true),
 ('a8000000-0000-4000-8000-000000000004','a8000000-0000-4000-8000-000000000001','Rowan Reed','active',true);
insert into public.linked_contacts(studio_id,student_id,user_id,full_name,email,portal_enabled,can_receive_notifications,can_view_work)
select 'a8000000-0000-4000-8000-000000000001',id,'a8000000-0000-4000-8000-000000000030','Casey Reed','casey@example.test',true,true,true
from public.students where id in ('a8000000-0000-4000-8000-000000000003','a8000000-0000-4000-8000-000000000004');
update public.notification_batch_preferences set household=true where studio_id='a8000000-0000-4000-8000-000000000001';
insert into public.assignments(student_id,title,details,status)
select id,'Partner scene rehearsal','Synthetic household work','assigned'
from public.students where id in ('a8000000-0000-4000-8000-000000000003','a8000000-0000-4000-8000-000000000004');
select is((select count(distinct notification_batch_id)::integer from public.outbox_messages
  where recipient='casey@example.test'),1,'explicitly authorized household work shares one batch');
update workspace_internal.notification_batches set due_at=now()-interval '1 second'
  where recipient='casey@example.test';
create temp table household_lease as select * from public.claim_notification_batches();
create temp view household_plan as
 select jsonb_agg(jsonb_build_object('id',o.id,'version',o.version,'reason',null)) as data
 from public.outbox_messages o join household_lease l on o.notification_batch_id=l.id;
update public.linked_contacts set can_view_work=false
  where student_id='a8000000-0000-4000-8000-000000000004';
select is((select public.start_notification_batch(l.id,l.lease_id,p.data) from household_lease l cross join household_plan p),
 false,'revoking work permission invalidates a stale household send plan');
select is((select count(*)::integer from public.outbox_messages
  where recipient='casey@example.test' and delivery_provider_started_at is not null),0,'no provider fence is set after revocation');

select ok(not has_table_privilege('authenticated','public.outbox_messages','INSERT'),'client cannot reach collection via direct insertion');
insert into public.outbox_messages(studio_id,student_id,channel,recipient,subject,body,status,recipient_intent,event_key,dedupe_key,entity_snapshot)
values ('a8000000-0000-4000-8000-000000000001','a8000000-0000-4000-8000-000000000002','email','morgan@example.test','Requested resend','Synthetic','queued','assignment','manual.email','manual:release-f','{}');
select ok((select notification_batch_id is null from public.outbox_messages where dedupe_key='manual:release-f'),'intentional manual sends bypass collection');
select * from finish();
rollback;
