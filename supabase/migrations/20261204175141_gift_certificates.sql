-- This release extends the shared coverage ledger already deployed in production.
do $$
begin
  if to_regprocedure('public.wave3_booking_credit_check(uuid,uuid,uuid,timestamptz[],uuid)') is null
    or to_regclass('credit_internal.package_beneficiaries') is null
    or not exists(select 1 from information_schema.columns where table_schema='public'
      and table_name='package_credit_entries' and column_name='covered_student_id')
  then raise exception 'Gift certificates require the production shared-credit migration baseline.';
  end if;
end $$;

-- Complimentary certificates are entitlements until the locked approval grants a ledger lot.
create table credit_internal.gift_certificates (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id),
  certificate_id text not null check (certificate_id ~ '^[A-Z0-9-]{3,50}$'),
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  service_id uuid not null references public.booking_services(id),
  duration_minutes integer not null check (duration_minutes between 15 and 480),
  title text not null,
  occasion text not null,
  category text not null,
  quantity integer not null check (quantity between 1 and 100),
  retail_minor integer not null check (retail_minor >= 0),
  currency text not null check (length(currency) = 3),
  issued_on date not null,
  claim_by date not null check (claim_by >= issued_on),
  transferable boolean not null default true,
  intended_actor text,
  personal_message text,
  internal_notes text,
  state text not null default 'issued' check (state in ('issued','transfer_pending','claim_pending','redeemed','revoked')),
  transfer_hash text unique,
  transfer_until timestamptz,
  transfer_started_at timestamptz,
  transfer_contact jsonb,
  claim jsonb,
  claimed_at timestamptz,
  verified_at timestamptz,
  verified_user uuid references auth.users(id) on delete set null,
  verification_hash text unique,
  verification_until timestamptz,
  package_id uuid unique references public.packages(id),
  created_at timestamptz not null default now(),
  unique (studio_id, certificate_id)
);
create index gift_certificate_studio_created on credit_internal.gift_certificates(studio_id,created_at desc,id);
create table credit_internal.gift_claim_sessions (
  token_hash text primary key,
  gift_id uuid not null references credit_internal.gift_certificates(id) on delete cascade,
  source_hash text not null,
  is_transfer boolean not null,
  expires_at timestamptz not null default now()+interval '20 minutes',
  result text
);
create index gift_claim_session_expiry on credit_internal.gift_claim_sessions(expires_at);
alter table credit_internal.gift_certificates enable row level security;
alter table credit_internal.gift_claim_sessions enable row level security;
revoke all on credit_internal.gift_certificates, credit_internal.gift_claim_sessions
  from public,anon,authenticated,service_role;

create function credit_internal.gift_audit(g credit_internal.gift_certificates, action text, actor uuid, previous text default null)
returns void language sql set search_path='' as $$
  insert into public.audit_events(studio_id,actor_id,entity_type,entity_id,action,reason,correlation_id,source,before_state,after_state)
  values(g.studio_id,actor,'gift_certificate',g.id,'gift.'||action,'Gift certificate '||g.certificate_id,
    gen_random_uuid()::text,'gift_certificate',jsonb_build_object('state',previous),
    jsonb_build_object('state',g.state,'claimBy',g.claim_by,'issuedPackage',g.package_id));
$$;

create function credit_internal.gift_card(g credit_internal.gift_certificates)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object('title',g.title,'occasion',g.occasion,'quantity',g.quantity,
    'duration',g.duration_minutes,'retailMinor',g.retail_minor,'currency',g.currency,
    'claimBy',g.claim_by,'issuedOn',g.issued_on,'transferable',g.transferable);
$$;

create function public.gift_claim_command(p_action text,p_value jsonb,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  g credit_internal.gift_certificates;
  session_row credit_internal.gift_claim_sessions;
  source text:=p_value->>'sourceHash';
  session_hash text:=p_value->>'sessionHash';
  eastern_day date:=(now() at time zone 'America/New_York')::date;
  is_transfer boolean:=p_action='open_transfer';
  verified uuid;
  details jsonb:=p_value->'claim';
  mode text:=details->>'mode';
  next_state text;
begin
  if p_action='verify' then
    select * into g from credit_internal.gift_certificates
      where verification_hash=source and verification_until>now() and state='claim_pending' for update;
    if not found then return null; end if;
    update credit_internal.gift_certificates set verified_at=now(),verification_hash=null,verification_until=null
      where id=g.id returning * into g;
    perform credit_internal.gift_audit(g,'email_verified',null);
    return jsonb_build_object('state','verified');
  end if;

  if p_action in ('open_code','open_transfer') then
    select * into g from credit_internal.gift_certificates
      where (not is_transfer and state='issued' and code_hash=source
          or is_transfer and state='transfer_pending' and transfer_hash=source and transfer_until>now())
        and eastern_day<=claim_by for update;
    if not found then return null; end if;
    delete from credit_internal.gift_claim_sessions where expires_at<=now();
    insert into credit_internal.gift_claim_sessions(token_hash,gift_id,source_hash,is_transfer)
      values(session_hash,g.id,source,is_transfer);
    return credit_internal.gift_card(g)||jsonb_build_object('canSubmit',eastern_day>=g.issued_on,
      'message',case when is_transfer then g.transfer_contact->>'message' else g.personal_message end);
  end if;

  if p_action<>'submit' or mode is null or mode not in ('self','guardian','transfer') then
    raise exception 'VALIDATION_FAILED';
  end if;
  select * into session_row from credit_internal.gift_claim_sessions
    where token_hash=session_hash and expires_at>now();
  if not found then return null; end if;
  select * into g from credit_internal.gift_certificates where id=session_row.gift_id for update;
  select * into session_row from credit_internal.gift_claim_sessions
    where token_hash=session_hash and expires_at>now() for update;
  if not found then return null; end if;
  if session_row.result is not null then return jsonb_build_object('state',session_row.result,'replayed',true); end if;
  if eastern_day not between g.issued_on and g.claim_by
    or (session_row.is_transfer and (g.state<>'transfer_pending' or g.transfer_hash is distinct from session_row.source_hash
           or g.transfer_until<=now() or mode='transfer'))
    or (not session_row.is_transfer and (g.state<>'issued' or g.code_hash<>session_row.source_hash
           or (mode='transfer' and not g.transferable))) then return null; end if;

  if mode='transfer' then
    next_state:='transfer_pending';
    update credit_internal.gift_certificates set state=next_state, transfer_hash=p_value->>'transferHash',
      transfer_started_at=now(),transfer_until=now()+interval '7 days',transfer_contact=details
      where id=g.id returning * into g;
  else
    select u.id into verified from auth.users u
      where u.id=p_actor and u.email_confirmed_at is not null and lower(u.email)=details->>'email';
    next_state:='claim_pending';
    update credit_internal.gift_certificates set state=next_state,claim=details,claimed_at=now(),
      verified_user=verified,verified_at=case when verified is not null then now() end,
      transfer_contact=null,transfer_hash=null,transfer_until=null
      where id=g.id returning * into g;
  end if;
  update credit_internal.gift_claim_sessions set result=next_state where token_hash=session_hash;
  perform credit_internal.gift_audit(g,next_state,p_actor,
    case when session_row.is_transfer then 'transfer_pending' else 'issued' end);
  return jsonb_build_object('state',next_state);
end $$;

create function credit_internal.gift_lot_balance(p_package uuid)
returns jsonb language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object('available',r->'available','reserved',r->'reserved','consumed',r->'consumed')
    from public.packages p cross join lateral (select credit_internal.package_credit_review(p.student_id,p.id) r) v
    where p.id=p_package),jsonb_build_object('available',0,'reserved',0,'consumed',0));
