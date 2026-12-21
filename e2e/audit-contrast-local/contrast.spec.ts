import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
const contrastColors = {
  primaryColor: "#37129b",
  secondaryColor: "#a7d3eb",
  accentColor: "#cf1b96",
  surfaceColor: "#c2daff",
};
for (const width of [320, 390, 768, 1440])
  test(`independent studio booking at ${width}`, async ({
    page,
    context,
  }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await context.route("**/*", (r) =>
      new URL(r.request().url()).origin === "http://127.0.0.1:4191"
        ? r.continue()
        : r.abort(),
    );
    const website =
      width === 320 || width === 1440
        ? "https://sunrise.example.test/lessons"
        : "";
    const logo = "http://127.0.0.1:4191/synthetic-logo.svg";
    await context.route(logo, (r) =>
      r.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="16" fill="#37129b"/></svg>',
      }),
    );
    const row = {
      id: "voice",
      slug: "private-acting-coaching-30",
      name: "Private Acting Coaching — 30 minutes",
      category: "private",
      duration_minutes: 30,
      price_minor: 6500,
      deposit_minor: 0,
      currency: "USD",
      description: "Prepare a scene for your next audition.",
      policy: {
        cancellationWindowHours: 24,
        rescheduleLimit: 1,
        settlement: "credit",
      },
      location_options: ["google_meet"],
      default_location: "google_meet",
      booking_horizon_days: 90,
      payment_policies: ["pay_later"],
      recurrence_options: ["none"],
    };
    await context.route("**/api/v2/public/booking/services", (r) =>
      r.fulfill({
        json: {
          services: [row],
          offerings: [],
          studio: {
            name: "E2E Contrast Studio",
            coachName: "Synthetic Coach",
            contactEmail: "e2e-contrast@example.test",
            branding: { ...contrastColors, logoUrl: logo },
            bookingCopy: {
              eyebrow: "Sunrise",
              headline: "Book a coaching session",
              intro: "Choose a lesson to see the available times.",
            },
            bookingPage: {
              footerWebsiteUrl: website,
              footerWebsiteLabel: "Sunrise website",
              showCoachIntro: false,
            },
            bookingDefaults: {
              allowPayLater: true,
              requirePhone: false,
              showPrices: true,
              bookingButtonLabel: "View times",
              confirmationMessage:
                "Synthetic booking response. External delivery remains unverified.",
            },
          },
        },
      }),
    );
    const startsAt = new Date(Date.now() + 2 * 86400000).toISOString();
    await context.route("**/api/v2/public/booking/availability?**", (r) =>
      r.fulfill({
        json: {
          slots: [
            {
              startsAt,
              endsAt: new Date(Date.parse(startsAt) + 1800000).toISOString(),
            },
          ],
        },
      }),
    );
    let holds = 0;
    await context.route("**/api/v2/public/booking/holds", (r) =>
      ++holds === 1
        ? r.fulfill({
            status: 503,
            json: {
              code: "PROVIDER_UNAVAILABLE",
              message: "Synthetic service failure. Your details are preserved.",
              retryable: true,
              correlationId: "e2e-contrast",
            },
          })
        : r.fulfill({
            json: {
              status: "confirmed",
              reference: "E2E-CONTRAST",
              manageUrl: "/booking/e2e-synthetic",
            },
          }),
    );
    const evidence: unknown[] = [];
    async function inspect(state: string) {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      const measured = await page
        .locator(".booking-summary")
        .evaluateAll((nodes) =>
          nodes.flatMap((node) => {
            const rgb = (value: string) =>
              (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
            const luminance = (value: string) =>
              rgb(value)
                .map((n) => {
                  const c = n / 255;
                  return c <= 0.04045
                    ? c / 12.92
                    : ((c + 0.055) / 1.055) ** 2.4;
                })
                .reduce(
                  (sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i],
                  0,
                );
            const background = getComputedStyle(node).backgroundColor,
              b = luminance(background);
            return [...node.querySelectorAll("h1,p,dt,dd,span,small,strong")]
              .filter((el) => el.textContent?.trim())
              .map((el) => {
                const color = getComputedStyle(el).color,
                  f = luminance(color);
                return {
                  element: el.tagName,
                  color,
                  background,
                  ratio: (Math.max(f, b) + 0.05) / (Math.min(f, b) + 0.05),
                };
              });
          }),
        );
      for (const pair of measured)
        expect(pair.ratio).toBeGreaterThanOrEqual(4.5);
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze();
      expect(
        axe.violations.map((v) => ({
          id: v.id,
          nodes: v.nodes.map((n) => n.target),
        })),
      ).toEqual([]);
      evidence.push({ state, measured });
      await page.screenshot({
        path: info.outputPath(`${state}-${width}.png`),
        fullPage: true,
      });
    }
    await page.goto("/book");
    await expect(
      page.getByRole("heading", { name: "Book a coaching session" }),
    ).toBeVisible();
    await expect(page).toHaveTitle("E2E Contrast Studio — Booking · Coach’D");
    await expect(
      page.getByRole("link", { name: "E2E Contrast Studio home" }),
    ).toHaveAttribute("href", "/book");
    await expect(page.locator(".booking-footer")).toContainText(
      "e2e-contrast@example.test",
    );
    const site = page.getByRole("link", { name: "Sunrise website" });
    if (website) await expect(site).toHaveAttribute("href", website);
    else
      await expect(page.locator(".booking-footer a[href^=http]")).toHaveCount(
        0,
      );
    await expect(page.locator(".booking-logo")).toHaveCount(2);
    for (const img of await page.locator(".booking-logo").all())
      await expect(img).toHaveAttribute("src", logo);
    expect(await page.locator("main").ariaSnapshot()).not.toMatch(
      /Darius|d-a-j\.com|strikingly/i,
    );
    expect(
      await page
        .locator("main a, main img")
        .evaluateAll((nodes) =>
          nodes
            .map((n) => n.getAttribute("href") || n.getAttribute("src"))
            .join(" "),
        ),
    ).not.toMatch(/Darius|d-a-j\.com|strikingly/i);
    await inspect("catalog");
    await page.goto("/book/private-acting-coaching-30");
    await expect(page.locator(".booking-summary")).toBeVisible();
    await inspect("setup");
    await page.getByRole("button", { name: /Choose a time/i }).focus();
    await page.keyboard.press("Enter");
    const next = page.getByRole("button", { name: /^Continue/ });
    await expect(next).toBeDisabled();
    await inspect("time-disabled");
    const slot = page.locator(".booking-time-list button").first();
    await slot.focus();
    await page.keyboard.press("Enter");
    await expect(next).toBeEnabled();
    await next.focus();
    expect(await next.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe(
      "solid",
    );
    await page.keyboard.press("Enter");
    await inspect("details");
    await page.getByRole("button", { name: /Review payment/ }).click();
    expect(
      await page
        .getByLabel("Student name", { exact: true })
        .evaluate((el: HTMLInputElement) => el.validity.valueMissing),
    ).toBe(true);
    await page
      .getByLabel("Student name", { exact: true })
      .fill("E2E Contrast Learner");
    await page
      .getByLabel("Student email", { exact: true })
      .fill("e2e-contrast@example.test");
    const phone = page.getByRole("textbox", { name: /Phone number/ });
    if ((await phone.getAttribute("required")) !== null)
      await phone.fill("5550001234");
    await page.getByRole("button", { name: /Review payment/ }).click();
    await expect(
      page.getByRole("button", { name: /^Confirm booking$/ }),
    ).toBeDisabled();
    await inspect("payment-disabled");
    await page.getByRole("checkbox", { name: /Terms and Conditions/i }).check();
    await page.getByRole("button", { name: /^Confirm booking$/ }).click();
    await expect(page.getByRole("alert")).toContainText(
      "Your details are preserved",
    );
    await inspect("error");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.getByLabel("Student name", { exact: true })).toHaveValue(
      "E2E Contrast Learner",
    );
    await page.getByRole("button", { name: /Review payment/ }).click();
    await page.getByRole("button", { name: /^Confirm booking$/ }).click();
    await expect(
      page.getByText("Booking confirmed", { exact: true }),
    ).toBeVisible();
    await inspect("confirmation");
    await info.attach("computed-contrast", {
      body: JSON.stringify(evidence, null, 2),
      contentType: "application/json",
    });
  });
