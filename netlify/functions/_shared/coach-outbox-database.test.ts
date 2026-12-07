// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";

const db = new PGlite();
const studio = "10000000-0000-4000-8000-000000000001";
const coach = "10000000-0000-4000-8000-000000000002";
const booking = "10000000-0000-4000-8000-000000000003";
const id = (tail: number) =>
  `20000000-0000-4000-8000-${String(tail).padStart(12, "0")}`;
const sql = async <T>(query: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(query, args)).rows[0]?.value;

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema workspace_internal; create schema lesson_ops;
    create type public.delivery_status as enum ('draft','approved','queued','failed','sending','sent','cancelled');
    create table studios(id uuid primary key);
    create table lessons(id uuid primary key,studio_id uuid,status text,starts_at timestamptz,ends_at timestamptz);
    create table notes(id uuid,student_id uuid,status text,published_at timestamptz);
    create table assignments(id uuid,student_id uuid,status text,created_at timestamptz);
    create table materials(id uuid,status text,title text,assignment_only boolean);
    create table students(id uuid,studio_id uuid,email text,is_minor boolean,portal_enabled boolean,full_name text,notification_preferences jsonb);
    create table memberships(studio_id uuid, user_id uuid, role text);
    create function public.is_studio_coach(uuid) returns boolean language sql as $$select false$$;
    create table bookings(id uuid primary key,studio_id uuid);
    create table workspace_internal.manual_booking_effects(id uuid,booking_id uuid,lesson_id uuid,
      status text default 'queued',next_attempt_at timestamptz default now(),created_at timestamptz default now(),
      claim_until timestamptz,claim_token uuid,attempts integer default 0);
    create table lesson_ops.effects(id uuid,lesson_id uuid,
      status text default 'queued', next_attempt_at timestamptz default now(), created_at timestamptz default now(),
      claim_until timestamptz,claim_token uuid,attempts integer default 0);
    create table outbox_messages(
      id uuid primary key default gen_random_uuid(), studio_id uuid, status public.delivery_status, delivery_mode text, channel text default 'email',
      student_id uuid, recipient text, subject text, body text, recipient_intent text, dedupe_key text, automation_rule_id uuid,
      created_at timestamptz default now(), send_at timestamptz default now(), updated_at timestamptz default now(),
      campaign_id uuid, booking_id uuid, lesson_id uuid, notification_batch_id uuid, event_key text, correlation_id text,
      entity_snapshot jsonb, delivery_provider_started_at timestamptz, last_error text, suppression_reason text,
      version integer default 1, priority integer default 10, attempts integer default 0, next_attempt_at timestamptz
    );
    create unique index online_fixture_dedupe on outbox_messages(dedupe_key) where dedupe_key is not null;
    create table delivery_attempts(outbox_message_id uuid, succeeded boolean, provider_reference text);
    create table audit_events(studio_id uuid,actor_id uuid,action text,entity_type text,entity_id uuid,reason text,
      correlation_id text,source text,before_state jsonb,after_state jsonb,created_at timestamptz default now());
    create table public.notification_batch_preferences(studio_id uuid,enabled boolean,window_minutes integer,household boolean);
    create table workspace_internal.notification_batches(id uuid, studio_id uuid, recipient text, principal text,
      status text, provider_started_at timestamptz, lease_until timestamptz, due_at timestamptz,
      next_attempt_at timestamptz, lease_id uuid, attempts integer default 0);
    create function public.start_notification_batch(uuid,uuid,jsonb) returns boolean language sql as $$select true$$;
    create function public.settle_notification_batch(uuid,uuid,text,text default null)
      returns boolean language sql as $$select true$$;
  `);
  await db.exec(
    readFileSync(
      "supabase/migrations/20261207190000_coach_outbox_controls.sql",
      "utf8",
    ),
  );
  await db.query("insert into studios values ($1)", [studio]);
  await db.query("insert into memberships values ($1,$2,'coach')", [
    studio,
    coach,
  ]);
}, 15_000);
afterAll(() => db.close());

const toggle = (on: boolean) =>
  sql<boolean>(
    "select set_studio_email_category($1,$2,'booking_confirmations',$3) value",
    [studio, coach, on],
  );
const action = (message: string, name: string, version = 1, actor = coach) =>
  sql<boolean>("select coach_outbox_action($1,$2,$3,$4,$5) value", [
    studio,
    actor,
    message,
    version,
    name,
  ]);
const row = (message: string, property: "status" | "version" | "attempts") =>
  sql<string | number>(
    `select ${property} value from outbox_messages where id=$1`,
    [message],
  );

it("holds the historical cohort through ordinary suppression and allows only an explicit Coach cancellation", async () => {
  await db.query(
    "insert into outbox_messages(id,studio_id,status,delivery_mode) values ($1,$2,'queued','held')",
    [id(1), studio],
  );
  await db.query("update outbox_messages set status='cancelled' where id=$1", [
    id(1),
  ]);
  expect(await row(id(1), "status")).toBe("queued");
  expect(await action(id(1), "cancel", 1, id(999))).toBe(false);
  expect(await action(id(1), "send_now")).toBe(false);
  expect(await action(id(1), "cancel")).toBe(true);
  expect(await row(id(1), "status")).toBe("cancelled");
  expect(await row(id(1), "attempts")).toBe(0);
  expect(
    await sql(
      "select count(*)::int value from audit_events where entity_id=$1 and action='outbox.cancel'",
      [id(1)],
    ),
  ).toBe(1);
});

it("preserves original source links and failed attempts through legacy relinking and an FK deletion", async () => {
  const source = id(83);
  const kept = id(84);
  const message = id(85);
  await db.exec(`
    alter table students add primary key(id);
    alter table outbox_messages add constraint fixture_student_fk
      foreign key(student_id) references students(id) on delete set null;
  `);
  try {
    await db.query("insert into students(id) values ($1),($2)", [source, kept]);
    await db.query(
      "insert into outbox_messages(id,studio_id,status,delivery_mode,student_id,subject) values ($1,$2,'queued','held',$3,'Original subject')",
      [message, studio, source],
    );
    await db.query("insert into delivery_attempts values ($1,false,null)", [
      message,
    ]);
    const original = await sql(
      "select to_jsonb(m)-'student_id' value from outbox_messages m where id=$1",
      [message],
    );
    await db.query("update outbox_messages set student_id=$2 where id=$1", [
      message,
      kept,
    ]);
    await db.query("delete from students where id=$1", [kept]);
    expect(
      await sql("select student_id value from outbox_messages where id=$1", [
        message,
      ]),
    ).toBeNull();
    expect(
      await sql(
        "select student_id value from workspace_internal.historical_email_sources where outbox_id=$1",
        [message],
      ),
    ).toBe(source);
    expect(
      await sql(
        "select to_jsonb(m)-'student_id' value from outbox_messages m where id=$1",
        [message],
      ),
    ).toEqual(original);
    expect(
      await sql(
        "select count(*)::int value from delivery_attempts where outbox_message_id=$1",
        [message],
      ),
    ).toBe(1);
    expect(await action(message, "send_now")).toBe(false);
  } finally {
    await db.exec(
      "alter table outbox_messages drop constraint fixture_student_fk",
    );
  }
});

it("uses a separate cutoff for the outbox row and authoritative event and rechecks a pause at the provider fence", async () => {
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,event_key,booking_id)
    values ($1,$2,'queued','automated','booking.confirmed.student',$3)`,
    [id(2), studio, booking],
  );
  expect(await toggle(true)).toBe(true);
  await db.query(
    "insert into audit_events(studio_id,action,entity_type,entity_id) values ($1,'booking.confirmed','booking',$2)",
    [studio, booking],
  );
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,event_key,booking_id)
    values ($1,$2,'queued','automated','booking.confirmed.student',$3),($4,$2,'queued','automated','booking.confirmed.student',$5)`,
    [id(3), studio, booking, id(4), id(777)],
  );
  expect(
    await sql(
      "select count(*)::int value from claim_forward_email(10,'2199-01-01',null)",
    ),
  ).toBe(0);
  expect(
    await sql(
      "select count(*)::int value from claim_forward_email(10,null,null)",
    ),
  ).toBe(0);
  const claim = await db.query<{ id: string; updated_at: Date }>(
    "select id,updated_at from claim_forward_email(10,'2026-12-01',null)",
  );
  expect(claim.rows.map((r) => r.id)).toEqual([id(3)]);
  expect(await toggle(false)).toBe(true);
  expect(
    await sql("select begin_forward_email($1,1,$2,'2026-12-01') value", [
      id(3),
      claim.rows[0].updated_at,
    ]),
  ).toBe(false);
  expect(await row(id(2), "attempts")).toBe(0);
  expect(await row(id(4), "attempts")).toBe(0);
});

it("fences cancellation and retry against provider submission, accepted receipts and stale versions", async () => {
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,delivery_provider_started_at)
    values ($1,$3,'sending','manual',now()),($2,$3,'failed','manual',null)`,
    [id(5), id(6), studio],
  );
  expect(await action(id(5), "cancel")).toBe(false);
  await db.query(
    "insert into delivery_attempts values ($1,true,'provider-reference')",
    [id(6)],
  );
  expect(await action(id(6), "retry")).toBe(false);
  await db.query(
    "insert into outbox_messages(id,studio_id,status,delivery_mode) values ($1,$2,'queued','manual')",
    [id(7), studio],
  );
  expect(await action(id(7), "hold")).toBe(true);
  expect(await action(id(7), "cancel", 1)).toBe(false);
  expect(
    await sql(
      "select count(*)::int value from claim_intentional_email('manual',5,array[$1::uuid])",
      [id(7)],
    ),
  ).toBe(0);
  expect(await action(id(7), "resume", 2)).toBe(true);
  expect(
    await sql(
      "select count(*)::int value from claim_intentional_email('manual',5,array[$1::uuid])",
      [id(7)],
    ),
  ).toBe(1);
  expect(await action(id(7), "cancel", 3)).toBe(true);
  expect(await row(id(7), "status")).toBe("cancelled");
});

