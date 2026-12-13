import { openAs } from "./support/auth";
import { expectNoSeriousAxeViolations } from "./support/axe";
import {
  expect,
  expectNoHorizontalOverflow,
  requireFixtures,
  test,
} from "./support/fixtures";
import { storageStatePath } from "./support/runtime";

test("@journey Journey 02: home and schedule present deterministic lesson delivery states", async ({
  browser,
  runtime,
}) => {
  requireFixtures(runtime);
  const { context, page } = await openAs(browser, "student");
  await page.goto("/portal");
  await expect(
    page.getByRole("heading", { name: /Welcome back/i }),
  ).toBeVisible();
  const messageCoach = page.getByRole("link", { name: "Message coach" });
  await expect(messageCoach).toBeVisible();
  await expect(messageCoach).toHaveAttribute(
    "href",
    `/portal/inbox?student=${runtime.ids?.student}`,
  );
  await expect(
    page.getByRole("link", { name: "Join Google Meet" }),
  ).toBeVisible();
  await page.goto("/portal/bookings");
  await expect(
    page.getByRole("heading", { name: "Recurring plans" }),
  ).toHaveCount(0);
  const availableLesson = page.locator("article", {
    hasText: `${runtime.runId} Meet available`,
  });
  await expect(
    availableLesson.getByRole("link", { name: /Join/ }),
  ).toBeVisible();
  for (const lessonTitle of [
    `${runtime.runId} No meeting link`,
    `${runtime.runId} Meet pending`,
  ]) {
    await expect(
      page
        .locator("article", { hasText: lessonTitle })
        .getByText("Google Meet is being prepared"),
    ).toBeVisible();
  }
  await expect(
    page.getByText(`${runtime.runId} Cancelled lesson`),
  ).toBeVisible();
  await context.close();
});

test.describe("student mobile schedule", () => {
  test.use({ storageState: storageStatePath("student") });

  test("@mobile @mobile-only @a11y hides empty recurring plans and keeps lesson rows readable", async ({
    page,
    runtime,
  }) => {
    requireFixtures(runtime);
    await page.goto("/portal/bookings");
    await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Recurring plans" }),
    ).toHaveCount(0);
    const row = page.locator(".lesson-history-row").first();
    await expect(row.locator("strong")).toBeVisible();
    await expect(row.locator("small")).toBeVisible();
    await expect(page.locator(".booking-date span").first()).toHaveText(
      /^[A-Za-z]{3}$/,
    );
    await expectNoHorizontalOverflow(page);
    await expectNoSeriousAxeViolations(page);
  });
});

test("@journey PR6 coach lesson workspace opens linked work in context", async ({
  browser,
  runtime,
}) => {
  requireFixtures(runtime);
  const lessonId = runtime.ids?.lessonPending;
  expect(lessonId).toBeTruthy();
  const { context, page } = await openAs(browser, "coach");
  await page.goto(
    `/coach/students/${runtime.ids?.student}/lessons/${lessonId}`,
  );
  for (const [button, dialog] of [
    [/^(Write note|Continue draft)$/, /^(New note|Edit note)$/],
    ["Assign follow-up", "Assign practice"],
    ["Add resource", "Add material"],
  ] as const) {
    const actions =
      button === "Add resource"
        ? page
        : page.locator(".lesson-primary-actions");
    await actions.getByRole("button", { name: button }).click();
    const workflow = page.getByRole("dialog", { name: dialog });
    if (button === "Add resource") {
      await expect(
        workflow.getByRole("button", { name: "Choose from Library" }),
      ).toBeVisible();
      await expect(
        workflow.getByRole("button", { name: "Add New Resource" }),
      ).toBeVisible();
    } else
      await expect(workflow.getByLabel("Related lesson")).toHaveValue(
        lessonId!,
      );
    await page.keyboard.press("Escape");
    await expect(workflow).toBeHidden();
  }
  await expect(page).toHaveURL(new RegExp(`/lessons/${lessonId}$`));
  await context.close();
});

test("@journey Journey 05: inbox shows coach identity and supports a safe reply", async ({
  browser,
  runtime,
}) => {
  requireFixtures(runtime);
  const { context, page } = await openAs(browser, "student");
  await page.goto("/portal/inbox");
  await expect(page.getByRole("heading", { name: "Inbox" })).toBeVisible();
  await page
    .getByRole("complementary", { name: "Conversations" })
    .getByRole("button", { name: /Acting Coach/ })
    .click();
  await expect(
    page.getByText("E2E Coach", { exact: true }).first(),
  ).toBeVisible();
  const reply = `${runtime.runId} reply`;
  await page.getByLabel("Message").fill(reply);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(reply)).toBeVisible();
  await context.close();
});

test("@journey Journey 06: current work exposes allowed assignment/material only", async ({
  browser,
  runtime,
}) => {
  requireFixtures(runtime);
  const { context, page } = await openAs(browser, "student");
  await page.goto("/portal/work");
  await expect(page.getByText(`${runtime.runId} Current work`)).toBeVisible();
  await page.goto("/portal/materials");
  await expect(
    page.locator(".resource-results article").filter({
      has: page.getByText(`${runtime.runId} Fixture material`, { exact: true }),
    }),
  ).toBeVisible();
  await expect(
    page.getByText(`${runtime.runId} Unrelated`, { exact: false }),
  ).toHaveCount(0);
  await context.close();
});

test("@journey Journey 07: student uploads and removes a namespaced safe fixture file", async ({
  browser,
  runtime,
}) => {
  requireFixtures(runtime);
  const { context, page } = await openAs(browser, "student");
  await page.goto("/portal/work");
  await page.getByRole("link", { name: "Scripts", exact: true }).click();
  await page.getByRole("button", { name: /^(Update|Add) script$/ }).click();
  await page
    .getByRole("dialog", { name: /^(Update|Add) script$/ })
    .getByLabel("Title", { exact: true })
    .fill(`${runtime.runId} uploaded material`);
  await page.getByLabel("Script file").setInputFiles({
    name: `${runtime.runId}-safe.txt`,
    mimeType: "text/plain",
    buffer: Buffer.from(
      "Deterministic Coach'D E2E fixture. No private student data.",
    ),
  });
  await page.getByRole("button", { name: "Save current script" }).click();
  await expect(
    page.getByText(/^(Current script added\.|Script updated\.)/),
  ).toBeVisible();
  // Global teardown verifies the uploaded object and row are removed without
  // relying on the current page's already-loaded pagination snapshot.
  await context.close();
});

test("@journey Journey 10: referral link copy and pending/earned/redeemed states render", async ({
  browser,
  runtime,
}) => {
  requireFixtures(runtime);
  const { context, page } = await openAs(browser, "student");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/portal/referrals");
  await expect(page.getByLabel("Your referral link")).toHaveValue(
    /\/book\?ref=/,
  );
  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  await expect(page.getByText("Awaiting a paid booking")).toBeVisible();
  await expect(page.getByText("used")).toBeVisible();
  await expect(page.getByText(/E2E-EARNED-/)).toBeVisible();
  await context.close();
});
