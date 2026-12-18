-- A finite card agreement. Keep legacy subscriptions and their invoice settlement isolated.
create table workspace_internal.booking_charges (
  booking uuid not null references public.bookings(id),
  sequence_no int not null check(sequence_no between 2 and 3),
  due_at timestamptz not null,
  amount bigint not null check(amount>0),
  customer text not null,
  method text not null,
  initial_intent text not null,
  intent text unique,
  state text not null default 'waiting' check(state in ('waiting','submitted','paid','failed','review')),
  refund_started boolean not null default false,
  retry_at timestamptz,
  primary key(booking,sequence_no)
);
alter table workspace_internal.booking_charges enable row level security;
revoke all on workspace_internal.booking_charges from public,anon,authenticated,service_role;
create index booking_charge_due on workspace_internal.booking_charges(due_at) where state in ('waiting','submitted');

create or replace function workspace_internal.reject_new_installment_booking()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  plan jsonb := new.pricing_snapshot->'installmentPlan';
  n int := new.installment_count;
  due timestamptz;
  previous_due timestamptz := now();
  unit bigint;
begin
  if tg_op='UPDATE' and old.payment_policy='installments' then
    if old.pricing_snapshot ? 'installmentPlan' then
      if old.pricing_snapshot->'installmentPlan' is distinct from plan
        or old.installment_count is distinct from n or old.total_minor<>new.total_minor
        or old.currency<>new.currency or new.stripe_subscription_id is not null then
        raise exception 'VALIDATION_FAILED: The signed installment schedule cannot be changed.';
      end if;
      if new.starts_at is distinct from old.starts_at and new.installments_paid<n
        and new.starts_at < (plan->'payments'->-1->>'dueAt')::timestamptz + interval '24 hours' then
        raise exception 'VALIDATION_FAILED: The new time is too early for the remaining installments.';
      end if;
      if old.status='confirmed' and new.status is distinct from old.status
        and exists(select 1 from workspace_internal.booking_charges where booking=new.id and state='submitted') then
        raise exception 'REVIEW_REQUIRED: Wait for the current installment to finish processing.';
      end if;
    end if;
    return new;
  end if;
  if tg_op<>'INSERT' or n is null or n not in (2,3) or new.series_id is not null
    or new.status<>'pending_payment' or new.paid_minor<>0 or new.installments_paid<>0
    or new.stripe_subscription_id is not null or new.total_minor<50*n
    or coalesce(plan->>'cadence','') not in ('weekly','biweekly','monthly')
    or plan->>'authorizedAt' is null or jsonb_array_length(plan->'payments') is distinct from n
    or plan->'payments'->0->>'dueAt' is not null then
    raise exception using errcode='23514',message='Installment bookings are unavailable. Choose another payment option.';
  end if;
  unit:=new.total_minor/n;
  for i in 0..n-1 loop
    if (plan->'payments'->i->>'amountMinor')::bigint is distinct from
      (case when i=n-1 then new.total_minor-unit*i else unit end) then
      raise exception 'VALIDATION_FAILED: Installment amount mismatch.';
    end if;
    if i>0 then
      due:=(plan->'payments'->i->>'dueAt')::timestamptz;
      if due is null or due<=previous_due or due>new.starts_at-interval '24 hours' then
        raise exception 'VALIDATION_FAILED: Installment date is outside the payment window.';
      end if;
      previous_due:=due;
    end if;
  end loop;
  return new;
end $$;

