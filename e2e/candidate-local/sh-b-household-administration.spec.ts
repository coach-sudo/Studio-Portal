import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ids, installFixture } from "./fixture";

test("reviewed household creation, membership moves, and learner access", async ({
  context,
  page,
}, info) => {
  await installFixture(context, "coach", {
    studentWorkspaces: true,
    student: "Jordan Morgan",
    guardian: "Casey Morgan",
    coach: "Review Coach",
  });
  const second = "70000000-0000-4000-8000-000000000016";
  const households = [
    {
      id: "70000000-0000-4000-8000-000000000080",
      name: "Park household",
      archived_at: null,
    },
  ];
  const dates = new Date().toISOString();
  const names: Record<string, string> = {
    [ids.student]: "Jordan Morgan",
    [second]: "Taylor Chen",
  };
  const memberships: {
    id: string;
    student_id: string;
    household_id: string;
    full_name: string;
    status: string;
    started_at: string;
    ended_at: string | null;
    removed: boolean;
  }[] = [];
  const active = (student: string) =>
    memberships.find((item) => item.student_id === student && !item.ended_at);
  const current = (student: string) => {
    const item = active(student);
    return (
      item && {
        householdId: item.household_id,
        membershipId: item.id,
        name: households.find((h) => h.id === item.household_id)!.name,
        startedAt: item.started_at,
      }
    );
  };
  const add = (student: string, householdId: string) =>
    memberships.push({
      id: String(memberships.length + 1),
      student_id: student,
      household_id: householdId,
      full_name: names[student],
      status: "active",
      started_at: dates,
      ended_at: null,
      removed: false,
    });
  await page.route("**/rest/v1/rpc/coach_households", async (route) => {
    const { p_view, p_id } = route.request().postDataJSON();
    const household = households.find((item) => item.id === p_id);
    const rows = memberships.filter((item) => item.household_id === p_id);
    const json =
      p_view === "directory"
        ? households.map((item) => ({
            ...item,
            learners: memberships
              .filter((r) => r.household_id === item.id && !r.ended_at)
              .map((r) => r.full_name),
          }))
        : p_view === "student"
          ? (current(p_id) ?? null)
          : p_view === "history"
            ? { memberships: rows, activity: [] }
            : household
              ? {
                  ...household,
                  version: 1,
                  members: rows.filter((item) => !item.ended_at),
                }
              : null;
    await route.fulfill({ json });
  });
  await page.route("**/rest/v1/rpc/coach_household_impact", async (route) => {
    const student = route.request().postDataJSON().p_student;
    await route.fulfill({
      json: {
        membership: current(student) ?? null,
        openInvoices: 1,
        creditReservations: 1,
        affiliations:
          student === ids.student
            ? [
                {
                  id: ids.contact,
                  full_name: "Casey Morgan",
                  relationship_type: "guardian",
                  is_primary_payer: true,
                  is_primary_scheduling_contact: true,
                },
              ]
            : [],
        sharedPackages: [],
      },
    });
  });
  await page.route("**/rest/v1/rpc/coach_manage_household", async (route) => {
    const { p_action, p_payload } = route.request().postDataJSON();
    if (p_action === "create") {
      const id = "70000000-0000-4000-8000-000000000081";
      households.push({ id, name: p_payload.name, archived_at: null });
      for (const student of p_payload.students) add(student, id);
      await route.fulfill({ json: { id } });
      return;
    }
    const membership = active(p_payload.studentId);
    expect(p_payload.membershipId ?? null).toBe(membership?.id ?? null);
    if (membership) membership.ended_at = dates;
    if (p_action !== "end") add(p_payload.studentId, p_payload.householdId);
    await route.fulfill({ json: { id: p_payload.householdId } });
  });
  await page.route("**/rest/v1/rpc/household_access_states", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            account_type: "student",
            linked_contact_id: null,
            activation: "signed_in",
            last_signed_in_at: dates,
            access_enabled: true,
            must_change_password: false,
            login_email: "jordan.login@example.test",
            login_username: "jordan",
          },
        ],
      },
    }),
  );

  await page.goto("/coach/households/" + ids.contact);
  await page
    .getByRole("button", { name: "Create household from this group" })
    .click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Household name").fill("Morgan household");
  await dialog.getByRole("checkbox", { name: "Jordan Morgan" }).check();
  await dialog.getByRole("button", { name: "Review household" }).click();
  await expect(dialog.getByText("Review Jordan Morgan")).toBeVisible();
  await dialog
    .getByRole("button", { name: "Create household", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Morgan household" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Jordan Morgan", exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("household-members.png"),
    animations: "disabled",
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(page.viewportSize()!.width + 1);

  await page.getByRole("button", { name: "Add existing student" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Find an existing student").fill("Taylor");
  await dialog
    .getByRole("combobox", { name: "Student", exact: true })
    .selectOption(second);
  await expect(
    dialog.getByText("Current household", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Add learner", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Taylor Chen", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Accounts & access" }).click();
  await expect(
    page.getByRole("link", { name: /Manage Casey Morgan for Jordan Morgan/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Manage Casey Morgan for Taylor Chen/ }),
  ).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("household-access.png"),
    animations: "disabled",
  });
  expect(
    (
      await new AxeBuilder({ page }).include("main").analyze()
    ).violations.filter(
      (item) => item.impact === "serious" || item.impact === "critical",
    ),
  ).toEqual([]);
  await page
    .getByRole("article")
    .filter({ hasText: "Jordan Morgan" })
    .getByRole("link", { name: "Manage learner account" })
    .click();
  await expect(
    page.getByText("jordan.login@example.test", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Send secure recovery", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("heading", { name: "Student account", exact: true })
    .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
  await page.screenshot({
    path: info.outputPath("student-account.png"),
    animations: "disabled",
  });
  await page.goBack();
  await page.getByRole("button", { name: "Members", exact: true }).click();

  await page
    .getByRole("button", { name: "Manage membership for Jordan Morgan" })
    .click();
  dialog = page.getByRole("dialog");
  await dialog
    .getByRole("combobox", { name: "Change to" })
    .selectOption(households[0].id);
  await expect(
    dialog.locator("dd").getByText("Park household", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Outstanding balance", { exact: false }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("review-move.png"),
    animations: "disabled",
  });
  await dialog
    .getByRole("button", { name: "Move learner", exact: true })
    .click();
  await expect(
    page.getByRole("link", { name: "Jordan Morgan", exact: true }),
  ).toHaveCount(0);

  await page
    .getByRole("button", { name: "Manage membership for Taylor Chen" })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Change to" }).selectOption("end");
  await dialog
    .getByRole("button", { name: "End membership", exact: true })
    .click();
  await expect(
    page.getByText("No active members", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "History", exact: true }).click();
  await expect(page.getByText("Taylor Chen", { exact: true })).toBeVisible();
  await expect(page.getByText("Jordan Morgan", { exact: true })).toBeVisible();
  await page.goto("/coach/students/" + second);
  await expect(
    page.getByRole("heading", { name: "Taylor Chen" }),
  ).toBeVisible();
});
