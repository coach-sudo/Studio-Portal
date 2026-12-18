-- Remove one unused schedule while retaining its cancelled lesson records for calendar sync.
create function public.command_delete_class_offering(actor uuid, target uuid, expected_version integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item public.service_offerings;
  ids uuid[];
begin
  select o.* into item from public.service_offerings o
    join public.booking_services s on s.id=o.service_id and s.studio_id=o.studio_id
    where o.id=target and s.category='group_class'
      and exists (select 1 from public.memberships m where m.studio_id=o.studio_id
                  and m.user_id=actor and m.role='coach')
    for update of o;
  if not found then raise exception 'FORBIDDEN'; end if;
  if item.version is distinct from expected_version then
    raise exception 'VERSION_CONFLICT:%', expected_version;
  end if;
  perform 1 from public.lessons where offering_id=target order by id for update;
  select coalesce(array_agg(id),'{}') into ids from public.lessons where offering_id=target;
  if item.starts_at<=now() or not (ids @> item.lesson_ids and ids <@ item.lesson_ids)
    or exists(select 1 from public.lessons where offering_id=target and
      (studio_id<>item.studio_id or service_id is distinct from item.service_id
       or status<>'scheduled' or starts_at<=now() or student_id is not null)) then
    raise exception 'VALIDATION_FAILED: Only unused upcoming class dates can be deleted.';
  end if;
  if item.enrolled>0 or exists(select 1 from public.bookings where offering_id=target)
    or exists(select 1 from public.lesson_participants where lesson_id=any(ids))
    or exists(select 1 from public.booking_holds where offering_id=target and status='active' and expires_at>now())
    or exists(select 1 from public.offering_messages where offering_id=target)
    or exists(select 1 from public.conversations where offering_id=target) then
    raise exception 'VALIDATION_FAILED: This class has registration or message history, or a checkout in progress.';
  end if;
  perform 1 from public.calendar_projections where lesson_id=any(ids) for update;
  if exists(select 1 from public.calendar_projections where lesson_id=any(ids)
    and (claim_until>now() or status='projecting')) then
    raise exception 'VALIDATION_FAILED: Calendar sync is running. Try again after it finishes.';
  end if;
  update public.lessons set status='cancelled',version=version+1,updated_at=now(),offering_id=null
    where id=any(ids);
  insert into lesson_ops.lesson_record_state(lesson_id,studio_id,archived_at,archived_by)
    select unnest(ids),item.studio_id,now(),actor;
  insert into public.calendar_projections(lesson_id,status)
    select unnest(ids),'queued'
    on conflict(lesson_id) do update set status='queued',last_error=null,next_attempt_at=null,attempts=0;
  delete from public.service_offerings where id=target;
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state)
    values(item.studio_id,actor,'class.offering_deleted','service_offering',target,
      'Removed unused class dates',target::text,'booking-admin',
      jsonb_build_object('serviceId',item.service_id,'lessonIds',ids,'startsAt',item.starts_at));
  return jsonb_build_object('id',target,'deleted',true);
end $$;
revoke all on function public.command_delete_class_offering(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.command_delete_class_offering(uuid,uuid,integer) to service_role;