$$;

create function public.gift_manage_command(p_action text,p_value jsonb,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  studio uuid;
  g credit_internal.gift_certificates;
  previous text;
  svc public.booking_services;
  recipient public.students;
  recipient_id uuid:=(p_value->>'studentId')::uuid;
  candidate jsonb;
  credit_lot uuid;
  actor_email text;
  deadline date;
  eastern_day date:=(now() at time zone 'America/New_York')::date;
  search text:=lower(coalesce(p_value->>'search',''));
  filter text:=coalesce(p_value->>'status','');
  page integer:=coalesce((p_value->>'page')::integer,0);
  result jsonb;
begin
  if p_action='register_batch' then
    if jsonb_typeof(p_value) is distinct from 'array' or jsonb_array_length(p_value)<>2
      then raise exception 'VALIDATION_FAILED'; end if;
    result:='[]'::jsonb;
    for candidate in select x from jsonb_array_elements(p_value) as items(x) loop
      result:=result||jsonb_build_array(public.gift_manage_command('register',candidate,p_actor));
    end loop;
    return result;
  end if;

  -- Use the portal's coach studio for ordinary operations. HPAC registration
  -- selects the studio of the exact service and independently checks membership.
  select m.studio_id into studio from public.memberships m
    where m.user_id=p_actor and m.role='coach'
      and (p_action<>'register' or m.studio_id=(
        select b.studio_id from public.booking_services b where b.id=(p_value->>'serviceId')::uuid
      ))
    order by m.created_at,m.studio_id limit 1;
  if studio is null then raise exception 'FORBIDDEN'; end if;

  if p_action='list' then
    with all_gifts as (
      select c.*, case when c.state in ('issued','transfer_pending') and c.claim_by<eastern_day
        then 'deadline_passed' else c.state end as display_state
      from credit_internal.gift_certificates c where c.studio_id=studio
    ), matching as (
      select * from all_gifts c where (filter='' or c.display_state=filter)
        and (search='' or position(search in lower(concat_ws(' ',c.certificate_id,c.title,c.occasion,
          c.claim->>'name',c.claim->>'actor',c.intended_actor)))>0)
    ), windowed as (
      select * from matching order by created_at desc,id limit 20 offset (page*20)
    )
    select jsonb_build_object(
      'records',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'certificateId',c.certificate_id,
        'title',c.title,'status',c.display_state,'claimBy',c.claim_by,'quantity',c.quantity)
        order by c.created_at desc,c.id) from windowed c),'[]'::jsonb),
      'total',(select count(*) from matching),
      'overview',(select jsonb_build_object('issued',count(*),
        'awaiting',count(*) filter(where state='claim_pending'),
        'unclaimed',count(*) filter(where display_state in ('issued','transfer_pending')),
        'redeemed',count(*) filter(where state='redeemed'),
        'lessons',coalesce(sum(quantity) filter(where state='redeemed'),0),
        'remaining',coalesce(sum(
          case when package_id is not null then
            (credit_internal.gift_lot_balance(package_id)->>'available')::integer+
            (credit_internal.gift_lot_balance(package_id)->>'reserved')::integer
          when display_state in ('issued','claim_pending','transfer_pending') then quantity else 0 end),0),
        'retailMinor',coalesce(sum(retail_minor) filter(where state<>'revoked'),0),'collectedMinor',0) from all_gifts),
      'services',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name,'duration',b.duration_minutes)
        order by b.name,b.id) from public.booking_services b where b.studio_id=studio and b.published
        and b.category='private' and b.currency='USD' and 'google_meet'=any(b.location_options)
        and 'credits'=any(b.payment_policies)),'[]'::jsonb)
    ) into result;
    return result;
  end if;

  if p_action in ('create','register') then
    select * into svc from public.booking_services where id=(p_value->>'serviceId')::uuid
      and studio_id=studio and published and category='private' and currency='USD'
      and 'google_meet'=any(location_options) and 'credits'=any(payment_policies) for share;
    if not found then raise exception 'VALIDATION_FAILED'; end if;
    if p_action='register' and (svc.duration_minutes<>60 or svc.price_minor<>6000
        or svc.slug<>'60-min-private-acting-coachings') then raise exception 'VALIDATION_FAILED'; end if;
    insert into credit_internal.gift_certificates(studio_id,certificate_id,code_hash,service_id,duration_minutes,
      title,occasion,category,quantity,retail_minor,currency,issued_on,claim_by,transferable,intended_actor,personal_message,internal_notes)
    values(studio,p_value->>'certificateId',p_value->>'codeHash',svc.id,svc.duration_minutes,
      p_value->>'title',p_value->>'occasion',p_value->>'category',(p_value->>'quantity')::integer,
      (p_value->>'retailMinor')::integer,svc.currency,coalesce((p_value->>'issuedOn')::date,eastern_day),
      (p_value->>'claimBy')::date,(p_value->>'transferable')::boolean,p_value->>'intendedActor',
      p_value->>'message',p_value->>'notes')
    on conflict(studio_id,certificate_id) do nothing returning * into g;
    if not found then
      select * into g from credit_internal.gift_certificates
        where studio_id=studio and certificate_id=p_value->>'certificateId';
      if (p_action='register' and g.code_hash<>p_value->>'codeHash') or g.service_id<>svc.id
        or g.quantity<>(p_value->>'quantity')::integer or g.retail_minor<>(p_value->>'retailMinor')::integer
        or (p_action='register' and g.issued_on<>(p_value->>'issuedOn')::date)
        or g.claim_by<(p_value->>'claimBy')::date
        or g.title<>p_value->>'title' or g.occasion<>p_value->>'occasion' then raise exception 'VERSION_CONFLICT'; end if;
      return jsonb_build_object('id',g.id,'state',g.state,'issuedCredits',g.package_id is not null,'replayed',true);
    end if;
    perform credit_internal.gift_audit(g,'issued',p_actor);
    return jsonb_build_object('id',g.id,'state',g.state,'issuedCredits',false);
  end if;

  select * into g from credit_internal.gift_certificates where id=(p_value->>'id')::uuid and studio_id=studio for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  previous:=g.state;
  if p_action='detail' then
    return credit_internal.gift_card(g)||jsonb_build_object('id',g.id,'certificateId',g.certificate_id,
      'state',g.state,'issuedOn',g.issued_on,'category',g.category,'service',(select name from public.booking_services where id=g.service_id),
      'transferStartedAt',g.transfer_started_at,'transferUntil',g.transfer_until,'transfer',g.transfer_contact,
      'claim',g.claim,'verified',g.verified_at is not null,'packageId',g.package_id,'notes',g.internal_notes,
      'recipient',(select jsonb_build_object('id',s.id,'name',s.full_name)
        from public.packages p join public.students s on s.id=p.student_id where p.id=g.package_id),
      'intendedActor',g.intended_actor,'balance',credit_internal.gift_lot_balance(g.package_id),
      'audit',coalesce((select jsonb_agg(jsonb_build_object('action',a.action,'at',a.created_at) order by a.created_at desc,a.id)
        from public.audit_events a where a.studio_id=studio and a.entity_type='gift_certificate' and a.entity_id=g.id),'[]'::jsonb));
  end if;

  if p_action='onboarding' then
    if g.state<>'claim_pending' or g.verified_at is null then raise exception 'REVIEW_REQUIRED'; end if;
    select * into recipient from public.students where id=recipient_id and studio_id=studio and deleted_at is null;
    if not found then raise exception 'FORBIDDEN'; end if;
    if g.claim->>'mode'='guardian' then
      if not recipient.is_minor or g.claim->>'consent' is distinct from 'true'
        or lower(recipient.guardian_email) is distinct from g.claim->>'email'
        or lower(trim(recipient.full_name)) is distinct from lower(trim(g.claim->>'actor'))
      then raise exception 'REVIEW_REQUIRED'; end if;
    elsif recipient.is_minor or lower(recipient.email) is distinct from g.claim->>'email' then
      raise exception 'REVIEW_REQUIRED';
    end if;
    return jsonb_build_object('studioId',studio,'studentId',recipient.id,
      'version',recipient.version,'email',g.claim->>'email',
      'accountType',case when recipient.is_minor then 'guardian' else 'student' end);
  end if;

  if p_action='approve' then
    if g.state='redeemed' then
      if not exists(select 1 from public.packages where id=g.package_id and student_id=recipient_id) then
        raise exception 'VERSION_CONFLICT';
      end if;
      return jsonb_build_object('state',g.state,'replayed',true);
    end if;
    if g.state<>'claim_pending' or g.verified_at is null then raise exception 'REVIEW_REQUIRED'; end if;
    select * into recipient from public.students
      where id=recipient_id and studio_id=studio and deleted_at is null and portal_enabled for update;
    if not found then raise exception 'FORBIDDEN'; end if;
    if g.claim->>'mode'='self' and not recipient.is_minor and recipient.user_id is not null
        and lower(recipient.email)=g.claim->>'email' then
      select lower(u.email) into actor_email from auth.users u where u.id=recipient.user_id
        and u.email_confirmed_at is not null and (g.verified_user is null or g.verified_user=u.id);
    elsif g.claim->>'mode'='guardian' and recipient.is_minor and g.claim->>'consent'='true'
        and lower(trim(recipient.full_name))=lower(trim(g.claim->>'actor')) then
      select lower(u.email) into actor_email from public.student_relationships r
        join auth.users u on u.id=r.user_id and u.email_confirmed_at is not null
        where r.student_id=recipient.id and r.relationship='guardian' and r.can_manage_lessons
          and (g.verified_user is null or g.verified_user=u.id)
          and lower(u.email)=g.claim->>'email' limit 1;
    end if;
    if actor_email is distinct from g.claim->>'email' then raise exception 'REVIEW_REQUIRED'; end if;

    insert into public.packages(student_id,name,currency,price_minor,credit_quantity,auto_apply)
      values(recipient.id,g.title||' · '||g.occasion,g.currency,0,g.quantity,false) returning id into credit_lot;
    update credit_internal.gift_certificates set package_id=credit_lot where id=g.id;
    update credit_internal.package_credit_terms set service_ids=array[g.service_id],
      duration_minutes=g.duration_minutes where package_id=credit_lot;
    perform public.command_grant_student_credits(recipient.id,'gift-certificate:'||g.id::text,
      jsonb_build_object('quantity',g.quantity,'kind','adjustment','reason','Complimentary gift '||g.certificate_id,
        'packageId',credit_lot),p_actor);
    update credit_internal.gift_certificates set state='redeemed',claim=null,verified_user=null,
      verification_hash=null,verification_until=null where id=g.id returning * into g;
  elsif p_action='verification_link' and g.state='claim_pending' and g.verified_at is null then
    update credit_internal.gift_certificates set verification_hash=p_value->>'tokenHash',verification_until=now()+interval '2 days'
      where id=g.id returning * into g;
  elsif p_action='transfer_link' and g.state='transfer_pending' and g.claim_by>=eastern_day then
    update credit_internal.gift_certificates set transfer_hash=p_value->>'tokenHash',transfer_until=now()+interval '7 days'
      where id=g.id returning * into g;
  elsif p_action='extend' and g.state in ('issued','transfer_pending','claim_pending') then
    deadline:=(p_value->>'claimBy')::date;
    if deadline<=g.claim_by or deadline<eastern_day then raise exception 'VALIDATION_FAILED'; end if;
    update credit_internal.gift_certificates set claim_by=deadline where id=g.id returning * into g;
  elsif p_action='reopen' and g.state in ('transfer_pending','claim_pending') then
    update credit_internal.gift_certificates set state='issued',claim=null,claimed_at=null,verified_at=null,verified_user=null,
      verification_hash=null,verification_until=null,transfer_hash=null,transfer_until=null,transfer_contact=null
      where id=g.id returning * into g;
    delete from credit_internal.gift_claim_sessions where gift_id=g.id;
  elsif p_action='rotate' and g.state='issued' and g.certificate_id not in ('HPAC-2026-01','HPAC-2026-02') then
    update credit_internal.gift_certificates set code_hash=p_value->>'codeHash' where id=g.id returning * into g;
    delete from credit_internal.gift_claim_sessions where gift_id=g.id;
  elsif p_action='revoke' and g.state in ('issued','transfer_pending','claim_pending') then
    update credit_internal.gift_certificates set state='revoked',claim=null,verified_user=null,verification_hash=null,
      verification_until=null,transfer_hash=null,transfer_until=null,transfer_contact=null where id=g.id returning * into g;
    delete from credit_internal.gift_claim_sessions where gift_id=g.id;
  else raise exception 'VERSION_CONFLICT';
  end if;
  perform credit_internal.gift_audit(g,p_action,p_actor,previous);
  return jsonb_build_object('state',g.state);
