import { expect, test } from "@playwright/test";
import { ids, installFixture } from "./fixture";
test.afterEach(async ({ page }) => {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(1);
});
const receipts = [1, 2].map((n) => ({
  id: "81000000-0000-4000-8000-00000000000" + n,
  lesson: "82000000-0000-4000-8000-00000000000" + n,
}));
for (const payerOnly of [false, true])
  test(
    "same-day receipts, payer only " + payerOnly,
    async ({ page, context }, info) => {
      await installFixture(context, "guardian", { payerOnly, receipts });
      await page.goto("/portal/payments?student=" + ids.student);
      const toggle = page
        .locator("summary")
        .filter({ hasText: "Payment history (2)" });
      await toggle.focus({ timeout: 6000 });
      await page.keyboard.press("Enter");
      const rows = page.locator(".payment-history-row");
      await expect(rows).toHaveCount(2);
      await rows.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath("history.png") });
      for (const [i, { id, lesson }] of receipts.entries()) {
        const row = rows.nth(i);
        await expect(row).toContainText("Receipt " + id);
        if (payerOnly) {
          await expect(row.locator("a")).toHaveCount(0);
          expect(await row.innerHTML()).not.toContain(lesson);
        } else {
          const link = row.getByRole("link");
          await expect(link).toHaveText("View paid lesson");
          await expect(link).toHaveAttribute(
            "href",
            "/portal/lessons/" + lesson + "?student=" + ids.student,
          );
          await expect(link).toHaveAccessibleName(
            "View paid lesson · Receipt " + id,
          );
        }
      }
      await toggle.focus();
      await page.keyboard.press("Space");
      await expect(rows.first()).toBeHidden();
    },
  );
for (const reducedMotion of ["reduce", "no-preference"] as const)
  test(
    "settled material choices " + reducedMotion,
    async ({ page, context }, info) => {
      await installFixture(context, "coach");
      await page.emulateMedia({ reducedMotion });
      await page.goto(
        "/coach/students/" + ids.student + "/lessons/" + ids.lesson,
      );
      const trigger = page.getByRole("button", {
        name: "Add resource",
        exact: true,
      });
      await trigger.focus({ timeout: 8000 });
      await page.keyboard.press("Enter");
      const drawer = page.getByRole("dialog", { name: "Add material" });
      await expect(
        drawer.getByRole("button", { name: "Upload files" }),
      ).toBeVisible();
      await drawer.evaluate(async (el) => {
        await document.fonts.ready;
        await Promise.all(el.getAnimations().map((a) => a.finished));
      });
      await expect(drawer).toHaveCSS("opacity", "1");
      for (const b of await drawer
        .locator(".resource-flow-choices button")
        .all())
        await expect(b).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath("material.png") });
      if (info.project.use.viewport?.width === 320) {
        await page.setViewportSize({ width: 320, height: 285 });
        const last = drawer.getByRole("button", { name: "Add new resource" });
        for (let i = 0; i < 3; i++) await page.keyboard.press("Tab");
        await expect(last).toBeFocused();
        await expect(last).toBeInViewport({ ratio: 0.9 });
      }
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    },
  );
test("search an empty library and return to the lesson", async ({
  page,
  context,
}) => {
  await installFixture(context, "coach");
  await page.goto("/coach/students/" + ids.student + "/lessons/" + ids.lesson);
  const opener = page.getByRole("button", {
    name: "Add resource",
    exact: true,
  });
  await opener.click();
  const drawer = page.getByRole("dialog", { name: "Add material" });
  await drawer.getByRole("button", { name: "Choose from library" }).click();
  const search = drawer.getByLabel("Search resources");
  await search.fill("An exceptionally long rehearsal name ".repeat(3));
  await expect(
    drawer.getByText("Try another search or clear filters."),
  ).toBeVisible();
  await search.clear();
  await expect(drawer.getByText("No resources found")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});
for (const role of ["student", "guardian"] as const)
  test(
    "authorized studio in " + role + " shell",
    async ({ page, context }, info) => {
      const name = "Cedar-Ridge Conservatory of Music and Theatre";
      await installFixture(context, role, {
        studio: { name, logoUrl: "https://example.test/broken.svg" },
      });
      await page.goto("/portal");
      await expect(page.locator("main h1")).toBeVisible();
      await page.screenshot({ path: info.outputPath("shell.png") });
      await expect(page.locator(".shell-brand .wordmark")).toHaveText(name);
      await expect(page.locator(".shell-brand img")).toHaveCount(0);
      await expect(page).toHaveTitle(new RegExp(name));
      const collapse = page.getByRole("button", { name: "Collapse sidebar" });
      if (await collapse.isVisible()) {
        await collapse.focus();
        await page.keyboard.press("Enter");
        await expect(
          page.getByRole("button", { name: "Expand sidebar" }),
        ).toBeFocused();
      }
    },
  );
test("neutral navigation while terms load or fail", async ({ page }) => {
  let fail!: () => void;
  const pending = new Promise<void>((resolve) => {
    fail = resolve;
  });
  await page.route("**/api/v2/public/booking/services", async (r) => {
    await pending;
    await r.fulfill({ status: 503, json: {} });
  });
  await page.goto("/terms");
  const wordmark = page.locator("header .wordmark");
  await expect(wordmark).toHaveText("Coach’D");
  await expect(page).toHaveTitle("Terms · Coach’D");
  const response = page.waitForResponse((r) => r.status() === 503);
  fail();
  await response;
  await expect(wordmark).toHaveText("Coach’D");
  await expect(page.locator("article h1")).toBeVisible();
});
