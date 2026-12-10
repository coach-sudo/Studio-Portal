import console from "node:console";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";

const local = [
  "exec",
  "-i",
  "supabase_db_studio-portal",
  "psql",
  "-XqAt",
  "-U",
  "postgres",
  "-v",
  "ON_ERROR_STOP=1",
];
const query = (sql) =>
  execFileSync("docker", local, {
    input: sql,
    encoding: "utf8",
    timeout: 15000,
  }).trim();
const id = (number) =>
  "e7110000-0000-4000-8000-" + String(number).padStart(12, "0");
const studio = id(1);
const coach = id(2);
const student = id(3);
const actor = `set request.jwt.claim.sub='${coach}';`;
const fixtures = `
  insert into auth.users(id,email) values('${coach}','e2e-concurrent-household@example.test');
  insert into public.studios(id,name,slug) values('${studio}','E2E household concurrency','e2e-household-concurrency');
  insert into public.memberships(studio_id,user_id,role,display_name) values('${studio}','${coach}','coach','E2E coach');
  insert into public.students(id,studio_id,full_name) values('${student}','${studio}','E2E household learner');`;

function session(sql) {
  const child = spawn("docker", local);
  return new Promise((resolve, reject) => {
    let output = "";
    let error = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (error += chunk));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, output, error }));
    child.stdin.end(sql);
  });
}

assert.equal(
  query(`select count(*) from public.studios where id='${studio}';`),
  "0",
);
query(fixtures);
const jobs = [];
try {
  const create = (name) =>
    query(
      `${actor} select public.coach_manage_household('${studio}','create',jsonb_build_object('name','${name}'))->>'id';`,
    );
  const first = create("First test household");
  const second = create("Second test household");
  const add = (
    destination,
  ) => `${actor} select public.coach_manage_household('${studio}','add',
     jsonb_build_object('studentId','${student}','householdId','${destination}'));`;
  const holder = session(
    `set application_name='e2e-household-holder'; begin; ${add(first)} select pg_sleep(4); commit;`,
  );
  jobs.push(holder);
  let holderReady = false;
  for (let attempt = 0; attempt < 35 && !holderReady; attempt++) {
    holderReady =
      query(
        "select exists(select 1 from pg_stat_activity where application_name='e2e-household-holder' and wait_event='PgSleep')",
      ) === "t";
    if (!holderReady) await setTimeout(100);
  }
  assert.ok(holderReady, "The first insert must hold the learner lock.");
  const racer = session(add(second));
  jobs.push(racer);
  const [winner, loser] = await Promise.all(jobs);
  assert.equal(winner.status, 0, winner.error);
  assert.notEqual(loser.status, 0);
  assert.match(loser.error, /Membership has changed/);
  assert.equal(
    query(
      `select count(*) from workspace_internal.household_memberships where student_id='${student}' and ended_at is null;`,
    ),
    "1",
  );
  assert.equal(
    query(
      `select household_id from workspace_internal.household_memberships where student_id='${student}' and ended_at is null;`,
    ),
    first,
  );
  console.log(
    "Concurrent household assignment preserved one active membership.",
  );
} finally {
  await Promise.allSettled(jobs);
  query(`delete from workspace_internal.household_memberships where studio_id='${studio}';
    delete from workspace_internal.households where studio_id='${studio}';
    delete from public.audit_events where studio_id='${studio}';
    delete from public.studios where id='${studio}';
    delete from auth.users where id='${coach}';`);
}
