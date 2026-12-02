create table public.notification_batch_preferences (
  studio_id uuid primary key references public.studios(id) on delete cascade,
  enabled boolean not null default false,
  window_minutes integer not null default 15 check (window_minutes between 1 and 60),
  household boolean not null default false
);
alter table public.notification_batch_preferences enable row level security;
revoke all on public.notification_batch_preferences from public, anon, authenticated;
grant select, insert, update on public.notification_batch_preferences to authenticated;
grant select on public.notification_batch_preferences to service_role;
create policy notification_batch_preferences_coach on public.notification_batch_preferences
  for all to authenticated using (public.is_studio_coach(studio_id))
  with check (public.is_studio_coach(studio_id));

create table workspace_internal.notification_batches (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  recipient text not null,
  principal text not null,
  due_at timestamptz not null,
  next_attempt_at timestamptz,
  lease_id uuid,
  lease_until timestamptz,
  provider_started_at timestamptz,
  status text not null default 'collecting'
    check (status in ('collecting','processing','sent','suppressed','unverified')),
  attempts integer not null default 0
);
alter table workspace_internal.notification_batches enable row level security;
revoke all on workspace_internal.notification_batches from public, anon, authenticated, service_role;
create index notification_batches_due on workspace_internal.notification_batches (due_at, id)
  where status in ('collecting','processing') and provider_started_at is null;
create index notification_batches_group on workspace_internal.notification_batches (studio_id, recipient, principal, due_at)
  where status = 'collecting';
alter table public.outbox_messages add column notification_batch_id uuid
  references workspace_internal.notification_batches(id) on delete set null;
create index outbox_notification_batch on public.outbox_messages(notification_batch_id)
  where notification_batch_id is not null;

-- Authenticated clients can read permitted queue rows. Outbox insertion goes
-- through server or transactional commands and never through direct client grants.
revoke insert on public.outbox_messages from anon, authenticated;

create function workspace_internal.collect_notification_batch() returns trigger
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
  if new.channel <> 'email' or new.status <> 'queued' or new.student_id is null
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
revoke all on function workspace_internal.collect_notification_batch() from public, anon, authenticated, service_role;
create trigger z_collect_notification_batch before insert on public.outbox_messages
  for each row execute function workspace_internal.collect_notification_batch();

create or replace function public.claim_booking_reminders(batch_size integer default 50)
returns setof public.outbox_messages language plpgsql security definer set search_path = '' as $$
begin
  return query with claimed as (
    select id from public.outbox_messages
    where status in ('approved','queued','failed') and delivery_provider_started_at is null
      and notification_batch_id is null and send_at<=now() and coalesce(next_attempt_at,now())<=now()
    order by priority desc,send_at,id for update skip locked limit batch_size
  )
  update public.outbox_messages o set status='sending',attempts=attempts+1,updated_at=now()
  from claimed where o.id=claimed.id returning o.*;
end $$;

create function public.claim_notification_batches(p_limit integer default 3)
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
      order by b.due_at, b.id limit least(greatest(p_limit,1),10) for update skip locked
  )
  update workspace_internal.notification_batches b
    set status='processing', lease_id=gen_random_uuid(), lease_until=now()+interval '2 minutes',
        attempts=b.attempts+1
    from ready where b.id=ready.id
    returning b.id,b.studio_id,b.recipient,b.principal,b.lease_id;
$$;

