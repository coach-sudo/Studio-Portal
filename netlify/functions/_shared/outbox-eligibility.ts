import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "../../../src/types/database.generated";
import { evaluateLessonReadiness } from "../../../src/domain/lessonReadiness";
import { evaluateAutomationRule } from "../../../src/domain/automationRules";
import {
  recipientIntents,
  resolveNotificationRecipients as resolveRecipientPolicy,
  type RecipientIntent,
} from "../../../src/domain/notificationRecipients";
import {
  loadOperationalData,
  loadDeliveryFailureData,
} from "./operational-data";
import { mapAutomationRule } from "./automation-config";
import {
  notificationRecipientContext,
  resolveEventRecipients,
} from "./notification-recipients";
import { resolveBookingGuestRecipients } from "../../../src/domain/bookingGuestRecipients";
import { packageWarningKey } from "../../../src/domain/packageWarningKey";

export type OutboxEligibility =
  { allowed: true } | { allowed: false; reason: string };
export function messageIntent(
  message: Pick<Tables<"outbox_messages">, "recipient_intent" | "event_key">,
): RecipientIntent | "coach" | undefined {
  const explicit = message.recipient_intent;
  if (message.event_key === "invoice.issued") return "invoice_issued";
  if (explicit === "invoice_issued") return "payment_due";
  if (explicit === "coach") return "coach";
  if (recipientIntents.includes(explicit as RecipientIntent))
    return explicit as RecipientIntent;
  const event = message.event_key ?? "";
  if (event.endsWith(".coach")) return "coach";
  if (event.includes("reminder")) return "lesson_reminder";
  if (event.startsWith("payment."))
    return event.includes("failed") ? "payment_failed" : "payment_due";
  if (event.startsWith("package."))
    return /expir/.test(event) ? "package_expiration" : "package_low";
  if (event.includes("reschedul")) return "schedule_change";
  if (event.includes("cancel")) return "cancellation";
  if (event.includes("confirmed.student")) return "lesson_confirmation";
  if (event.startsWith("assignment")) return "assignment";
  if (event.startsWith("note")) return "lesson_content";
  if (/credentials|invite|account/.test(event)) return "account_access";
  return undefined;
}
export async function manualEmailRecipientAllowed(
  client: SupabaseClient,
  studioId: string,
  studentId: string,
  recipient: string,
  intent?: RecipientIntent,
) {
  const db = client as SupabaseClient<Database>;
  const student = await db
    .from("students")
    .select("email,is_minor")
    .eq("studio_id", studioId)
    .eq("id", studentId)
    .is("deleted_at", null)
    .maybeSingle();
  if (student.error) throw student.error;
  if (!student.data) return false;
  if (intent) {
    const context = await notificationRecipientContext(db, studentId);
    return resolveRecipientPolicy(
      context.student,
      context.contacts,
      intent,
    ).recipients.some((entry) => entry.email.toLowerCase() === recipient);
  }
  const { email, is_minor: isMinor } = student.data;
  if (!isMinor && email?.toLowerCase() === recipient) return true;
  const contacts = await db
    .from("linked_contacts")
    .select("email,relationship_type,portal_enabled,can_receive_notifications")
    .eq("studio_id", studioId)
    .eq("student_id", studentId);
  if (contacts.error) throw contacts.error;
  return contacts.data.some(
    (contact) =>
      contact.email.toLowerCase() === recipient &&
      contact.portal_enabled &&
      contact.can_receive_notifications &&
      (!isMinor || contact.relationship_type === "guardian"),
  );
}

