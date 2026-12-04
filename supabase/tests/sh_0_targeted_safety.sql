begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select no_plan();
-- Match the deployed service write path in DB-only stacks without REST defaults.
grant select, update on public.students, public.student_pricing_rules to service_role;

insert into auth.users(id, email) values
  ('ab000000-0000-4000-8000-000000000001', 'e2e-sh0-coach@example.test'),
  ('ab000000-0000-4000-8000-000000000002', 'e2e-sh0-student@example.test'),
  ('ab000000-0000-4000-8000-000000000003', 'e2e-sh0-guardian@example.test'),
  ('ab000000-0000-4000-8000-000000000004', 'e2e-sh0-other-coach@example.test');
insert into studios(id, name, slug) values
  ('ab100000-0000-4000-8000-000000000001', 'SH-0 Studio', 'e2e-sh0'),
  ('ab100000-0000-4000-8000-000000000002', 'SH-0 Other Studio', 'e2e-sh0-other');
insert into memberships(studio_id, user_id, role, display_name) values
  ('ab100000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000001', 'coach', 'Coach'),
  ('ab100000-0000-4000-8000-000000000002', 'ab000000-0000-4000-8000-000000000004', 'coach', 'Other coach');
insert into students(id, studio_id, user_id, full_name, internal_notes) values
  ('ab200000-0000-4000-8000-000000000001', 'ab100000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000002', 'Learner', 'Synthetic admin note'),
  ('ab200000-0000-4000-8000-000000000002', 'ab100000-0000-4000-8000-000000000001', null, 'Sibling', ''),
  ('ab200000-0000-4000-8000-000000000003', 'ab100000-0000-4000-8000-000000000001', null, 'Solo', ''),
  ('ab200000-0000-4000-8000-000000000004', 'ab100000-0000-4000-8000-000000000001', null, 'Clean duplicate', ''),
  ('ab200000-0000-4000-8000-000000000005', 'ab100000-0000-4000-8000-000000000001', null, 'Private duplicate', 'Keep on original');
insert into student_relationships(student_id, user_id, relationship, can_view_finance)
values ('ab200000-0000-4000-8000-000000000001', 'ab000000-0000-4000-8000-000000000003', 'guardian', true);
insert into student_pricing_rules(id, studio_id, student_id, price_minor, reason)
values ('ab300000-0000-4000-8000-000000000001', 'ab100000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000001', 2500, 'Synthetic pricing reason');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000002', true);
select is((select internal_notes from students where id = 'ab200000-0000-4000-8000-000000000001'),
  '', 'Student retains row access without private notes');
select is((select reason from student_pricing_rules where id = 'ab300000-0000-4000-8000-000000000001'),
  '', 'Student retains rate access without its private reason');
select is(coach_student_private_fields(true, true), '{"notes":{},"rateReasons":{}}'::jsonb,
  'A learner cannot read coach-only fields via the checked RPC');
select set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000003', true);
select is((select reason from student_pricing_rules where id = 'ab300000-0000-4000-8000-000000000001'),
  '', 'An authorized finance viewer cannot see the private reason');
select throws_ok($$select body from private.student_admin_notes$$,
  '42501', 'permission denied for schema private', 'Authenticated roles cannot read the private notes table');
select is(coach_student_private_fields(true, true), '{"notes":{},"rateReasons":{}}'::jsonb,
  'A guardian cannot read the private fields RPC');
select set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000004', true);
select is(coach_student_private_fields(true, true), '{"notes":{},"rateReasons":{}}'::jsonb,
  'An unrelated coach cannot see private fields in another studio');

select set_config('request.jwt.claim.sub', 'ab000000-0000-4000-8000-000000000001', true);
select is(coach_student_private_fields(true, false)->'notes'->>'ab200000-0000-4000-8000-000000000001',
  'Synthetic admin note', 'Assigned coach retains note access');
select is(coach_student_private_fields(false, true)->'rateReasons'->>'ab300000-0000-4000-8000-000000000001',
  'Synthetic pricing reason', 'Assigned coach retains rate-reason access');
set local role service_role;
update students set internal_notes = 'Updated synthetic note' where id = 'ab200000-0000-4000-8000-000000000001';
update student_pricing_rules set reason = 'Updated synthetic reason' where id = 'ab300000-0000-4000-8000-000000000001';
update students set full_name = 'Edited Learner' where id = 'ab200000-0000-4000-8000-000000000001';
set local role authenticated;
select is(coach_student_private_fields(true, true)->'notes'->>'ab200000-0000-4000-8000-000000000001',
  'Updated synthetic note', 'An unrelated edit preserves the updated private note');
select is(coach_student_private_fields(true, true)->'rateReasons'->>'ab300000-0000-4000-8000-000000000001',
  'Updated synthetic reason', 'The established pricing editor write updates the private reason');
set local role service_role;
update students set internal_notes = '' where id = 'ab200000-0000-4000-8000-000000000001';
set local role authenticated;
select ok(not (coach_student_private_fields(true, false)->'notes' ? 'ab200000-0000-4000-8000-000000000001'),
  'The coach can explicitly clear a private note');

