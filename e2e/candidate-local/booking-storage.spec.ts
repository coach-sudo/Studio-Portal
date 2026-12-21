import { installFixture, ids } from "./fixture";
import { expect, test, type Page } from "@playwright/test";

const service = {
  id: "solo",
  slug: "studio",
  name: "Studio practice",
  category: "private",
  location_options: ["google_meet"],
  default_location: "google_meet",
  booking_horizon_days: 120,
  duration_minutes: 45,
  price_minor: 6500,
  deposit_minor: 0,
  currency: "USD",
  policy: {
    cancellationWindowHours: 24,
    rescheduleLimit: 1,
    settlement: "credit",
  },
  description: "Individual session.",
  payment_policies: ["pay_later"],
  recurrence_options: ["none"],
};
const start = Date.now() + 7 * 86400000;
const slot = {
  startsAt: new Date(start).toISOString(),
  endsAt: new Date(start + 2700000).toISOString(),
};
const catalog = {
  studio: {
    name: "Sunrise Music",
    bookingDefaults: { allowPayLater: true, requirePhone: false },
    bookingPage: {},
    branding: {},
    timezone: "America/New_York",
  },
  services: [
    service,
    {
      ...service,
      id: "ensemble",
      slug: "choir",
      category: "group_class",
      name: "Choir",
    },
  ],
  offerings: [
    {
      id: "rehearsal",
      service_id: "ensemble",
      title: "Open rehearsal",
      starts_at: slot.startsAt,
      ends_at: slot.endsAt,
      capacity: 6,
      enrolled: 1,
      scheduled_format: "google_meet",
      enrollment_closes_at: new Date(start - 86400000).toISOString(),
    },
  ],
};
type Fault = "getter" | "getItem" | "setItem" | "removeItem" | "none";
const codes = "?ref=%20spring%20&discount=%20promo%20";
async function setup(
  page: Page,
  fault: Fault,
  outcome: "ok" | "checkout" | "retry" | "processing" = "ok",
) {
  const errors: string[] = [],
    redirects: string[] = [],
    submissions: { key: string; body: Record<string, unknown> }[] = [];
  page.on("pageerror", (e) => errors.push(e.name));
  await page.addInitScript((mode) => {
    const store = window.sessionStorage;
    store.setItem("studio-reward-code", "OLD");
    store.setItem("studio-referral-code", "OLDREF");
    const deny = () => {
      throw new DOMException("Storage denied", "SecurityError");
    };
    if (mode === "getter")
      Object.defineProperty(window, "sessionStorage", { get: deny });
    else if (mode !== "none") {
      const original = Storage.prototype[mode];
      Object.defineProperty(Storage.prototype, mode, {
        value: function (this: Storage, key: string, ...args: string[]) {
          if (this === store && /^studio-(reward|referral)-code$/.test(key))
            deny();
          return Reflect.apply(original, this, [key, ...args]);
        },
      });
    }
  }, fault);
  let finish!: () => void;
  const delay = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route("**/*", async (r) => {
    const req = r.request(),
      url = new URL(req.url());
    if (url.href === "https://checkout.stripe.com/c/pay/synthetic") {
      redirects.push(url.pathname);
      return r.fulfill({
        contentType: "text/html",
        body: "Intercepted checkout",
      });
    }
    if (url.origin === "http://127.0.0.1:54399") return r.fallback();
    if (url.origin !== "http://127.0.0.1:4187") return r.abort();
    if (!url.pathname.startsWith("/api/")) return r.continue();
    if (url.pathname.endsWith("/services")) return r.fulfill({ json: catalog });
    if (url.pathname.endsWith("/availability"))
      return r.fulfill({ json: { slots: [slot] } });
    if (url.pathname.endsWith("/holds")) {
      submissions.push({
        key: req.headers()["idempotency-key"],
        body: req.postDataJSON(),
      });
      if (req.postDataJSON().reviewOnly)
        return r.fulfill({
          json: {
            status: "review",
            starts: [slot.startsAt],
            conflicts: [],
            skipped: [],
            existing: [],
            unitMinor: 6500,
            currency: "USD",
            timeZone: "America/New_York",
            canPay: false,
            invoicesEnabled: false,
          },
        });
      if (outcome === "retry" && submissions.length === 1) {
        await delay;
        return r.fulfill({
          status: 503,
          json: {
            code: "PROVIDER_UNAVAILABLE",
            message: "Temporary test failure",
            retryable: true,
            correlationId: "test-booking",
          },
        });
      }
      return r.fulfill({
        json:
          outcome === "checkout"
            ? { checkoutUrl: "https://checkout.stripe.com/c/pay/synthetic" }
            : outcome === "processing"
              ? { status: "processing" }
              : {
                  status: "confirmed",
                  reference: "SYNTHETIC",
                  manageUrl: "/booking/synthetic",
                },
      });
    }
    return r.abort();
  });
  return { errors, submissions, redirects, finish };
}

