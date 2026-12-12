begin;

create function credit_internal.reserve_lesson_credit(
  p_lesson_id uuid, p_student uuid, p_package_id uuid,
  p_manual boolean, p_reason text, p_verified_recovery boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  l public.lessons;
  decision jsonb;
  credit_package uuid;
begin
  select * into l from public.lessons where id = p_lesson_id;
  if l.id is null or not exists(select 1 from public.students s where s.id = p_student and s.studio_id = l.studio_id) then return null; end if;
  if l.student_id is distinct from p_student and not exists(select 1 from public.lesson_participants
    where lesson_id = l.id and student_id = p_student and status in ('confirmed','reserved')) then return null; end if;
  perform 1 from public.students where id = p_student for update;
  select * into l from public.lessons where id = p_lesson_id for update;
  if p_manual and p_package_id is null then
    select (b.policy_snapshot->>'giftPackageId')::uuid into p_package_id
      from public.lesson_participants lp join public.bookings b on b.id=lp.booking_id
      where lp.lesson_id=l.id and lp.student_id=p_student and b.payment_policy='credits'
        and b.policy_snapshot ? 'giftPackageId' limit 1;
  end if;
  decision := credit_internal.evaluate_student_lesson_credit(p_student, l.id,
    case when p_manual then 'manual' else 'automatic' end, '{}'::jsonb, p_package_id, case when p_verified_recovery then false end);
  credit_package := (decision->>'packageId')::uuid;
  if coalesce((decision->>'existingReservation')::boolean, false) then return credit_package; end if;
  if not (decision->>'eligible')::boolean then return null; end if;
  perform 1 from public.packages where id = credit_package for update;
  if not found then return null; end if;
  -- Recheck after waiting for a lot lock so a concurrent expiry/balance edit
  -- cannot make the earlier read actionable. Student locks serialize normal
  -- reservations; the lot lock also protects less common package edits.
  decision := credit_internal.evaluate_student_lesson_credit(p_student, l.id,
    case when p_manual then 'manual' else 'automatic' end, '{}'::jsonb, p_package_id, case when p_verified_recovery then false end);
  if not (decision->>'eligible')::boolean or (decision->>'packageId')::uuid is distinct from credit_package then return null; end if;
  insert into public.package_credit_entries(package_id,lesson_id,kind,quantity,reason,covered_student_id)
    values(credit_package,l.id,case when l.status = 'completed' then 'consumption'::public.credit_entry_kind
      else 'reservation'::public.credit_entry_kind end,-1,p_reason,p_student);
  update public.bookings b set payment_policy = 'credits',payment_status = 'paid',version = b.version+1,updated_at = now()
    where b.student_id = p_student and b.paid_minor = 0
      and b.id in(select booking_id from public.lesson_participants where lesson_id = l.id and student_id = p_student);
  update public.lessons set package_id = credit_package,
    payment_status = 'paid_by_credit',version = version+1,updated_at = now() where id = l.id and student_id = p_student;
  perform public.sync_invoice_lesson_credit(l.id,p_student);
  return credit_package;
end;
$$;
revoke all on function credit_internal.reserve_lesson_credit(uuid,uuid,uuid,boolean,text,boolean)
  from public,anon,authenticated,service_role;

create or replace function public.reserve_student_lesson_credit(
  p_lesson_id uuid, p_student uuid, p_package_id uuid default null,
  p_manual boolean default false, p_reason text default 'Credit reserved for upcoming lesson'
) returns uuid language sql security definer set search_path='' as $$
  select credit_internal.reserve_lesson_credit(p_lesson_id,p_student,p_package_id,p_manual,p_reason,false)
$$;

-- Scope recovery to a paid invoice lot with independently established terms.
-- Ordinary allocation retains its existing account-wide safeguards.
create function credit_internal.preview_paid_package_recovery(p_student uuid,p_package uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  pkg public.packages;
  inv public.studio_invoices;
  item jsonb;
  terms credit_internal.package_credit_terms;
  lot_review jsonb;
  lesson public.lessons;
  reason text;
  lines jsonb := '[]';
  eligible integer := 0;
  available integer;
begin
  select * into pkg from public.packages where id=p_package and student_id=p_student;
  if not found then raise exception 'FORBIDDEN'; end if;
  select i.* into inv from public.studio_invoices i
    where i.student_id=p_student and exists(select from jsonb_array_elements(i.items) x
      where x->>'kind'='package' and x->>'packageId'=p_package::text);
  if not found then return jsonb_build_object('blocker','This package has no linked paid studio invoice.'); end if;
  select x into item from jsonb_array_elements(inv.items) x where x->>'kind'='package' and x->>'packageId'=p_package::text;
  select * into terms from credit_internal.package_credit_terms where package_id=p_package;
  lot_review:=credit_internal.package_credit_review(p_student,p_package);
  available:=(lot_review->>'available')::integer;
  if inv.status<>'paid' or inv.paid_minor<>inv.total_minor or inv.checkout_key is not null
    or inv.currency<>pkg.currency or coalesce((item->>'paidMinor')::bigint,0)<>pkg.price_minor
    or pkg.price_minor<=0 or (item->>'creditQuantity')::integer is distinct from pkg.credit_quantity
    or (select count(*) from public.studio_invoices i cross join lateral jsonb_array_elements(i.items) x
        where x->>'packageId'=p_package::text)<>1
    or not exists(select from public.students s where s.id=p_student and s.studio_id=inv.studio_id and s.deleted_at is null)
    or coalesce((select sum(s.amount_minor) from public.invoice_settlements s
      join public.payment_entries e on e.external_reference=s.reference and e.student_id=p_student
        and e.kind='payment' and not e.account_credit and e.currency=inv.currency and e.amount_minor=s.amount_minor
      where s.invoice_id=inv.id and s.method in ('cash','bank','stripe')),0)<>inv.total_minor
    or terms.original_student_id is distinct from p_student or terms.original_definition_id is null
    or terms.duration_minutes is null or cardinality(terms.service_ids)=0
    or (select count(*) from public.package_credit_entries e where e.package_id=p_package and e.kind='purchase' and e.quantity>0)<>1
    or not exists(select from public.package_credit_entries e where e.id=terms.issuance_entry_id and e.package_id=p_package
      and e.kind='purchase' and e.quantity=pkg.credit_quantity and e.lesson_id is null
      and e.idempotency_key='invoice-package:'||inv.id::text||':'||(item->>'id'))
    or exists(select from credit_internal.package_beneficiaries b where b.package_id=p_package)
    or lot_review->'issues' is distinct from '[]'::jsonb
    or credit_internal.checkout_credit_duplicates(p_student,p_package)<>'[]'::jsonb
  then return jsonb_build_object('blocker','The paid invoice, issued credits, or package terms require review.'); end if;
  if available<=0 or pkg.expires_at<=now() then
    return jsonb_build_object('blocker','This package has no unexpired credits available.');
  end if;

  for lesson in select l.* from public.lessons l
    join (
      (select id from public.lessons where student_id=p_student and studio_id=inv.studio_id
        and status='scheduled' and starts_at>now() order by starts_at,id limit 100)
      union all
      (select id from public.lessons where student_id=p_student and studio_id=inv.studio_id
        and status in ('scheduled','completed') and ends_at<=now() and payment_status='due'
        order by starts_at desc,id limit 20)
    ) candidates on candidates.id=l.id
    order by l.starts_at,l.id
  loop
    reason:=null;
    if lesson.invoice_id is not null or exists(select from public.studio_invoices i
      cross join lateral jsonb_array_elements(i.items) x
      where i.student_id=p_student and i.status in ('open','partially_paid','paid')
        and x->'lessonIds' @> jsonb_build_array(lesson.id::text)) then reason:='An issued lesson invoice already covers this lesson.';
    elsif lesson.package_id is not null or exists(select from public.package_credit_entries e
      where e.lesson_id=lesson.id) then reason:='This lesson already has credit history.';
    elsif lesson.invoice_payment_pending or lesson.payment_needs_review or lesson.direct_checkout_id is not null
      or lesson.paid_minor<>0 or lesson.payment_status<>'due'
      or exists(select from lesson_ops.payment_receipts r where r.lesson_id=lesson.id)
    then reason:='An existing payment or payment review needs attention.';
    elsif lesson.source_provider is distinct from 'studio' or lesson.offering_id is not null
      or coalesce(lesson.capacity,1)>1 or exists(select from lesson_ops.datetime_corrections c where c.lesson_id=lesson.id)
      or exists(select from public.lesson_participants lp where lp.lesson_id=lesson.id and lp.student_id is distinct from p_student
        and lp.status in ('confirmed','reserved'))
      or exists(select from public.lesson_participants lp join public.bookings b on b.id=lp.booking_id
        where lp.lesson_id=lesson.id and lp.student_id=p_student and (b.student_id is distinct from p_student
          or b.studio_id<>inv.studio_id or b.paid_minor<>0 or b.payment_status<>'due' or b.payment_policy<>'pay_later'
          or b.auto_charge_balance or b.stripe_checkout_session_id is not null or b.stripe_subscription_id is not null
          or exists(select from public.lesson_participants other where other.booking_id=b.id and other.lesson_id<>lesson.id)))
    then reason:='The lesson or booking needs an individual review.';
    elsif lesson.ends_at<=now() and exists(select from public.lesson_participants lp
      where lp.lesson_id=lesson.id and lp.student_id=p_student and lp.status<>'confirmed')
    then reason:='The recorded participant status needs an individual review.';
    elsif pkg.expires_at<=lesson.starts_at then reason:='The package expires before this lesson.';
    elsif credit_internal.package_matches_issued_terms(pkg.id,lesson.service_id,lesson.ends_at-lesson.starts_at,lesson.location_type) is not true
    then reason:='The lesson does not match the issued service or duration.';
    elsif credit_internal.evaluate_student_lesson_credit(p_student,lesson.id,'manual','{}',pkg.id,false)->'eligible' is distinct from 'true'::jsonb
    then reason:='Existing coverage rules require lesson review.';
    else eligible:=eligible+1;
    end if;
    lines:=lines||jsonb_build_array(jsonb_build_object('id',lesson.id,'version',lesson.version,'startsAt',lesson.starts_at,
      'title',lesson.topic,'amountMinor',lesson.price_minor,'reason',reason,
      'retrospective',lesson.ends_at<=now(),'status',lesson.status));
  end loop;
  return jsonb_build_object('packageId',pkg.id,'packageName',pkg.name,'invoiceNumber',inv.number,'currency',pkg.currency,
    'available',available,'reserved',lot_review->'reserved','consumed',lot_review->'consumed',
    'eligible',eligible,'lessons',lines,
    'reviewKey',md5(jsonb_build_array(pkg.id,pkg.version,inv.id,inv.version,terms.issuance_entry_id,available,lot_review->'reserved',lot_review->'consumed',lines)::text));
end $$;
revoke all on function credit_internal.preview_paid_package_recovery(uuid,uuid) from public,anon,authenticated,service_role;

create function credit_internal.apply_paid_package_recovery(p_student uuid,p_value jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  package_id uuid := (p_value->>'packageId')::uuid;
  reviewed jsonb;
  selected uuid[];
  retrospective jsonb := coalesce(p_value->'retrospectiveLessonIds','[]'::jsonb);
  acknowledged uuid[];
  target uuid;
  package_before integer;
  consumed integer;
begin
  if jsonb_typeof(p_value->'lessonIds') is distinct from 'array' or jsonb_array_length(p_value->'lessonIds') not between 1 and 120 then
    raise exception 'VALIDATION_FAILED: Select the lessons to cover.';
  end if;
  select array_agg(distinct value::uuid) into selected from jsonb_array_elements_text(p_value->'lessonIds');
  if cardinality(selected)<>jsonb_array_length(p_value->'lessonIds') or array_position(selected,null) is not null
    then raise exception 'VALIDATION_FAILED: Select each lesson once.'; end if;
  if jsonb_typeof(retrospective)<>'array' or jsonb_array_length(retrospective)>20 then
    raise exception 'VALIDATION_FAILED: Confirm each past lesson explicitly.';
  end if;
  select coalesce(array_agg(distinct value::uuid order by value::uuid),'{}') into acknowledged
    from jsonb_array_elements_text(retrospective);
  if cardinality(acknowledged)<>jsonb_array_length(retrospective) or array_position(acknowledged,null) is not null
    or not acknowledged <@ selected then
    raise exception 'VALIDATION_FAILED: Confirm each past lesson explicitly.';
  end if;
  -- The public command already holds the student lock. Keep lesson locks
  -- chronological before taking the package or booking locks.
  perform 1 from public.lessons l where l.student_id=p_student and l.id=any(selected) and l.starts_at<=now()
    order by l.starts_at,l.id for update;
  perform credit_internal.lock_upcoming(p_student);
  perform 1 from public.packages where id=package_id and student_id=p_student for update;
  perform 1 from public.bookings b where b.student_id=p_student and exists(select from public.lesson_participants lp
    where lp.booking_id=b.id and lp.lesson_id=any(selected)) order by b.id for update;
  reviewed:=credit_internal.preview_paid_package_recovery(p_student,package_id);
  package_before:=(reviewed->>'available')::integer;
  if reviewed ? 'blocker' or p_value->>'reviewKey' is null or reviewed->>'reviewKey' is distinct from p_value->>'reviewKey'
    or cardinality(selected)>package_before or exists(select from unnest(selected) s(id)
      where not exists(select from jsonb_array_elements(reviewed->'lessons') x
        where x->>'id'=s.id::text and x->>'reason' is null))
  then raise exception 'VERSION_CONFLICT: Refresh the package and review the selected lessons again.'; end if;
  if acknowledged is distinct from array(
    select (x->>'id')::uuid from jsonb_array_elements(reviewed->'lessons') x
    where (x->>'id')::uuid=any(selected) and (x->>'retrospective')::boolean order by 1
  ) then raise exception 'VALIDATION_FAILED: Confirm each past lesson explicitly.'; end if;
  select count(*) into consumed from public.lessons l where l.id=any(selected) and l.status='completed';
  for target in select l.id from public.lessons l where l.id=any(selected) order by l.starts_at,l.id loop
    if credit_internal.reserve_lesson_credit(target,p_student,package_id,true,'Coach confirmed paid package coverage',true) is distinct from package_id then
      raise exception 'VERSION_CONFLICT: The selected lesson can no longer be covered.';
    end if;
  end loop;
  if public.package_credit_balance(package_id)<>package_before-cardinality(selected) then
    raise exception 'VERSION_CONFLICT: The package balance changed during reservation.';
  end if;
  return jsonb_build_object('packageId',package_id,'lessonIds',selected,'retrospectiveLessonIds',acknowledged,
    'reserved',cardinality(selected)-consumed,'consumed',consumed,
    'available',package_before-cardinality(selected),'before',reviewed-'lessons');
end $$;
revoke all on function credit_internal.apply_paid_package_recovery(uuid,jsonb) from public,anon,authenticated,service_role;

create or replace function public.command_student_credit_settings(
  p_student uuid,p_command text,p_value jsonb,p_version integer,p_key text,p_actor uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.students; prior credit_internal.credit_command_receipts; result jsonb; audit_id uuid; before_balance jsonb;
  request jsonb:=jsonb_build_object('command',p_command,'value',p_value,'version',p_version);
begin
  select * into s from public.students where id=p_student and deleted_at is null for update;
  if s.id is null or p_actor is null or not exists(select 1 from public.memberships
    where user_id=p_actor and studio_id=s.studio_id and role='coach') then raise exception 'FORBIDDEN'; end if;
  if p_command='preview_paid_package_recovery' then
    return credit_internal.preview_paid_package_recovery(p_student,(p_value->>'packageId')::uuid);
  end if;
  if p_command='sharing_options' then
    result:=credit_internal.shared_package_options(p_student,(p_value->>'packageId')::uuid);
    if result is null then raise exception 'FORBIDDEN'; end if;
    return result;
  end if;
  if p_command='package_review' then
    result:=credit_internal.review_student_package_credits(p_student,p_value);
    if p_value->>'packageId' is not null then
      result:=result||jsonb_build_object('cases',credit_internal.sync_reconciliation_cases(
        p_student,(p_value->>'packageId')::uuid,p_actor));
    end if;
    return result;
  end if;
  if p_key is null or length(p_key)<3 or length(p_key)>250 then raise exception 'VALIDATION_FAILED'; end if;
  select * into prior from credit_internal.credit_command_receipts where key=p_key;
  if prior.key is not null then
    if prior.student_id<>p_student or prior.actor_id is distinct from p_actor or prior.request<>request then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return prior.response||jsonb_build_object('duplicate',true);
  end if;
  if p_command='apply_paid_package_recovery' then
    result:=credit_internal.apply_paid_package_recovery(p_student,p_value);
    before_balance:=result->'before';
  elsif p_command='set_sharing' then
    result:=credit_internal.set_shared_package_beneficiaries(p_student,p_value);
    before_balance:=result->'before';
  elsif p_command='case_decide' then
    result:=credit_internal.decide_reconciliation_case(p_student,p_value,p_actor,p_version);
    before_balance:=result->'before';
  elsif p_command='package_correct' then
    result:=credit_internal.correct_student_package_credit(p_student,p_value,p_actor,p_key,p_version);
    before_balance:=result->'before';
  elsif p_command='set_total' then
    select jsonb_build_object('remaining', summary->'remaining',
      'available', summary->'available', 'reserved', summary->'reserved')
      into before_balance from public.student_credit_summary(p_student) summary;
    if p_value ? 'reviewedBalance' and
      (select count(*) from public.packages where student_id=p_student and (expires_at is null or expires_at>now()))>1 then
      raise exception 'INVALID_TRANSITION: Select the exact package to adjust.';
    end if;
    if p_value ? 'reviewedBalance' and (p_value->>'total')::integer>(before_balance->>'remaining')::integer
      and exists(select 1 from public.packages where student_id=p_student
        and (expires_at is null or expires_at>now())
        and (definition_id is not null or name<>'Studio lesson credits' or expires_at is not null)) then
      raise exception 'INVALID_TRANSITION: Select the exact package to add credits to.';
    end if;
    if p_value ? 'reviewedBalance' and p_value->'reviewedBalance' is distinct from before_balance then
      raise exception 'VERSION_CONFLICT: Review the current credit balance again.';
    end if;
    result:=public.set_student_credit_total(p_student,(p_value->>'total')::integer,p_version,p_value->>'reason','credit-total:'||p_key);
  elsif p_command='set_auto' then
    if jsonb_typeof(p_value->'enabled') is distinct from 'boolean' then raise exception 'VALIDATION_FAILED'; end if;
    if (p_value->>'enabled')::boolean=false then
      update credit_internal.credit_coverage_jobs set manual_requested=false where student_id=p_student;
    end if;
    result:=public.set_student_credit_auto(p_student,(p_value->>'enabled')::boolean,p_version);
  elsif p_command='apply_upcoming' then
    if coalesce((select version from public.student_credit_accounts where student_id=p_student),1)<>p_version then raise exception 'VERSION_CONFLICT'; end if;
    result:=credit_internal.request_coverage(p_student,true);
  else raise exception 'VALIDATION_FAILED'; end if;
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state,after_state)
    values(s.studio_id,p_actor,'credits.'||p_command,case when p_command='case_decide' then 'credit_case' else 'student' end,
      case when p_command='case_decide' then (result->'case'->>'id')::uuid else s.id end,coalesce(p_value->>'reason','Coach reviewed credit coverage'),p_key,'coach_portal',before_balance,result)
    returning id into audit_id;
  result:=result||jsonb_build_object('auditEventId',audit_id);
  insert into credit_internal.credit_command_receipts(key,student_id,actor_id,request,response) values(p_key,s.id,p_actor,request,result);
  return result;
end $$;

commit;
