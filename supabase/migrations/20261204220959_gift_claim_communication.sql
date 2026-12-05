alter table credit_internal.gift_certificates
  add column approved_contact jsonb,
  add column issued_contact jsonb,
  add column verification_receipt_hash text,
  add column verification_receipt_until timestamptz,
  add column gift_mail jsonb not null default '{}';

create unique index gift_verification_receipt_idx
  on credit_internal.gift_certificates(verification_receipt_hash)
  where verification_receipt_hash is not null;

-- One locked gift row serializes address changes, approval, and delivery attempts.
-- Only the server can call this RPC. It stores neither mail content nor raw links.
create function public.gift_followup(p_action text, p jsonb, p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  g credit_internal.gift_certificates;
  session_row credit_internal.gift_claim_sessions;
  previous jsonb;
  contact jsonb;
  attempt jsonb;
  current_status text;
  kind text:=p->>'kind';
  v_id uuid:=(p->>'id')::uuid;
  is_coach boolean:=false;
  v_student uuid:=(p->>'studentId')::uuid;
  eligible uuid[];
begin
  if p_action='create_named' then
    previous:=public.gift_manage_command('create',p,p_actor);
    if not coalesce((previous->>'replayed')::boolean,false) then
      update credit_internal.gift_certificates set issued_contact=jsonb_build_object(
        'email',p->>'recipientEmail','name',p->>'intendedActor','mode','recipient')
      where gift_certificates.id=(previous->>'id')::uuid;
    end if;
    return previous;
  end if;
  if p_action='verify' then
    select * into g from credit_internal.gift_certificates
    where (state='claim_pending' and verification_hash=p->>'sourceHash' and verification_until>now())
       or (state in ('claim_pending','redeemed') and verification_receipt_hash=p->>'sourceHash' and verification_receipt_until>now())
    for update;
    if not found then return null; end if;
    if g.verification_hash=p->>'sourceHash' and g.verified_at is null then
      update credit_internal.gift_certificates
      set verified_at=now(), verification_receipt_hash=verification_hash,
          verification_receipt_until=verification_until, verification_hash=null, verification_until=null
      where gift_certificates.id=g.id returning * into g;
      perform credit_internal.gift_audit(g,'email_verified',null);
    end if;
    return credit_internal.gift_card(g)||jsonb_build_object('state',
      case when g.state='redeemed' then 'redeemed' else 'verified' end,
      'email',coalesce(g.approved_contact,g.claim)->>'email');
  end if;

  if v_id is not null then
    select * into g from credit_internal.gift_certificates where gift_certificates.id=v_id for update;
    if not found then raise exception 'FORBIDDEN'; end if;
    select exists(select 1 from public.memberships m where m.studio_id=g.studio_id and m.role='coach' and m.user_id=p_actor)
      into is_coach;
    if not is_coach then raise exception 'FORBIDDEN'; end if;
  else
    -- Follow-ups from the browser require the exact session that submitted this claim.
    select cs.* into session_row from credit_internal.gift_claim_sessions cs
      where cs.token_hash=p->>'sessionHash' and cs.expires_at>now() and cs.result=case when kind='transfer' then 'transfer_pending' else 'claim_pending' end;
    if not found then return null; end if;
    select * into g from credit_internal.gift_certificates where gift_certificates.id=session_row.gift_id for update;
    if g.state<>(case when kind='transfer' then 'transfer_pending' else 'claim_pending' end) or not exists (
      select 1 from credit_internal.gift_claim_sessions cs where cs.token_hash=session_row.token_hash and cs.expires_at>now()
    ) then return null; end if;
  end if;

  if p_action='claim_status' then
    return jsonb_build_object('state',g.state,'email',g.claim->>'email','verified',g.verified_at is not null);
  end if;
  if p_action='review' and is_coach then
    select array_agg(s.id) into eligible
    from public.students s
    where s.studio_id=g.studio_id and s.deleted_at is null and s.portal_enabled
      and ((g.claim->>'mode'='self' and not s.is_minor and lower(s.email)=g.claim->>'email'
        and exists(select 1 from auth.users u where u.id=s.user_id and u.email_confirmed_at is not null
          and lower(u.email)=g.claim->>'email' and (g.verified_user is null or g.verified_user=u.id)))
      or (g.claim->>'mode'='guardian' and s.is_minor and g.claim->>'consent'='true'
        and lower(trim(s.full_name))=lower(trim(g.claim->>'actor'))
        and exists(select 1 from public.student_relationships r join auth.users u on u.id=r.user_id
          where r.student_id=s.id and r.relationship='guardian' and r.can_manage_lessons
          and u.email_confirmed_at is not null and lower(u.email)=g.claim->>'email'
          and (g.verified_user is null or g.verified_user=u.id))));
    return jsonb_build_object('eligibleStudents',coalesce(to_jsonb(eligible),'[]'),
      'mail',g.gift_mail,'approvedEmail',g.approved_contact->>'email',
      'issuedEmail',g.issued_contact->>'email','studioId',g.studio_id);
  end if;

  if p_action='approve' and is_coach then
    contact:=g.claim;
    previous:=public.gift_manage_command('approve',p,p_actor);
    if not coalesce((previous->>'replayed')::boolean,false) then
      update credit_internal.gift_certificates set approved_contact=jsonb_build_object(
        'email',contact->>'email','name',contact->>'name','mode',contact->>'mode','actor',contact->>'actor')
      where gift_certificates.id=g.id;
    end if;
    return previous;
  end if;

  if p_action='correct' then
    if g.state<>'claim_pending' or g.verified_at is not null then raise exception 'REVIEW_REQUIRED'; end if;
    if g.claim->>'email'=p->>'email' then return jsonb_build_object('state','claim_pending','email',g.claim->>'email'); end if;
    if g.gift_mail#>>'{verification,status}'='sending'
        and (g.gift_mail#>>'{verification,at}')::timestamptz > now()-interval '2 minutes' then
      raise exception 'MAIL_COOLDOWN';
    end if;
    update credit_internal.gift_certificates
      set claim=jsonb_set(claim,'{email}',to_jsonb(p->>'email')),verification_hash=null,verification_until=null,
          verification_receipt_hash=null,verification_receipt_until=null,
          gift_mail=case when gift_mail ? 'verification' then
            jsonb_set(gift_mail,'{verification,status}','"superseded"') else gift_mail end
      where gift_certificates.id=g.id returning * into g;
    if not is_coach then
      update credit_internal.gift_claim_sessions
        set expires_at=now()+interval '20 minutes'
        where token_hash=session_row.token_hash;
    end if;
    perform credit_internal.gift_audit(g,'email_corrected',p_actor);
    return jsonb_build_object('state','claim_pending','email',g.claim->>'email');
  end if;

  if kind not in ('verification','approval','transfer','certificate') or kind is null then raise exception 'VALIDATION_FAILED'; end if;
  previous:=g.gift_mail->kind;
  if p_action='finish_delivery' then
    if previous->>'attempt'=p->>'attempt' and previous->>'status'='sending'
       and p->>'status' in ('accepted','failed','uncertain') then
      update credit_internal.gift_certificates
        set gift_mail=jsonb_set(gift_mail,array[kind],previous||jsonb_build_object('status',p->>'status'))
        where gift_certificates.id=g.id;
      perform credit_internal.gift_audit(g,kind||'_mail_'||(p->>'status'),p_actor);
    end if;
    return '{}'::jsonb;
  end if;
  if p_action<>'start_delivery' then raise exception 'VALIDATION_FAILED'; end if;

  if kind='verification' then
    if g.state<>'claim_pending' or g.verified_at is not null then
      return jsonb_build_object('state','verified');
    end if;
    contact:=g.claim;
  elsif kind='certificate' then
    if not is_coach or g.state<>'issued' or g.issued_contact is null
        or g.code_hash is distinct from p->>'tokenHash' then return null; end if;
    contact:=g.issued_contact;
  elsif kind='transfer' then
    if g.state<>'transfer_pending' or g.transfer_hash is distinct from (p->>'tokenHash')
        or g.transfer_contact->>'recipientEmail' is null then return null; end if;
    contact:=jsonb_build_object('email',g.transfer_contact->>'recipientEmail',
      'name',g.transfer_contact->>'actor','mode','transfer','message',
      'From '||(g.transfer_contact->>'name')||coalesce(': '||nullif(g.transfer_contact->>'message',''),''));
  else
    if not is_coach or g.state<>'redeemed' or g.package_id is null or g.approved_contact is null then
      raise exception 'REVIEW_REQUIRED';
    end if;
    contact:=g.approved_contact;
    if not exists (
      select 1 from public.packages lot join public.students s on s.id=lot.student_id
      join auth.users u on u.email_confirmed_at is not null and lower(u.email)=contact->>'email'
      where lot.id=g.package_id and s.studio_id=g.studio_id and s.deleted_at is null and s.portal_enabled
        and ((contact->>'mode'='self' and not s.is_minor and s.user_id=u.id)
          or (contact->>'mode'='guardian' and s.is_minor and exists(
            select 1 from public.student_relationships r where r.student_id=s.id and r.user_id=u.id
              and r.relationship='guardian' and r.can_manage_lessons)))
    ) then raise exception 'REVIEW_REQUIRED'; end if;
  end if;

  current_status:=previous->>'status';
  if not coalesce((p->>'resend')::boolean,false) and current_status is not null then
    return jsonb_build_object('status',current_status);
  end if;
  if (previous->>'at')::timestamptz > now()-interval '2 minutes' then
    return jsonb_build_object('status',current_status,'retryAfter',120);
  end if;
  attempt:=jsonb_build_object('at',now(),'attempt',p->>'attempt','status','sending');
  update credit_internal.gift_certificates set gift_mail=jsonb_set(gift_mail,array[kind],attempt),
      verification_hash=case when kind='verification' then p->>'tokenHash' else verification_hash end,
      verification_until=case when kind='verification' then now()+interval '2 days' else verification_until end
    where gift_certificates.id=g.id;
  return credit_internal.gift_card(g)||jsonb_build_object('id',g.id,'studioId',g.studio_id,
    'contact',contact,'send',true,'packageId',g.package_id,'studentId',(select x.student_id from public.packages x where x.id=g.package_id),
    'serviceSlug',(select b.slug from public.booking_services b where b.id=g.service_id));
end $$;

revoke all on function public.gift_followup(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.gift_followup(text,jsonb,uuid) to service_role;
create function credit_internal.reset_gift_communication()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.state in ('issued','revoked') and old.state is distinct from new.state then
    new.verification_receipt_hash:=null;
    new.verification_receipt_until:=null;
    new.approved_contact:=null;
    new.gift_mail:='{}';
  elsif new.state='issued' and old.code_hash is distinct from new.code_hash then
    new.gift_mail:=new.gift_mail-'certificate';
  end if;
  return new;
end $$;
create trigger reset_gift_communication before update on credit_internal.gift_certificates
for each row execute function credit_internal.reset_gift_communication();
