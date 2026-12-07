-- Existing rows stay on hold by default at cutover. PostgreSQL adds this
-- constant default without updating queued records or firing their triggers.
alter table public.outbox_messages add column delivery_mode text not null default 'held'
  check (delivery_mode in ('held','automated','manual','transactional'));
alter table public.outbox_messages alter column delivery_mode set default 'automated';

create index outbox_intentional_delivery_due on public.outbox_messages
  (delivery_mode, priority desc, send_at, id)
  where delivery_mode in ('manual','transactional') and status in ('queued','failed')
    and delivery_provider_started_at is null and notification_batch_id is null;

create function public.claim_intentional_email(
  p_mode text, p_limit integer, p_ids uuid[] default null
) returns setof public.outbox_messages
language sql security invoker set search_path = '' as $$
  with claimed as (
    select m.id from public.outbox_messages m
    where p_mode in ('manual','transactional') and m.delivery_mode=p_mode
      and m.channel='email' and m.status in ('queued','failed')
      and m.delivery_provider_started_at is null and m.notification_batch_id is null
      and m.send_at<=now() and coalesce(m.next_attempt_at,now())<=now()
      and (p_ids is null or m.id=any(p_ids))
    order by m.priority desc,m.send_at,m.id
    limit least(greatest(p_limit,1),50) for update skip locked
  )
  update public.outbox_messages m set status='sending',attempts=m.attempts+1,updated_at=now()
  from claimed where m.id=claimed.id returning m.*;
$$;
revoke all on function public.claim_intentional_email(text,integer,uuid[]) from public,anon,authenticated;
grant execute on function public.claim_intentional_email(text,integer,uuid[]) to service_role;

create or replace function workspace_internal.collect_notification_batch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  preference public.notification_batch_preferences;
  chosen workspace_internal.notification_batches;
  learner public.students;
  household_user uuid;
  contact uuid;
  member_count integer;
  principal_key text;
  mailbox text := lower(trim(new.recipient));
  observed_at timestamptz;
  due timestamptz;
  event_start timestamptz;
  previous_start timestamptz;
begin
  if new.delivery_mode <> 'automated' or new.channel <> 'email' or new.status <> 'queued' or new.student_id is null
    or new.campaign_id is not null or new.dedupe_key is null or new.dedupe_key like 'manual:%'
    or coalesce(new.recipient_intent, '') not in (
      'lesson_confirmation','schedule_change','cancellation','assignment','lesson_content'
    )
    or new.send_at > clock_timestamp() + interval '1 minute'
  then return new; end if;
  select * into preference from public.notification_batch_preferences where studio_id = new.studio_id;
  if not coalesce(preference.enabled, false) then return new; end if;
  select * into learner from public.students where id = new.student_id and studio_id = new.studio_id;
  if not found then return new; end if;
  if lower(trim(coalesce(learner.email, ''))) = mailbox then
    principal_key := 'student:' || learner.id;
  else
    -- An ambiguous mailbox never grants authority to combine records.
    select count(*), min(id::text)::uuid, min(user_id::text)::uuid
      into member_count, contact, household_user
    from public.linked_contacts where studio_id = new.studio_id and student_id = new.student_id
      and lower(trim(email)) = mailbox and portal_enabled and can_receive_notifications
      and case when new.recipient_intent in ('assignment','lesson_content')
        then can_view_work else can_view_schedule end;
    if member_count <> 1 then return new; end if;
    principal_key := case when preference.household and household_user is not null
      then 'household:' || household_user else 'contact:' || contact end;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(new.studio_id::text || ':' || mailbox || ':' || principal_key, 0));
  observed_at := clock_timestamp();
  select * into chosen from workspace_internal.notification_batches b
    where b.studio_id = new.studio_id and b.recipient = mailbox and b.principal = principal_key
      and b.status = 'collecting' and b.due_at > observed_at
      and not exists (
        select 1 from public.outbox_messages m
        where m.notification_batch_id=b.id and m.delivery_mode='held'
      )
    order by b.due_at limit 1 for update;
  due := coalesce(chosen.due_at, observed_at + make_interval(mins => preference.window_minutes));
  if new.recipient_intent in ('lesson_confirmation','schedule_change','cancellation') then
    -- A moved lesson may previously have been imminent. Missing prior timing stays immediate.
    if new.recipient_intent = 'schedule_change' then
      select (a.before_state->>'starts_at')::timestamptz into previous_start
      from lesson_ops.effects e join public.audit_events a
        on a.entity_id=e.lesson_id and a.correlation_id=e.correlation_id
      where e.id::text=new.entity_snapshot->>'changeId' and e.lesson_id=new.lesson_id
        and a.studio_id=new.studio_id and a.action='lesson.rescheduled'
      order by a.created_at desc limit 1;
      if previous_start is null then return new; end if;
    end if;
    event_start := least(nullif(new.entity_snapshot->>'startsAt', '')::timestamptz, previous_start);
    if event_start is null or event_start <= due + interval '1 hour' then return new; end if;
  end if;
  if chosen.id is not null and (
    select count(*) from public.outbox_messages where notification_batch_id=chosen.id
  ) >= 20 then chosen := null; end if;
  if chosen.id is null then
    insert into workspace_internal.notification_batches(studio_id, recipient, principal, due_at)
      values (new.studio_id, mailbox, principal_key, due) returning * into chosen;
  end if;
  new.notification_batch_id := chosen.id;
  new.send_at := chosen.due_at;
  return new;