create function public.booking_installment(p_action text,p_value jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  b public.bookings;
  c workspace_internal.booking_charges;
  plan jsonb;
  result jsonb;
  first_day timestamptz;
  target uuid := (p_value->>'booking')::uuid;
  seq int := (p_value->>'sequence')::int;
  ref text := p_value->>'intent';
  received bigint := (p_value->>'amount')::bigint;
begin
  if p_action='pause' then
    -- Refund or dispute on any part suspends future attempts for this agreement only.
    select booking into target from workspace_internal.booking_charges
      where initial_intent=ref or intent=ref limit 1;
    if not found then return null; end if;
    update public.bookings set status='needs_attention',version=version+1,updated_at=now()
      where id=target and status='confirmed' and installments_paid<installment_count
        and not exists(select 1 from workspace_internal.booking_charges where booking=target and refund_started);
    return jsonb_build_object('booking',target);
  end if;
  if p_action='claim' then
    select q.* into c from workspace_internal.booking_charges q
      join public.bookings x on x.id=q.booking
      where not q.refund_started and q.state in ('waiting','submitted') and q.due_at<=now()
        and (q.retry_at is null or q.retry_at<=now())
        and x.status='confirmed' and x.payment_policy='installments'
        and x.payment_status='partially_paid' and x.installments_paid=q.sequence_no-1
      order by q.due_at limit 1 for update of q skip locked;
    if not found then return null; end if;
    update workspace_internal.booking_charges set retry_at=now()+interval '3 minutes'
      where booking=c.booking and sequence_no=c.sequence_no;
    select * into b from public.bookings where id=c.booking;
    return to_jsonb(c)||jsonb_build_object('currency',lower(b.currency),'deadline',b.starts_at-interval '24 hours');
  end if;
  select * into b from public.bookings where id=target;
  if not found or b.payment_policy<>'installments' or not (b.pricing_snapshot ? 'installmentPlan') then
    raise exception 'VALIDATION_FAILED: Missing installment booking.';
  end if;
  perform pg_advisory_xact_lock(hashtext(b.studio_id::text));
  select * into b from public.bookings where id=target for update;
  plan:=b.pricing_snapshot->'installmentPlan';
  if p_action='refund_parts' then
    if b.version is distinct from (p_value->>'version')::int or b.payment_status='refunded' then
      raise exception 'VERSION_CONFLICT: Refresh the booking before refunding.';
    end if;
    if exists(select 1 from workspace_internal.booking_charges where booking=target and state in ('submitted','review')) then
      raise exception 'REVIEW_REQUIRED: Reconcile the current installment before refunding.';
    end if;
    -- Freeze any uncollected parts before contacting Stripe. A retry reads the same intents.
    update workspace_internal.booking_charges set refund_started=true where booking=target;
    select jsonb_agg(jsonb_build_object('intent',pi,'amount',value) order by part)
      into result from (
        select 1 part,initial_intent pi,(plan->'payments'->0->>'amountMinor')::bigint value
          from workspace_internal.booking_charges where booking=target and sequence_no=2
        union all
        select sequence_no,intent,amount from workspace_internal.booking_charges
          where booking=target and state='paid'
      ) parts;
    return result;
  end if;
  if p_action='activate' then
    if b.stripe_checkout_session_id is distinct from p_value->>'session'
      or b.stripe_checkout_session_id is null or lower(b.currency) is distinct from p_value->>'currency'
      or received is distinct from (plan->'payments'->0->>'amountMinor')::bigint
      or nullif(ref,'') is null or nullif(p_value->>'customer','') is null or nullif(p_value->>'method','') is null
      or not coalesce((p_value->>'hold')::uuid=any(b.hold_ids),false) then
      raise exception 'VALIDATION_FAILED: Checkout does not match the installment agreement.';
    end if;
    if b.installments_paid>0 then return jsonb_build_object('bookingId',target,'duplicate',true); end if;
    if b.status<>'pending_payment' then raise exception 'REVIEW_REQUIRED: Booking is no longer pending.'; end if;
    result:=public.confirm_booking(target,(p_value->>'hold')::uuid,received,b.stripe_checkout_session_id);
    update public.bookings set installments_paid=1,stripe_customer_id=p_value->>'customer'
      where id=target and status='confirmed' and paid_minor=received;
    if not found then raise exception 'REVIEW_REQUIRED: Initial payment not recorded.'; end if;
    insert into workspace_internal.booking_charges(booking,sequence_no,due_at,amount,customer,method,initial_intent)
      select target,i+1,(plan->'payments'->i->>'dueAt')::timestamptz,
        (plan->'payments'->i->>'amountMinor')::bigint,p_value->>'customer',p_value->>'method',ref
      from generate_series(1,b.installment_count-1) i;
    return result;
  end if;
  select * into c from workspace_internal.booking_charges where booking=target and sequence_no=seq for update;
  if not found then raise exception 'VALIDATION_FAILED: Unknown installment.'; end if;
  if c.refund_started then return null; end if;
  if c.state in ('paid','failed','review') then return jsonb_build_object('state',c.state); end if;
  if b.status<>'confirmed' or b.payment_status<>'partially_paid' or b.installments_paid<>seq-1
    or c.due_at>now() or b.paid_minor+c.amount>b.total_minor then return null; end if;
  if p_action='submit' then
    -- Re-check the real schedule under the studio lock, including coach edits.
    select min(l.starts_at) into first_day from public.lesson_participants p
      join public.lessons l on l.id=p.lesson_id and l.studio_id=b.studio_id
      where p.booking_id=target and p.status='confirmed' and l.status='scheduled';
    if first_day is null or first_day<=(now()+interval '24 hours')
      or first_day<(plan->'payments'->-1->>'dueAt')::timestamptz+interval '24 hours'
      or now()>=b.starts_at-interval '24 hours' or now()>=c.due_at+interval '12 hours' then
      return jsonb_build_object('expired',true);
    end if;
    if nullif(ref,'') is null
      or (c.intent is not null and c.intent<>ref) then return null; end if;
    update workspace_internal.booking_charges set intent=ref,state='submitted'
      where booking=target and sequence_no=seq;
    return jsonb_build_object('submit',true);
  end if;
  if c.intent is distinct from ref then raise exception 'VALIDATION_FAILED: Wrong payment intent.'; end if;
  if p_action='paid' and ref is not null and c.amount=received then
    insert into public.payment_entries(student_id,kind,amount_minor,currency,external_reference,reason)
      values(b.student_id,'payment',received,b.currency,ref,'Booking installment '||seq||' of '||b.installment_count);
    update workspace_internal.booking_charges set state='paid' where booking=target and sequence_no=seq;
    update public.bookings set paid_minor=paid_minor+received,installments_paid=seq,
      payment_status=case when seq=installment_count then 'paid' else 'partially_paid' end,
      version=version+1,updated_at=now() where id=target;
  elsif p_action in ('failed','review') then
    update workspace_internal.booking_charges set state=p_action where booking=target and sequence_no=seq;
    update public.bookings set payment_status='failed',status='needs_attention',version=version+1,updated_at=now() where id=target;
  else raise exception 'VALIDATION_FAILED: Invalid installment operation.';
  end if;
  insert into public.audit_events(studio_id,action,entity_type,entity_id,reason,correlation_id,source,after_state)
    values(b.studio_id,'booking.installment_'||p_action,'booking',target,'Automatic installment '||seq,
      coalesce(ref,target::text||':'||seq),'booking_installments',jsonb_build_object('sequence',seq,'amountMinor',c.amount));
  return jsonb_build_object('state',p_action,'changed',true);
end $$;
revoke all on function public.booking_installment(text,jsonb) from public,anon,authenticated;
grant execute on function public.booking_installment(text,jsonb) to service_role;
