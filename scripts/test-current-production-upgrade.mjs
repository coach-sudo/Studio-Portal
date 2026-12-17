// Runs only against the named disposable local stack. No URL/credential input.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import process from "node:process";
import console from "node:console";
assert.equal(process.env.CURRENT_PRODUCTION_ACCEPTANCE_LOCAL, "true");
assert.ok(
  process.argv.length === 2 ||
    (process.argv.length === 3 && process.argv[2] === "--verify-files-only"),
  "Remote targets and extra arguments are forbidden",
);
const manifest = JSON.parse(
  readFileSync("docs/current-production-migrations.json", "utf8"),
);
assert.equal(manifest.commit, "fb2fcb63f7ac6f06dc8ee9d954e519bdde5773cb");
const versions = manifest.migrations.map((m) => m.version);
assert.equal(versions.length, 71);
assert.equal(versions.at(-1), "20261026161014");
const files = readdirSync("supabase/migrations")
  .filter((f) => f.endsWith(".sql"))
  .sort();
assert.deepEqual(
  files.slice(0, versions.length),
  manifest.migrations.map((m) => m.file),
  "All71 filenames must match the audited Git prefix",
);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
for (const item of manifest.migrations) {
  assert.equal(item.file, `${item.version}_${item.name}.sql`);
  const path = `supabase/migrations/${item.file}`;
  assert.equal(
    digest(execFileSync("git", ["show", `${manifest.commit}:${path}`])),
    item.sha256,
    `${path}: manifest must match the exact audited Git blob`,
  );
  assert.equal(
    digest(readFileSync(path, "utf8").replaceAll("\r\n", "\n")),
    item.sha256,
    `${path}: candidate must preserve historical bytes`,
  );
}
if (process.argv[2] === "--verify-files-only") {
  console.log(
    "All71 audited Git filenames and SHA256 checksums verified; no database operation executed. Hosted SQL contents are not asserted.",
  );
  process.exit(0);
}
const names = execFileSync(
  "docker",
  [
    "ps",
    "--filter",
    "name=supabase_db_studio-portal",
    "--format",
    "{{.Names}}",
  ],
  { encoding: "utf8" },
)
  .trim()
  .split(/\s+/);
assert.deepEqual(names, ["supabase_db_studio-portal"]);
const query = (sql) =>
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      names[0],
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-qAt",
    ],
    { input: sql, encoding: "utf8" },
  ).trim();
const cli = (...args) =>
  execFileSync("npx", ["supabase", ...args], { stdio: "inherit" });
assert.match(query("select version()"), /PostgreSQL 17\./);
assert.deepEqual(
  files.slice(0, versions.length).map((f) => f.split("_")[0]),
  versions,
  "Current hosted migration history must exactly match the local prefix",
);
cli("db", "reset", "--local", "--no-seed", "--version", versions.at(-1));
const history = () =>
  JSON.parse(
    query(
      "select json_agg(version order by version) from supabase_migrations.schema_migrations",
    ),
  );
assert.deepEqual(history(), versions);
query(readFileSync("scripts/fixtures/wave-one-upgrade.sql", "utf8"));
query(readFileSync("scripts/fixtures/current-production-upgrade.sql", "utf8"));
const tables = JSON.parse(
  query(
    "select json_agg(format('%I.%I',n.nspname,c.relname) order by n.nspname,c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname in ('public','credit_internal','lesson_ops','workspace_internal','worker_internal','library_internal','discovery_internal')",
  ),
);
const quote = (value) => `'${value.replaceAll("'", "''")}'`;
const columns = (table) =>
  JSON.parse(
    query(
      `select json_agg(json_build_object('name',attname,'type',format_type(atttypid,atttypmod),'default',pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=${quote(table)}::regclass and a.attnum>0 and not a.attisdropped`,
    ),
  );
const baselineColumns = new Map(tables.map((table) => [table, columns(table)]));
// Compare all original columns/rows, including owner IDs, outcomes, timestamps,
// derived jobs, provider links, immutable receipts, authored work and accounting.
const snapshot = () =>
  JSON.stringify(
    tables.map((table) => [
      table,
      JSON.parse(
        query(
          `select coalesce(jsonb_agg(original order by original::text),'[]'::jsonb) from (select (select jsonb_object_agg(k,to_jsonb(t)->k) from unnest(array[${baselineColumns
            .get(table)
            .map((c) => quote(c.name))
            .join(",")}]) k) as original from ${table} t) original_rows`,
        ),
      ),
    ]),
  );
