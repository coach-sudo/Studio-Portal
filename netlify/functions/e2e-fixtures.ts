import type { Config, Context } from "@netlify/functions";
import { createHash, timingSafeEqual } from "node:crypto";
import { findAuthUserByEmail } from "./_shared/auth-users";
import { json } from "./_shared/http";
import { releaseMetadata } from "./_shared/release";
import { serviceClient } from "./_shared/supabase";
import {
  assertE2ERunId,
  assertNonProductionE2EUrl,
  isProductionDeployContext,
} from "../../src/security/e2eSafety";
import type { Database } from "../../src/types/database.generated";
import { queueLessonChangeEmails } from "./_shared/booking-email";

type RoleName = "coach" | "student" | "guardian" | "unrelated" | "signout";
type TableName = keyof Database["public"]["Tables"];
type InsertRow<T extends TableName> = Database["public"]["Tables"][T]["Insert"];

const ids = [
  "coachStudent",
  "student",
  "unrelatedStudent",
  "signoutStudent",
  "guardianContact",
  "membership",
  "coachAccount",
  "studentAccount",
  "guardianAccount",
  "unrelatedAccount",
  "signoutAccount",
  "guardianRelationship",
  "conversation",
  "message",
  "assignment",
  "material",
  "materialLink",
  "packageDefinition",
  "package",
  "payment",
  "actorProfile",
  "actorRevision",
  "freeService",
  "paidService",
  "lessonNoLink",
  "lessonPending",
  "lessonAvailable",
  "lessonCancelled",
  "occurrenceFirst",
  "occurrenceNext",
  "occurrenceSeries",
  "occurrenceBooking",
  "occurrenceStudent",
  "bulkDeleteLesson",
  "bulkArchiveLesson",
  "referredPending",
  "referredEarned",
  "referredRedeemed",
  "bookingPending",
  "bookingEarned",
  "bookingRedeemed",
  "calendarLesson",
  "calendarParticipant",
  "referralPending",
  "referralEarned",
  "referralRedeemed",
  "discountEarned",
  "discountRedeemed",
  "rewardEarned",
  "rewardRedeemed",
  "operationalStudent",
  "operationalContact",
  "operationalPackage",
  "operationalCredit",
  "lessonPaid",
  "lessonDue",
  "lessonCredit",
  "lessonShortfall",
  "operationalReminder",
  "operationalPaymentReminder",
  "operationalSuppressed",
] as const;

type FixtureIds = Record<(typeof ids)[number], string>;

function throwFixtureError(operation: string, error: unknown): never {
  const code =
    error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "UNKNOWN";
  throw new Error(`E2E_FIXTURE_${operation.toUpperCase()}:${code}`, {
    cause: error,
  });
}

