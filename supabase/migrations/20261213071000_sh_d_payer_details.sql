-- Personal billing details are private, even from other finance viewers.
-- Keep the payer and delivery recipient on studio_invoices unchanged.
create table training_internal.payer_billing_details (
  student_id uuid not null references public.students(id) on delete cascade,
  studio_id uuid not null references public.studios(id) on delete cascade,
  actor_id uuid not null,
  billing_name text not null check (length(billing_name)<=100 and billing_name !~ '[[:cntrl:]]'),
  address text not null check (length(address)<=240 and address !~ '[[:cntrl:]]'),
  version integer not null check (version>0),
  updated_at timestamptz not null default now(),
  primary key(student_id,studio_id,actor_id)
);
create table training_internal.invoice_billing_details (
  invoice_id uuid primary key references public.studio_invoices(id) on delete cascade,
  student_id uuid not null,
  studio_id uuid not null,
  actor_id uuid not null,
  billing_name text not null,
  address text not null
);
alter table training_internal.payer_billing_details enable row level security;
alter table training_internal.invoice_billing_details enable row level security;
revoke all on training_internal.payer_billing_details, training_internal.invoice_billing_details
  from public,anon,authenticated,service_role;

create function public.payer_billing_details(p_student uuid, p_changes jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  studio uuid;
  entry training_internal.payer_billing_details;
  expected integer;
begin
  if actor is null or not public.can_view_student_finance(p_student)
    or not training_internal.is_lesson_payer(actor,p_student) then
    raise exception 'FORBIDDEN' using errcode='42501';
  end if;
  select studio_id into strict studio from public.students where id=p_student;
  if p_changes is not null then
    if jsonb_typeof(p_changes->'name') is distinct from 'string'
      or jsonb_typeof(p_changes->'address') is distinct from 'string'
      or jsonb_typeof(p_changes->'version') is distinct from 'number'
      or p_changes - array['name','address','version'] <> '{}'::jsonb then
      raise exception 'INVALID_DETAILS';
    end if;
    expected := (p_changes->>'version')::integer;
    if expected=0 then
      insert into training_internal.payer_billing_details(student_id,studio_id,actor_id,billing_name,address,version)
      values(p_student,studio,actor,btrim(p_changes->>'name'),btrim(p_changes->>'address'),1)
      on conflict do nothing returning * into entry;
    else
      update training_internal.payer_billing_details
        set billing_name=btrim(p_changes->>'name'),address=btrim(p_changes->>'address'),
          version=version+1,updated_at=now()
        where student_id=p_student and studio_id=studio and actor_id=actor and version=expected
        returning * into entry;
    end if;
    if entry.version is null then raise exception 'VERSION_CONFLICT'; end if;
  else
    select * into entry from training_internal.payer_billing_details
      where student_id=p_student and studio_id=studio and actor_id=actor;
  end if;
  return jsonb_build_object('version',coalesce(entry.version,0),'name',coalesce(entry.billing_name,''),
    'address',coalesce(entry.address,''));
end $$;
revoke all on function public.payer_billing_details(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.payer_billing_details(uuid,jsonb) to authenticated;

-- Capture once, within issuance, regardless of which supported composer issued it.
create function training_internal.capture_billing_details()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status <> 'open' or (tg_op='UPDATE' and old.status <> 'draft') then return new; end if;
  insert into training_internal.invoice_billing_details(invoice_id,student_id,studio_id,actor_id,billing_name,address)
    select new.id,d.student_id,d.studio_id,d.actor_id,d.billing_name,d.address
    from training_internal.payer_billing_details d
    where d.student_id=new.student_id and d.studio_id=new.studio_id
      and (d.billing_name<>'' or d.address<>'')
      and training_internal.is_lesson_payer(d.actor_id,d.student_id);
  return new;
end $$;
revoke all on function training_internal.capture_billing_details() from public,anon,authenticated,service_role;
create trigger capture_billing_details after insert or update of status on public.studio_invoices
  for each row execute function training_internal.capture_billing_details();

create function public.invoice_billing_details(p_invoice uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('name',d.billing_name,'address',d.address)
  from training_internal.invoice_billing_details d join public.studio_invoices i
    on i.id=d.invoice_id and i.student_id=d.student_id and i.studio_id=d.studio_id
  where i.id=p_invoice and public.can_view_student_finance(i.student_id)
    and (public.is_studio_coach(i.studio_id) or
      (d.actor_id=auth.uid() and training_internal.is_lesson_payer(auth.uid(),i.student_id)));
$$;
revoke all on function public.invoice_billing_details(uuid) from public,anon,authenticated;
grant execute on function public.invoice_billing_details(uuid) to authenticated;