const before = snapshot();
cli("migration", "up", "--local");
const addedColumns = [];
for (const table of tables) {
  const original = baselineColumns.get(table),
    after = columns(table);
  const names = new Set(original.map((c) => c.name));
  assert.deepEqual(
    after
      .filter((c) => names.has(c.name))
      .map(({ name, type }) => ({ name, type })),
    original.map(({ name, type }) => ({ name, type })),
    `${table}: original column names and types must survive`,
  );
  for (const column of after.filter((c) => !names.has(c.name)))
    addedColumns.push({ table, ...column });
}
assert.deepEqual(
  addedColumns,
  manifest.expectedAddedOriginalTableColumns,
  "New original-table columns/defaults require an explicit reviewed upgrade expectation",
);
assert.equal(
  query("select count(*) from public.conversation_messages where attachments is distinct from '[]'::jsonb"),
  "0",
  "Historical messages must not acquire attachments on upgrade",
);
assert.equal(
  query("select count(*) from public.service_offerings where classroom is distinct from '{}'::jsonb"),
  "0",
  "Existing offerings must start without private instructions or files",
);
assert.equal(
  query(
    "select count(*) from public.lessons where direct_checkout_id is not null",
  ),
  "0",
  "Original lessons must have no direct checkout reservations after upgrade",
);
assert.equal(
  query(
    "select count(*) from public.package_credit_entries where covered_student_id is not null",
  ),
  "0",
  "Existing credit entries must not acquire synthetic beneficiary attribution on upgrade",
);
assert.equal(
  query(
    "select count(*) from public.package_definitions where contextual_student_id is not null",
  ),
  "0",
  "Existing offerings retain their scope after the upgrade",
);
assert.equal(
  query("select count(*) from credit_internal.invoice_package_coverage"),
  "0",
  "The migration must not attach or reserve credits for historical invoices",
);
assert.equal(
  query(
    "select count(*) from public.outbox_messages where delivery_provider_started_at is not null",
  ),
  "0",
  "The Gmail submission fence must leave historical messages unreclassified",
);
assert.equal(
  query(
    "select count(*) from public.outbox_messages where notification_batch_id is not null",
  ),
  "0",
  "Existing queued and historical mail must not join Release F batches",
);
assert.equal(
  query(
    "select count(*) from public.outbox_messages where delivery_mode <> 'held'",
  ),
  "0",
  "Existing outbox rows must begin on hold without changing historical fields",
);
assert.deepEqual(
  history(),
  files.map((f) => f.split("_")[0]),
);
assert.equal(
  snapshot(),
  before,
  "Current-prefix upgrade must preserve every original tracked row byte-for-byte",
);
const candidateOnly = JSON.parse(
  query(
    "select coalesce(json_agg(format('%I.%I',n.nspname,c.relname)),'[]') from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and (n.nspname='discovery_internal' or (n.nspname='workspace_internal' and c.relname like 'student_identity_%'))",
  ),
);
for (const table of candidateOnly)
  if (!tables.includes(table))
    assert.equal(
      query(`select count(*) from ${table}`),
      "0",
      `${table} must not invent historical discovery or identity data`,
    );
