-- Corrections are coach-only, versioned and never create deliveries or settlements.
create function public.correct_issued_invoice(p_invoice uuid,p_version integer,p_change jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  original public.studio_invoices;
  revised public.studio_invoices;
  line jsonb;
  item jsonb;
  lines jsonb := '[]';
  amount bigint := 0;
  qty integer;
  price bigint;
  service uuid;
  start_day date;
  end_day date;
  reason_text text := btrim(p_change->>'reason');
  bill_to text := btrim(p_change->>'billTo');
begin
  select * into original from public.studio_invoices i
    where i.id=p_invoice and public.is_studio_coach(i.studio_id) for update;
  if not found or auth.uid() is null then raise exception 'FORBIDDEN' using errcode='42501'; end if;
  if original.version is distinct from p_version then raise exception 'VERSION_CONFLICT'; end if;
  if original.status <> 'open' or original.paid_minor<>0 or original.waived_minor<>0 or original.credit_minor<>0
    or original.checkout_key is not null or original.checkout_session_id is not null or original.checkout_amount is not null
    or exists(select from public.invoice_settlements where invoice_id=p_invoice)
    or exists(select from jsonb_array_elements(original.items) l where
       (l->>'paidMinor')::bigint<>0 or (l->>'creditMinor')::bigint<>0 or (l->>'waivedMinor')::bigint<>0
       or (l->>'returnedMinor')::bigint<>0 or (l->>'cancelled')::boolean)
    then raise exception 'PAYMENT_LOCKED';
  end if;
  if exists(select from public.outbox_messages m where m.studio_id=original.studio_id
    and m.entity_snapshot->>'invoiceId'=p_invoice::text and
    (m.status in ('queued','approved','sending') or m.last_error='delivery_outcome_unverified'
      or (m.delivery_provider_started_at is not null and m.status<>'sent')))
    then raise exception 'DELIVERY_LOCKED';
  end if;
  if jsonb_typeof(p_change) is distinct from 'object'
    or p_change - array['reason','due','introduction','notes','footer','items','billTo'] <> '{}'::jsonb
    or coalesce(length(reason_text),0) not between 3 and 500
    or coalesce(length(bill_to),0) not between 1 and 100 or bill_to ~ '[[:cntrl:]]'
    or coalesce(p_change->>'due','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or (p_change->>'due')::date<original.issue_date
    or length(p_change->>'introduction')>3000 or length(p_change->>'notes')>5000
    or length(p_change->>'footer')>2000 then raise exception 'INVALID_DETAILS';
  end if;
  if p_change ? 'items' then
    if jsonb_typeof(p_change->'items') is distinct from 'array'
       or jsonb_array_length(p_change->'items') not between 1 and 50 then raise exception 'INVALID_ITEMS'; end if;
    if exists(select from jsonb_array_elements(original.items) l where l->>'kind' is distinct from 'service'
       or l->'lessonIds' is distinct from '[]'::jsonb or l ?| array['packageId','packageCoverage','originalLesson','verifiedLesson','lessonVersion','bookingId'])
       or exists(select from public.lessons where invoice_id=p_invoice)
       or exists(select from credit_internal.invoice_package_terms where invoice_id=p_invoice)
       or exists(select from credit_internal.invoice_package_coverage where invoice_id=p_invoice)
       then raise exception 'COMMITTED_ITEMS';
    end if;
    for line in select value from jsonb_array_elements(p_change->'items') loop
      if line - array['referenceId','description','quantity','unitMinor','startsOn','endsOn'] <> '{}'::jsonb
        or coalesce(line->>'quantity','') !~ '^[0-9]{1,3}$' or coalesce(line->>'unitMinor','') !~ '^[0-9]{1,9}$'
        or coalesce(length(btrim(line->>'description')),0) not between 1 and 500
        or coalesce(line->>'startsOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or coalesce(line->>'endsOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        then raise exception 'INVALID_ITEMS'; end if;
      service := (line->>'referenceId')::uuid;
      qty := (line->>'quantity')::integer;
      price := (line->>'unitMinor')::bigint;
      start_day := (line->>'startsOn')::date;
      end_day := (line->>'endsOn')::date;
      if qty not between 1 and 500 or price*qty>100000000 or end_day<start_day
         or not exists(select from public.booking_services s where s.id=service and s.studio_id=original.studio_id
           and s.currency=original.currency) then raise exception 'INVALID_ITEMS'; end if;
      item := jsonb_build_object('id',gen_random_uuid(),'kind','service','referenceId',service,
        'description',btrim(line->>'description'),'quantity',qty,'unitMinor',price,
        'startsOn',start_day,'endsOn',end_day,'lessonIds','[]'::jsonb,'paidMinor',0,'creditMinor',0);
      lines:=lines||jsonb_build_array(item);
      amount:=amount+qty*price;
    end loop;
    if amount<=0 then raise exception 'INVALID_ITEMS'; end if;
  else
    lines:=original.items;
    amount:=original.total_minor;
  end if;
  update public.studio_invoices set
    due_date=(p_change->>'due')::date,introduction=p_change->>'introduction',
    notes=p_change->>'notes',footer=p_change->>'footer',
    branding=case when bill_to=coalesce(original.branding->>'billToName',(select nullif(d.billing_name,'') from training_internal.invoice_billing_details d where d.invoice_id=p_invoice),original.recipient->>'name')
      then original.branding else original.branding||jsonb_build_object('billToName',bill_to) end,
    items=lines,total_minor=amount,version=original.version+1,updated_at=now()
    where id=p_invoice returning * into revised;
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state,after_state)
    values(original.studio_id,auth.uid(),'invoice.corrected','invoice',original.id,reason_text,
      gen_random_uuid()::text,'coach',to_jsonb(original),to_jsonb(revised));
  return jsonb_build_object('version',revised.version,'number',revised.number);
end $$;
revoke all on function public.correct_issued_invoice(uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.correct_issued_invoice(uuid,integer,jsonb) to authenticated;