end $$;

create function public.gift_credit_wallet(p_student uuid,p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(credit_internal.gift_card(g)||credit_internal.gift_lot_balance(g.package_id)
    ||jsonb_build_object('packageId',g.package_id,'serviceSlug',b.slug,'studentId',p.student_id,
      'bookable', ((s.user_id=p_actor and not s.is_minor) or exists (
        select 1 from public.student_relationships r where r.student_id=s.id and r.user_id=p_actor
          and r.relationship='guardian' and r.can_manage_lessons))
        and b.published and 'credits'=any(b.payment_policies) and 'google_meet'=any(b.location_options)
        and b.duration_minutes=g.duration_minutes) order by g.created_at desc), '[]'::jsonb)
  from credit_internal.gift_certificates g
  join public.packages p on p.id=g.package_id
  join public.booking_services b on b.id=g.service_id
  join public.students s on s.id=p.student_id and s.deleted_at is null and s.portal_enabled
  where g.state='redeemed' and p.student_id=p_student and (
    s.user_id=p_actor or exists(select 1 from public.student_relationships r
      where r.student_id=p_student and r.user_id=p_actor and r.can_view_finance));
$$;

revoke all on function public.gift_claim_command(text,jsonb,uuid),
  public.gift_manage_command(text,jsonb,uuid),public.gift_credit_wallet(uuid,uuid)
  from public,anon,authenticated;