-- Snapshot must still include every pending member and each current row version.
create function public.start_notification_batch(p_batch uuid, p_lease uuid, p_plan jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  batch workspace_internal.notification_batches;
  pending integer;
  matched integer;
  deliver integer;
begin
  select * into batch from workspace_internal.notification_batches
    where id=p_batch and lease_id=p_lease and status='processing'
      and lease_until>now() and provider_started_at is null for update;
  if not found or not exists (
    select 1 from public.notification_batch_preferences p where p.studio_id=batch.studio_id and p.enabled
      and (batch.principal not like 'household:%' or p.household)
  ) then return false; end if;
  perform 1 from public.outbox_messages where notification_batch_id=p_batch order by id for update;
  select count(*) into pending from public.outbox_messages
    where notification_batch_id=p_batch and status in ('queued','failed');
  select count(*), count(*) filter (where d.reason is null) into matched, deliver
    from jsonb_to_recordset(p_plan) as d(id uuid, version integer, reason text)
    join public.outbox_messages m on m.id=d.id and m.version=d.version
    where m.notification_batch_id=p_batch and m.status in ('queued','failed')
      and m.studio_id=batch.studio_id and lower(trim(m.recipient))=batch.recipient;
  if matched<>pending or matched<>jsonb_array_length(p_plan)
    or matched<>(select count(distinct item->>'id') from jsonb_array_elements(p_plan) item)
  then return false; end if;
  -- Recheck identity and category permissions at the provider fence as well as in the worker.
  if exists (
    select 1 from jsonb_to_recordset(p_plan) as d(id uuid, reason text)
    join public.outbox_messages m on m.id=d.id
    where d.reason is null and not (
      (batch.principal='student:'||m.student_id and exists (
        select 1 from public.students s where s.id=m.student_id and s.studio_id=m.studio_id
          and lower(trim(s.email))=batch.recipient and s.portal_enabled and not s.is_minor
          and case m.recipient_intent when 'assignment' then coalesce(s.notification_preferences->>'assignments','true')<>'false'
            when 'lesson_content' then coalesce(s.notification_preferences->>'lessonContent','true')<>'false' else true end
      )) or exists (
        select 1 from public.linked_contacts c where c.student_id=m.student_id and c.studio_id=m.studio_id
          and lower(trim(c.email))=batch.recipient and c.portal_enabled and c.can_receive_notifications
          and batch.principal in ('contact:'||c.id,'household:'||c.user_id)
          and case m.recipient_intent when 'assignment' then c.can_view_work and coalesce(c.notification_preferences->>'assignments','true')<>'false'
            when 'lesson_content' then c.can_view_work and coalesce(c.notification_preferences->>'lessonContent','true')<>'false' else c.can_view_schedule end
      )
    )
  ) then return false; end if;
  update public.outbox_messages m set
    status=case when d.reason is null then 'sending'::public.delivery_status else 'cancelled'::public.delivery_status end,
    delivery_provider_started_at=case when d.reason is null then now() else null end,
    suppression_reason=d.reason, attempts=m.attempts+1, updated_at=now(), version=m.version+1
    from jsonb_to_recordset(p_plan) as d(id uuid, version integer, reason text) where m.id=d.id;
  update workspace_internal.notification_batches set
    status=case when deliver>0 then 'processing' else 'suppressed' end,
    provider_started_at=case when deliver>0 then now() else null end where id=p_batch;
  return deliver>0;
end $$;

create function public.settle_notification_batch(
  p_batch uuid, p_lease uuid, p_outcome text, p_reference text default null
) returns boolean language plpgsql security definer set search_path = '' as $$
declare batch workspace_internal.notification_batches;
begin
  select * into batch from workspace_internal.notification_batches
    where id=p_batch and lease_id=p_lease and status='processing' for update;
  if not found then return false; end if;
  if p_outcome in ('retry','split','release') and batch.provider_started_at is null then
    if p_outcome='release' then
      update workspace_internal.notification_batches set status='collecting',lease_id=null,lease_until=null where id=p_batch;
    elsif p_outcome='split' then
      update public.outbox_messages set notification_batch_id=null, updated_at=now(), version=version+1
        where notification_batch_id=p_batch and status in ('queued','failed');
      update workspace_internal.notification_batches set status='suppressed' where id=p_batch;
    else
      update workspace_internal.notification_batches set status='collecting', lease_id=null,
        lease_until=null, next_attempt_at=now()+interval '15 minutes' where id=p_batch;
      update public.outbox_messages set status='failed', last_error='delivery_preflight_failed',
        next_attempt_at=now()+interval '15 minutes', updated_at=now(), version=version+1
        where notification_batch_id=p_batch and status in ('queued','failed');
    end if;
    return true;
  end if;
  if p_outcome='rate_limited' and batch.provider_started_at is not null then
    insert into public.delivery_attempts(outbox_message_id, provider, response, succeeded, error)
      select id, 'gmail', '{}'::jsonb, false, 'delivery_rate_limited'
      from public.outbox_messages where notification_batch_id=p_batch and status='sending';
    update public.outbox_messages set status='failed', delivery_provider_started_at=null,
      last_error='delivery_rate_limited', next_attempt_at=now()+interval '15 minutes',
      updated_at=now(),version=version+1 where notification_batch_id=p_batch and status='sending';
    update workspace_internal.notification_batches set status='collecting', provider_started_at=null,
      lease_id=null, lease_until=null, next_attempt_at=now()+interval '15 minutes' where id=p_batch;
    return true;
  end if;
  if p_outcome not in ('sent','unverified') or batch.provider_started_at is null then return false; end if;
  insert into public.delivery_attempts(outbox_message_id, provider, provider_reference, response, succeeded, error)
    select id, 'gmail', p_reference, '{}'::jsonb, p_outcome='sent',
      case when p_outcome='unverified' then 'delivery_outcome_unverified' end
    from public.outbox_messages where notification_batch_id=p_batch and status='sending';
  update public.outbox_messages set
    status=case when p_outcome='sent' then 'sent'::public.delivery_status else 'failed'::public.delivery_status end,
    last_error=case when p_outcome='unverified' then 'delivery_outcome_unverified' end,
    updated_at=now(), version=version+1 where notification_batch_id=p_batch and status='sending';
  update workspace_internal.notification_batches set status=p_outcome where id=p_batch;
  return true;
end $$;

revoke all on function public.claim_notification_batches(integer),
  public.start_notification_batch(uuid,uuid,jsonb), public.settle_notification_batch(uuid,uuid,text,text)
  from public, anon, authenticated;
grant execute on function public.claim_notification_batches(integer),
  public.start_notification_batch(uuid,uuid,jsonb), public.settle_notification_batch(uuid,uuid,text,text)
  to service_role;

-- Work events join the same outbox transaction as the source write. Messages
-- contain the published title and portal link, never coaching or assignment text.
create function workspace_internal.queue_work_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  item jsonb := to_jsonb(new);
  prior jsonb;
  learner public.students;
  resource public.materials;
  kind text;
  event text;
  intent text := 'assignment';
  headline text;
  title text := item->>'title';
  target uuid := new.id;
  mailbox text;
  details jsonb;
begin
  if new.student_id is null then return new; end if;
  if tg_op = 'UPDATE' then prior := to_jsonb(old); end if;
  if tg_table_name='notes' then
    if item->>'status'<>'published' or item->>'published_at' is null
      or (prior->>'status'='published' and prior->'title'=item->'title'
        and prior->'body'=item->'body' and prior->'rich_content'=item->'rich_content') then return new; end if;
    kind := 'note'; event := 'note.published.student'; intent := 'lesson_content';
    headline := 'Feedback published';
  elsif tg_table_name='assignments' then
    if item->>'status'<>'assigned' or tg_op<>'INSERT' then return new; end if;
    kind := 'assignment'; event := 'assignment.assigned.student';
    headline := 'New assignment';
  else
    if not coalesce((item->>'visible_to_student')::boolean,false) or item->>'status'<>'active'
      or (prior->>'status'='active' and (prior->>'visible_to_student')::boolean) then return new; end if;
    select * into resource from public.materials where id=(item->>'material_id')::uuid and status='active';
    if not found or resource.assignment_only or (item->>'note_id' is not null and not exists (
      select 1 from public.notes where id=(item->>'note_id')::uuid
        and student_id=new.student_id and status='published'
    )) then return new; end if;
    kind := 'resource'; event := 'material.shared.student'; headline := 'Material shared';
    title := resource.title; target := resource.id;
  end if;
  select * into learner from public.students where id=new.student_id;
  if not found or not exists (
    select 1 from public.notification_batch_preferences p join public.studios s on s.id=p.studio_id
    where p.studio_id=learner.studio_id and p.enabled
      and coalesce(s.settings#>>'{emailAutomations,enabled}','true')='true'
  ) then return new; end if;
  details := jsonb_build_object('recordId',target,'recordKind',kind,'version',new.version,
    'linkId',case when kind='resource' then new.id end);
  for mailbox in
    select distinct lower(trim(email)) from (
      select learner.email where learner.portal_enabled and not learner.is_minor
        and coalesce(learner.notification_preferences->>(case when intent='lesson_content' then 'lessonContent' else 'assignments' end),'true')<>'false'
      union all
      select c.email from public.linked_contacts c where c.student_id=learner.id and c.studio_id=learner.studio_id
        and c.portal_enabled and c.can_receive_notifications and c.can_view_work
        and coalesce(c.notification_preferences->>(case when intent='lesson_content' then 'lessonContent' else 'assignments' end),'true')<>'false'
    ) as permitted(email) where email is not null and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  loop
    insert into public.outbox_messages(studio_id, student_id, channel, recipient, subject, body, status,
      send_at, event_key, recipient_intent, dedupe_key, entity_snapshot)
    values(learner.studio_id, learner.id, 'email', mailbox, headline, learner.full_name || chr(10) || title,
      'queued',now(),event,intent,event||':'||new.id||':'||new.version||':'||mailbox,details)
    on conflict (dedupe_key) where dedupe_key is not null do nothing;
  end loop;
  return new;
end $$;
revoke all on function workspace_internal.queue_work_notification() from public, anon, authenticated, service_role;
create trigger queue_note_notification after insert or update of status,version on public.notes
  for each row execute function workspace_internal.queue_work_notification();
create trigger queue_assignment_notification after insert on public.assignments
  for each row execute function workspace_internal.queue_work_notification();
create trigger queue_material_notification after insert or update of visible_to_student,status on public.material_links
  for each row execute function workspace_internal.queue_work_notification();
