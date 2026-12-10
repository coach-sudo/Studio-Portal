-- Administrative grouping is intentionally outside every portal authorization and ledger predicate.
create table workspace_internal.households (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  archived_at timestamptz,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (studio_id, id)
);
create index households_studio_name_idx on workspace_internal.households(studio_id, lower(name), id);

create table workspace_internal.household_memberships (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null,
  household_id uuid not null,
  student_id uuid not null references public.students(id),
  started_at timestamptz not null,
  ended_at timestamptz check (ended_at >= started_at),
  foreign key (studio_id, household_id) references workspace_internal.households(studio_id,id)
);
create unique index household_memberships_one_active_idx
  on workspace_internal.household_memberships(student_id) where ended_at is null;
create index household_memberships_history_idx
  on workspace_internal.household_memberships(studio_id, household_id, started_at desc, id);
alter table workspace_internal.households enable row level security;
alter table workspace_internal.household_memberships enable row level security;
revoke all on workspace_internal.households, workspace_internal.household_memberships
  from public, anon, authenticated, service_role;

create function public.coach_households(p_studio uuid, p_view text, p_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not public.is_studio_coach(p_studio) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if p_view='directory' then
    return coalesce((
      select jsonb_agg(to_jsonb(x) order by lower(x.name),x.id) from (
        select h.id,h.name,h.archived_at,
          coalesce((select jsonb_agg(s.full_name order by s.full_name,s.id)
            from workspace_internal.household_memberships m join public.students s
              on s.id=m.student_id and s.studio_id=m.studio_id and s.deleted_at is null
            where m.studio_id=h.studio_id and m.household_id=h.id and m.ended_at is null),'[]') learners
        from workspace_internal.households h where h.studio_id=p_studio
      ) x
    ),'[]');
  elsif p_view='student' then
    select jsonb_build_object('householdId',h.id,'membershipId',m.id,'name',h.name,'startedAt',m.started_at)
      into result from workspace_internal.household_memberships m
      join workspace_internal.households h on h.id=m.household_id and h.studio_id=m.studio_id
      join public.students s on s.id=m.student_id and s.studio_id=m.studio_id
      where m.studio_id=p_studio and m.student_id=p_id and m.ended_at is null;
    return result;
  elsif p_view in ('profile','history') then
    if not exists(select 1 from workspace_internal.households h where h.studio_id=p_studio and h.id=p_id) then
      return null;
    end if;
    if p_view='history' then
      return jsonb_build_object(
        'memberships',coalesce((
          select jsonb_agg(to_jsonb(x) order by x.started_at desc,x.id) from (
            select m.id,m.student_id,s.full_name,m.started_at,m.ended_at
            from workspace_internal.household_memberships m join public.students s
              on s.id=m.student_id and s.studio_id=m.studio_id
            where m.studio_id=p_studio and m.household_id=p_id
            order by m.started_at desc,m.id limit 50
          ) x
        ),'[]'),
        'activity',coalesce((
          select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id) from (
            select a.id,a.created_at,a.action,a.actor_id
            from public.audit_events a where a.studio_id=p_studio and a.entity_type='household' and a.entity_id=p_id
            order by a.created_at desc,a.id limit 50
          ) x
        ),'[]')
      );
    end if;
    return (
      select jsonb_build_object('id',h.id,'name',h.name,'archived_at',h.archived_at,'version',h.version,
        'members',coalesce((select jsonb_agg(to_jsonb(x) order by x.full_name,x.student_id) from (
          select m.id,m.student_id,s.full_name,s.status,m.started_at,s.deleted_at is not null as removed
          from workspace_internal.household_memberships m join public.students s
            on s.id=m.student_id and s.studio_id=m.studio_id
          where m.studio_id=p_studio and m.household_id=h.id and m.ended_at is null
        ) x),'[]'))
      from workspace_internal.households h where h.studio_id=p_studio and h.id=p_id
    );
  end if;
  raise exception 'Unsupported household view' using errcode='22023';
end;
$$;

