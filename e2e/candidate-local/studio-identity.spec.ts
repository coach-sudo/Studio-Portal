import { expect, test, type Locator } from "@playwright/test";
import { installFixture } from "./fixture";
import { catalog, slot } from "./bookingFixture";

const name = "Juniper-Hill School of Movement";
const img = "https://images.example.test/";
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="450" height="100"><rect width="450" height="100" fill="#3c512f"/></svg>';
const palette = (region: Locator) =>
  region.evaluate((el) =>
    Object.fromEntries(
      Array.from((el as HTMLElement).style)
        .filter((k) => k.startsWith("--book-"))
        .map((k) => [k, getComputedStyle(el).getPropertyValue(k)]),
    ),
  );
test.use({ timezoneId: "America/Los_Angeles" });
test.beforeEach(async ({ page }) => {
  await page.route(img + "**", (r) =>
    r.request().url().includes("broken")
      ? r.abort()
      : r.fulfill({
          contentType: "image/svg+xml",
          body: svg,
          headers: { "Access-Control-Allow-Origin": "*" },
        }),
  );
});
test("studio changes from a blank name through new and removed logos", async ({
  page,
  context,
}) => {
  const studio = { name: "  ", logoUrl: "" };
  await installFixture(context, "student", { studio });
  await page.goto("/portal");
  const word = page.locator(".shell-brand .wordmark");
  await expect(word).toHaveText("Coach’D");
  await expect(page.locator(".workspace-toolbar-brand")).toHaveText("Coach’D");
  for (const item of ["oak.svg", "cedar.svg", ""]) {
    studio.name = item ? name + " " + item.split(".")[0] : "New Conservatory";
    studio.logoUrl = item ? img + item : "";
    await page.reload();
    await expect(word).toHaveText(studio.name);
    await expect(page.locator(".workspace-toolbar-brand")).toHaveText(
      studio.name,
    );
    await expect(page).toHaveTitle(new RegExp(studio.name));
    if (item)
      await expect(page.locator(".shell-brand img")).toHaveAttribute(
        "src",
        studio.logoUrl,
      );
    else await expect(page.locator(".shell-brand img")).toHaveCount(0);
  }
});
test("public terms keep the existing legal operator for incomplete and configured studios", async ({
  page,
  context,
}) => {
  await installFixture(context, "unrelated");
  let ready = false;
  await page.route("**/api/v2/public/booking/services", (r) =>
    r.fulfill({
      json: {
        studio: {
          name: ready ? name : " ",
          branding: {},
          bookingPage: { footerWebsiteUrl: "https://sunrise.example.test" },
        },
      },
    }),
  );
  const loaded = page.waitForResponse((r) => r.url().endsWith("/services"));
  await page.goto("/terms");
  await loaded;
  await expect(page.locator("header .wordmark")).toHaveText("Coach’D");
  await expect(page.locator("footer a")).toHaveCount(0);
  const legal = await page.locator("article").innerText();
  ready = true;
  await page.reload();
  await expect(page.locator("header .wordmark")).toHaveText(name);
  await expect(page.locator("header .wordmark")).toHaveAttribute(
    "href",
    "/book",
  );
  await expect(page).toHaveTitle("Terms · Coach’D — " + name);
  await expect(page.locator("footer a")).toHaveAttribute(
    "href",
    "https://sunrise.example.test",
  );
  expect(await page.locator("article").innerText()).toEqual(legal);
  await expect(page.locator("article h1")).toHaveText(
    "Coach Darius Terms and Conditions",
  );
});
for (const mode of ["natural", "crop", "broken", "absent"] as const)
  test(
    "public pages match Settings with " + mode + " imagery",
    async ({ page, context }, info) => {
      const dark = mode === "crop" || mode === "absent";
      const asset = mode === "absent" ? undefined : img + mode + ".svg";
      const studio = {
        name,
        coachName: "Robin",
        contactEmail: "hello@example.test",
        timezone: "America/New_York",
        bookingCopy: {
          eyebrow: "Movement",
          headline: "Private coaching",
          intro: "Plan a session.",
        },
        bookingDefaults: {
          ...catalog.studio.bookingDefaults,
          showPrices: true,
          bookingButtonLabel: "See my times",
        },
        branding: {
          primaryColor: "#134138",
          secondaryColor: "#dcaf70",
          surfaceColor: "#ffffff",
          accentColor: "#341f30",
          logoUrl: asset,
        },
        bookingPage: {
          classHeadline: "Studio workshops",
          classIntro: "Learn in a small group.",
          classHeaderUrl: asset,
          classHeaderAlt: "Workshop schedule",
          classHeaderFit: dark ? "cover" : "contain",
          classHeaderLink: "https://sunrise.example.test/events",
          classHeaderHorizontal: 28,
          classHeaderPosition: 67,
          classHeaderOverlay: mode === "crop",
          colorSource: "custom",
          customColors: {
            primary: dark ? "#ffffff" : "#161616",
            background: dark ? "#141414" : "#ffffff",
            secondary: "#834423",
          },
          colorVariant: "original",
          registerLabel: "Reserve seat",
          showTrustRow: !dark,
          showCoachIntro: true,
          coachBio: "I teach movement.",
          footerWebsiteUrl: "",
        },
      };
      await installFixture(context, "coach", { settings: studio, studio });
      const days = [0, 1].map((n) => ({
        startsAt: new Date(
          Date.parse(slot.startsAt) + 86400000 * n,
        ).toISOString(),
        endsAt: new Date(Date.parse(slot.endsAt) + 86400000 * n).toISOString(),
      }));
      const data = {
        studio,
        offerings: [{ ...catalog.offerings[0], days }],
        services: [
          ...catalog.services,
          {
            ...catalog.services[0],
            name: "Audition",
            id: "audition",
            slug: "audition",
            price_minor: 4500,
          },
        ],
      };
      await page.route("**/api/v2/public/booking/services", (r) =>
        r.fulfill({ json: data }),
      );
      await page.goto("/coach/settings?panel=public");
      const preview = page.getByRole("region", {
        name: "Booking page preview",
      });
      await expect(preview.locator(".intro-copy strong")).toHaveText(
        "Studio workshops",
      );
      const colors = await palette(preview);
      expect(colors["--book-bg"]).toBe(
        studio.bookingPage.customColors.background,
      );
      const photo = preview.locator(".class-header-photo");
      if (mode === "natural" || mode === "crop")
        await expect(photo).toHaveAttribute("src", asset!);
      await page
        .getByRole("group", { name: "Page preview" })
        .getByRole("button", { name: "Private lessons" })
        .click();
      await expect(preview.locator(".intro-copy strong")).toHaveText(
        "Private coaching",
      );
      await page.goto("/book");
      await expect(page.locator(".service-next a")).toHaveCount(2);
      expect(await palette(page.locator(".booking-public"))).toEqual(colors);
      await expect(
        page.getByRole("link", { name: "See my times · Studio practice" }),
      ).toHaveAttribute("href", "/book/studio");
      await page.getByLabel("Sort by").selectOption("price");
      await expect(page.locator(".service-next a").first()).toHaveAttribute(
        "href",
        "/book/audition",
      );
      await page.getByRole("button", { name: "Filter", exact: true }).click();
      await page.locator("#catalog-format").selectOption("google_meet");
      await expect(page.locator(".service-next a")).toHaveCount(2);
      await page.getByRole("link", { name: "Group classes" }).click();
      await expect(page.locator(".catalog-intro h1")).toHaveText(
        "Studio workshops",
      );
      expect(await palette(page.locator(".booking-public"))).toEqual(colors);
      await expect(page.locator(".catalog-benefits")).toHaveCount(dark ? 0 : 1);
      await expect(
        page.locator(".service-catalog + .booking-introduction"),
      ).toContainText("I teach movement.");
      await expect(page.locator(".class-schedule time")).toHaveCount(2);
      const date = await page.evaluate(
        (instant) =>
          new Date(instant).toLocaleString(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          }),
        slot.startsAt,
      );
      const link = page.getByRole("link", {
        name: "Reserve seat · Choir · " + date,
      });
      await expect(link).toHaveAttribute(
        "href",
        "/book/choir?offering=rehearsal",
      );
      if (mode === "broken" || mode === "absent") {
        await expect(
          page.locator(".class-header-photo,.booking-logo"),
        ).toHaveCount(0);
      } else {
        const banner = page.locator(".class-header-photo");
        await expect(banner).toHaveCSS(
          "object-fit",
          dark ? "cover" : "contain",
        );
        await expect(banner).toHaveCSS("object-position", "28% 67%");
        await expect(page.locator(".overlay-title")).toHaveCount(dark ? 1 : 0);
        await expect(page.locator(".class-header-link")).toHaveAttribute(
          "href",
          studio.bookingPage.classHeaderLink,
        );
        if (dark) {
          // Overlay text can be taller than a 2:1 image on narrow screens.
          await expect(banner).toHaveCSS("aspect-ratio", "2 / 1");
          await expect
            .poll(() =>
              banner.evaluate((el) => {
                const frame = el.closest(".overlay-title");
                const copy = frame?.querySelector(".intro-copy");
                return (
                  frame &&
                  copy &&
                  el.clientHeight === frame.clientHeight &&
                  el.clientWidth === frame.clientWidth &&
                  Math.abs(
                    el.clientHeight -
                      Math.max(el.clientWidth / 2, copy.clientHeight),
                  ) <= 1
                );
              }),
            )
            .toBe(true);
        } else {
          await expect
            .poll(() =>
              banner.evaluate((el) =>
                Math.round((el.clientWidth / el.clientHeight) * 10),
              ),
            )
            .toBe(45);
        }
      }
      await expect(page.locator("main")).not.toContainText("Darius");
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath("classes-" + mode + ".png"),
        fullPage: true,
      });
      await link.click();
      await expect(page.locator(".booking-summary")).toContainText("2 days");
    },
  );
