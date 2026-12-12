begin;

create table credit_internal.invoice_package_terms (
  invoice_id uuid not null references public.studio_invoices(id) on delete cascade,
  line_id text not null check (btrim(line_id) <> ''),
  studio_id uuid not null,
  student_id uuid not null,
  recipient jsonb,
  definition_id uuid not null,
  definition_version integer not null,
  name text not null,
  currency text not null,
  price_minor bigint not null,
  credit_quantity integer not null check (credit_quantity > 0),
  service_ids uuid[] not null,
  duration_minutes integer,
  delivery_format text,
  expiration_days integer,
  captured_at timestamptz not null default now(),
  primary key (invoice_id,line_id)
);
alter table credit_internal.invoice_package_terms enable row level security;
revoke all on credit_internal.invoice_package_terms from public,anon,authenticated,service_role;

create function credit_internal.capture_invoice_package_terms() returns trigger
language plpgsql security definer set search_path='' as $$
declare item jsonb; def public.package_definitions;
begin
  if new.status not in ('open','paid') or (tg_op='UPDATE' and old.status<>'draft') then
    return new;
  end if;
  for item in select value from jsonb_array_elements(new.items) where value->>'kind'='package' loop
    select * into def from public.package_definitions
      where id=(item->>'referenceId')::uuid and studio_id=new.studio_id for share;
    if not found then raise exception 'NOT_FOUND: Package definition'; end if;
    insert into credit_internal.invoice_package_terms (invoice_id,line_id,studio_id,student_id,
      recipient,definition_id,definition_version,name,currency,price_minor,credit_quantity,service_ids,
      duration_minutes,delivery_format,expiration_days)
    values (new.id,item->>'id',new.studio_id,new.student_id,new.recipient,def.id,def.version,
      coalesce(item->>'description',def.name),new.currency,(item->>'quantity')::integer*(item->>'unitMinor')::bigint,
      coalesce((item->>'creditQuantity')::integer,(item->>'quantity')::integer*def.session_count),
      coalesce(def.eligible_service_ids,'{}'),def.session_duration_minutes,def.delivery_format,(item->>'expirationDays')::integer);
  end loop;
  return new;
end $$;
revoke all on function credit_internal.capture_invoice_package_terms() from public,anon,authenticated,service_role;
create trigger capture_invoice_package_terms after insert or update of status on public.studio_invoices
  for each row execute function credit_internal.capture_invoice_package_terms();

