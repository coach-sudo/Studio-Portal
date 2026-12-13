import type { ReadinessData } from "./lessonReadiness";
import { evaluateLessonReadiness } from "./lessonReadiness";
import { bookingForLesson, forecastPackages } from "./packageForecast";
import { paymentResponsibility } from "./paymentResponsibility";
import type { Student } from "./model";

/** Booking balances are counted once even when a series maps several lessons to one booking. */
export function studentFinancialSummary(
  student: Student,
  data: ReadinessData & {
    bookingServices?: readonly { id: string; currency: string }[];
  },
  now: number,
) {
  const upcoming = data.lessons
    .filter(
      (lesson) =>
        lesson.studentId === student.id &&
        lesson.status === "scheduled" &&
        Date.parse(lesson.endsAt) > now,
    )
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const next = upcoming[0];
  const counted = new Set<string>();
  const outstanding = new Map<string, number>();
  function currencyFor(lesson: (typeof data.lessons)[number]) {
    return (
      bookingForLesson(lesson, data)?.currency ||
      data.bookingServices?.find(({ id }) => id === lesson.serviceId)
        ?.currency ||
      data.settings.currency
    );
  }
  let requiresReconciliation = false;
  for (const lesson of data.lessons.filter(
    (lesson) =>
      lesson.studentId === student.id &&
      !["cancelled", "late_cancelled", "draft"].includes(lesson.status),
  )) {
    const readiness = evaluateLessonReadiness(lesson, data, now),
      booking = bookingForLesson(lesson, data),
      key = booking ? `booking:${booking.id}` : `lesson:${lesson.id}`;
    requiresReconciliation ||= ["unknown", "review_required"].includes(
      readiness.financial.state,
    );
    if (!counted.has(key)) {
      counted.add(key);
      if (readiness.financial.amountDueMinor > 0) {
        const currency = currencyFor(lesson);
        outstanding.set(
          currency,
          (outstanding.get(currency) ?? 0) + readiness.financial.amountDueMinor,
        );
      }
    }
  }
  return {
    payer: paymentResponsibility(student, data.linkedContacts),
    upcoming,
    next: next
      ? {
          lesson: next,
          readiness: evaluateLessonReadiness(next, data, now),
          currency: currencyFor(next),
        }
      : undefined,
    nextPaymentDueAt: next
      ? bookingForLesson(next, data)?.balanceDueAt
      : undefined,
    forecasts: forecastPackages(student.id, data, now),
    outstanding: Array.from(outstanding, ([currency, minor]) => ({
      currency,
      minor,
    })),
    requiresReconciliation,
  };
}
