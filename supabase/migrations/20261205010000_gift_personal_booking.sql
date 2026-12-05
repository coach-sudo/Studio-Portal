-- Personal booking credentials are separate from certificate, claim and portal credentials.
create table credit_internal.gift_booking_access (
  link_hash text primary key check (link_hash ~ '^[a-f0-9]{64}$'),
  gift_id uuid not null references credit_internal.gift_certificates(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  link_until timestamptz not null default now()+interval '14 days',
  session_hash text unique check (session_hash ~ '^[a-f0-9]{64}$'),
  session_until timestamptz
);
create index gift_booking_access_gift on credit_internal.gift_booking_access(gift_id);
create unique index gift_booking_session_tag on credit_internal.gift_booking_access
  ((encode(sha256(session_hash::bytea),'hex'))) where session_hash is not null;

create table credit_internal.gift_booking_delivery (
  booking_id uuid primary key references public.bookings(id) on delete cascade,
  attempt uuid not null,
  attempted_at timestamptz not null default now(),
  status text not null check (status in ('sending','accepted','failed','uncertain'))
);

alter table credit_internal.gift_booking_access enable row level security;
alter table credit_internal.gift_booking_delivery enable row level security;
revoke all on credit_internal.gift_booking_access,credit_internal.gift_booking_delivery from public,anon,authenticated;

create function public.gift_booking_access(p_action text,p jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  g credit_internal.gift_certificates;
  access credit_internal.gift_booking_access;
  booking public.bookings;
  delivery credit_internal.gift_booking_delivery;
  recipient jsonb;
  contact_id uuid;
  contact jsonb;
  details jsonb;
  keep_session boolean:=false;
begin
  if p_action in ('issue','manual_issue') then
    select * into g from credit_internal.gift_certificates where id=(p->>'id')::uuid for update;
    if not found or g.state<>'redeemed'
      or g.approved_contact is null or not coalesce(p->>'linkHash' ~ '^[a-f0-9]{64}$',false)
    then return null; end if;
    if p_action='issue' and (g.gift_mail#>>'{approval,status}' is distinct from 'sending'
      or g.gift_mail#>>'{approval,attempt}' is distinct from p->>'attempt')
    then return null; end if;
    if p_action='manual_issue' and not exists (
      select 1 from public.memberships m where m.studio_id=g.studio_id and m.role='coach'
        and m.user_id=(p->>'actor')::uuid
    ) then return null; end if;
    select id into contact_id from auth.users u
      where lower(u.email)=g.approved_contact->>'email' and u.email_confirmed_at is not null
        and public.gift_booking_recipient(g.package_id,g.service_id,u.id) is not null;
    if not found then return null; end if;
    delete from credit_internal.gift_booking_access where gift_id=g.id
      and link_until<now() and coalesce(session_until,'-infinity')<now();
    insert into credit_internal.gift_booking_access(link_hash,gift_id,recipient_id)
      values(p->>'linkHash',g.id,contact_id);
    if p_action='manual_issue' then
      perform credit_internal.gift_audit(g,'personal_booking_link_created',(p->>'actor')::uuid);
    end if;
    return jsonb_build_object('issued',true);
  end if;

  if not coalesce(p->>'sessionHash' ~ '^[a-f0-9]{64}$',false) then return null; end if;
  if p_action='exchange' then
    select * into access from credit_internal.gift_booking_access
      where link_hash=p->>'linkHash' and link_until>now() for update;
    if not found then return null; end if;
    if access.session_hash is not null then
      keep_session:=access.session_hash is not distinct from p->>'existingSessionHash';
      if access.session_until<=now() or (not keep_session and access.session_hash<>p->>'sessionHash')
      then return null; end if;
    end if;
  elsif p_action in ('session','mail_start','mail_finish') then
    select * into access from credit_internal.gift_booking_access
      where session_hash=p->>'sessionHash' and session_until>now();
    if not found then return null; end if;
  else
    return null;
  end if;

  select * into g from credit_internal.gift_certificates where id=access.gift_id and state='redeemed';
  if not found then return null; end if;
  contact:=g.approved_contact;
  if not exists (select 1 from auth.users u where u.id=access.recipient_id
      and u.email_confirmed_at is not null and lower(u.email)=contact->>'email')
  then return null; end if;
  recipient:=public.gift_booking_recipient(g.package_id,g.service_id,access.recipient_id);
  if recipient is null then return null; end if;
  if p_action='exchange' and access.session_hash is null then
    update credit_internal.gift_booking_access set session_hash=p->>'sessionHash',
      session_until=now()+interval '7 days' where link_hash=access.link_hash;
  end if;

  details:=jsonb_build_object('giftId',g.id,'packageId',g.package_id,'serviceId',g.service_id,
    'studioId',g.studio_id,'recipientId',access.recipient_id,'recipient',recipient,'contact',contact,
    'keepSession',keep_session,
    'serviceSlug',(select slug from public.booking_services where id=g.service_id));
  if p_action in ('exchange','session') then return details; end if;

  select * into booking from public.bookings b where b.id=(p->>'bookingId')::uuid
    and b.studio_id=g.studio_id and b.service_id=g.service_id
    and b.student_id=(recipient->>'id')::uuid and b.status='confirmed'
    and b.total_minor=0 and b.payment_policy='credits'
    and b.policy_snapshot->>'giftPackageId'=g.package_id::text
    and b.policy_snapshot->>'giftBookingGrant'=encode(sha256(access.session_hash::bytea),'hex')
    for update;
  if not found then return null; end if;

  select * into delivery from credit_internal.gift_booking_delivery where booking_id=booking.id;
  if p_action='mail_finish' then
    if p->>'status' in ('accepted','failed','uncertain') then
      update credit_internal.gift_booking_delivery set status=p->>'status'
        where booking_id=booking.id and attempt=(p->>'attempt')::uuid and status='sending';
    end if;
    return '{}'::jsonb;
  end if;
  if delivery.status='accepted' then return jsonb_build_object('status','accepted'); end if;
  if delivery.attempted_at>now()-interval '2 minutes' or
    (delivery.status in ('sending','uncertain') and not coalesce((p->>'resend')::boolean,false)) then
    return jsonb_build_object('status',delivery.status);
  end if;
  insert into credit_internal.gift_booking_delivery(booking_id,attempt,status)
    values(booking.id,(p->>'attempt')::uuid,'sending')
    on conflict (booking_id) do update set attempt=excluded.attempt,attempted_at=now(),status='sending';
  return details||jsonb_build_object('send',true,'title',g.title,'duration',g.duration_minutes,
    'startsAt',booking.starts_at,'timezone',booking.timezone,'reference',booking.reference);
end $$;

revoke all on function public.gift_booking_access(text,jsonb) from public,anon,authenticated;
grant execute on function public.gift_booking_access(text,jsonb) to service_role;


-- Recheck the narrow authorization when the canonical booking commits.
create function credit_internal.enforce_personal_gift_booking()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  session_key text;
  access jsonb;
begin
  if new.status='confirmed' and old.status is distinct from new.status
    and new.policy_snapshot ? 'giftBookingGrant' then
    select session_hash into session_key from credit_internal.gift_booking_access
      where session_hash is not null and encode(sha256(session_hash::bytea),'hex')=new.policy_snapshot->>'giftBookingGrant';
    access:=public.gift_booking_access('session',jsonb_build_object('sessionHash',session_key));
    if access is null or (access->>'studioId')::uuid is distinct from new.studio_id
      or (access->>'serviceId')::uuid is distinct from new.service_id
      or access->>'packageId' is distinct from new.policy_snapshot->>'giftPackageId'
      or (access#>>'{recipient,id}')::uuid is distinct from new.student_id
      or new.total_minor<>0 or new.payment_policy<>'credits' or new.location<>'google_meet'
    then raise exception 'FORBIDDEN'; end if;
  end if;
  return new;
end $$;
revoke all on function credit_internal.enforce_personal_gift_booking() from public,anon,authenticated;
create trigger personal_gift_booking_guard before update of status on public.bookings
  for each row execute function credit_internal.enforce_personal_gift_booking();
