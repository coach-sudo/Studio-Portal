begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(1);

do $$
declare
  studio uuid:=gen_random_uuid();
  coach uuid:=gen_random_uuid();
  other uuid:=gen_random_uuid();
  learner uuid:=gen_random_uuid();
  sibling uuid:=gen_random_uuid();
  service uuid:=gen_random_uuid();
  definition uuid:=gen_random_uuid();
  lot uuid;
  original timestamptz:=now()+interval '60 days';
  proposed timestamptz:=now()+interval '90 days';
  terms jsonb;
  result jsonb;
  review jsonb;
begin
  insert into auth.users(id,email) values(coach,coach||'@example.test'),(other,other||'@example.test');
  insert into public.studios(id,name,slug) values(studio,'Synthetic contextual studio',studio::text);
  insert into public.memberships(user_id,studio_id,role,display_name) values(coach,studio,'coach','Contextual coach');
  insert into public.students(id,studio_id,full_name)
    values(learner,studio,'Intended learner'),(sibling,studio,'Separate learner');
  insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,currency)
    values(service,studio,'private-session','Private session','private',60,6000,'USD');
  terms:=jsonb_build_object('id',definition,'name','Private three lessons','serviceId',service,'quantity',3,
    'amountMinor',16000,'expirationDays',60,'deliveryFormat','google_meet','saveTemplate',false);
  result:=public.create_contextual_package_option(coach,learner,studio,terms);
  if result->>'contextual_student_id' is distinct from learner::text or result->>'visibility' is distinct from 'private'
    or result->>'direct_purchase' is distinct from 'false' or result->>'price_minor' is distinct from '16000' then
    raise exception 'Private terms not correctly scoped';
  end if;
  perform public.create_contextual_package_option(coach,learner,studio,terms);
  begin
    perform public.review_package_invoice_coverage(sibling,studio,definition);
    raise exception 'Other learner received the private definition';
  exception when others then
    if sqlerrm<>'FORBIDDEN' then raise; end if;
  end;
  begin
    insert into public.packages(student_id,definition_id,name) values(sibling,definition,'Wrong learner');
    raise exception 'Other learner received a private package';
  exception when others then
    if sqlerrm<>'FORBIDDEN' then raise; end if;
  end;
  insert into public.packages(student_id,definition_id,name,expires_at,credit_quantity,currency)
    values(learner,definition,'Private three lessons',original,3,'USD') returning id into lot;
  insert into public.package_credit_entries(package_id,kind,quantity,reason)
    values(lot,'adjustment',3,'Synthetic courtesy');
  review:=public.review_package_expiration_extension(coach,learner,lot,proposed);
  begin
    perform public.extend_package_expiration(other,learner,lot,proposed,review->>'reviewKey','Synthetic extension','unauthorized-extension');
    raise exception 'Unauthorized identity changed expiration';
  exception when others then
    if sqlerrm<>'FORBIDDEN' then raise; end if;
  end;
  result:=public.extend_package_expiration(coach,learner,lot,proposed,review->>'reviewKey','Synthetic extension','authorized-extension');
  if result->>'auditEventId' is null
    or (select expires_at from public.packages where id=lot)<>proposed
    or (select original_expires_at from credit_internal.package_credit_terms where package_id=lot)<>original
    or public.package_credit_balance(lot)<>3
    or (select count(*) from public.package_credit_entries where package_id=lot)<>1 then
    raise exception 'Extending a package changed the original terms or issued credits';
  end if;
  if public.extend_package_expiration(coach,learner,lot,proposed,review->>'reviewKey','Synthetic extension','authorized-extension')
    ->>'duplicate' is distinct from 'true' then raise exception 'Extension replay was not recognized'; end if;
end $$;

select pass('Private option ownership, expiry review, historical terms, authorization and idempotency');
select * from finish();
rollback;
