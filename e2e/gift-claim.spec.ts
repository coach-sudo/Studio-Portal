import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const fixture = {
  title: "Synthetic acting intensive",
  occasion: "Synthetic raffle",
  duration: 60,
  quantity: 4,
  retailMinor: 24000,
  currency: "USD",
  issuedOn: "2026-12-05",
  claimBy: "2027-03-05",
  transferable: true,
  canSubmit: true,
};

test("@mobile @a11y public gift QR destination, private validation and recipient choices", async ({
  page,
}) => {
  let submitted = 0;
  await page.route("**/api/v2/gift-certificates/*", async (route) => {
    const request = route.request();
    const action = new URL(request.url()).pathname.split("/").at(-1);
    if (action === "open_code") {
      if (request.postDataJSON().secret === "demo - gift - 0001")
        await route.fulfill({ json: fixture });
      else
        await route.fulfill({
          status: 400,
          json: { message: "We couldn’t open this gift." },
        });
    } else {
      const body = request.postDataJSON();
      expect(body).toMatchObject({
        mode: "guardian",
        name: "Example Guardian",
        actor: "Example Actor",
        consent: true,
      });
      expect(body).not.toHaveProperty("secret");
      submitted++;
      await route.fulfill({ json: { state: "claim_pending" } });
    }
  });
  for (const width of [320, 375, 390, 430, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: width === 430 ? 360 : 820 });
    await page.goto("/gift/claim");
    await expect(
      page.getByRole("heading", { name: "The gift of acting." }),
    ).toBeVisible();
    await expect(page.getByText(fixture.title)).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 320, height: 650 });
  const code = page.getByLabel("Private redemption code");
  await code.fill("incorrect");
  await page.getByRole("button", { name: "Find my gift" }).click();
  await expect(page.getByRole("alert")).toContainText("couldn’t open");
  await expect(code).toHaveValue("incorrect");
  await expect(page.getByText(fixture.title)).toHaveCount(0);
  await code.fill("demo - gift - 0001");
  await code.press("Enter");
  await expect(
    page.getByRole("heading", { name: fixture.title }),
  ).toBeFocused();
  await expect(page.getByText("4 lessons", { exact: true })).toBeVisible();
  await expect(code).toHaveCount(0);
  await expect(page).toHaveURL(/\/gift\/claim$/);
  await page.getByRole("radio", { name: "I’m keeping it for myself!" }).check();
  await expect(page.getByLabel("I’m 18 or older.")).toBeVisible();
  await expect(page.getByLabel("Actor’s name")).toHaveCount(0);
  await page
    .getByRole("radio", { name: "I’d like to gift it to someone." })
    .check();
  await expect(
    page.getByRole("button", { name: "Create acceptance link" }),
  ).toBeVisible();
  await page
    .getByRole("radio", {
      name: "It’s for my child or someone I’m the guardian of.",
    })
    .check();
  await page.getByLabel("Guardian name").fill("Example Guardian");
  await page.getByLabel("Guardian email").fill("guardian@example.com");
  await page.getByLabel("Actor’s name").fill("Example Actor");
  await page
    .getByRole("checkbox", { name: /parent or legal guardian/ })
    .check();
  const issues = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(issues.violations).toEqual([]);
  await page.getByRole("button", { name: "Submit claim" }).click();
  await expect(
    page.getByRole("heading", {
      name: "Your gift claim is received",
    }),
  ).toBeVisible();
  expect(submitted).toBe(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
});

test("@mobile gift invitation fragment stays out of HTTP requests", async ({
  page,
}) => {
  const privateValue = "E".repeat(43);
  await page.route(
    "**/api/v2/gift-certificates/open_transfer",
    async (route) => {
      expect(route.request().postDataJSON()).toEqual({ secret: privateValue });
      expect(route.request().url()).not.toContain(privateValue);
      expect(route.request().headers().referer).not.toContain(privateValue);
      await route.fulfill({ json: fixture });
    },
  );
  await page.goto(`/gift/claim#accept=${privateValue}`);
  await expect(page).toHaveURL(/\/gift\/claim$/);
  await page.getByRole("button", { name: "Open gift invitation" }).click();
  await expect(
    page.getByRole("heading", { name: fixture.title }),
  ).toBeVisible();
  await expect(page.getByText("I’d like to gift it to someone.")).toHaveCount(
    0,
  );
});

test("GIFT-01.1 verification waits for an explicit recipient action and shows coach review status", async ({
  page,
}) => {
  let verifications = 0;
  await page.route("**/api/v2/gift-certificates/verify", async (route) => {
    verifications++;
    await route.fulfill({
      json: { ...fixture, state: "verified", email: "verified@example.test" },
    });
  });
  await page.goto("/gift/claim#verify=" + "v".repeat(43));
  await expect(page).toHaveURL(/\/gift\/claim$/);
  expect(verifications).toBe(0);
  await page.getByRole("button", { name: "Verify my email" }).click();
  await expect(
    page.getByRole("heading", { name: "Email verified!" }),
  ).toBeVisible();
  await expect(page.getByText("verified@example.test")).toBeVisible();
  await expect(page.getByText(/awaiting coach approval/)).toBeVisible();
  expect(verifications).toBe(1);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("@mobile corrected email can request a new link after the cooldown", async ({
  page,
}) => {
  await page.clock.install();
  let resend = 0;
  await page.route("**/api/v2/gift-certificates/*", async (route) => {
    const action = new URL(route.request().url()).pathname.split("/").at(-1);
    switch (action) {
      case "open_code":
        await route.fulfill({ json: fixture });
        break;
      case "submit":
        await route.fulfill({
          json: {
            state: "claim_pending",
            email: "old@example.test",
            delivery: "accepted",
          },
        });
        break;
      case "correct_email":
        expect(route.request().postDataJSON()).toEqual({
          email: "correct@example.test",
        });
        await route.fulfill({
          json: {
            state: "claim_pending",
            email: "correct@example.test",
            delivery: "superseded",
          },
        });
        break;
      case "resend_verification":
        resend++;
        await route.fulfill({ json: { delivery: "accepted" } });
        break;
      default:
        await route.abort();
    }
  });
  await page.goto("/gift/claim");
  await page.getByLabel("Private redemption code").fill("demo-gift-0001");
  await page.getByRole("button", { name: "Find my gift" }).click();
  await page.getByRole("radio", { name: "I’m keeping it for myself!" }).check();
  await page.getByLabel("Your full name").fill("Example Actor");
  await page.getByLabel("Your email").fill("old@example.test");
  await page.getByLabel("I’m 18 or older.").check();
  await page.getByRole("button", { name: "Submit claim" }).click();
  await page.getByRole("button", { name: "Correct email address" }).click();
  await page.getByLabel("Corrected email").fill("correct@example.test");
  await page.getByRole("button", { name: "Save corrected email" }).click();
  await expect(page.getByText("correct@example.test")).toBeVisible();
  await expect(
    page.getByText(/previous link is no longer valid/),
  ).toBeVisible();
  const button = page.getByRole("button", {
    name: "Resend verification email",
  });
  await expect(button).toBeDisabled();
  await page.clock.fastForward(121_000);
  await expect(button).toBeEnabled();
  await button.click();
  await expect(
    page.getByRole("heading", { name: "Check your inbox" }),
  ).toBeVisible();
  expect(resend).toBe(1);
});