end $$;

create or replace function public.claim_booking_reminders(batch_size integer default 50)
returns setof public.outbox_messages language plpgsql security definer set search_path = '' as $$
begin
  return query with claimed as (
    select id from public.outbox_messages
    where delivery_mode='automated' and status in ('approved','queued','failed') and delivery_provider_started_at is null
      and notification_batch_id is null and send_at<=now() and coalesce(next_attempt_at,now())<=now()
    order by priority desc,send_at,id for update skip locked limit batch_size
  )
  update public.outbox_messages o set status='sending',attempts=attempts+1,updated_at=now()
  from claimed where o.id=claimed.id returning o.*;
end $$;

create or replace function public.claim_notification_batches(p_limit integer default 3)
returns table(id uuid, studio_id uuid, recipient text, principal text, lease_id uuid)
language sql security definer set search_path = '' as $$
  with expired as (
    select b.id from workspace_internal.notification_batches b
      where b.status='processing' and b.provider_started_at is not null and b.lease_until<=now()
      order by b.lease_until limit 50 for update skip locked
  ), stalled as (
    update workspace_internal.notification_batches b set status='unverified'
      from expired e where b.id=e.id returning b.id
  ), held as (
    update public.outbox_messages m set status='failed', last_error='delivery_outcome_unverified',
      updated_at=now(), version=version+1
      from stalled s where m.notification_batch_id=s.id and m.status='sending'
  ), ready as (
    select b.id from workspace_internal.notification_batches b
      where b.provider_started_at is null and b.due_at <= now()
        and (b.next_attempt_at is null or b.next_attempt_at<=now())
        and (b.status = 'collecting' or (b.status='processing' and b.lease_until<=now()))
        and not exists (
          select 1 from public.outbox_messages m
          where m.notification_batch_id=b.id and m.delivery_mode='held'
        )
      order by b.due_at, b.id limit least(greatest(p_limit,1),10) for update skip locked
  )
  update workspace_internal.notification_batches b
    set status='processing', lease_id=gen_random_uuid(), lease_until=now()+interval '2 minutes',
        attempts=b.attempts+1
    from ready where b.id=ready.id
    returning b.id,b.studio_id,b.recipient,b.principal,b.lease_id;
$$;


-- Preserve the old RPC signature while enforcing the same historical hold.
create or replace function public.claim_outbox_messages(batch_size integer default 10)
returns setof public.outbox_messages
language sql security definer set search_path='' as $$
  select * from public.claim_booking_reminders(batch_size);
