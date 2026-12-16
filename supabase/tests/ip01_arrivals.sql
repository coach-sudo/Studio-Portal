begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(1);
do $$
declare
 studio uuid:=gen_random_uuid(); coach uuid:=gen_random_uuid(); learner uuid:=gen_random_uuid();
 payer uuid:=gen_random_uuid(); guardian uuid:=gen_random_uuid(); student uuid:=gen_random_uuid(); lesson uuid:=gen_random_uuid();
 cfg jsonb; req jsonb; portal jsonb; lot uuid:=gen_random_uuid(); guest uuid:=gen_random_uuid(); bk uuid:=gen_random_uuid(); svc uuid:=gen_random_uuid(); slot uuid:=gen_random_uuid(); hash text:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''); saved jsonb;
begin
 if has_function_privilege('anon','public.ip01_arrival(jsonb)','execute') or has_function_privilege('authenticated','public.ip01_arrival(jsonb)','execute')
 or has_table_privilege('authenticated','lesson_ops.arrival','select') then raise exception 'grant leak'; end if;
 insert into auth.users(id,email) select u,u||'@example.test' from unnest(array[coach,learner,payer,guardian]) u;
 insert into public.studios(id,name,slug) values(studio,'Synthetic review studio',studio::text);
 insert into public.memberships(user_id,studio_id,role,display_name) values(coach,studio,'coach','Coach');
 insert into public.students(id,studio_id,user_id,full_name,email) values(student,studio,learner,'Synthetic learner',learner||'@example.test');
 insert into public.student_relationships(student_id,user_id,relationship,can_view_finance,can_view_schedule,can_manage_lessons) values
 (student,payer,'payer',true,false,false),(student,guardian,'guardian',false,true,true);
 cfg:='{"city":"Demo City","message":"Public","street":"Secret","entry":"Access","country":"Test"}';
 req:=jsonb_build_object('studio',studio,'op','save','actor',coach,'enabled',true,'details',cfg);
 if public.ip01_arrival(req||jsonb_build_object('actor',payer)) is not null then raise exception 'payer write'; end if;
 saved:=public.ip01_arrival(req);
 if public.ip01_arrival(req||'{"op":"public"}')-'revision' is distinct from '{"label":"Demo City","message":"Public"}'::jsonb then raise exception 'public';end if;
 insert into public.lessons(id,student_id,studio_id,topic,starts_at,ends_at,status,location_type,meeting_provider,location_label,price_minor,payment_status)
 values(lesson,student,studio,'Synthetic',now()+interval '5 days',now()+interval '5 days 1 hour','scheduled','in_person','in_person','',6000,'due');
 if lesson_ops.dependencies(lesson) ? 'lesson_ops.arrival.lesson_id' then raise exception 'snapshot blocks corrections'; end if;
 portal:=jsonb_build_object('actor',learner,'lesson',lesson,'op','view');
 req:=jsonb_build_object('actor',coach,'lesson',lesson);
 if public.ip01_arrival(portal) ? 'details' then raise exception 'unpaid'; end if;
 perform public.ip01_arrival(req||'{"op":"release"}');
 if not (lesson_ops.dependencies(lesson) ? 'arrival_history') then raise exception 'missing release history'; end if;
 if public.ip01_arrival(portal)#>>'{details,street}' is distinct from 'Secret' then raise exception 'override'; end if;
 if public.ip01_arrival(portal||jsonb_build_object('actor',payer)) is not null then raise exception 'payer';end if;
 if public.ip01_arrival(portal||jsonb_build_object('actor',guardian))#>>'{details,street}' is distinct from 'Secret' then raise exception 'guardian';end if;
 delete from public.student_relationships where user_id=guardian;
 if public.ip01_arrival(portal||jsonb_build_object('actor',guardian)) is not null then raise exception 'removed';end if;
 perform public.ip01_arrival(req||'{"op":"revoke"}');
 if public.ip01_arrival(portal) ? 'details' then raise exception 'revocation';end if;
 update public.lessons set payment_status='partially_paid',paid_minor=3000 where id=lesson;
 if public.ip01_arrival(portal) ? 'details' then raise exception 'partial';end if;
 update public.lessons set payment_status='paid',paid_minor=6000 where id=lesson;
 if public.ip01_arrival(portal)#>>'{details,street}' is distinct from 'Secret' then raise exception 'paid';end if;
 insert into public.students(id,studio_id,full_name,email) values(guest,studio,'Guest',guest||'@example.test');
 insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,currency,location_options)
 values(svc,studio,'demo','Demo','private',60,6000,'USD',array['google_meet','in_person']);
 begin
   insert into public.bookings(studio_id,reference,service_id,guest_name,guest_email,starts_at,ends_at,timezone,location,status,payment_policy,payment_status,total_minor,paid_minor,currency,policy_snapshot,manage_token_hash)
   values(studio,bk::text,svc,'Guest',guest||'@example.test',now()+interval '6 days',now()+interval '6 days 1 hour','UTC','in_person','pending_payment','pay_now','processing',6000,0,'USD',jsonb_build_object('arrivalRevision',gen_random_uuid()),hash);
   raise exception 'stale review accepted';
 exception when others then if sqlerrm not like 'VERSION_CONFLICT:%' then raise; end if; end;
 insert into public.bookings(id,studio_id,reference,service_id,student_id,guest_name,guest_email,starts_at,ends_at,timezone,location,status,payment_policy,payment_status,total_minor,paid_minor,currency,policy_snapshot,pricing_snapshot,manage_token_hash,stripe_checkout_session_id)
 values(bk,studio,bk::text,svc,guest,'Guest',guest||'@example.test',now()+interval '6 days',now()+interval '6 days 1 hour','UTC','in_person','pending_payment','pay_now','processing',6000,0,'USD',jsonb_build_object('arrivalRevision',saved->>'revision','arrivalGuest',true),'{}',hash,bk::text);
 insert into public.lessons(id,student_id,studio_id,topic,starts_at,ends_at,status,location_type,meeting_provider,location_label,price_minor,payment_status)
 values(slot,guest,studio,'Guest',now()+interval '6 days',now()+interval '6 days 1 hour','scheduled','in_person','in_person','',6000,'due');
 insert into public.lesson_participants(lesson_id,booking_id,student_id,display_name,email,status)
 values(slot,bk,guest,'Guest',guest||'@example.test','confirmed');
 update public.bookings set status='confirmed' where id=bk;
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash)) ? 'details' then raise exception 'pending';end if;
 update public.bookings set payment_status='failed' where id=bk;
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash)) ? 'details' then raise exception 'failed';end if;
 update public.bookings set payment_status='paid',paid_minor=6000 where id=bk;
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash))#>>'{details,street}' is distinct from 'Secret' then raise exception 'verified guest';end if;
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',bk)) is not null then raise exception 'guest id';end if;
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash,'preview',true)) ? 'details' then raise exception 'preview';end if;
 insert into public.packages(id,student_id,name,auto_apply) values(lot,guest,'Studio credits',false);
 insert into public.package_credit_entries(package_id,kind,quantity,reason) values(lot,'adjustment',4,'Synthetic grant');
 update public.bookings set payment_policy='credits',paid_minor=0 where id=bk;
 update public.lessons set package_id=lot,paid_minor=0,payment_status='paid_by_credit' where id=slot;
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash)) ? 'details' then raise exception 'unreserved';end if;
 insert into public.package_credit_entries(package_id,lesson_id,covered_student_id,kind,quantity,reason) values(lot,slot,guest,'reservation',-1,'Synthetic reservation');
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash))#>>'{details,street}' is distinct from 'Secret' then raise exception 'reservation';end if;
 update public.bookings set pricing_snapshot='{"locationUpchargeMinor":2000}' where id=bk;
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash)) ? 'details' then raise exception 'uncovered surcharge';end if;
 update public.bookings set pricing_snapshot='{}' where id=bk;
 perform public.ip01_arrival(jsonb_build_object('op','review','session',bk));
 if public.ip01_arrival(jsonb_build_object('op','guest','hash',hash)) ? 'details' then raise exception 'review';end if;
 saved:=public.ip01_arrival(jsonb_build_object('studio',studio,'actor',coach,'op','save','enabled',false,'revision',saved->>'revision','details',cfg||'{"street":"Other","custom":"District"}'));
 if public.ip01_arrival(jsonb_build_object('studio',studio,'op','public')) is not null or public.ip01_arrival(portal)#>>'{details,street}' is distinct from 'Secret' then raise exception 'disabled snapshot';end if;
 insert into public.calendar_projections(lesson_id,status,external_event_id,external_version,projected_version,next_attempt_at)
 select lesson,'projected','existing-ip01-event','existing-revision',version,now()+interval '1 day'
 from public.lessons where id=lesson;
 perform public.ip01_arrival(req||'{"op":"apply"}');
 if not exists(select from public.calendar_projections p join public.lessons l on l.id=p.lesson_id
   where l.id=lesson and p.status='queued' and p.next_attempt_at<=now()
     and p.external_event_id='existing-ip01-event' and p.external_version='existing-revision'
     and p.projected_version=l.version-1 and l.location_label='In person · District') then
   raise exception 'calendar location update was not queued on the existing event';
 end if;
 update public.calendar_projections set status='review_required' where lesson_id=lesson;
 perform public.ip01_arrival(jsonb_build_object('studio',studio,'actor',coach,'op','save','enabled',false,'revision',saved->>'revision','details',cfg||'{"street":"Other","custom":"New District"}'));
 perform public.ip01_arrival(req||'{"op":"apply"}');
 if not exists(select from public.calendar_projections where lesson_id=lesson and status='review_required') then
   raise exception 'calendar review hold was cleared by location update';
 end if;
 if public.ip01_arrival(portal)#>>'{details,street}' is distinct from 'Other' then raise exception 'explicit update';end if;
 update public.lessons set payment_status='refunded' where id=lesson;
 if public.ip01_arrival(portal) ? 'details' then raise exception 'reversal';end if;
 update public.lessons set payment_status='waived',paid_minor=0 where id=lesson;
 if public.ip01_arrival(portal)#>>'{details,street}' is distinct from 'Other' then raise exception 'waived';end if;
 update public.lessons set status='cancelled' where id=lesson;
 if public.ip01_arrival(portal) is not null then raise exception 'cancelled';end if;
end $$;
select pass('IP-01 private snapshots, attendance and financial checks');
select * from finish();
rollback;
