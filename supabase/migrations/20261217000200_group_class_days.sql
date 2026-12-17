-- One registration, one capacity counter and one calendar lesson per class day.
create function public.command_create_class_days(
  actor uuid, target_service uuid, offering_title text, days jsonb, seat_capacity integer,
  overview text default '', meeting text default null, resources jsonb default '[]'
) returns public.service_offerings
language plpgsql security definer set search_path = '' as $$
declare
  svc public.booking_services;
  result public.service_offerings;
  zone text;
  slot jsonb;
  start_time timestamptz;
  end_time timestamptz;
  previous_end timestamptz;
  lesson_key uuid;
  ids uuid[] := '{}';
begin
  select * into svc from public.booking_services
    where id = target_service and category = 'group_class' and exists (select 1 from public.memberships m where m.studio_id=booking_services.studio_id and m.user_id=actor and m.role='coach');
  if svc.id is null then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(days) is distinct from 'array' or jsonb_array_length(days) not between 1 and 52
    or coalesce(seat_capacity,0) < 1 or nullif(trim(offering_title),'') is null
    then raise exception 'VALIDATION_FAILED: Check class dates, name and capacity.'; end if;
  select timezone into zone from public.studios where id = svc.studio_id;
  perform pg_advisory_xact_lock(hashtext(svc.studio_id::text));
  for slot in select value from jsonb_array_elements(days) loop
    start_time := (slot->>'startsAt')::timestamptz;
    end_time := (slot->>'endsAt')::timestamptz;
    if start_time is null or end_time is null or not isfinite(start_time) or not isfinite(end_time)
      or start_time <= now() or end_time <= start_time
      or (start_time at time zone zone)::date <> (end_time at time zone zone)::date
      or (start_time at time zone zone)::date <= (previous_end at time zone zone)::date
      then raise exception 'VALIDATION_FAILED: Use consecutive or later dates with valid start and end times.'; end if;
    if exists(select 1 from public.lessons l where l.studio_id=svc.studio_id and l.status='scheduled'
      and l.starts_at < end_time and l.ends_at > start_time)
      or exists(select 1 from public.booking_holds h where h.studio_id=svc.studio_id and h.status='active'
        and h.expires_at>now() and h.starts_at < end_time and h.ends_at > start_time)
      then raise exception 'SLOT_UNAVAILABLE'; end if;
    if previous_end is null then
      if start_time <= now()+make_interval(hours=>greatest(24,svc.minimum_notice_hours)) then raise exception 'SLOT_UNAVAILABLE'; end if;
      insert into public.service_offerings(studio_id,service_id,title,starts_at,ends_at,enrollment_closes_at,
        capacity,published,description,meeting_url,resource_links)
      values(svc.studio_id,svc.id,trim(offering_title),start_time,end_time,
        start_time-make_interval(hours=>greatest(24,svc.minimum_notice_hours)),seat_capacity,true,overview,meeting,resources)
      returning * into result;
    end if;
    insert into public.lessons(studio_id,student_id,topic,starts_at,ends_at,status,location_type,location_label,
      service_id,offering_id,meeting_provider,capacity)
    values(svc.studio_id,null,result.title,start_time,end_time,'scheduled',
      case when svc.default_location='in_person' then 'in_person' else 'virtual' end,
      case when svc.default_location='in_person' then 'Studio' else 'Google Meet' end,
      svc.id,result.id,svc.default_location,seat_capacity) returning id into lesson_key;
    ids := array_append(ids,lesson_key);
    insert into public.calendar_projections(lesson_id,status,conference_request_id)
    values(lesson_key,'queued',case when svc.default_location='google_meet' then 'meet-'||lesson_key::text end);
    previous_end := end_time;
  end loop;
  update public.service_offerings set lesson_ids=ids, ends_at=previous_end
    where id=result.id returning * into result;
  return result;
end $$;
revoke all on function public.command_create_class_days(uuid,uuid,text,jsonb,integer,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.command_create_class_days(uuid,uuid,text,jsonb,integer,text,text,jsonb) to service_role;
