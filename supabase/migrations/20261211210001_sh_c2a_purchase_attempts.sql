begin;

create table public.package_purchase_attempts (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id),
  student_id uuid not null references public.students(id),
  actor_id uuid not null,
  definition_id uuid references public.package_definitions(id),
  definition_version integer,
  package_id uuid not null references public.packages(id),
  existing_package boolean not null,
  request_key text not null,
  quote jsonb not null,
  stripe_price_id text not null,
  stripe_customer_id text,
  return_url text not null,
  provider_expires_at bigint not null,
  session_id text unique,
  status text not null default 'awaiting_payment' check (status in
    ('awaiting_payment','processing','failed','expired','paid_pending_fulfillment','fulfilled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (actor_id,student_id,request_key,existing_package)
);
alter table public.package_purchase_attempts enable row level security;
revoke all on public.package_purchase_attempts from public,anon,authenticated;
grant select,update on public.package_purchase_attempts to service_role;
create unique index one_open_definition_purchase on public.package_purchase_attempts(student_id,definition_id)
  where not existing_package and status in ('awaiting_payment','processing','paid_pending_fulfillment');
create unique index one_open_package_purchase on public.package_purchase_attempts(package_id)
  where existing_package and status in ('awaiting_payment','processing','paid_pending_fulfillment');

create function public.claim_package_purchase(p_actor uuid,p_student uuid,p_definition uuid,p_package uuid,
  p_version integer,p_key text,p_quote jsonb,p_price text,p_return_url text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare student public.students; lot public.packages; offer public.package_definitions; attempt public.package_purchase_attempts;
  terms credit_internal.package_credit_terms;
begin
  select * into student from public.students where id=p_student and deleted_at is null for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  select * into attempt from public.package_purchase_attempts where actor_id=p_actor and student_id=p_student
    and request_key=p_key and existing_package=(p_package is not null);
  if found then
    if (attempt.existing_package and attempt.package_id is distinct from p_package) or
      (not attempt.existing_package and attempt.definition_id is distinct from p_definition) then
      raise exception 'VERSION_CONFLICT: This request belongs to a different package purchase.';
    end if;
    return to_jsonb(attempt);
  end if;
  select * into attempt from public.package_purchase_attempts where student_id=p_student
    and ((p_package is not null and package_id=p_package) or
      (p_package is null and not existing_package and definition_id=p_definition))
    and status in ('awaiting_payment','processing','paid_pending_fulfillment');
  if found then
    if attempt.actor_id<>p_actor then
      raise exception 'VERSION_CONFLICT: Another authorized payer has a payment in progress.';
    end if;
    return to_jsonb(attempt);
  end if;
  -- A lookup can recover accepted terms before reading the current catalog.
  if p_quote is null and p_package is null then return null; end if;
  if p_package is not null then
    select * into lot from public.packages where id=p_package and student_id=p_student for update;
    if not found or lot.stripe_price_id is null or lot.expires_at<=now() then
      raise exception 'VALIDATION_FAILED: Package is not payable.';
    end if;
    if exists (select 1 from public.package_credit_entries where package_id=lot.id and kind in ('purchase','adjustment') and quantity>0)
      or exists (select 1 from public.payment_entries where package_id=lot.id and kind='payment') then
      raise exception 'VERSION_CONFLICT: This package is already covered. Review the existing payment or credits.';
    end if;
    select * into offer from public.package_definitions where id=lot.definition_id and studio_id=student.studio_id;
  else
    select * into offer from public.package_definitions where id=p_definition and studio_id=student.studio_id
      and active and visibility='public' and direct_purchase and pricing_status='current' for share;
    if not found or offer.version is distinct from p_version then
      raise exception 'VERSION_CONFLICT: This package changed. Review the current quote.';
    end if;
    insert into public.packages(student_id,definition_id,name,price_minor,currency,expires_at,stripe_price_id,credit_quantity,auto_apply)
    values(p_student,offer.id,offer.name,(p_quote->>'price_minor')::bigint,p_quote->>'currency',
      now()+make_interval(days=>nullif(offer.expiration_days,0)),p_price,offer.session_count,
      coalesce((select auto_apply from public.student_credit_accounts where student_id=p_student),false))
    returning * into lot;
  end if;
  select * into terms from credit_internal.package_credit_terms where package_id=lot.id;
  if not found then raise exception 'VALIDATION_FAILED: Package terms could not be verified.'; end if;
  insert into public.package_purchase_attempts(studio_id,student_id,actor_id,definition_id,definition_version,
    package_id,existing_package,request_key,quote,stripe_price_id,stripe_customer_id,return_url,provider_expires_at)
  values(student.studio_id,p_student,p_actor,offer.id,offer.version,lot.id,p_package is not null,p_key,
    coalesce(p_quote,'{}')||jsonb_build_object('name',lot.name,'price_minor',lot.price_minor,'currency',lot.currency,
      'credit_quantity',lot.credit_quantity,'expires_at',lot.expires_at,'service_ids',terms.service_ids,
      'duration_minutes',terms.duration_minutes,'delivery_format',offer.delivery_format),lot.stripe_price_id,
    student.stripe_customer_id,p_return_url,extract(epoch from now()+interval '2 hours')::bigint)
  returning * into attempt;
  return to_jsonb(attempt);
end $$;
revoke all on function public.claim_package_purchase(uuid,uuid,uuid,uuid,integer,text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.claim_package_purchase(uuid,uuid,uuid,uuid,integer,text,jsonb,text,text) to service_role;

create function public.record_package_purchase_event(p_attempt uuid,p_session text,p_event text,p_object jsonb)
returns text language plpgsql security definer set search_path='' as $$
declare attempt public.package_purchase_attempts; next_status text;
begin
  select * into attempt from public.package_purchase_attempts where id=p_attempt for update;
  if not found or (attempt.session_id is not null and attempt.session_id<>p_session)
    or p_object->>'id' is distinct from p_session or p_object->>'mode' is distinct from 'payment'
    or p_object->>'client_reference_id' is distinct from attempt.student_id::text||':'||attempt.package_id::text
    or (p_object #>> '{metadata,package_id}') is distinct from attempt.package_id::text
    or (p_object #>> '{metadata,student_id}') is distinct from attempt.student_id::text
    or (p_object #>> '{metadata,package_purchase_attempt_id}') is distinct from attempt.id::text
    or (p_object->>'amount_total')::bigint is distinct from (attempt.quote->>'price_minor')::bigint
    or upper(p_object->>'currency') is distinct from upper(attempt.quote->>'currency') then
    raise exception 'VALIDATION_FAILED: Checkout does not match the accepted package purchase.';
  end if;
  if attempt.status='fulfilled' then return attempt.status; end if;
  if p_event in ('checkout.session.completed','checkout.session.async_payment_succeeded')
    and ((p_object->>'payment_status')='paid' or
      ((p_object->>'payment_status')='no_payment_required' and (p_object->>'amount_total')::bigint=0)) then
    next_status:='paid_pending_fulfillment';
  elsif attempt.status in ('paid_pending_fulfillment','failed','expired') then
    return attempt.status;
  elsif p_event='checkout.session.async_payment_failed' then next_status:='failed';
  elsif p_event='checkout.session.expired' then next_status:='expired';
  elsif p_event='checkout.session.completed' then next_status:='processing';
  else return attempt.status;
  end if;
  update public.package_purchase_attempts set status=next_status,session_id=p_session,updated_at=now() where id=attempt.id;
  return next_status;
end $$;
revoke all on function public.record_package_purchase_event(uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.record_package_purchase_event(uuid,text,text,jsonb) to service_role;

create or replace function public.process_stripe_checkout(event_id text,event_type text,event_payload jsonb,session_id text,student_id uuid,package_id uuid,amount_minor bigint,currency text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare coverage jsonb; pkg public.packages; payment_id uuid; duplicate boolean:=false; prior_status text;
  attempt public.package_purchase_attempts;
  attempt_id text:=event_payload #>> '{data,object,metadata,package_purchase_attempt_id}';
  intent text:=event_payload #>> '{data,object,payment_intent}';
begin
  perform 1 from public.students where id=student_id and deleted_at is null for update;
  if not found then raise exception 'STUDENT_NOT_FOUND'; end if;
  perform credit_internal.lock_upcoming(student_id);
  select status into prior_status from public.webhook_events where id=event_id for update;
  if prior_status='processed' then return jsonb_build_object('duplicate',true,'eventId',event_id); end if;
  insert into public.webhook_events(id,provider,event_type,payload,status) values(event_id,'stripe',event_type,event_payload,'processing')
  on conflict(id) do update set event_type=excluded.event_type,payload=excluded.payload,status='processing',error=null,processed_at=null;
  perform 1 from public.students s where s.id=process_stripe_checkout.student_id for update;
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
  if attempt_id is not null or exists (select 1 from public.package_purchase_attempts a where a.package_id=pkg.id) then
    if attempt_id is null then
      raise exception 'VALIDATION_FAILED: Package Checkout is missing its purchase attempt.';
    end if;
    perform public.record_package_purchase_event(attempt_id::uuid, session_id, event_type, event_payload #> '{data,object}');
    select * into attempt from public.package_purchase_attempts a where a.id=attempt_id::uuid and a.package_id=pkg.id
      and a.student_id=pkg.student_id and a.session_id=process_stripe_checkout.session_id for update;
    if not found or attempt.status not in ('paid_pending_fulfillment','fulfilled')
      or (attempt.quote->>'credit_quantity')::integer is distinct from pkg.credit_quantity
      or (attempt.quote->>'expires_at')::timestamptz is distinct from pkg.expires_at then
      raise exception 'VALIDATION_FAILED: Package does not match its accepted Checkout terms.';
    end if;
    if attempt.status='fulfilled' then
      update public.webhook_events set status='processed',processed_at=now(),error=null where id=event_id;
      return jsonb_build_object('duplicate',true,'eventId',event_id);
    end if;
  end if;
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
  if attempt.id is not null then
    update public.package_purchase_attempts set status='fulfilled',updated_at=now() where id=attempt.id;
  end if;
  coverage:=credit_internal.request_coverage(student_id);
  update public.webhook_events set status='processed',processed_at=now(),error=null where id=event_id;
  return jsonb_build_object('creditCoverage',coverage,'duplicate',duplicate,'eventId',event_id,'paymentId',payment_id);
exception when others then update public.webhook_events set status='failed',error=sqlerrm,processed_at=now() where id=event_id; raise;
end $$;

commit;
