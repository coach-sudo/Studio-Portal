begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(1);

do $$
declare
  studio uuid:=gen_random_uuid();
  coach uuid:=gen_random_uuid();
  student uuid:=gen_random_uuid();
  service uuid:=gen_random_uuid();
  offering uuid:=gen_random_uuid();
  invoice uuid:=gen_random_uuid();
  line uuid:=gen_random_uuid();
  selection jsonb;
  item jsonb;
  preview jsonb;
  lot uuid;
  added_lesson uuid;
  earlier_lesson uuid;
  legacy_lot uuid;
begin
  insert into auth.users(id,email) values(coach,coach||'@example.test');
  insert into public.studios(id,name,slug) values(studio,'Synthetic coverage studio',studio::text);
  insert into public.memberships(user_id,studio_id,role,display_name) values(coach,studio,'coach','Coverage coach');
  insert into public.students(id,studio_id,full_name) values(student,studio,'Synthetic package learner');
  insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,currency)
    values(service,studio,'coverage','Coverage service','private',60,6000,'USD');
  insert into public.package_definitions(id,studio_id,name,session_count,session_duration_minutes,price_minor,
    currency,eligible_service_ids,expiration_days,active)
    values(offering,studio,'Buy 10 Get 1 Free',11,60,50000,'USD',array[service],180,true);
  insert into public.lessons(studio_id,student_id,service_id,topic,starts_at,ends_at,status,
    location_type,location_label,source_provider,price_minor,paid_minor,payment_status)
    select studio,student,service,'Candidate '||n,now()+n*interval '1 day',
      now()+n*interval '1 day'+interval '1 hour','scheduled','virtual','Synthetic','studio',6000,0,'due'
    from generate_series(1,9) n;

  preview:=public.review_package_invoice_coverage(student,studio,offering);
  select jsonb_agg(jsonb_build_object('id',x->'id','version',x->'version')) into selection
    from jsonb_array_elements(preview->'lessons') x where x->>'reason' is null;
  if jsonb_array_length(selection) is distinct from 9 then raise exception 'Expected nine eligible selections'; end if;
  item:=jsonb_build_object('id',line,'kind','package','description','Buy 10 Get 1 Free',
    'referenceId',offering,'quantity',1,'unitMinor',50000,'creditQuantity',11,'expirationDays',180,'lessonIds','[]'::jsonb,
    'packageCoverage',jsonb_build_object('definitionVersion',preview->'definitionVersion','selected',selection,'excluded','[]'::jsonb));

  begin
    insert into public.studio_invoices(id,studio_id,student_id,number,status,currency,issue_date,due_date,branding,recipient,items,total_minor)
      values(invoice,studio,student,'E2E-C2B-EXISTING-'||invoice,'open','USD',current_date,current_date,'{}','{}',jsonb_build_array(item-'packageCoverage'),50000);
    preview:=public.review_existing_package_invoice(invoice,studio);
    if preview ? 'blocker' or preview->>'invoiceVersion'<>'1' then raise exception 'Existing invoice failed review'; end if;
    perform public.confirm_existing_package_invoice(invoice,studio,coach,1,item->'packageCoverage','existing:'||invoice);
    if public.confirm_existing_package_invoice(invoice,studio,coach,1,item->'packageCoverage','existing:'||invoice)->>'duplicate' is distinct from 'true'
      or (select count(*) from credit_internal.invoice_package_coverage where invoice_id=invoice and state='pending')<>9
      or exists(select from public.packages where student_id=student) then
      raise exception 'Existing invoice reconciliation failed or issued credits';
    end if;
    raise exception using errcode='P2202',message='Undo reviewed existing invoice scenario';
  exception when sqlstate 'P2202' then
    null;
  end;

  insert into public.studio_invoices(id,studio_id,student_id,number,status,currency,issue_date,due_date,branding,recipient,items,total_minor)
    values(invoice,studio,student,'E2E-C2B-'||invoice,'open','USD',current_date,current_date,'{}','{}',jsonb_build_array(item),50000);
  if (select count(*) from credit_internal.invoice_package_coverage where invoice_id=invoice and state='pending')<>9
    or (select count(*) from public.lessons where student_id=student and invoice_id=invoice and invoice_payment_pending)<>9
    or exists(select 1 from public.packages where student_id=student) then
    raise exception 'Pending coverage failed or created spendable credits';
  end if;
  if (select items->0 ? 'packageCoverage' from public.studio_invoices where id=invoice) then
    raise exception 'Issued invoice exposes the coach-only selection';
  end if;
  begin
    select id into earlier_lesson from public.lessons where student_id=student order by starts_at limit 1;
    update public.lessons set status='completed',version=version+1 where id=earlier_lesson;
    perform training_internal.settle_invoice(invoice,50000,'cash','earlier-paid:'||invoice,null,null);
    if (select state from credit_internal.invoice_package_coverage where invoice_id=invoice and lesson_id=earlier_lesson) is distinct from 'review' then
      raise exception 'Earlier lesson was not left to explicit review';
    end if;
    perform public.resolve_invoice_package_lesson(invoice,studio,coach,earlier_lesson,
      (select version from public.lessons where id=earlier_lesson),true,'Confirmed original coverage','earlier-consumed:'||invoice);
    if not exists(select from public.lessons where id=earlier_lesson and status='completed' and payment_status='paid_by_credit')
      or (select count(*) from public.package_credit_entries where lesson_id=earlier_lesson and kind='consumption' and quantity=-1)<>1 then
      raise exception 'Reviewed earlier coverage did not use exactly one credit while preserving the outcome';
    end if;
    raise exception using errcode='P2202',message='Undo isolated earlier lesson scenario';
  exception when sqlstate 'P2202' then
    null;
  end;
  begin
    select id into earlier_lesson from public.lessons where student_id=student order by starts_at limit 1;
    update public.lessons set starts_at=starts_at+interval '1 hour',ends_at=ends_at+interval '1 hour',
      version=version+1 where id=earlier_lesson;
    if not exists(select from credit_internal.invoice_package_coverage where invoice_id=invoice and lesson_id=earlier_lesson and state='pending')
      then raise exception 'An eligible reschedule detached coverage'; end if;
    update public.lessons set status='cancelled',version=version+1 where id=earlier_lesson;
    if not exists(select from public.lessons where id=earlier_lesson and status='cancelled' and invoice_id is null and not invoice_payment_pending)
      or not exists(select from credit_internal.invoice_package_coverage where invoice_id=invoice and lesson_id=earlier_lesson and state='released')
      or exists(select from public.package_credit_entries where lesson_id=earlier_lesson) then
      raise exception 'Cancellation did not release pending coverage cleanly';
    end if;
    raise exception using errcode='P2202',message='Undo isolated reschedule and cancellation scenario';
  exception when sqlstate 'P2202' then
    null;
  end;
  begin
    update public.lessons set paid_minor=6000, payment_status='paid' where student_id=student and invoice_id=invoice;
    raise exception 'An independent payment replaced pending coverage';
  exception when others then
    if sqlerrm not like 'INVALID_TRANSITION:%' then raise; end if;
  end;
  begin
    perform public.void_studio_invoice(invoice,1);
    if exists(select from public.lessons where student_id=student and (invoice_id is not null or invoice_payment_pending))
      or (select count(*) from credit_internal.invoice_package_coverage where invoice_id=invoice and state='released')<>9 then
      raise exception 'Voiding did not release pending coverage';
    end if;
    raise exception using errcode='P2202',message='Undo isolated void scenario';
  exception when sqlstate 'P2202' then
    null;
  end;
  begin
    insert into public.student_credit_accounts(student_id,auto_apply) values(student,true)
      on conflict(student_id) do update set auto_apply=true;
    insert into public.lessons(studio_id,student_id,service_id,topic,starts_at,ends_at,status,
      location_type,location_label,source_provider,price_minor,paid_minor,payment_status)
      values(studio,student,service,'Later booking',now()+interval '20 days',now()+interval '20 days 1 hour',
        'scheduled','virtual','Synthetic','studio',6000,0,'due') returning id into added_lesson;
    preview:=credit_internal.request_coverage(student);
    if preview#>>'{pendingPackageCoverage,attached}' is distinct from '1'
      or not exists(select from public.lessons where id=added_lesson and invoice_id=invoice and invoice_payment_pending)
      or exists(select from public.packages where student_id=student) then
      raise exception 'New lesson did not receive one pending unit without issuing a credit: %',preview;
    end if;
    raise exception using errcode='P2202',message='Undo isolated later booking scenario';
  exception when sqlstate 'P2202' then
    null;
  end;
  perform training_internal.settle_invoice(invoice,20000,'cash','partial:'||invoice,null,null);
  if exists(select 1 from public.packages where student_id=student) or
    (select count(*) from credit_internal.invoice_package_coverage where invoice_id=invoice and state='pending')<>9 then
    raise exception 'Partial payment changed the pending state';
  end if;
  perform training_internal.settle_invoice(invoice,30000,'cash','full:'||invoice,null,null);
  perform training_internal.settle_invoice(invoice,30000,'cash','full:'||invoice,null,null);
  select id into strict lot from public.packages where student_id=student;
  if public.package_credit_balance(lot)<>2
    or (select count(*) from public.package_credit_entries where package_id=lot and kind='purchase' and quantity=11)<>1
    or (select count(*) from public.package_credit_entries where package_id=lot and kind='reservation' and quantity=-1)<>9
    or (select count(*) from public.lessons where student_id=student and package_id=lot
      and payment_status='paid_by_credit' and not invoice_payment_pending)<>9
    or (select count(*) from public.invoice_settlements where invoice_id=invoice)<>2 then
    raise exception 'Settlement did not issue once and reserve nine with two remaining';
  end if;
  begin
    select id into earlier_lesson from public.lessons where student_id=student order by starts_at limit 1;
    perform public.command_cancel_lesson_credit(earlier_lesson,(select version from public.lessons where id=earlier_lesson),false);
    if public.package_credit_balance(lot)<>3
      or not exists(select from jsonb_array_elements(public.review_invoice_package_allocations(invoice,studio)) row
        where row->>'lessonId'=earlier_lesson::text and row->>'state'='released' and row->>'reason'='credit_released') then
      raise exception 'Invoice review did not reflect a released settled reservation';
    end if;
    raise exception using errcode='P2202',message='Undo isolated settled cancellation scenario';
  exception when sqlstate 'P2202' then
    null;
  end;
  insert into public.packages(student_id,name,auto_apply) values(student,'Legacy adjustment lot',true) returning id into legacy_lot;
  insert into public.package_credit_entries(package_id,kind,quantity,reason)
    values(legacy_lot,'adjustment',-2,'Intentional historical adjustment');
  insert into public.lessons(studio_id,student_id,service_id,topic,starts_at,ends_at,status,
    location_type,location_label,source_provider,price_minor,paid_minor,payment_status)
    values(studio,student,service,'Booking after settlement',now()+interval '30 days',now()+interval '30 days 1 hour',
      'scheduled','virtual','Synthetic','studio',6000,0,'due') returning id into added_lesson;
  preview:=public.set_student_credit_auto(student,true,coalesce((public.student_credit_summary(student)->>'version')::integer,1));
  if preview->>'applied' is distinct from '1' or public.package_credit_balance(lot)<>1
    or public.package_credit_balance(legacy_lot)<>-2
    or not exists(select from public.lessons where id=added_lesson and package_id=lot and payment_status='paid_by_credit') then
    raise exception 'Independent paid lot was not used safely after settlement: %',preview;
  end if;
end $$;

select pass('Nine pending lessons convert to a single issuance and nine reservations after full settlement');
select * from finish();
rollback;
