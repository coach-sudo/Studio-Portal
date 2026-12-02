import type {
  RecipientIntent,
  ResolvedRecipient,
} from "../../../src/domain/notificationRecipients";
import type { OutboxEligibility } from "./outbox-eligibility";

export const defaultNotificationWindowMinutes = 15;

type BatchEvent = {
  id: string;
  studioId: string;
  studentId: string;
  recipient: ResolvedRecipient;
  intent: RecipientIntent;
  eligibility: OutboxEligibility;
  queuedAt: number;
  subject: string;
  detail: string;
  schedule?: {
    // The exact occurrence and participation, not just the recurring series.
    recordKey: string;
    // Use the earliest affected time, including the old time for rescheduling.
    latestDeliveryAt: number;
  };
};

type Batch = {
  dueAt: number;
  events: BatchEvent[];
};

const scheduleIntents: ReadonlySet<RecipientIntent> = new Set([
  "lesson_confirmation",
  "schedule_change",
  "cancellation",
]);
const workIntents: ReadonlySet<RecipientIntent> = new Set([
  "assignment",
  "lesson_content",
]);

/** Plan from freshly authorized outbox events. This function never claims or sends mail. */
export function planNotificationBatches(
  events: readonly BatchEvent[],
  windowMinutes = defaultNotificationWindowMinutes,
) {
  if (!Number.isSafeInteger(windowMinutes) || windowMinutes <= 0)
    throw new RangeError(
      "The collection window must be positive whole minutes.",
    );

  const windowMs = windowMinutes * 60_000;
  const batches: Batch[] = [];
  const open = new Map<string, Batch>();
  const seen = new Set<string>();
  const immediate: string[] = [];
  const suppressed: { id: string; reason: string }[] = [];

  for (const event of [...events].sort(
    (a, b) => a.queuedAt - b.queuedAt || a.id.localeCompare(b.id),
  )) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    if (!event.eligibility.allowed) {
      suppressed.push({ id: event.id, reason: event.eligibility.reason });
      continue;
    }

    const { source, linkedContactId, email } = event.recipient;
    const recipientId =
      source === "student" ? event.studentId : linkedContactId;
    const isSchedule = scheduleIntents.has(event.intent);
    if (
      !event.studioId ||
      !event.studentId ||
      !recipientId ||
      !email.trim() ||
      !Number.isFinite(event.queuedAt) ||
      (!isSchedule && !workIntents.has(event.intent))
    ) {
      immediate.push(event.id);
      continue;
    }

    const key = JSON.stringify([
      event.studioId,
      event.studentId,
      source,
      recipientId,
      email.trim().toLowerCase(),
    ]);
    let batch = open.get(key);
    if (batch && event.queuedAt >= batch.dueAt) {
      open.delete(key);
      batch = undefined;
    }

    if (isSchedule && event.schedule?.recordKey && batch) {
      // A newer change displaces an unsent update for this exact occurrence.
      // Final dispatch still has to recheck the authoritative state of every row.
      batch.events = batch.events.filter((previous) => {
        if (previous.schedule?.recordKey !== event.schedule?.recordKey)
          return true;
        suppressed.push({
          id: previous.id,
          reason: "schedule_update_superseded",
        });
        return false;
      });
    }

    const dueAt = batch?.dueAt ?? event.queuedAt + windowMs;
    if (
      isSchedule &&
      (!event.schedule?.recordKey ||
        !Number.isFinite(event.schedule.latestDeliveryAt) ||
        event.schedule.latestDeliveryAt <= dueAt)
    ) {
      if (!batch?.events.length) open.delete(key);
      immediate.push(event.id);
      continue;
    }

    if (!batch) {
      batch = { dueAt, events: [] };
      batches.push(batch);
      open.set(key, batch);
    }
    batch.events.push(event);
  }

  return {
    immediate,
    suppressed,
    batches: batches.flatMap(({ dueAt, events }) => {
      const first = events[0];
      if (!first) return [];
      const subject =
        events.length === 1 ? first.subject : `${events.length} studio updates`;
      const text =
        events.length === 1
          ? first.detail
          : events
              .map((event) => `${event.subject}\n${event.detail}`)
              .join("\n\n");
      return [
        {
          dueAt,
          outboxIds: events.map(({ id }) => id),
          subject,
          text,
        },
      ];
    }),
  };
}