create function public.coach_household_impact(p_studio uuid, p_student uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_studio_coach(p_studio) or not exists(
    select 1 from public.students s where s.id=p_student and s.studio_id=p_studio
  ) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  return jsonb_build_object(
    'membership',public.coach_households(p_studio,'student',p_student),
    'affiliations',coalesce((select jsonb_agg(to_jsonb(x) order by x.full_name,x.id) from (
      select c.id,c.full_name,c.relationship_type,c.is_primary_payer,c.is_primary_scheduling_contact
      from public.linked_contacts c where c.student_id=p_student and c.studio_id=p_studio
        and (c.relationship_type='guardian' or c.is_primary_payer or c.is_primary_scheduling_contact)
    ) x),'[]'),
    'openInvoices',(select count(*) from public.studio_invoices i
      where i.studio_id=p_studio and i.student_id=p_student and i.status in ('open','partially_paid')),
    'sharedPackages',coalesce((select jsonb_agg(to_jsonb(x) order by x.package_id,x.student_id) from (
      select p.id as package_id,p.student_id as owner_id,b.student_id,s.full_name as beneficiary,
        credit_internal.package_covers_student(p.id,p.student_id,b.student_id) as eligible
      from credit_internal.package_beneficiaries b join public.packages p on p.id=b.package_id
      join public.students s on s.id=b.student_id and s.studio_id=p_studio
      join public.students owner on owner.id=p.student_id and owner.studio_id=p_studio
      where p.student_id=p_student or b.student_id=p_student
    ) x),'[]'),
    'creditReservations',(select count(*) from (
      select e.package_id,e.lesson_id from public.package_credit_entries e
      join public.packages p on p.id=e.package_id
      join public.students owner on owner.id=p.student_id and owner.studio_id=p_studio
      join public.lessons l on l.id=e.lesson_id and l.studio_id=p_studio and l.status='scheduled'
      where (coalesce(e.covered_student_id,p.student_id)=p_student or p.student_id=p_student)
      group by e.package_id,e.lesson_id having sum(e.quantity)<0
    ) reserved)
  );
end;
$$;

create function public.coach_manage_household(p_studio uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  target uuid := nullif(p_payload->>'householdId','')::uuid;
  student uuid := nullif(p_payload->>'studentId','')::uuid;
  expected uuid := nullif(p_payload->>'membershipId','')::uuid;
  label text := btrim(p_payload->>'name');
  reason text := coalesce(nullif(btrim(p_payload->>'reason'),''),'Coach updated household administration');
  household workspace_internal.households%rowtype;
  current_member workspace_internal.household_memberships%rowtype;
  previous_household uuid;
  affected_student public.students%rowtype;
  selected uuid[];
  effective timestamptz;
  correlation text := gen_random_uuid()::text;
begin
  if not public.is_studio_coach(p_studio) then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if char_length(reason)>500 then raise exception 'Use a shorter reason' using errcode='22023'; end if;

  if p_action='create' then
    selected := array(select distinct item::uuid
      from jsonb_array_elements_text(coalesce(p_payload->'students','[]')) as chosen(item) order by 1);
    if cardinality(selected)>50 then raise exception 'Select at most 50 learners' using errcode='22023'; end if;
    perform 1 from public.students s where s.studio_id=p_studio and s.deleted_at is null and s.id=any(selected)
      order by s.id for no key update;
    if (select count(*) from public.students s where s.studio_id=p_studio and s.deleted_at is null and s.id=any(selected))<>cardinality(selected) then
      raise exception 'One or more learners are unavailable' using errcode='22023';
    end if;
    if exists(select 1 from workspace_internal.household_memberships where student_id=any(selected) and ended_at is null) then
      raise exception 'A selected learner already has a household. Use Move to change membership.' using errcode='40001';
    end if;
    insert into workspace_internal.households(studio_id,name) values(p_studio,label) returning * into household;
    target := household.id;
    effective := clock_timestamp();
    insert into workspace_internal.household_memberships(studio_id,household_id,student_id,started_at)
      select p_studio,target,id,effective from unnest(selected) as member(id);
  elsif p_action in ('add','move','end') then
    select * into affected_student from public.students s where s.studio_id=p_studio and s.id=student for no key update;
    if not found or (affected_student.deleted_at is not null and p_action<>'end') then
      raise exception 'Learner unavailable' using errcode='22023';
    end if;
    select * into current_member from workspace_internal.household_memberships m
      where m.student_id=student and m.studio_id=p_studio and m.ended_at is null;
    previous_household := current_member.household_id;
    if expected is distinct from current_member.id or
      (p_action='add' and current_member.id is not null) or
      (p_action in ('move','end') and current_member.id is null) then
      raise exception 'Membership has changed. Review the current household before saving.' using errcode='40001';
    end if;
    if p_action='end' then
      if target is distinct from previous_household then raise exception 'Review the current household' using errcode='40001'; end if;
    elsif target is not distinct from previous_household or target is null then
      raise exception 'Choose a different active household' using errcode='22023';
    end if;
    perform 1 from workspace_internal.households h where h.studio_id=p_studio and h.id in (target,previous_household)
      order by h.id for update;
    select * into household from workspace_internal.households h where h.studio_id=p_studio and h.id=target;
    if not found or household.archived_at is not null then raise exception 'Choose an active household' using errcode='22023'; end if;
    effective := clock_timestamp();
    update workspace_internal.household_memberships set ended_at=effective where id=current_member.id;
    if p_action<>'end' then
      insert into workspace_internal.household_memberships(studio_id,household_id,student_id,started_at)
        values(p_studio,target,student,effective);
    end if;
  elsif p_action in ('rename','archive','restore') then
    select * into household from workspace_internal.households h where h.studio_id=p_studio and h.id=target for update;
    if not found or household.version is distinct from (p_payload->>'version')::integer then
      raise exception 'Household changed. Review the current record before saving.' using errcode='40001';
    end if;
    if p_action='archive' and exists(select 1 from workspace_internal.household_memberships m
      where m.studio_id=p_studio and m.household_id=target and m.ended_at is null) then
      raise exception 'Move or end active memberships before archiving this household' using errcode='22023';
    end if;
    if (p_action='archive' and household.archived_at is not null) or (p_action='restore' and household.archived_at is null) then
      raise exception 'Household status changed' using errcode='40001';
    end if;
    update workspace_internal.households
      set name=case when p_action='rename' then label else name end,
          archived_at=case p_action when 'archive' then clock_timestamp() when 'restore' then null else archived_at end,
          version=version+1,updated_at=clock_timestamp()
      where id=target;
  else raise exception 'Unsupported household operation' using errcode='22023';
  end if;

  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state,after_state)
    values(p_studio,auth.uid(),'household.'||p_action,'household',target,reason,correlation,'coach',
      jsonb_build_object('householdId',previous_household,'name',household.name,'archivedAt',household.archived_at),
      jsonb_build_object('householdId',case when p_action='end' then null else target end,
        'studentId',student,'studentIds',selected,'effectiveAt',effective,'name',label));
  if p_action='move' then
    insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state,after_state)
      values(p_studio,auth.uid(),'household.move_out','household',previous_household,reason,correlation,'coach',
        jsonb_build_object('studentId',student,'householdId',previous_household),
        jsonb_build_object('studentId',student,'householdId',target,'effectiveAt',effective));
  end if;
  return jsonb_build_object('id',target);