async function details(page: Page) {
  await page.getByLabel("Student name", { exact: true }).fill("Test Singer");
  await page
    .getByLabel("Student email", { exact: true })
    .fill("singer@example.test");
  await page.getByRole("button", { name: /Review payment/ }).click();
  await expect(page.locator(".booking-discount input")).toBeVisible();
}
async function selectDate(page: Page) {
  await page
    .locator('.service-next a[href="/book/choir?offering=rehearsal"]')
    .click();
  await details(page);
}
async function submit(page: Page) {
  await page.getByRole("checkbox", { name: /Terms and Conditions/i }).check();
  const button = page.getByRole("button", {
    name: "Confirm booking",
    exact: true,
  });
  await expect(button).toBeEnabled();
  return button;
}
test.use({ actionTimeout: 4500 });
for (const fault of ["none", "getter", "getItem", "setItem"] as const) {
  test(
    "catalog and exact class preserve URL codes with " + fault,
    async ({ page }) => {
      const flow = await setup(page, fault);
      await page.goto("/book" + (fault === "getItem" ? "" : codes));
      if (fault === "getItem") {
        await expect(page.locator(".service-next a").first()).toBeVisible();
        await page.goto("/book" + codes);
      }
      await page.getByRole("link", { name: "Group classes" }).click();
      await selectDate(page);
      await expect(page.locator(".booking-discount input")).toHaveValue(
        "PROMO",
      );
      await expect(page.locator(".booking-referral")).toBeVisible();
      if (fault === "none")
        expect(
          await page.evaluate(() =>
            sessionStorage.getItem("studio-reward-code"),
          ),
        ).toBe("PROMO");
      await (await submit(page)).click();
      await expect(
        page.getByText("Booking confirmed", { exact: true }),
      ).toBeVisible();
      expect(flow.submissions).toHaveLength(1);
      expect(flow.submissions[0].body).toMatchObject({
        offeringId: "rehearsal",
        discountCode: "PROMO",
        referralCode: "SPRING",
      });
      if (fault === "none")
        expect(
          await page.evaluate(() =>
            sessionStorage.getItem("studio-reward-code"),
          ),
        ).toBeNull();
      expect(flow.errors).toEqual([]);
    },
  );
}
test("edits and explicit removal win over denied cleanup and history", async ({
  page,
}) => {
  const flow = await setup(page, "removeItem");
  await page.goto("/classes" + codes);
  await selectDate(page);
  await page.locator(".booking-referral button").click();
  await page.locator(".booking-discount input").fill("edit!_1");
  await page.goBack();
  await selectDate(page);
  await expect(page.locator(".booking-discount input")).toHaveValue("EDIT_1");
  await expect(page.locator(".booking-referral")).toHaveCount(0);
  await page.locator(".booking-discount input").fill("");
  await page.goBack();
  await selectDate(page);
  await expect(page.locator(".booking-discount input")).toHaveValue("");
  expect(flow.errors).toEqual([]);
});
for (const outcome of ["ok", "checkout", "retry", "processing"] as const) {
  test(
    "private lesson with denied cleanup and " + outcome,
    async ({ page }) => {
      const flow = await setup(page, "removeItem", outcome);
      await page.goto("/book/studio");
      await page.getByRole("button", { name: /Choose a time/ }).click();
      await page.locator(".booking-time-list button").first().click();
      await page.getByRole("button", { name: /^Continue/ }).click();
      await details(page);
      await expect(page.locator(".booking-discount input")).toHaveValue("OLD");
      const button = await submit(page);
      await button.evaluate((el) => {
        el.click();
        el.click();
      });
      if (outcome === "retry") {
        await expect.poll(() => flow.submissions.length).toBe(1);
        await expect(
          page.getByRole("button", { name: /Reserving/ }),
        ).toBeDisabled();
        flow.finish();
        await expect(page.getByRole("alert")).toContainText(
          "Temporary test failure",
        );
        await expect(page.locator(".booking-discount input")).toHaveValue(
          "OLD",
        );
        await button.click();
      }
      if (outcome === "checkout") {
        await expect(page.getByText("Intercepted checkout")).toBeVisible();
        expect(flow.redirects).toEqual(["/c/pay/synthetic"]);
      } else if (outcome === "processing") {
        await expect(page.getByRole("alert")).toContainText("still processing");
      } else {
        await expect(
          page.getByText("Booking confirmed", { exact: true }),
        ).toBeVisible();
        await expect(page.getByRole("alert")).toHaveCount(0);
      }
      expect(flow.submissions).toHaveLength(outcome === "retry" ? 2 : 1);
      expect(flow.submissions[0].key).toBeTruthy();
      if (outcome === "retry")
        expect(flow.submissions[1]).toEqual(flow.submissions[0]);
      expect(flow.errors).toEqual([]);
    },
  );
}

