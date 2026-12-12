-- The incident regression compares ordinary coverage and reviewed paid-package recovery.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(1);

do $$
declare
  studio uuid := gen_random_uuid();
  coach uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  learner uuid := gen_random_uuid();
  control uuid := gen_random_uuid();
  service uuid := gen_random_uuid();
  offer uuid := gen_random_uuid();
  history uuid := gen_random_uuid();
  legacy_lot uuid := gen_random_uuid();
  historical_debit uuid := gen_random_uuid();
  conflicting_lot uuid := gen_random_uuid();
  invoice uuid := gen_random_uuid();
  control_invoice uuid := gen_random_uuid();
  learner_lot uuid;
  control_lot uuid;
  elapsed uuid;
  completed uuid := gen_random_uuid();
  target uuid;
  recovery jsonb;
  request jsonb;
  finding jsonb;
  summary jsonb;
  coverage jsonb;
begin
  insert into auth.users(id,email) values
    (coach,coach||'@example.test'), (stranger,stranger||'@example.test');
  insert into public.studios(id,name,slug,settings)
    values(studio,'Synthetic paid-package recovery',studio::text,'{"currency":"USD"}');
  insert into public.memberships(user_id,studio_id,role,display_name)
    values(coach,studio,'coach','Synthetic coach');
  insert into public.students(id,studio_id,full_name) values
    (learner,studio,'Synthetic guarded learner'),(control,studio,'Synthetic clean learner');
  insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,currency)
    values(service,studio,'synthetic-coaching','Synthetic coaching','private',60,6000,'USD');
  insert into public.package_definitions(id,studio_id,name,session_count,session_duration_minutes,price_minor,
    currency,eligible_service_ids,expiration_days,active)
    values(offer,studio,'Buy 10 Get 1 Free',11,60,50000,'USD',array[service],180,true);
  insert into public.lessons(id,studio_id,student_id,service_id,topic,starts_at,ends_at,status,
    location_type,location_label,source_provider,price_minor,paid_minor,payment_status)
    values(history,studio,learner,service,'Historical lesson',now()-interval '80 days',now()-interval '80 days'+interval '1 hour',
      'completed','virtual','Synthetic','studio',6000,0,'untracked');
  insert into public.packages(id,student_id,name,auto_apply)
    values(legacy_lot,learner,'Studio lesson credits',true);
  insert into public.package_credit_entries(package_id,kind,quantity,reason)
    values(legacy_lot,'adjustment',6,'Synthetic historical grant');
  insert into public.package_credit_entries(id,package_id,lesson_id,kind,quantity,reason)
    values(historical_debit,legacy_lot,history,'adjustment',-8,'Synthetic historical adjustment');
  insert into public.student_credit_accounts(student_id,auto_apply)
    values(learner,null),(control,false)
    on conflict(student_id) do update set auto_apply=excluded.auto_apply;

  insert into public.lessons(studio_id,student_id,service_id,topic,starts_at,ends_at,status,
    location_type,location_label,source_provider,price_minor,paid_minor,payment_status)
    select studio,a.student,service,'Upcoming lesson '||n,now()+n*interval '3 days'+a.shift,
      now()+n*interval '3 days'+a.shift+interval '1 hour','scheduled','virtual','Synthetic','studio',6000,0,'due'
    from (values(learner,interval '0 days'),(control,interval '1 day')) a(student,shift) cross join generate_series(1,9) n;

  insert into public.studio_invoices(id,studio_id,student_id,number,status,currency,issue_date,due_date,branding,recipient,items,total_minor)
    select a.id,studio,a.student,'C2B-SYNTHETIC-'||left(a.id::text,8),'open','USD',current_date,current_date,'{}','{}',
      jsonb_build_array(jsonb_build_object('id','package','kind','package','description','Buy 10 Get 1 Free',
        'referenceId',offer,'quantity',1,'unitMinor',50000,'creditQuantity',11,'expirationDays',180,'lessonIds','[]'::jsonb)),50000
    from (values(invoice,learner),(control_invoice,control)) a(id,student);
  perform training_internal.settle_invoice(control_invoice,20000,'cash','c2b-control-partial:'||control_invoice,null,null);
  if (select items->0->>'packageId' from public.studio_invoices where id=control_invoice) is not null then
    raise exception 'Partial settlement issued a package';
  end if;
  perform training_internal.settle_invoice(control_invoice,30000,'cash','c2b-control-final:'||control_invoice,null,null);
  perform training_internal.settle_invoice(invoice,50000,'cash','c2b-guarded-full:'||invoice,null,null);
  perform training_internal.settle_invoice(invoice,50000,'cash','c2b-guarded-full:'||invoice,null,null);
  select (items->0->>'packageId')::uuid into learner_lot from public.studio_invoices where id=invoice;
  select (items->0->>'packageId')::uuid into control_lot from public.studio_invoices where id=control_invoice;
  if (select count(*) from public.invoice_settlements where invoice_id=invoice)<>1
  or (select count(*) from public.package_credit_entries where package_id=learner_lot and kind='purchase' and quantity=11)<>1
  or public.package_credit_balance(learner_lot)<>11
  or (select status from public.studio_invoices where id=invoice)<>'paid' then
    raise exception 'Invoice replay or the issued credit quantity changed';
  end if;

  summary:=public.student_credit_summary(learner);
  coverage:=credit_internal.package_credit_review(learner,legacy_lot);
  if summary->'needsReview' is distinct from 'true'::jsonb or summary->'autoApply' is distinct from 'null'::jsonb
  or not ((coverage->'issues') @> '["negative_ledger","duplicate_lesson_debit","eligibility_unverified"]'::jsonb)
  or credit_internal.package_credit_review(learner,learner_lot)->'issues' is distinct from '[]'::jsonb then
    raise exception 'Historical account causes or valid purchased package evidence are missing';
  end if;
  for target in select id from public.lessons where student_id=learner and status='scheduled' order by starts_at loop
    if credit_internal.evaluate_student_lesson_credit(learner,target,'manual','{}',learner_lot)->>'reasonCode'
      is distinct from 'reconciliation_required'
    or credit_internal.evaluate_student_lesson_credit(learner,target,'manual','{}',learner_lot,false)->>'reasonCode'
      is distinct from 'eligible'
    or credit_internal.evaluate_student_lesson_credit(learner,target,'automatic','{}',learner_lot,false)->>'reasonCode'
      is distinct from 'mixed_settings_review'
    or public.reserve_student_lesson_credit(target,learner,learner_lot,true) is not null then
      raise exception 'The guarded lesson could be changed or the distinct reasons were lost';
    end if;
  end loop;
  begin
    perform public.reconcile_student_credit_reservations(learner,(summary->>'version')::integer);
    raise exception 'Legacy reconciliation accepted ambiguous negative history';
  exception when others then
    if sqlerrm not like 'INVALID_TRANSITION: This legacy balance requires a ledger review.%' then raise; end if;
  end;
  begin
    perform credit_internal.correct_student_package_credit(learner,jsonb_build_object(
      'packageId',legacy_lot,'reviewedLot',coverage,'sourceEntryId',historical_debit,
      'operation','restore','reason','Synthetic legacy review'),coach,'c2b-restore:'||invoice,(summary->>'version')::integer);
    raise exception 'Historical multi-unit adjustment was restored';
  exception when others then
    if sqlerrm <> 'INVALID_TRANSITION: The lesson debit is ambiguous or already restored.' then raise; end if;
  end;

  begin
    perform public.command_student_credit_settings(learner,'package_review','{}',1,'c2b-unauthorized:'||invoice,stranger);
    raise exception 'Unrelated identity accessed the ledger';
  exception when others then
    if sqlerrm <> 'FORBIDDEN' then raise; end if;
  end;

  select id into target from public.lessons where student_id=learner and status='scheduled' order by starts_at limit 1;
  begin
    insert into public.studio_invoices(studio_id,student_id,number,status,currency,issue_date,due_date,branding,recipient,items,total_minor)
    values(studio,learner,'C2B-SYNTHETIC-EXACT-'||left(invoice::text,8),'open','USD',current_date,current_date,'{}','{}',
      jsonb_build_array(jsonb_build_object('id','service','kind','service','quantity',1,'unitMinor',6000,'lessonIds',jsonb_build_array(target))),6000);
    recovery:=credit_internal.preview_paid_package_recovery(learner,learner_lot);
    if (recovery->>'eligible')::integer is distinct from 8 or recovery->'lessons'->0->>'reason' is null then
      raise exception 'Issued lesson invoice did not exclude its lesson from recovery';
    end if;
    raise exception using errcode='P2201',message='End synthetic invoice conflict variant';
  exception when sqlstate 'P2201' then
    null;
  end;

  select id into elapsed from public.lessons where student_id=learner and status='scheduled'
    order by starts_at limit 1;
  update public.lessons set starts_at=now()-interval '2 hours',ends_at=now()-interval '1 hour' where id=elapsed;
  insert into public.lesson_participants (lesson_id,student_id,status,display_name,email)
    values(elapsed,learner,'confirmed','Synthetic guarded learner','synthetic-learner@example.test');
  insert into public.lessons(id,studio_id,student_id,service_id,topic,starts_at,ends_at,status,
    location_type,location_label,source_provider,price_minor,paid_minor,payment_status)
    values(completed,studio,learner,service,'Recorded completed lesson',now()-interval '2 days',
      now()-interval '2 days'+interval '1 hour','completed','virtual','Synthetic','studio',6000,0,'due');
  -- In isolation, explicitly choosing the completed lesson consumes a credit
  -- while preserving the recorded outcome. Roll back for the incident case.
  begin
    recovery:=credit_internal.preview_paid_package_recovery(learner,learner_lot);
    request:=jsonb_build_object('packageId',learner_lot,'reviewKey',recovery->>'reviewKey',
      'lessonIds',jsonb_build_array(completed),'retrospectiveLessonIds',jsonb_build_array(completed));
    recovery:=public.command_student_credit_settings(learner,'apply_paid_package_recovery',request,1,'c2b-completed:'||invoice,coach);
    if recovery->>'consumed' is distinct from '1' or recovery->>'reserved' is distinct from '0'
      or not exists(select 1 from public.package_credit_entries where lesson_id=completed and kind='consumption' and quantity=-1)
      or (select status from public.lessons where id=completed)<>'completed' then
      raise exception 'Completed retrospective coverage did not preserve the recorded outcome';
    end if;
    raise exception using errcode='P2201',message='End synthetic retrospective completion variant';
  exception when sqlstate 'P2201' then
    null;
  end;

  recovery:=public.command_student_credit_settings(learner,'preview_paid_package_recovery',jsonb_build_object('packageId',learner_lot),1,'not-used',coach);
  if (recovery->>'eligible')::integer is distinct from 10
    or not exists(select from jsonb_array_elements(recovery->'lessons') x
      where x->>'id'=elapsed::text and x->>'retrospective'='true' and x->>'status'='scheduled')
  then raise exception 'Paid lot preview failed %', recovery; end if;
  request:=jsonb_build_object('packageId',learner_lot,'reviewKey',recovery->>'reviewKey',
    'lessonIds',(select jsonb_agg(x->'id') from jsonb_array_elements(recovery->'lessons') x where x->>'id'<>completed::text));
  begin
    perform public.command_student_credit_settings(learner,'apply_paid_package_recovery',request,1,'c2b-unconfirmed:'||invoice,coach);
    raise exception 'An elapsed lesson was covered without explicit confirmation';
  exception when others then
    if sqlerrm <> 'VALIDATION_FAILED: Confirm each past lesson explicitly.' then raise; end if;
  end;
  request:=request||jsonb_build_object('retrospectiveLessonIds',jsonb_build_array(elapsed));
  begin
    update public.lessons set version=version+1 where id=(request->'lessonIds'->>0)::uuid;
    perform public.command_student_credit_settings(learner,'apply_paid_package_recovery',request,1,'c2b-stale:'||invoice,coach);
    raise exception 'Stale review was accepted';
  exception when others then
    if sqlerrm not like 'VERSION_CONFLICT:%' then raise; end if;
  end;
  begin
    perform public.command_student_credit_settings(learner,'apply_paid_package_recovery',request,1,'c2b-unauthorized-write:'||invoice,stranger);
    raise exception 'Unrelated identity reserved credits';
  exception when others then
    if sqlerrm <> 'FORBIDDEN' then raise; end if;
  end;
  recovery:=public.command_student_credit_settings(learner,'apply_paid_package_recovery',request,1,'c2b-recovery:'||invoice,coach);
  if (recovery->>'available')::integer is distinct from 2 or (recovery->>'reserved')::integer is distinct from 9 then
    raise exception 'Paid lot was not allocated exactly nine times';
  end if;
  if public.command_student_credit_settings(learner,'apply_paid_package_recovery',request,1,'c2b-recovery:'||invoice,coach)->>'duplicate' is distinct from 'true' then
    raise exception 'A replay returned no durable receipt';
  end if;
  if public.package_credit_balance(legacy_lot)<>-2 or not exists(select from public.package_credit_entries
    where id=historical_debit and quantity=-8) or (public.student_credit_summary(learner)->>'needsReview')::boolean is distinct from true
    or exists(select from public.lessons where student_id=learner and status='scheduled' and payment_status<>'paid_by_credit')
    or not exists(select from public.lessons where id=elapsed and status='scheduled' and payment_status='paid_by_credit')
    or not exists(select from public.lesson_participants where lesson_id=elapsed and student_id=learner and status='confirmed')
    or (select count(*) from public.package_credit_entries where package_id=learner_lot and kind='reservation')<>9
    or (select count(*) from public.invoice_settlements where invoice_id=invoice)<>1
  then raise exception 'Recovery changed historical evidence or did not cover the correct lessons'; end if;

  select id into target from public.lessons where student_id=control order by starts_at limit 1;
  update public.lessons set invoice_payment_pending=true where id=target;
  if credit_internal.evaluate_student_lesson_credit(control,target,'manual','{}',control_lot)->>'reasonCode'
    is distinct from 'payment_pending' then raise exception 'An in-flight lesson invoice did not hold coverage'; end if;
  update public.lessons set invoice_payment_pending=false where id=target;
  update public.packages set expires_at=(select starts_at from public.lessons where id=target) where id=control_lot;
  if credit_internal.evaluate_student_lesson_credit(control,target,'manual','{}',control_lot)->>'reasonCode'
    is distinct from 'expires_before_lesson' then raise exception 'Exact lesson expiry was not enforced'; end if;
  update public.packages set expires_at=now()+interval '180 days' where id=control_lot;

  for target in select id from public.lessons where student_id=control and status='scheduled' order by starts_at loop
    if public.reserve_student_lesson_credit(target,control,control_lot,true) is distinct from control_lot
    or public.reserve_student_lesson_credit(target,control,control_lot,true) is distinct from control_lot then
      raise exception 'Clean control failed canonical reservation or replay';
    end if;
  end loop;
  if public.package_credit_balance(control_lot)<>2
  or (select count(*) from public.package_credit_entries where package_id=control_lot and kind='reservation' and quantity=-1)<>9
  or exists(select 1 from public.lessons where student_id=control and payment_status<>'paid_by_credit')
  or (select count(*) from public.package_credit_entries where package_id=learner_lot and kind='purchase')<>1 then
    raise exception 'Control did not end with nine reservations, two available, and the guarded lot intact';
  end if;
  select x into finding from jsonb_array_elements(credit_internal.sync_reconciliation_cases(learner,legacy_lot,coach)) x
    where x->>'finding'='eligibility_unverified';
  perform public.command_student_credit_settings(learner,'case_decide',jsonb_build_object(
    'caseId',finding->>'id','status','dismissed','reason','Coach verified the historical adjustment was intentional'),
    (finding->>'version')::integer,'c2b-acknowledge:'||invoice,coach);
  select x into finding from jsonb_array_elements(credit_internal.sync_reconciliation_cases(learner,legacy_lot,coach)) x
    where x->>'finding'='eligibility_unverified';
  if finding->>'status' is distinct from 'dismissed' or public.package_credit_balance(legacy_lot)<>-2 then
    raise exception 'Acknowledgment did not persist or altered financial evidence';
  end if;
  insert into public.package_credit_entries(package_id,kind,quantity,reason)
    values(legacy_lot,'adjustment',1,'Synthetic changed evidence');
  select x into finding from jsonb_array_elements(credit_internal.sync_reconciliation_cases(learner,legacy_lot,coach)) x
    where x->>'finding'='eligibility_unverified';
  if finding->>'status' is distinct from 'reopened' then raise exception 'Changed evidence did not reopen its finding'; end if;

  select id into target from public.lessons where student_id=control order by starts_at limit 1;
  begin
    insert into public.packages(id,student_id,definition_id,name)
      values(conflicting_lot,control,offer,'Synthetic competing package');
    insert into public.package_credit_entries(package_id,kind,quantity,reason)
      values(conflicting_lot,'adjustment',1,'Synthetic competing credit');
    insert into public.package_credit_entries(package_id,lesson_id,kind,quantity,reason,covered_student_id)
      values(conflicting_lot,target,'reservation',-1,'Synthetic competing reservation',control);
    coverage:=credit_internal.evaluate_student_lesson_credit(control,target,'manual','{}',control_lot);
    if coverage->>'reasonCode' is distinct from 'reconciliation_required' or coverage->'existingReservation' is distinct from 'true'::jsonb then
      raise exception 'Competing reservations did not require review';
    end if;
    raise exception using errcode='P2201', message='End synthetic conflict variant';
  exception when sqlstate 'P2201' then
    null;
  end;
end $$;

select pass('Paid package recovery preserves historical evidence, reserves nine once, and leaves two available');
select * from finish();
rollback;
