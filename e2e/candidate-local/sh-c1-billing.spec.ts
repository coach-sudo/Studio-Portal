import { expect, test } from "@playwright/test";
import { ids, installFixture } from "./fixture";

const second = "70000000-0000-4000-8000-000000000012";
const invoiceId = "70000000-0000-4000-8000-000000000081";
const invoiceDetails = {
  issue_date: "2026-12-01",
  due_date: "2026-12-07",
  introduction: "",
  notes: "",
  footer: "",
  branding: { studioName: "Coachâ€™D Review" },
  recipient: { name: "Synthetic learner" },
  items: [],
  paid_minor: 0,
  credit_minor: 0,
  version: 1,
  created_at: "2026-12-01T18:00:00Z",
};
const summary = (id: string, reviewRequired = false) => ({
  studentId: id,
  evaluatedAt: "2026-12-10T12:00:00Z",
  balances: [
    {
      currency: id === second ? "EUR" : "USD",
      dueMinor: id === second ? 94000 : 96000,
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
  let invoicesUnavailable = false;
  await page.route("**/rpc/student_financial_overview", (route) => {
    const { p_student } = route.request().postDataJSON();
    return route.fulfill({
      json: summary(p_student),
    });
  });
  await page.route("**/api/invoices", (route) =>
    invoicesUnavailable
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({
          json: {
            invoices: [
              {
                ...invoiceDetails,
                id: invoiceId,
                studio_id: ids.studio,
                student_id: ids.student,
                status: "open",
                currency: "USD",
                number: "USD INVOICE",
                due_date: "2026-12-07",
                total_minor: 6000,
                paid_minor: 0,
                credit_minor: 0,
              },
              {
                ...invoiceDetails,
                id: second,
                studio_id: ids.studio,
                student_id: second,
                status: "open",
                currency: "EUR",
                number: "EUR INVOICE",
                due_date: "2026-12-07",
                total_minor: 4000,
                paid_minor: 0,
                credit_minor: 0,
              },
            ],
          },
        }),
  );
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
    group.getByText("Open invoices for authorized learners"),
  ).toBeVisible();
  await expect(group.getByRole("status").first()).toContainText("EUR 40.00");
  await expect(group).not.toContainText("960.00");
  await expect(group).not.toContainText("940.00");
  await expect(group.getByText("Account credit USD 25.00")).toBeVisible();
  expect(historyRequests).toBe(0);
  await group.getByLabel("Currency").selectOption("EUR");
  await group
    .getByRole("combobox", { name: "Learner", exact: true })
    .selectOption(second);
  await expect(
    group.getByText("Open invoices for selected learner"),
  ).toBeVisible();
  await expect(
    group.getByRole("link", { name: "View payments for Jordan Morgan" }),
  ).toHaveCount(0);
  await group.getByText("Household payment history", { exact: true }).click();
  await expect(group.getByText(/EUR\s+12\.00/)).toBeVisible();
  await expect(group.getByText(/Refund/)).toBeVisible();
  await expect(group.getByRole("link", { name: /Choose lessons/ })).toHaveCount(
    0,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  invoicesUnavailable = true;
  await page.reload();
  await expect(group.getByRole("status").first()).toContainText(
    "Invoices unavailable",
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
  await expect(page.getByText(/EUR\s+12\.00/)).toHaveCount(0);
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
    branding: { studioName: "CoachÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢D Review" },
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

test("an open package invoice takes priority, then only the next verified lesson appears", async ({
  context,
  page,
}) => {
  await installFixture(context, "student", { student: "Taylor Chen" });
  await page.route("**/rpc/student_financial_overview", (route) =>
    route.fulfill({ json: summary(ids.student) }),
  );
  let open = true;
  let directRequests = 0;
  await page.route("**/api/invoices", (route) =>
    route.fulfill({
      json: {
        invoices: open
          ? [
              {
                ...invoiceDetails,
                id: invoiceId,
                studio_id: ids.studio,
                student_id: ids.student,
                status: "open",
                currency: "USD",
                number: "PACKAGE-0042",
                due_date: "2026-12-07",
                total_minor: 11000,
                paid_minor: 0,
                credit_minor: 0,
                items: [
                  {
                    id: "coverage",
                    kind: "package",
                    quantity: 1,
                    unitMinor: 11000,
                    packageCoverageCount: 2,
                    lessonIds: [],
                  },
                ],
              },
            ]
          : [],
      },
    }),
  );
  await page.route("**/api/v2/invoices", (route) => {
    const body = route.request().postDataJSON();
    if (body.command === "training_payers")
      return route.fulfill({
        json: {
          resource: { ready: true, studentIds: [ids.student], attempts: [] },
        },
      });
    if (body.command === "training_direct_options") {
      directRequests++;
      expect(body.payload).toMatchObject({
        studentId: ids.student,
        upcomingOnly: true,
      });
      return route.fulfill({
        json: {
          resource: {
            enabled: true,
            items: [
              {
                lessonId: "upcoming-one",
                studentId: ids.student,
                date: "2099-01-06T18:00:00Z",
                currency: "USD",
                remainingMinor: 3500,
              },
              {
                lessonId: "upcoming-two",
                studentId: ids.student,
                date: "2099-01-13T18:00:00Z",
                currency: "USD",
                remainingMinor: 5000,
              },
            ],
          },
        },
      });
    }
    return route.fallback();
  });
  await page.goto(`/portal/payments?student=${ids.student}`);
  await expect(
    page.getByRole("link", { name: "Open invoice PACKAGE-0042" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("article")
      .filter({ hasText: "PACKAGE-0042" })
      .getByText("USD 110.00", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Next lesson payment" }),
  ).toHaveCount(0);
  await expect(page.getByText(/960[.]00/)).toHaveCount(0);
  expect(directRequests).toBe(0);
  open = false;
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Next lesson payment" }),
  ).toBeVisible();
  await expect(page.getByText("USD 35.00", { exact: true })).toBeVisible();
  await expect(page.getByText("USD 50.00", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Review lesson payment" }),
  ).toHaveAttribute("href", /lesson=upcoming-one/);
});