export function fixtureId(runId: string, label: string) {
  const hex = createHash("sha256").update(`${runId}:${label}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function fixtureIds(runId: string): FixtureIds {
  return Object.fromEntries(
    ids.map((label) => [label, fixtureId(runId, label)]),
  ) as FixtureIds;
}

function secretMatches(actual: string, expected: string) {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function fixtureCredentials(runId: string, token: string) {
  const suffix = createHash("sha256").update(runId).digest("hex").slice(0, 8);
  const password = `E2e!${createHash("sha256").update(`${token}:${runId}`).digest("base64url").slice(0, 18)}`;
  return Object.fromEntries(
    (
      ["coach", "student", "guardian", "unrelated", "signout"] as RoleName[]
    ).map((role) => [
      role,
      {
        username: `e2e.${role}.${suffix}`,
        email: `e2e-${role}-${suffix}@example.test`,
        password,
      },
    ]),
  ) as Record<RoleName, { username: string; email: string; password: string }>;
}

async function resolveStudio() {
  const db = serviceClient();
  const configuredId =
    Netlify.env.get("E2E_STUDIO_ID") || Netlify.env.get("STUDIO_ID");
  const configuredSlug = Netlify.env.get("STUDIO_SLUG") || "stage-story";
  const query = db.from("studios").select("id,slug,name");
  const result = configuredId
    ? await query.eq("id", configuredId).single()
    : await query.eq("slug", configuredSlug).single();
  if (result.error || !result.data) throw new Error("E2E_STUDIO_UNAVAILABLE");
  return result.data;
}

async function removeAuthUsers(emails: string[]) {
  const db = serviceClient();
  for (const email of emails) {
    const user = await findAuthUserByEmail(db, email);
    if (user) {
      const { error } = await db.auth.admin.deleteUser(user.id);
      if (error) throwFixtureError("auth_user_delete", error);
    }
  }
}

async function cleanup(
  runId: string,
  studioId: string,
  fixture: FixtureIds,
  emails: string[],
) {
  assertE2ERunId(runId);
  const db = serviceClient();
  const operationalStudents = [
    fixture.student,
    fixture.operationalStudent,
    fixture.occurrenceStudent,
  ];
  const queued = await db
    .from("outbox_messages")
    .select("id")
    .eq("studio_id", studioId)
    .in("student_id", operationalStudents);
  if (queued.error) throwFixtureError("outbox_lookup", queued.error);
  const messageIds = (queued.data ?? []).map((item) => item.id);
  if (messageIds.length) {
    const attempts = await db
      .from("delivery_attempts")
      .delete()
      .in("outbox_message_id", messageIds);
    if (attempts.error) throwFixtureError("delivery_cleanup", attempts.error);
  }
  const runs = await db
    .from("automation_runs")
    .delete()
    .eq("studio_id", studioId)
    .in("entity_id", [...Object.values(fixture), ...messageIds]);
  if (runs.error) throwFixtureError("automation_cleanup", runs.error);
  const messages = await db
    .from("outbox_messages")
    .delete()
    .eq("studio_id", studioId)
    .in("student_id", operationalStudents);
  if (messages.error) throwFixtureError("outbox_cleanup", messages.error);
  const ruleAudit = await db
    .from("audit_events")
    .delete()
    .eq("studio_id", studioId)
    .like("correlation_id", `${runId}:%`);
  if (ruleAudit.error) throwFixtureError("rule_audit_cleanup", ruleAudit.error);
  const { data: assets, error: assetError } = await db
    .from("file_assets")
    .select("id,storage_path")
    .eq("studio_id", studioId)
    .ilike("original_name", `${runId}-%`);
  if (assetError) throwFixtureError("asset_lookup", assetError);
  const storagePaths = (assets || []).map((asset) => asset.storage_path);
  const { data: uploadedMaterials, error: uploadedMaterialError } = await db
    .from("materials")
    .select("id")
    .eq("studio_id", studioId)
    .ilike("title", `${runId}%`);
  if (uploadedMaterialError)
    throwFixtureError("material_lookup", uploadedMaterialError);
  const { data: libraryOptions, error: optionError } = await db
    .from("material_options")
    .select("id")
    .eq("studio_id", studioId)
    .ilike("name", `${runId}%`);
  if (optionError) throwFixtureError("library_option_lookup", optionError);
  const { data: libraryLinks, error: linkError } = uploadedMaterials?.length
    ? await db
        .from("material_links")
        .select("id")
        .in(
          "material_id",
          uploadedMaterials.map((material) => material.id),
        )
    : { data: [], error: null };
  if (linkError) throwFixtureError("library_link_lookup", linkError);
  const { data: conversationMessages, error: conversationMessageError } =
    await db
      .from("conversation_messages")
      .select("id")
      .eq("conversation_id", fixture.conversation);
  if (conversationMessageError)
    throwFixtureError("conversation_message_lookup", conversationMessageError);
  const auditEntityIds = [
    ...Object.values(fixture),
    ...messageIds,
    ...(assets || []).map((asset) => asset.id),
    ...(uploadedMaterials || []).map((material) => material.id),
    ...(libraryOptions || []).map((option) => option.id),
    ...(libraryLinks || []).map((link) => link.id),
    ...(conversationMessages || []).map((message) => message.id),
  ];
  const { error: auditError } = await db
    .from("audit_events")
    .delete()
    .eq("studio_id", studioId)
    .in("entity_id", auditEntityIds);
  if (auditError) throwFixtureError("audit_cleanup", auditError);
  if (storagePaths.length) {
    const { error } = await db.storage
      .from("studio-materials")
      .remove(storagePaths);
    if (error) throwFixtureError("storage_remove", error);
  }

  const deleteIds = async (table: string, values: string[]) => {
    const { error } = await db.from(table).delete().in("id", values);
    if (error) throwFixtureError(`delete_${table}`, error);
  };
  // Only these isolated, non-production fixture owners are eligible for cleanup.
  const financeOwners = [
    fixture.student,
    fixture.operationalStudent,
    fixture.occurrenceStudent,
  ];
  const invoiceLookup = await db
    .from("studio_invoices")
    .select("id")
    .eq("studio_id", studioId)
    .in("student_id", financeOwners);
  if (invoiceLookup.error)
    throwFixtureError("invoice_lookup", invoiceLookup.error);
  const invoiceIds = (invoiceLookup.data ?? []).map((i) => i.id);
  if (invoiceIds.length) {
    const detach = await db
      .from("lessons")
      .update({ invoice_id: null, invoice_payment_pending: false })
      .eq("studio_id", studioId)
      .in("invoice_id", invoiceIds);
    if (detach.error) throwFixtureError("invoice_detach", detach.error);
    const settlements = await db
      .from("invoice_settlements")
      .delete()
      .in("invoice_id", invoiceIds);
    if (settlements.error)
      throwFixtureError("invoice_settlement_cleanup", settlements.error);
    await deleteIds("studio_invoices", invoiceIds);
    const invoiceAudit = await db
      .from("audit_events")
      .delete()
      .eq("studio_id", studioId)
      .in("entity_id", invoiceIds);
    if (invoiceAudit.error)
      throwFixtureError("invoice_audit_cleanup", invoiceAudit.error);
  }
  const fixturePackages = await db
    .from("packages")
    .select("id")
    .in("student_id", financeOwners);
  if (fixturePackages.error)
    throwFixtureError("invoice_package_lookup", fixturePackages.error);
  const packageIds = (fixturePackages.data ?? []).map((p) => p.id);
  if (packageIds.length) {
    if (Netlify.env.get("E2E_EPHEMERAL") === "true") {
      const attempts = await db
        .from("package_purchase_attempts")
        .delete()
        .eq("studio_id", studioId)
        .eq("student_id", fixture.student)
        .eq("definition_id", fixture.packageDefinition)
        .in("package_id", packageIds);
      if (attempts.error)
        throwFixtureError("package_purchase_attempt_cleanup", attempts.error);
    }
    const ledger = await db
      .from("package_credit_entries")
      .delete()
      .in("package_id", packageIds);
    if (ledger.error) throwFixtureError("invoice_credit_cleanup", ledger.error);
    const detached = await db
      .from("lessons")
      .update({ package_id: null })
      .eq("studio_id", studioId)
      .in("package_id", packageIds);
    if (detached.error)
      throwFixtureError("invoice_credit_detach", detached.error);
    await deleteIds(
      "packages",
      packageIds.filter(
        (id) => ![fixture.package, fixture.operationalPackage].includes(id),
      ),
    );
  }
  const fixturePayments = await db
    .from("payment_entries")
    .delete()
    .in("student_id", financeOwners);
  if (fixturePayments.error)
    throwFixtureError("invoice_payment_cleanup", fixturePayments.error);

  const { error: materialError } = await db
    .from("materials")
    .delete()
    .eq("studio_id", studioId)
    .ilike("title", `${runId}%`);
  if (materialError) throwFixtureError("material_cleanup", materialError);
  if (libraryOptions?.length)
    await deleteIds(
      "material_options",
      libraryOptions.map((option) => option.id),
    );
  if (assets?.length)
    await deleteIds(
      "file_assets",
      assets.map((asset) => asset.id),
    );

  await deleteIds("referral_rewards", [
    fixture.rewardEarned,
    fixture.rewardRedeemed,
  ]);
  await deleteIds("referrals", [
    fixture.referralPending,
    fixture.referralEarned,
    fixture.referralRedeemed,
  ]);
  await deleteIds("lesson_participants", [fixture.calendarParticipant]);
  const bulkCleanup = await db.rpc("cleanup_lesson_bulk_fixture", {
    p_run: runId,
    p_studio: studioId,
  });
  if (bulkCleanup.error)
    throwFixtureError("lesson_bulk_cleanup", bulkCleanup.error);
  await deleteIds("lessons", [
    fixture.bulkDeleteLesson,
    fixture.bulkArchiveLesson,
  ]);
  const lessonChangeCleanup = await db.rpc("cleanup_lesson_change_fixture", {
    p_run: runId,
    p_studio: studioId,
  });
  if (lessonChangeCleanup.error)
    throwFixtureError("lesson_change_cleanup", lessonChangeCleanup.error);
  await deleteIds("lessons", [fixture.calendarLesson]);
  await deleteIds("bookings", [
    fixture.occurrenceBooking,
    fixture.bookingPending,
    fixture.bookingEarned,
    fixture.bookingRedeemed,
  ]);
  await deleteIds("discount_codes", [
    fixture.discountEarned,
    fixture.discountRedeemed,
  ]);
  const { error: messageError } = await db
    .from("conversation_messages")
    .delete()
    .eq("conversation_id", fixture.conversation);
  if (messageError) throwFixtureError("message_cleanup", messageError);
  await deleteIds("conversations", [fixture.conversation]);
  await deleteIds("payment_entries", [fixture.payment]);
  // This feature adds real fixture reservations. The canonical ledger intentionally
  // RESTRICTs package deletion; remove only entries owned by these fixture packages.
  const creditCleanup = await db
    .from("package_credit_entries")
    .delete()
    .in("package_id", [fixture.package, fixture.operationalPackage]);
  if (creditCleanup.error)
    throwFixtureError("credit_cleanup", creditCleanup.error);
  await deleteIds("packages", [fixture.package, fixture.operationalPackage]);
  await deleteIds("package_definitions", [fixture.packageDefinition]);
  const { error: detachRevisionError } = await db
    .from("actor_profiles")
    .update({ published_revision_id: null })
    .eq("id", fixture.actorProfile);
  if (detachRevisionError)
    throwFixtureError("actor_revision_detach", detachRevisionError);
  await deleteIds("actor_profile_revisions", [fixture.actorRevision]);
  await deleteIds("actor_profiles", [fixture.actorProfile]);
  await deleteIds("assignments", [fixture.assignment]);
  await deleteIds("materials", [fixture.material]);
  await deleteIds("lessons", [
    fixture.occurrenceFirst,
    fixture.occurrenceNext,
    fixture.lessonNoLink,
    fixture.lessonPending,
    fixture.lessonAvailable,
    fixture.lessonCancelled,
    fixture.lessonPaid,
    fixture.lessonDue,
    fixture.lessonCredit,
    fixture.lessonShortfall,
  ]);
  await deleteIds("recurring_series", [fixture.occurrenceSeries]);
  await deleteIds("booking_services", [
    fixture.freeService,
    fixture.paidService,
  ]);
  await deleteIds("student_relationships", [fixture.guardianRelationship]);
  await deleteIds("portal_accounts", [
    fixture.coachAccount,
    fixture.studentAccount,
    fixture.guardianAccount,
    fixture.unrelatedAccount,
    fixture.signoutAccount,
  ]);
  await deleteIds("linked_contacts", [
    fixture.guardianContact,
    fixture.operationalContact,
  ]);
  await deleteIds("memberships", [fixture.membership]);
  const creditAccounts = await db
    .from("student_credit_accounts")
    .delete()
    .in("student_id", [
      fixture.coachStudent,
      fixture.student,
      fixture.unrelatedStudent,
      fixture.signoutStudent,
      fixture.referredPending,
      fixture.referredEarned,
      fixture.referredRedeemed,
      fixture.operationalStudent,
      fixture.occurrenceStudent,
    ]);
  if (creditAccounts.error)
    throwFixtureError("credit_account_cleanup", creditAccounts.error);
  for (const studentId of [
    fixture.coachStudent,
    fixture.student,
    fixture.unrelatedStudent,
    fixture.signoutStudent,
    fixture.referredPending,
    fixture.referredEarned,
    fixture.referredRedeemed,
    fixture.operationalStudent,
    fixture.occurrenceStudent,
  ]) {
    const result = await db.rpc("cleanup_credit_coverage_fixture", {
      p_student: studentId,
      p_run: runId,
    });
    if (result.error)
      throwFixtureError("credit_recovery_cleanup", result.error);
  }
  await deleteIds("students", [
    fixture.coachStudent,
    fixture.student,
    fixture.unrelatedStudent,
    fixture.signoutStudent,
    fixture.referredPending,
    fixture.referredEarned,
    fixture.referredRedeemed,
    fixture.operationalStudent,
    fixture.occurrenceStudent,
  ]);
  await removeAuthUsers(emails);
}

async function upsertAuthUser(
  email: string,
  password: string,
  displayName: string,
) {
  const db = serviceClient();
  const existing = await findAuthUserByEmail(db, email);
  if (existing) {
    const { data, error } = await db.auth.admin.updateUserById(existing.id, {
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName, e2e: true },
    });
    if (error) throwFixtureError("auth_user_update", error);
    return data.user;
  }
  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: displayName, e2e: true },
  });
  if (error) throwFixtureError("auth_user_create", error);
  return data.user;
}

async function setup(
  runId: string,
  studioId: string,
  fixture: FixtureIds,
  token: string,
) {
  const db = serviceClient();
  const accounts = fixtureCredentials(runId, token);
  await cleanup(
    runId,
    studioId,
    fixture,
    Object.values(accounts).map((item) => item.email),
  );
  const users = {
    coach: await upsertAuthUser(
      accounts.coach.email,
      accounts.coach.password,
      "E2E Coach",
    ),
    student: await upsertAuthUser(
      accounts.student.email,
      accounts.student.password,
      "E2E Student",
    ),
    guardian: await upsertAuthUser(
      accounts.guardian.email,
      accounts.guardian.password,
      "E2E Guardian",
    ),
    unrelated: await upsertAuthUser(
      accounts.unrelated.email,
      accounts.unrelated.password,
      "E2E Unrelated Student",
    ),
    signout: await upsertAuthUser(
      accounts.signout.email,
      accounts.signout.password,
      "E2E Sign-out Student",
    ),
  };
  const now = Date.now();
  const iso = (minutes: number) =>
    new Date(now + minutes * 60_000).toISOString();
  const operationalDay = new Date(now);
  operationalDay.setUTCHours(16, 0, 0, 0);
  // Keep these slots separate from the joining lesson at now + 10 minutes.
  operationalDay.setUTCDate(operationalDay.getUTCDate() + 1);
  const operationalIso = (minutes: number) =>
    new Date(operationalDay.getTime() + minutes * 60000).toISOString();
  const studentRows = [
    {
      id: fixture.occurrenceStudent,
      studio_id: studioId,
      full_name: `${runId} Occurrence student`,
      preferred_name: "Occurrence student",
      email: `e2e-occurrence-${runId.slice(-8)}@example.test`,
      status: "active",
      portal_enabled: false,
    },
    {
      id: fixture.coachStudent,
      studio_id: studioId,
      user_id: users.coach.id,
      full_name: `${runId} Coach Account`,
      preferred_name: "Coach",
      email: accounts.coach.email,
      portal_enabled: true,
      portal_username: accounts.coach.username,
      referral_code: `E2ECOACH${runId.slice(-4).toUpperCase()}`,
      status: "active",
    },
    {
      id: fixture.student,
      studio_id: studioId,
      user_id: users.student.id,
      full_name: `${runId} Student`,
      preferred_name: "E2E Student",
      email: accounts.student.email,
      guardian_name: "E2E Guardian",
      guardian_email: accounts.guardian.email,
      portal_enabled: true,
      portal_username: accounts.student.username,
      referral_code: `E2ESTUDENT${runId.slice(-4).toUpperCase()}`,
      actor_page_eligible: true,
      status: "active",
    },
    {
      id: fixture.unrelatedStudent,
      studio_id: studioId,
      user_id: users.unrelated.id,
      full_name: `${runId} Unrelated`,
      preferred_name: "Unrelated",
      email: accounts.unrelated.email,
      portal_enabled: true,
      portal_username: accounts.unrelated.username,
      referral_code: `E2EOTHER${runId.slice(-4).toUpperCase()}`,
      status: "active",
    },
    {
      id: fixture.signoutStudent,
      studio_id: studioId,
      user_id: users.signout.id,
      full_name: `${runId} Sign-out Student`,
      preferred_name: "E2E Sign-out Student",
      email: accounts.signout.email,
      portal_enabled: true,
      portal_username: accounts.signout.username,
      referral_code: `E2ESIGNOUT${runId.slice(-4).toUpperCase()}`,
      status: "active",
    },
    {
      id: fixture.operationalStudent,
      studio_id: studioId,
      full_name: `${runId} Operational minor`,
      preferred_name: "Operational minor",
      email: `e2e-minor-${runId.slice(-8)}@example.test`,
      is_minor: true,
      status: "active",
      portal_enabled: false,
    },
    ...(["Pending", "Earned", "Redeemed"] as const).map((label) => ({
      id: fixture[`referred${label}`],
      studio_id: studioId,
      full_name: `${runId} Referred ${label}`,
      email: `e2e-referred-${label.toLowerCase()}-${runId.slice(-8)}@example.test`,
      portal_enabled: false,
      referral_code: `E2E${label.toUpperCase()}${runId.slice(-4).toUpperCase()}`,
      status: "active" as const,
    })),
  ] satisfies InsertRow<"students">[];
  const { error: studentsError } = await db
    .from("students")
    .upsert(studentRows, { defaultToNull: false });
  if (studentsError) throwFixtureError("students", studentsError);

  const { error: membershipError } = await db.from("memberships").upsert({
    id: fixture.membership,
    studio_id: studioId,
    user_id: users.coach.id,
    display_name: "E2E Coach",
    role: "coach",
  });
  if (membershipError) throwFixtureError("membership", membershipError);

  // The paid booking journey needs an enabled location on the disposable stack.
  if (Netlify.env.get("E2E_EPHEMERAL") === "true" &&
      /^http:\/\/(127\.0\.0\.1|localhost):/.test(Netlify.env.get("SUPABASE_URL") || "")) {
    const actor = users.coach.id;
    const current = await db.rpc("ip01_arrival", {
      p: { op: "settings", actor, studio: studioId },
    });
    if (current.error) throwFixtureError("arrival settings", current.error);
    if (current.data && typeof current.data === "object" && !Array.isArray(current.data) && !current.data.revision) {
      const saved = await db.rpc("ip01_arrival", {
        p: { op: "save", actor, studio: studioId, enabled: true,
          details: { city: "Example District", message: "Directions after payment.",
            street: "Synthetic street", country: "Example country", entry: "Synthetic instructions" } },
      });
      if (saved.error) throwFixtureError("arrival fixture", saved.error);
    }
  }

  // Seed the deterministic authorization row before the linked contact. The
  // linked-contact trigger then updates this row in place instead of creating
  // a random relationship id that fixture cleanup could not target.
  const { error: relationshipError } = await db
    .from("student_relationships")
    .upsert({
      id: fixture.guardianRelationship,
      student_id: fixture.student,
      user_id: users.guardian.id,
      relationship: "guardian",
      can_view_finance: true,
      can_view_schedule: true,
      can_view_work: true,
      can_manage_profile: true,
      can_manage_lessons: true,
    });
  if (relationshipError)
    throwFixtureError("student_relationship", relationshipError);

  const { error: contactError } = await db.from("linked_contacts").upsert({
    id: fixture.guardianContact,
    studio_id: studioId,
    student_id: fixture.student,
    user_id: users.guardian.id,
    full_name: "E2E Guardian",
    email: accounts.guardian.email,
    relationship_type: "guardian",
    relationship_label: "Guardian",
    portal_enabled: true,
    can_view_finance: true,
    can_view_schedule: true,
    can_view_work: true,
    can_manage_profile: true,
    can_manage_lessons: true,
    is_primary_payer: true,
    is_primary_scheduling_contact: true,
    receives_financial_escalations: true,
  });
  if (contactError) throwFixtureError("linked_contact", contactError);
  const operationalContact = await db.from("linked_contacts").upsert({
    id: fixture.operationalContact,
    studio_id: studioId,
    student_id: fixture.operationalStudent,
    full_name: "E2E Primary payer",
    email: accounts.guardian.email,
    relationship_type: "guardian",
    portal_enabled: true,
    can_view_finance: true,
    can_view_schedule: true,
    can_view_work: false,
    can_receive_notifications: true,
    is_primary_payer: true,
    is_primary_scheduling_contact: true,
    receives_financial_escalations: true,
    notification_preferences: {
      lessonReminders: true,
      scheduleChanges: true,
      lessonContent: false,
      assignments: false,
      packageBalance: true,
      payments: true,
      accountAccess: true,
    },
  });
  if (operationalContact.error)
    throwFixtureError("operational_contact", operationalContact.error);

  const portalRows = [
    {
      id: fixture.coachAccount,
      studio_id: studioId,
      student_id: fixture.coachStudent,
      user_id: users.coach.id,
      account_type: "student",
      username: accounts.coach.username,
      email: accounts.coach.email,
      must_change_password: false,
    },
    {
      id: fixture.studentAccount,
      studio_id: studioId,
      student_id: fixture.student,
      user_id: users.student.id,
      account_type: "student",
      username: accounts.student.username,
      email: accounts.student.email,
      must_change_password: false,
    },
    {
      id: fixture.guardianAccount,
      studio_id: studioId,
      student_id: fixture.student,
      linked_contact_id: fixture.guardianContact,
      user_id: users.guardian.id,
      account_type: "guardian",
      username: accounts.guardian.username,
      email: accounts.guardian.email,
      must_change_password: false,
    },
    {
      id: fixture.unrelatedAccount,
      studio_id: studioId,
      student_id: fixture.unrelatedStudent,
      user_id: users.unrelated.id,
      account_type: "student",
      username: accounts.unrelated.username,
      email: accounts.unrelated.email,
      must_change_password: false,
    },
    {
      id: fixture.signoutAccount,
      studio_id: studioId,
      student_id: fixture.signoutStudent,
      user_id: users.signout.id,
      account_type: "student",
      username: accounts.signout.username,
      email: accounts.signout.email,
      must_change_password: false,
    },
  ] satisfies InsertRow<"portal_accounts">[];
  const { error: portalError } = await db
    .from("portal_accounts")
    .upsert(portalRows);
  if (portalError) throwFixtureError("portal_accounts", portalError);

  const services = [
    {
      id: fixture.freeService,
      studio_id: studioId,
      slug: `${runId}-free-introduction`,
      name: `${runId} Free introduction`,
      description: "Deterministic E2E free booking service",
      category: "private",
      duration_minutes: 30,
      price_minor: 0,
      deposit_minor: 0,
      deposit_type: "full",
      capacity: 1,
      default_location: "google_meet",
      location_options: ["google_meet"],
      minimum_notice_hours: 0,
      booking_horizon_days: 90,
      published: true,
    },
    {
      id: fixture.paidService,
      studio_id: studioId,
      slug: `${runId}-paid-coaching`,
      name: `${runId} Paid coaching`,
      description: "Deterministic E2E paid booking service",
      category: "private",
      duration_minutes: 60,
      price_minor: 7500,
      deposit_minor: 2500,
      deposit_type: "fixed",
      capacity: 1,
      default_location: "google_meet",
      location_options: ["google_meet", "in_person"],
      location_price_adjustments: { in_person: 1500 },
      minimum_notice_hours: 0,
      booking_horizon_days: 90,
      published: true,
    },
  ] satisfies InsertRow<"booking_services">[];
  const { error: serviceError } = await db
    .from("booking_services")
    .upsert(services, { defaultToNull: false });
  if (serviceError) throwFixtureError("booking_services", serviceError);

  const lessonBase = {
    studio_id: studioId,
    student_id: fixture.student,
    location_label: "Google Meet",
    location_type: "virtual",
    meeting_provider: "google_meet",
    source_provider: "studio",
    payment_status: "paid",
    price_minor: 7500,
    paid_minor: 7500,
  } satisfies Omit<
    InsertRow<"lessons">,
    "id" | "topic" | "starts_at" | "ends_at" | "status" | "join_url"
  >;
  const { error: lessonsError } = await db.from("lessons").upsert([
    {
      ...lessonBase,
      id: fixture.lessonNoLink,
      topic: `${runId} No meeting link`,
      starts_at: iso(2880),
      ends_at: iso(2940),
      status: "scheduled",
      join_url: null,
    },
    {
      ...lessonBase,
      id: fixture.lessonPending,
      topic: `${runId} Meet pending`,
      starts_at: iso(4320),
      ends_at: iso(4380),
      status: "scheduled",
      join_url: null,
    },
    {
      ...lessonBase,
      id: fixture.lessonAvailable,
      topic: `${runId} Meet available`,
      starts_at: iso(10),
      ends_at: iso(70),
      status: "scheduled",
      join_url: "https://meet.google.com/e2e-safe-fixture",
    },
    {
      ...lessonBase,
      id: fixture.lessonCancelled,
      topic: `${runId} Cancelled lesson`,
      starts_at: iso(-1440),
      ends_at: iso(-1380),
      status: "cancelled",
      join_url: null,
    },
  ]);
  if (lessonsError) throwFixtureError("lessons", lessonsError);

  const seriesFixture = await db.from("recurring_series").upsert({
    id: fixture.occurrenceSeries,
    studio_id: studioId,
    student_id: fixture.occurrenceStudent,
    service_id: fixture.freeService,
    kind: "fixed",
    cadence: "weekly",
    starts_on: iso(57600),
    occurrence_count: 2,
    payment_policy: "pay_later",
    status: "active",
  });
  if (seriesFixture.error)
    throwFixtureError("occurrence_series", seriesFixture.error);
  const bookingFixture = await db.from("bookings").upsert({
    id: fixture.occurrenceBooking,
    studio_id: studioId,
    student_id: fixture.occurrenceStudent,
    service_id: fixture.freeService,
    series_id: fixture.occurrenceSeries,
    reference: `${runId}-occurrence`,
    guest_name: `${runId} Student`,
    guest_email: `e2e-occurrence-${runId.slice(-8)}@example.test`,
    starts_at: iso(57600),
    ends_at: iso(57660),
    timezone: "America/New_York",
    location: "in_person",
    status: "confirmed",
    payment_policy: "pay_later",
    payment_status: "due",
    total_minor: 0,
    policy_snapshot: { cancellationWindowHours: 36, rescheduleLimit: 5 },
    manage_token_hash: `${runId}-occurrence-token`,
  });
  if (bookingFixture.error)
    throwFixtureError("occurrence_booking", bookingFixture.error);
  for (const [id, minutes, status] of [
    [fixture.bulkDeleteLesson, 62000, "scheduled"],
    [fixture.bulkArchiveLesson, 62200, "cancelled"],
  ] as const) {
    const row = await db.from("lessons").upsert({
      id,
      studio_id: studioId,
      student_id: fixture.occurrenceStudent,
      topic: `${runId} Bulk ${status}`,
      starts_at: iso(minutes),
      ends_at: iso(minutes + 60),
      status,
      source_provider: "studio",
      location_type: "in_person",
      location_label: "Studio",
      meeting_provider: null,
      payment_status: "untracked",
      price_minor: 0,
      paid_minor: 0,
    });
    if (row.error) throwFixtureError("bulk_lesson", row.error);
  }
  for (const [id, minutes] of [
    [fixture.occurrenceFirst, 57600],
    [fixture.occurrenceNext, 67680],
  ] as const) {
    const occurrence = await db.from("lessons").upsert({
      ...lessonBase,
      student_id: fixture.occurrenceStudent,
      id,
      series_id: fixture.occurrenceSeries,
      topic: `${runId} Occurrence ${id === fixture.occurrenceFirst ? "first" : "next"}`,
      starts_at: iso(minutes),
      ends_at: iso(minutes + 60),
      status: "scheduled",
      source_provider: "studio",
      location_type: "in_person",
      location_label: "Studio",
      meeting_provider: null,
      payment_status: "untracked",
      price_minor: 0,
      paid_minor: 0,
    });
    if (occurrence.error)
      throwFixtureError("occurrence_lesson", occurrence.error);
    const participation = await db.from("lesson_participants").upsert(
      {
        lesson_id: id,
        student_id: fixture.occurrenceStudent,
        booking_id: fixture.occurrenceBooking,
        display_name: `${runId} Student`,
        email: `e2e-occurrence-${runId.slice(-8)}@example.test`,
        status: "confirmed",
      },
      { onConflict: "lesson_id,email" },
    );
    if (participation.error)
      throwFixtureError("occurrence_participant", participation.error);
  }

  const { error: assignmentError } = await db.from("assignments").upsert({
    id: fixture.assignment,
    student_id: fixture.student,
    lesson_id: fixture.lessonPending,
    title: `${runId} Current work`,
    details: "Deterministic assignment visible only to the fixture household.",
    category: "Practice",
    status: "assigned",
    due_at: iso(5760),
  });
  if (assignmentError) throwFixtureError("assignment", assignmentError);
  const { error: materialError } = await db.from("materials").upsert({
    id: fixture.material,
    studio_id: studioId,
    owner_student_id: fixture.student,
    title: `${runId} Fixture material`,
    caption: "Safe non-private E2E material",
    category: "Script",
    external_url: "https://example.com/e2e-fixture",
    media_kind: "link",
    status: "active",
    approval_status: "not_public",
  });
  if (materialError) throwFixtureError("material", materialError);
  const { error: materialLinkError } = await db.from("material_links").upsert({
    id: fixture.materialLink,
    material_id: fixture.material,
    student_id: fixture.student,
    role: "library",
    visible_to_student: true,
    status: "active",
  });
  if (materialLinkError) throwFixtureError("material_link", materialLinkError);

  const stripeTest = /^(sk|rk)_test_/.test(
    Netlify.env.get("STRIPE_SECRET_KEY") ?? "",
  );
  const smokePrice = Netlify.env.get("CI_STRIPE_SMOKE_PRICE_ID");
  const hasStripeSandboxOffer =
    stripeTest && Netlify.env.get("E2E_EPHEMERAL") === "true" && !!smokePrice;
  const { error: packageDefinitionError } = await db
    .from("package_definitions")
    .upsert({
      id: fixture.packageDefinition,
      studio_id: studioId,
      name: `${runId} Four-session package`,
      description: "E2E payment fixture",
      session_count: 4,
      session_duration_minutes: 60,
      price_minor: 28000,
      discount_type: "percent",
      discount_basis_points: 1250,
      expiration_days: 90,
      recurring_eligible: true,
      benefit_text: "Includes a coach-authored E2E package benefit.",
      visibility: "public",
      active: true,
      direct_purchase: true,
      pricing_status: hasStripeSandboxOffer ? "current" : "legacy",
      eligible_service_ids: [fixture.paidService],
    });
  if (packageDefinitionError)
    throwFixtureError("package_definition", packageDefinitionError);
  if (hasStripeSandboxOffer && smokePrice) {
    if (!/^price_[A-Za-z0-9]+$/.test(smokePrice))
      throw new Error("CI Stripe smoke price ID is invalid.");
    const { error: billingOptionError } = await db
      .from("package_billing_options")
      .upsert(
        {
          studio_id: studioId,
          definition_id: fixture.packageDefinition,
          renewal_mode: "one_time",
          stripe_price_id: smokePrice,
        },
        { onConflict: "definition_id,renewal_mode" },
      );
    if (billingOptionError)
      throwFixtureError("stripe_smoke_price", billingOptionError);
  }
  const { error: packageError } = await db.from("packages").upsert({
    id: fixture.package,
    student_id: fixture.student,
    definition_id: fixture.packageDefinition,
    name: `${runId} Four-session package`,
    credit_quantity: 4,
    price_minor: 28000,
    auto_apply: true,
    expires_at: iso(60 * 24 * 90),
  });
  if (packageError) throwFixtureError("package", packageError);
  const operationalPackage = await db.from("packages").upsert({
    id: fixture.operationalPackage,
    student_id: fixture.operationalStudent,
    definition_id: fixture.packageDefinition,
    name: `${runId} Forecast package`,
    credit_quantity: 1,
    price_minor: 7000,
    auto_apply: true,
    expires_at: iso(60 * 24 * 90),
  });
  if (operationalPackage.error)
    throwFixtureError("operational_package", operationalPackage.error);
  const operationalCredit = await db.from("package_credit_entries").upsert({
    id: fixture.operationalCredit,
    package_id: fixture.operationalPackage,
    kind: "purchase",
    quantity: 1,
    reason: `${runId} deterministic credit purchase`,
    idempotency_key: `${runId}:operational-credit`,
  });
  if (operationalCredit.error)
    throwFixtureError("operational_credit", operationalCredit.error);
  const opsBase = {
    ...lessonBase,
    student_id: fixture.operationalStudent,
    join_url: "https://meet.google.com/e2e-safe-fixture",
    preparation: { planned: true, setupReady: true, materialsReady: true },
    status: "scheduled",
  };
  const operationalLessons = await db.from("lessons").upsert([
    {
      ...opsBase,
      id: fixture.lessonPaid,
      topic: `${runId} Paid readiness`,
      starts_at: operationalIso(0),
      ends_at: operationalIso(60),
    },
    {
      ...opsBase,
      id: fixture.lessonDue,
      topic: `${runId} Payment due readiness`,
      starts_at: operationalIso(80),
      ends_at: operationalIso(140),
      payment_status: "due",
      paid_minor: 0,
    },
    {
      ...opsBase,
      id: fixture.lessonCredit,
      topic: `${runId} Package covered readiness`,
      starts_at: operationalIso(160),
      ends_at: operationalIso(220),
      service_id: fixture.paidService,
      payment_status: "untracked",
      paid_minor: 0,
    },
    {
      ...opsBase,
      id: fixture.lessonShortfall,
      topic: `${runId} Package shortfall readiness`,
      starts_at: operationalIso(240),
      ends_at: operationalIso(300),
      service_id: fixture.paidService,
      payment_status: "due",
      paid_minor: 0,
    },
  ]);
  if (operationalLessons.error)
    throwFixtureError("operational_lessons", operationalLessons.error);
  const reservation = await db.rpc("reserve_package_credit_for_lesson", {
    p_lesson_id: fixture.lessonCredit,
  });
  if (reservation.error)
    throwFixtureError("operational_reservation", reservation.error);
  const opsMessages = await db.from("outbox_messages").upsert(
    [
      {
        id: fixtureId(runId, "shortfall-reminder"),
        studio_id: studioId,
        student_id: fixture.operationalStudent,
        lesson_id: fixture.lessonShortfall,
        recipient: accounts.guardian.email,
        channel: "email",
        subject: `${runId} Original shortfall reminder`,
        body: "Your lesson is coming up.",
        status: "queued",
        send_at: iso(60),
        event_key: "booking.reminder.student",
        recipient_intent: "lesson_reminder",
        entity_snapshot: {
          startsAt: operationalIso(240),
          endsAt: operationalIso(300),
        },
        dedupe_key: `${runId}:shortfall-reminder`,
      },
      {
        id: fixture.operationalReminder,
        studio_id: studioId,
        student_id: fixture.operationalStudent,
        lesson_id: fixture.lessonDue,
        recipient: accounts.guardian.email,
        channel: "email",
        subject: `${runId} Future lesson reminder`,
        body: "Your lesson is coming up.",
        status: "queued",
        send_at: iso(60),
        event_key: "booking.reminder.student",
        recipient_intent: "lesson_reminder",
        entity_snapshot: {
          startsAt: operationalIso(80),
          endsAt: operationalIso(140),
        },
        dedupe_key: `${runId}:lesson-reminder`,
      },
      {
        id: fixture.operationalPaymentReminder,
        studio_id: studioId,
        student_id: fixture.operationalStudent,
        lesson_id: fixture.lessonDue,
        recipient: accounts.guardian.email,
        channel: "email",
        subject: `${runId} Future payment reminder`,
        body: "Please review your recorded balance.",
        status: "queued",
        send_at: iso(60),
        event_key: "payment.due.student",
        recipient_intent: "payment_due",
        dedupe_key: `${runId}:payment-reminder`,
      },
      {
        id: fixture.operationalSuppressed,
        studio_id: studioId,
        student_id: fixture.operationalStudent,
        lesson_id: fixture.lessonPaid,
        recipient: accounts.guardian.email,
        channel: "email",
        subject: `${runId} Suppressed payment reminder`,
        body: "Retained fixture history.",
        status: "cancelled",
        send_at: iso(-60),
        event_key: "payment.due.student",
        recipient_intent: "payment_due",
        suppression_reason: "payment_received",
        dedupe_key: `${runId}:suppressed-reminder`,
      },
    ],
    { defaultToNull: false },
  );
  if (opsMessages.error)
    throwFixtureError("operational_outbox", opsMessages.error);
  const { error: paymentError } = await db.from("payment_entries").upsert({
    id: fixture.payment,
    student_id: fixture.student,
    package_id: fixture.package,
    amount_minor: 28000,
    kind: "payment",
    reason: `${runId} fixture payment`,
  });
  if (paymentError) throwFixtureError("payment", paymentError);

  const actorContent = {
    displayName: "E2E Actor",
    headline: "E2E Actor",
    bio: "Published deterministic actor profile.",
    location: "New York, NY",
    sections: [],
  };
  const { error: profileError } = await db.from("actor_profiles").upsert({
    id: fixture.actorProfile,
    student_id: fixture.student,
    display_name: "E2E Actor",
    slug: `${runId}-actor`,
    bio: "Published deterministic actor profile.",
    draft_content: actorContent,
    status: "published",
    published_revision_id: null,
  });
  if (profileError) throwFixtureError("actor_profile", profileError);
  const { error: revisionError } = await db
    .from("actor_profile_revisions")
    .upsert({
      id: fixture.actorRevision,
      actor_profile_id: fixture.actorProfile,
      revision_number: 1,
      content: actorContent,
    });
  if (revisionError) throwFixtureError("actor_revision", revisionError);
  const { error: publishError } = await db
    .from("actor_profiles")
    .update({ published_revision_id: fixture.actorRevision })
    .eq("id", fixture.actorProfile);
  if (publishError) throwFixtureError("actor_publish", publishError);

  const { error: conversationError } = await db.from("conversations").upsert({
    id: fixture.conversation,
    studio_id: studioId,
    student_id: fixture.student,
    kind: "direct",
    title: "E2E Coach conversation",
    last_message_at: iso(-30),
  });
  if (conversationError) throwFixtureError("conversation", conversationError);
  const { error: messageError } = await db
    .from("conversation_messages")
    .upsert({
      id: fixture.message,
      studio_id: studioId,
      conversation_id: fixture.conversation,
      author_user_id: users.coach.id,
      author_role: "coach",
      author_name: "E2E Coach",
      body: `${runId} fixture welcome message`,
      created_at: iso(-30),
    });
  if (messageError) throwFixtureError("message", messageError);

  const referred = [
    fixture.referredPending,
    fixture.referredEarned,
    fixture.referredRedeemed,
  ];
  const bookingIds = [
    fixture.bookingPending,
    fixture.bookingEarned,
    fixture.bookingRedeemed,
  ];
  const bookingRows = bookingIds.map((id, index) => ({
    id,
    studio_id: studioId,
    service_id: fixture.paidService,
    student_id: referred[index],
    reference: `${runId.toUpperCase()}-${index + 1}`,
    guest_name: `${runId} Referred ${index + 1}`,
    guest_email: `e2e-referral-${index + 1}-${runId.slice(-8)}@example.test`,
    starts_at: iso(10080 + index * 1440),
    ends_at: iso(10140 + index * 1440),
    timezone: "America/New_York",
    location: "google_meet",
    status: "confirmed",
    payment_policy: "pay_now",
    payment_status: index === 0 ? "due" : "paid",
    total_minor: 7500,
    paid_minor: index === 0 ? 0 : 7500,
    policy_snapshot: {},
    pricing_snapshot: {},
    manage_token_hash: createHash("sha256")
      .update(`${runId}:${id}`)
      .digest("hex"),
  })) satisfies InsertRow<"bookings">[];
  const { error: bookingError } = await db.from("bookings").upsert(bookingRows);
  if (bookingError) throwFixtureError("bookings", bookingError);
  // Read-only calendar review uses a real relationship to an existing isolated booking.
  // No provider work, mail or booking commands are queued by this fixture.
  const { error: calendarLessonError } = await db.from("lessons").upsert({
    ...lessonBase,
    id: fixture.calendarLesson,
    student_id: fixture.referredPending,
    service_id: fixture.paidService,
    topic: `${runId} Calendar booking`,
    starts_at: bookingRows[0].starts_at,
    ends_at: bookingRows[0].ends_at,
    status: "scheduled",
    payment_status: "due",
    paid_minor: 0,
    join_url: null,
  });
  if (calendarLessonError)
    throwFixtureError("calendar_lesson", calendarLessonError);
  const { error: calendarParticipantError } = await db
    .from("lesson_participants")
    .upsert({
      id: fixture.calendarParticipant,
      lesson_id: fixture.calendarLesson,
      booking_id: fixture.bookingPending,
      student_id: fixture.referredPending,
      display_name: bookingRows[0].guest_name,
      email: bookingRows[0].guest_email,
      status: "confirmed",
    });
  if (calendarParticipantError)
    throwFixtureError("calendar_participant", calendarParticipantError);
  const referralRows = [
    fixture.referralPending,
    fixture.referralEarned,
    fixture.referralRedeemed,
  ].map((id, index) => ({
    id,
    studio_id: studioId,
    referrer_student_id: fixture.student,
    referred_student_id: referred[index],
    referred_email: bookingRows[index].guest_email,
    source_booking_id: bookingIds[index],
  })) satisfies InsertRow<"referrals">[];
  const { error: referralError } = await db
    .from("referrals")
    .upsert(referralRows);
  if (referralError) throwFixtureError("referrals", referralError);
  const discountRows = [
    {
      id: fixture.discountEarned,
      studio_id: studioId,
      code: `E2E-EARNED-${runId.slice(-6).toUpperCase()}`,
      description: `${runId} earned referral`,
      discount_type: "fixed",
      amount: 1500,
      restricted_student_id: fixture.student,
      referral_reward_kind: "paid_lesson",
      redemption_count: 0,
    },
    {
      id: fixture.discountRedeemed,
      studio_id: studioId,
      code: `E2E-USED-${runId.slice(-6).toUpperCase()}`,
      description: `${runId} redeemed referral`,
      discount_type: "fixed",
      amount: 1500,
      restricted_student_id: fixture.student,
      referral_reward_kind: "paid_lesson",
      redemption_count: 1,
    },
  ] satisfies InsertRow<"discount_codes">[];
  const { error: discountError } = await db
    .from("discount_codes")
    .upsert(discountRows);
  if (discountError) throwFixtureError("discounts", discountError);
  const { error: rewardsError } = await db.from("referral_rewards").upsert([
    {
      id: fixture.rewardEarned,
      referral_id: fixture.referralEarned,
      discount_code_id: fixture.discountEarned,
      earned_booking_id: fixture.bookingEarned,
      kind: "paid_lesson",
    },
    {
      id: fixture.rewardRedeemed,
      referral_id: fixture.referralRedeemed,
      discount_code_id: fixture.discountRedeemed,
      earned_booking_id: fixture.bookingRedeemed,
      kind: "paid_lesson",
    },
  ]);
  if (rewardsError) throwFixtureError("referral_rewards", rewardsError);
  const originalRules = await db
    .from("automation_rules")
    .select("*")
    .eq("studio_id", studioId);
  if (originalRules.error)
    throwFixtureError("rule_baseline", originalRules.error);

  return {
    accounts,
    ids: fixture,
    ruleSnapshots: originalRules.data,
    actorSlug: `${runId}-actor`,
    capabilities: {
      google: Boolean(Netlify.env.get("GOOGLE_REFRESH_TOKEN")),
      stripeTest,
    },
  };
}

export default async (request: Request, context: Context) => {
  try {
    // Reject production before the hostname assertion can reach the 500 handler.
    if (isProductionDeployContext(releaseMetadata().context)) {
      return json({ message: "E2E fixtures are disabled in production." }, 403);
    }
    assertNonProductionE2EUrl(request.url);
    if (request.method !== "POST")
      return json({ message: "Method not allowed." }, 405);
    const expectedToken = Netlify.env.get("E2E_FIXTURE_TOKEN") || "";
    const suppliedToken = request.headers.get("x-e2e-fixture-token") || "";
    if (!expectedToken || !secretMatches(suppliedToken, expectedToken)) {
      return json({ message: "Fixture authorization failed." }, 401);
    }
    const body = (await request.json()) as {
      action?: string;
      runId?: string;
      ruleSnapshots?: Database["public"]["Tables"]["automation_rules"]["Row"][];
    };
    const runId = assertE2ERunId(String(body.runId || ""));
    const studio = await resolveStudio();
    const fixture = fixtureIds(runId);
    const accountSet = fixtureCredentials(runId, expectedToken);
    if (body.action === "cleanup") {
      await cleanup(
        runId,
        studio.id,
        fixture,
        Object.values(accountSet).map((item) => item.email),
      );
      if (body.ruleSnapshots?.length) {
        if (Netlify.env.get("E2E_EPHEMERAL") !== "true")
          return json(
            {
              message:
                "Rule-baseline restoration is restricted to the run-local isolated stack.",
            },
            403,
          );
        for (const rule of body.ruleSnapshots) {
          if (rule.studio_id !== studio.id)
            throw new Error("Fixture rule scope mismatch");
          const restored = await serviceClient()
            .from("automation_rules")
            .update(rule)
            .eq("id", rule.id)
            .eq("studio_id", studio.id);
          if (restored.error) throwFixtureError("rule_restore", restored.error);
        }
      }
      return json({ ok: true, runId });
    }
    if (body.action === "reschedule_operational") {
      if (Netlify.env.get("E2E_EPHEMERAL") !== "true")
        return json(
          { message: "Isolated provider-independent fixture operation only." },
          403,
        );
      const db = serviceClient(),
        lesson = await db
          .from("lessons")
          .select("version,starts_at,ends_at")
          .eq("id", fixture.lessonShortfall)
          .eq("student_id", fixture.operationalStudent)
          .single();
      if (lesson.error)
        throwFixtureError("operational_reschedule_read", lesson.error);
      let changed = false;
      // Avoid time-of-day collisions with the other deterministic fixtures.
      for (let days = 1; days <= 14; days++) {
        const result = await db.rpc("command_change_lesson_state", {
          p_lesson_id: fixture.lessonShortfall,
          p_expected_version: lesson.data.version,
          p_action: "reschedule",
          p_starts_at: new Date(
            Date.parse(lesson.data.starts_at) + days * 86400000,
          ).toISOString(),
          p_ends_at: new Date(
            Date.parse(lesson.data.ends_at) + days * 86400000,
          ).toISOString(),
          p_queue_calendar: false,
        });
        if (result.error?.code === "23P01") continue;
        if (result.error)
          throwFixtureError("operational_reschedule", result.error);
        changed = true;
        break;
      }
      if (!changed)
        throw new Error("E2E_FIXTURE_OPERATIONAL_RESCHEDULE:SLOT_UNAVAILABLE");
      await queueLessonChangeEmails(
        db,
        fixture.lessonShortfall,
        "rescheduled",
        `${runId}:reschedule`,
      );
      return json({ ok: true });
    }
    if (body.action !== "setup")
      return json({ message: "Unknown fixture action." }, 400);
    return json(
      {
        ok: true,
        runId,
        studio,
        ...(await setup(runId, studio.id, fixture, expectedToken)),
      },
      201,
      { "Cache-Control": "no-store" },
    );
  } catch (error) {
    console.error("E2E fixture operation failed", {
      requestId: context.requestId,
      error,
    });
    return json(
      {
        message:
          error instanceof Error ? error.message : "Fixture operation failed.",
      },
      500,
      { "Cache-Control": "no-store" },
    );
  }
};

export const config: Config = { path: "/api/e2e/fixtures" };
