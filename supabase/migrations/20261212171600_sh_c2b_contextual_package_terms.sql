begin;

create function public.create_contextual_package_option(p_actor uuid,p_student uuid,p_studio uuid,p_value jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  learner public.students;
  svc public.booking_services;
  offer public.package_definitions;
  option_id uuid:=(p_value->>'id')::uuid;
  service_id uuid:=(p_value->>'serviceId')::uuid;
  quantity integer:=(p_value->>'quantity')::integer;
  amount bigint:=(p_value->>'amountMinor')::bigint;
  expiry integer:=(p_value->>'expirationDays')::integer;
  format_type text:=p_value->>'deliveryFormat';
  option_name text:=btrim(p_value->>'name');
  template boolean:=coalesce((p_value->>'saveTemplate')::boolean,false);
begin
  select * into learner from public.students where id=p_student and studio_id=p_studio and deleted_at is null for update;
  if not found or not exists(select from public.memberships where user_id=p_actor and studio_id=learner.studio_id and role='coach')
    then raise exception 'FORBIDDEN'; end if;
  select * into svc from public.booking_services where id=service_id and studio_id=learner.studio_id for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if option_id is null or quantity is null or quantity not between 1 and 100 or amount is null or amount not between 0 and 100000000
    or format_type is null or format_type not in ('google_meet','in_person') or option_name is null or char_length(option_name) not between 1 and 150
    or (expiry is not null and expiry not between 1 and 3650) then raise exception 'VALIDATION_FAILED: Review the package terms.'; end if;
  insert into public.package_definitions(id,studio_id,contextual_student_id,name,session_count,session_duration_minutes,price_minor,
    base_price_minor,currency,eligible_service_ids,expiration_days,meeting_providers,delivery_format,
    active,visibility,direct_purchase,giftable,recurring_eligible,pricing_status)
  values(option_id,learner.studio_id,case when not template then learner.id end,option_name,quantity,svc.duration_minutes,amount,
    amount,svc.currency,array[svc.id],expiry,array[format_type],format_type,true,'private',false,false,false,'current')
  on conflict(id) do nothing returning * into offer;
  if found then
    insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,after_state)
      values(learner.studio_id,p_actor,'package.contextual_terms_prepared','package_definition',offer.id,
        'Coach prepared private package terms','contextual-package:'||option_id,'coach_portal',to_jsonb(offer));
  else
    select * into offer from public.package_definitions where id=option_id and studio_id=learner.studio_id;
    if not found or offer.contextual_student_id is distinct from (case when not template then learner.id end)
      or offer.name is distinct from option_name or offer.price_minor is distinct from amount or offer.session_count is distinct from quantity
      or offer.expiration_days is distinct from expiry or offer.delivery_format is distinct from format_type
      or offer.eligible_service_ids is distinct from array[svc.id] then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
  end if;
  return to_jsonb(offer);
