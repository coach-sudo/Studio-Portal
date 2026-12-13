begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(1);
do $$
declare
 studio uuid:=gen_random_uuid(); coach uuid:=gen_random_uuid(); payer uuid:=gen_random_uuid();
 student uuid:=gen_random_uuid(); service uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); item jsonb; changes jsonb; prior jsonb;
begin
 insert into auth.users(id,email) select u,u||'@example.test' from unnest(array[coach,payer,stranger]) u;
 insert into public.studios(id,name,slug) values(studio,'Synthetic review studio',studio::text);
 insert into public.memberships(user_id,studio_id,role,display_name) values(coach,studio,'coach','Coach');
 insert into public.students(id,studio_id,user_id,full_name,email,is_minor,portal_enabled)
 values(student,studio,payer,'Synthetic payer',payer||'@example.test',false,true);
 insert into public.booking_services(id,studio_id,slug,name,category,duration_minutes,price_minor,currency)
 values(service,studio,'sides','Sides','private',60,6000,'USD');
 perform set_config('request.jwt.claim.sub',payer::text,true);
 perform public.payer_billing_details(student,'{"name":"Example One","address":"10 Test Street","version":0}');
 begin
  perform public.payer_billing_details(student,'{"name":"Wrong","address":"","version":0}');
  raise exception 'stale edit accepted';
 exception when others then if sqlerrm<>'VERSION_CONFLICT' then raise; end if;end;
 item:=jsonb_build_object('referenceId',service,'quantity',1,'description','Sides','unitMinor',6000,'startsOn',current_date,'endsOn',current_date);
 insert into public.studio_invoices(id,studio_id,student_id,number,status,currency,issue_date,due_date,branding,recipient,items,total_minor)
 values(inv,studio,student,'E2E-SHD','open','USD',current_date,current_date+10,'{}','{"name":"Original payer"}',
 jsonb_build_array(item||jsonb_build_object('id',gen_random_uuid(),'kind','service','lessonIds','[]'::jsonb,'paidMinor',0,'creditMinor',0)),6000);
 perform public.payer_billing_details(student,'{"name":"Example Two","address":"","version":1}');
 if public.invoice_billing_details(inv)->>'name' is distinct from 'Example One' then raise exception 'snapshot lost';end if;
 changes:=jsonb_build_object('billTo','Example One','due',current_date+15,'reason','Correct service amount','introduction','Hello','notes','','footer','','items',jsonb_build_array(item||'{"unitMinor":4500}'::jsonb));
 perform set_config('request.jwt.claim.sub',stranger::text,true);
 if public.invoice_billing_details(inv) is not null then raise exception 'private address leaked';end if;
 begin perform public.payer_billing_details(student); raise exception 'payer permission missing'; exception when insufficient_privilege then null;end;
 begin perform public.correct_issued_invoice(inv,1,changes); raise exception 'coach permission missing'; exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',coach::text,true);
 perform public.correct_issued_invoice(inv,1,changes);
 if not exists(select from public.studio_invoices where id=inv and version=2 and number='E2E-SHD' and total_minor=4500 and currency='USD' and recipient->>'name'='Original payer' and due_date=current_date+15)
 or not exists(select from public.audit_events where entity_id=inv and action='invoice.corrected' and before_state->>'total_minor'='6000')
 or exists(select from public.outbox_messages where studio_id=studio) then raise exception 'correction integrity';end if;
 begin perform public.correct_issued_invoice(inv,1,changes); raise exception 'duplicate';exception when others then if sqlerrm<>'VERSION_CONFLICT' then raise;end if;end;
 update public.studio_invoices set checkout_key='test' where id=inv;
 begin perform public.correct_issued_invoice(inv,2,changes); raise exception 'checkout';exception when others then if sqlerrm<>'PAYMENT_LOCKED' then raise;end if;end;
 update public.studio_invoices set checkout_key=null,items=jsonb_set(items,'{0,lessonIds}',jsonb_build_array(gen_random_uuid())) where id=inv;
 begin perform public.correct_issued_invoice(inv,2,changes); raise exception 'linked';exception when others then if sqlerrm<>'COMMITTED_ITEMS' then raise;end if;end;
 perform public.correct_issued_invoice(inv,2,changes-'items');
 update public.studio_invoices set paid_minor=1,status='partially_paid' where id=inv;
 begin perform public.correct_issued_invoice(inv,3,changes); raise exception 'partial';exception when others then if sqlerrm<>'PAYMENT_LOCKED' then raise;end if;end;
end $$;
select pass('Private prospective payer details and audited, commitment-safe invoice edits');
select * from finish();
rollback;