select throws_ok($$select merge_studio_students('ab200000-0000-4000-8000-000000000002', 'ab200000-0000-4000-8000-000000000001')$$,
  'P0001', 'REVIEW_REQUIRED: student_merge_access', 'Identity and relationship combinations require review');
select throws_ok($$select merge_studio_students('ab200000-0000-4000-8000-000000000002', 'ab200000-0000-4000-8000-000000000005')$$,
  'P0001', 'REVIEW_REQUIRED: student_merge_private_records', 'A private source record is retained for review');
select is(merge_studio_students('ab200000-0000-4000-8000-000000000002', 'ab200000-0000-4000-8000-000000000004')->>'removedStudentId',
  'ab200000-0000-4000-8000-000000000004', 'An ordinary unlinked duplicate can still merge');

reset role;
insert into lessons(id, studio_id, student_id, topic, starts_at, ends_at, status, location_type, location_label)
values
  ('ab400000-0000-4000-8000-000000000001', 'ab100000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000001',
    'Shared', now()+interval '2 days', now()+interval '2 days 1 hour', 'scheduled', 'virtual', 'Meet'),
  ('ab400000-0000-4000-8000-000000000002', 'ab100000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000003',
    'Solo', now()+interval '3 days', now()+interval '3 days 1 hour', 'scheduled', 'virtual', 'Meet');
insert into lesson_participants(lesson_id, student_id, display_name, email, status)
values ('ab400000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000002', 'Sibling', 'sibling@example.test', 'confirmed');
select throws_ok($$select command_remove_student('ab200000-0000-4000-8000-000000000001', 1, 'ab000000-0000-4000-8000-000000000001')$$,
  'P0001', 'REVIEW_REQUIRED: student_shared_lessons', 'Removal cannot cancel a sibling occurrence');
select is((select status::text from lessons where id = 'ab400000-0000-4000-8000-000000000001'),
  'scheduled', 'Shared lesson remains scheduled');
select ok(not exists (select 1 from calendar_projections where lesson_id = 'ab400000-0000-4000-8000-000000000001'),
  'Blocked removal queues no shared Calendar change');
select is(command_remove_student('ab200000-0000-4000-8000-000000000003', 1, 'ab000000-0000-4000-8000-000000000001')->>'cancelledLessons',
  '1', 'Ordinary removal still cancels the solo occurrence');

insert into packages(id, student_id, name, credit_quantity, price_minor, currency)
values ('ab500000-0000-4000-8000-000000000001', 'ab200000-0000-4000-8000-000000000001', 'One-time package', 4, 40000, 'USD');
select throws_ok($$select process_stripe_checkout('evt_sh0_unpaid', 'checkout.session.completed',
  '{"data":{"object":{"id":"cs_sh0","payment_status":"unpaid"}}}', 'cs_sh0',
  'ab200000-0000-4000-8000-000000000001', 'ab500000-0000-4000-8000-000000000001', 40000, 'usd')$$,
  'P0001', 'VALIDATION_FAILED: Package Checkout payment or accepted terms could not be verified.', 'Unpaid session does not issue credit');
select throws_ok($$select process_stripe_checkout('evt_sh0_wrong_amount', 'checkout.session.completed',
  '{"data":{"object":{"id":"cs_sh0","payment_status":"paid"}}}', 'cs_sh0',
  'ab200000-0000-4000-8000-000000000001', 'ab500000-0000-4000-8000-000000000001', 39000, 'usd')$$,
  'P0001', 'VALIDATION_FAILED: Package Checkout payment or accepted terms could not be verified.', 'Mismatched settlement is rejected');
select is(package_credit_balance('ab500000-0000-4000-8000-000000000001'), 0, 'Rejected settlements left no credit');
select is(process_stripe_checkout('evt_sh0_paid', 'checkout.session.async_payment_succeeded',
  '{"data":{"object":{"id":"cs_sh0","payment_status":"paid","payment_intent":"pi_sh0"}}}', 'cs_sh0',
  'ab200000-0000-4000-8000-000000000001', 'ab500000-0000-4000-8000-000000000001', 40000, 'usd')->>'duplicate',
  'false', 'Delayed paid settlement issues credit');
select is(process_stripe_checkout('evt_sh0_replay', 'checkout.session.completed',
  '{"data":{"object":{"id":"cs_sh0","payment_status":"paid","payment_intent":"pi_sh0"}}}', 'cs_sh0',
  'ab200000-0000-4000-8000-000000000001', 'ab500000-0000-4000-8000-000000000001', 40000, 'usd')->>'duplicate',
  'true', 'A second event for the same checkout is a no-op');
select is(package_credit_balance('ab500000-0000-4000-8000-000000000001'), 4, 'Exactly the purchased quantity was issued');
select is((select count(*) from payment_entries where external_reference = 'cs_sh0'), 1::bigint, 'Only one payment was recorded');

select * from finish();
rollback;
