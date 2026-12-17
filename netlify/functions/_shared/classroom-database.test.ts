// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { it, expect } from "vitest";

it("limits classroom files, addresses and replies to authorized readers", async () => {
  const db = new PGlite();
  try {
    const studio = "10000000-0000-4000-8000-000000000001";
    const user = "20000000-0000-4000-8000-000000000001";
    const other = "20000000-0000-4000-8000-000000000002";
    await db.exec(`
 create role authenticated;
 create schema storage; create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select current_setting('app.uid')::uuid$$;
 create function is_studio_coach(uuid) returns boolean language sql stable as $$select auth.uid()='${studio}'$$;
 create function can_access_student(uuid) returns boolean language sql stable as $$select $1=auth.uid()$$;
 create function can_view_student_schedule(uuid) returns boolean language sql stable as $$select can_access_student($1)$$;
 create table service_offerings(id int,studio_id uuid,description text,version int,updated_at timestamptz);
 create table lesson_participants(lesson_id int,student_id uuid,status text);
 create table lessons(id int,offering_id int);
 create table conversations(id int,studio_id uuid,kind text,student_id uuid,offering_id int);
 create table conversation_messages(conversation_id int,studio_id uuid,author_role text,author_user_id uuid,deleted_at timestamptz);
 create table offering_messages(studio_id uuid);
 create table storage.buckets(id text,name text, public boolean,file_size_limit int,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);
 grant insert on storage.objects to authenticated;
 grant usage on schema storage,auth to authenticated;
 grant select on all tables in schema public,storage to authenticated;
 alter table storage.objects enable row level security;
 alter table service_offerings enable row level security;
 alter table conversations enable row level security;
 alter table conversation_messages enable row level security;
 create policy offerings_coach on service_offerings using(is_studio_coach(studio_id));
 create policy offerings_enrolled_select on service_offerings using(true);
 create policy offerings_participant_access on service_offerings using(true);
 create policy conversations_read_access on conversations using(true);
 create policy conversation_messages_read_access on conversation_messages using(true);
 create policy offering_messages_access on offering_messages using(true);
 `);
    // Simulate rows from the previous release and its write contract.
    const legacyPost =
      "insert into conversation_messages(conversation_id,studio_id,author_role,author_user_id) values (3,'" +
      studio +
      "','student','" +
      other +
      "')";
    await db.exec(legacyPost);
    await db.exec(
      readFileSync(
        "supabase/migrations/20261217000100_private_classroom.sql",
        "utf8",
      ),
    );
    await db.exec(`
 insert into lessons values (1,2);
 insert into lesson_participants values(1,'${user}','confirmed'),(1,'${other}','cancelled');
 insert into service_offerings(id,studio_id,classroom) values (2,'${studio}','{"address":"private","files":[{"path":"${studio}/class"}]}');
 insert into conversations values(3,'${studio}','class',null,2);
 insert into conversation_messages values(3,'${studio}','student','${user}',null,'[]'),(3,'${studio}','coach','${studio}',null,'[{"path":"${studio}/post"}]');
 insert into storage.objects values ('studio-shares','${studio}/class'),('studio-shares','${studio}/post'),('studio-shares','${studio}/unknown');
 set role authenticated;
 `);
    async function counts(id: string) {
      await db.exec("set app.uid='" + id + "'");
      return (
        await db.query(
          "select (select count(*) from service_offerings) as rooms,(select count(*) from conversation_messages) as posts,(select count(*) from storage.objects) as files",
        )
      ).rows[0];
    }
    expect(await counts(user)).toEqual({ rooms: 1, posts: 2, files: 2 });
    const upload = () =>
      db.query("insert into storage.objects values ('studio-shares',$1)", [
        studio + "/" + user,
      ]);
    await expect(upload()).rejects.toThrow(/row-level security/);
    expect(
      (
        await db.query(
          "update service_offerings set description='changed' returning id",
        )
      ).rows,
    ).toHaveLength(0);
    expect(await counts(other)).toEqual({ rooms: 0, posts: 0, files: 0 });
    expect(await counts(studio)).toEqual({ rooms: 1, posts: 3, files: 2 });
    await upload();
    await db.exec("reset role;" + legacyPost + ";set role authenticated;");
    expect(
      (await db.query("select author_role from conversation_messages")).rows,
    ).toHaveLength(4);
    expect(
      (
        await db.query(
          "update service_offerings set description='changed' returning id",
        )
      ).rows,
    ).toHaveLength(1);
    await db.exec(
      "reset role;update conversation_messages set deleted_at=now() where author_role='coach';set role authenticated;",
    );
    expect(await counts(user)).toMatchObject({ files: 1 });
  } finally {
    await db.close();
  }
}, 30000);
