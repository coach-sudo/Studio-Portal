begin;

-- Existing rates retain their date windows and precedence. Only authorized callers choose the quote instant.
create function workspace_internal.student_rate_at(p_studio uuid,p_student uuid,p_service uuid,p_at timestamptz)
returns public.student_pricing_rules language sql stable set search_path='' as $$
  select r from public.student_pricing_rules r
  join public.students s on s.id=r.student_id and s.studio_id=r.studio_id
  where r.studio_id=p_studio and r.student_id=p_student and r.service_id=p_service
    and s.deleted_at is null and s.special_pricing_enabled and r.active
    and r.starts_at<=p_at and (r.ends_at is null or r.ends_at>=p_at)
  order by r.updated_at desc,r.id limit 1
$$;
revoke all on function workspace_internal.student_rate_at(uuid,uuid,uuid,timestamptz)
  from public,anon,authenticated,service_role;

create function public.read_student_lesson_rate(p_studio uuid,p_student uuid,p_service uuid,p_at timestamptz)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when r.id is not null then jsonb_build_object(
    'id',r.id,'price_minor',r.price_minor,'deposit_minor',r.deposit_minor,
    'location_price_adjustments',r.location_price_adjustments) end
  from workspace_internal.student_rate_at(p_studio,p_student,p_service,p_at) r
$$;
revoke all on function public.read_student_lesson_rate(uuid,uuid,uuid,timestamptz)
  from public,anon,authenticated;
grant execute on function public.read_student_lesson_rate(uuid,uuid,uuid,timestamptz) to service_role;

create function public.review_lesson_rate_dates(p_studio uuid,p_student uuid,p_service uuid,p_dates timestamptz[])
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('at',d.instant,
    'rate',public.read_student_lesson_rate(p_studio,p_student,p_service,d.instant))
      order by d.ordinal),'[]')
  from unnest(p_dates) with ordinality as d(instant,ordinal)
  where cardinality(p_dates) between 1 and 52
$$;
revoke all on function public.review_lesson_rate_dates(uuid,uuid,uuid,timestamptz[])
  from public,anon,authenticated;
grant execute on function public.review_lesson_rate_dates(uuid,uuid,uuid,timestamptz[]) to service_role;

