import { hasOpenInvoiceBalance, invoiceDue, type Invoice } from "./invoices";
import type { StudioSnapshot } from "./model";
import { bookingForLesson } from "./packageForecast";

export function portalAmount(
  data: StudioSnapshot,
  studentId: string,
  invoices: Invoice[],
  now = Date.now(),
) {
  const active = invoices
    .filter(
      (i) =>
        i.studio_id === data.studioId &&
        i.student_id === studentId &&
        hasOpenInvoiceBalance(i),
    )
    .sort(
      (a, b) =>
        a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id),
    )[0];
  if (active)
    return {
      label: "Invoice " + active.number + " due",
      minor: invoiceDue(active),
      currency: active.currency,
    };
  const next = data.lessons
    .filter(
      (l) =>
        l.status === "scheduled" &&
        Date.parse(l.startsAt) >= now &&
        (l.offeringId
          ? data.lessonParticipants.some(
              (p) =>
                p.lessonId === l.id &&
                p.studentId === studentId &&
                p.status === "confirmed",
            )
          : l.studentId === studentId),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  if (!next) return;
  const booking = bookingForLesson({ ...next, studentId }, data);
  const service = data.bookingServices.find((s) => s.id === next.serviceId);
  const minor =
    booking?.totalMinor ??
    next.priceMinor ??
    service?.priceMinor ??
    data.students.find((s) => s.id === studentId)?.defaultRateMinor;
  return {
    label: "Next lesson total",
    lessonId: next.id,
    startsAt: next.startsAt,
    minor,
    currency: booking?.currency ?? service?.currency ?? data.settings.currency,
  };
}
