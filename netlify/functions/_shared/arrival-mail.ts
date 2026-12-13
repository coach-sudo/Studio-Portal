import type { SupabaseClient } from "@supabase/supabase-js";
import {
  address,
  directions,
  instructions,
  type ArrivalView,
} from "../../../src/domain/arrival";
import { resolveEventRecipients } from "./notification-recipients";
import { resolveBookingGuestRecipients } from "../../../src/domain/bookingGuestRecipients";
import {
  compatibleRule,
  compatibleQueueStatus,
  insertOutboxMessage,
} from "./outbox-queue";
import { portalActionUrl, portalOrigin } from "./portal-url";
import { emailDefaults } from "./email-templates";
import { escape as escapeHtml } from "./email-presentation";

type Envelope = {
  lesson_id?: string | null;
  booking_id?: string | null;
  student_id?: string | null;
  recipient: string;
  recipient_intent?: string | null;
  event_key?: string | null;
};
async function current(
  db: SupabaseClient,
  m: Envelope,
  strict = false,
): Promise<ArrivalView | null> {
  if (
    !m.lesson_id ||
    !["lesson_confirmation", "lesson_reminder", "schedule_change"].includes(
      m.recipient_intent ?? "",
    ) ||
    m.event_key?.includes("cancel")
  )
    return null;
  const result = await db.rpc("ip01_arrival", {
    p: {
      op: "mail",
      lesson: m.lesson_id,
      student: m.student_id,
      booking: m.booking_id,
      recipient: m.recipient,
    },
  });
  if (result.error && strict) throw Error("Authorization unavailable");
  return result.error ? null : result.data;
}

// Only decorate the in-memory provider request. Never persist instructions in the outbox.
export async function withArrival<T extends { text: string; html: string }>(
  db: SupabaseClient,
  rows: Envelope[],
  content: T,
) {
  const items = await Promise.all(rows.map((row) => current(db, row)));
  for (const info of items) {
    if (!info?.label) continue;
    const d = info.details;
    const note = [
      "In person · " + info.label,
      info.topic,
      d ? d.venue : info.message,
      d ? address(d) : null,
      d ? instructions(d) : null,
    ]
      .filter(Boolean)
      .join("\n\n");
    const url = d ? directions(d) : "";
    const section =
      '<div style="white-space:pre-wrap;overflow-wrap:anywhere;padding:16px">' +
      escapeHtml(note).replace(/\n/g, "<br>") +
      (url ? '<br><a href="' + escapeHtml(url) + '">Get directions</a>' : "") +
      "</div>";
    content = {
      ...content,
      text: content.text + "\n\n" + note + (url ? "\n" + url : ""),
      html: content.html.includes("</body>")
        ? content.html.replace("</body>", () => section + "</body>")
        : content.html + section,
    };
  }
  return content;
}

type Pending = { lesson_id: string; pending: string; changed: string };
async function enqueue(db: SupabaseClient, item: Pending) {
  const lesson = await db
    .from("lessons")
    .select("studio_id,student_id,topic,starts_at,ends_at,status")
    .eq("id", item.lesson_id)
    .single();
  if (lesson.error) throw lesson.error;
  const l = lesson.data;
  const [studio, participants, rule] = await Promise.all([
    db
      .from("studios")
      .select("settings,timezone")
      .eq("id", l.studio_id)
      .single(),
    db
      .from("lesson_participants")
      .select(
        "student_id,booking_id,bookings(for_minor,guest_email,guardian_email)",
      )
      .eq("lesson_id", item.lesson_id)
      .eq("status", "confirmed"),
    compatibleRule(db, l.studio_id, "booking_confirmation"),
  ]);
  if (studio.error || participants.error)
    throw Error("Arrival context unavailable");
  const automation = {
    ...emailDefaults,
    ...studio.data.settings?.emailAutomations,
  };
  const status = compatibleQueueStatus(rule, automation.studentConfirmation);
  if (!automation.enabled || !status || l.status !== "scheduled") return;
  const targets = participants.data.length
    ? participants.data
    : [{ student_id: l.student_id, booking_id: null, bookings: null }];
  for (const target of targets) {
    const recipients = target.student_id
      ? (
          await resolveEventRecipients(
            db,
            target.student_id,
            "lesson_confirmation",
            { mandatory: true },
          )
        ).recipients
      : target.bookings
        ? resolveBookingGuestRecipients(
            Array.isArray(target.bookings)
              ? target.bookings[0]
              : target.bookings,
            "lesson_confirmation",
          ).recipients
        : [];
    for (const { email } of recipients) {
      const row = {
        studio_id: l.studio_id,
        student_id: target.student_id,
        lesson_id: item.lesson_id,
        booking_id: target.booking_id,
        recipient: email,
        recipient_intent: "lesson_confirmation",
        event_key: "booking.confirmed.student",
      };
      if (!(await current(db, row, true))?.available) continue;
      const existing = await db
        .from("outbox_messages")
        .select("id")
        .eq("lesson_id", item.lesson_id)
        .eq("recipient", email)
        .eq("recipient_intent", "lesson_confirmation")
        .like("dedupe_key", "booking:%")
        .or(
          "status.in.(draft,queued,approved,sending),updated_at.gte." +
            item.changed,
        )
        .limit(1);
      if (existing.error) throw existing.error;
      if (existing.data?.length) continue;
      const start = new Intl.DateTimeFormat("en-US", {
        timeZone: studio.data.timezone,
        dateStyle: "full",
        timeStyle: "short",
      }).format(new Date(l.starts_at));
      await insertOutboxMessage(db, {
        ...row,
        status,
        channel: "email",
        automation_rule_id: rule?.id,
        subject: "Your in-person lesson details",
        body: [
          l.topic,
          start,
          portalActionUrl(portalOrigin(), "lesson", item.lesson_id),
        ].join("\n"),
        entity_snapshot: { startsAt: l.starts_at, endsAt: l.ends_at },
        correlation_id: "arrival:" + item.pending,
        dedupe_key: ["arrival", item.lesson_id, item.pending, email].join(":"),
        send_at: new Date().toISOString(),
      });
    }
  }
}
export async function queueArrivalUpdates(
  db: SupabaseClient,
  deadline: number,
) {
  const jobs = await db.rpc("ip01_arrival", { p: { op: "pending" } });
  if (jobs.error || !Array.isArray(jobs.data)) return;
  for (const item of jobs.data as Pending[]) {
    if (Date.now() >= deadline) break;
    try {
      await enqueue(db, item);
      await db.rpc("ip01_arrival", {
        p: { op: "ack", lesson: item.lesson_id, pending: item.pending },
      });
    } catch {
      console.warn("Arrival update pending retry");
    }
  }
}
