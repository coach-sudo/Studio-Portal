import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { classDates, scheduledFormat } from "./publicClasses";
import { publicIntroduction } from "./bookingPage";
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
