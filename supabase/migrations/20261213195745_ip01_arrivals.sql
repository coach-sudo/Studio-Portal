begin;
-- No private values in studios.settings, lessons, outbox or projection payloads.
create table lesson_ops.studio_arrival (
 studio_id uuid primary key references public.studios on delete cascade,
 revision uuid not null default gen_random_uuid(),
 enabled boolean not null, details jsonb not null
);
create table lesson_ops.arrival (
 lesson_id uuid primary key references public.lessons on delete cascade,
 revision uuid not null, details jsonb not null, released boolean not null default false,
 pending uuid default gen_random_uuid(), changed timestamptz not null default now()
);
create table lesson_ops.arrival_audit (
 lesson_id uuid not null, actor uuid not null, action text not null,
 revision uuid not null, recorded_at timestamptz not null default now()
);
alter table lesson_ops.studio_arrival enable row level security;
alter table lesson_ops.arrival enable row level security;
alter table lesson_ops.arrival_audit enable row level security;
revoke all on lesson_ops.studio_arrival,lesson_ops.arrival,lesson_ops.arrival_audit from public,anon,authenticated,service_role;
create index arrival_pending on lesson_ops.arrival(changed) where pending is not null;

-- Lock the reviewed location while creating an in-person checkout or hold.
create function lesson_ops.check_arrival_revision() returns trigger language plpgsql security definer set search_path='' as $$
begin
 -- Legacy privileged writers have no reviewed revision. The public handler always requires it.
 if new.location='in_person' and new.status in ('held','pending_payment') and new.policy_snapshot ? 'arrivalRevision' then
  perform from lesson_ops.studio_arrival c where c.studio_id=new.studio_id and enabled
    and c.revision::text=new.policy_snapshot->>'arrivalRevision' for share;
  if not found then raise exception 'VERSION_CONFLICT: Review the current studio location.'; end if;
 end if;
 return new;
end $$;
revoke all on function lesson_ops.check_arrival_revision() from public,anon,authenticated;
create trigger ip01_booking before insert on public.bookings for each row execute function lesson_ops.check_arrival_revision();

create table lesson_ops.arrival_review(session_id text primary key, recorded_at timestamptz not null default now());
alter table lesson_ops.arrival_review enable row level security;
revoke all on lesson_ops.arrival_review from public,anon,authenticated,service_role;

create function lesson_ops.snapshot_arrival() returns trigger language plpgsql security definer set search_path='' as $$
declare cfg lesson_ops.studio_arrival;
begin
 if tg_op='UPDATE' and old.status='scheduled' and
  (new.location_type,new.meeting_provider) is distinct from (old.location_type,old.meeting_provider)
  and (old.location_type='in_person' or new.location_type='in_person') then
  raise exception 'REVIEW_REQUIRED: Review availability, payment and credits before replacing the lesson. Format unchanged.';
 end if;
 if new.imported_at is not null then return new; end if;
 if new.location_type<>'in_person' or new.status<>'scheduled' then return new; end if;
 if tg_when='BEFORE' then
   new.join_url:=null;
   if tg_op='INSERT' then
    select * into cfg from lesson_ops.studio_arrival where studio_id=new.studio_id for share;
    new.location_label:=concat_ws(' · ','In person',cfg.details->>'label');
   elsif new.location_label is distinct from old.location_label and not exists(
    select 1 from lesson_ops.arrival where lesson_id=new.id and new.location_label='In person · '||(details->>'label')
   ) then new.location_label:=old.location_label; end if;
 elsif tg_op='INSERT' then
   insert into lesson_ops.arrival(lesson_id,revision,details)
    select new.id,revision,details from lesson_ops.studio_arrival where studio_id=new.studio_id and details ? 'label';
 elsif new.payment_status is distinct from old.payment_status and new.payment_status in ('paid','paid_by_credit','waived') then
   update lesson_ops.arrival set pending=gen_random_uuid(),changed=now() where lesson_id=new.id;
 end if;
 return new;
end $$;
revoke all on function lesson_ops.snapshot_arrival() from public,anon,authenticated;
create trigger ip01_label before insert or update of location_type,meeting_provider,location_label,join_url on public.lessons
 for each row execute function lesson_ops.snapshot_arrival();
create trigger ip01_snapshot after insert or update of payment_status on public.lessons
 for each row execute function lesson_ops.snapshot_arrival();