if (
  query(
    "select to_regclass('workspace_internal.student_identity_groups') is not null",
  ) === "t"
) {
  query(
    "begin;set local role authenticated;select set_config('request.jwt.claim.sub','e1000000-0000-4000-8000-000000000001',true);do $$begin begin perform public.merge_studio_students('e3000000-0000-4000-8000-000000000001','e3000000-0000-4000-8000-000000000002');raise exception 'EXPECTED_IDENTITY_REVIEW_HOLD';exception when others then if sqlstate<>'P0001' or sqlerrm not like 'REVIEW_REQUIRED%' then raise;end if;end;end$$;rollback;",
  );
  assert.equal(
    snapshot(),
    before,
    "Identity review hold must preserve original history",
  );
}
console.log(
  `Current production-prefix upgrade passed: ${versions.length} baseline + ${files.length - versions.length} additive migrations; ${tables.length} original table families byte-equivalent.`,
);
// Rehearse the MAIL-01B cutover from the exact OPS-01 migration history. The
// old claim interface remains in use before publication and after rollback.
const previousVersion = "20261207151755";
const outboxMigration = "20261207190000_coach_outbox_controls.sql";
if (files.includes(outboxMigration)) {
  const previousFiles = execFileSync(
    "git",
    [
      "ls-tree",
      "-r",
      "--name-only",
      "327b9347122f27916de0bd9d8d2f2048f68b5d1e",
      "supabase/migrations",
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split(/\r?\n/);
  const previousVersions = previousFiles.map(
    (file) => file.split("/").at(-1).split("_")[0],
  );
  assert.equal(previousVersions.at(-1), previousVersion);
  cli("db", "reset", "--local", "--no-seed", "--version", previousVersion);
  assert.deepEqual(history(), previousVersions);
  // Hosted Supabase already grants these worker privileges. The local
  // reset does not carry hosted default grants. Reproduce the relevant
  // existing service role access on the disposable database only.
  query(`
    grant select, update on public.outbox_messages to service_role;
    grant insert on public.delivery_attempts to service_role;
  `);

  const actor = "eb100000-0000-4000-8000-000000000001";
  const studio = "eb100000-0000-4000-8000-000000000002";
  const kept = "eb100000-0000-4000-8000-000000000003";
  const original = "eb100000-0000-4000-8000-000000000004";
  const historical = "eb100000-0000-4000-8000-000000000005";
  const inflight = "eb100000-0000-4000-8000-000000000006";
  const pending = "eb100000-0000-4000-8000-000000000007";
  query(`
    insert into auth.users(id,email) values('${actor}','e2e-mail01b-transition@example.test');
    insert into public.studios(id,name,slug) values('${studio}','Synthetic cutover studio','e2e-mail01b-transition');
    insert into public.memberships(studio_id,user_id,role,display_name) values('${studio}','${actor}','coach','Synthetic coach');
    insert into public.students(id,studio_id,full_name) values('${kept}','${studio}','Synthetic kept student'),('${original}','${studio}','Synthetic duplicate student');
    insert into public.outbox_messages(id,studio_id,student_id,channel,recipient,subject,body,status,delivery_mode) values
      ('${historical}','${studio}','${original}','email','historical@example.test','Preserve historic content','Synthetic historical body','queued','held'),
      ('${inflight}','${studio}',null,'email','manual@example.test','Already claimed at cutover','Synthetic in-flight body','queued','manual');
  `);
  const oldClaim = (...ids) =>
    "begin;set local role service_role;select id from public.claim_intentional_email('manual',5,array[" +
    ids.map((id) => quote(id)).join(",") +
    "]::uuid[]);commit;";
  assert.equal(query(oldClaim(inflight, historical)), inflight);
  const heldBefore = query(
    `select to_jsonb(m)::text from public.outbox_messages m where id='${historical}'`,
  );
  query(
    "begin;\n" +
      readFileSync("supabase/migrations/" + outboxMigration, "utf8") +
      "\ncommit;",
  );
  assert.equal(
    query(
      `select (to_jsonb(m)-'coach_held_at')::text from public.outbox_messages m where id='${historical}'`,
    ),
    heldBefore,
  );
  assert.equal(
    query(`select status from public.outbox_messages where id='${inflight}'`),
    "sending",
  );
  query(`
    update public.outbox_messages set delivery_provider_started_at=now() where id='${inflight}' and status='sending' and delivery_provider_started_at is null;
    insert into public.delivery_attempts(outbox_message_id,provider,provider_reference,succeeded)
      values('${inflight}','mock','one-previous-app-receipt',true);
    update public.outbox_messages set status='sent' where id='${inflight}' and status='sending';
    insert into public.outbox_messages(id,studio_id,channel,recipient,body,status,delivery_mode)
      values('${pending}','${studio}','email','manual@example.test','Synthetic pending body','queued','manual');
  `);
  assert.equal(
    query(
      `select not has_function_privilege('authenticated','public.coach_outbox_action(uuid,uuid,uuid,integer,text,timestamptz)','execute')`,
    ),
    "t",
  );
  assert.equal(
    query(
      `select public.coach_outbox_action('${studio}','${actor}','${pending}',1,'hold')`,
    ),
    "t",
  );
  assert.equal(query(oldClaim(inflight, pending, historical)), "");
  assert.equal(
    query(
      `select public.coach_outbox_action('${studio}','${actor}','${pending}',2,'resume')`,
    ),
    "t",
  );
  assert.equal(query(oldClaim(pending, historical)), pending);
  query(`begin;set local role authenticated;set local "request.jwt.claim.sub" = '${actor}';
    select public.merge_studio_students('${kept}','${original}');commit;`);
  assert.equal(
    query(
      `select student_id from workspace_internal.historical_email_sources where outbox_id='${historical}'`,
    ),
    original,
  );
  assert.equal(
    query(`select count(*) from public.outbox_messages m where m.id='${historical}' and m.student_id='${kept}'
    and m.status='queued' and m.delivery_mode='held' and m.attempts=0 and m.subject='Preserve historic content'
    and not exists(select 1 from public.delivery_attempts a where a.outbox_message_id=m.id)`),
    "1",
  );
  console.log(
    "OPS-01 migration prefix matches production. Previous claim, in-flight settlement, candidate hold, rollback claim and legacy student merge verified.",
  );
}

const householdMigration = "20261210190000_sh_b_administrative_households.sql";
if (files.includes(householdMigration)) {
  const production = "690e26aa8f0e95e08af1ee7a2047b424890af730";
  const productionFiles = execFileSync(
    "git",
    ["ls-tree", "-r", "--name-only", production, "supabase/migrations"],
    { encoding: "utf8" },
  )
    .trim()
    .split(/\r?\n/)
    .map((path) => path.split("/").at(-1));
  const householdPrefix = [...productionFiles, householdMigration];
  assert.deepEqual(files.slice(0, householdPrefix.length), householdPrefix);
  for (const file of productionFiles) {
    const path = `supabase/migrations/${file}`;
    assert.equal(
      digest(readFileSync(path, "utf8").replaceAll("\r\n", "\n")),
      digest(execFileSync("git", ["show", `${production}:${path}`])),
    );
  }
  const productionVersions = productionFiles.map((file) => file.split("_")[0]);
  cli(
    "db",
    "reset",
    "--local",
    "--no-seed",
    "--version",
    productionVersions.at(-1),
  );
  assert.deepEqual(history(), productionVersions);

  const actor = "eb200000-0000-4000-8000-000000000001";
  const studio = "eb200000-0000-4000-8000-000000000002";
  const learner = "eb200000-0000-4000-8000-000000000003";
  const manual = "eb200000-0000-4000-8000-000000000004";
  const held = "eb200000-0000-4000-8000-000000000005";
  query(`
    grant select, update on public.outbox_messages to service_role;
    insert into auth.users(id,email) values('${actor}','e2e-sh-b-coach@example.test');
    insert into public.studios(id,name,slug) values('${studio}','Synthetic SH-B transition','e2e-sh-b-transition');
    insert into public.memberships(studio_id,user_id,role,display_name) values('${studio}','${actor}','coach','Synthetic coach');
    insert into public.students(id,studio_id,full_name,email) values('${learner}','${studio}','Synthetic learner','old@example.test');
    insert into public.outbox_messages(id,studio_id,student_id,channel,recipient,subject,body,status,delivery_mode,event_key) values
      ('${manual}','${studio}','${learner}','email','old@example.test','Reviewed invitation','Synthetic body','queued','manual','manual.portal_invite'),
      ('${held}','${studio}','${learner}','email','old@example.test','Held history','Synthetic body','queued','held','booking.reminder.student');
  `);
  const legacyClaim = () =>
    query(`begin;set local role service_role;
    select id from public.claim_intentional_email('manual',5,array['${manual}','${held}']::uuid[]);rollback;`);
  const beforeOutbox = () =>
    query(
      `select jsonb_agg(to_jsonb(m) order by id) from public.outbox_messages m where id in ('${manual}','${held}');`,
    );
  const originalOutbox = beforeOutbox();
  const mailContracts = () =>
    query(`select md5(string_agg(pg_get_functiondef(p.oid),'' order by p.oid::regprocedure::text))
    from pg_proc p where p.proname in ('claim_intentional_email','claim_forward_email','coach_outbox_action',
      'preserve_historical_outbox','set_studio_email_category','collect_notification_batch');`);
  const originalContracts = mailContracts();
  assert.equal(legacyClaim(), manual);

  cli("migration", "up", "--local");
  assert.deepEqual(
    history(),
    files.map((file) => file.split("_")[0]),
  );
  assert.equal(beforeOutbox(), originalOutbox);
  assert.equal(mailContracts(), originalContracts);
  assert.equal(legacyClaim(), manual);

  const asCoach = (readOrWrite) =>
    query(`begin;set local role authenticated;
    set local "request.jwt.claim.sub" = '${actor}';${readOrWrite}commit;`);
  assert.match(
    asCoach(`select public.coach_manage_household('${studio}','create',jsonb_build_object(
    'name','Reviewed household','students',jsonb_build_array('${learner}')))->>'id';`),
    /^[0-9a-f-]{36}$/,
  );
  assert.equal(
    asCoach(`select public.household_access_states('${learner}')->'items';`),
    "[]",
  );
  query(
    `select public.sync_future_contact_details('${learner}','old@example.test','new@example.test','Synthetic learner','Synthetic learner');`,
  );
  assert.equal(beforeOutbox(), originalOutbox);
  assert.equal(legacyClaim(), manual);
  console.log(
    "Exact PR #145 schema upgraded in place. Legacy account read, mail claims and held rows survived SH-B writes and app rollback.",
  );
}

// The next CI step resets this entire disposable DB before pgTAP/concurrency.
