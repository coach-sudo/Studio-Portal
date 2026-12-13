import type {
  BookingService,
  MeetingProvider,
  Student,
  StudentPricingRule,
} from "./model";

export function applicableStudentRate(
  rules: readonly StudentPricingRule[],
  student: Student | undefined,
  serviceId: string,
  at: number,
) {
  if (!student?.specialPricingEnabled || !Number.isFinite(at)) return undefined;
  return rules
    .filter(
      (rule) =>
        rule.active &&
        rule.studentId === student.id &&
        rule.serviceId === serviceId &&
        Date.parse(rule.startsAt) <= at &&
        (!rule.endsAt || Date.parse(rule.endsAt) >= at),
    )
    .sort(
      (left, right) =>
        right.updatedAt.localeCompare(left.updatedAt) ||
        left.id.localeCompare(right.id),
    )[0];
}

export function coachLessonPrice(
  service: BookingService,
  location: MeetingProvider,
  rate?: StudentPricingRule,
) {
  const adjustment =
    rate?.locationPriceAdjustments?.[location] ??
    service.locationPriceAdjustments[location] ??
    0;
  return (rate?.priceMinor ?? service.priceMinor) + adjustment;
}
