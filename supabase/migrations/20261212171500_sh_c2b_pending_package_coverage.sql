begin;

alter table public.package_definitions add column contextual_student_id uuid references public.students(id);
alter table public.package_definitions add constraint contextual_package_is_private check (
  contextual_student_id is null or (visibility='private' and not direct_purchase and not giftable and not recurring_eligible)
);

-- Preserve selections and their disposition independently of the credit ledger.
create table credit_internal.invoice_package_coverage (
  invoice_id uuid not null,
  line_id text not null,
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  state text not null check (state in ('pending','reserved','released','review','excluded')),
  reason text,
  updated_at timestamptz not null default now(),
  primary key (invoice_id,line_id,lesson_id),
  foreign key (invoice_id,line_id) references credit_internal.invoice_package_terms(invoice_id,line_id)
    on delete cascade
);
create unique index one_pending_package_per_lesson on credit_internal.invoice_package_coverage(lesson_id)
  where state in ('pending','review');
alter table credit_internal.invoice_package_coverage enable row level security;
revoke all on credit_internal.invoice_package_coverage from public,anon,authenticated,service_role;

create function public.review_invoice_package_allocations(p_invoice uuid,p_studio uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('lessonId',l.id,'topic',l.topic,
    'startsAt',l.starts_at,
    'state',case when a.state='reserved' and debit.quantity>=0 then 'released' else a.state end,
    'reason',case when a.state='reserved' and debit.quantity>=0 then 'credit_released' else a.reason end,
    'version',l.version) order by l.starts_at,l.id),'[]')
  from public.studio_invoices i
  join credit_internal.invoice_package_coverage a on a.invoice_id=i.id
  join public.lessons l on l.id=a.lesson_id and l.studio_id=i.studio_id and l.student_id=i.student_id
  left join lateral (
    select coalesce(sum(e.quantity),0) quantity
    from jsonb_array_elements(i.items) item
    join public.package_credit_entries e on e.package_id=(item->>'packageId')::uuid and e.lesson_id=l.id
    where item->>'id'=a.line_id
  ) debit on a.state='reserved'
  where i.id=p_invoice and i.studio_id=p_studio
$$;
revoke all on function public.review_invoice_package_allocations(uuid,uuid) from public,anon,authenticated;
grant execute on function public.review_invoice_package_allocations(uuid,uuid) to service_role;

create function credit_internal.pending_package_conflict(
  p_lesson public.lessons,p_terms credit_internal.invoice_package_terms,p_match_expiry boolean default true
) returns text language sql stable set search_path='' as $$
  select case
    when p_lesson.id is null or p_lesson.student_id is distinct from p_terms.student_id
      or p_lesson.studio_id is distinct from p_terms.studio_id then 'learner'
    when p_lesson.status<>'scheduled' or p_lesson.starts_at<=now() then 'lesson_status'
    when coalesce(p_lesson.price_minor,0)<=0 or p_lesson.paid_minor<>0 or p_lesson.payment_status<>'due'
      or p_lesson.payment_needs_review or p_lesson.direct_checkout_id is not null
      or exists(select from lesson_ops.payment_receipts r where r.lesson_id=p_lesson.id)
      then 'existing_payment'
    when p_lesson.invoice_id is distinct from p_terms.invoice_id and p_lesson.invoice_id is not null
      or (p_lesson.invoice_payment_pending and p_lesson.invoice_id is distinct from p_terms.invoice_id)
      or exists(select from public.studio_invoices i cross join lateral jsonb_array_elements(i.items) x
        where i.student_id=p_terms.student_id and i.status not in ('draft','void')
          and not coalesce((x->>'cancelled')::boolean,false) and x->'lessonIds' ? p_lesson.id::text)
      then 'existing_invoice'
    when p_lesson.package_id is not null or exists(select from public.package_credit_entries e where e.lesson_id=p_lesson.id)
      then 'existing_credit'
    when p_lesson.source_provider is distinct from 'studio' or p_lesson.offering_id is not null
      or coalesce(p_lesson.capacity,1)>1
      or exists(select from lesson_ops.datetime_corrections c where c.lesson_id=p_lesson.id)
      or exists(select from public.lesson_participants lp where lp.lesson_id=p_lesson.id
        and lp.student_id is distinct from p_terms.student_id and lp.status in ('confirmed','reserved'))
      or exists(select from public.lesson_participants lp join public.bookings b on b.id=lp.booking_id
        where lp.lesson_id=p_lesson.id and (lp.student_id is distinct from p_terms.student_id
          or b.student_id is distinct from p_terms.student_id or b.studio_id<>p_terms.studio_id
          or b.currency<>p_terms.currency or b.paid_minor<>0 or b.payment_policy<>'pay_later'
          or b.payment_status<>'due' or b.auto_charge_balance or b.stripe_checkout_session_id is not null
          or b.stripe_subscription_id is not null or exists(select from public.lesson_participants other
            where other.booking_id=b.id and other.lesson_id<>p_lesson.id)))
      then 'booking_review'
    when not coalesce(p_lesson.service_id=any(p_terms.service_ids),false)
      or p_lesson.ends_at-p_lesson.starts_at is distinct from make_interval(mins=>p_terms.duration_minutes)
      or (p_terms.delivery_format is not null and p_lesson.location_type is distinct from
        case when p_terms.delivery_format='google_meet' then 'virtual' else p_terms.delivery_format end) then 'terms'
    when p_match_expiry and p_terms.expiration_days>0 and p_lesson.starts_at>=p_terms.captured_at+make_interval(days=>p_terms.expiration_days)
      then 'expiry'
  end
