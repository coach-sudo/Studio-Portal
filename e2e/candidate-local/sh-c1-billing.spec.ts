import { expect, test } from "@playwright/test";
import { ids, installFixture } from "./fixture";

const second = "70000000-0000-4000-8000-000000000012";
const invoiceId = "70000000-0000-4000-8000-000000000081";
const summary = (id: string, reviewRequired = false) => ({
  studentId: id,
  evaluatedAt: "2026-12-10T12:00:00Z",
  balances: [
    {
      currency: id === second ? "EUR" : "USD",
      dueMinor: id === second ? 4000 : 6000,
      dollarCreditMinor: id === second ? 0 : 2500,
    },
  ],
  reviewRequired,
  pendingPayments: id === second ? 1 : 0,
  unpaidInvoices: 1,
  activePackages: 1,
  expiringPackages: 1,
  renewalExceptions: 0,
});

test("household billing keeps currencies, history and finance access scoped to learners", async ({
  context,
  page,
}) => {
  const fixture = await installFixture(context, "guardian", {
    student: "Jordan Morgan",
    secondGuardianLearner: "Riley Morgan",
    secondGuardianFinance: true,
  });
  let historyRequests = 0;
  let reviewRequired = false;
  await page.route("**/rpc/student_financial_overview", (route) => {
    const { p_student } = route.request().postDataJSON();
    return route.fulfill({
      json: summary(p_student, p_student === second && reviewRequired),
    });
  });
  await page.route("**/rest/v1/payment_entries?*", (route) => {
    historyRequests++;
    const url = new URL(route.request().url());
    if (
      url.searchParams.get("student_id") !== `in.(${second})` ||
      url.searchParams.get("currency") !== "eq.EUR"
    )
      return route.fulfill({ status: 403, json: {} });
    return route.fulfill({
      json: [
        {
          id: invoiceId,
          student_id: second,
          kind: "refund",
          amount_minor: 1200,
          currency: "EUR",
          created_at: "2026-12-10T12:00:00Z",
          external_reference: null,
        },
      ],
    });
  });
  await page.goto(`/portal/payments?student=${ids.student}`);
  const group = page.locator("section").filter({
    has: page.getByRole("heading", {
      name: "Household payments",
      exact: true,
    }),
  });
  await expect(group.getByRole("status").first()).toContainText("USD 60.00");
  await expect(
    group.getByText("Amount due for authorized learners"),
  ).toBeVisible();
  await expect(group.getByRole("status").first()).toContainText("EUR 40.00");
  await expect(group.getByText("Account credit USD 25.00")).toBeVisible();
  expect(historyRequests).toBe(0);
  await group.getByLabel("Currency").selectOption("EUR");
  await group
    .getByRole("combobox", { name: "Learner", exact: true })
    .selectOption(second);
  await expect(group.getByText("Selected learner amount due")).toBeVisible();
  await expect(
    group.getByRole("link", { name: "View payments for Jordan Morgan" }),
  ).toHaveCount(0);
  await group.getByText("Household payment history", { exact: true }).click();
  await expect(group.getByText("EUR 12.00", { exact: true })).toBeVisible();
  await expect(group.getByText(/Refund ·/)).toBeVisible();
  await expect(group.getByRole("link", { name: /Choose lessons/ })).toHaveCount(
    0,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  reviewRequired = true;
  await page.reload();
  await expect(group.getByRole("status").first()).toContainText(
    "Some balances need review",
  );
  fixture.secondLearnerRevoked = true;
  await page.reload();
  await expect(
    page.locator("section").filter({
      has: page.getByRole("heading", {
        name: "Account summary",
        exact: true,
      }),
    }),
  ).toBeVisible();
  await expect(group).toHaveCount(0);
  await expect(page.getByText("EUR 12.00", { exact: true })).toHaveCount(0);
});

test("independent billing opens an exact partially paid invoice and shows account credit", async ({
  context,
  page,
}) => {
  await installFixture(context, "student", { student: "Taylor Chen" });
  await page.route("**/rpc/student_financial_overview", (route) =>
    route.fulfill({ json: summary(ids.student) }),
  );
  const invoice = {
    id: invoiceId,
    studio_id: ids.studio,
    student_id: ids.student,
    number: "SHC1-0042",
    status: "partially_paid",
    currency: "USD",
    issue_date: "2026-12-01",
    due_date: "2026-12-07",
    introduction: "",
    notes: "",
    footer: "",
    branding: { studioName: "Coach’D Review" },
    recipient: { name: "Taylor Chen" },
    items: [],
    total_minor: 10000,
    paid_minor: 4000,
    credit_minor: 0,
    version: 2,
    created_at: "2026-12-01T18:00:00Z",
  };
  await page.route("**/api/invoices", (route) =>
    route.fulfill({
      json: {
        invoices: [
          invoice,
          {
            ...invoice,
            id: second,
            student_id: second,
            number: "OTHER-LEARNER",
          },
        ],
      },
    }),
  );
  await page.goto(`/portal/payments?student=${ids.student}`);
  await expect(
    page.locator("section").filter({
      has: page.getByRole("heading", {
        name: "Account summary",
        exact: true,
      }),
    }),
  ).toContainText("$25.00");
  await expect(
    page.locator("section").filter({
      has: page.getByRole("heading", {
        name: "Household payments",
        exact: true,
      }),
    }),
  ).toHaveCount(0);
  const open = page.locator("section").filter({
    has: page.getByRole("heading", { name: "Open invoices", exact: true }),
  });
  await expect(open).toContainText("USD 60.00");
  await expect(open).toContainText("Overdue");
  await expect(page.getByText("OTHER-LEARNER")).toHaveCount(0);
  await open.getByRole("link", { name: "Open invoice SHC1-0042" }).click();
  await expect(page).toHaveURL(new RegExp("invoice=" + invoiceId));
  await expect(page.getByRole("button", { name: /^Pay online/ })).toHaveCount(
    0,
  );
});
