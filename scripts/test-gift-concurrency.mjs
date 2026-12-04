import assert from "node:assert/strict";
import console from "node:console";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

// This takes no connection URL and always targets the CI-local Docker stack.
const args = [
  "exec",
  "-i",
  "supabase_db_studio-portal",
  "psql",
  "-X",
  "-qAt",
  "-U",
  "postgres",
  "-v",
  "ON_ERROR_STOP=1",
];
const query = (sql) =>
  execFileSync("docker", args, {
    input: sql,
    encoding: "utf8",
    timeout: 15000,
  }).trim();
function session(sql) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args);
    let output = "";
    let error = "";
    child.stdout.on("data", (chunk) => (output += chunk.toString()));
    child.stderr.on("data", (chunk) => (error += chunk.toString()));
    child.on("error", reject);
    child.on("close", (status) =>
      status ? reject(new Error(error)) : resolve(output.trim()),
    );
    child.stdin.end(sql);
  });
}

async function waitFor(condition) {
  for (let attempt = 0; attempt < 35; attempt++) {
    if (query(condition) === "t") return;
    await setTimeout(100);
  }
  throw new Error("The expected concurrent database state was not observed.");
}

const id = (n) => "e6100000-0000-4000-8000-" + String(n).padStart(12, "0");
const fixtureStudios = `('${id(10)}','${id(11)}')`;
const fixtureStudents = `('${id(20)}','${id(21)}')`;
const fixture = readFileSync("supabase/tests/gift_certificates.sql", "utf8");
const marker = "select is(pg_temp.open_gift";
assert.ok(fixture.includes(marker));
assert.equal(
  query(`select count(*) from public.studios where id in ${fixtureStudios}`),
  "0",
);

const jobs = [];
try {
  query(`
    ${fixture.split(marker)[0]}
    select pg_temp.open_gift(2,'concurrent-gift-session');
    select pg_temp.submit('concurrent-gift-session',
      '{"mode":"self","name":"E2E actor","email":"e2e-gift-actor@example.test","adult":true}',2);
    commit;
  `);
  const approval = `
    select coalesce(public.gift_manage_command(
      'approve', jsonb_build_object('id',g.id,'studentId','${id(20)}'),'${id(1)}'
    )->>'replayed','false') from credit_internal.gift_certificates g
    where g.certificate_id='E2E-GIFT-2' and g.studio_id='${id(10)}';
  `;
  const first = session(`
    set application_name='gift-approval-holder';
    begin; ${approval} select pg_sleep(5); commit;
  `);
  jobs.push(first);
  await waitFor(
    "select exists(select 1 from pg_stat_activity where application_name='gift-approval-holder' and wait_event='PgSleep')",
  );
  const second = session(
    `set application_name='gift-approval-racer'; ${approval}`,
  );
  jobs.push(second);
  await waitFor(
    "select exists(select 1 from pg_stat_activity where application_name='gift-approval-racer' and wait_event_type='Lock')",
  );
  const results = await Promise.all(jobs);
  assert.equal(results[0], "false");
  assert.equal(results[1], "true");
  assert.equal(
    query(`
    select count(*) || ':' || sum(e.quantity)
    from public.package_credit_entries e join credit_internal.gift_certificates g on g.package_id=e.package_id
    where g.studio_id='${id(10)}' and g.certificate_id='E2E-GIFT-2';
  `),
    "1:4",
  );
  console.log(
    "Concurrent approval replayed the committed result with exactly four gifted credits.",
  );
} finally {
  await Promise.allSettled(jobs);
  query(`begin;
    delete from credit_internal.gift_certificates where studio_id in ${fixtureStudios};
    delete from public.payment_entries where student_id in ${fixtureStudents};
    delete from public.package_credit_entries where package_id in
      (select id from public.packages where student_id in ${fixtureStudents});
    delete from public.packages where student_id in ${fixtureStudents};
    delete from credit_internal.credit_command_receipts where student_id in ${fixtureStudents};
    delete from credit_internal.credit_coverage_jobs where student_id in ${fixtureStudents};
    delete from public.student_credit_accounts where student_id in ${fixtureStudents};
    delete from public.audit_events where studio_id in ${fixtureStudios};
    delete from public.booking_services where studio_id in ${fixtureStudios};
    delete from public.studios where id in ${fixtureStudios};
    delete from auth.users where id in ('${id(1)}','${id(2)}','${id(3)}','${id(4)}');
    commit;`);
}