grant execute on function public.gift_claim_command(text,jsonb,uuid),
  public.gift_manage_command(text,jsonb,uuid),public.gift_credit_wallet(uuid,uuid) to service_role;
revoke all on function credit_internal.gift_audit(credit_internal.gift_certificates,text,uuid,text),
  credit_internal.gift_card(credit_internal.gift_certificates),credit_internal.gift_lot_balance(uuid)
  from public,anon,authenticated,service_role;
-- Keep the existing three-argument eligibility contract for callers which do not
-- have a lesson location. Location-aware callers use the four-argument form.
create function credit_internal.package_matches_issued_terms(p_package uuid,p_service uuid,p_duration interval,p_location text)
returns boolean language sql stable set search_path='' as $$
  select case when g.id is not null
    then (p_service=g.service_id and p_duration=make_interval(mins=>g.duration_minutes)
      and (p_location is null or p_location in ('virtual','google_meet'))) is true
    when t.original_definition_id is not null
    then coalesce(p_service=any(t.service_ids) and p_duration=make_interval(mins=>t.duration_minutes),false)
    end
  from (select p_package as id) p
  left join credit_internal.gift_certificates g on g.package_id=p.id
  left join credit_internal.package_credit_terms t on t.package_id=p.id
$$;
revoke all on function credit_internal.package_matches_issued_terms(uuid,uuid,interval,text) from public,anon,authenticated,service_role;

create or replace function credit_internal.package_matches_issued_terms(p_package uuid,p_service uuid,p_duration interval)
returns boolean language sql stable set search_path='' as $$
  select credit_internal.package_matches_issued_terms(p_package,p_service,p_duration,null)
$$;

-- Guard all ledger writers and preserve held coverage on format edits.
create function credit_internal.guard_gift_credit_debit()
returns trigger language plpgsql security definer set search_path='' as $$
declare g credit_internal.gift_certificates;
begin
  select * into g from credit_internal.gift_certificates where package_id=new.package_id;
  if found and new.quantity<0 and new.lesson_id is not null and not exists (
    select 1 from public.lessons l join public.packages p on p.id=g.package_id
    where l.id=new.lesson_id and l.student_id=p.student_id and l.studio_id=g.studio_id
      and (new.covered_student_id is null or new.covered_student_id=p.student_id)
      and l.location_type='virtual' and l.service_id=g.service_id
      and l.ends_at-l.starts_at=make_interval(mins=>g.duration_minutes)
  ) then raise exception 'CREDIT_UNAVAILABLE'; end if;
  return new;