create function public.save_student_rate_arrangement(
  p_studio uuid,p_student uuid,p_service uuid,p_actor uuid,p_version integer,
  p_value jsonb,p_key text,p_rule uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  old_rate public.student_pricing_rules;
  saved public.student_pricing_rules;
  svc public.booking_services;
  start_at timestamptz:=coalesce((p_value->>'startsAt')::timestamptz,now());
  end_at timestamptz:=(p_value->>'endsAt')::timestamptz;
  end_only boolean:=coalesce((p_value->>'endOnly')::boolean,false);
  price bigint:=(p_value->>'priceMinor')::bigint;
  deposit bigint:=(p_value->>'depositMinor')::bigint;
  adjustments jsonb:=coalesce(p_value->'locationPriceAdjustments','{}');
  prior public.audit_events;
  predecessor public.student_pricing_rules;
  replaced jsonb;
  prior_reason text;
  private_reason text;
  audit_id uuid;
  command_hash text:=md5(jsonb_build_array(p_student,p_service,p_rule,p_version,p_value)::text);
begin
  if not exists(select from public.memberships where user_id=p_actor and studio_id=p_studio and role='coach')
    then raise exception 'FORBIDDEN'; end if;
  perform 1 from public.students
    where id=p_student and studio_id=p_studio and deleted_at is null for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  select * into svc from public.booking_services where id=p_service and studio_id=p_studio for share;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_key is null or char_length(p_key) not between 3 and 160
    then raise exception 'VALIDATION_FAILED: Missing pricing review reference.'; end if;
  select * into prior from public.audit_events
    where studio_id=p_studio and action='student_pricing.arrangement_saved' and correlation_id=p_key;
  if found then
    if prior.actor_id<>p_actor or prior.after_state->>'commandHash' is distinct from command_hash
      then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return jsonb_build_object('rule',prior.after_state->'rule','auditEventId',prior.id);
  end if;
  select * into old_rate from public.student_pricing_rules where id=p_rule and student_id=p_student
    and service_id=p_service and studio_id=p_studio and active for update;
  if (p_rule is not null and not found) or coalesce(old_rate.version,0)<>p_version
    then raise exception 'VERSION_CONFLICT: Refresh the student rate before saving.'; end if;
  if old_rate.id is not null and old_rate.starts_at>now() then
    select a.after_state->'replaced' into replaced from public.audit_events a
      where a.studio_id=p_studio and a.entity_id=old_rate.id
        and a.action='student_pricing.arrangement_saved'
        and a.after_state->'replaced'->>'id' is not null
      order by a.created_at desc,a.id limit 1;
  end if;
  if end_only then
    if old_rate.id is null or (old_rate.ends_at is not null and old_rate.ends_at<now())
      then raise exception 'INVALID_TRANSITION: Only an active or scheduled arrangement can be ended.'; end if;
    if old_rate.starts_at>now() then
      if replaced is not null then
        select * into predecessor from public.student_pricing_rules where id=(replaced->>'id')::uuid
          and studio_id=p_studio and student_id=p_student and service_id=p_service for update;
        if not found or not predecessor.active or predecessor.ends_at is distinct from old_rate.starts_at-interval '1 microsecond'
          or predecessor.version is distinct from (replaced->>'version')::integer+1 then
          raise exception 'VERSION_CONFLICT: Review the previous arrangement before ending this scheduled rate.';
        end if;
      end if;
      update public.student_pricing_rules set active=false,version=version+1,updated_at=now()
        where id=old_rate.id returning * into saved;
      if predecessor.id is not null then
        if exists(select from public.student_pricing_rules r where r.studio_id=p_studio and r.student_id=p_student
          and r.service_id=p_service and r.active and r.id<>predecessor.id
          and tstzrange(r.starts_at,r.ends_at,'[]') && tstzrange(old_rate.starts_at,(replaced->>'ends_at')::timestamptz,'[]'))
          then raise exception 'VERSION_CONFLICT: Another rate uses the previous arrangement’s dates.'; end if;
        update public.student_pricing_rules set ends_at=(replaced->>'ends_at')::timestamptz,
          version=version+1,updated_at=now() where id=predecessor.id;
      end if;
    else
      update public.student_pricing_rules set ends_at=now(),version=version+1,updated_at=now()
        where id=old_rate.id returning * into saved;
    end if;
  else
    if not isfinite(start_at) or start_at<now()-interval '1 minute'
      or (end_at is not null and (not isfinite(end_at) or end_at<=start_at))
      or price is null or price not between 0 and 100000000
      or (deposit is not null and deposit not between 0 and 100000000)
      or jsonb_typeof(adjustments)<>'object'
      or exists(select 1 from jsonb_each_text(adjustments) a where not a.key=any(svc.location_options)
        or a.value is null or a.value !~ '^-?[0-9]{1,9}$')
      or length(coalesce(p_value->>'reason',''))>1000
      then raise exception 'VALIDATION_FAILED: Review the future dates and amounts.'; end if;
    start_at:=greatest(start_at,now());
    if end_at is not null and end_at<=start_at then raise exception 'VALIDATION_FAILED: End must follow start.'; end if;
    if exists(select from public.student_pricing_rules where studio_id=p_studio and student_id=p_student
      and service_id=p_service and active and id is distinct from old_rate.id
      and tstzrange(starts_at,ends_at,'[]') && tstzrange(start_at,end_at,'[]'))
      then raise exception 'VERSION_CONFLICT: Another rate covers those dates.'; end if;
    select reason into prior_reason from private.student_rate_reasons where rule_id=old_rate.id;
    private_reason:=coalesce(p_value->>'reason',prior_reason,'');
    if old_rate.id is not null and old_rate.starts_at>now() then
      if replaced is not null and old_rate.starts_at<>start_at then
        raise exception 'INVALID_TRANSITION: End this scheduled change and choose a new start.';
      end if;
      update public.student_pricing_rules set price_minor=price,deposit_minor=deposit,
        location_price_adjustments=adjustments,starts_at=start_at,ends_at=end_at,
        reason=private_reason,version=version+1,updated_at=now()
        where id=old_rate.id returning * into saved;
    else
      if old_rate.id is not null and (old_rate.ends_at is null or old_rate.ends_at>=start_at) then
        if old_rate.starts_at>=start_at-interval '1 microsecond'
          then raise exception 'VERSION_CONFLICT: Refresh the rate and choose a later start.'; end if;
        replaced:=to_jsonb(old_rate)-'reason';
        update public.student_pricing_rules set ends_at=start_at-interval '1 microsecond',
          version=version+1,updated_at=now() where id=old_rate.id;
      end if;
      insert into public.student_pricing_rules(studio_id,student_id,service_id,price_minor,deposit_minor,
        location_price_adjustments,starts_at,ends_at,reason)
        values(p_studio,p_student,p_service,price,deposit,adjustments,start_at,end_at,private_reason)
        returning * into saved;
    end if;
  end if;
  insert into public.audit_events(studio_id,actor_id,action,entity_type,entity_id,reason,correlation_id,source,before_state,after_state)
    values(p_studio,p_actor,'student_pricing.arrangement_saved','student_pricing_rule',saved.id,
      'Coach reviewed prospective pricing',p_key,'coach_portal',to_jsonb(old_rate)-'reason',
      jsonb_build_object('rule',to_jsonb(saved)-'reason','commandHash',command_hash,'replaced',replaced)) returning id into audit_id;
  return jsonb_build_object('rule',to_jsonb(saved)-'reason','auditEventId',audit_id);
end $$;
revoke all on function public.save_student_rate_arrangement(uuid,uuid,uuid,uuid,integer,jsonb,text,uuid)
  from public,anon,authenticated;
grant execute on function public.save_student_rate_arrangement(uuid,uuid,uuid,uuid,integer,jsonb,text,uuid)
  to service_role;


create or replace function workspace_internal.create_manual_booking_occurrence(studio uuid, actor uuid,p_key text,p_value jsonb,p_external_status text,p_series uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare student public.students; svc public.booking_services; pricing public.student_pricing_rules;
 b public.bookings; l public.lessons; audit_id uuid; result jsonb;
 starts timestamptz:=(p_value->>'starts_at')::timestamptz; ends timestamptz; tz text; meeting text; token text;
 total bigint; paid bigint; upcharge bigint; coverage jsonb; reason text;
 historical boolean; outcome text:='scheduled'; treatment text;
begin
 select * into student from public.students where id=(p_value->>'student_id')::uuid and studio_id=studio and deleted_at is null for update;
 if not found then raise exception 'VALIDATION_FAILED: Student is unavailable.'; end if;
 select * into svc from public.booking_services where id=(p_value->>'service_id')::uuid and studio_id=studio for share;
 if not found then raise exception 'VALIDATION_FAILED: Choose a studio service.'; end if;
 ends:=starts+make_interval(mins=>svc.duration_minutes);
 meeting:=coalesce(nullif(p_value->>'location',''),svc.default_location);
 select coalesce(nullif(p_value->>'timezone',''),nullif(s.timezone,'')) into tz from public.studios s where id=studio;
 if starts is null or p_value->>'starts_at' !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' or not isfinite(starts) or not isfinite(ends) or ends<=starts or not meeting=any(svc.location_options) or tz is null or not exists(select 1 from pg_timezone_names where name=tz) then raise exception 'VALIDATION_FAILED: Choose a valid time, timezone and meeting format.'; end if;
 historical:=starts<=now();
 if historical then
  if not coalesce((p_value->>'historical')::boolean,false) then raise exception 'VALIDATION_FAILED: Choose Record Past Lesson.'; end if;
  outcome:=coalesce(p_value->>'historical_outcome','scheduled');
  treatment:=coalesce(p_value->>'historical_financial','record_only');
  if outcome not in ('scheduled','completed','cancelled','no_show') or treatment not in ('record_only','amount_due','payment_received') then raise exception 'VALIDATION_FAILED'; end if;
  if outcome in ('completed','no_show') and not coalesce((p_value->>'attendance_confirmed')::boolean,false) then raise exception 'VALIDATION_FAILED: Explicit coach outcome confirmation is required.'; end if;
 elsif coalesce((p_value->>'historical')::boolean,false) then raise exception 'VALIDATION_FAILED: Choose a past time for historical recording.';
 end if;
 if historical and exists(select 1 from public.lessons where studio_id=studio and student_id=student.id and starts_at=starts and ends_at=ends) then raise exception 'REVIEW_REQUIRED: An existing lesson matches this historical occurrence. Open it for review instead of creating a duplicate.'; end if;
 if p_external_status not in ('checked','not_configured','overridden','not_checked') then raise exception 'VALIDATION_FAILED'; end if;
 if exists(select 1 from public.lessons where studio_id=studio and status in ('draft','scheduled') and starts_at<ends and ends_at>starts) then raise exception 'SLOT_UNAVAILABLE: Studio lessons cannot overlap.'; end if;
 select * into pricing from workspace_internal.student_rate_at(studio,student.id,svc.id,starts);
 upcharge:=coalesce((pricing.location_price_adjustments->>meeting)::bigint,(svc.location_price_adjustments->>meeting)::bigint,0);
 total:=case when historical and treatment='record_only' then 0 else coalesce((p_value->>'price_minor')::bigint,coalesce(pricing.price_minor,svc.price_minor)+upcharge) end;
 if total is null or total<0 then raise exception 'VALIDATION_FAILED: Choose a nonnegative whole-minor-unit price.'; end if;
 paid:=case when (historical and treatment='payment_received') or (not historical and coalesce((p_value->>'mark_paid')::boolean,false)) then total else 0 end;
 reason:=coalesce(nullif(trim(p_value->>'reason'),''),'Coach created a manual booking');
 token:=encode(extensions.gen_random_bytes(32),'hex');
 insert into public.bookings(studio_id,reference,service_id,student_id,guest_name,guest_email,guardian_name,guardian_email,for_minor,starts_at,ends_at,timezone,location,status,payment_policy,payment_status,total_minor,paid_minor,currency,policy_snapshot,pricing_snapshot,admin_override,manage_token_hash)
 values(studio,'SS-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16)),svc.id,student.id,student.full_name,coalesce(student.email,student.guardian_email,''),student.guardian_name,student.guardian_email,student.is_minor,
 starts,ends,tz,meeting,case when outcome='cancelled' then 'cancelled' when outcome in ('completed','no_show') then 'completed' else 'confirmed' end,'pay_later',case when total=0 then 'not_required' else 'due' end,total,0,svc.currency,svc.policy||jsonb_build_object('policyVersion',svc.policy_version),
 jsonb_build_object('basePriceMinor',svc.price_minor,'locationUpchargeMinor',upcharge,'unitPriceMinor',total,'studentPricingRuleId',pricing.id,'adminOverride',true),
 jsonb_build_object('schedule',true,'price',p_value?'price_minor','createdByCoach',true,'externalCalendarCheck',p_external_status),encode(extensions.digest(token,'sha256'),'hex')) returning * into b;
 insert into public.lessons(studio_id,student_id,topic,starts_at,ends_at,status,location_type,location_label,service_id,meeting_provider,capacity,source_provider,series_id)
 values(studio,student.id,svc.name,starts,ends,outcome::public.lesson_status,case when meeting='in_person' then 'in_person' else 'virtual' end,
 case when meeting='in_person' then coalesce(nullif(p_value->>'location_label',''),'Location to be confirmed') else 'Google Meet pending' end,svc.id,meeting,1,'studio',p_series) returning * into l;
 insert into public.lesson_participants(lesson_id,booking_id,student_id,display_name,email,status)
 values(l.id,b.id,student.id,student.full_name,coalesce(student.email,student.guardian_email,''),case when outcome='completed' then 'attended' when outcome='no_show' then 'no_show' when outcome='cancelled' then 'cancelled' else 'confirmed' end);
 if paid>0 then
  insert into public.payment_entries(student_id,kind,amount_minor,currency,external_reference,reason) values(student.id,'payment',paid,svc.currency,'manual:'||b.id::text,reason);
  update public.bookings set paid_minor=paid,payment_status='paid' where id=b.id returning * into b;
 end if;
 -- Coverage sees the linked booking's committed-within-command financial state.
 if historical then coverage:=jsonb_build_object('historical',true,'automaticCoverage',false); else coverage:=public.reserve_student_upcoming_credits(student.id); end if;
 if starts>now() then
  insert into public.calendar_projections(lesson_id,status) values(l.id,'queued');
  insert into workspace_internal.manual_booking_effects(booking_id,lesson_id,manage_token) values(b.id,l.id,token);
 end if;
 insert into public.audit_events(studio_id,actor_id,entity_type,entity_id,action,reason,correlation_id,source,after_state)
 values(studio,actor,'booking',b.id,'booking.created_by_coach',reason,p_key,'booking_admin',jsonb_build_object('booking',to_jsonb(b)-'manage_token_hash','lessonId',l.id,'externalCalendarCheck',p_external_status,'historical',historical,'historicalOutcome',outcome,'financialTreatment',treatment,'attendanceConfirmed',coalesce((p_value->>'attendance_confirmed')::boolean,false),'recordedAt',b.created_at)) returning id into audit_id;
 result:=jsonb_build_object('resource',to_jsonb(b)-'manage_token_hash','lessonId',l.id,'auditEventId',audit_id,'creditCoverage',coverage,'manageUrl','/booking/'||token,'sideEffects',case when starts>now() then 'pending' else 'suppressed_historical' end);
 return result;
end $$;
commit;
