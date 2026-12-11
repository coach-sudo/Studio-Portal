-- Run only against an isolated database. All fixtures and settlement writes roll back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(1);

do $$
declare
  actor uuid := gen_random_uuid();
  other_actor uuid := gen_random_uuid();
  studio uuid := gen_random_uuid();
  learner uuid := gen_random_uuid();
  original_service uuid := gen_random_uuid();
  changed_service uuid := gen_random_uuid();
  offer uuid := gen_random_uuid();
  invoice uuid := gen_random_uuid();
  attempt jsonb;
  recovered jsonb;
  lot uuid;
  invoice_lot uuid;
  checkout jsonb;
  receipt jsonb;
  total integer;
  status text;
begin
  insert into auth.users(id,email) values (actor, actor||'@example.test'), (other_actor, other_actor||'@example.test');
  insert into public.studios(id,name,slug) values (studio,'Synthetic SH-C2a',studio::text);
  insert into public.students(id,studio_id,user_id,full_name) values (learner,studio,actor,'Synthetic student');
  insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes) values
    (original_service,studio,'synthetic-original','Original','private',60),
    (changed_service,studio,'synthetic-edited','Edited','private',30);
  insert into public.package_definitions(id,studio_id,name,session_count,session_duration_minutes,price_minor,
    currency,eligible_service_ids,expiration_days,active,visibility,direct_purchase,pricing_status)
  values (offer,studio,'Buy 10 Get 1 Free',11,60,100000,'USD',array[original_service],90,true,'public',true,'current');
  insert into public.studio_invoices(id,studio_id,student_id,number,status,currency,issue_date,due_date,
    branding,recipient,items,total_minor)
  values (invoice,studio,learner,'C2A-SYNTHETIC','open','USD',current_date,current_date,'{}','{}',
    jsonb_build_array(jsonb_build_object('id','line-1','kind','package','description','Buy 10 Get 1 Free',
      'referenceId',offer,'quantity',1,'unitMinor',100000,'expirationDays',90)),100000);

  attempt := public.claim_package_purchase(actor,learner,offer,null,1,'c2a-first',
    '{"price_minor":100000,"currency":"USD"}','price_c2a','https://example.test/portal/payments?student=test');
  lot := (attempt->>'package_id')::uuid;
  if (attempt#>>'{quote,credit_quantity}')::integer is distinct from 11 then raise exception 'Direct quote quantity changed'; end if;
  update public.package_definitions set name='Edited',session_count=5,eligible_service_ids=array[changed_service],
    session_duration_minutes=30,expiration_days=7,price_minor=50000,active=false,version=2 where id=offer;
  recovered := public.claim_package_purchase(actor,learner,offer,null,null,'c2a-refresh',null,null,'https://example.test');
  if recovered->>'id' is distinct from attempt->>'id' then raise exception 'Pending Checkout was not recovered'; end if;
  begin
    perform public.claim_package_purchase(other_actor,learner,offer,null,null,'c2a-second-payer',null,null,'https://example.test');
    raise exception 'Second payer received the first payer session';
  exception when others then
    if sqlerrm not like 'VERSION_CONFLICT:%' then raise; end if;
  end;
  if has_function_privilege('authenticated','public.claim_package_purchase(uuid,uuid,uuid,uuid,integer,text,jsonb,text,text)','execute')
    or has_table_privilege('authenticated','public.package_purchase_attempts','select') then raise exception 'Purchase attempt migration exposed private data'; end if;

  checkout := jsonb_build_object('id','cs_test_sh_c2a_synthetic','mode','payment','payment_status','unpaid',
    'amount_total',100000,'currency','usd','payment_intent','pi_sh_c2a_synthetic',
    'client_reference_id',learner::text||':'||lot::text,
    'metadata',jsonb_build_object('package_id',lot,'student_id',learner,'package_purchase_attempt_id',attempt->>'id'));
  status := public.record_package_purchase_event((attempt->>'id')::uuid,checkout->>'id','checkout.session.completed',checkout);
  if status is distinct from 'processing' then raise exception 'Unpaid provider state is incorrect'; end if;
  if exists(select from public.package_credit_entries where package_id=lot) then raise exception 'Unpaid Checkout issued credits'; end if;
  begin
    perform public.record_package_purchase_event((attempt->>'id')::uuid,checkout->>'id','checkout.session.async_payment_succeeded',
      jsonb_set(checkout,'{amount_total}','99999'));
    raise exception 'Wrong amount was accepted';
  exception when others then
    if sqlerrm not like 'VALIDATION_FAILED:%' then raise; end if;
  end;
  checkout := jsonb_set(checkout,'{payment_status}','"paid"');
  receipt := jsonb_build_object('data',jsonb_build_object('object',checkout));
  -- The published webhook's existing RPC entry point can fulfill a candidate purchase after rollback.
  perform public.process_stripe_checkout('evt_sh_c2a_paid','checkout.session.async_payment_succeeded',receipt,
    checkout->>'id',learner,lot,100000,'usd');
  perform public.process_stripe_checkout('evt_sh_c2a_duplicate','checkout.session.completed',receipt,
    checkout->>'id',learner,lot,100000,'usd');
  select sum(quantity) into total from public.package_credit_entries where package_id=lot and kind='purchase';
  if total is distinct from 11 or (select count(*) from public.payment_entries where package_id=lot and kind='payment')<>1 then
    raise exception 'Checkout did not grant exactly eleven credits and one payment';
  end if;
  if not exists(select from credit_internal.package_credit_terms where package_id=lot and service_ids=array[original_service]
    and duration_minutes=60) then raise exception 'Direct terms changed when edited'; end if;

  perform training_internal.settle_invoice(invoice,40000,'cash','c2a-partial',null,null);
  if (select items->0->>'packageId' from public.studio_invoices where id=invoice) is not null then raise exception 'Partial invoice issued a lot'; end if;
  receipt := training_internal.settle_invoice(invoice,60000,'cash','c2a-final',null,null);
  perform training_internal.settle_invoice(invoice,60000,'cash','c2a-final',null,null);
  invoice_lot := (receipt->'items'->0->>'packageId')::uuid;
  if not exists(select from credit_internal.package_credit_terms where package_id=invoice_lot and service_ids=array[original_service]
    and duration_minutes=60) or not exists(select from public.packages where id=invoice_lot and credit_quantity=11
    and price_minor=100000 and currency='USD' and name='Buy 10 Get 1 Free' and expires_at=now()+interval '90 days')
    then raise exception 'Invoice settlement did not preserve accepted terms'; end if;
  select sum(quantity) into total from public.package_credit_entries where package_id=invoice_lot and kind='purchase';
  if total is distinct from 11 then raise exception 'Invoice did not grant eleven credits once'; end if;
end $$;

select pass('Accepted terms, payer conflict, unpaid guard, prior RPC, duplicate settlement and partial invoice verified');
select * from finish();
rollback;