it("allows cancellation in a collecting batch and fences a processing batch", async () => {
  await db.query(
    `insert into workspace_internal.notification_batches(id,studio_id,status) values
    ($1,$3,'collecting'),($2,$3,'processing')`,
    [id(8), id(9), studio],
  );
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,notification_batch_id)
    values ($1,$5,'queued','automated',$3),($2,$5,'queued','automated',$4)`,
    [id(10), id(11), id(8), id(9), studio],
  );
  expect(await action(id(10), "send_now")).toBe(false);
  expect(await action(id(10), "cancel")).toBe(true);
  expect(await action(id(11), "cancel")).toBe(false);
});

it("creates only a draft for a changed future reminder and preserves the source forever", async () => {
  const lesson = id(40);
  await db.query(
    `insert into lessons values ($1,$2,'scheduled','2100-01-04T12:00Z','2100-01-04T13:00Z')`,
    [lesson, studio],
  );
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,student_id,recipient,lesson_id,event_key,entity_snapshot)
    values ($1,$2,'queued','held',$3,'fixture@example.test',$4,'booking.reminder.student','{"startsAt":"2100-01-01T12:00Z"}')`,
    [id(41), studio, coach, lesson],
  );
  const draft = () =>
    sql<string>(
      "select prepare_outbox_reminder($1,$2,$3,1,24,'2100-01-04T12:00Z','2100-01-04T13:00Z','2100-01-04T12:00:00+00:00','Lesson reminder','The lesson has a new date.') value",
      [studio, coach, id(41)],
    );
  const created = await draft();
  expect(created).toBeTruthy();
  expect(await row(created, "status")).toBe("draft");
  expect(await row(id(41), "status")).toBe("queued");
  expect(await draft()).toBeNull();
});

