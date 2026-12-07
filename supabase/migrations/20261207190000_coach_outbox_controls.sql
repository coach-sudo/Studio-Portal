-- Additive Coach controls. Historical content stays held through application rollback.
create table public.studio_email_categories (
  studio_id uuid not null references public.studios(id) on delete cascade,
  category text not null check (category in ('booking_confirmations','booking_changes','lesson_reminders','published_feedback','assignments')),
  enabled_since timestamptz,
  primary key (studio_id, category)
);
alter table public.studio_email_categories enable row level security;
create policy studio_email_categories_read on public.studio_email_categories
  for select to authenticated using (public.is_studio_coach(studio_id));
revoke all on public.studio_email_categories from public, anon, authenticated;
grant select on public.studio_email_categories to authenticated;
grant select, insert, update on public.studio_email_categories to service_role;

alter table public.outbox_messages add column coach_held_at timestamptz;

-- Preserve the original relationships if an existing business operation merges
-- or removes the referenced record. The held message and attempts stay intact.
create table workspace_internal.historical_email_sources (
  outbox_id uuid primary key references public.outbox_messages(id) on delete cascade,
  student_id uuid,
  lesson_id uuid,
  booking_id uuid,
  notification_batch_id uuid
);
alter table workspace_internal.historical_email_sources enable row level security;
revoke all on workspace_internal.historical_email_sources from public,anon,authenticated,service_role;

create function workspace_internal.preserve_historical_outbox() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if old.delivery_mode='held' and new.delivery_mode<>'held' then return null; end if;
  end if;
  if old.delivery_mode='held' and old.status in ('draft','approved','queued','failed') then
    if tg_op='UPDATE' then
      if current_setting('coachd.outbox_disposition',true) = old.id::text
        and new.status='cancelled' and new.delivery_mode='held' then return new; end if;
    end if;
    if tg_op='UPDATE' then
      if (new.lesson_id,new.student_id,new.booking_id,new.notification_batch_id)
           is distinct from (old.lesson_id,old.student_id,old.booking_id,old.notification_batch_id)
        and (to_jsonb(new)-array['lesson_id','student_id','booking_id','notification_batch_id'])
          = (to_jsonb(old)-array['lesson_id','student_id','booking_id','notification_batch_id']) then
        insert into workspace_internal.historical_email_sources(outbox_id,student_id,lesson_id,booking_id,notification_batch_id)
        values(old.id,old.student_id,old.lesson_id,old.booking_id,old.notification_batch_id)
        on conflict(outbox_id) do nothing;
        return new;
      end if;
    end if;
    return null;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function workspace_internal.preserve_historical_outbox() from public,anon,authenticated,service_role;
create trigger preserve_historical_outbox before update or delete on public.outbox_messages
  for each row execute function workspace_internal.preserve_historical_outbox();

