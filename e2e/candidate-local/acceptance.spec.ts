import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ids, installFixture } from "./fixture";

const studentPath = `/coach/students/${ids.student}`;
for (const long of [false, true])
  test(`guardian ${long ? "long" : "short"} household identity stays clear of the notification bell`, async ({
    page,
    context,
  }, info) => {
    const name = long
      ? "Alexandria-Margaret Montgomery de la Cruz-Journigan"
      : "E2E Candidate Student";
    await installFixture(context, "guardian", {
      student: name,
      guardian: long ? "Theodora Montgomery de la Cruz" : "Candidate Guardian",
      relationship: long
        ? "Authorized guardian and scheduling support person"
        : "Parent",
    });
    for (const path of ["/portal", "/portal/work", "/portal/payments"]) {
      await page.goto(path);
      const identity =
        path === "/portal"
          ? page.locator(".family-welcome p")
          : page.locator(".workspace-toolbar-context");
      await expect(identity).toBeVisible();
      await expect(identity).toContainText(name);
      await expect(
        page.getByRole("combobox", { name: "Student", exact: true }),
      ).toHaveCount(0);
      const bell = await page.locator(".activity-bell").boundingBox();
      expect(bell).not.toBeNull();
      const text = await identity.boundingBox();
      expect(text).not.toBeNull();
      const overlaps =
        text!.x < bell!.x + bell!.width &&
        text!.x + text!.width > bell!.x &&
        text!.y < bell!.y + bell!.height &&
        text!.y + text!.height > bell!.y;
      expect(
        overlaps,
        "Bell must not cover household identity or relationship",
      ).toBe(false);
      expect(
        await identity.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(
          `guardian-${long ? "long" : "short"}-${path.split("/").pop()}.png`,
        ),
        fullPage: true,
      });
    }
  });
for (const role of ["student", "guardian"] as const)
  test(`${role}: lesson payments summary wraps without truncation`, async ({
    page,
    context,
  }) => {
    await installFixture(context, role);
    await page.goto("/portal");
    const account = page.getByRole("region", { name: "Account", exact: true });
    await expect(
      account.getByText("Lesson payments", { exact: true }),
    ).toBeVisible();
    for (const text of await account.locator("strong,small").all()) {
      expect(
        await text.evaluate((el) => getComputedStyle(el).textOverflow),
      ).not.toBe("ellipsis");
      expect(
        await text.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
    }
    await account
      .getByRole("button", { name: "View payments", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Account summary", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Dollar account credit · USD", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Lesson credits", { exact: true }).first(),
    ).toHaveCount(0);
  });
for (const role of ["coach", "student", "guardian"] as const) {
  test(`${role}: real query transport, navigation, refresh, financial labels and responsive axe`, async ({
    page,
    context,
  }, info) => {
    const state = await installFixture(context, role);
    const paths =
      role === "coach"
        ? [
            studentPath,
            `${studentPath}/household`,
            `${studentPath}/payments`,
            `${studentPath}/lessons`,
            "/coach/today",
          ]
        : [
            "/portal",
            "/portal/bookings",
            "/portal/payments",
            "/portal/settings",
          ];
    for (const path of paths) {
      await page.goto(path);
      await expect(page.locator("main")).toBeVisible();
      if (path !== "/coach/today")
        await expect(page.locator("body")).toContainText(
          "E2E Candidate Student",
        );
      await page.waitForLoadState("networkidle");
      await expect(
        page.getByText(/Something went wrong|Unable to load your studio/),
      ).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe(path);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth + 1,
        ),
      ).toBe(true);
      const axe = await new AxeBuilder({ page }).analyze();
      // The deployed candidate has unnamed sidebar/student complementary
      // landmarks. Keep the focused local fix covered in both query modes.
      expect(axe.violations.filter((v) => v.id === "landmark-unique")).toEqual(
        [],
      );
      expect(state.pageErrors).toEqual([]);
      await info.attach(`axe-${path.split("/").pop() || "overview"}`, {
        body: JSON.stringify(
          axe.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            targets: v.nodes.map((n) => n.target),
          })),
        ),
        contentType: "application/json",
      });
      expect(
        axe.violations
          .filter((v) => ["serious", "critical"].includes(v.impact || ""))
          .map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
      ).toEqual([]);
      if (path.endsWith("payments")) {
        if (role === "coach") {
          const billing = page.locator(".coach-billing-metrics");
          await expect(
            billing.getByText("Amount due", { exact: true }),
          ).toBeVisible();
          await expect(billing.locator(".coach-billing-due")).toContainText(
            "USD 100.00",
          );
          await expect(
            billing.getByText("Account credit", { exact: true }),
          ).toBeVisible();
          await expect(
            billing.getByText("USD 25.00", { exact: true }),
          ).toBeVisible();
          await expect(
            billing.getByText("Available lesson credits", { exact: true }),
          ).toBeVisible();
        } else {
          await expect(
            page.getByRole("heading", { name: "Account summary", exact: true }),
          ).toBeVisible();
          await expect(page.locator(".coach-billing-metrics")).toHaveCount(0);
          await expect(
            page.getByText("Dollar account credit · USD", { exact: true }),
          ).toHaveCount(0);
          await expect(
            page.getByRole("heading", { name: "Lesson credits", exact: true }),
          ).toHaveCount(0);
        }
        await expect(
          page.getByText("Credit coverage unavailable.", { exact: false }),
        ).toHaveCount(0);
        await page.screenshot({
          path: info.outputPath(`${role}-payments.png`),
          fullPage: true,
        });
      }
      if (
        path === `${studentPath}/household` &&
        page.viewportSize()!.width === 320
      ) {
        expect(
          (await page.locator(".student-record-identity h1").boundingBox())!
            .width,
        ).toBeGreaterThanOrEqual(140);
        await page.screenshot({
          path: info.outputPath("coach-header-320.png"),
          fullPage: true,
        });
      }
    }
    await page.reload();
    await expect(page.locator("main")).toBeVisible();
    expect(state.requests.includes("/rest/v1/rpc/studio_route_snapshot")).toBe(
      process.env.CANDIDATE_QUERY_MODE === "true",
    );
    if (process.env.CANDIDATE_QUERY_MODE === "false")
      expect(state.requests.includes("/rest/v1/lesson_list_rows")).toBe(true);
  });
}

