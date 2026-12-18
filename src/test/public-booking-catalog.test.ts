import type { Context } from "@netlify/functions";
import { afterEach, expect, it, vi } from "vitest";
import { serviceClient } from "../../netlify/functions/_shared/supabase";
import handle from "../../netlify/functions/public-booking";

vi.mock("../../netlify/functions/_shared/supabase", () => ({
  serviceClient: vi.fn(),
  userClient: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function catalog(status: string, publicPhoto: boolean) {
  vi.stubGlobal("Netlify", {
    env: { get: (key: string) => (key === "STUDIO_ID" ? "studio" : undefined) },
  });
  const starts_at = new Date(Date.now() + 4 * 86400000).toISOString();
  const common = {
    location_options: ["google_meet"],
    booking_horizon_days: 30,
    payment_policies: ["pay_now"],
  };
  const tables: Record<string, unknown> = {
    studios: {
      name: "Test studio",
      settings: {
        branding: {
          coachProfilePhotoUrl: "private-photo",
          coachProfilePhotoStoragePath: "private-path",
        },
        bookingPage: {
          coachBio: "About me",
          headshotStoragePath: "studio/portrait",
          headshotUrl: "stale",
          classHeaderStoragePath: "studio/header",
          classHeaderUrl: "expired",
          classHeaderAlt: "Scene study",
          giftCoachIntro: { bio: "gift-only" },
        },
      },
    },
    booking_services: [
      { ...common, id: "lesson", category: "private" },
      {
        ...common,
        id: "class",
        category: "group_class",
        name: "Intensive",
        description: "Two days",
        price_minor: 17500,
        location_price_adjustments: { google_meet: 500, in_person: 2500 },
      },
      { ...common, id: "undated", category: "group_class" },
    ],
    service_offerings: [
      {
        id: "date",
        title: "Old title",
        description: "Private notes",
        service_id: "class",
        lesson_ids: ["slot"],
        starts_at,
        enrollment_closes_at: starts_at,
        capacity: 5,
        enrolled: 1,
      },
    ],
    lessons: [
      {
        id: "slot",
        service_id: "class",
        offering_id: "date",
        status,
        starts_at,
        ends_at: new Date(Date.parse(starts_at) + 3600000).toISOString(),
        location_type: "virtual",
      },
    ],
    file_assets: publicPhoto ? { id: "photo" } : null,
  };
  const sign = vi
    .fn()
    .mockResolvedValue({ data: { signedUrl: "temporary-photo" } });
  const db = {
    rpc: vi.fn().mockResolvedValue({ data: true }),
    storage: { from: () => ({ createSignedUrl: sign }) },
    from(table: string) {
      return {
        data: tables[table],
        select() {
          return this;
        },
        neq() {
          return this;
        },
        eq() {
          return this;
        },
        gt() {
          return this;
        },
        is() {
          return this;
        },
        in() {
          return this;
        },
        single() {
          return this;
        },
        maybeSingle() {
          return this;
        },
        order() {
          return this;
        },
      };
    },
  };
  vi.mocked(serviceClient).mockReturnValue(
    db as unknown as ReturnType<typeof serviceClient>,
  );
  const response = await handle(
    new Request("https://example.test/api/v2/public/booking/services"),
    { params: { action: "services" }, requestId: "test" } as unknown as Context,
  );
  expect(response.status).toBe(200);
  return { payload: await response.json(), sign };
}

it("publishes only scheduled classes and uses a separately authorized public photo", async () => {
  const { payload, sign } = await catalog("scheduled", true);
  expect(payload.services.map((row: { id: string }) => row.id)).toEqual([
    "lesson",
    "class",
  ]);
  expect(payload.offerings).toMatchObject([
    {
      id: "date",
      scheduled_format: "google_meet",
      title: "Intensive",
      description: "Two days",
    },
  ]);
  expect(payload.services[1].price_minor).toBe(17500);
  expect(payload.services[1].location_price_adjustments).toEqual({});
  expect(payload.studio.bookingPage).toEqual({
    coachBio: "About me",
    headshotUrl: "temporary-photo",
    classHeaderUrl: "temporary-photo",
    classHeaderAlt: "Scene study",
  });
  expect(payload.studio.branding).toEqual({});
  expect(sign).toHaveBeenCalledWith("studio/portrait", 3600);
  expect(sign).toHaveBeenCalledWith("studio/header", 3600);
});

it("removes cancelled dates and never signs a missing or unauthorized portrait", async () => {
  const { payload, sign } = await catalog("cancelled", false);
  expect(payload.offerings).toEqual([]);
  expect(payload.services).toMatchObject([{ id: "lesson" }]);
  expect(payload.studio.bookingPage).toEqual({
    coachBio: "About me",
    hideHeadshot: true,
  });
  expect(sign).not.toHaveBeenCalled();
});
