import { expect, it } from "vitest";
import { planNotificationBatches } from "./notification-batches";

const minute = 60_000;
const origin = Date.UTC(2026, 11, 2);
type Event = Parameters<typeof planNotificationBatches>[0][number];
function event(
  id: string,
  minutes: number,
  fields: Partial<Event> = {},
): Event {
  return {
    id,
    studioId: "studio",
    studentId: "student",
    recipient: {
      email: "student@example.test",
      source: "student",
      reason: "fixture",
    },
    intent: "assignment",
    eligibility: { allowed: true },
    queuedAt: origin + minutes * minute,
    subject: `Update ${id}`,
    detail: `Record ${id}`,
    ...fields,
  };
}

it("anchors the default window to the first qualifying event and keeps the boundary exclusive", () => {
  const planned = planNotificationBatches([
    event("exact-boundary", 15),
    event("feedback", 14, { intent: "lesson_content" }),
    event("assignment", 0),
    event("assignment", 0),
  ]);
  expect(planned.batches).toEqual([
    {
      dueAt: origin + 15 * minute,
      outboxIds: ["assignment", "feedback"],
      subject: "2 studio updates",
      text: "Update assignment\nRecord assignment\n\nUpdate feedback\nRecord feedback",
    },
    {
      dueAt: origin + 30 * minute,
      outboxIds: ["exact-boundary"],
      subject: "Update exact-boundary",
      text: "Record exact-boundary",
    },
  ]);
});

it("uses a configured window and rejects a nonpositive setting", () => {
  expect(planNotificationBatches([event("only", 2)], 5).batches[0].dueAt).toBe(
    origin + 7 * minute,
  );
  expect(() => planNotificationBatches([], 0)).toThrow(RangeError);
});

it("separates the same mailbox by studio, learner, and the authorized principal", () => {
  const base = event("student", 0);
  const contact = {
    ...base.recipient,
    source: "linked_contact" as const,
    linkedContactId: "contact",
  };
  const planned = planNotificationBatches([
    base,
    event("same-principal", 1, {
      recipient: { ...base.recipient, email: "STUDENT@example.test" },
    }),
    event("another-studio", 2, { studioId: "other" }),
    event("sibling", 2, { studentId: "other" }),
    event("contact", 2, { recipient: contact }),
    event("distinct-contact", 2, {
      recipient: { ...contact, linkedContactId: "other" },
    }),
  ]);
  expect(planned.batches.map((batch) => batch.outboxIds)).toEqual([
    ["student", "same-principal"],
    ["another-studio"],
    ["contact"],
    ["distinct-contact"],
    ["sibling"],
  ]);
});

it("keeps receipts, security, reminders and urgent or unverified schedule timing immediate", () => {
  const planned = planNotificationBatches([
    event("receipt", 0, { intent: "receipt" }),
    event("security", 1, { intent: "account_access" }),
    event("reminder", 2, { intent: "lesson_reminder" }),
    event("unknown-urgency", 3, { intent: "schedule_change" }),
    event("urgent", 4, {
      intent: "cancellation",
      schedule: { recordKey: "one", latestDeliveryAt: origin + 10 * minute },
    }),
    event("denied", 4, {
      eligibility: { allowed: false, reason: "recipient_permission_changed" },
    }),
  ]);
  expect(planned).toEqual({
    batches: [],
    immediate: ["receipt", "security", "reminder", "unknown-urgency", "urgent"],
    suppressed: [{ id: "denied", reason: "recipient_permission_changed" }],
  });
});

it("keeps only the newest authorized schedule update for the exact occurrence", () => {
  const latestDeliveryAt = origin + 40 * minute;
  const planned = planNotificationBatches([
    event("booking", 0, {
      intent: "lesson_confirmation",
      schedule: { recordKey: "lesson-a/booking-a", latestDeliveryAt },
    }),
    event("another-booking", 1, {
      intent: "lesson_confirmation",
      schedule: { recordKey: "lesson-a/booking-b", latestDeliveryAt },
    }),
    event("reschedule", 3, {
      intent: "schedule_change",
      schedule: { recordKey: "lesson-a/booking-a", latestDeliveryAt },
    }),
    event("cancel", 7, {
      intent: "cancellation",
      schedule: { recordKey: "lesson-a/booking-a", latestDeliveryAt },
    }),
  ]);
  expect(planned.batches[0].outboxIds).toEqual(["another-booking", "cancel"]);
  expect(planned.batches[0].dueAt).toBe(origin + 15 * minute);
  expect(planned.suppressed).toEqual([
    { id: "booking", reason: "schedule_update_superseded" },
    { id: "reschedule", reason: "schedule_update_superseded" },
  ]);
});

it("removes a held confirmation when an urgent change supersedes it", () => {
  const planned = planNotificationBatches([
    event("booking", 0, {
      intent: "lesson_confirmation",
      schedule: {
        recordKey: "lesson/booking",
        latestDeliveryAt: origin + 40 * minute,
      },
    }),
    event("urgent-change", 2, {
      intent: "schedule_change",
      schedule: {
        recordKey: "lesson/booking",
        latestDeliveryAt: origin + 3 * minute,
      },
    }),
    event("independent", 4),
  ]);
  expect(planned.immediate).toEqual(["urgent-change"]);
  expect(planned.suppressed.map(({ id }) => id)).toEqual(["booking"]);
  expect(planned.batches[0].outboxIds).toEqual(["independent"]);
  expect(planned.batches[0].dueAt).toBe(origin + 19 * minute);
});