test("coach: exact lesson link, selection, review form and search focus", async ({
  page,
  context,
}) => {
  await installFixture(context, "coach");
  await page.goto(studentPath);
  await expect(
    page.getByText("Candidate scene study", { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(`a[href='${studentPath}/lessons/${ids.lesson}']`).first(),
  ).toBeVisible();
  const trigger = page.getByRole("button", {
    name: "Search records and destinations",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Search", exact: true });
  await expect(
    dialog.getByRole("combobox", { name: "Search records and destinations" }),
  ).toBeFocused();
  for (let i = 0; i < 16; i++) {
    await page.keyboard.press("Tab");
    expect(
      await dialog.evaluate((el) => el.contains(document.activeElement)),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.goto(`${studentPath}/lessons`);
  await page
    .getByRole("checkbox", { name: /Select Candidate scene study/ })
    .check();
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.getByLabel("Bulk lesson action").selectOption("cancel");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Review/ }).last(),
  ).toBeVisible();
});

test("summary loading, failure without stale values, retry and empty state", async ({
  page,
  context,
}) => {
  const state = await installFixture(context, "coach");
  state.summaryDelay = 800;
  await page.goto(studentPath);
  await expect(
    page.getByText("Loading current context…", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Candidate scene study", { exact: true }),
  ).toBeVisible();
  state.summaryFailure = true;
  await page.reload();
  await expect(
    page.getByText("Student summary unavailable.", { exact: true }),
  ).toBeVisible({ timeout: 18000 });
  await expect(
    page.getByText("Candidate scene study", { exact: true }),
  ).toHaveCount(0);
  state.summaryFailure = false;
  state.empty = true;
  await page
    .getByRole("button", { name: "Retry summary", exact: true })
    .click();
  await expect(
    page.getByText("Nothing scheduled", { exact: true }),
  ).toBeVisible();
});

test("forged student context returns to the roster without opening another record", async ({
  page,
  context,
}) => {
  await installFixture(context, "coach");
  await page.goto("/coach/students/70000000-0000-4000-8000-000000000099");
  await expect(
    page.getByRole("heading", { name: "Record unavailable" }),
  ).toBeVisible();
  await expect(page.locator(".student-record-header")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("E2E Candidate Student");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/coach\/students$/);
  await expect(
    page.getByRole("heading", { name: "Students", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".student-record-header")).toHaveCount(0);
});

test("unrelated account returns to login", async ({ page, context }) => {
  await installFixture(context, "unrelated");
  await page.goto("/portal");
  await expect(page).toHaveURL(/\/login/);
  await expect(
    page.getByText("E2E Candidate Student", { exact: true }),
  ).toHaveCount(0);
});

test("revoked guardian relationship denies a fresh direct route", async ({
  page,
  context,
}) => {
  const state = await installFixture(context, "guardian");
  await page.goto("/portal");
  await expect(page.locator("main")).toBeVisible();
  state.revoked = true;
  await page.reload();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator("main")).not.toContainText("E2E Candidate Student");
});

for (const cadence of ["none", "weekly", "biweekly"] as const) {
  test(`profile scheduling uses the coach booking command and opens its receipt (${cadence})`, async ({
    page,
    context,
  }, info) => {
    const state = await installFixture(context, "coach");
    const count = cadence === "none" ? 1 : 3;
    const occurrences: {
      bookingId: string;
      lessonId: string;
      startsAt: string;
    }[] = [];
    const serviceId = "70000000-0000-4000-8000-000000000031";
    const bookingId = "70000000-0000-4000-8000-000000000032";
    const lessonId = "70000000-0000-4000-8000-000000000033";
    state.bookingServices.push({
      id: serviceId,
      studio_id: ids.studio,
      name: "Candidate private coaching",
      category: "private",
      duration_minutes: 45,
      price_minor: 9000,
      currency: "USD",
      location_options: ["google_meet"],
      recurrence_options: ["none", "weekly", "biweekly"],
      default_location: "google_meet",
      policy: {},
      version: 1,
    });
    const requestKeys: string[] = [];
    let conflict = true;
    await context.route("**/api/v2/admin/booking/bookings", async (route) => {
      const request = route.request();
      const { command, payload } = request.postDataJSON();
      expect(request.headers()["authorization"]).toMatch(/^Bearer /);
      if (cadence !== "none") {
        expect(payload).toMatchObject({
          student_id: ids.student,
          service_id: serviceId,
          service_version: 1,
          recurrence: cadence,
          occurrence_count: count,
        });
      }
      if (command === "check_conflicts") {
        expect(
          Date.parse(payload.ends_at) - Date.parse(payload.starts_at),
        ).toBe(45 * 60000);
        return route.fulfill({
          json: {
            resource: {
              externalCalendarChecked: true,
              conflicts: conflict
                ? [
                    {
                      id: ids.lesson,
                      summary: "Reserved studio time",
                      start: payload.starts_at,
                      end: payload.ends_at,
                      source: "studio",
                    },
                  ]
                : [],
            },
          },
        });
      }
      expect(command).toBe("create_manual");
      expect(payload).toMatchObject({
        student_id: ids.student,
        service_id: serviceId,
        timezone: "America/New_York",
        price_minor: null,
        mark_paid: false,
      });
      requestKeys.push(request.headers()["idempotency-key"]);
      if (requestKeys.length > 1) {
        expect(requestKeys[1]).toBe(requestKeys[0]);
        return route.fulfill({
          status: 201,
          json: {
            resource: state.bookings[0],
            lessonId,
            occurrences,
          },
        });
      }
      for (let index = 0; index < count; index++) {
        const currentBookingId =
          index === 0 ? bookingId : bookingId.slice(0, -2) + (40 + index);
        const currentLessonId =
          index === 0 ? lessonId : lessonId.slice(0, -2) + (50 + index);
        const startsAt = new Date(
          Date.parse(payload.starts_at) +
            index * (cadence === "biweekly" ? 14 : 7) * 86400000,
        ).toISOString();
        occurrences.push({
          bookingId: currentBookingId,
          lessonId: currentLessonId,
          startsAt,
        });
        const time = {
          starts_at: startsAt,
          ends_at: new Date(Date.parse(startsAt) + 45 * 60000).toISOString(),
        };
        state.bookings.push({
          id: currentBookingId,
          studio_id: ids.studio,
          student_id: ids.student,
          service_id: serviceId,
          guest_name: "E2E Candidate Student",
          reference: index === 0 ? "SS-CANDIDATE-NEW" : `SS-CANDIDATE-${index}`,
          location: "google_meet",
          status: "confirmed",
          payment_policy: "pay_later",
          payment_status: "due",
          total_minor: 9000,
          paid_minor: 0,
          currency: "USD",
          version: 1,
          ...time,
        });
        state.additionalLessons.push({
          id: currentLessonId,
          studio_id: ids.studio,
          student_id: ids.student,
          service_id: serviceId,
          topic: "Candidate private coaching",
          status: "scheduled",
          location_type: "virtual",
          location_label: "Google Meet pending",
          price_minor: 9000,
          payment_status: "due",
          version: 1,
          ...time,
        });
        state.lessonParticipants.push({
          id: "70000000-0000-4000-8000-00000000006" + index,
          lesson_id: currentLessonId,
          booking_id: currentBookingId,
          student_id: ids.student,
          display_name: "E2E Candidate Student",
          status: "confirmed",
        });
      }
      await route.abort("failed");
    });
    await page.goto(studentPath);
    await page.getByRole("link", { name: "Schedule lesson" }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Create a booking" });
    await expect(
      dialog.getByRole("combobox", { name: "Student", exact: true }),
    ).toHaveValue(ids.student);
    await expect(
      dialog.getByRole("combobox", { name: "Service", exact: true }),
    ).toHaveValue(serviceId);
    await expect(dialog.getByText("45 minutes", { exact: true })).toBeVisible();
    await expect(dialog.getByLabel("Custom price (USD)")).toHaveAttribute(
      "placeholder",
      "90",
    );
    await expect(dialog).toBeVisible();
    if (cadence !== "none") {
      await dialog
        .getByRole("combobox", { name: "Repeat", exact: true })
        .selectOption(cadence);
      await dialog.getByLabel("Total lessons").fill(String(count));
      await expect(
        dialog.getByRole("combobox", { name: "Student", exact: true }),
      ).toHaveValue(ids.student);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.screenshot({
      path: info.outputPath("profile-booking-form.png"),
      animations: "disabled",
    });

    await dialog.getByRole("button", { name: "Create booking" }).click();
    await expect(
      dialog.getByText("Reserved studio time", { exact: false }),
    ).toBeVisible();
    expect(requestKeys).toHaveLength(0);
    conflict = false;
    const start = dialog.getByLabel("Starts");
    const next = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16);
    await start.fill(next);
    await dialog.getByRole("button", { name: "Create booking" }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await dialog.getByRole("button", { name: "Create booking" }).click();
    const confirmation = page.getByRole("dialog", { name: "SS-CANDIDATE-NEW" });
    await expect(confirmation.getByText("due", { exact: true })).toBeVisible();
    await expect(
      confirmation
        .getByRole("link", { name: "Open lesson", exact: true })
        .last(),
    ).toHaveAttribute("href", studentPath + "/lessons/" + lessonId);
    expect(requestKeys).toHaveLength(2);
    expect(state.bookings).toHaveLength(count);
    expect(state.additionalLessons).toHaveLength(count);
    expect(state.commands).not.toContain("create");
    await page.screenshot({
      path: info.outputPath("profile-booking-confirmed.png"),
      animations: "disabled",
    });
  });
}

test("local-only lesson editing uses the real form and command envelope", async ({
  page,
  context,
}) => {
  const state = await installFixture(context, "coach");
  state.allowLocalMutation = true;
  await page.goto(`${studentPath}/lessons/${ids.lesson}`);
  await page
    .getByText("Payment, credits & lesson administration", { exact: true })
    .click();
  await page
    .getByRole("button", { name: "Edit lesson information", exact: true })
    .click();
  await page
    .getByLabel("Lesson topic", { exact: true })
    .fill("Updated candidate topic");
  await page
    .getByRole("button", { name: "Save lesson information", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Updated candidate topic", exact: true }),
  ).toBeVisible();
  expect(state.commands.filter((c) => c === "update_details")).toHaveLength(1);
});

test("local bulk review, confirmation, stale response and stable retry key", async ({
  page,
  context,
}) => {
  const state = await installFixture(context, "coach");
  state.allowLocalMutation = true;
  await page.goto(`${studentPath}/lessons`);
  await page
    .getByRole("checkbox", {
      name: "Select Candidate scene study",
      exact: true,
    })
    .check();
  await page.getByLabel("Bulk lesson action").selectOption("archive");
  await page
    .getByLabel("Reason", { exact: true })
    .fill("Local browser archive review");
  await page.getByRole("button", { name: "Review batch", exact: true }).click();
  await expect(page.getByText("1 reviewed", { exact: true })).toBeVisible();
  const confirm = page.getByRole("button", { name: /Confirm archive/ });
  state.staleReview = true;
  await confirm.click();
  await expect(
    page.getByText("Reviewed records changed; review again.", { exact: true }),
  ).toBeVisible();
  expect(state.accepted).toBe(false);
  state.staleReview = false;
  await confirm.click();
  await expect(
    page.getByText("1 completed of 1", { exact: true }),
  ).toBeVisible();
  const keys = state.commands.flatMap((c, i) =>
    c === "execute_bulk" ? [state.keys[i]] : [],
  );
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

test("local reschedule conflict-check failure keeps the existing lesson", async ({
  page,
  context,
}) => {
  const state = await installFixture(context, "coach");
  await page.goto(`${studentPath}/lessons/${ids.lesson}`);
  await page
    .getByRole("button", { name: "Reschedule upcoming lesson", exact: true })
    .click();
  await page.getByRole("button", { name: "Next day", exact: true }).click();
  await page
    .getByRole("button", { name: "Confirm new time", exact: true })
    .click();
  await expect(
    page.getByText("The booking command failed.", { exact: true }),
  ).toBeVisible();
  expect(
    state.commands.filter((c) => c === "reschedule" || c === "execute_change"),
  ).toHaveLength(0);
  await page
    .getByRole("button", { name: "Keep current time", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Candidate scene study", exact: true }),
  ).toBeVisible();
});

for (const role of ["student", "guardian"] as const)
  test(`${role}: exact lesson details and coach financial controls remain unavailable`, async ({
    page,
    context,
  }) => {
    await installFixture(context, role);
    await page.goto("/portal");
    const lesson =
      role === "guardian"
        ? page.getByRole("link", { name: /^View lesson · .*Candidate scene study/ })
        : page.getByRole("button", { name: "View lesson", exact: true });
    await lesson.click();
    await expect(page).toHaveURL(
      `/portal/lessons/${ids.lesson}?student=${ids.student}`,
    );
    await expect(
      page.getByRole("heading", { name: "Candidate scene study", exact: true }),
    ).toBeVisible();
    await page.goto("/portal/payments");
    await expect(
      page.getByRole("heading", { name: "Lesson credits", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: /Adjust lesson credits|Apply eligible credits now|Review and enable/,
      }),
    ).toHaveCount(0);
  });

for (const role of ["student", "guardian"] as const) {
  test(
    role + ": dark portal actions and content retain text contrast",
    async ({ page, context }) => {
      await installFixture(context, role);
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const route of ["/portal", "/portal/bookings", "/portal/settings"]) {
        await page.goto(route);
        await expect(page.locator(".student-page")).toBeVisible();
        await page.waitForLoadState("networkidle");
        await page.evaluate(() => {
          document.documentElement.dataset.portalTheme = "dark";
        });
        const search = page.getByRole("button", { name: "Search portal" });
        await search.hover();
        const audit = await new AxeBuilder({ page })
          .withRules(["color-contrast"])
          .analyze();
        expect(
          audit.violations.flatMap((violation) =>
            violation.nodes.map((node) => node.target),
          ),
        ).toEqual([]);
      }
    },
  );
}