-- Only the server can select an operation or supply a verified actor.
create function public.ip01_arrival(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 op text:=p->>'op'; actor uuid:=(p->>'actor')::uuid; studio uuid:=(p->>'studio')::uuid;
 l public.lessons; b public.bookings; cfg lesson_ops.studio_arrival; a lesson_ops.arrival;
 student uuid:=(p->>'student')::uuid; coach boolean; covered boolean:=false; allowed boolean:=false;
 recipient text:=lower(p->>'recipient'); decision jsonb; details jsonb:=p->'details'; result jsonb;
begin
 if op='review' then
  insert into lesson_ops.arrival_review(session_id) values(p->>'session') on conflict do nothing;
  return '{}'::jsonb;
 end if;
 if op='pending' then
  -- Retain the public historical label, expire superseded access instructions.
  delete from lesson_ops.arrival x using public.lessons y where y.id=x.lesson_id and y.ends_at<now()-interval '30 days';
  return (select coalesce(jsonb_agg(t),'[]') from (
    select x.lesson_id,x.pending,x.changed from lesson_ops.arrival x join public.lessons y on y.id=x.lesson_id
    where pending is not null and changed<now()-interval '90 seconds' and y.status='scheduled' and y.ends_at>now()
    order by changed limit 20) t);
 end if;
 if op='ack' then
  update lesson_ops.arrival set pending=null where lesson_id=(p->>'lesson')::uuid and pending=(p->>'pending')::uuid;
  return '{}'::jsonb;
 end if;
 if op='guest' then
  select * into b from public.bookings where manage_token_hash=p->>'hash' and policy_snapshot->>'arrivalGuest'='true'
    and not exists(select 1 from public.students s where s.id=bookings.student_id and (s.user_id is not null or s.deleted_at is not null))
    and status='confirmed' and location='in_person';
  if b.id is null then return null; end if;
  select y.* into l from public.lessons y join public.lesson_participants lp on lp.lesson_id=y.id
    where lp.booking_id=b.id and lp.status='confirmed' and lp.student_id is not distinct from b.student_id and y.studio_id=b.studio_id
    and y.status='scheduled' and y.ends_at>now() order by y.starts_at limit 1;
 elsif p ? 'lesson' then
   select * into l from public.lessons where id=(p->>'lesson')::uuid;
 end if;
 if op not in ('public','settings','save') then
   if l.id is null or l.location_type<>'in_person' or l.status<>'scheduled' or l.ends_at<=now() then return null; end if;
   studio:=l.studio_id;
 end if;
 coach:=exists(select 1 from public.memberships where studio_id=studio and user_id=actor and role='coach');
 select * into cfg from lesson_ops.studio_arrival where studio_id=studio;
 if op='public' then
   if cfg.enabled then return jsonb_build_object('label',cfg.details->>'label','message',cfg.details->>'message','revision',cfg.revision); end if;
   return null;
 end if;
 if op in ('save','settings','release','revoke','apply','notify') and not coach then return null; end if;
 if op='save' then
   if nullif(trim(details->>'city'),'') is null or nullif(trim(details->>'street'),'') is null
    or nullif(trim(details->>'entry'),'') is null or nullif(trim(details->>'country'),'') is null
    or nullif(trim(details->>'message'),'') is null then return null; end if;
   details:=details||jsonb_build_object('label',coalesce(nullif(trim(details->>'custom'),''),details->>'city'));
   insert into lesson_ops.studio_arrival as c(studio_id,enabled,details) values(studio,(p->>'enabled')::boolean,details)
   on conflict(studio_id) do update set enabled=excluded.enabled,details=excluded.details,
    revision=case when c.details=excluded.details then c.revision else gen_random_uuid() end
    where c.revision=(p->>'revision')::uuid returning * into cfg;
   if not found then raise exception 'VERSION_CONFLICT'; end if;
 end if;
 if op in ('settings','save') then
   return jsonb_build_object('enabled',coalesce(cfg.enabled,false),'revision',cfg.revision,'details',cfg.details,
   'affected',(select coalesce(jsonb_agg(jsonb_build_object('id',y.id,'topic',y.topic,'start',y.starts_at) order by y.starts_at),'[]')
   from public.lessons y left join lesson_ops.arrival x on x.lesson_id=y.id where y.studio_id=studio
    and y.location_type='in_person' and y.status='scheduled' and y.starts_at>now() and (x.revision is null or x.revision<>cfg.revision)));
 end if;
 if op in ('release','revoke','apply','notify') then
   select * into l from public.lessons where id=l.id and studio_id=studio and status='scheduled' and location_type='in_person' and starts_at>now() for update;
   if not found then return null; end if;
 end if;
 if op='apply' and cfg.revision is not null and l.starts_at>now() then
   insert into lesson_ops.arrival(lesson_id,revision,details,pending) values(l.id,cfg.revision,cfg.details,null)
    on conflict(lesson_id) do update set revision=excluded.revision,details=excluded.details,pending=null,changed=now();
   update public.lessons set location_label='In person · '||(cfg.details->>'label'),version=version+1,updated_at=now() where id=l.id;
   if l.location_label is distinct from ('In person · '||(cfg.details->>'label')) then
     -- Keep the existing event and any active claim. The version fence handles late workers.
     update public.calendar_projections
       set status='queued',last_error=null,next_attempt_at=now()
       where lesson_id=l.id and status in ('projected','queued','failed','projecting')
         and last_error is distinct from 'synchronization_review_required';
   end if;
 elsif op in ('release','revoke','notify') then
   update lesson_ops.arrival set released=case when op='notify' then released else op='release' end,
     pending=case when op<>'revoke' then gen_random_uuid() end,changed=now() where lesson_id=l.id;
 end if;
 select * into a from lesson_ops.arrival where lesson_id=l.id;
 if op in ('release','revoke','apply','notify') and a.lesson_id is not null then
   insert into lesson_ops.arrival_audit values(l.id,actor,op,a.revision,now());
 end if;
 if op='calendar' then return jsonb_build_object('label',a.details->>'label'); end if;
 student:=coalesce(student,b.student_id,l.student_id);
 if op<>'guest' then
   if student is distinct from l.student_id and not exists(select 1 from public.lesson_participants where lesson_id=l.id
     and student_id=student and status='confirmed') then return null; end if;
   select bk.* into b from public.bookings bk join public.lesson_participants lp on lp.booking_id=bk.id
    where lp.lesson_id=l.id and lp.status='confirmed' and bk.studio_id=studio and bk.location='in_person'
    and lp.student_id is not distinct from student and bk.student_id is not distinct from student
    and (p->>'booking' is null or bk.id=(p->>'booking')::uuid) and bk.status='confirmed' limit 1;
   if not coach and b.id is null and (p->>'booking' is not null or exists(select from public.lesson_participants
     where lesson_id=l.id and student_id is not distinct from student and booking_id is not null)) then return null; end if;
 end if;
 if op='mail' and (student is null or (b.policy_snapshot->>'arrivalGuest'='true' and exists(select from public.students s where s.id=student and s.user_id is null and s.deleted_at is null))) then
   allowed:=b.id is not null and recipient in (lower(b.guest_email),lower(b.guardian_email));
 elsif op='guest' then allowed:=true;
 else
   allowed:=coach or exists(select from public.students s where s.id=student and s.studio_id=studio and s.deleted_at is null and (
    (actor=s.user_id and s.portal_enabled) or
    (op='mail' and recipient=lower(s.email) and not s.is_minor) or
    exists(select from public.student_relationships r left join public.linked_contacts c on c.id=r.linked_contact_id and c.student_id=s.id
     where r.student_id=s.id and r.user_id=actor and (r.can_manage_lessons or r.can_view_schedule)
       and (r.linked_contact_id is null or (c.portal_enabled and (c.can_manage_lessons or c.can_view_schedule)))) or
    (op='mail' and exists(select from public.linked_contacts c where c.student_id=s.id and c.studio_id=studio
       and c.can_receive_notifications and (c.can_manage_lessons or c.can_view_schedule) and lower(c.email)=recipient))));
 end if;
 if allowed is not true then return null; end if;
 if a.lesson_id is null then return jsonb_build_object('missing',true,'coach',coach,'canApply',cfg.revision is not null and coach); end if;
 if not exists(select from lesson_ops.arrival_review r where r.session_id=b.stripe_checkout_session_id or exists(
    select from public.studio_invoices i where i.checkout_session_id=r.session_id and i.studio_id=studio and i.student_id=student
     and (i.id=l.invoice_id or exists(select from jsonb_array_elements(i.items) x where x->'lessonIds' @> to_jsonb(array[l.id::text]) or x->>'packageId'=l.package_id::text))))
    and not l.payment_needs_review and l.payment_status not in ('refunded','disputed') and
    (b.id is null or b.payment_status not in ('refunded','disputed','failed')) then
   if a.released then covered:=true;
   elsif not l.invoice_payment_pending and l.direct_checkout_id is null then
    if b.payment_policy='credits' or (b.id is null and l.payment_status='paid_by_credit') then
     decision:=credit_internal.evaluate_student_lesson_credit(student,l.id,'manual','{}',null,false);
     covered:=(decision->>'state'='covered' and credit_internal.package_matches_issued_terms(
       (decision->>'packageId')::uuid,l.service_id,l.ends_at-l.starts_at,l.location_type) is not false
       and (b.id is null or b.payment_status='paid')
       and exists(select from public.packages lot left join public.package_definitions def on def.id=lot.definition_id
          where lot.id=(decision->>'packageId')::uuid and credit_internal.package_covers_student(lot.id,lot.student_id,student)
          and (def.delivery_format='in_person' or (def.delivery_format is null and (coalesce((b.pricing_snapshot->>'locationUpchargeMinor')::bigint,0)=0 or 'in_person'=any(def.meeting_providers))))));
    elsif b.id is not null then
     covered:=(b.payment_status='paid' and b.paid_minor>=b.total_minor or b.payment_status='not_required' and b.total_minor=0)
       or (l.capacity=1 and l.payment_status='waived' and b.payment_status='due');
     if l.capacity=1 and l.payment_status in ('partially_paid','failed','processing') then covered:=false; end if;
    else
     covered:=l.student_id=student and (l.payment_status='waived' or (l.payment_status='paid' and l.paid_minor>=l.price_minor));
    end if;
   end if;
 end if;
 result:=jsonb_build_object('label',a.details->>'label','message',a.details->>'message','available',coalesce(covered,false),
   'coach',coach,'override',a.released and coach,'canApply',coach and a.revision<>cfg.revision,
   'start',l.starts_at,'topic',l.topic,'pending',coach and a.pending is not null);
 if (covered or coach) and op<>'status' and not coalesce((p->>'preview')::boolean,false) then
   result:=result||jsonb_build_object('details',a.details,'contact',(select settings->>'contactEmail' from public.studios where id=studio));
 end if;
 return result;
end $$;
revoke all on function public.ip01_arrival(jsonb) from public,anon,authenticated;
grant execute on function public.ip01_arrival(jsonb) to service_role;
-- The per-lesson location is a disposable snapshot, like a projection.
-- Keep the foreign key cascade, audited releases and all other dependency checks.
create or replace function lesson_ops.dependencies(p_lesson uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare c record;n bigint;seal text;found jsonb:='{}';predicate text;
begin
 for c in select ns.nspname schema_name,cl.relname table_name,a.attname column_name,t.typname
  from pg_catalog.pg_attribute a join pg_catalog.pg_class cl on cl.oid=a.attrelid
  join pg_catalog.pg_namespace ns on ns.oid=cl.relnamespace join pg_catalog.pg_type t on t.oid=a.atttypid
  where cl.relkind in ('r','p') and a.attnum>0 and not a.attisdropped
   and not (ns.nspname='public' and cl.relname in ('lessons','audit_events','calendar_projections','lesson_participants'))
   and not (ns.nspname='lesson_ops' and cl.relname='arrival' and a.attname='lesson_id')
   and ((ns.nspname='public' and t.typname in ('uuid','_uuid','jsonb','json')) or exists(select 1 from pg_catalog.pg_constraint fk
     where fk.contype='f' and fk.confrelid='public.lessons'::regclass and fk.conrelid=cl.oid and a.attnum=any(fk.conkey)))
  order by cl.oid,a.attnum loop
  if c.typname='uuid' then predicate:=format('%I=$1',c.column_name);
  elsif c.typname='_uuid' then predicate:=format('$1=any(%I)',c.column_name);
  elsif c.typname in ('jsonb','json') then predicate:=format('(exists(select 1 from jsonb_path_query(%1$I::jsonb,''$.** ? (@.type() == "string")'') v where lower(v#>>''{}'')=$1::text) or exists(select 1 from jsonb_path_query(%1$I::jsonb,''$.** ? (@.type() == "object").keyvalue().key'') v where lower(v#>>''{}'')=$1::text))',c.column_name);
  else predicate:=format('%I::text=$1::text',c.column_name); end if;
  execute format('select count(*),md5(coalesce(string_agg(to_jsonb(t)::text,''|'' order by to_jsonb(t)::text),'''')) from %I.%I t where %s',c.schema_name,c.table_name,predicate) into n,seal using p_lesson;
  if n>0 then found:=found||jsonb_build_object(c.schema_name||'.'||c.table_name||'.'||c.column_name,jsonb_build_object('count',n,'fingerprint',seal)); end if;
 end loop;
 if exists(select 1 from lesson_ops.effects where lesson_id=p_lesson) then
  found:=found||jsonb_build_object('lesson_change_effects',jsonb_build_object('count',(select count(*) from lesson_ops.effects where lesson_id=p_lesson)));
 end if;
 if exists(select 1 from lesson_ops.arrival_audit where lesson_id=p_lesson) then
  found:=found||jsonb_build_object('arrival_history',true);
 end if;
 return found;
end $$;

commit;
