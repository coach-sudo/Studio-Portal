import { expect, test } from "@playwright/test";

const link = "a".repeat(43);
const service = {
  id: "synthetic-virtual",
  slug: "synthetic-virtual",
  name: "Private acting coaching",
  category: "private",
  duration_minutes: 60,
  price_minor: 6000,
  currency: "USD",
  location_options: ["google_meet"],
  default_location: "google_meet",
  recurrence_options: ["none"],
  payment_policies: ["credits"],
  policy: { cancellationWindowHours: 24, settlement: "return_credit" },
};
const fixture = {
  packageId: "synthetic-gift-package",
  serviceSlug: service.slug,
  available: 4,
  forMinor: true,
  learner: "Sam",
  maskedEmail: "s•••@example.test",
  coach: {
    name: "Darius A. Journigan",
    title: "Acting Coach",
    website: "https://www.d-a-j.com/",
  },
};

test("@mobile personal booking opens without login and confirms a single zero-dollar lesson", async ({
  page,
}) => {
  const requirePhone = (page.viewportSize()?.width ?? 0) < 400;
  let exchanges = 0;
  let confirmations = 0;
  await page.route("**/api/v2/gift-certificates/*", async (route) => {
    if (route.request().url().endsWith("/open_booking")) {
      exchanges++;
      expect(route.request().postDataJSON()).toMatchObject({
        secret: link,
        session: expect.stringMatching(/^[\w-]{43}$/),
      });
    }
    await route.fulfill({ json: fixture });
  });
  await page.route("**/api/v2/public/booking/services", (route) =>
    route.fulfill({
      json: {
        studio: {
          name: "Synthetic studio",
          timezone: "America/New_York",
          branding: {},
          bookingDefaults: { requirePhone },
        },
        services: [service],
        offerings: [],
      },
    }),
  );
  await page.route("**/api/v2/public/booking/availability?*", (route) => {
    expect(new URL(route.request().url()).searchParams.get("serviceId")).toBe(
      service.id,
    );
    const starts = new Date();
    starts.setDate(starts.getDate() + 2);
    return route.fulfill({
      json: {
        slots: [
          {
            startsAt: starts.toISOString(),
            endsAt: new Date(starts.getTime() + 3600_000).toISOString(),
          },
        ],
      },
    });
  });
  await page.route("**/api/v2/public/booking/holds", async (route) => {
    confirmations++;
    expect(route.request().headers()["authorization"]).toBeUndefined();
    expect(route.request().headers()["x-gift-booking"]).toBe("personal");
    expect(route.request().postDataJSON()).toMatchObject({
      giftPackageId: fixture.packageId,
      serviceId: service.id,
      paymentPolicy: "credits",
      termsAccepted: true,
      forMinor: true,
    });
    expect(route.request().postDataJSON().guestPhone).toBe(
      requirePhone ? "2025550100" : undefined,
    );
    await route.fulfill({
      json: {
        status: "confirmed",
        reference: "SYNTHETIC",
        remaining: 3,
        delivery: "failed",
      },
    });
  });
  await page.goto(`/gift/book#book=${link}`);
  await expect(page).toHaveURL(/\/gift\/book$/);
  expect(exchanges).toBe(0);
  await page
    .getByRole("button", { name: "Choose a time", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: service.name })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Meet your acting coach" }),
  ).toBeVisible();
  await expect(page.getByText("$0.00", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Student or guardian sign in" }),
  ).toHaveCount(0);
  const width = page.viewportSize()?.width;
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(width!);
  const times = page.locator(".booking-time-list button");
  await expect(times).toHaveCount(1);
  await times.first().click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(
    page.getByText(/Booking for Sam.*Verified guardian email/),
  ).toBeVisible();
  await page
    .getByRole("checkbox", { name: /parent or legal guardian/ })
    .check();
  const confirm = page.getByRole("button", {
    name: "Confirm my gifted lesson",
  });
  if (requirePhone) {
    await expect(confirm).toBeDisabled();
    await page
      .getByRole("textbox", { name: /guardian phone number/i })
      .fill("2025550100");
  } else {
    await expect(
      page.getByRole("textbox", { name: /phone number/i }),
    ).toHaveCount(0);
  }
  await confirm.click();
  await expect(
    page.getByRole("heading", { name: "You’re booked!" }),
  ).toBeVisible();
  await expect(page.getByText("3 gifted lessons available")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Book another gifted lesson" }),
  ).toBeVisible();
  expect(confirmations).toBe(1);
});