end $$;
create trigger guard_gift_credit_debit before insert on public.package_credit_entries
  for each row execute function credit_internal.guard_gift_credit_debit();

create function credit_internal.guard_gift_lesson_format()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.location_type is distinct from old.location_type and new.location_type is distinct from 'virtual' and exists(
    select 1 from public.package_credit_entries e join credit_internal.gift_certificates g on g.package_id=e.package_id
    where e.lesson_id=new.id group by e.package_id having sum(e.quantity)<0
  ) then raise exception 'INVALID_TRANSITION: Release the virtual gift credit before changing the lesson format.'; end if;
  return new;
end $$;
create trigger guard_gift_lesson_format before update of location_type on public.lessons
  for each row execute function credit_internal.guard_gift_lesson_format();
revoke all on function credit_internal.guard_gift_credit_debit(),credit_internal.guard_gift_lesson_format()
  from public,anon,authenticated,service_role;

create function public.gift_booking_recipient(p_package uuid,p_service uuid,p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',s.id,'name',coalesce(nullif(s.preferred_name,''),s.full_name),
    'email',coalesce(nullif(s.email,''),u.email),'isMinor',s.is_minor,'guardianName',coalesce(nullif(s.guardian_name,''),u.email),
    'guardianEmail',u.email,'available',public.package_credit_balance(p.id))
  from credit_internal.gift_certificates g
  join public.packages p on p.id=g.package_id
  join public.students s on s.id=p.student_id and s.studio_id=g.studio_id
  join public.booking_services b on b.id=g.service_id and b.studio_id=g.studio_id
  join auth.users u on u.id=p_actor and u.email_confirmed_at is not null
  where g.state='redeemed' and g.package_id=p_package and g.service_id=p_service
    and b.duration_minutes=g.duration_minutes and b.published and 'credits'=any(b.payment_policies)
    and 'google_meet'=any(b.location_options)
    and s.deleted_at is null and s.portal_enabled and (
      (s.user_id=p_actor and not s.is_minor and lower(s.email)=lower(u.email))
      or (s.is_minor and exists(select 1 from public.student_relationships r
        where r.student_id=s.id and r.user_id=p_actor and r.relationship='guardian' and r.can_manage_lessons))
    )
