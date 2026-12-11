import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { ids, installFixture } from "./fixture";

const household = "70000000-0000-4000-8000-000000000080";
const riley = "70000000-0000-4000-8000-000000000012";
const invoice = "70000000-0000-4000-8000-000000000081";

test("coach mobile billing review", async ({ context, page }, info) => {
  await installFixture(context, "coach", {
    student: "Jordan Morgan",
    guardian: "Casey Morgan",
    studentWorkspaces: true,
  });
  await page.route("**/rpc/coach_households", (route) => {
    const { p_view } = route.request().postDataJSON();
    return route.fulfill({
      json:
        p_view === "profile"
          ? {
              id: household,
              name: "Morgan household",
              version: 1,
              archived_at: null,
              members: [
                {
                  id: "1",
                  student_id: ids.student,
                  full_name: "Jordan Morgan",
                  removed: false,
                  status: "active",
                  started_at: "2026-12-01",
                },
                {
                  id: "2",
                  student_id: riley,
                  full_name: "Riley Morgan",
                  removed: false,
                  status: "active",
                  started_at: "2026-12-01",
                },
              ],
            }
          : p_view === "directory"
            ? []
            : null,
    });
  });
  await page.route("**/rpc/student_financial_overview", (route) => {
    const { p_student } = route.request().postDataJSON();
    return route.fulfill({
      json: {
        studentId: p_student,
        evaluatedAt: "2026-12-10T12:00:00Z",
        balances:
          p_student === riley
            ? [{ currency: "EUR", dueMinor: 6500, dollarCreditMinor: 0 }]
            : [
                { currency: "USD", dueMinor: 8000, dollarCreditMinor: 2500 },
                { currency: "CAD", dueMinor: 3000, dollarCreditMinor: 0 },
              ],
        reviewRequired: false,
        pendingPayments: 0,
        unpaidInvoices: 1,
        activePackages: 1,
        expiringPackages: 0,
        renewalExceptions: 0,
        autopayStatus: "off",
      },
    });
  });
  await page.route("**/api/invoices", (route) =>
    route.fulfill({
      json: {
        invoices: [
          {
            id: invoice,
            studio_id: ids.studio,
            student_id: ids.student,
            number: "SHC1-101",
            status: "partially_paid",
            currency: "USD",
            issue_date: "2026-11-01",
            due_date: "2026-11-20",
            introduction: "",
            notes: "",
            footer: "",
            branding: { studioName: "Coach’D Review Studio" },
            recipient: { name: "Casey Morgan" },
            items: [],
            total_minor: 12000,
            paid_minor: 4000,
            credit_minor: 0,
            version: 1,
            created_at: "2026-11-01T12:00:00Z",
          },
        ],
      },
    }),
  );
  const evidence =
    info.project.name === "mobile" ? process.env.SH_C1_EVIDENCE : undefined;
  const phase = process.env.SH_C1_CAPTURE;
  await page.goto(`/coach/households/record/${household}?view=billing`);
  await expect(
    page.getByRole("heading", { name: "Billing by learner" }),
  ).toBeVisible();
  await expect(page.getByText("All currencies")).toBeAttached();
  if (phase && evidence)
    await page.screenshot({
      path: join(evidence, `household-${phase}.png`),
      fullPage: true,
      animations: "disabled",
    });
  if (phase !== "before") {
    await expect(page.getByText("Household amount due")).toBeVisible();
    await expect(
      page.getByRole("status").filter({ hasText: /CAD/ }).first(),
    ).toContainText("EUR");
  }
  await page.goto(`/coach/students/${ids.student}/payments`);
  await expect(
    page.getByRole("link", { name: "Open invoice SHC1-101" }),
  ).toBeVisible();
  if (phase && evidence)
    await page.screenshot({
      path: join(evidence, `learner-${phase}.png`),
      fullPage: true,
      animations: "disabled",
    });
  if (phase !== "before") {
    await expect(
      page.getByRole("heading", { name: "Payment activity" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Billing tools" }),
    ).toBeVisible();
    await page.getByText("Payment history", { exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Recorded payments" }),
    ).toBeVisible();
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
});
