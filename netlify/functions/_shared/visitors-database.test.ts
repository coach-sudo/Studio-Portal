// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("counts public visits by studio, day and page without exposing browser records", async () => {
  const db = new PGlite();
  const studio = "10000000-0000-4000-8000-000000000001";
  const other = "10000000-0000-4000-8000-000000000002";
  const first = "20000000-0000-4000-8000-000000000001";
  const second = "20000000-0000-4000-8000-000000000002";
  try {
    await db.exec(`
      create role authenticated;
      create role anon;
      create role service_role bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$select '${first}'::uuid$$;
      create function public.is_studio_coach(uuid) returns boolean language sql stable as $$select $1='${studio}'::uuid$$;
      create table studios(id uuid primary key, slug text, timezone text);
      insert into studios values ('${studio}','studio','Pacific/Kiritimati'), ('${other}','other','UTC');
      create table booking_services(studio_id uuid, slug text, published boolean, category text);
      insert into booking_services values ('${studio}','intro',true,'lesson'), ('${studio}','draft',false,'lesson');
      create table students(id uuid, studio_id uuid);
      create table actor_profiles(student_id uuid, slug text, status text, published_revision_id uuid);
      insert into students values ('${first}','${other}');
      insert into actor_profiles values ('${first}','sam','published','${first}');
      create table package_definitions(id uuid, studio_id uuid, active boolean, visibility text, direct_purchase boolean);
      insert into package_definitions values ('${first}','${studio}',true,'public',true);
      grant select on all tables in schema public to service_role;
    `);
    await db.exec(
      readFileSync(
        "supabase/migrations/20261229025927_public_page_visitors.sql",
        "utf8",
      ),
    );
    const today = (
      await db.query<{ day: string }>(
        "select (now() at time zone 'Pacific/Kiritimati')::date::text as day",
      )
    ).rows[0].day;
    const summary = async (days: number) =>
      (
        await db.query<{ report: unknown }>(
          "select studio_visitor_summary($1,$2) as report",
          [studio, days],
        )
      ).rows[0].report;
    await db.exec("set role authenticated");
    expect(await summary(7)).toEqual({
      today,
      visitors: 0,
      views: 0,
      daily: [],
      pages: [],
    });
    await expect(
      db.query("select studio_visitor_summary($1,7)", [other]),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      db.query("select * from visitor_internal.daily_views"),
    ).rejects.toThrow(/permission denied/);
    const visit = (path: string, visitor = first) =>
      db.query("select record_public_view($1,$2,'studio')", [path, visitor]);
    await expect(visit("/book")).rejects.toThrow(/permission denied/);
    await db.exec("set role anon");
    await expect(summary(30)).rejects.toThrow(/permission denied/);
    await db.exec("set role service_role");
    await visit("/book");
    await db.exec("update visitor_internal.daily_views set day=day-7");
    await visit("/book");
    await visit("/book");
    await visit("/book", second);
    await visit("/book/intro");
    await visit("/book/draft");
    await visit("/actors/sam");
    await visit("/booking/private");
    await visit("/gift/" + first);
    await db.exec("set role authenticated");
    expect(await summary(7)).toEqual({
      today,
      visitors: 2,
      views: 5,
      daily: [{ day: today, visitors: 2, views: 5 }],
      pages: [
        { path: "/book", visitors: 2, views: 3 },
        { path: "/book/intro", visitors: 1, views: 1 },
        { path: "/gift/" + first, visitors: 1, views: 1 },
      ],
    });
    expect(await summary(30)).toMatchObject({ visitors: 2, views: 6 });
    await expect(summary(365)).rejects.toThrow(/VALIDATION_FAILED/);
  } finally {
    await db.close();
  }
}, 20000);
