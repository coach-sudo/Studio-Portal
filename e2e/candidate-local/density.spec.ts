import { expect, test } from "@playwright/test";
import { catalog, slot } from "./bookingFixture";

test("photo-free lessons and two-day registration keep the first action in view", async ({
  page,
  browserName,
}) => {
  const days = [0, 1].map((n) => ({
    startsAt: new Date(Date.parse(slot.startsAt) + n * 86400000).toISOString(),
    endsAt: new Date(Date.parse(slot.endsAt) + n * 86400000).toISOString(),
  }));
  let showPrices = true;
  await page.route("**/api/v2/public/booking/services", (route) =>
    route.fulfill({
      json: {
        studio: {
          ...catalog.studio,
          bookingPage: { showTrustRow: true },
          bookingDefaults: { ...catalog.studio.bookingDefaults, showPrices },
          bookingCopy: {
            headline: "Book a lesson",
            intro: "Individual coaching for your next performance.",
          },
        },
        services: [
          {
            ...catalog.services[0],
            name: "Private voice coaching",
            location_options: ["google_meet", "in_person"],
            location_price_adjustments: { in_person: 2000 },
          },
          catalog.services[1],
        ],
        offerings: [{ ...catalog.offerings[0], days }],
      },
    }),
  );
  const card = page.locator(".service-card");
  const action = card.getByRole("link");
  for (const path of ["/book", "/classes"]) {
    await page.goto(path);
    await expect(action).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(action).toBeInViewport({ ratio: 1 });
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBe(0);
    await expect(card).toContainText("$65.00");
    if (path === "/book") {
      await expect(card).toContainText("In person +$20.00");
      await expect(card).toContainText("45 min");
      const filter = page.getByRole("button", { name: "Filter", exact: true });
      await page.getByLabel("Sort by").press("Tab");
      await expect(filter).toBeFocused();
      await filter.press("Enter");
      await expect(page.locator("#catalog-format")).toBeVisible();
      await filter.press("Space");
      await expect(filter).toBeFocused();
      // This WebKit runner tabs through form controls and skips all links.
      if (browserName === "webkit") await action.focus();
      else await page.keyboard.press("Tab");
      await expect(action).toBeFocused();
      await action.press("Enter");
      await expect(page).toHaveURL(/\/book\/studio$/);
    } else {
      await expect(card.locator("time")).toHaveCount(2);
      await expect(card).toContainText("2 days · one registration");
      await expect(card).toContainText("5 spots left");
      await expect(action).toHaveAttribute(
        "href",
        "/book/choir?offering=rehearsal",
      );
    }
  }
  showPrices = false;
  await page.goto("/book");
  await expect(card).toContainText("In person");
  await expect(card).not.toContainText("$");
  await expect(
    page.getByLabel("Sort by").locator('option[value="price"]'),
  ).toHaveCount(0);
  await expect(action).toBeInViewport({ ratio: 1 });
});