it("never exposes a batch containing a protected message to the forward worker", async () => {
  const batch = id(55);
  await db.query(
    "insert into workspace_internal.notification_batches(id,studio_id,status,due_at) values ($1,$2,'collecting',now())",
    [batch, studio],
  );
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,notification_batch_id)
    values ($1,$2,'queued','held',$3)`,
    [id(56), studio, batch],
  );
  expect(
    await sql(
      "select count(*)::int value from claim_forward_notification_batches('2026-12-01',5)",
    ),
  ).toBe(0);
  expect(await row(id(56), "status")).toBe("queued");
  expect(await row(id(56), "attempts")).toBe(0);
});

it("moves a manual message to its new schedule and makes Send now immediately claimable", async () => {
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,send_at,next_attempt_at)
    values ($1,$2,'queued','manual',now()+interval '3 days',now()+interval '3 days')`,
    [id(61), studio],
  );
  expect(
    await sql(
      "select coach_outbox_action($1,$2,$3,1,'reschedule',now()+interval '1 day') value",
      [studio, coach, id(61)],
    ),
  ).toBe(true);
  expect(
    await sql(
      "select count(*)::int value from claim_intentional_email('manual',5,array[$1::uuid])",
      [id(61)],
    ),
  ).toBe(0);
  expect(await action(id(61), "send_now", 2)).toBe(true);
  expect(
    await sql(
      "select count(*)::int value from claim_intentional_email('manual',5,array[$1::uuid])",
      [id(61)],
    ),
  ).toBe(1);
  expect(await action(id(61), "send_now", 2)).toBe(false);
});

it("recovers only post-activation Coach booking producers without the broad worker switch", async () => {
  await db.query("insert into bookings values ($1,$2)", [id(63), studio]);
  await db.query(
    `insert into workspace_internal.manual_booking_effects(id,booking_id,created_at)
    values ($1,$2,now()-interval '1 day')`,
    [id(64), id(63)],
  );
  expect(await toggle(true)).toBe(true);
  await db.query(
    "insert into workspace_internal.manual_booking_effects(id,booking_id) values ($1,$2)",
    [id(65), id(63)],
  );
  const effects = await sql<{ id: string }[]>(
    "select claim_forward_booking_effects('2026-12-01',5) value",
  );
  expect(effects.map((e) => e.id)).toEqual([id(65)]);
  expect(
    await sql(
      "select attempts value from workspace_internal.manual_booking_effects where id=$1",
      [id(64)],
    ),
  ).toBe(0);
});

it("keeps an abandoned provider attempt out of every coach action", async () => {
  await db.query(
    `insert into outbox_messages(id,studio_id,status,delivery_mode,last_error)
    values ($1,$2,'failed','manual','delivery_outcome_unverified')`,
    [id(66), studio],
  );
  for (const command of ["hold", "cancel", "retry", "send_now", "approve"])
    expect(await action(id(66), command)).toBe(false);
});