-- Return false for undated events, messages created before activation and prior event generations.
create function workspace_internal.forward_email_allowed(m public.outbox_messages,p_floor timestamptz default '-infinity')
returns boolean language sql stable set search_path='' as $$
  select m.delivery_mode='automated' and m.channel='email' and m.campaign_id is null
    and m.coach_held_at is null and exists (
    select 1 from public.studio_email_categories p
    where p.studio_id=m.studio_id and p.enabled_since is not null
      and m.created_at>=greatest(p.enabled_since,p_floor)
      and case
        when m.event_key in ('lesson.rescheduled.student','lesson.rescheduled.coach',
          'lesson.cancelled.student','lesson.cancelled.coach') then p.category='booking_changes'
        when m.event_key='booking.reminder.student' then p.category='lesson_reminders'
        when m.event_key='note.published.student' then p.category='published_feedback'
        when m.event_key='assignment.assigned.student' then p.category='assignments'
        when m.event_key in ('booking.confirmed.student','booking.confirmed.coach') then p.category='booking_confirmations'
        else false end
      and case when m.event_key='booking.reminder.student'
        then m.send_at >= now()-interval '15 minutes'
        else m.created_at >= now()-interval '24 hours' end
      and case when m.event_key='booking.reminder.student' and m.entity_snapshot?'replaces' then
        exists (select 1 from public.outbox_messages original join public.lessons l on l.id=original.lesson_id
          where original.id::text=m.entity_snapshot->>'replaces' and original.studio_id=m.studio_id
            and original.delivery_mode='held' and original.recipient=m.recipient and original.student_id=m.student_id
            and original.lesson_id=m.lesson_id and l.status='scheduled'
            and l.starts_at=(m.entity_snapshot->>'startsAt')::timestamptz
            and original.entity_snapshot->>'startsAt' is not null
            and not exists (select 1 from workspace_internal.historical_email_sources h where h.outbox_id=original.id)
            and not exists (select 1 from public.delivery_attempts a where a.outbox_message_id=original.id
              and (a.succeeded or a.provider_reference is not null)))
      when nullif(m.entity_snapshot->>'changeId','') is not null then
        exists (select 1 from lesson_ops.effects e where e.id::text=m.entity_snapshot->>'changeId'
          and e.lesson_id=m.lesson_id and e.created_at>=greatest(p.enabled_since,p_floor))
      when m.event_key='note.published.student' then
        exists (select 1 from public.notes n where n.id::text=m.entity_snapshot->>'recordId'
          and n.student_id=m.student_id and n.status='published' and n.published_at>=greatest(p.enabled_since,p_floor))
      when m.event_key='assignment.assigned.student' then
        exists (select 1 from public.assignments a where a.id::text=m.entity_snapshot->>'recordId'
          and a.student_id=m.student_id and a.status='assigned' and a.created_at>=greatest(p.enabled_since,p_floor))
      when m.event_key in ('lesson.rescheduled.student','lesson.rescheduled.coach','lesson.cancelled.student','lesson.cancelled.coach') then
        exists(select 1 from public.audit_events a where a.studio_id=m.studio_id and a.entity_type='lesson'
          and a.entity_id=m.lesson_id and a.correlation_id=m.correlation_id
          and a.action=case when m.event_key like 'lesson.rescheduled.%' then 'lesson.rescheduled' else 'lesson.cancelled' end
          and a.created_at>=greatest(p.enabled_since,p_floor))
      when m.event_key like 'booking.%' then
        exists (select 1 from public.audit_events a where a.studio_id=m.studio_id and a.entity_type='booking'
          and a.entity_id=m.booking_id and a.action in ('booking.confirmed','booking.created_by_coach')
          and a.created_at>=greatest(p.enabled_since,p_floor))
      else false end
  );
$$;

create function public.claim_forward_email(p_limit integer,p_floor timestamptz,p_ids uuid[] default null)
returns setof public.outbox_messages language sql security definer set search_path='' as $$
  with eligible as (
    select m.id from public.outbox_messages m
    where m.delivery_mode='automated' and m.channel='email' and m.coach_held_at is null
      and m.status in ('approved','queued','failed') and m.delivery_provider_started_at is null
      and m.notification_batch_id is null and m.send_at<=now() and coalesce(m.next_attempt_at,now())<=now()
      and (p_ids is null or m.id=any(p_ids)) and (p_floor is not null and workspace_internal.forward_email_allowed(m,p_floor))
    order by m.priority desc,m.send_at,m.id
    limit least(greatest(p_limit,1),50) for update of m skip locked
  )
  update public.outbox_messages m set status='sending',attempts=m.attempts+1,updated_at=now()
  from eligible where m.id=eligible.id returning m.*;
$$;

