import { expect, test, type BrowserContext } from "@playwright/test";
import { ids, installFixture, type FixtureRole } from "./fixture";

const offer = {
  id: "70000000-0000-4000-8000-000000000095",
  studio_id: ids.studio,
  name: "Buy 10, Get 1 Free",
  session_count: 11,
  session_duration_minutes: 60,
  price_minor: 28000,
  currency: "USD",
  expiration_days: 90,
  active: true,
  visibility: "public",
  direct_purchase: true,
  pricing_status: "current",
  pricing_service_id: "70000000-0000-4000-8000-000000000096",
};

async function addCatalog(context: BrowserContext, role: FixtureRole) {
  const fixture = await installFixture(context, role, {
    student: "Jamie Morgan",
    secondGuardianLearner: "Riley Morgan",
    secondGuardianFinance: true,
  });
  fixture.packageDefinitions.push(
    offer,
    {
      ...offer,
      id: "70000000-0000-4000-8000-000000000097",
      name: "Private coaching offer",
      visibility: "private",
    },
    {
      ...offer,
      id: "70000000-0000-4000-8000-000000000098",
      name: "Archived coaching offer",
      active: false,
    },
    {
      ...offer,
      id: "70000000-0000-4000-8000-000000000099",
      name: "Unconfigured coaching offer",
    },
  );
  fixture.packageBillingOptions.push(
    ...fixture.packageDefinitions.slice(0, 3).map((definition) => ({
      id: `${definition.id}-one-time`,
      studio_id: ids.studio,
      definition_id: definition.id,
      renewal_mode: "one_time",
      stripe_price_id: "price_fixture",
      active: true,
      version: 1,
    })),
  );
  await context.route("**/api/v2/invoices", (route) =>
    route.request().postDataJSON()?.command === "training_payers"
      ? route.fulfill({
          json: {
            resource: {
              ready: false,
              packageCheckoutReady: false,
              studentIds: [ids.student],
              attempts: [],
            },
          },
        })
      : route.fallback(),
  );
  const quoteRequests: unknown[] = [];
  await context.route("**/api/v2/finance", (route) => {
    const request = route.request().postDataJSON();
    if (request?.command !== "package_offer_quotes") return route.fallback();
    quoteRequests.push(request.payload);
    return route.fulfill({
      json: {
        resource: [
          {
            id: offer.id,
            priceMinor: 28000,
            currency: "USD",
            discountMinor: 0,
          },
        ],
      },
    });
  });
  return { fixture, quoteRequests };
}

test("independent student finds packages and reviews the accepted price before checkout", async ({
  page,
  context,
}, info) => {
  const { fixture, quoteRequests } = await addCatalog(context, "student");
  await page.goto(`/portal/payments?student=${ids.student}`);
  const navigation = page.getByRole("navigation", { name: "Packages" });
  await expect(
    navigation.getByRole("link", { name: "My packages" }),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("payments-after.png"),
    animations: "disabled",
  });
  await navigation.getByRole("link", { name: "Buy packages" }).click();
  const catalog = page.locator("#lesson-packages");
  await expect(catalog).toContainText("Buy 10, Get 1 Free");
  await expect(catalog).toContainText("11 lesson credits");
  await expect(catalog).toContainText(/USD\s280\.00/);
  await expect(catalog).toContainText("60-minute lessons");
  await expect(catalog).toContainText("Use within 90 days");
  await expect(
    catalog.getByRole("button", { name: "Buy package", exact: true }),
  ).toHaveCount(1);
  await expect(catalog).not.toContainText(
    /private coaching offer|archived coaching offer|unconfigured coaching offer/i,
  );
  expect(quoteRequests).toEqual([
    { studentId: ids.student, definitionIds: [offer.id] },
  ]);
  await page.screenshot({
    path: info.outputPath("offer-after.png"),
    animations: "disabled",
  });
  const buy = catalog.getByRole("button", { name: "Buy package", exact: true });
  await buy.click();
  const review = page.getByRole("dialog", { name: offer.name });
  await expect(review).toContainText("11 lesson credits");
  await expect(review).not.toContainText("You’re paying for");
  await expect(
    review.getByRole("button", { name: "Continue to secure checkout" }),
  ).toBeDisabled();
  await page.screenshot({
    path: info.outputPath("purchase-review-after.png"),
    animations: "disabled",
  });
  const reviewFits = await review.evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  );
  expect(reviewFits).toBe(true);
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(buy).toBeFocused();
  expect(fixture.commands).not.toContain("checkout_definition");
});

test("guardian review names the authorized learner and hides buying after switching to finance-only access", async ({
  page,
  context,
}) => {
  await addCatalog(context, "guardian");
  await page.goto(`/portal/payments?student=${ids.student}`);
  await expect(page.locator("#lesson-packages")).toContainText(
    "Buying for Jamie Morgan",
  );
  await page.getByRole("button", { name: "Buy package", exact: true }).click();
  const review = page.getByRole("dialog", { name: offer.name });
  await expect(review).toContainText("You’re paying for Jamie Morgan");
  await review.getByRole("button", { name: "Cancel" }).click();
  const riley = await page
    .getByRole("combobox", { name: "Learner", exact: true })
    .first()
    .locator("option", { hasText: "Riley Morgan" })
    .getAttribute("value");
  expect(riley).toBeTruthy();
  await page.goto(`/portal/payments?student=${riley}&package=${offer.id}`);
  await expect(
    page.getByRole("heading", { name: "Payments", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "My packages" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Buy packages" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: offer.name })).toHaveCount(0);
});
