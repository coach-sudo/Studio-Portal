import { openAs } from "./support/auth";
import { expectNoSeriousAxeViolations } from "./support/axe";
import {
  expect,
  requireCapability,
  requireFixtures,
  test,
} from "./support/fixtures";

test("@journey Journey 08: a student can review receipts while their designated payer sees package offers", async ({
  browser,
  runtime,
}) => {
  requireFixtures(runtime);
  const { context, page } = await openAs(browser, "student");
  await page.goto("/portal/payments");
  await expect(page.getByRole("heading", { name: "Payments" })).toBeVisible();
  await expect(
    page.getByText(`${runtime.runId} Four-session package`).first(),
  ).toBeVisible();
  await expect(page.getByText(`${runtime.runId} fixture payment`)).toBeHidden();
  await page.locator("summary", { hasText: "Receipts & adjustments" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText(`${runtime.runId} fixture payment`),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Choose package" }),
  ).toHaveCount(0);
  await context.close();

  const studentId = runtime.ids?.student;
  if (!studentId) throw new Error("The payment fixture has no student ID.");
  const guardian = await openAs(browser, "guardian");
  await guardian.page.goto(`/portal/payments?student=${studentId}`);
  await expect(
    guardian.page.getByText("Includes a coach-authored E2E package benefit."),
  ).toBeVisible();
  await guardian.context.close();
});

test("@journey Journey 08: Stripe test checkout hands off only to test-mode infrastructure", async ({
  browser,
  runtime,
}) => {
  requireCapability(
    runtime,
    "stripeTest",
    "staging STRIPE_SECRET_KEY is absent or is not a Stripe test-mode key",
  );
  const studentId = runtime.ids?.student;
  if (!studentId) throw new Error("The payment fixture has no student ID.");
  const { context, page } = await openAs(browser, "guardian");
  await page.goto(`/portal/payments?student=${studentId}`);
  const packageRow = page
    .locator("article", { hasText: `${runtime.runId} Four-session package` })
    .filter({ has: page.getByRole("button", { name: "Choose package" }) });
  await packageRow.getByRole("button", { name: "Choose package" }).click();
  await Promise.all([
    page.waitForURL(/https:\/\/checkout\.stripe\.com\//, { timeout: 30_000 }),
    page.getByRole("button", { name: "Continue to secure checkout" }).click(),
  ]);
  expect(page.url()).toMatch(/^https:\/\/checkout\.stripe\.com\//);
  await context.close();
});

test("@journey @a11y Journey 09: student submits an actor edit, coach publishes it, and public page reflects it", async ({
  browser,
  runtime,
}, testInfo) => {
  requireFixtures(runtime);
  const updatedName = `E2E Actor ${runtime.runId.slice(-6)}`;
  const student = await openAs(browser, "student");
  await student.page.goto("/portal/actor-page");
  await student.page.getByRole("button", { name: "Edit" }).click();
  await student.page
    .getByRole("button", { name: /^Identity & headshot/ })
    .click();
  await student.page.getByLabel("Display name").fill(updatedName);
  await student.page
    .getByRole("button", { name: "Review", exact: true })
    .click();
  await student.page
    .getByRole("button", { name: "Submit for coach review", exact: true })
    .click();
  await expect(student.page.getByRole("status")).toContainText(
    "submitted for coach review",
  );
  await student.context.close();

  const coach = await openAs(browser, "coach");
  await coach.page.goto("/coach/actor-pages");
  const profileRow = coach.page.locator("article", { hasText: updatedName });
  await expect(profileRow).toContainText("review requested");
  await profileRow
    .getByRole("button", { name: "Review draft", exact: true })
    .click();
  await coach.page
    .getByRole("dialog", { name: "Approve draft", exact: true })
    .getByRole("button", { name: "Confirm approval", exact: true })
    .click();
  await profileRow
    .getByRole("button", { name: "Review & publish", exact: true })
    .click();
  await coach.page
    .getByRole("dialog", { name: "Publish reviewed revision", exact: true })
    .getByRole("button", { name: "Confirm publication", exact: true })
    .click();
  await expect(
    coach.page.getByText("Actor page marked published"),
  ).toBeVisible();
  await coach.page.goto(`/actors/${runtime.actorSlug}`);
  await expect(
    coach.page.getByRole("heading", { name: updatedName }),
  ).toBeVisible();
  await expect(
    coach.page.getByRole("link", { name: "Book coaching" }),
  ).toBeVisible();
  await expect(coach.page.locator(".actor-public-hero-sparse")).toHaveCSS(
    "min-height",
    "340px",
  );
  await expect(coach.page.getByText(/being prepared/i)).toHaveCount(0);
  await expectNoSeriousAxeViolations(coach.page);
  await coach.page.screenshot({
    path: testInfo.outputPath("public-actor-sparse.png"),
  });
  await coach.context.close();
});