create function public.coach_outbox_action(p_studio uuid,p_actor uuid,p_message uuid,p_version integer,
  p_action text,p_at timestamptz default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  message public.outbox_messages;
  batch_id uuid;
  batch_state text;
  changed_at timestamptz := clock_timestamp();
begin
  if not exists (select 1 from public.memberships x where x.studio_id=p_studio
    and x.user_id=p_actor and x.role='coach') then return false; end if;

  -- Batch claiming takes the batch lock before locking member rows.
  select m.notification_batch_id into batch_id from public.outbox_messages m
    where m.id=p_message and m.studio_id=p_studio;
  if batch_id is not null then
    select b.status into batch_state from workspace_internal.notification_batches b
      where b.id=batch_id for update;
    if batch_state is distinct from 'collecting' or p_action is distinct from 'cancel' then return false; end if;
  end if;
  select * into message from public.outbox_messages m where m.id=p_message and m.studio_id=p_studio for update;
  if not found or message.version<>p_version or message.channel<>'email'
    or message.notification_batch_id is distinct from batch_id
    or message.delivery_provider_started_at is not null
    or exists(select 1 from public.delivery_attempts a where a.outbox_message_id=message.id
      and (a.succeeded or a.provider_reference is not null))
    or coalesce(message.last_error,'')='delivery_outcome_unverified' then return false; end if;
  if (message.delivery_mode='held' and p_action<>'cancel') or (p_action <> 'reschedule' and p_at is not null) then return false; end if;

  if p_action='cancel' and message.status in ('draft','approved','queued','failed','sending') then
    perform set_config('coachd.outbox_disposition',message.id::text,true);
    update public.outbox_messages set status='cancelled',suppression_reason='coach_cancelled',
      updated_at=changed_at, version=version+1 where id=message.id;
    perform set_config('coachd.outbox_disposition','',true);
  elsif p_action in ('hold','resume') and message.status in ('approved','queued','failed')
    and ((p_action='hold')=(message.coach_held_at is null)) then
    update public.outbox_messages set coach_held_at=case when p_action='hold' then changed_at end,
      updated_at=changed_at, version=version+1 where id=message.id;
  elsif p_action in ('retry','send_now','reschedule','approve') and message.coach_held_at is null
    and (case when p_action='retry' then message.status='failed'
      when p_action='approve' then message.status='draft'
      else message.status in ('approved','queued') end)
    and (p_action<>'reschedule' or p_at>changed_at)
    and (p_action<>'send_now' or message.event_key is distinct from 'booking.reminder.student'
      or message.send_at between changed_at-interval '15 minutes' and changed_at)
    and (p_action<>'reschedule' or message.delivery_mode='manual') then
    update public.outbox_messages set status='queued',
      send_at=case when p_action in ('retry','approve') or message.event_key='booking.reminder.student' then send_at else coalesce(p_at,changed_at) end,
      next_attempt_at=case when p_action='send_now' then changed_at else coalesce(p_at,greatest(send_at,changed_at)) end,last_error=null,updated_at=changed_at, version=version+1
      where id=message.id;
  else return false;
  end if;
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state,after_state)
    values (p_studio,p_actor,'outbox.'||p_action,'outbox_message',message.id,'Coach email disposition',
      gen_random_uuid()::text,'coach_outbox',jsonb_build_object('status',message.status,'version',message.version),
      jsonb_build_object('action',p_action,'version',message.version+1));
  return true;
end $$;

revoke all on function public.claim_forward_email(integer,timestamptz,uuid[]) from public,anon,authenticated;
revoke all on function public.coach_outbox_action(uuid,uuid,uuid,integer,text,timestamptz) from public,anon,authenticated;
grant execute on function public.claim_forward_email(integer,timestamptz,uuid[]) to service_role;
grant execute on function public.coach_outbox_action(uuid,uuid,uuid,integer,text,timestamptz) to service_role;


create or replace function public.claim_intentional_email(
  p_mode text, p_limit integer, p_ids uuid[] default null
) returns setof public.outbox_messages
language sql security invoker set search_path = '' as $$
  with claimed as (
    select m.id from public.outbox_messages m
    where p_mode in ('manual','transactional') and m.delivery_mode=p_mode
      and m.channel='email' and m.status in ('queued','failed')
      and m.coach_held_at is null and m.delivery_provider_started_at is null and m.notification_batch_id is null
      and m.send_at<=now() and coalesce(m.next_attempt_at,now())<=now()
      and (p_ids is null or m.id=any(p_ids))
    order by m.priority desc,m.send_at,m.id
    limit least(greatest(p_limit,1),50) for update skip locked
  )
  update public.outbox_messages m set status='sending',attempts=m.attempts+1,updated_at=now()
  from claimed where m.id=claimed.id returning m.*;
$$;


create or replace function public.claim_booking_reminders(batch_size integer default 50)
returns setof public.outbox_messages language plpgsql security definer set search_path = '' as $$
begin
  return query with claimed as (
    select id from public.outbox_messages
    where delivery_mode='automated' and status in ('approved','queued','failed') and coach_held_at is null and delivery_provider_started_at is null
      and notification_batch_id is null and send_at<=now() and coalesce(next_attempt_at,now())<=now()
    order by priority desc,send_at,id for update skip locked limit batch_size
  )
  update public.outbox_messages o set status='sending',attempts=attempts+1,updated_at=now()
  from claimed where o.id=claimed.id returning o.*;