$$;
revoke all on function credit_internal.pending_package_conflict(public.lessons,credit_internal.invoice_package_terms,boolean)
  from public,anon,authenticated,service_role;

create function credit_internal.package_invoice_preview(terms credit_internal.invoice_package_terms)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('definitionVersion',terms.definition_version,'credits',terms.credit_quantity,
    'currency',terms.currency,'lessons',coalesce(jsonb_agg(jsonb_build_object(
      'id',l.id,'version',l.version,'topic',l.topic,'startsAt',l.starts_at,'amountMinor',l.price_minor,
      'reason',credit_internal.pending_package_conflict(l,terms)
    ) order by l.starts_at,l.id),'[]'::jsonb))
  from (select * from public.lessons where student_id=terms.student_id and studio_id=terms.studio_id
    and status='scheduled' and starts_at>now() and payment_status='due' order by starts_at,id limit 100) l
$$;
revoke all on function credit_internal.package_invoice_preview(credit_internal.invoice_package_terms)
  from public,anon,authenticated,service_role;

create function public.review_package_invoice_coverage(p_student uuid,p_studio uuid,p_definition uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  offer public.package_definitions;
  terms credit_internal.invoice_package_terms;
begin
  if not exists(select from public.students where id=p_student and studio_id=p_studio and deleted_at is null)
    then raise exception 'FORBIDDEN'; end if;
  select * into offer from public.package_definitions where id=p_definition and studio_id=p_studio and active
    and (contextual_student_id is null or contextual_student_id=p_student);
  if not found then raise exception 'FORBIDDEN'; end if;
  terms.student_id:=p_student;
  terms.studio_id:=p_studio;
  terms.currency:=offer.currency;
  terms.service_ids:=offer.eligible_service_ids;
  terms.duration_minutes:=offer.session_duration_minutes;
  terms.delivery_format:=offer.delivery_format;
  terms.expiration_days:=offer.expiration_days;
  terms.definition_version:=offer.version;
  terms.credit_quantity:=offer.session_count;
  terms.captured_at:=now();
  return credit_internal.package_invoice_preview(terms);
end $$;
revoke all on function public.review_package_invoice_coverage(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.review_package_invoice_coverage(uuid,uuid,uuid) to service_role;

create function credit_internal.link_package_invoice_coverage(p_invoice uuid,line jsonb,selection jsonb)
returns void language plpgsql set search_path='' as $$
declare
  terms credit_internal.invoice_package_terms;
  lesson public.lessons;
  selected jsonb;
  exclusions uuid[];
  current_contacts jsonb;
begin
  select * into strict terms from credit_internal.invoice_package_terms where invoice_id=p_invoice and line_id=line->>'id';
  if selection ? 'payerReview' then
    select coalesce(jsonb_object_agg(c.id,c.version),'{}') into current_contacts
      from (select id,version from public.linked_contacts where student_id=terms.student_id order by id for share) c;
    if (select version from public.students where id=terms.student_id) is distinct from (selection->'payerReview'->>'studentVersion')::integer
      or current_contacts is distinct from selection->'payerReview'->'contacts' then
      raise exception 'VERSION_CONFLICT: Review the current payer before issuing.';
    end if;
  end if;
  if terms.definition_version is distinct from (selection->>'definitionVersion')::integer then
    raise exception 'VERSION_CONFLICT: Package terms changed. Refresh coverage.';
  end if;
  if jsonb_array_length(selection->'selected')>terms.credit_quantity then
    raise exception 'VALIDATION_FAILED: Select no more lessons than the purchased credits.';
  end if;
  select coalesce(array_agg(value::uuid),'{}') into exclusions from jsonb_array_elements_text(selection->'excluded');
  for selected in select x.value from jsonb_array_elements(selection->'selected') x
      join public.lessons l on l.id=(x.value->>'id')::uuid order by l.starts_at,l.id
  loop
    select * into lesson from public.lessons where id=(selected->>'id')::uuid for update;
    if lesson.id=any(exclusions) or lesson.version is distinct from (selected->>'version')::integer
      or credit_internal.pending_package_conflict(lesson,terms) is not null then
      raise exception 'VERSION_CONFLICT: A selected lesson changed. Refresh coverage.';
    end if;
    perform 1 from public.bookings b where exists(select from public.lesson_participants p
      where p.lesson_id=lesson.id and p.booking_id=b.id) order by b.id for update;
    if credit_internal.pending_package_conflict(lesson,terms) is not null then
      raise exception 'VERSION_CONFLICT: A selected booking changed. Refresh coverage.';
    end if;
    update public.lessons set invoice_id=p_invoice,invoice_payment_pending=true,version=version+1,updated_at=now()
      where id=lesson.id;
    insert into credit_internal.invoice_package_coverage(invoice_id,line_id,lesson_id,state)
      values(p_invoice,line->>'id',lesson.id,'pending');
  end loop;
  if (select count(*) from credit_internal.invoice_package_coverage where invoice_id=p_invoice)
    <>jsonb_array_length(selection->'selected') then
    raise exception 'VERSION_CONFLICT: A selected lesson changed. Refresh coverage.';
  end if;
  insert into credit_internal.invoice_package_coverage(invoice_id,line_id,lesson_id,state)
    select p_invoice,line->>'id',id,'excluded' from public.lessons where id=any(exclusions)
      and student_id=terms.student_id and studio_id=terms.studio_id;
  -- The coach-only draft command may carry lesson identifiers. The issued
  -- invoice is shared with financial viewers, so keep those identifiers private.
  update public.studio_invoices set items=jsonb_build_array(
    (line-'packageCoverage')||jsonb_build_object('packageCoverageCount',jsonb_array_length(selection->'selected'))
  ) where id=p_invoice;
end $$;
revoke all on function credit_internal.link_package_invoice_coverage(uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;

create function credit_internal.capture_package_coverage() returns trigger
language plpgsql security definer set search_path='' as $$
declare line jsonb;
begin
  if new.status<>'open' or (tg_op='UPDATE' and old.status<>'draft') then return new; end if;
  select value into line from jsonb_array_elements(new.items) where value ? 'packageCoverage';
  if not found then return new; end if;
  if line->>'kind'<>'package' or jsonb_array_length(new.items)<>1 or (line->>'quantity')::integer<>1 then
    raise exception 'VALIDATION_FAILED: Review coverage on a single package invoice.';
  end if;
  perform credit_internal.link_package_invoice_coverage(new.id,line,line->'packageCoverage');
  return new;
end $$;
revoke all on function credit_internal.capture_package_coverage() from public,anon,authenticated,service_role;
-- Run after the existing accepted invoice terms snapshot.
create trigger capture_pending_package_coverage after insert or update of status on public.studio_invoices
  for each row execute function credit_internal.capture_package_coverage();

create function public.review_existing_package_invoice(p_invoice uuid,p_studio uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare inv public.studio_invoices; terms credit_internal.invoice_package_terms;
begin
  select * into inv from public.studio_invoices where id=p_invoice and studio_id=p_studio;
  if not found then raise exception 'FORBIDDEN'; end if;
  if inv.status not in ('open','partially_paid') or inv.checkout_key is not null
    or jsonb_array_length(inv.items)<>1 or inv.items->0->>'kind'<>'package'
    or (inv.items->0->>'quantity')::integer<>1 or inv.items->0 ? 'packageCoverageCount'
    or inv.items->0->>'packageId' is not null then
    return jsonb_build_object('blocker','This invoice cannot accept a new package coverage review.');
  end if;
  select * into terms from credit_internal.invoice_package_terms
    where invoice_id=inv.id and line_id=inv.items->0->>'id';
  if not found then
    return jsonb_build_object('blocker','Accepted package terms are missing. Review the original invoice and agreement before changing coverage.');
  end if;
  return credit_internal.package_invoice_preview(terms)||jsonb_build_object('invoiceVersion',inv.version);
end $$;
revoke all on function public.review_existing_package_invoice(uuid,uuid) from public,anon,authenticated;
grant execute on function public.review_existing_package_invoice(uuid,uuid) to service_role;

create function public.confirm_existing_package_invoice(
  p_invoice uuid,p_studio uuid,p_actor uuid,p_version integer,p_selection jsonb,p_key text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare inv public.studio_invoices; review jsonb; receipt credit_internal.credit_command_receipts;
  result jsonb; audit_id uuid; request jsonb:=jsonb_build_object('command','existing_package_coverage',
    'invoice',p_invoice,'version',p_version,'selection',p_selection);
begin
  if p_key is null or char_length(p_key) not between 3 and 250 then raise exception 'VALIDATION_FAILED'; end if;
  select * into inv from public.studio_invoices where id=p_invoice and studio_id=p_studio;
  if not found or not exists(select 1 from public.memberships where user_id=p_actor and studio_id=p_studio and role='coach')
  then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.students where id=inv.student_id and studio_id=p_studio and deleted_at is null for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  select * into receipt from credit_internal.credit_command_receipts where key=p_key;
  if found then
    if receipt.student_id<>inv.student_id or receipt.actor_id is distinct from p_actor or receipt.request<>request
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return receipt.response||jsonb_build_object('duplicate',true);
  end if;
  select * into inv from public.studio_invoices where id=p_invoice and studio_id=p_studio for update;
  review:=public.review_existing_package_invoice(p_invoice,p_studio);
  if review ? 'blocker' or inv.version is distinct from p_version then
    raise exception 'VERSION_CONFLICT: Refresh the existing invoice review.';
  end if;
  perform credit_internal.link_package_invoice_coverage(inv.id,inv.items->0,p_selection);
  update public.studio_invoices set version=version+1,updated_at=now() where id=inv.id;
  result:=jsonb_build_object('invoiceId',inv.id,'pending',jsonb_array_length(p_selection->'selected'));
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,after_state)
    values(p_studio,p_actor,'invoice.package_coverage_confirmed','invoice',inv.id,'Coach confirmed exact package coverage',
      p_key,'coach_portal',p_selection) returning id into audit_id;
  result:=result||jsonb_build_object('auditEventId',audit_id);
  insert into credit_internal.credit_command_receipts(key,student_id,actor_id,request,response)
    values(p_key,inv.student_id,p_actor,request,result);
  return result;
end $$;
revoke all on function public.confirm_existing_package_invoice(uuid,uuid,uuid,integer,jsonb,text) from public,anon,authenticated;
grant execute on function public.confirm_existing_package_invoice(uuid,uuid,uuid,integer,jsonb,text) to service_role;

create function public.resolve_invoice_package_lesson(
  p_invoice uuid,p_studio uuid,p_actor uuid,p_lesson uuid,p_version integer,p_apply boolean,p_reason text,p_key text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare inv public.studio_invoices; lesson public.lessons; allocation credit_internal.invoice_package_coverage;
  lot uuid; receipt credit_internal.credit_command_receipts; audit_id uuid; result jsonb;
  request jsonb:=jsonb_build_object('command','invoice_package_lesson_review','invoice',p_invoice,'lesson',p_lesson,
    'version',p_version,'apply',p_apply,'reason',p_reason);
begin
  if p_key is null or char_length(p_key) not between 3 and 250 or p_apply is null
    or p_reason is null or char_length(btrim(p_reason)) not between 3 and 500 then raise exception 'VALIDATION_FAILED'; end if;
  select * into inv from public.studio_invoices where id=p_invoice and studio_id=p_studio;
  if not found or not exists(select from public.memberships where user_id=p_actor and studio_id=p_studio and role='coach')
    then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.students where id=inv.student_id and deleted_at is null for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  select * into receipt from credit_internal.credit_command_receipts where key=p_key;
  if found then
    if receipt.actor_id is distinct from p_actor or receipt.student_id<>inv.student_id or receipt.request<>request
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return receipt.response||jsonb_build_object('duplicate',true);
  end if;
  select * into inv from public.studio_invoices where id=p_invoice for update;
  select * into lesson from public.lessons where id=p_lesson and student_id=inv.student_id and studio_id=p_studio for update;
  select * into allocation from credit_internal.invoice_package_coverage where invoice_id=inv.id and lesson_id=p_lesson and state='review';
  if not found or lesson.version is distinct from p_version or lesson.invoice_id is distinct from inv.id
    or inv.status not in ('open','partially_paid','paid') or inv.checkout_key is not null then
    raise exception 'VERSION_CONFLICT: Refresh the invoice and lesson review.';
  end if;
  if p_apply then
    select (x->>'packageId')::uuid into lot from jsonb_array_elements(inv.items) x where x->>'id'=allocation.line_id;
    if inv.status<>'paid' or lot is null or lesson.status not in ('scheduled','completed')
      or lesson.payment_status<>'due' or lesson.paid_minor<>0 or lesson.package_id is not null
      or lesson.direct_checkout_id is not null or lesson.payment_needs_review
      or exists(select from lesson_ops.payment_receipts r where r.lesson_id=p_lesson)
      or exists(select from public.package_credit_entries e where e.lesson_id=p_lesson)
      or exists(select from public.lesson_participants lp join public.bookings b on b.id=lp.booking_id
        where lp.lesson_id=p_lesson and (lp.student_id<>inv.student_id or b.student_id<>inv.student_id
          or b.paid_minor<>0 or b.payment_status<>'due' or b.payment_policy<>'pay_later' or b.auto_charge_balance
          or exists(select from public.lesson_participants other where other.booking_id=b.id and other.lesson_id<>p_lesson)))
      or credit_internal.package_matches_issued_terms(lot,lesson.service_id,lesson.ends_at-lesson.starts_at,lesson.location_type) is not true
    then raise exception 'INVALID_TRANSITION: The issued credit cannot safely cover this lesson.'; end if;
  end if;
  update credit_internal.invoice_package_coverage set state=case when p_apply then 'reserved' else 'released' end,
    reason='coach_reviewed',updated_at=now() where invoice_id=inv.id and line_id=allocation.line_id and lesson_id=p_lesson;
  update public.lessons set invoice_payment_pending=false,
    invoice_id=case when p_apply then invoice_id else null end,version=version+1,updated_at=now() where id=p_lesson;
  if p_apply and credit_internal.reserve_lesson_credit(p_lesson,inv.student_id,lot,true,'Coach reviewed package invoice coverage',true)
    is distinct from lot then raise exception 'INVALID_TRANSITION: The issued package no longer has an eligible credit.'; end if;
  update public.studio_invoices set version=version+1,updated_at=now() where id=inv.id;
  result:=jsonb_build_object('lessonId',p_lesson,'state',case when p_apply then 'reserved' else 'released' end);
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,after_state)
    values(p_studio,p_actor,'invoice.package_lesson_reviewed','invoice',inv.id,btrim(p_reason),p_key,'coach_portal',result)
    returning id into audit_id;
  result:=result||jsonb_build_object('auditEventId',audit_id);
  insert into credit_internal.credit_command_receipts(key,student_id,actor_id,request,response)
    values(p_key,inv.student_id,p_actor,request,result);
  return result;
end $$;
revoke all on function public.resolve_invoice_package_lesson(uuid,uuid,uuid,uuid,integer,boolean,text,text) from public,anon,authenticated;
grant execute on function public.resolve_invoice_package_lesson(uuid,uuid,uuid,uuid,integer,boolean,text,text) to service_role;
create function credit_internal.finish_package_invoice_coverage() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  allocation credit_internal.invoice_package_coverage;
  terms credit_internal.invoice_package_terms;
  lesson public.lessons;
  lot uuid;
  conflict text;
begin
  if new.status not in ('paid','void') or old.status not in ('open','partially_paid') then return new; end if;
  for allocation in select a.* from credit_internal.invoice_package_coverage a
      join public.lessons l on l.id=a.lesson_id where a.invoice_id=new.id and
        (a.state='pending' or (new.status='void' and a.state='review'))
      order by l.starts_at,l.id
  loop
    select * into lesson from public.lessons where id=allocation.lesson_id for update;
    if new.status='void' then
      update credit_internal.invoice_package_coverage set state='released',reason='invoice_voided',updated_at=now()
        where invoice_id=new.id and line_id=allocation.line_id and lesson_id=allocation.lesson_id;
      update public.lessons set invoice_id=null,invoice_payment_pending=false,version=version+1,updated_at=now()
        where id=allocation.lesson_id and invoice_id=new.id;
      continue;
    end if;
    select * into strict terms from credit_internal.invoice_package_terms where invoice_id=new.id and line_id=allocation.line_id;
    select (x->>'packageId')::uuid into lot from jsonb_array_elements(new.items) x where x->>'id'=allocation.line_id;
    conflict:=credit_internal.pending_package_conflict(lesson,terms);
    if conflict is null and lesson.invoice_id=new.id and lot is not null then
      begin
        update credit_internal.invoice_package_coverage set state='reserved',updated_at=now()
          where invoice_id=new.id and line_id=allocation.line_id and lesson_id=allocation.lesson_id;
        update public.lessons set invoice_payment_pending=false where id=lesson.id;
        if credit_internal.reserve_lesson_credit(lesson.id,terms.student_id,lot,true,
          'Confirmed package invoice coverage',true) is distinct from lot then
          raise exception using errcode='P2201',message='Coverage changed';
        end if;
        continue;
      exception when sqlstate 'P2201' then
        conflict:='credit_review';
      end;
    end if;
    update credit_internal.invoice_package_coverage set state='review',reason=coalesce(conflict,'credit_review'),updated_at=now()
      where invoice_id=new.id and line_id=allocation.line_id and lesson_id=allocation.lesson_id;
  end loop;
  return new;
end $$;
revoke all on function credit_internal.finish_package_invoice_coverage() from public,anon,authenticated,service_role;
create trigger finish_package_invoice_coverage after update of status on public.studio_invoices
  for each row execute function credit_internal.finish_package_invoice_coverage();

create function credit_internal.guard_pending_package_lesson() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  allocation credit_internal.invoice_package_coverage;
  terms credit_internal.invoice_package_terms;
  conflict text;
begin
  select * into allocation from credit_internal.invoice_package_coverage where lesson_id=old.id
    and state in ('pending','review');
  if not found then return new; end if;

  if new.student_id is distinct from old.student_id or new.studio_id is distinct from old.studio_id
    or new.invoice_id is distinct from old.invoice_id or new.package_id is distinct from old.package_id
    or new.paid_minor is distinct from old.paid_minor
    or (new.payment_status is distinct from old.payment_status and new.payment_status in ('paid','paid_by_credit','partially_paid'))
  then raise exception 'INVALID_TRANSITION: This lesson is linked to a pending package invoice.'; end if;

  if new.status='cancelled' then
    update credit_internal.invoice_package_coverage set state='released',reason='lesson_cancelled',updated_at=now()
      where invoice_id=allocation.invoice_id and line_id=allocation.line_id and lesson_id=old.id;
    new.invoice_id:=null;
    new.invoice_payment_pending:=false;
  elsif allocation.state='pending' and (new.starts_at,new.ends_at,new.status,new.location_type,new.service_id) is distinct from
    (old.starts_at,old.ends_at,old.status,old.location_type,old.service_id) then
    select * into strict terms from credit_internal.invoice_package_terms
      where invoice_id=allocation.invoice_id and line_id=allocation.line_id;
    conflict:=credit_internal.pending_package_conflict(new,terms);
    if conflict is not null then
      update credit_internal.invoice_package_coverage set state='review',reason=conflict,updated_at=now()
        where invoice_id=allocation.invoice_id and line_id=allocation.line_id and lesson_id=old.id;
    end if;
  end if;
  return new;
end $$;
revoke all on function credit_internal.guard_pending_package_lesson() from public,anon,authenticated,service_role;
create trigger guard_pending_package_lesson before update of invoice_id,package_id,paid_minor,payment_status,
  starts_at,ends_at,status,location_type,service_id,student_id,studio_id on public.lessons
  for each row execute function credit_internal.guard_pending_package_lesson();

create function credit_internal.cover_unassigned_package_units(p_student uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
  lesson public.lessons;
  terms credit_internal.invoice_package_terms;
  candidate_count integer;
  attached integer:=0;
  ambiguous integer:=0;
begin
  if not exists(select from public.student_credit_accounts where student_id=p_student and auto_apply is true)
    or not exists(select from credit_internal.invoice_package_terms t join public.studio_invoices i on i.id=t.invoice_id
      where t.student_id=p_student and i.status in ('open','partially_paid')
        and exists(select from jsonb_array_elements(i.items) x where x->>'id'=t.line_id and x ? 'packageCoverageCount'))
  then return jsonb_build_object('attached',0,'review',0); end if;

  for lesson in select l.* from public.lessons l where l.student_id=p_student and l.status='scheduled'
    and l.starts_at>now() and l.payment_status='due' and l.invoice_id is null and l.package_id is null
    order by l.starts_at,l.id limit 100 for update
  loop
    select count(*),min(t.invoice_id::text)::uuid,min(t.line_id)
      into candidate_count,terms.invoice_id,terms.line_id
    from credit_internal.invoice_package_terms t join public.studio_invoices i on i.id=t.invoice_id
    where t.student_id=p_student and i.status in ('open','partially_paid') and i.checkout_key is null
      and exists(select from jsonb_array_elements(i.items) x where x->>'id'=t.line_id and x ? 'packageCoverageCount')
      and not exists(select from credit_internal.invoice_package_coverage a
        where a.invoice_id=t.invoice_id and a.line_id=t.line_id and a.lesson_id=lesson.id)
      and (select count(*) from credit_internal.invoice_package_coverage a
        where a.invoice_id=t.invoice_id and a.line_id=t.line_id and a.state in ('pending','review','reserved'))<t.credit_quantity
      and credit_internal.pending_package_conflict(lesson,t) is null;
    if candidate_count>1 then
      ambiguous:=ambiguous+1;
    elsif candidate_count=1 then
      perform 1 from public.bookings b where exists(select from public.lesson_participants p
        where p.lesson_id=lesson.id and p.booking_id=b.id) order by b.id for update;
      select * into strict terms from credit_internal.invoice_package_terms t
        where t.invoice_id=terms.invoice_id and t.line_id=terms.line_id;
      if credit_internal.pending_package_conflict(lesson,terms) is null then
        update public.lessons set invoice_id=terms.invoice_id,invoice_payment_pending=true,
          version=version+1,updated_at=now() where id=lesson.id;
        insert into credit_internal.invoice_package_coverage(invoice_id,line_id,lesson_id,state,reason)
          values(terms.invoice_id,terms.line_id,lesson.id,'pending','automatic_coverage');
        attached:=attached+1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('attached',attached,'review',ambiguous);
end $$;
revoke all on function credit_internal.cover_unassigned_package_units(uuid) from public,anon,authenticated,service_role;

create function credit_internal.apply_verified_paid_lots(p_student uuid,p_manual boolean)
returns integer language plpgsql set search_path='' as $$
declare
  lesson public.lessons;
  lot_id uuid;
  applied integer:=0;
begin
  if (public.student_credit_summary(p_student)->>'needsReview')::boolean is not true
    or (not p_manual and not exists(select from public.student_credit_accounts where student_id=p_student and auto_apply is true))
  then return 0; end if;
  for lesson in select l.* from public.lessons l where l.student_id=p_student and l.status='scheduled'
    and l.starts_at>now() and l.payment_status='due' and l.invoice_id is null and l.package_id is null
    order by l.starts_at,l.id limit 100 for update
  loop
    select p.id into lot_id
    from public.packages p
    join credit_internal.package_credit_terms pt on pt.package_id=p.id and pt.original_student_id=p_student
    join public.package_credit_entries e on e.id=pt.issuance_entry_id and e.package_id=p.id and e.kind='purchase'
    join credit_internal.invoice_package_terms t on t.student_id=p_student and t.definition_id=pt.original_definition_id
      and e.idempotency_key='invoice-package:'||t.invoice_id||':'||t.line_id
    join public.studio_invoices i on i.id=t.invoice_id and i.status='paid' and i.paid_minor=i.total_minor
      and i.checkout_key is null and i.currency=p.currency and i.studio_id=lesson.studio_id
    where p.student_id=p_student and e.quantity=t.credit_quantity and t.price_minor=p.price_minor
      and exists(select from jsonb_array_elements(i.items) x where x->>'id'=t.line_id and x->>'packageId'=p.id::text)
      and (select count(*) from public.package_credit_entries ie where ie.package_id=p.id and ie.kind='purchase' and ie.quantity>0)=1
      and (p.expires_at is null or p.expires_at>lesson.starts_at)
      and not exists(select from credit_internal.package_beneficiaries b where b.package_id=p.id)
      and not exists(select from credit_internal.package_beneficiaries b join public.packages s on s.id=b.package_id
        where b.student_id=p_student and credit_internal.package_covers_student(s.id,s.student_id,p_student)
          and (s.expires_at is null or s.expires_at>lesson.starts_at)
          and public.package_credit_balance(s.id)>0)
      and credit_internal.package_credit_review(p_student,p.id)->'issues'='[]'::jsonb
      and credit_internal.checkout_credit_duplicates(p_student,p.id)='[]'::jsonb
      and credit_internal.pending_package_conflict(lesson,t,false) is null
      and credit_internal.evaluate_student_lesson_credit(p_student,lesson.id,
        case when p_manual then 'manual' else 'automatic' end,'{}',p.id,false)->'eligible'='true'::jsonb
    order by p.expires_at nulls last,p.created_at,p.id limit 1;
    if lot_id is not null and credit_internal.reserve_lesson_credit(lesson.id,p_student,lot_id,true,
      'Use independently verified paid package',true)=lot_id then
      applied:=applied+1;
    end if;
  end loop;
  return applied;
end $$;
revoke all on function credit_internal.apply_verified_paid_lots(uuid,boolean) from public,anon,authenticated,service_role;

create or replace function credit_internal.request_coverage(p_student uuid,p_manual boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; failed boolean; version_now integer; manual_mode boolean; pending jsonb; scoped integer;
begin
  perform 1 from public.students where id=p_student and deleted_at is null for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  perform credit_internal.enqueue_coverage(p_student);
  update credit_internal.credit_coverage_jobs set manual_requested=manual_requested or p_manual where student_id=p_student;
  select manual_requested into manual_mode from credit_internal.credit_coverage_jobs where student_id=p_student;
  begin
    -- Existing issued-credit priority applies first. An eligible unpaid lesson
    -- may then take an unassigned unit on one unambiguous package arrangement.
    result:=credit_internal.apply_upcoming(p_student,manual_mode);
    if (result->>'failed')::integer=0 then
      scoped:=credit_internal.apply_verified_paid_lots(p_student,manual_mode);
      if scoped>0 then
        result:=result||public.student_credit_summary(p_student)||
          jsonb_build_object('applied',(result->>'applied')::integer+scoped,
            'skipped',greatest(0,(result->>'skipped')::integer-scoped));
      end if;
      pending:=credit_internal.cover_unassigned_package_units(p_student);
      result:=result||jsonb_build_object('pendingPackageCoverage',pending);
    end if;
  exception when others then
    result:=public.student_credit_summary(p_student)||jsonb_build_object('applied',0,'alreadyCovered',0,
      'skipped',0,'failed',1,'skipReasons','{}'::jsonb,'failureCodes',jsonb_build_object(sqlstate,1),'autoApplyPending',true);
  end;
  failed:=(result->>'failed')::integer>0;
  select version into version_now from public.student_credit_accounts where student_id=p_student;
  update credit_internal.credit_coverage_jobs set
    requested_version=coalesce(version_now,1),
    completed_version=case when failed then completed_version else coalesce(version_now,1) end,
    completed_generation=case when failed then completed_generation else generation end,
    manual_requested=case when failed then manual_requested else false end,
    attempts=case when failed then attempts+1 else 0 end,
    next_attempt_at=case when failed then now()+make_interval(secs=>least(3600,30*power(2,least(attempts,7))::integer)) else now() end,
    last_error=case when failed then 'coverage_failed' else null end,last_result=result,updated_at=now()
    where student_id=p_student;
  return result;
end $$;

create or replace function public.set_student_credit_auto(p_student uuid,p_enabled boolean,p_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.students where id=p_student and deleted_at is null for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  insert into public.student_credit_accounts(student_id) values(p_student) on conflict do nothing;
  update public.student_credit_accounts set auto_apply=p_enabled,version=version+1,updated_at=now()
    where student_id=p_student and version=p_version;
  if not found then raise exception 'VERSION_CONFLICT'; end if;
  -- Maintain the compatibility flags for older readers. The explicit learner
  -- preference is authoritative for both earned and pending credit coverage.
  update public.packages set auto_apply=p_enabled where student_id=p_student;
  return credit_internal.request_coverage(p_student);
end $$;

commit;
