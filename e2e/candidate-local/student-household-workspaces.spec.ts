import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ids, installFixture } from "./fixture";

const roster = "/coach/students";
const student = `${roster}/${ids.student}`;
const household = `/coach/households/${ids.contact}`;

async function fits(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
}

test("coach workspace preserves exact student, edits and household return context", async ({
  context,
  page,
}, info) => {
  const fixture = await installFixture(context, "coach", {
    studentWorkspaces: true,
    student: "Jordan Morgan",
    guardian: "Casey Morgan",
    coach: "Review Coach",
  });

  await page.goto(student);
  await expect(
    page.getByRole("heading", { name: "Jordan Morgan", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Next lesson/ }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "What matters now" }),
  ).toBeVisible();
  await fits(page);
  await page.screenshot({
    path: info.outputPath("student-overview.png"),
    animations: "disabled",
    fullPage: true,
  });
  expect(
    (
      await new AxeBuilder({ page }).include("main").analyze()
    ).violations.filter((issue) =>
      ["serious", "critical"].includes(issue.impact || ""),
    ),
  ).toEqual([]);

  await page.getByRole("link", { name: "Information", exact: true }).click();
  await expect(page.getByText("Private intake reminder.")).toBeVisible();
  const edit = page.getByRole("button", { name: "Edit personal & contact" });
  await edit.click();
  let editor = page.getByRole("dialog");
  await expect(editor).toContainText("Jordan Morgan");
  await editor
    .getByLabel("Email", { exact: true })
    .fill("jordan.updated@example.test");
  page.once("dialog", (prompt) => prompt.dismiss());
  await page.keyboard.press("Escape");
  await expect(editor.getByLabel("Email", { exact: true })).toHaveValue(
    "jordan.updated@example.test",
  );
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(editor).toHaveCount(0);
  await expect(edit).toBeFocused();
  await expect(
    page.getByText("jordan.updated@example.test").first(),
  ).toBeVisible();
  expect(fixture.studentUpdates[0]).toEqual({
    expectedVersion: 1,
    payload: { email: "jordan.updated@example.test" },
  });

  await page.getByRole("button", { name: "Edit training profile" }).click();
  editor = page.getByRole("dialog");
  await editor.getByLabel("Focus area").fill("Cold reads");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Cold reads", { exact: true })).toBeVisible();
  expect(fixture.studentUpdates[1]).toEqual({
    expectedVersion: 2,
    payload: { focusArea: "Cold reads" },
  });

  await page
    .getByRole("button", { name: "Edit private administrative notes" })
    .click();
  editor = page.getByRole("dialog");
  await editor
    .getByLabel("Coach-only notes")
    .fill("Coach follow-up next month.");
  await editor.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Coach follow-up next month.")).toBeVisible();
  expect(fixture.studentUpdates[2]).toEqual({
    expectedVersion: 3,
    payload: { privateNotes: "Coach follow-up next month." },
  });
  await page.screenshot({
    path: info.outputPath("student-information.png"),
    animations: "disabled",
    fullPage: true,
  });

  await page.getByRole("link", { name: "Training", exact: true }).click();
  const training = page.getByRole("navigation", { name: "Training sections" });
  await expect(training.getByRole("link")).toHaveCount(5);
  await training.getByRole("link", { name: "Coach notes" }).click();
  await expect(page).toHaveURL(/\/work\?view=notes$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/lessons$/);
  await page.goForward();
  await expect(
    training.getByRole("link", { name: "Coach notes" }),
  ).toHaveAttribute("aria-current", "page");

  await training.getByRole("link", { name: "Materials", exact: true }).click();
  await expect(page).toHaveURL(/\/materials$/);
  await training.getByRole("link", { name: "Actor Page", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Actor page", exact: true }),
  ).toBeVisible();
  const primary = page.getByRole("navigation", {
    name: "Jordan Morgan sections",
  });
  await primary.getByRole("link", { name: "Account", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Household contacts" }),
  ).toBeVisible();
  await primary.getByRole("link", { name: "Billing", exact: true }).click();
  await expect(
    page.getByText("Student pricing", { exact: true }),
  ).toBeVisible();
  await fits(page);

  await page.goto(`${roster}/70000000-0000-4000-8000-000000000016`);
  await expect(
    page.getByRole("heading", { name: "Taylor Chen" }),
  ).toBeVisible();
  await expect(
    page.locator(".workspace-context a[href*='/households/']"),
  ).toHaveCount(0);

  await page.goto(roster);
  await page.getByRole("link", { name: "Households", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Search households" })
    .fill("guardian@example.test");
  const family = page.getByRole("link", { name: /Casey Morgan.*2 learners/ });
  await expect(
    page.getByRole("link", { name: /Avery Reed.*Unverified identity/ }),
  ).toBeVisible();
  await family.click();
  await expect(page.getByText("Connected relationship view")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Riley Morgan", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Avery Reed", exact: true }),
  ).toHaveCount(0);
  await fits(page);
  await page.screenshot({
    path: info.outputPath("connected-household.png"),
    animations: "disabled",
    fullPage: page.viewportSize()!.width > 700,
  });
  expect(
    (
      await new AxeBuilder({ page }).include("main").analyze()
    ).violations.filter((issue) =>
      ["serious", "critical"].includes(issue.impact || ""),
    ),
  ).toEqual([]);

  const contact = page.getByRole("link", {
    name: "Open contact for Jordan Morgan",
  });
  await contact.click();
  await expect(page).toHaveURL(
    `/coach/students/${ids.student}/contacts/${ids.contact}`,
  );
  await page.getByRole("button", { name: "Edit contact", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Jordan Morgan");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Back to household" }).click();
  await expect(page).toHaveURL(household);
  await expect(contact).toBeFocused();
  await page.getByRole("button", { name: "Households", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Search households" }),
  ).toHaveValue("guardian@example.test");
  await expect(family).toBeFocused();
});

test("unrelated session cannot open the coach household or student UI", async ({
  page,
  context,
}) => {
  await installFixture(context, "unrelated", { studentWorkspaces: true });
  for (const url of [household, `${student}/information`]) {
    await page.goto(url);
    await expect(
      page.getByRole("button", { name: /log in|sign in|sign out/i }).first(),
    ).toBeVisible();
    await expect(page.getByText("Private intake reminder.")).toHaveCount(0);
    await expect(page.getByText("Connected relationship view")).toHaveCount(0);
  }
});