test("reviewing a continuation keeps the reward and the exact series", async ({
  page,
  context,
}) => {
  await installFixture(context, "student");
  const flow = await setup(page, "none");
  await page.route("**/rest/v1/rpc/can_manage_student_lessons", (r) =>
    r.fulfill({ json: true, headers: { "access-control-allow-origin": "*" } }),
  );
  await page.goto(
    "/book/studio?" +
      new URLSearchParams({
        continueSeries: "series",
        student: ids.student,
        start: slot.startsAt,
        cadence: "weekly",
      }),
  );
  await page.getByRole("button", { name: /^Continue/ }).click();
  await page.getByRole("button", { name: /Review payment/ }).click();
  await page.getByRole("button", { name: "Check proposed dates" }).click();
  await expect(
    page.getByRole("heading", { name: "Payment review" }),
  ).toBeVisible();
  expect(flow.submissions).toHaveLength(1);
  expect(flow.submissions[0].body).toMatchObject({
    reviewOnly: true,
    startsAt: slot.startsAt,
    continuation: { studentId: ids.student, sourceSeriesId: "series" },
  });
  expect(
    await page.evaluate(() => sessionStorage.getItem("studio-reward-code")),
  ).toBe("OLD");
  expect(flow.redirects).toHaveLength(0);
  expect(flow.errors).toEqual([]);
});
test("gift credits exclude codes and reject unexpected checkout", async ({
  page,
  context,
}) => {
  await installFixture(context, "student");
  const flow = await setup(page, "removeItem", "checkout");
  await page.route("**/api/v2/gift-certificates/booking", (r) =>
    r.fulfill({
      json: {
        id: ids.student,
        name: "Test Singer",
        email: "test@example.test",
        isMinor: false,
        available: 1,
      },
    }),
  );
  await page.goto("/book/studio" + codes + "&gift=gift-1");
  await page.getByRole("button", { name: /Choose a time/ }).click();
  await page.locator(".booking-time-list button").first().click();
  await page.getByRole("button", { name: /^Continue/ }).click();
  await page.getByRole("button", { name: /Review payment/ }).click();
  await expect(page.locator(".booking-discount,.booking-referral")).toHaveCount(
    0,
  );
  await (await submit(page)).click();
  await expect(page.getByRole("alert")).toContainText("could not be covered");
  expect(flow.submissions).toHaveLength(1);
  expect(flow.submissions[0].body).toMatchObject({
    giftPackageId: "gift-1",
    paymentPolicy: "credits",
  });
  expect(flow.submissions[0].body).not.toHaveProperty("discountCode");
  expect(flow.submissions[0].body).not.toHaveProperty("referralCode");
  expect(flow.redirects).toHaveLength(0);
  expect(flow.errors).toEqual([]);
});