$$;
revoke all on function public.gift_booking_recipient(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.gift_booking_recipient(uuid,uuid,uuid) to service_role;

-- An explicit gift booking passes its verified lot through the existing booking
-- policy snapshot. The locked reservation accounting remains authoritative.

create or replace function credit_internal.evaluate_student_lesson_credit(
  p_student uuid, p_lesson uuid, p_mode text default 'automatic',
  p_allocated jsonb default '{}'::jsonb, p_package uuid default null,
  p_needs_review boolean default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  l public.lessons;
  pkg public.packages;
  enabled boolean;
  reason text;
  state text := 'ineligible';
  reservation_count integer;
  reserved_package uuid;
  matching_lots integer;
  includes_shared boolean;
begin
  if p_mode not in ('automatic', 'enable_preview', 'manual')
     or jsonb_typeof(p_allocated) is distinct from 'object' then
    raise exception 'VALIDATION_FAILED: Invalid coverage evaluation mode.' using errcode = '22023';
  end if;
  select x.* into l from public.lessons x join public.students s on s.id = p_student
    where x.id = p_lesson and x.studio_id = s.studio_id
      and (x.student_id = p_student or exists(
        select 1 from public.lesson_participants lp where lp.lesson_id = x.id
          and lp.student_id = p_student and lp.status in ('reserved', 'confirmed')));
  if l.id is null then
    return jsonb_build_object('state', 'ineligible', 'reasonCode', 'lesson_ineligible', 'eligible', false);
  end if;
  select coalesce(sum(t.qty), 0)::integer, (array_agg(t.package_id order by t.package_id))[1]
    into reservation_count, reserved_package
    from (select e.package_id, greatest(0, -sum(e.quantity))::integer qty
      from public.package_credit_entries e join public.packages p on p.id = e.package_id
      where e.lesson_id = l.id and coalesce(e.covered_student_id,p.student_id) = p_student
      group by e.package_id having sum(e.quantity) < 0) t;

  -- A date correction preserves accounting. Only an explicit manual credit
  -- command may allocate coverage to a corrected record afterward.
  if p_mode<>'manual' and exists(select 1 from lesson_ops.datetime_corrections c where c.lesson_id=l.id) then
    return jsonb_build_object('state','review_required','reasonCode','reconciliation_required','eligible',false,'existingReservation',reservation_count>0);
  end if;
  if l.status <> 'scheduled' and not (p_mode = 'manual' and l.status = 'completed') then
    reason := 'lesson_ineligible';
  elsif l.invoice_payment_pending or l.direct_checkout_id is not null or exists(select 1 from public.studio_invoices i cross join jsonb_array_elements(i.items) x
    where i.student_id = p_student and i.checkout_key is not null
      and x->'lessonIds' @> to_jsonb(array[l.id::text])) then
    reason := 'payment_pending';
    if reservation_count > 0 then state := 'review_required'; end if;
  elsif reservation_count > 1 then
    select * into pkg from public.packages where id = reserved_package;
    return jsonb_build_object('state', 'review_required', 'reasonCode', 'reconciliation_required',
      'eligible', false, 'existingReservation', true, 'packageId', pkg.id, 'expiresAt', pkg.expires_at);
  elsif reservation_count = 1 then
    select * into pkg from public.packages where id = reserved_package;
    if l.status = 'scheduled' and pkg.expires_at <= greatest(now(), l.starts_at) then
      return jsonb_build_object('state', 'review_required', 'reasonCode', 'expires_before_lesson',
        'eligible', false, 'existingReservation', true, 'packageId', pkg.id, 'expiresAt', pkg.expires_at);
    end if;
    if (l.student_id = p_student and (l.paid_minor > 0 or l.payment_status in ('paid', 'partially_paid', 'waived', 'refunded')))
       or exists(select 1 from public.lesson_participants lp join public.bookings b on b.id = lp.booking_id
         where lp.lesson_id = l.id and b.student_id = p_student and b.payment_policy <> 'credits'
           and b.payment_status in ('paid', 'partially_paid', 'processing')) then
      return jsonb_build_object('state', 'review_required', 'reasonCode', 'reconciliation_required',
        'eligible', false, 'existingReservation', true, 'packageId', pkg.id, 'expiresAt', pkg.expires_at);
    end if;
    return jsonb_build_object('state', 'covered', 'reasonCode', 'already_reserved',
      'eligible', false, 'existingReservation', true, 'packageId', pkg.id, 'expiresAt', pkg.expires_at);
  elsif coalesce(p_needs_review, (public.student_credit_summary(p_student)->>'needsReview')::boolean) then
    reason := 'reconciliation_required'; state := 'review_required';
  elsif exists(select 1 from public.package_credit_entries e join public.packages p on p.id=e.package_id
    where p.student_id=p_student and e.lesson_id=l.id group by e.lesson_id having sum(e.quantity)>0) then
    reason := 'reconciliation_required'; state := 'review_required';
  elsif l.student_id = p_student and l.payment_status = 'partially_paid' then
    reason := 'partially_paid';
  elsif l.student_id = p_student and (l.payment_status = 'paid' or l.paid_minor > 0) then
    reason := 'cash_paid';
  elsif l.student_id = p_student and l.payment_status in ('waived', 'refunded') then
    reason := 'lesson_ineligible';
  else
    select case when b.payment_status = 'processing' then 'payment_pending'
        when b.payment_status = 'partially_paid' then 'partially_paid' else 'cash_paid' end
      into reason from public.lesson_participants lp join public.bookings b on b.id = lp.booking_id
      where lp.lesson_id = l.id and b.student_id = p_student and b.payment_policy <> 'credits'
        and b.payment_status in ('paid', 'partially_paid', 'processing')
      order by case b.payment_status when 'processing' then 0 when 'partially_paid' then 1 else 2 end, b.id
      limit 1;
    if reason is null then
      select case when exists(select 1 from public.student_credit_accounts where student_id=p_student)
        then (select auto_apply from public.student_credit_accounts where student_id=p_student) else false end into enabled;
      if p_mode <> 'manual' and l.source_provider is not null and l.source_provider not in ('studio','public_booking') then
        reason := 'reconciliation_required'; state := 'review_required';
      elsif p_mode = 'automatic' and enabled is null then
        reason := 'mixed_settings_review'; state := 'review_required';
      elsif p_mode = 'automatic' and enabled = false then
        reason := 'auto_disabled';
      else
        select p.* into pkg from public.packages p
          where credit_internal.package_covers_student(p.id,p.student_id,p_student)
            and (p_package is null or p.id = p_package)
            and credit_internal.package_matches_issued_terms(p.id,l.service_id,l.ends_at-l.starts_at,l.location_type) is not false
            and (not exists(select 1 from credit_internal.package_beneficiaries b where b.package_id=p.id)
              or credit_internal.shared_lesson_can_use_package(l,p_student))
            and (p_mode <> 'automatic' or coalesce(enabled, p.auto_apply))
            and (p.expires_at is null or p.expires_at > greatest(now(), l.starts_at))
            and public.package_credit_balance(p.id) - coalesce((p_allocated->>p.id::text)::integer, 0) > 0
          order by p.expires_at nulls last, p.created_at, p.id limit 1;
        if pkg.id is not null and p_package is null then
          select count(*),bool_or(exists(select 1 from credit_internal.package_beneficiaries b where b.package_id=p.id))
            into matching_lots,includes_shared
          from public.packages p where credit_internal.package_covers_student(p.id,p.student_id,p_student)
            and (p_mode<>'automatic' or coalesce(enabled,p.auto_apply))
            and (p.expires_at is null or p.expires_at>greatest(now(),l.starts_at))
            and public.package_credit_balance(p.id)-coalesce((p_allocated->>p.id::text)::integer,0)>0
            and credit_internal.package_matches_issued_terms(p.id,l.service_id,l.ends_at-l.starts_at,l.location_type) is not false
            and (not exists(select 1 from credit_internal.package_beneficiaries b where b.package_id=p.id)
              or credit_internal.shared_lesson_can_use_package(l,p_student));
          if matching_lots>1 and includes_shared then
            return jsonb_build_object('state','review_required','reasonCode','reconciliation_required','eligible',false);
          end if;
        end if;
        if pkg.id is not null then
          return jsonb_build_object('state', 'eligible_unreserved', 'reasonCode', 'eligible',
            'eligible', true, 'packageId', pkg.id, 'expiresAt', pkg.expires_at);
        end if;
        if p_mode = 'automatic' and enabled is null and exists(
          select 1 from public.packages p where credit_internal.package_covers_student(p.id,p.student_id,p_student) and not p.auto_apply
            and (p_package is null or p.id = p_package)
            and credit_internal.package_matches_issued_terms(p.id,l.service_id,l.ends_at-l.starts_at,l.location_type) is not false
            and (not exists(select 1 from credit_internal.package_beneficiaries b where b.package_id=p.id)
              or credit_internal.shared_lesson_can_use_package(l,p_student))
            and (p.expires_at is null or p.expires_at > greatest(now(), l.starts_at))
            and public.package_credit_balance(p.id) - coalesce((p_allocated->>p.id::text)::integer, 0) > 0) then
          reason := 'mixed_settings_review'; state := 'review_required';
        elsif exists(select 1 from public.packages p where credit_internal.package_covers_student(p.id,p.student_id,p_student)
          and (p_package is null or p.id = p_package)
            and credit_internal.package_matches_issued_terms(p.id,l.service_id,l.ends_at-l.starts_at,l.location_type) is not false
            and (not exists(select 1 from credit_internal.package_beneficiaries b where b.package_id=p.id)
              or credit_internal.shared_lesson_can_use_package(l,p_student))
          and (p_mode <> 'automatic' or coalesce(enabled, p.auto_apply))
          and p.expires_at > now() and p.expires_at <= l.starts_at
          and public.package_credit_balance(p.id) - coalesce((p_allocated->>p.id::text)::integer, 0) > 0) then
          reason := 'expires_before_lesson';
        else
          reason := 'no_available_credits';
        end if;
      end if;
    end if;
  end if;
  return jsonb_build_object('state', state, 'reasonCode', reason, 'eligible', false);
end;
$$;

create or replace function public.reserve_student_lesson_credit(
  p_lesson_id uuid, p_student uuid, p_package_id uuid default null,
  p_manual boolean default false, p_reason text default 'Credit reserved for upcoming lesson'
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  l public.lessons;
  decision jsonb;
  credit_package uuid;
begin
  select * into l from public.lessons where id = p_lesson_id;
  if l.id is null or not exists(select 1 from public.students s where s.id = p_student and s.studio_id = l.studio_id) then return null; end if;
  if l.student_id is distinct from p_student and not exists(select 1 from public.lesson_participants
    where lesson_id = l.id and student_id = p_student and status in ('confirmed','reserved')) then return null; end if;
  perform 1 from public.students where id = p_student for update;
  select * into l from public.lessons where id = p_lesson_id for update;
  if p_manual and p_package_id is null then
    select (b.policy_snapshot->>'giftPackageId')::uuid into p_package_id
      from public.lesson_participants lp join public.bookings b on b.id=lp.booking_id
      where lp.lesson_id=l.id and lp.student_id=p_student and b.payment_policy='credits'
        and b.policy_snapshot ? 'giftPackageId' limit 1;
  end if;
  decision := credit_internal.evaluate_student_lesson_credit(p_student, l.id,
    case when p_manual then 'manual' else 'automatic' end, '{}'::jsonb, p_package_id);
  credit_package := (decision->>'packageId')::uuid;
  if coalesce((decision->>'existingReservation')::boolean, false) then return credit_package; end if;
  if not (decision->>'eligible')::boolean then return null; end if;
  perform 1 from public.packages where id = credit_package for update;
  if not found then return null; end if;
  -- Recheck after waiting for a lot lock so a concurrent expiry/balance edit
  -- cannot make the earlier read actionable. Student locks serialize normal
  -- reservations; the lot lock also protects less common package edits.
  decision := credit_internal.evaluate_student_lesson_credit(p_student, l.id,
    case when p_manual then 'manual' else 'automatic' end, '{}'::jsonb, p_package_id);
  if not (decision->>'eligible')::boolean or (decision->>'packageId')::uuid is distinct from credit_package then return null; end if;
  insert into public.package_credit_entries(package_id,lesson_id,kind,quantity,reason,covered_student_id)
    values(credit_package,l.id,case when l.status = 'completed' then 'consumption'::public.credit_entry_kind
      else 'reservation'::public.credit_entry_kind end,-1,p_reason,p_student);
  update public.bookings b set payment_policy = 'credits',payment_status = 'paid',version = b.version+1,updated_at = now()
    where b.student_id = p_student and b.paid_minor = 0
      and b.id in(select booking_id from public.lesson_participants where lesson_id = l.id and student_id = p_student);
  update public.lessons set package_id = credit_package,
    payment_status = 'paid_by_credit',version = version+1,updated_at = now() where id = l.id and student_id = p_student;
  perform public.sync_invoice_lesson_credit(l.id,p_student);
  return credit_package;
end;
$$;

create or replace function lesson_ops.payment_context(p_actor uuid,p_lesson uuid,p_direct boolean,p_attempt uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare l public.lessons; b public.bookings; participant public.lesson_participants; reason text; money_currency text; count_participants bigint; paid bigint; result jsonb;
begin
 select * into l from public.lessons where id=p_lesson;
  if p_actor is null or l.id is null or
   (not p_direct and not exists(select 1 from public.memberships where user_id=p_actor and studio_id=l.studio_id and role='coach')) or
   (p_direct and p_attempt is null and not training_internal.is_lesson_payer(p_actor,l.student_id)) or
   (p_direct and p_attempt is not null and l.direct_checkout_id is distinct from p_attempt)
 then raise exception 'FORBIDDEN' using errcode='42501'; end if;
 select count(*) into count_participants from public.lesson_participants where lesson_id=l.id;
 if count_participants=1 then select * into participant from public.lesson_participants where lesson_id=l.id; end if;
 if participant.booking_id is not null then select * into b from public.bookings where id=participant.booking_id; end if;
 select coalesce(sum(r.amount_minor),0) into paid from lesson_ops.payment_receipts r join public.payment_entries e on e.id=r.payment_entry_id and e.student_id=r.student_id and e.kind='payment' and e.amount_minor=r.amount_minor and e.currency=r.currency where r.lesson_id=l.id;
 select coalesce(nullif(b.currency,''),nullif(s.settings->>'currency','')) into money_currency from public.studios s where s.id=l.studio_id;
 if not exists(select 1 from public.students where id=l.student_id and studio_id=l.studio_id and deleted_at is null) then reason:='student_unavailable';
 elsif l.invoice_id is not null or exists(select 1 from public.studio_invoices i where i.status<>'void' and exists(select 1 from jsonb_array_elements(i.items) item where item->'lessonIds' @> to_jsonb(array[l.id::text]))) then reason:='use_invoice';
 elsif l.invoice_payment_pending and p_attempt is null then reason:='checkout_pending';
  elsif p_direct and (l.source_provider is distinct from 'studio' or l.payment_needs_review or l.service_id is null) then reason:='price_or_status_review';
 elsif l.status not in ('scheduled','completed') then reason:='outcome_review';
 elsif coalesce(l.capacity,1)>1 or l.offering_id is not null or (l.series_id is not null and not (
   b.id is not null and b.series_id is null and b.service_id=l.service_id
   and b.admin_override->'createdByCoach' is not distinct from 'true'::jsonb
   and exists(select 1 from public.recurring_series s where s.id=l.series_id
     and s.studio_id=l.studio_id and s.student_id=l.student_id and s.service_id=l.service_id
     and s.kind='fixed' and s.recurrence_rule->>'bookingMode'='per_occurrence')
 )) or count_participants>1 or (count_participants=1 and participant.student_id is distinct from l.student_id) then reason:='allocation_review';
 elsif l.package_id is not null or exists(select 1 from public.package_credit_entries where lesson_id=l.id) then reason:='credit_review';
 elsif p_direct and p_attempt is null and exists(
   select 1 from credit_internal.package_beneficiaries member join public.packages p on p.id=member.package_id
   where credit_internal.package_covers_student(p.id,p.student_id,l.student_id)
     and credit_internal.package_matches_issued_terms(p.id,l.service_id,l.ends_at-l.starts_at,l.location_type) is true
     and (p.expires_at is null or p.expires_at>greatest(now(),l.starts_at))
     and public.package_credit_balance(p.id)>0
 ) and ((credit_internal.evaluate_student_lesson_credit(l.student_id,l.id,'automatic')->>'eligible')::boolean
   or credit_internal.evaluate_student_lesson_credit(l.student_id,l.id,'manual')->>'state'='review_required')
 then reason:='credit_review';
 elsif exists(select 1 from lesson_ops.datetime_corrections c where c.lesson_id=l.id and c.financial_review_required and not exists(select 1 from lesson_ops.datetime_correction_reviews r where r.correction_id=c.id and r.kind='financial')) then reason:='correction_review';
 elsif b.id is not null and (b.studio_id<>l.studio_id or b.student_id is distinct from l.student_id or b.series_id is not null or b.offering_id is not null or b.status not in ('confirmed','completed') or exists(select 1 from public.lesson_participants where booking_id=b.id and lesson_id<>l.id)) then reason:='allocation_review';
 elsif b.id is not null and (b.payment_policy<>'pay_later' or b.stripe_checkout_session_id is not null or b.stripe_subscription_id is not null or b.payment_status in ('processing','refunded','past_due','failed')) then reason:='provider_review';
 elsif p_direct and b.id is not null and (
   b.admin_override->'createdByCoach' is distinct from 'true'::jsonb
   or b.service_id is distinct from l.service_id
   or b.auto_charge_balance or b.payment_status not in ('due','partially_paid')
   or participant.status not in ('confirmed','attended')) then reason:='provider_review';
 elsif p_direct and not exists(select 1 from public.booking_services svc where svc.id=l.service_id
   and svc.studio_id=l.studio_id and svc.currency=money_currency) then reason:='price_or_status_review';
 elsif money_currency is null or money_currency!~'^[A-Z]{3}$' then reason:='currency_review';
 elsif l.price_minor is null or l.price_minor<=0 or l.price_minor>9007199254740991 or l.payment_status not in ('due','partially_paid') then reason:='price_or_status_review';
 elsif exists(select 1 from lesson_ops.payment_receipts r left join public.payment_entries e on e.id=r.payment_entry_id and e.student_id=r.student_id and e.kind='payment' and e.amount_minor=r.amount_minor and e.currency=r.currency where r.lesson_id=l.id and (e.id is null or r.student_id<>l.student_id or r.studio_id<>l.studio_id or r.currency is distinct from money_currency)) then reason:='historical_totals_review';
 elsif coalesce(l.paid_minor,0)<>paid or (b.id is not null and (b.paid_minor<>paid or b.total_minor is distinct from l.price_minor)) then reason:='historical_totals_review';
 elsif paid>=l.price_minor then reason:='no_balance';
 end if;
 result:=jsonb_build_object('lessonId',l.id,'version',l.version,'studentId',l.student_id,'participantId',participant.id,'bookingId',b.id,'bookingVersion',b.version,'currency',money_currency,'priceMinor',l.price_minor,'paidMinor',coalesce(l.paid_minor,0),'remainingMinor',greatest(0,coalesce(l.price_minor,0)-coalesce(l.paid_minor,0)),'eligible',reason is null,'reasonCode',reason);
 return result||jsonb_build_object('reviewToken',encode(extensions.digest(jsonb_build_object('actor',p_actor,'context',result)::text,'sha256'),'hex'));
end $$;

create function public.wave3_booking_credit_check(
  p_actor uuid,p_student uuid,p_service uuid,p_starts timestamptz[],p_offering uuid,p_location text
) returns text language plpgsql stable security definer set search_path='' as $$
declare svc public.booking_services; starts_at timestamptz; n integer; has_shared boolean;
begin
  if not training_internal.is_lesson_payer(p_actor,p_student) then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  if coalesce(cardinality(p_starts),0) not between 1 and 50
    or exists(select 1 from unnest(p_starts) x where x is null) then
    raise exception 'VALIDATION_FAILED';
  end if;
  select b.* into svc from public.booking_services b join public.students s on s.studio_id=b.studio_id
    where s.id=p_student and b.id=p_service;
  if svc.id is null then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  select max(t) into starts_at from unnest(p_starts) t;
  select count(*),bool_or(shared) into n,has_shared from (
    select p.id, exists(select 1 from credit_internal.package_beneficiaries b where b.package_id=p.id) shared
    from public.packages p
    where credit_internal.package_covers_student(p.id,p.student_id,p_student)
      and (p.expires_at is null or p.expires_at>greatest(now(),starts_at))
      and public.package_credit_balance(p.id)>=cardinality(p_starts)
      and credit_internal.package_matches_issued_terms(p.id,svc.id,make_interval(mins=>svc.duration_minutes),p_location) is not false
  ) matches where not shared or p_offering is null;
  if n>1 and has_shared then return 'review'; end if;
  return case when n>0 then 'eligible' else 'unavailable' end;
end $$;
revoke all on function public.wave3_booking_credit_check(uuid,uuid,uuid,timestamptz[],uuid,text) from public,anon,authenticated;
grant execute on function public.wave3_booking_credit_check(uuid,uuid,uuid,timestamptz[],uuid,text) to service_role;
