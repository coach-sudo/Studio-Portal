begin;

-- Keep existing REST row contracts while moving confidential text out of readable rows.
create table private.student_admin_notes (
  student_id uuid primary key references public.students(id) on delete cascade,
  body text not null
);
create table private.student_rate_reasons (
  rule_id uuid primary key references public.student_pricing_rules(id) on delete cascade,
  reason text not null
);
alter table private.student_admin_notes enable row level security;
alter table private.student_rate_reasons enable row level security;
revoke all on private.student_admin_notes, private.student_rate_reasons
  from public, anon, authenticated, service_role;

-- Serialize the move with writes to both source tables.
lock table public.students, public.student_pricing_rules in access exclusive mode;
insert into private.student_admin_notes
select id, internal_notes from public.students where internal_notes <> '';
insert into private.student_rate_reasons
select id, reason from public.student_pricing_rules where reason <> '';
update public.students set internal_notes = '' where internal_notes <> '';
update public.student_pricing_rules set reason = '' where reason <> '';

create function private.store_student_admin_note() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.internal_notes = '' then
    delete from private.student_admin_notes where student_id = new.id;
  else
    insert into private.student_admin_notes values (new.id, new.internal_notes)
      on conflict (student_id) do update set body = excluded.body;
    update public.students set internal_notes = '' where id = new.id;
  end if;
  return null;
end $$;

create function private.store_student_rate_reason() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.reason = '' then
    delete from private.student_rate_reasons where rule_id = new.id;
  else
    insert into private.student_rate_reasons values (new.id, new.reason)
      on conflict (rule_id) do update set reason = excluded.reason;
    update public.student_pricing_rules set reason = '' where id = new.id;
  end if;
  return null;
end $$;

revoke all on function private.store_student_admin_note(), private.store_student_rate_reason()
  from public, anon, authenticated, service_role;

-- Run after the source write has passed RLS and only for accepted rows.
-- The inner scrub sees a nonempty OLD value and does not fire the update trigger.
create trigger store_student_admin_note_insert after insert on public.students
for each row when (new.internal_notes <> '') execute function private.store_student_admin_note();
create trigger store_student_admin_note_update after update of internal_notes on public.students
for each row when (old.internal_notes = '') execute function private.store_student_admin_note();
create trigger store_student_rate_reason_insert after insert on public.student_pricing_rules
for each row when (new.reason <> '') execute function private.store_student_rate_reason();
create trigger store_student_rate_reason_update after update of reason on public.student_pricing_rules
for each row when (old.reason = '') execute function private.store_student_rate_reason();

create function public.coach_student_private_fields(include_notes boolean, include_rate_reasons boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'notes', case when include_notes then coalesce((
      select jsonb_object_agg(n.student_id, n.body)
      from private.student_admin_notes n join public.students s on s.id = n.student_id
      where s.deleted_at is null and public.is_studio_coach(s.studio_id)
    ), '{}'::jsonb) else '{}'::jsonb end,
    'rateReasons', case when include_rate_reasons then coalesce((
      select jsonb_object_agg(r.rule_id, r.reason)
      from private.student_rate_reasons r join public.student_pricing_rules p on p.id = r.rule_id
      where public.is_studio_coach(p.studio_id)
    ), '{}'::jsonb) else '{}'::jsonb end
  );
$$;
revoke all on function public.coach_student_private_fields(boolean, boolean) from public, anon, service_role;
grant execute on function public.coach_student_private_fields(boolean, boolean) to authenticated;