end $$;
revoke all on function public.create_contextual_package_option(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.create_contextual_package_option(uuid,uuid,uuid,jsonb) to service_role;

create function credit_internal.guard_contextual_definition_owner() returns trigger
language plpgsql security definer set search_path='' as $$
declare item jsonb;
begin
  if tg_table_name='packages' then
    if exists(select from public.package_definitions d where d.id=new.definition_id
      and d.contextual_student_id is not null and d.contextual_student_id is distinct from new.student_id)
    then raise exception 'FORBIDDEN'; end if;
  else
    for item in select value from jsonb_array_elements(new.items) where value->>'kind'='package' loop
      if exists(select from public.package_definitions d where d.id=(item->>'referenceId')::uuid
        and d.contextual_student_id is not null and d.contextual_student_id is distinct from new.student_id)
      then raise exception 'FORBIDDEN'; end if;
    end loop;
  end if;
  return new;
end $$;
revoke all on function credit_internal.guard_contextual_definition_owner() from public,anon,authenticated,service_role;
create trigger guard_contextual_invoice_definition before insert or update of items,student_id on public.studio_invoices
  for each row execute function credit_internal.guard_contextual_definition_owner();
create trigger guard_contextual_package_definition before insert or update of definition_id,student_id on public.packages
  for each row execute function credit_internal.guard_contextual_definition_owner();

create function credit_internal.preserve_contextual_option_scope() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.contextual_student_id is distinct from old.contextual_student_id then
    raise exception 'INVALID_TRANSITION: A prepared package option cannot change its learner scope.';
  end if;
  return new;
end $$;
revoke all on function credit_internal.preserve_contextual_option_scope() from public,anon,authenticated,service_role;
create trigger preserve_contextual_option_scope before update of contextual_student_id on public.package_definitions
  for each row execute function credit_internal.preserve_contextual_option_scope();

create function public.review_package_expiration_extension(p_actor uuid,p_student uuid,p_package uuid,p_proposed timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  lot public.packages;
  studio uuid;
  reservations jsonb;
begin
  select studio_id into studio from public.students where id=p_student and deleted_at is null;
  if not found or not exists(select from public.memberships where user_id=p_actor and studio_id=studio and role='coach')
    then raise exception 'FORBIDDEN'; end if;
  select * into lot from public.packages where id=p_package and student_id=p_student;
  if not found then raise exception 'FORBIDDEN'; end if;
  if lot.expires_at is null or lot.expires_at<=now() then
    raise exception 'INVALID_TRANSITION: Only an active package with an expiration can be extended.';
  end if;
  if p_proposed is null or not isfinite(p_proposed) or p_proposed<=lot.expires_at then
    raise exception 'VALIDATION_FAILED: Choose an expiration after the current date.';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'topic',l.topic,'startsAt',l.starts_at,
    'version',l.version) order by l.starts_at,l.id),'[]') into reservations
  from public.lessons l where l.studio_id=studio and l.status='scheduled' and l.starts_at>now()
    and exists(select from public.package_credit_entries e where e.lesson_id=l.id and e.package_id=lot.id
      group by e.lesson_id having sum(e.quantity)<0);
  return jsonb_build_object('current',lot.expires_at,'proposed',p_proposed,'reservations',reservations,
    'reviewKey',md5(jsonb_build_array(lot.id,lot.version,lot.expires_at,p_proposed,reservations)::text));
end $$;
revoke all on function public.review_package_expiration_extension(uuid,uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.review_package_expiration_extension(uuid,uuid,uuid,timestamptz) to service_role;

create function public.extend_package_expiration(
  p_actor uuid,p_student uuid,p_package uuid,p_proposed timestamptz,p_review text,p_reason text,p_key text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  learner public.students;
  lot public.packages;
  review jsonb;
  value jsonb;
  audit_id uuid;
  receipt credit_internal.credit_command_receipts;
  request jsonb:=jsonb_build_object('command','extend_package_expiration','package',p_package,
    'proposed',p_proposed,'review',p_review,'reason',p_reason);
begin
  select * into learner from public.students where id=p_student and deleted_at is null for update;
  if not found or not exists(select from public.memberships where user_id=p_actor and studio_id=learner.studio_id and role='coach')
    then raise exception 'FORBIDDEN'; end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 500
    or p_key is null or char_length(p_key) not between 3 and 250 then raise exception 'VALIDATION_FAILED'; end if;
  select * into receipt from credit_internal.credit_command_receipts where key=p_key;
  if found then
    if receipt.student_id<>p_student or receipt.actor_id is distinct from p_actor or receipt.request<>request
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return receipt.response||jsonb_build_object('duplicate',true);
  end if;
  perform credit_internal.lock_upcoming(p_student);
  select * into lot from public.packages where id=p_package and student_id=p_student for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  review:=public.review_package_expiration_extension(p_actor,p_student,p_package,p_proposed);
  if p_review is null or review->>'reviewKey' is distinct from p_review then
    raise exception 'VERSION_CONFLICT: Refresh the reservation and expiration review.';
  end if;
  update public.packages set expires_at=p_proposed,version=version+1,updated_at=now() where id=p_package;
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state,after_state)
    values(learner.studio_id,p_actor,'package.expiration_extended','package',lot.id,btrim(p_reason),p_key,'coach_portal',
      jsonb_build_object('expiresAt',lot.expires_at),review-'reviewKey') returning id into audit_id;
  value:=review||jsonb_build_object('auditEventId',audit_id);
  insert into credit_internal.credit_command_receipts(key,student_id,actor_id,request,response)
    values(p_key,p_student,p_actor,request,value);
  return value;
end $$;
revoke all on function public.extend_package_expiration(uuid,uuid,uuid,timestamptz,text,text,text) from public,anon,authenticated;
grant execute on function public.extend_package_expiration(uuid,uuid,uuid,timestamptz,text,text,text) to service_role;

commit;