create or replace function training_internal.settle_invoice(p_invoice uuid,p_amount bigint,p_method text,p_reference text,p_version integer,p_lines jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare coverage jsonb; inv public.studio_invoices; item jsonb; new_items jsonb:='[]'; allocations jsonb:='[]'; remainder bigint:=p_amount; take bigint; line_due bigint; pkg uuid; def public.package_definitions; lid uuid; balance bigint;
  accepted credit_internal.invoice_package_terms; quantity integer; expires timestamptz; definition_id uuid;
begin
  select * into inv from public.studio_invoices where id=p_invoice;
  if inv.id is null then raise exception 'NOT_FOUND'; end if;
  perform 1 from public.students where id=inv.student_id for update;
  select * into inv from public.studio_invoices where id=p_invoice for update;
  if exists(select 1 from public.invoice_settlements where reference=p_reference and invoice_id=p_invoice) then return to_jsonb(inv); end if;
  if inv.status not in ('open','partially_paid') or p_amount<=0 or p_amount>inv.total_minor-inv.paid_minor-inv.credit_minor-inv.waived_minor then raise exception 'VALIDATION_FAILED: Payment exceeds outstanding balance or invoice is not payable.'; end if;
  if inv.checkout_key is not null and (p_method<>'stripe' or current_setting('app.invoice_checkout_key',true) is distinct from inv.checkout_key) then raise exception 'INVALID_TRANSITION: An online payment is pending. Check or cancel it first.'; end if;
  if p_version is not null and inv.version<>p_version then raise exception 'VERSION_CONFLICT'; end if;
  if p_method='account_credit' then
    select coalesce(sum(case when kind='refund' then amount_minor else -amount_minor end),0) into balance from public.payment_entries where student_id=inv.student_id and currency=inv.currency and account_credit;
    if p_amount>balance then raise exception 'CREDIT_UNAVAILABLE'; end if;
  elsif p_method not in ('stripe','cash','bank') then raise exception 'VALIDATION_FAILED'; end if;
  for item in select value from jsonb_array_elements(inv.items) loop
    line_due:=(item->>'quantity')::bigint*(item->>'unitMinor')::bigint-coalesce((item->>'creditMinor')::bigint,0)-coalesce((item->>'paidMinor')::bigint,0)-coalesce((item->>'waivedMinor')::bigint,0);
    if p_lines is null then
      take:=least(remainder,line_due);
    else
      select coalesce(sum((a->>'amountMinor')::bigint),0) into take
        from jsonb_array_elements(p_lines) a where a->>'lineId'=item->>'id';
      if take<>0 and (take<>line_due or take>remainder or coalesce((item->>'cancelled')::boolean,false)) then
        raise exception 'VERSION_CONFLICT: The reserved lesson line changed.';
      end if;
    end if;
    if take>0 then
      item:=jsonb_set(item,'{paidMinor}',to_jsonb(coalesce((item->>'paidMinor')::bigint,0)+take));
      allocations:=allocations||jsonb_build_array(jsonb_build_object('lineId',item->>'id','amountMinor',take));
      remainder:=remainder-take;
      if item->>'kind'='package' and take=line_due and item->>'packageId' is null then
        select * into accepted from credit_internal.invoice_package_terms
          where invoice_id=inv.id and line_id=item->>'id';
        if found then
          definition_id:=accepted.definition_id;
          quantity:=accepted.credit_quantity;
          expires:=now()+make_interval(days=>accepted.expiration_days);
        else
          -- Invoices issued before catalog snapshots retain the legacy contract.
          select * into def from public.package_definitions where id=(item->>'referenceId')::uuid and studio_id=inv.studio_id;
          if def.id is null then raise exception 'NOT_FOUND: Package definition'; end if;
          definition_id:=def.id;
          quantity:=coalesce((item->>'creditQuantity')::integer,(item->>'quantity')::integer*def.session_count);
          expires:=now()+make_interval(days=>(item->>'expirationDays')::integer);
        end if;
        insert into public.packages(student_id,definition_id,name,price_minor,currency,expires_at,credit_quantity,auto_apply)
          values(inv.student_id,definition_id,coalesce(accepted.name,item->>'description'),
            coalesce(accepted.price_minor,(item->>'quantity')::integer*(item->>'unitMinor')::bigint),
            coalesce(accepted.currency,inv.currency),expires,quantity,
            coalesce((select auto_apply from public.student_credit_accounts where student_id=inv.student_id),false)) returning id into pkg;
        if accepted.invoice_id is not null then
          update credit_internal.package_credit_terms set service_ids=accepted.service_ids,
            duration_minutes=accepted.duration_minutes where package_id=pkg;
        end if;
        insert into public.package_credit_entries(package_id,kind,quantity,reason,idempotency_key)
          values(pkg,'purchase',quantity,'Invoice '||inv.number,'invoice-package:'||inv.id::text||':'||(item->>'id'));
        item:=jsonb_set(item,'{packageId}',to_jsonb(pkg::text));
      elsif item->>'kind'='service' then
        for lid in select value::uuid from jsonb_array_elements_text(coalesce(item->'lessonIds','[]')) loop
          update public.lessons set paid_minor=least(coalesce(price_minor,(item->>'unitMinor')::bigint),coalesce(paid_minor,0)+take/greatest(1,jsonb_array_length(item->'lessonIds'))),
          payment_status=case when take=line_due then 'paid' else 'partially_paid' end,version=version+1,updated_at=now()
          where id=lid and student_id=inv.student_id;
          update public.bookings b set paid_minor=(select coalesce(sum(l.paid_minor),0) from public.lessons l join public.lesson_participants lp on lp.lesson_id=l.id where lp.booking_id=b.id),
            payment_status=case when not exists(select 1 from public.lessons l join public.lesson_participants lp on lp.lesson_id=l.id where lp.booking_id=b.id and l.payment_status not in ('paid','paid_by_credit','waived')) then 'paid' else 'partially_paid' end,version=b.version+1,updated_at=now()
            where b.student_id=inv.student_id and b.id in(select booking_id from public.lesson_participants where lesson_id=lid and student_id=inv.student_id);
        end loop;
      end if;
    end if;
    new_items:=new_items||jsonb_build_array(item);
  end loop;
  if p_lines is not null and remainder<>0 then
    raise exception 'VERSION_CONFLICT: The reserved lesson lines are incomplete.';
  end if;
  insert into public.invoice_settlements(invoice_id,amount_minor,method,reference,allocations) values(inv.id,p_amount,p_method,p_reference,allocations);
  -- Dollar credit is spent as an adjustment; externally received payments remain in the existing ledger.
  insert into public.payment_entries(student_id,kind,amount_minor,currency,external_reference,reason,account_credit)
    values(inv.student_id,case when p_method='account_credit' then 'adjustment'::public.payment_entry_kind else 'payment'::public.payment_entry_kind end,p_amount,inv.currency,p_reference,'Invoice '||inv.number||' · '||p_method,p_method='account_credit');
  update public.studio_invoices set items=new_items,paid_minor=paid_minor+p_amount,
    status=case when paid_minor+p_amount+credit_minor+waived_minor=total_minor then 'paid' else 'partially_paid' end,
    version=version+1,updated_at=now() where id=inv.id returning * into inv;
  coverage:=public.reserve_student_upcoming_credits(inv.student_id);
  return (select to_jsonb(i) from public.studio_invoices i where i.id=inv.id)||jsonb_build_object('creditCoverage',coverage);
end $$;

commit;
