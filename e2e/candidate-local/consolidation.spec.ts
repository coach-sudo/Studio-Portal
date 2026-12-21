import { expect, test } from "@playwright/test";
import { ids, installFixture } from "./fixture";

test.use({ timezoneId: "Europe/London", reducedMotion: "reduce" });
test("one exact lesson in Today, join window, schedule and detail", async ({
  page,
  context,
}) => {
  await installFixture(context, "coach", {
    joinUrl: "https://example.test/meeting",
  });
  await page.clock.setFixedTime(new Date("2027-01-20T17:53:00Z"));
  await page.goto("/coach/today");
  await expect(page.locator(".join-lesson-banner")).toContainText("1:00 PM");
  await expect(page.locator(".dashboard-lesson-meta time")).toContainText(
    "1:00 PM",
  );
  const row = page
    .locator(".dashboard-timeline-row")
    .filter({ hasText: "Candidate scene study" });
  await expect(row.locator("time")).toHaveAttribute(
    "datetime",
    "2027-01-20T18:00:00Z",
  );
  await expect(row.locator("time")).toHaveText("1:00 PM");
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(ids.lesson));
  await expect(page.locator("main")).toContainText("1:00 PM");
});
test("short viewport announcement scrolls with the keyboard and restores focus", async ({
  page,
  context,
}) => {
  await installFixture(context, "student", {
    announcement: "A long studio update. ".repeat(120),
  });
  await page.setViewportSize({ width: 320, height: 330 });
  await page.goto("/portal");
  const dialog = page.getByRole("dialog", { name: "Studio news" });
  const close = dialog.getByRole("button", { name: "Close announcement" });
  await expect(close).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect
    .poll(() => dialog.evaluate((e) => e.scrollTop))
    .toBeGreaterThan(0);
  await expect(close).toBeInViewport();
  for (const key of ["Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    await expect(close).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#portal-main-content")).toBeFocused();
  await page.reload();
  await expect(page.locator("main h1")).toBeVisible();
  await expect(dialog).toHaveCount(0);
});
test("catalog retry, configured accessible actions and broken branding stay studio specific", async ({
  page,
  context,
}) => {
  await installFixture(context, "unrelated");
  const service = {
    id: "private",
    slug: "voice",
    name: "Individual voice",
    category: "private",
    location_options: ["google_meet"],
    default_location: "google_meet",
    booking_horizon_days: 120,
    duration_minutes: 45,
    price_minor: 10000,
    deposit_minor: 0,
    currency: "USD",
    description: "A one-to-one session.",
    payment_policies: ["pay_now"],
    recurrence_options: ["none"],
  };
  const studio = {
    name: "Silver Lake Conservatory of Dance and Performing Arts",
    branding: { logoUrl: "https://example.test/missing.png" },
    bookingDefaults: { showPrices: true, bookingButtonLabel: "Choose a time" },
    bookingPage: {
      registerLabel: "Reserve a place",
      customColors: {
        primary: "#ffffff",
        secondary: "#111111",
        background: "#fafafa",
      },
    },
    timezone: "America/New_York",
  };
  const catalog = {
    studio,
    services: [
      service,
      { ...service, id: "other", name: "Audition practice", slug: "practice" },
      {
        ...service,
        id: "class",
        category: "group_class",
        slug: "group",
        name: "Ensemble workshop",
      },
    ],
    offerings: [1, 2].map((i) => ({
      service_id: "class",
      id: "date" + i,
      starts_at: "2027-02-0" + i + "T14:00:00Z",
      ends_at: "2027-02-0" + i + "T15:00:00Z",
      enrollment_closes_at: "2027-01-30T12:00:00Z",
      scheduled_format: "google_meet",
      capacity: 10,
      enrolled: 2,
      title: "Ensemble workshop",
    })),
  };
  await page.clock.setFixedTime(new Date("2027-01-20T17:53:00Z"));
  let first = true;
  await page.route("**/api/v2/public/booking/services", async (route) => {
    if (first) {
      first = false;
      await expect(
        page.getByRole("status").filter({ hasText: "Loading lessons" }),
      ).toBeVisible();
      await route.fulfill({ json: { studio } });
    } else await route.fulfill({ json: catalog });
  });
  await page.goto("/book");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("link", { name: "Choose a time · Individual voice" }),
  ).toHaveAttribute("href", "/book/voice");
  await expect(
    page.getByRole("link", { name: "Choose a time · Audition practice" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Group classes" }).click();
  for (const i of [1, 2]) {
    await expect(
      page.locator('a[href="/book/group?offering=date' + i + '"]'),
    ).toHaveAccessibleName(
      new RegExp("^Reserve a place · Ensemble workshop · Feb " + i + ","),
    );
  }
  await expect(page.locator("main")).not.toContainText("Darius");
  await expect(
    page.locator(".booking-logo, .booking-introduction"),
  ).toHaveCount(0);
  await expect(page.locator(".booking-footer")).toContainText(studio.name);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
});
