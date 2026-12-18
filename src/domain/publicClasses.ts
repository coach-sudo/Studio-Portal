import type {
  BookingService,
  Lesson,
  ServiceOffering,
  MeetingProvider,
} from "./model";

type Session = Pick<
  Lesson,
  | "id"
  | "offeringId"
  | "serviceId"
  | "startsAt"
  | "endsAt"
  | "status"
  | "locationType"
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

export function calendarDays(date: DateOption, lessons: Session[]) {
  return lessons
    .filter(
      (lesson) =>
        lesson.status === "scheduled" &&
        lesson.offeringId === date.id &&
        lesson.serviceId === date.serviceId &&
        date.lessonIds.includes(lesson.id),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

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
  const days = calendarDays(date, lessons);
  const match = days[0];
  if (
    !match ||
    days.length !== date.lessonIds.length ||
    Date.parse(match.startsAt) !== start ||
    days.some(
      (day) =>
        day.locationType !== match.locationType ||
        !(Date.parse(day.endsAt) > Date.parse(day.startsAt)),
    )
  )
    return;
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
      const days = lessons
        ? calendarDays(offering, lessons).map(({ startsAt, endsAt }) => ({
            startsAt,
            endsAt,
          }))
        : offering.days;
      return [
        {
          offering: {
            ...offering,
            title: service.name,
            description: service.description,
            days,
          },
          service: {
            ...service,
            durationMinutes: days?.length
              ? (Date.parse(days[0].endsAt) - Date.parse(days[0].startsAt)) /
                60000
              : service.durationMinutes,
            locationPriceAdjustments: {},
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
