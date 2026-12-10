begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public,extensions;
select no_plan();

create function pg_temp.hh(n integer) returns uuid language sql immutable as $$
 select ('e7100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email,email_confirmed_at) values
  (pg_temp.hh(1),'e2e-household-coach@example.test',now()),
  (pg_temp.hh(2),'e2e-household-guardian@example.test',now()),
  (pg_temp.hh(3),'e2e-household-other-coach@example.test',now());
insert into public.studios(id,name,slug) values
  (pg_temp.hh(10),'E2E household studio','e2e-household-first'),
  (pg_temp.hh(11),'E2E other studio','e2e-household-second');
insert into public.memberships(studio_id,user_id,role,display_name) values
  (pg_temp.hh(10),pg_temp.hh(1),'coach','E2E coach'),
  (pg_temp.hh(11),pg_temp.hh(3),'coach','E2E other coach');
insert into public.students(id,studio_id,full_name,status) values
  (pg_temp.hh(20),pg_temp.hh(10),'E2E learner', 'active'),
  (pg_temp.hh(21),pg_temp.hh(10),'E2E second learner', 'active'),
  (pg_temp.hh(22),pg_temp.hh(10),'E2E independent adult', 'active'),
  (pg_temp.hh(23),pg_temp.hh(11),'E2E other studio learner', 'active');
insert into public.linked_contacts(id,studio_id,student_id,user_id,full_name,email,relationship_type,
  portal_enabled,can_view_schedule,can_view_work,can_manage_lessons,can_view_finance,is_primary_payer)
values(pg_temp.hh(30),pg_temp.hh(10),pg_temp.hh(20),pg_temp.hh(2),'E2E guardian','e2e-household-guardian@example.test',
  'guardian',true,true,false,false,true,true);
insert into public.portal_accounts(studio_id,student_id,user_id,account_type,linked_contact_id,username,email)
values(pg_temp.hh(10),pg_temp.hh(20),pg_temp.hh(2),'guardian',pg_temp.hh(30),'e2e.hh.guardian','e2e-household-guardian@example.test');
insert into public.packages(id,student_id,name,price_minor,credit_quantity)
values(pg_temp.hh(50),pg_temp.hh(20),'E2E existing package',12000,2);
insert into credit_internal.package_beneficiaries(package_id,student_id)
values(pg_temp.hh(50),pg_temp.hh(21));
insert into public.package_credit_entries(package_id,kind,quantity,reason)
values(pg_temp.hh(50),'purchase',2,'Historical evidence');
insert into public.outbox_messages(studio_id,student_id,channel,recipient,subject,body,status,event_key,delivery_mode,coach_held_at)
select pg_temp.hh(10),pg_temp.hh(20),'email','e2e-household-guardian@example.test',subject,'Synthetic message','queued',event_key,mode,hold
from (values
  ('Your portal login','manual.portal_invite','manual',null::timestamptz),
  ('Approved invoice','invoice.issued','transactional',null),
  ('Held history','booking.reminder.student','held',null),
  ('Coach hold','booking.reminder.student','automated',now()),
  ('Future automatic reminder','booking.reminder.student','automated',null)
) as fixtures(subject,event_key,mode,hold);

select set_config('request.jwt.claim.sub',pg_temp.hh(1)::text,true);
create temporary table household_fixture(kind text primary key, id uuid not null);
grant select,insert on household_fixture to authenticated;
set local role authenticated;

select is(public.coach_households(pg_temp.hh(10),'student',pg_temp.hh(22)),null::jsonb,
  'Independent adult needs no household');
select throws_ok(format('select public.coach_manage_household(%L,%L,%L)',pg_temp.hh(10),'create',
 jsonb_build_object('name','Cross studio','students',jsonb_build_array(pg_temp.hh(23)))), '22023',
 'One or more learners are unavailable','Reject another studio learner');
insert into household_fixture values ('source',(public.coach_manage_household(pg_temp.hh(10),'create',
 jsonb_build_object('name','Reviewed household','students',jsonb_build_array(pg_temp.hh(20),pg_temp.hh(21))))->>'id')::uuid);
insert into household_fixture values ('destination',(public.coach_manage_household(pg_temp.hh(10),'create',
 '{"name":"Existing household"}')->>'id')::uuid);
select is(jsonb_array_length(public.coach_households(pg_temp.hh(10),'profile',(select id from household_fixture where kind='source'))->'members'),
  2, 'Only the explicitly selected learners join');
select is((public.coach_household_impact(pg_temp.hh(10),pg_temp.hh(20))->'sharedPackages'->0->>'eligible')::boolean,
  false,'Administrative membership grants no package eligibility');
select is((public.household_access_states(pg_temp.hh(20))->'items'->0->>'login_email'),
  'e2e-household-guardian@example.test','Read the real linked login, scoped to the learner');
select throws_ok(format('select public.coach_manage_household(%L,%L,%L)',pg_temp.hh(10),'archive',
 jsonb_build_object('householdId',(select id from household_fixture where kind='source'),'version',1)), '22023',
 'Move or end active memberships before archiving this household','Do not archive member records implicitly');

insert into household_fixture values ('initial',(public.coach_households(pg_temp.hh(10),'student',pg_temp.hh(20))->>'membershipId')::uuid);
select lives_ok(format('select public.coach_manage_household(%L,%L,%L)',pg_temp.hh(10),'move',jsonb_build_object(
 'studentId',pg_temp.hh(20),'membershipId',(select id from household_fixture where kind='initial'),
 'householdId',(select id from household_fixture where kind='destination'))),'Move a reviewed membership atomically');
select throws_ok(format('select public.coach_manage_household(%L,%L,%L)',pg_temp.hh(10),'move',jsonb_build_object(
 'studentId',pg_temp.hh(20),'membershipId',(select id from household_fixture where kind='initial'),
 'householdId',(select id from household_fixture where kind='source'))),'40001',
 'Membership has changed. Review the current household before saving.','A racing operation using the previous membership cannot overwrite the move');
select lives_ok(format('select public.coach_manage_household(%L,%L,%L)',pg_temp.hh(10),'end',jsonb_build_object(
 'studentId',pg_temp.hh(20),'membershipId',public.coach_households(pg_temp.hh(10),'student',pg_temp.hh(20))->>'membershipId',
 'householdId',(select id from household_fixture where kind='destination'))),'End the current membership');
select is(public.coach_households(pg_temp.hh(10),'student',pg_temp.hh(20)),null::jsonb,'Learner can return to independent administration');
select is(jsonb_array_length(public.coach_households(pg_temp.hh(10),'history',(select id from household_fixture where kind='destination'))->'memberships'),
  1,'Ended memberships remain available in history');
select lives_ok(format('select public.coach_manage_household(%L,%L,%L)',pg_temp.hh(10),'archive',jsonb_build_object(
 'householdId',(select id from household_fixture where kind='destination'),'version',1)),'Archive the empty household');
select lives_ok(format('select public.coach_manage_household(%L,%L,%L)',pg_temp.hh(10),'restore',jsonb_build_object(
 'householdId',(select id from household_fixture where kind='destination'),'version',2)),'Restore the household explicitly');

select set_config('request.jwt.claim.sub',pg_temp.hh(2)::text,true);
select throws_ok(format('select public.coach_households(%L,%L)',pg_temp.hh(10),'directory'),'42501',
 'FORBIDDEN','Guardian cannot read household administration');
select ok(public.can_view_student_schedule(pg_temp.hh(20)),'Existing learner scheduling access survives');
select ok(not public.can_view_student_schedule(pg_temp.hh(21)),'Membership never grants sibling scheduling');
select ok(not public.can_view_student_work(pg_temp.hh(20)),'Separate payer/guardian cannot gain training access from membership');
select set_config('request.jwt.claim.sub',pg_temp.hh(3)::text,true);
select throws_ok(format('select public.coach_households(%L,%L)',pg_temp.hh(10),'directory'),'42501',
 'FORBIDDEN','Coach from another studio cannot read the directory');
select is(public.coach_households(pg_temp.hh(11),'profile',(select id from household_fixture where kind='source')),
  null::jsonb,'Cross-studio exact profile discloses no record');

reset role;
update public.linked_contacts set email='e2e-household-contact-updated@example.test' where id=pg_temp.hh(30);
select is((select email from public.portal_accounts where linked_contact_id=pg_temp.hh(30)),
  'e2e-household-guardian@example.test','Editing contact email preserves login account destination');
select public.sync_future_contact_details(pg_temp.hh(20),'e2e-household-guardian@example.test',
  'e2e-household-contact-updated@example.test','E2E guardian','E2E guardian',null,null,'household');
select is((select recipient from public.outbox_messages where student_id=pg_temp.hh(20) and event_key='manual.portal_invite'),
  'e2e-household-guardian@example.test','Editing contact email cannot reroute credential messages');
select is((select count(*) from public.outbox_messages where student_id=pg_temp.hh(20)
  and subject in ('Approved invoice','Held history','Coach hold') and recipient='e2e-household-guardian@example.test' and version=1),
  3::bigint,'Approved, historical and coach-held mail preserve their original reviewed recipient');
select is((select recipient from public.outbox_messages where student_id=pg_temp.hh(20) and subject='Future automatic reminder'),
  'e2e-household-contact-updated@example.test','Eligible future automated mail can still use the updated contact');
select is((select student_id from public.packages where id=pg_temp.hh(50)),pg_temp.hh(20),'Package ownership survives');
select is((select count(*) from credit_internal.package_beneficiaries where package_id=pg_temp.hh(50)),1::bigint,'Explicit beneficiaries survive');
select is((select sum(quantity) from public.package_credit_entries where package_id=pg_temp.hh(50)),2::bigint,'Original credit balance survives');
select ok(exists(select 1 from public.students where id=pg_temp.hh(20) and deleted_at is null),'Ending membership does not remove student');

select * from finish();
rollback;
