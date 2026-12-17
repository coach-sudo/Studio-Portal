import type {
  BookingService,
  Lesson,
  ServiceOffering,
  MeetingProvider,
} from "./model";

type Session = Pick<
  Lesson,
  "id" | "offeringId" | "serviceId" | "startsAt" | "status" | "locationType"
>;
type DateOption = Pick<
  ServiceOffering,
  | "id"
  | "serviceId"
  | "startsAt"
  | "lessonIds"
  | "capacity"
  | "enrolled"
  | "published"
  | "enrollmentClosesAt"
>;

export function scheduledFormat(
  date: DateOption,
  lessons: Session[],
  now = Date.now(),
): MeetingProvider | undefined {
  const start = Date.parse(date.startsAt);
  if (
    !date.published ||
    !(start > now) ||
    !(Date.parse(date.enrollmentClosesAt) > now) ||
    !(date.capacity > date.enrolled)
  )
    return;
  const match = lessons.find(
    (lesson) =>
      lesson.status === "scheduled" &&
      lesson.offeringId === date.id &&
      lesson.serviceId === date.serviceId &&
      date.lessonIds.includes(lesson.id) &&
      Date.parse(lesson.startsAt) === start,
  );
  if (match)
    return match.locationType === "in_person" ? "in_person" : "google_meet";
}

export function classDates(
  services: BookingService[],
  offerings: ServiceOffering[],
  lessons?: Session[],
  now = Date.now(),
) {
  return offerings
    .flatMap((offering) => {
      const service = services.find(
        (item) =>
          item.id === offering.serviceId &&
          item.category === "group_class" &&
          item.published,
      );
      const format = lessons
        ? scheduledFormat(offering, lessons, now)
        : offering.scheduledFormat;
      if (
        !service ||
        !format ||
        !service.locationOptions.includes(format) ||
        !offering.published ||
        !(Date.parse(offering.startsAt) > now) ||
        !(Date.parse(offering.enrollmentClosesAt) > now) ||
        offering.capacity <= offering.enrolled ||
        Date.parse(offering.startsAt) >
          now + service.bookingHorizonDays * 86400000
      )
        return [];
      return [
        {
          offering,
          service: {
            ...service,
            locationOptions: [format],
            defaultLocation: format,
          },
        },
      ];
    })
    .sort(
      (a, b) =>
        Date.parse(a.offering.startsAt) - Date.parse(b.offering.startsAt),
    );
}
