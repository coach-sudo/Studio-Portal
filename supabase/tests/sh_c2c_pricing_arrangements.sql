begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions;
select plan(1);

do $$
declare
  studio_id_test uuid:=gen_random_uuid();
  coach uuid:=gen_random_uuid();
  another uuid:=gen_random_uuid();
  learner uuid:=gen_random_uuid();
  sibling uuid:=gen_random_uuid();
  service_id_test uuid:=gen_random_uuid();
  another_service uuid:=gen_random_uuid();
  booked uuid;
  previous_id uuid;
  scheduled_id uuid;
  formal_start timestamptz:=now()+interval '5 days';
  formal_end timestamptz:=now()+interval '14 days';
  original jsonb;
  scheduled jsonb;
  rate_fields jsonb;
begin
  insert into auth.users(id,email) values(coach,coach||'@example.test'),(another,another||'@example.test');
  insert into public.studios(id,name,slug) values(studio_id_test,'Synthetic pricing studio',studio_id_test::text);
  insert into public.memberships(user_id,studio_id,role,display_name) values(coach,studio_id_test,'coach','Synthetic coach');
  insert into public.students(id,studio_id,full_name,special_pricing_enabled)
    values(learner,studio_id_test,'Synthetic learner',true),(sibling,studio_id_test,'Separate learner',true);
  insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,currency)
    values(service_id_test,studio_id_test,'studio-hour','Private one-hour service','private',60,6000,'USD'),
      (another_service,studio_id_test,'studio-half-hour','Private half-hour service','private',30,4000,'USD');
  insert into public.lessons(studio_id,student_id,service_id,topic,starts_at,ends_at,status,
    location_type,location_label,source_provider,price_minor,paid_minor,payment_status)
    values(studio_id_test,learner,service_id_test,'Accepted price',now()+interval '2 days',now()+interval '2 days 1 hour',
      'scheduled','virtual','Synthetic','studio',6000,0,'due') returning id into booked;

  original:=public.save_student_rate_arrangement(studio_id_test,learner,service_id_test,coach,0,
    '{"priceMinor":5000,"reason":"Confidential existing terms"}','existing-rate');
  previous_id:=(original#>>'{rule,id}')::uuid;
  scheduled:=public.save_student_rate_arrangement(studio_id_test,learner,service_id_test,coach,1,
    jsonb_build_object('startsAt',formal_start,'endsAt',formal_end,'priceMinor',4200,'reason','Private future terms'),
    'future-rate',previous_id);
  scheduled_id:=(scheduled#>>'{rule,id}')::uuid;
  if public.read_student_lesson_rate(studio_id_test,learner,service_id_test,formal_start-interval '1 day')->>'price_minor' is distinct from '5000' or
     public.read_student_lesson_rate(studio_id_test,learner,service_id_test,formal_start)->>'price_minor' is distinct from '4200' or
     public.read_student_lesson_rate(studio_id_test,learner,service_id_test,formal_end+interval '1 day') is not null or
     public.read_student_lesson_rate(studio_id_test,sibling,service_id_test,formal_start) is not null or
     public.read_student_lesson_rate(studio_id_test,learner,another_service,formal_start) is not null then
    raise exception 'Pricing dates or boundaries were not preserved';
  end if;
  rate_fields:=public.read_student_lesson_rate(studio_id_test,learner,service_id_test,formal_start);
  if rate_fields?'reason' or (select reason from public.student_pricing_rules where id=scheduled_id)<>'' or
     (select reason from private.student_rate_reasons where rule_id=scheduled_id) <> 'Private future terms' or
     has_function_privilege('authenticated','public.read_student_lesson_rate(uuid,uuid,uuid,timestamptz)','EXECUTE') then
    raise exception 'Confidential pricing escaped its controls';
  end if;
  if public.save_student_rate_arrangement(studio_id_test,learner,service_id_test,coach,1,
      jsonb_build_object('startsAt',formal_start,'endsAt',formal_end,'priceMinor',4200,'reason','Private future terms'),
      'future-rate',previous_id)->>'auditEventId' is distinct from scheduled->>'auditEventId' then
    raise exception 'Rate change was not idempotent';
  end if;
  begin
    perform public.save_student_rate_arrangement(studio_id_test,learner,service_id_test,another,1,
      '{"endOnly":true}','other-rate',scheduled_id);
    raise exception 'Unauthorized identity changed pricing';
  exception when others then
    if sqlerrm<>'FORBIDDEN' then raise; end if;
  end;
  perform public.save_student_rate_arrangement(studio_id_test,learner,service_id_test,coach,1,
    '{"endOnly":true}','cancel-future-rate',scheduled_id);
  if public.read_student_lesson_rate(studio_id_test,learner,service_id_test,formal_start)->>'price_minor' is distinct from '5000'
    or (select price_minor from public.lessons where id=booked)<>6000 then
    raise exception 'Cancellation or historical price preservation failed';
  end if;
end $$;

select pass('Scheduled and grandfathered rates, scoped access, durable snapshots, and safe cancellation');
select * from finish();
rollback;
