// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { it, expect } from "vitest";

it("creates all calendar days atomically for the studio coach", async () => {
  const db = new PGlite();
  const coach = "20000000-0000-4000-8000-000000000001";
  const service = "30000000-0000-4000-8000-000000000001";
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role;
create table studios(id uuid,timezone text);
create table memberships(user_id uuid,studio_id uuid,role text);
create table booking_services(id uuid,studio_id uuid,category text,default_location text,minimum_notice_hours int);
create table lessons(id uuid default gen_random_uuid(),studio_id uuid,student_id uuid,topic text,starts_at timestamptz,ends_at timestamptz,status text,location_type text,location_label text,service_id uuid,offering_id uuid,meeting_provider text,capacity integer);
create table booking_holds(studio_id uuid,status text,expires_at timestamptz,starts_at timestamptz,ends_at timestamptz);
create table service_offerings(id uuid default gen_random_uuid(),studio_id uuid,service_id uuid,title text,starts_at timestamptz,ends_at timestamptz,enrollment_closes_at timestamptz,capacity int,published bool,description text,meeting_url text,resource_links jsonb,lesson_ids uuid[] default '{}');
create table calendar_projections(lesson_id uuid,status text,conference_request_id text);
insert into studios values(gen_random_uuid(),'America/New_York');
insert into memberships select '${coach}',id,'coach' from studios;
insert into booking_services select '${service}',id,'group_class','in_person',24 from studios;`);
    await db.exec(
      readFileSync(
        "supabase/migrations/20261217000200_group_class_days.sql",
        "utf8",
      ),
    );
    const sat = { startsAt: "2031-03-08T14:00Z", endsAt: "2031-03-08T21:00Z" };
    const sun = { startsAt: "2031-03-09T14:00Z", endsAt: "2031-03-09T21:00Z" };
    const create = (second = sun, user = coach) =>
      db.query(
        "select cardinality(lesson_ids) as days,ends_at from command_create_class_days($1,$2,'Weekend intensive',$3::jsonb,8)",
        [user, service, JSON.stringify([sat, second])],
      );
    await expect(create(sun, service)).rejects.toThrow(/FORBIDDEN/);
    await expect(create(sat)).rejects.toThrow(/VALIDATION_FAILED/);
    expect((await db.query("select * from lessons")).rows).toHaveLength(0);
    expect((await create()).rows).toEqual([
      { days: 2, ends_at: new Date(sun.endsAt) },
    ]);
    await expect(create()).rejects.toThrow(/SLOT_UNAVAILABLE/);
    expect(
      (await db.query("select * from service_offerings")).rows,
    ).toHaveLength(1);
    expect(
      (
        await db.query(
          "select * from lessons l join calendar_projections c on c.lesson_id=l.id where ends_at-starts_at=interval '7 hours'",
        )
      ).rows,
    ).toHaveLength(2);
    // Rehearse the additive migration over an existing two-day schedule.
    await db.exec(`
      alter table service_offerings add version int default 1, add enrolled int default 0;
      alter table lessons add version int default 1, add updated_at timestamptz;
      alter table calendar_projections add unique(lesson_id), add claim_until timestamptz,
        add last_error text, add next_attempt_at timestamptz, add attempts int;
      alter table booking_holds add offering_id uuid;
      create table bookings(offering_id uuid);
      create table lesson_participants(lesson_id uuid);
      create table conversations(offering_id uuid);
      create table offering_messages(offering_id uuid);
      create schema lesson_ops;
      create table lesson_ops.lesson_record_state(lesson_id uuid primary key,studio_id uuid,archived_at timestamptz,archived_by uuid);
      create table audit_events(studio_id uuid,actor_id uuid,action text,entity_type text,entity_id uuid,reason text,correlation_id text,source text,before_state jsonb);
    `);
    await db.exec(
      readFileSync(
        "supabase/migrations/20261218000100_delete_class_offering.sql",
        "utf8",
      ),
    );
    const target = (
      await db.query<{ id: string }>("select id from service_offerings")
    ).rows[0].id;
    const remove = (actor = coach, version = 1) =>
      db.query("select command_delete_class_offering($1,$2,$3)", [
        actor,
        target,
        version,
      ]);
    await expect(remove(service)).rejects.toThrow(/FORBIDDEN/);
    await expect(remove(coach, 2)).rejects.toThrow(/VERSION_CONFLICT/);
    await db.exec("insert into bookings select id from service_offerings");
    await expect(remove()).rejects.toThrow(/registration/);
    await db.exec(
      "delete from bookings; insert into booking_holds(offering_id,status,expires_at) select id,'active',now()+interval '1 hour' from service_offerings",
    );
    await expect(remove()).rejects.toThrow(/checkout/);
    await db.exec(
      "delete from booking_holds; update calendar_projections set claim_until=now()+interval '1 minute'",
    );
    await expect(remove()).rejects.toThrow(/sync/);
    expect(
      (await db.query("select * from lessons where status='scheduled'")).rows,
    ).toHaveLength(2);
    await db.exec(
      "update calendar_projections set claim_until=null,status='synced'",
    );
    await db.query(
      "select command_create_class_days($1,$2,'Another weekend',$3::jsonb,8)",
      [
        coach,
        service,
        JSON.stringify([
          { startsAt: "2031-04-10T12:00Z", endsAt: "2031-04-10T14:00Z" },
        ]),
      ],
    );
    await remove();
    expect(
      (await db.query("select title from service_offerings")).rows,
    ).toEqual([{ title: "Another weekend" }]);
    expect(
      (
        await db.query(
          "select * from lessons l join calendar_projections c on c.lesson_id=l.id join lesson_ops.lesson_record_state s on s.lesson_id=l.id where l.status='cancelled' and c.status='queued'",
        )
      ).rows,
    ).toHaveLength(2);
    expect((await db.query("select * from audit_events")).rows).toHaveLength(1);
    await create();
  } finally {
    await db.close();
  }
}, 30000);