-- Block removal when its legacy cancellation would affect another learner or class.
create or replace function public.command_remove_student(
  target_student uuid, expected_version integer, removed_by uuid
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  student public.students;
  removed_at timestamptz := now();
  lesson_ids uuid[];
begin
  select * into student from public.students where id = target_student and deleted_at is null;
  if student.id is null then raise exception 'STUDENT_NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtext(student.studio_id::text));
  select * into student from public.students where id = target_student and deleted_at is null for update;
  if student.id is null then raise exception 'STUDENT_NOT_FOUND'; end if;
  if student.version <> expected_version then raise exception 'VERSION_CONFLICT:%', student.version; end if;

  select coalesce(array_agg(id), '{}'::uuid[]) into lesson_ids from (
    select l.id from public.lessons l
    where l.status = 'scheduled' and l.starts_at >= removed_at
      and (l.student_id = student.id or exists(
        select 1 from public.lesson_participants p
        where p.lesson_id = l.id and p.student_id = student.id and p.status <> 'cancelled'
      ))
    order by l.id for update of l
  ) locked;
  perform 1 from public.lesson_participants where lesson_id = any(lesson_ids) order by id for update;
  if exists (
    select 1 from public.lessons l
    where l.id = any(lesson_ids) and (
      l.offering_id is not null or l.capacity > 1
      or (l.student_id is not null and l.student_id <> student.id)
      or exists (select 1 from public.lesson_participants p
        where p.lesson_id = l.id and p.status <> 'cancelled' and p.student_id is distinct from student.id)
    )
  ) then
    raise exception 'REVIEW_REQUIRED: student_shared_lessons';
  end if;

  update public.lessons set status = 'cancelled', version = version + 1, updated_at = removed_at where id = any(lesson_ids);
  update public.lesson_participants set status = 'cancelled' where student_id = student.id and lesson_id = any(lesson_ids);
  insert into public.calendar_projections(lesson_id, status)
    select unnest(lesson_ids), 'queued' on conflict (lesson_id) do update set status = 'queued', last_error = null;
  update public.recurring_series set status = 'cancelled', version = version + 1, updated_at = removed_at
    where student_id = student.id and status in ('active', 'paused', 'cancel_at_period_end');
  delete from public.student_relationships where student_id = student.id;
  update public.students set deleted_at = removed_at, deleted_by = removed_by, status = 'inactive', portal_enabled = false,
    portal_username = null, user_id = null, version = version + 1, updated_at = removed_at where id = student.id;
  return jsonb_build_object('id', student.id, 'removedAt', removed_at,
    'cancelledLessons', cardinality(lesson_ids), 'lessonIds', to_jsonb(lesson_ids));
end $$;

-- Keep the established merge transaction and attachment trigger behind a preflight.
alter function public.merge_studio_students(uuid, uuid) set schema library_internal;
alter function library_internal.merge_studio_students(uuid, uuid) rename to merge_students_with_study;
revoke all on function library_internal.merge_students_with_study(uuid, uuid) from public, anon, authenticated, service_role;

create function public.merge_studio_students(keep_student_id uuid, remove_student_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  kept public.students;
  removed public.students;
begin
  if keep_student_id = remove_student_id then raise exception 'Not authorized.' using errcode = '42501'; end if;
  perform 1 from public.students where id in (keep_student_id, remove_student_id) order by id for update;
  select * into kept from public.students where id = keep_student_id and deleted_at is null;
  select * into removed from public.students where id = remove_student_id and deleted_at is null;
  if kept.id is null or removed.id is null or kept.studio_id <> removed.studio_id
    or not public.is_studio_coach(kept.studio_id) then
    raise exception 'Not authorized.' using errcode = '42501';
  end if;

  if (removed.user_id is not null and removed.user_id is distinct from kept.user_id)
    or exists (select 1 from public.student_relationships where student_id = removed.id)
    or exists (select 1 from public.linked_contacts where student_id = removed.id) then
    raise exception 'REVIEW_REQUIRED: student_merge_access';
  end if;

  -- Review records the legacy merge cannot safely preserve or reconcile.
  if exists (select 1 from private.student_admin_notes where student_id = removed.id)
    or exists (select 1 from public.student_pricing_rules where student_id = removed.id)
    or exists (select 1 from public.actor_profiles where student_id = removed.id)
    or exists (select 1 from workspace_internal.lesson_note_recoveries where student_id = removed.id)
    or exists (select 1 from private.reader_requests where student_id = removed.id) then
    raise exception 'REVIEW_REQUIRED: student_merge_private_records';
  end if;

  -- Preserve training content moves only for the same verified identity with
  -- no additional linked readers. The existing file trigger still applies.
  if removed.user_id is null
    or exists (select 1 from public.student_relationships where student_id = kept.id)
    or exists (select 1 from public.linked_contacts where student_id = kept.id) then
    if exists (select 1 from public.notes where student_id = removed.id)
      or exists (select 1 from public.assignments where student_id = removed.id)
      or exists (select 1 from public.materials where owner_student_id = removed.id)
      or exists (select 1 from public.material_links where student_id = removed.id)
      or exists (select 1 from public.material_study_annotations where student_id = removed.id)
      or exists (select 1 from public.material_study_state where student_id = removed.id)
      or nullif(btrim(removed.drive_folder_url), '') is not null then
      raise exception 'REVIEW_REQUIRED: student_merge_private_records';
    end if;
  end if;
  return library_internal.merge_students_with_study(keep_student_id, remove_student_id);
end $$;
revoke all on function public.merge_studio_students(uuid, uuid) from public, anon, service_role;
grant execute on function public.merge_studio_students(uuid, uuid) to authenticated;

-- Check paid state and accepted terms again at the credit issuance boundary.
create or replace function public.process_stripe_checkout(event_id text,event_type text,event_payload jsonb,session_id text,student_id uuid,package_id uuid,amount_minor bigint,currency text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare coverage jsonb; pkg public.packages; payment_id uuid; duplicate boolean:=false; prior_status text;
  intent text:=event_payload #>> '{data,object,payment_intent}';
begin
  perform 1 from public.students where id=student_id and deleted_at is null for update;
  if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
  perform credit_internal.lock_upcoming(student_id);
  select status into prior_status from public.webhook_events where id=event_id for update;
  if prior_status='processed' then return jsonb_build_object('duplicate',true,'eventId',event_id); end if;
  insert into public.webhook_events(id,provider,event_type,payload,status) values(event_id,'stripe',event_type,event_payload,'processing')
  on conflict(id) do update set event_type=excluded.event_type,payload=excluded.payload,status='processing',error=null,processed_at=null;
  select * into pkg from public.packages where id=package_id and packages.student_id=process_stripe_checkout.student_id for update;
  if pkg.id is null then update public.webhook_events set status='failed',error='Package not found',processed_at=now() where id=event_id; raise exception 'PACKAGE_NOT_FOUND'; end if;
  if event_type not in ('checkout.session.completed', 'checkout.session.async_payment_succeeded')
    or event_payload #>> '{data,object,id}' is distinct from session_id
    or ((event_payload #>> '{data,object,payment_status}') is distinct from 'paid'
      and not ((event_payload #>> '{data,object,payment_status}') is not distinct from 'no_payment_required'
        and amount_minor is not distinct from 0::bigint))
    or amount_minor is distinct from pkg.price_minor
    or upper(currency) is distinct from upper(pkg.currency)
  then raise exception 'VALIDATION_FAILED: Package Checkout payment or accepted terms could not be verified.'; end if;
  if intent ~ '^pi_[A-Za-z0-9_]+$' and event_payload #>> '{data,object,id}'=session_id then
    perform pg_advisory_xact_lock(hashtextextended('stripe-package-intent:'||intent,0));
    if exists(select 1 from public.webhook_events w join public.package_credit_entries e
      on e.idempotency_key='stripe-credit:'||(w.payload #>> '{data,object,id}')
      where w.provider='stripe' and w.status='processed'
        and w.payload #>> '{data,object,payment_intent}'=intent
        and w.payload #>> '{data,object,id}'<>session_id and e.kind='purchase' and e.quantity>0) then
      update public.webhook_events set status='processed',processed_at=now(),error=null where id=event_id;
      return jsonb_build_object('duplicate',true,'eventId',event_id,'duplicateEvidence','stripe_payment_intent');
    end if;
  end if;
  insert into public.payment_entries(student_id,package_id,kind,amount_minor,currency,external_reference,reason)
  values(student_id,package_id,'payment',amount_minor,upper(currency),session_id,'Stripe Checkout payment')
  on conflict(external_reference) do nothing returning id into payment_id;
  if payment_id is not null then
    insert into public.package_credit_entries(package_id,kind,quantity,reason,idempotency_key)
    values(package_id,'purchase',pkg.credit_quantity,'Stripe Checkout purchase','stripe-credit:'||session_id) on conflict(idempotency_key) do nothing;
  else duplicate:=true; end if;
  coverage:=credit_internal.request_coverage(student_id);
  update public.webhook_events set status='processed',processed_at=now(),error=null where id=event_id;
  return jsonb_build_object('creditCoverage',coverage,'duplicate',duplicate,'eventId',event_id,'paymentId',payment_id);
exception when others then update public.webhook_events set status='failed',error=sqlerrm,processed_at=now() where id=event_id; raise;
end $$;

commit;
