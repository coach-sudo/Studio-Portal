import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
export async function seedInstallments(db: PGlite, booking: string) {
  await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema workspace_internal;
      create table bookings(id uuid primary key,studio_id uuid default gen_random_uuid(), student_id uuid default gen_random_uuid(),
        pricing_snapshot jsonb default '{}',total_minor bigint default 1001,paid_minor bigint default 0,currency text default 'USD',
        installment_count int,installments_paid int default 0,payment_policy text default 'installments',status text default 'pending_payment',
        starts_at timestamptz default now()+interval '40 days',version int default 1,updated_at timestamptz,series_id uuid,
        stripe_subscription_id text,stripe_customer_id text,stripe_checkout_session_id text default 'cs',
        payment_status text default 'processing',hold_ids uuid[] default array['${booking}'::uuid]);
      create table lesson_participants(booking_id uuid,lesson_id uuid,status text);
      create table lessons(id uuid,studio_id uuid,starts_at timestamptz,status text);
      create table payment_entries(student_id uuid,kind text,amount_minor bigint,currency text,external_reference text unique,reason text);
      create table audit_events(studio_id uuid,action text,entity_type text,entity_id uuid,reason text,correlation_id text,source text,after_state jsonb);
      create function public.confirm_booking(uuid,uuid,bigint,text) returns jsonb language sql as $$
        update public.bookings set status='confirmed',paid_minor=$3,payment_status='partially_paid' where id=$1 returning '{}'::jsonb;
      $$;`);
  for (const file of [
    "20261106023937_pause_new_installment_bookings",
    "20261218000200_finite_booking_installments",
  ])
    await db.exec(readFileSync("supabase/migrations/" + file + ".sql", "utf8"));
}
