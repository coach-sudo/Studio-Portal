import { resolveDays } from "./classDays";
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { classDates, scheduledFormat } from "./publicClasses";
import { publicIntroduction, headerStyle } from "./bookingPage";
import { settingsWriteValues } from "./settingsAssets";

const date = demoSnapshot.serviceOfferings.find(
  (o) => o.id === "offering-scene-night",
)!;
const lesson = demoSnapshot.lessons.find((l) => l.offeringId === date.id)!;
const services = demoSnapshot.bookingServices;
const now = Date.parse(date.startsAt) - 7 * 86400000;

describe("Public class registration", () => {
  it("requires the exact linked and scheduled calendar session", () => {
    expect(scheduledFormat(date, [lesson], now)).toBe("in_person");
    expect(scheduledFormat(date, [], now)).toBeUndefined();
    for (const changed of [
      { status: "cancelled" as const },
      { status: "completed" as const },
      { id: "other" },
      { offeringId: "other" },
      { serviceId: "other" },
      { startsAt: new Date(now).toISOString() },
    ])
      expect(
        scheduledFormat(date, [{ ...lesson, ...changed }], now),
      ).toBeUndefined();
  });
  it("excludes unpublished, expired, past, full and unscheduled dates", () => {
    for (const changed of [
      { published: false },
      { enrolled: date.capacity },
      { enrollmentClosesAt: new Date(now).toISOString() },
      { startsAt: new Date(now).toISOString() },
      { lessonIds: [] },
    ])
      expect(
        classDates(services, [{ ...date, ...changed }], [lesson], now),
      ).toEqual([]);
    expect(classDates(services, [date], undefined, now)).toEqual([]);
    expect(
      classDates(
        services.map((s) => ({ ...s, published: false })),
        [date],
        [lesson],
        now,
      ),
    ).toEqual([]);
  });
  it("orders verified dates and uses the scheduled format, even when service defaults change", () => {
    const next = { ...date, scheduledFormat: "in_person" as const };
    const first = {
      ...next,
      id: "first",
      startsAt: new Date(Date.parse(date.startsAt) - 86400000).toISOString(),
    };
    const rows = classDates(
      services.map((s) => ({ ...s, defaultLocation: "google_meet" as const })),
      [next, first],
      undefined,
      now,
    );
    expect(rows.map((row) => row.offering.id)).toEqual(["first", date.id]);
    expect(rows[0].offering.title).toBe(rows[0].service.name);
    expect(rows[0].offering.description).toBe(rows[0].service.description);
    expect(rows[0].service.locationPriceAdjustments).toEqual({});
    expect(rows[0].service.defaultLocation).toBe("in_person");
  });
});

describe("Public coach introduction", () => {
  it("does not use the private portal photo or persist temporary signed URLs", () => {
    const settings = {
      ...demoSnapshot.settings,
      contactEmail: "other@example.org",
      branding: {
        ...demoSnapshot.settings.branding,
        coachProfilePhotoUrl: "private",
      },
    };
    expect(publicIntroduction(settings).photo).toBeUndefined();
    const bookingPage = {
      ...settings.bookingPage,
      classHeaderStoragePath: "studio/header",
      classHeaderUrl: "temporary-banner",
      headshotStoragePath: "studio/image",
      headshotUrl: "temporary",
      coachBio: "Hello",
    };
    expect(
      settingsWriteValues({ bookingPage }).bookingPage.classHeaderUrl,
    ).toBeNull();
    expect(
      settingsWriteValues({ bookingPage }, true).bookingPage.classHeaderUrl,
    ).toBeUndefined();
    expect(publicIntroduction({ ...settings, bookingPage })).toEqual({
      photo: "temporary",
      bio: "Hello",
    });
    expect(
      settingsWriteValues({ bookingPage }).bookingPage.headshotUrl,
    ).toBeNull();
    expect(
      publicIntroduction({
        ...settings,
        bookingPage: { ...bookingPage, hideHeadshot: true },
      }).photo,
    ).toBeUndefined();
  });
});

it("keeps local clock times over a daylight saving weekend", () => {
  const sat = { date: "2031-03-08", start: "09:00", end: "16:00" };
  const sun = { date: "2031-03-09", start: "10:00", end: "17:00" };
  const zone = "America/New_York";
  expect(
    resolveDays([sat, sun], zone).map((d) =>
      new Date(d.startsAt).toISOString(),
    ),
  ).toEqual(["2031-03-08T14:00:00.000Z", "2031-03-09T14:00:00.000Z"]);
  expect(() => resolveDays([sat, sat], zone)).toThrow(/later/);
  expect(() => resolveDays([{ ...sun, start: "02:30" }], zone)).toThrow(
    /daylight/,
  );
  expect(() => resolveDays([{ ...sat, end: "08:00" }], zone)).toThrow(/after/);
});
it("only lists a complete intensive, in calendar order, at a single price", () => {
  const second = {
    ...lesson,
    id: "sunday",
    startsAt: new Date(Date.parse(lesson.startsAt) + 86400000).toISOString(),
    endsAt: new Date(Date.parse(lesson.startsAt) + 111600000).toISOString(),
  };
  const intensive = { ...date, lessonIds: [lesson.id, second.id] };
  const options = classDates(services, [intensive], [second, lesson], now);
  expect(options).toHaveLength(1);
  expect(options[0].offering.days?.map((d) => d.startsAt)).toEqual([
    lesson.startsAt,
    second.startsAt,
  ]);
  expect(options[0].service.priceMinor).toBe(
    services.find((s) => s.id === date.serviceId)?.priceMinor,
  );
  expect(
    classDates(
      services,
      [intensive],
      [lesson, { ...second, status: "cancelled" }],
      now,
    ),
  ).toEqual([]);
});
it("keeps existing logos intact by default and allows manual framing", () => {
  const page = demoSnapshot.settings.bookingPage;
  expect(headerStyle({ ...page, classHeaderFit: undefined }).objectFit).toBe(
    "contain",
  );
  expect(
    headerStyle({
      ...page,
      classHeaderFit: "cover",
      classHeaderHorizontal: 20,
      classHeaderPosition: 80,
    }),
  ).toMatchObject({ objectFit: "cover", objectPosition: "20% 80%" });
});