end;
$$;

revoke all on function public.coach_households(uuid,text,uuid), public.coach_household_impact(uuid,uuid),
  public.coach_manage_household(uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.coach_households(uuid,text,uuid), public.coach_household_impact(uuid,uuid),
  public.coach_manage_household(uuid,text,jsonb) to authenticated;


-- A contact address is distinct from a login identity and security-message destination.
create or replace function public.sync_linked_contact_authorization()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.user_id is null then
    return new;
  end if;

  if not new.portal_enabled then
    delete from public.student_relationships
    where linked_contact_id = new.id
       or (student_id = new.student_id and user_id = new.user_id);

    delete from public.portal_accounts
    where linked_contact_id = new.id
       or (
         student_id = new.student_id
         and user_id = new.user_id
         and account_type = 'guardian'
       );
    return new;
  end if;

  insert into public.student_relationships (
    student_id,
    user_id,
    relationship,
    linked_contact_id,
    can_view_schedule,
    can_manage_lessons,
    can_view_work,
    can_view_finance,
    can_manage_profile
  )
  values (
    new.student_id,
    new.user_id,
    new.relationship_type,
    new.id,
    new.can_view_schedule,
    new.can_manage_lessons,
    new.can_view_work,
    new.can_view_finance,
    new.can_manage_profile
  )
  on conflict (student_id, user_id) do update
  set relationship = excluded.relationship,
      linked_contact_id = excluded.linked_contact_id,
      can_view_schedule = excluded.can_view_schedule,
      can_manage_lessons = excluded.can_manage_lessons,
      can_view_work = excluded.can_view_work,
      can_view_finance = excluded.can_view_finance,
      can_manage_profile = excluded.can_manage_profile;

  update public.portal_accounts
  set linked_contact_id = new.id,
      updated_at = now()
  where student_id = new.student_id
    and user_id = new.user_id
    and account_type = 'guardian';

  return new;
end
$$;

create or replace function public.sync_future_contact_details(
  p_student_id uuid,
  p_old_email text,
  p_new_email text,
  p_old_name text,
  p_new_name text,
  p_old_phone text default null,
  p_new_phone text default null,
  p_contact_kind text default 'student'
) returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_lessons uuid[];
  affected_count integer := 0;
begin
  select coalesce(array_agg(distinct l.id), '{}'::uuid[])
    into affected_lessons
  from public.lessons l
  join public.lesson_participants lp on lp.lesson_id = l.id
  where lp.student_id = p_student_id
    and l.starts_at >= now()
    and l.status = 'scheduled';

  update public.lesson_participants lp
  set email = case
        when nullif(trim(p_old_email), '') is not null
         and lower(lp.email) = lower(trim(p_old_email))
        then lower(trim(p_new_email)) else lp.email end,
      display_name = case
        when p_contact_kind = 'student'
         and nullif(trim(p_new_name), '') is not null
         and (lp.display_name = p_old_name or lp.student_id = p_student_id)
        then trim(p_new_name) else lp.display_name end
  where lp.student_id = p_student_id
    and lp.lesson_id = any(affected_lessons);

  update public.bookings b
  set guest_name = case
        when p_contact_kind = 'student' and b.guest_name = p_old_name
        then coalesce(nullif(trim(p_new_name), ''), b.guest_name) else b.guest_name end,
      guest_email = case
        when nullif(trim(p_old_email), '') is not null and lower(b.guest_email) = lower(trim(p_old_email))
        then lower(trim(p_new_email)) else b.guest_email end,
      guest_phone = case
        when nullif(trim(p_old_phone), '') is not null and b.guest_phone = p_old_phone
        then nullif(trim(p_new_phone), '') else b.guest_phone end,
      guardian_name = case
        when p_contact_kind = 'household' and b.guardian_name = p_old_name
        then coalesce(nullif(trim(p_new_name), ''), b.guardian_name) else b.guardian_name end,
      guardian_email = case
        when p_contact_kind = 'household' and nullif(trim(p_old_email), '') is not null
         and lower(coalesce(b.guardian_email, '')) = lower(trim(p_old_email))
        then lower(trim(p_new_email)) else b.guardian_email end,
      version = b.version + 1,
      updated_at = now()
  where b.student_id = p_student_id
    and b.starts_at >= now()
    and b.status not in ('cancelled', 'late_cancelled', 'expired', 'completed');

  if nullif(trim(p_old_email), '') is not null and nullif(trim(p_new_email), '') is not null then
    update public.outbox_messages
    set recipient = lower(trim(p_new_email)), updated_at = now(), version = version + 1
    where student_id = p_student_id
      and lower(recipient) = lower(trim(p_old_email))
      and status in ('draft', 'approved', 'queued', 'failed')
      and delivery_mode = 'automated'
      and coach_held_at is null
      and delivery_provider_started_at is null
      and coalesce(event_key,'') not in ('portal.credentials','manual.portal_invite','account.recovery')
      and lower(subject) not like '%portal login%'
      and coalesce(send_at, now()) >= now();
  end if;

  insert into public.calendar_projections (lesson_id, status, projected_version, attempts, next_attempt_at, last_error)
  select unnest(affected_lessons), 'queued', 0, 0, null, null
  on conflict (lesson_id) do update
  set status = 'queued', projected_version = 0, attempts = 0,
      next_attempt_at = null, last_error = null;

  affected_count := coalesce(array_length(affected_lessons, 1), 0);
  return affected_count;
end;
$$;


create or replace function public.household_access_states(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not exists(select 1 from public.students s where s.id=p_student and s.deleted_at is null and public.is_studio_coach(s.studio_id)) then
   raise exception 'FORBIDDEN' using errcode='42501';
 end if;
 select jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(x)),'[]')) into result from (
   with known as (
     select 'student' as account_type,null::uuid as linked_contact_id,s.user_id,s.portal_enabled as access_enabled
       from public.students s where s.id=p_student
     union all
     select 'guardian',c.id,c.user_id,c.portal_enabled
       from public.linked_contacts c join public.students s on s.id=c.student_id and s.studio_id=c.studio_id
       where s.id=p_student
     union all
     select 'guardian',null,a.user_id,s.portal_enabled
       from public.portal_accounts a join public.students s on s.id=a.student_id and s.studio_id=a.studio_id
       where s.id=p_student and a.account_type='guardian' and a.linked_contact_id is null
   )
   select k.account_type,k.linked_contact_id,k.access_enabled,coalesce(a.must_change_password,false) as must_change_password,
     u.email as login_email,a.username as login_username,u.last_sign_in_at as last_signed_in_at,
     case when u.last_sign_in_at is not null then 'signed_in' else 'provisioned' end as activation
   from known k join auth.users u on u.id=k.user_id
   left join public.portal_accounts a on a.student_id=p_student and a.user_id=k.user_id and a.account_type=k.account_type
     and a.linked_contact_id is not distinct from k.linked_contact_id
   order by k.account_type,k.linked_contact_id limit 100
 ) x;
 return result;
end $$;