/** Fail closed on obsolete automated content; human-authored email remains a separate explicit action. */
export async function checkOutboxEligibility(
  client: SupabaseClient,
  message: Tables<"outbox_messages">,
  now = Date.now(),
  options: { requireApproval?: boolean } = {},
): Promise<OutboxEligibility> {
  if (message.event_key === "manual.email" && message.student_id) {
    const intent = messageIntent(message);
    return (await manualEmailRecipientAllowed(
      client,
      message.studio_id,
      message.student_id,
      message.recipient,
      intent === "coach" ? undefined : intent,
    ))
      ? { allowed: true }
      : { allowed: false, reason: "recipient_permission_changed" };
  }
  if (message.event_key === "invoice.issued") {
    const snapshot = message.entity_snapshot as {
      invoiceId?: string;
      invoiceVersion?: number;
      approvedAt?: string;
    };
    if (!snapshot.approvedAt || !snapshot.invoiceId)
      return { allowed: false, reason: "approval_required" };
    const invoice = await client
      .from("studio_invoices")
      .select("student_id,studio_id,status,version,recipient")
      .eq("id", snapshot.invoiceId)
      .single();
    if (invoice.error) throw invoice.error;
    if (
      !invoice.data ||
      invoice.data.studio_id !== message.studio_id ||
      invoice.data.student_id !== message.student_id ||
      ["void", "draft"].includes(invoice.data.status) ||
      invoice.data.version !== snapshot.invoiceVersion ||
      invoice.data.recipient?.email?.toLowerCase() !==
        message.recipient.toLowerCase()
    )
      return { allowed: false, reason: "invoice_changed" };
    const recipients = await resolveEventRecipients(
      client,
      invoice.data.student_id,
      "invoice_issued",
    );
    return recipients.recipients.some(
      (r) => r.email.toLowerCase() === message.recipient.toLowerCase(),
    )
      ? { allowed: true }
      : { allowed: false, reason: "recipient_permission_changed" };
  }
  const db = client as SupabaseClient<Database>,
    intent = messageIntent(message);
  if (
    options.requireApproval &&
    intent &&
    ["payment_due", "payment_past_due"].includes(intent) &&
    !(message.entity_snapshot as { approvedAt?: string } | null)?.approvedAt
  )
    return { allowed: false, reason: "approval_required" };
  if (message.campaign_id) {
    const result = await db
      .from("mailing_list_contacts")
      .select("unsubscribed_at")
      .eq("studio_id", message.studio_id)
      .eq("email", message.recipient.toLowerCase())
      .maybeSingle();
    if (result.error) throw result.error;
    if (!result.data || result.data.unsubscribed_at)
      return { allowed: false, reason: "preference_disabled" };
    const current = await db.rpc(
      "campaign_recipient_eligible" as never,
      { p_studio: message.studio_id, p_email: message.recipient } as never,
    );
    if (current.error) throw current.error;
    if (!current.data) return { allowed: false, reason: "preference_disabled" };
  }
  if (message.automation_rule_id) {
    const result = await db
      .from("automation_rules")
      .select("*")
      .eq("id", message.automation_rule_id)
      .eq("studio_id", message.studio_id)
      .single();
    if (result.error) throw result.error;
    if (!result.data.enabled || result.data.mode === "off")
      return { allowed: false, reason: "rule_off" };
  }
  if (!intent) return { allowed: true };
  if (intent === "lesson_reminder" && !message.lesson_id)
    return { allowed: false, reason: "occurrence_identity_required" };
  const studio = await db
    .from("studios")
    .select("settings")
    .eq("id", message.studio_id)
    .single();
  if (studio.error) throw studio.error;
  const settings = studio.data.settings as {
    contactEmail?: string;
    emailAutomations?: { enabled?: boolean; coachNewBooking?: boolean };
  };
  if (settings.emailAutomations?.enabled === false)
    return { allowed: false, reason: "automation_disabled" };
  if (intent === "coach") {
    if (!message.automation_rule_id) {
      if (
        settings.contactEmail?.toLowerCase() !== message.recipient.toLowerCase()
      )
        return { allowed: false, reason: "coach_recipient_changed" };
    } else {
      const memberships = await db
        .from("memberships")
        .select("user_id")
        .eq("studio_id", message.studio_id)
        .eq("role", "coach");
      if (memberships.error) throw memberships.error;
      let allowed = false;
      for (const membership of memberships.data) {
        const user = await db.auth.admin.getUserById(membership.user_id);
        if (user.error) throw user.error;
        if (
          user.data.user?.email?.toLowerCase() ===
          message.recipient.toLowerCase()
        )
          allowed = true;
      }
      if (!allowed)
        return { allowed: false, reason: "coach_permission_removed" };
    }
  }
  const snapshot = (message.entity_snapshot ?? {}) as {
    startsAt?: string;
    endsAt?: string;
    entityId?: string;
    coverageKey?: string;
    amountDueMinor?: number;
    changedStatus?: string;
    bookingCancellation?: boolean;
  };
  if (
    [
      "note.published.student",
      "assignment.assigned.student",
      "material.shared.student",
    ].includes(message.event_key ?? "")
  ) {
    const work = (message.entity_snapshot ?? {}) as {
      recordId?: string;
      linkId?: string;
      version?: number;
    };
    if (!message.student_id || !work.recordId || !work.version)
      return { allowed: false, reason: "entity_identity_unavailable" };
    const result =
      message.event_key === "note.published.student"
        ? await db
            .from("notes")
            .select("id,title,version")
            .eq("id", work.recordId)
            .eq("student_id", message.student_id)
            .eq("status", "published")
            .maybeSingle()
        : message.event_key === "assignment.assigned.student"
          ? await db
              .from("assignments")
              .select("id")
              .eq("id", work.recordId)
              .eq("student_id", message.student_id)
              .in("status", ["assigned", "in_progress", "reopened"])
              .maybeSingle()
          : work.linkId &&
            (await db
              .from("material_links")
              .select("id,note_id,materials!inner(status,assignment_only)")
              .eq("id", work.linkId)
              .eq("material_id", work.recordId)
              .eq("student_id", message.student_id)
              .eq("visible_to_student", true)
              .eq("status", "active")
              .eq("materials.status", "active")
              .eq("materials.assignment_only", false)
              .maybeSingle());
    if (result && result.error) throw result.error;
    if (!result || !result.data)
      return { allowed: false, reason: "content_no_longer_available" };
    if (
      message.event_key === "note.published.student" &&
      "version" in result.data &&
      typeof result.data.version === "number" &&
      result.data.version !== work.version
    ) {
      // Metadata edits bump the record version without creating a new publication notice.
      const replacement = await db
        .from("outbox_messages")
        .select("id")
        .eq("studio_id", message.studio_id)
        .eq("student_id", message.student_id)
        .eq("recipient", message.recipient)
        .eq("event_key", message.event_key)
        .contains("entity_snapshot", { recordId: work.recordId })
        .filter("entity_snapshot->version", "gt", work.version)
        .limit(1);
      if (replacement.error) throw replacement.error;
      if (
        replacement.data?.length ||
        result.data.version < work.version ||
        !("title" in result.data) ||
        message.body.slice(message.body.indexOf("\n") + 1) !== result.data.title
      )
        return { allowed: false, reason: "content_no_longer_available" };
    }
    if ("note_id" in result.data && typeof result.data.note_id === "string") {
      const note = await db
        .from("notes")
        .select("id")
        .eq("id", result.data.note_id)
        .eq("student_id", message.student_id)
        .eq("status", "published")
        .maybeSingle();
      if (note.error) throw note.error;
      if (!note.data)
        return { allowed: false, reason: "content_no_longer_available" };
    }
  }
  let studentId = message.student_id;
  if (message.lesson_id) {
    const result = await db
      .from("lessons")
      .select("student_id,starts_at,ends_at,status")
      .eq("id", message.lesson_id)
      .eq("studio_id", message.studio_id)
      .single();
    if (result.error) throw result.error;
    const withdrawalNotice = Boolean(
      snapshot.bookingCancellation &&
      message.booking_id &&
      (intent === "cancellation" ||
        message.event_key === "lesson.cancelled.coach"),
    );
    if (withdrawalNotice) {
      const booking = await db
        .from("bookings")
        .select("status")
        .eq("id", message.booking_id!)
        .eq("studio_id", message.studio_id)
        .single();
      if (booking.error) throw booking.error;
      const participation = await db
        .from("lesson_participants")
        .select("id")
        .eq("lesson_id", message.lesson_id)
        .eq("booking_id", message.booking_id!)
        .eq("status", "cancelled")
        .limit(1)
        .maybeSingle();
      if (participation.error) throw participation.error;
      if (
        !["cancelled", "late_cancelled"].includes(booking.data.status) ||
        !participation.data
      )
        return { allowed: false, reason: "withdrawal_changed" };
    }
    if (
      !withdrawalNotice &&
      snapshot.changedStatus &&
      result.data.status !== snapshot.changedStatus
    )
      return { allowed: false, reason: "lesson_change_superseded" };
    if (
      message.booking_id &&
      ["lesson_reminder", "schedule_change", "lesson_confirmation"].includes(
        intent,
      )
    ) {
      const bookingParticipant = db
        .from("lesson_participants")
        .select("id")
        .eq("lesson_id", message.lesson_id)
        .eq("booking_id", message.booking_id)
        .in("status", ["reserved", "confirmed"]);
      if (message.student_id)
        bookingParticipant.eq("student_id", message.student_id);
      const participation = await bookingParticipant.limit(1);
      if (participation.error) throw participation.error;
      if (!participation.data?.length)
        return { allowed: false, reason: "participation_cancelled" };
    }
    if (
      [
        "lesson_reminder",
        "payment_due",
        "payment_past_due",
        "payment_failed",
        "lesson_confirmation",
      ].includes(intent) &&
      result.data.status !== "scheduled" &&
      !(intent === "payment_past_due" && result.data.status === "completed")
    )
      return { allowed: false, reason: "lesson_not_scheduled" };
    if (
      message.student_id &&
      ["lesson_reminder", "schedule_change", "lesson_confirmation"].includes(
        intent,
      )
    ) {
      const participation = await db
        .from("lesson_participants")
        .select("status")
        .eq("lesson_id", message.lesson_id)
        .eq("student_id", message.student_id)
        .limit(100);
      if (participation.error) throw participation.error;
      const active = participation.data?.some((p) =>
        ["reserved", "confirmed"].includes(p.status),
      );
      if (
        !active &&
        (participation.data?.length ||
          result.data.student_id !== message.student_id)
      )
        return { allowed: false, reason: "participation_cancelled" };
    }
    if (
      !withdrawalNotice &&
      snapshot.startsAt &&
      (Date.parse(snapshot.startsAt) !== Date.parse(result.data.starts_at) ||
        (snapshot.endsAt &&
          Date.parse(snapshot.endsAt) !== Date.parse(result.data.ends_at)))
    )
      return { allowed: false, reason: "lesson_rescheduled" };
    if (
      intent === "lesson_reminder" &&
      Date.parse(result.data.starts_at) <= now
    )
      return { allowed: false, reason: "lesson_started" };
    studentId ??= result.data.student_id;
  }
  if (
    message.booking_id &&
    ["payment_due", "payment_past_due", "payment_failed"].includes(intent)
  ) {
    const booking = await db
      .from("bookings")
      .select("payment_status,status")
      .eq("id", message.booking_id)
      .eq("studio_id", message.studio_id)
      .single();
    if (booking.error) throw booking.error;
    if (
      ["paid", "not_required", "processing"].includes(
        booking.data.payment_status,
      )
    )
      return { allowed: false, reason: "financial_condition_resolved" };
    if (
      ["cancelled", "expired", "late_cancelled"].includes(booking.data.status)
    )
      return { allowed: false, reason: "booking_cancelled" };
  }
  if (studentId && intent !== "coach") {
    const resolved = await resolveEventRecipients(client, studentId, intent, {
      mandatory: [
        "lesson_confirmation",
        "cancellation",
        "schedule_change",
        "payment_failed",
      ].includes(intent),
    });
    if (
      !resolved.recipients.some(
        (recipient) =>
          recipient.email.toLowerCase() === message.recipient.toLowerCase(),
      )
    )
      return { allowed: false, reason: "recipient_no_longer_eligible" };
  }
  if (!studentId && message.booking_id && intent !== "coach") {
    const booking = await db
      .from("bookings")
      .select("for_minor,guest_email,guardian_email,status")
      .eq("id", message.booking_id)
      .eq("studio_id", message.studio_id)
      .single();
    if (booking.error) throw booking.error;
    if (
      ["lesson_reminder", "lesson_confirmation"].includes(intent) &&
      booking.data.status !== "confirmed"
    )
      return { allowed: false, reason: "booking_not_confirmed" };
    if (
      !resolveBookingGuestRecipients(booking.data, intent).recipients.some(
        (recipient) => recipient.email === message.recipient.toLowerCase(),
      )
    )
      return { allowed: false, reason: "recipient_no_longer_eligible" };
  }
  if (!studentId && intent !== "coach" && message.lesson_id) {
    const participants = await db
      .from("lesson_participants")
      .select("student_id")
      .eq("lesson_id", message.lesson_id)
      .neq("status", "cancelled");
    if (participants.error) throw participants.error;
    let allowed = false;
    for (const participant of participants.data)
      if (participant.student_id) {
        const resolved = await resolveEventRecipients(
          client,
          participant.student_id,
          intent,
        );
        if (
          resolved.recipients.some(
            (recipient) =>
              recipient.email.toLowerCase() === message.recipient.toLowerCase(),
          )
        )
          allowed = true;
      }
    if (!allowed && !message.booking_id)
      return { allowed: false, reason: "recipient_no_longer_eligible" };
  }
  if (
    studentId &&
    message.lesson_id &&
    ["payment_due", "payment_past_due", "payment_failed"].includes(intent)
  ) {
    const data = await loadOperationalData(
        client,
        message.studio_id,
        studentId,
      ),
      lesson = data.lessons.find((item) => item.id === message.lesson_id);
    if (!lesson) return { allowed: false, reason: "lesson_unavailable" };
    if (lesson.paymentStatus === "paid_by_credit")
      return { allowed: false, reason: "financial_condition_resolved" };
    const readiness = evaluateLessonReadiness(lesson, data, now);
    if (
      [
        "covered_paid",
        "covered_package",
        "covered_waived",
        "payment_processing",
      ].includes(readiness.financial.state)
    )
      return { allowed: false, reason: "financial_condition_resolved" };
    if (
      snapshot.amountDueMinor != null &&
      snapshot.amountDueMinor !== readiness.financial.amountDueMinor
    )
      return { allowed: false, reason: "financial_amount_changed" };
  }
  if (message.automation_rule_id && snapshot.entityId) {
    const result = await db
      .from("automation_rules")
      .select("*")
      .eq("id", message.automation_rule_id)
      .single();
    if (result.error) throw result.error;
    const rule = mapAutomationRule(result.data),
      data =
        rule.key === "delivery_failure"
          ? await loadDeliveryFailureData(
              client,
              message.studio_id,
              snapshot.entityId,
            )
          : studentId
            ? await loadOperationalData(client, message.studio_id, studentId)
            : undefined;
    if (!data) return { allowed: false, reason: "entity_identity_unavailable" };
    const entity = rule.key.startsWith("package_")
      ? { package: data.packages.find((item) => item.id === snapshot.entityId) }
      : rule.key === "delivery_failure"
        ? { message: data.outbox.find((item) => item.id === snapshot.entityId) }
        : {
            lesson: data.lessons.find((item) => item.id === snapshot.entityId),
          };
    const decision = evaluateAutomationRule(rule, entity, data, now);
    if (
      entity.package &&
      snapshot.coverageKey &&
      ["package_low", "package_expiration"].includes(rule.key) &&
      packageWarningKey(
        entity.package,
        data.creditEntries,
        rule.key as "package_low" | "package_expiration",
        now,
      ) !== snapshot.coverageKey
    )
      return { allowed: false, reason: "package_state_changed" };
    if (!decision.eligible)
      return {
        allowed: false,
        reason: decision.suppressedReason ?? "condition_resolved",
      };
  }
  return { allowed: true };
}
export async function suppressOutbox(
  client: SupabaseClient,
  message: Tables<"outbox_messages">,
  reason: string,
) {
  const db = client as SupabaseClient<Database>;
  const result = await db
    .from("outbox_messages")
    .update({
      status: "cancelled",
      suppression_reason: reason,
      last_error: null,
      updated_at: new Date().toISOString(),
      version: message.version + 1,
    })
    .eq("id", message.id)
    .eq("studio_id", message.studio_id)
    .eq("version", message.version)
    .eq("updated_at", message.updated_at)
    .in("status", ["draft", "approved", "queued", "failed", "sending"])
    .is("delivery_provider_started_at", null)
    .select("id")
    .maybeSingle();
  if (result.error) throw result.error;
  if (!result.data) return false;
  if (message.automation_rule_id) {
    const result = await db.from("automation_runs").upsert(
      {
        studio_id: message.studio_id,
        rule_id: message.automation_rule_id,
        entity_type: "outbox",
        entity_id: message.id,
        result: "suppressed",
        explanation: `Message suppressed before delivery: ${reason}.`,
        suppressed_reason: reason,
        outbox_ids: [message.id],
        correlation_id: message.correlation_id ?? crypto.randomUUID(),
        decision: { phase: "dispatch", reason },
        decision_key: `dispatch:${message.id}:${reason}`,
      },
      { onConflict: "decision_key", ignoreDuplicates: true },
    );
    if (result.error) throw result.error;
  }
  return true;
}