$$;

create or replace function public.studio_health_retry(
  p_studio uuid,p_actor uuid,p_issue uuid,p_correlation uuid,p_service text
) returns text language plpgsql security definer set search_path='' as $$
declare h studio_health_internal.issues; target uuid; changed uuid; locked_lesson uuid; checking boolean;
begin
  if not exists(select 1 from public.memberships where studio_id=p_studio and user_id=p_actor and role='coach')
    then raise exception 'FORBIDDEN'; end if;
  select lease_until>now() into checking from studio_health_internal.checkpoints where studio_id=p_studio for update;
  if checking then return 'check_in_progress'; end if;
  if (select count(*) from public.audit_events where studio_id=p_studio
    and action in ('system_health.retry_calendar','system_health.retry_email')
    and created_at>now()-interval '15 minutes')>=10 then return 'retry_limit'; end if;
  select * into h from studio_health_internal.issues where studio_id=p_studio and id=p_issue for update;
  if not found or h.service<>p_service then return 'not_eligible'; end if;
  if h.resolved_at is not null then return 'already_resolved'; end if;
  if exists(select 1 from public.audit_events where studio_id=p_studio and entity_id=p_issue
    and action in ('system_health.retry_calendar','system_health.retry_email')
    and created_at>now()-interval '15 minutes') then return 'recent_retry'; end if;
  target:=(h.evidence->>'recordId')::uuid;
  if p_service='calendar' then
    -- Match the established lesson -> projection lock order. The worker owns the
    -- external event identity, claimed lesson version and conflict checks.
    select l.id into locked_lesson from public.lessons l
    join public.calendar_projections p on p.lesson_id=l.id
    where p.id=target and l.studio_id=p_studio for update of l;
    update public.calendar_projections p set status='queued',next_attempt_at=now()
      where p.id=target and p.lesson_id=locked_lesson and p.status='failed'
        and (p.claim_until is null or p.claim_until<=now())
        and p.last_error ~ '^calendar_(sync_failed|timeout|(lookup|write|delete)_(408|409|412|429|5[0-9]{2}))$'
        and not exists(select 1 from public.sync_conflicts c where c.studio_id=p_studio
          and c.entity_type='lesson' and c.entity_id=p.lesson_id and c.status='open')
      returning p.id into changed;
    if changed is null and exists(select 1 from public.calendar_projections p where p.id=target
      and p.lesson_id=locked_lesson and p.status='projected') then return 'already_resolved'; end if;
  elsif p_service='email' then
    update public.outbox_messages m set status='queued',next_attempt_at=now(),updated_at=now()
      where m.id=target and m.studio_id=p_studio and m.channel='email' and m.status='failed'
        and m.delivery_mode <> 'held' and m.last_error='delivery_preflight_failed' and m.delivery_provider_started_at is null
        and m.campaign_id is null and (m.event_key in ('invoice.issued','booking.confirmed.student','booking.cancelled.student','booking.rescheduled.student')
          or m.recipient_intent in ('lesson_confirmation','schedule_change','cancellation','account_access','payment_failed'))
        and not exists(select 1 from public.delivery_attempts d where d.outbox_message_id=m.id and d.succeeded)
      returning m.id into changed;
    if changed is null and exists(select 1 from public.outbox_messages where id=target
      and studio_id=p_studio and status='sent') then return 'already_resolved'; end if;
  else
    return 'not_eligible';
  end if;
  if changed is null then return 'not_eligible'; end if;
  insert into public.audit_events(studio_id,actor_id,action,entity_id,entity_type,reason,correlation_id,source)
  values(p_studio,p_actor,'system_health.retry_'||p_service,p_issue,'system_health_issue',
    'Coach queued one eligible recovery',p_correlation::text,'coach');
  update studio_health_internal.issues set evidence=jsonb_set(evidence,'{phase}','"queued"')
    where studio_id=p_studio and id=p_issue;
  return 'queued';
end $$;