end $$;

create function public.set_studio_email_category(p_studio uuid,p_actor uuid,p_category text,p_enabled boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not exists (select 1 from public.memberships x where x.studio_id=p_studio and x.user_id=p_actor and x.role='coach')
    or p_category not in ('booking_confirmations','booking_changes','lesson_reminders','published_feedback','assignments')
    or p_enabled is null then return false; end if;
  insert into public.studio_email_categories(studio_id,category,enabled_since)
    values (p_studio,p_category,case when p_enabled then clock_timestamp() end)
    on conflict (studio_id,category) do update set enabled_since=case when p_enabled
      then coalesce(studio_email_categories.enabled_since,excluded.enabled_since) end;
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,after_state)
    values (p_studio,p_actor,'outbox.category_delivery','studio',p_studio,'Coach email category changed',
      gen_random_uuid()::text,'coach_outbox',jsonb_build_object('category',p_category,'enabled',p_enabled));
  return true;
end $$;

create function public.begin_forward_email(p_id uuid,p_version integer,p_updated_at timestamptz,p_floor timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare studio uuid;
begin
  select m.studio_id into studio from public.outbox_messages m where m.id=p_id;
  if studio is null then return false; end if;
  perform 1 from public.studio_email_categories p where p.studio_id=studio order by p.category for share;
  update public.outbox_messages m set delivery_provider_started_at=clock_timestamp()
    where m.id=p_id and m.status='sending' and m.version=p_version and m.updated_at=p_updated_at
      and m.delivery_provider_started_at is null and m.notification_batch_id is null
      and (p_floor is not null and workspace_internal.forward_email_allowed(m,p_floor));
  return found;
end $$;

revoke all on function public.set_studio_email_category(uuid,uuid,text,boolean) from public,anon,authenticated;
revoke all on function public.begin_forward_email(uuid,integer,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.set_studio_email_category(uuid,uuid,text,boolean) to service_role;
grant execute on function public.begin_forward_email(uuid,integer,timestamptz,timestamptz) to service_role;


create function public.claim_forward_notification_batches(p_floor timestamptz,p_limit integer default 3)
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
        and exists (select 1 from public.outbox_messages m where m.notification_batch_id=b.id
          and m.status in ('queued','failed') and (p_floor is not null and workspace_internal.forward_email_allowed(m,p_floor)))
        and not exists (select 1 from public.outbox_messages m where m.notification_batch_id=b.id
          and m.status in ('queued','failed') and not (p_floor is not null and workspace_internal.forward_email_allowed(m,p_floor)))
      order by b.due_at, b.id limit least(greatest(p_limit,1),10) for update skip locked
  )
  update workspace_internal.notification_batches b
    set status='processing', lease_id=gen_random_uuid(), lease_until=now()+interval '2 minutes',
        attempts=b.attempts+1
    from ready where b.id=ready.id
    returning b.id,b.studio_id,b.recipient,b.principal,b.lease_id;
$$;

create function public.start_forward_notification_batch(p_batch uuid,p_lease uuid,p_plan jsonb,p_floor timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare studio uuid;
begin
  select b.studio_id into studio from workspace_internal.notification_batches b where b.id=p_batch;
  if studio is null then return false; end if;
  perform 1 from public.studio_email_categories p where p.studio_id=studio order by p.category for share;
  perform 1 from workspace_internal.notification_batches b where b.id=p_batch
    and b.lease_id=p_lease and b.provider_started_at is null and b.status='processing' for update;
  if not found then return false; end if;
  perform 1 from public.outbox_messages m where m.notification_batch_id=p_batch order by m.id for update;
  if exists(select 1 from public.outbox_messages m where m.notification_batch_id=p_batch
    and (m.delivery_mode='held' or (m.status in ('queued','failed') and not (p_floor is not null and workspace_internal.forward_email_allowed(m,p_floor)))))
  then
    perform public.settle_notification_batch(p_batch,p_lease,'release');
    return false;
  end if;
  return public.start_notification_batch(p_batch,p_lease,p_plan);
end $$;
revoke all on function public.claim_forward_notification_batches(timestamptz,integer) from public,anon,authenticated;
revoke all on function public.start_forward_notification_batch(uuid,uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.claim_forward_notification_batches(timestamptz,integer) to service_role;
grant execute on function public.start_forward_notification_batch(uuid,uuid,jsonb,timestamptz) to service_role;


create or replace function workspace_internal.queue_work_notification() returns trigger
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
    select 1 from public.studios s where s.id=learner.studio_id
      and coalesce(s.settings#>>'{emailAutomations,enabled}','true')='true'
      and (
        exists(select 1 from public.notification_batch_preferences p where p.studio_id=s.id and p.enabled)
        or exists(select 1 from public.studio_email_categories p where p.studio_id=s.id
          and p.enabled_since is not null and p.category=case kind when 'note' then 'published_feedback'
            when 'assignment' then 'assignments' end)
      )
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

-- A replacement is a new draft for the current occurrence. The original and its
-- batch/receipts stay untouched. The ordinary dedupe key binds the current reminder.
create function public.prepare_outbox_reminder(
  p_studio uuid,p_actor uuid,p_message uuid,p_version integer,p_hours double precision,
  p_starts timestamptz,p_ends timestamptz,p_source_start_iso text,p_subject text,p_body text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  source public.outbox_messages;
  current_lesson public.lessons;
  delivery_at timestamptz;
  replacement uuid;
  dedupe text;
begin
  if p_source_start_iso::timestamptz is distinct from p_starts or p_hours is null or p_hours <=0 or p_hours >720 or p_hours='NaN'::double precision
    or not exists (select 1 from public.memberships x where x.studio_id=p_studio and x.user_id=p_actor and x.role='coach')
  then return null; end if;

  select * into source from public.outbox_messages m where m.id=p_message and m.studio_id=p_studio;
  if source.lesson_id is null then return null; end if;
  select * into current_lesson from public.lessons l where l.id=source.lesson_id and l.studio_id=p_studio for share;
  if not found or current_lesson.status<>'scheduled' or current_lesson.starts_at<>p_starts or current_lesson.ends_at<>p_ends
    then return null; end if;
  select * into source from public.outbox_messages m where m.id=p_message and m.studio_id=p_studio for update;
  if not found or source.delivery_mode<>'held' or source.version<>p_version or source.lesson_id<>current_lesson.id
    or source.status not in ('queued','failed','draft','approved') or source.event_key<>'booking.reminder.student'
    or source.delivery_provider_started_at is not null or source.notification_batch_id is not null
    or source.student_id is null or source.last_error='delivery_outcome_unverified'
    or exists (select 1 from workspace_internal.historical_email_sources h where h.outbox_id=source.id)
    or exists(select 1 from public.delivery_attempts a where a.outbox_message_id=source.id
      and (a.succeeded or a.provider_reference is not null)) then return null; end if;

  delivery_at:=p_starts-make_interval(secs=>3600*p_hours);
  if delivery_at<clock_timestamp()-interval '15 minutes' or p_starts<=clock_timestamp()
    or jsonb_typeof(source.entity_snapshot->'startsAt') is distinct from 'string' then return null; end if;
  dedupe:='lesson:'||source.lesson_id||':starts:'||p_source_start_iso
    ||':reminder:'||p_hours::text||':'||lower(trim(source.recipient));
  -- Existing producer keys may encode the same ISO date with an offset. Match
  -- their current occurrence fields as well as the unique replacement key.
  if exists(select 1 from public.outbox_messages m where m.studio_id=p_studio and m.lesson_id=source.lesson_id
    and m.event_key=source.event_key and m.recipient=source.recipient
    and m.id<>source.id and m.send_at=delivery_at
    and (m.status<>'cancelled' or exists(select 1 from public.delivery_attempts a where a.outbox_message_id=m.id
      and (a.succeeded or a.provider_reference is not null)))) then return null; end if;
  if dedupe=source.dedupe_key then dedupe:=dedupe||':replacement:'||source.id; end if;
  insert into public.outbox_messages(studio_id,student_id,booking_id,lesson_id,channel,recipient,subject,body,
    status,delivery_mode,send_at,event_key,recipient_intent,dedupe_key,entity_snapshot,priority,automation_rule_id)
    values(p_studio,source.student_id,source.booking_id,source.lesson_id,'email',source.recipient,p_subject,p_body,
    'draft','automated',delivery_at,source.event_key,'lesson_reminder',dedupe,
    jsonb_build_object('startsAt',p_starts,'endsAt',p_ends,'replaces',source.id),source.priority,source.automation_rule_id)
    on conflict(dedupe_key) where dedupe_key is not null do nothing returning id into replacement;
  if replacement is not null then
    insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,after_state)
      values(p_studio,p_actor,'outbox.regenerated','outbox_message',replacement,'Coach regenerated a reminder draft',
        gen_random_uuid()::text,'coach_outbox',jsonb_build_object('replaces',source.id));
  end if;
  return replacement;
end $$;
revoke all on function public.prepare_outbox_reminder(uuid,uuid,uuid,integer,double precision,timestamptz,timestamptz,text,text,text)
  from public,anon,authenticated;
grant execute on function public.prepare_outbox_reminder(uuid,uuid,uuid,integer,double precision,timestamptz,timestamptz,text,text,text)
  to service_role;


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
        where m.notification_batch_id=b.id and (
          m.delivery_mode='held' or
          (m.status in ('queued','failed') and workspace_internal.forward_email_allowed(m)
            is distinct from workspace_internal.forward_email_allowed(new))
        )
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


create function public.claim_forward_booking_effects(p_floor timestamptz,p_limit integer default 10) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if p_limit not between 1 and 25 then raise exception 'VALIDATION_FAILED'; end if;
 with wanted as(select id from workspace_internal.manual_booking_effects where created_at>=p_floor and exists (
  select 1 from public.bookings b join public.studio_email_categories c on c.studio_id=b.studio_id
  where b.id=manual_booking_effects.booking_id and c.category in ('booking_confirmations','lesson_reminders')
  and manual_booking_effects.created_at>=c.enabled_since) and status in ('queued','failed','processing') and next_attempt_at<=now() and (claim_until is null or claim_until<=now()) order by next_attempt_at,id for update skip locked limit p_limit), claimed as(
 update workspace_internal.manual_booking_effects e set status='processing',claim_token=gen_random_uuid(),claim_until=now()+interval '20 minutes',attempts=attempts+1 where e.id in(select id from wanted) returning e.*)
 select coalesce(jsonb_agg(to_jsonb(c)),'[]'::jsonb) into result from claimed c;
 return result;
end $$;


create function public.claim_forward_lesson_email_effects(p_floor timestamptz,p_limit integer default 10,p_lesson uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare jobs jsonb;
begin
  if p_limit not between 1 and 25 then raise exception 'VALIDATION_FAILED'; end if;
  with wanted as(select id from lesson_ops.effects where created_at>=p_floor and exists (
  select 1 from public.lessons l join public.studio_email_categories c on c.studio_id=l.studio_id
  where l.id=effects.lesson_id and c.category in ('booking_changes','lesson_reminders')
  and effects.created_at>=c.enabled_since) and (p_lesson is null or lesson_id=p_lesson)
    and status in ('queued','failed','processing') and next_attempt_at<=now() and (claim_until is null or claim_until<=now())
    order by next_attempt_at,id for update skip locked limit p_limit), claimed as(
    update lesson_ops.effects e set status='processing',claim_token=gen_random_uuid(),claim_until=now()+interval '5 minutes',attempts=attempts+1
    where e.id in(select id from wanted) returning e.*)
  select coalesce(jsonb_agg(to_jsonb(claimed)),'[]') into jobs from claimed;
  return jsonb_build_object('effects',jobs,'tracked',p_lesson is null or exists(select 1 from lesson_ops.effects where lesson_id=p_lesson));
end $$;

revoke all on function public.claim_forward_booking_effects(timestamptz,integer),public.claim_forward_lesson_email_effects(timestamptz,integer,uuid) from public,anon,authenticated;
grant execute on function public.claim_forward_booking_effects(timestamptz,integer),public.claim_forward_lesson_email_effects(timestamptz,integer,uuid) to service_role;
