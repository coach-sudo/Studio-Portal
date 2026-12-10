import { accessToken } from "./support/auth";
import { expectNoSeriousAxeViolations } from "./support/axe";
import {
  test,
  expect,
  requireFixtures,
  expectNoHorizontalOverflow,
} from "./support/fixtures";
import type { Page } from "@playwright/test";
import type { Browser } from "@playwright/test";
import type { E2ERuntime } from "./support/runtime";
import { writeFile } from "node:fs/promises";
import {
  cleanupManifestPath,
  cleanupManifestSchema,
} from "../scripts/e2e-payment-receipt-cleanup";
import { lessonPaymentReceiptSchema } from "../src/domain/lessonPayment";

async function openOperationalCoach(
  browser: Browser,
  runtime: E2ERuntime,
  role: "coach" | "guardian" = "coach",
) {
  // The Today-only clock must not refresh/rotate a session shared by other parallel tests.
  const context = await browser.newContext({
    baseURL: runtime.baseURL,
    bypassCSP: process.env.E2E_EPHEMERAL === "true",
    // Frozen operational clocks must not leave dialog/color transitions midway.
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto("/login");
  await page
    .getByLabel("Email or username", { exact: true })
    .fill(runtime.accounts![role].username);
  await page
    .getByLabel("Password", { exact: true })
    .fill(runtime.accounts![role].password);
  await Promise.all([
    page.waitForURL(/\/(portal|coach)(?:\/|$)/),
    page.getByRole("button", { name: "Sign in", exact: true }).click(),
  ]);
  return { context, page };
}

async function read(page: Page, table: string, filter: string) {
  const token = await accessToken(page);
  const response = await page.request.get(
    `${process.env.SUPABASE_URL}/rest/v1/${table}?${filter}`,
    {
      headers: {
        apikey: process.env.SUPABASE_ANON_KEY!,
        Authorization: `Bearer ${token}`,
      },
    },
  );
  const result = await response.json();
  expect(
    response.ok(),
    `Read ${table}: HTTP ${response.status()} ${result.code ?? ""} ${result.message ?? ""}`,
  ).toBeTruthy();
  return result;
}

async function expectFinancialInset(page: Page) {
  const panel = page.locator(".financial-setup > .section");
  await expect(panel).toBeVisible();
  const heading = await panel
    .getByRole("heading", { name: "Financial setup" })
    .boundingBox();
  const bounds = await panel.boundingBox();
  expect(heading!.x - bounds!.x).toBeGreaterThanOrEqual(16);
}
async function command(
  page: Page,
  runtime: E2ERuntime,
  domain: string,
  commandName: string,
  entityId: string,
  version: number,
  payload: Record<string, unknown> = {},
) {
  const token = await accessToken(page);
  const response = await page.request.post(`/api/v2/${domain}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "x-correlation-id": `${runtime.runId}:${crypto.randomUUID()}`,
    },
    data: {
      command: commandName,
      entityId,
      expectedVersion: version,
      idempotencyKey: crypto.randomUUID(),
      reason: "Namespaced isolated operational E2E verification",
      payload,
    },
  });
  expect(
    response.ok(),
    `Command ${commandName} HTTP ${response.status()}`,
  ).toBeTruthy();
  return response.json();
}

test.describe("Stateful operational acceptance", () => {
  // Multi-step money/cancellation checks cannot replay against their own mutated fixture.
  test.describe.configure({ retries: 0 });
  test("@journey @a11y Operational intelligence: 15 constrained coach journeys", async ({
    browser,
    runtime,
  }, testInfo) => {
    requireFixtures(runtime);
    test.setTimeout(180000);
    const coach = await openOperationalCoach(browser, runtime),
      page = coach.page,
      ids = runtime.ids!;
    await page.goto(`/coach/students/${ids.operationalStudent}/account`);
    await test.step("01 Today/readiness: paid, package-covered and due lessons", async () => {
      // Freeze the browser to the fixture's operational day; database time and provider writes remain untouched.
      const [lesson] = await read(
        page,
        "lessons",
        `select=starts_at&id=eq.${ids.lessonPaid}`,
      );
      await page.clock.install({ time: Date.parse(lesson.starts_at) - 60000 });
      await page.goto("/coach/today");
      await expect(
        page.getByTestId(`readiness-${ids.lessonPaid}`),
      ).toContainText("Paid");
      await expect(
        page.getByTestId(`readiness-${ids.lessonCredit}`),
      ).toContainText("Package covered");
      await expect(
        page.getByTestId(`readiness-${ids.lessonDue}`),
      ).toContainText("Payment due");
      await page.screenshot({
        path: testInfo.outputPath("coach-today-desktop.png"),
        fullPage: true,
      });
    });
    await test.step("02 Correct payer appears on due lesson", async () => {
      const panel = page.getByTestId(`readiness-${ids.lessonDue}`);
      const lesson = page
        .locator(".dashboard-timeline > li")
        .filter({ has: panel });
      await lesson.getByLabel(/^Lesson actions for /).click();
      await panel.locator("summary").click();
      await expect(
        panel.getByText("E2E Primary payer", { exact: true }),
      ).toBeVisible();
      await page.clock.setFixedTime(Date.now());
    });
    await test.step("03 Minor never becomes the finance recipient", async () => {
      const outbox = await read(
        page,
        "outbox_messages",
        `select=recipient,recipient_intent&student_id=eq.${ids.operationalStudent}`,
      );
      expect(
        outbox
          .filter(
            (item: { recipient_intent: string }) =>
              item.recipient_intent === "payment_due",
          )
          .every(
            (item: { recipient: string }) =>
              item.recipient === runtime.accounts!.guardian.email,
          ),
      ).toBeTruthy();
    });
    await test.step("04 Linked contact responsibility is editable independently of private work permission", async () => {
      await page.goto(`/coach/students/${ids.operationalStudent}/account`);
      await page
        .getByRole("button", { name: "Edit contact", exact: true })
        .click();
      const dialog = page.getByRole("dialog");
      await expect(
        dialog.getByLabel("Primary payer", { exact: true }),
      ).toBeChecked();
      await dialog.getByLabel("Primary payer", { exact: true }).uncheck();
      await dialog.getByRole("button", { name: /Save/ }).click();
      await expect(dialog).toHaveCount(0);
      await page
        .getByRole("button", { name: "Edit contact", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByLabel("Primary payer", { exact: true })
        .check();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /Save/ })
        .click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const [contact] = await read(
        page,
        "linked_contacts",
        `select=is_primary_payer,can_view_work&id=eq.${ids.operationalContact}`,
      );
      expect(contact).toMatchObject({
        is_primary_payer: true,
        can_view_work: false,
      });
      const payerName = page.locator(".household-contact-row strong");
      await expect(payerName).toHaveText("E2E Primary payer");
      expect((await payerName.boundingBox())?.width).toBeGreaterThan(100);
    });
    await test.step("05 Package shortfall surfaced without consuming forecast credits", async () => {
      await page.goto(`/coach/students/${ids.operationalStudent}/payments`);
      await page
        .locator("summary")
        .filter({ hasText: "Financial configuration and forecasts" })
        .click();
      await expect(
        // Credits now cover any service: the unpaid non-service lesson also counts.
        page.getByText(/Package shortfall: 2 uncovered/),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("student-account-desktop.png"),
        fullPage: true,
      });
    });
    await test.step("06 Upcoming communication visible before sending", async () => {
      await page.goto(`/coach/students/${ids.operationalStudent}/account`);
      await page
        .locator("summary")
        .filter({ hasText: /^Communication$/ })
        .click();
      await expect(
        page.getByRole("heading", { name: "Communication timeline" }),
      ).toBeVisible();
      await expect(
        page.getByText(`${runtime.runId} Future lesson reminder`, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText(`${runtime.runId} Future payment reminder`, {
          exact: true,
        }),
      ).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath("communication-timeline-desktop.png"),
        fullPage: true,
      });
    });
    await test.step("07 Payment resolution suppresses future billing email and retains history", async () => {
      const [lesson] = await read(
        page,
        "lessons",
        `select=*&id=eq.${ids.lessonDue}`,
      );
      const beforeLedger = await read(
        page,
        "payment_entries",
        `select=id&student_id=eq.${ids.operationalStudent}`,
      );
      const beforeMessages = await read(
        page,
        "outbox_messages",
        `select=id&lesson_id=eq.${ids.lessonDue}`,
      );
      await page.goto(
        `/coach/students/${ids.operationalStudent}/lessons/${ids.lessonDue}`,
      );
      await page
        .getByText("Payment, credits & lesson administration", { exact: true })
        .click();
      await page
        .getByRole("button", { name: "Credits & payment", exact: true })
        .click();
      await page.getByLabel("Amount received (USD)").fill("75.00");
      await page
        .getByLabel("Payment reason")
        .fill(`${runtime.runId} synthetic cash already received`);
      const isPayment = (request: import("@playwright/test").Request) =>
        request.url().endsWith("/api/v2/lessons") &&
        request.method() === "POST" &&
        request.postDataJSON()?.command === "record_payment";
      const [request, response] = await Promise.all([
        page.waitForRequest(isPayment),
        page.waitForResponse((r) => isPayment(r.request())),
        page
          .getByRole("button", { name: "Record payment", exact: true })
          .click(),
      ]);
      expect(response.ok()).toBe(true);
      const receipt = lessonPaymentReceiptSchema.parse(
        (await response.json()).resource,
      );
      await expect(page.getByText(/Payment recorded:.*75\.00/)).toBeVisible();
      const envelope = request.postDataJSON();
      expect(receipt).toMatchObject({
        lessonId: ids.lessonDue,
        studentId: ids.operationalStudent,
        bookingId: null,
        amountMinor: 7500,
        paidMinor: 7500,
        remainingMinor: 0,
        currency: "USD",
        queuedSideEffects: [],
      });
      const [updated] = await read(
        page,
        "lessons",
        `select=*&id=eq.${ids.lessonDue}`,
      );
      expect(updated).toMatchObject({
        student_id: lesson.student_id,
        studio_id: lesson.studio_id,
        price_minor: lesson.price_minor,
        created_at: lesson.created_at,
        status: lesson.status,
        paid_minor: 7500,
        payment_status: "paid",
        version: lesson.version + 1,
      });
      const [ledger] = await read(
        page,
        "payment_entries",
        `select=*&id=eq.${receipt.paymentEntryId}`,
      );
      expect(ledger).toMatchObject({
        student_id: ids.operationalStudent,
        kind: "payment",
        amount_minor: 7500,
        currency: "USD",
        external_reference: `lesson-payment:${receipt.receiptId}`,
      });
      const [audit] = await read(
        page,
        "audit_events",
        `select=*&id=eq.${receipt.auditEventId}`,
      );
      expect(audit).toMatchObject({
        entity_id: ids.lessonDue,
        studio_id: lesson.studio_id,
        action: "lesson.payment_recorded",
        after_state: receipt,
      });
      const token = await accessToken(page);
      const replay = await page.request.post("/api/v2/lessons", {
        headers: { Authorization: `Bearer ${token}` },
        data: envelope,
      });
      expect(replay.ok()).toBe(true);
      expect((await replay.json()).resource).toEqual(receipt);
      const afterLedger = await read(
        page,
        "payment_entries",
        `select=id&student_id=eq.${ids.operationalStudent}`,
      );
      expect(afterLedger.map((e: { id: string }) => e.id).sort()).toEqual(
        [
          ...beforeLedger.map((e: { id: string }) => e.id),
          receipt.paymentEntryId,
        ].sort(),
      );
      const afterMessages = await read(
        page,
        "outbox_messages",
        `select=id&lesson_id=eq.${ids.lessonDue}`,
      );
      expect(afterMessages.map((m: { id: string }) => m.id).sort()).toEqual(
        beforeMessages.map((m: { id: string }) => m.id).sort(),
      );
      const [message] = await read(
        page,
        "outbox_messages",
        `select=status,suppression_reason&id=eq.${ids.operationalPaymentReminder}`,
      );
      expect(message.status).toBe("cancelled");
      expect(message.suppression_reason).toBe("financial_condition_resolved");
      const manifest = cleanupManifestSchema.parse({
        runId: runtime.runId,
        studioId: lesson.studio_id,
        lessonId: ids.lessonDue,
        studentId: ids.operationalStudent,
        actorId: audit.actor_id,
        receiptId: receipt.receiptId,
        paymentEntryId: receipt.paymentEntryId,
        auditEventId: receipt.auditEventId,
        key: envelope.idempotencyKey,
        amountMinor: 7500,
        currency: "USD",
        canonicalAssertionsPassed: true,
      });
      await writeFile(
        cleanupManifestPath(runtime.runId),
        JSON.stringify(manifest, null, 2),
      );
    });
    await test.step("08 Cancellation suppresses stale reminders", async () => {
      const [lesson] = await read(
        page,
        "lessons",
        `select=version&id=eq.${ids.lessonDue}`,
      );
      await command(
        page,
        runtime,
        "lessons",
        "cancel",
        ids.lessonDue,
        lesson.version,
      );
      const [message] = await read(
        page,
        "outbox_messages",
        `select=status,suppression_reason&id=eq.${ids.operationalReminder}`,
      );
      expect(message).toMatchObject({
        status: "cancelled",
        suppression_reason: "lesson_cancelled",
      });
    });
    await test.step("09 Reschedule replaces obsolete timing through the production queue helper (Google availability isolated)", async () => {
      // Reschedule a different scheduled fixture: never undo the cancellation checkpoint.
      const response = await page.request.post("/api/e2e/fixtures", {
        headers: {
          "x-e2e-fixture-token": process.env.STAGING_E2E_FIXTURE_TOKEN!,
        },
        data: { action: "reschedule_operational", runId: runtime.runId },
      });
      expect(response.ok()).toBeTruthy();
      const messages = await read(
        page,
        "outbox_messages",
        `select=status,event_key,entity_snapshot&lesson_id=eq.${ids.lessonShortfall}`,
      );
      expect(
        messages.some(
          (item: { status: string; event_key: string }) =>
            item.status === "queued" &&
            item.event_key === "booking.reminder.student",
        ),
      ).toBeTruthy();
      expect(
        messages.some(
          (item: { status: string }) => item.status === "cancelled",
        ),
      ).toBeTruthy();
    });
    let rule: {
      id: string;
      version: number;
      timing: object;
      template: object;
      escalation: object;
    };
    let approvedMessageId = "";
    await test.step("10 Draft mode creates reviewable outbox, never sends", async () => {
      [rule] = await read(
        page,
        "automation_rules",
        "select=*&rule_key=eq.payment_due",
      );
      await command(
        page,
        runtime,
        "automations",
        "save_rule",
        rule.id,
        rule.version,
        {
          enabled: true,
          mode: "draft",
          timing: { hoursBefore: [24, 2] },
          template: {},
          escalation: {},
        },
      );
      await page.goto(`/coach/students/${ids.operationalStudent}/payments`);
      await page
        .locator("summary")
        .filter({ hasText: "Payment reminders" })
        .click();
      const lessonCard = page
        .locator("article.communication-card")
        .filter({ hasText: `${runtime.runId} Package shortfall readiness` });
      const review = lessonCard.getByRole("button", {
        name: "Review payment reminder",
      });
      await review.focus();
      await page.keyboard.press("Enter");
      const drawer = page.getByRole("dialog", {
        name: "Review payment reminder",
      });
      await expect(
        drawer.getByRole("button", { name: "Prepare reminder drafts" }),
      ).toBeVisible();
      await expect(drawer).toContainText(runtime.accounts!.guardian.email);
      await expectNoSeriousAxeViolations(page);
      await page.screenshot({
        path: testInfo.outputPath("payment-reminder-drawer-desktop.png"),
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await expectNoHorizontalOverflow(page);
      await expectNoSeriousAxeViolations(page);
      await page.screenshot({
        path: testInfo.outputPath("payment-reminder-drawer-mobile.png"),
      });
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        expect(
          await drawer.evaluate((el) => el.contains(document.activeElement)),
        ).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();
      await expect(review).toBeFocused();
      await page.setViewportSize({ width: 1440, height: 1000 });
      await review.click();
      await drawer
        .getByRole("button", { name: "Prepare reminder drafts" })
        .click();
      await expect(drawer).toBeHidden();
      await expect(
        lessonCard
          .getByRole("button", { name: "Approve scheduled reminder" })
          .first(),
      ).toBeVisible();
      const messages = await read(
        page,
        "outbox_messages",
        `select=status,body&automation_rule_id=eq.${rule.id}`,
      );
      expect(messages.length).toBeGreaterThan(0);
      expect(
        messages.every((item: { status: string }) => item.status === "draft"),
      ).toBeTruthy();
    });
    await test.step("11 Automatic evaluation prepares drafts; coach approval retains scheduling without Gmail", async () => {
      const [current] = await read(
        page,
        "automation_rules",
        `select=*&id=eq.${rule.id}`,
      );
      await command(
        page,
        runtime,
        "automations",
        "save_rule",
        rule.id,
        current.version,
        {
          enabled: true,
          mode: "automatic",
          timing: { hoursBefore: [1] },
          template: {},
          escalation: {},
        },
      );
      const result = await command(
        page,
        runtime,
        "automations",
        "run_rule",
        rule.id,
        current.version + 1,
        { studentId: ids.operationalStudent, entityId: ids.lessonShortfall },
      );
      expect(result.resource.result).toBe("draft");
      expect(result.resource.outboxIds.length).toBeGreaterThan(0);
      const messageId = result.resource.outboxIds[0];
      approvedMessageId = messageId;
      const [before] = await read(
        page,
        "outbox_messages",
        `select=status,send_at,entity_snapshot&id=eq.${messageId}`,
      );
      expect(before.status).toBe("draft");
      await page.goto(`/coach/students/${ids.operationalStudent}/payments`);
      await page
        .locator("summary")
        .filter({ hasText: "Payment reminders" })
        .click();
      const reminder = page.locator(`[data-message-id="${messageId}"]`);
      await expect(reminder).toContainText("Awaiting coach approval");
      await reminder
        .getByRole("button", { name: "Approve scheduled reminder" })
        .click();
      await expect(reminder).toContainText("Reminder scheduled to be sent on");
      const [after] = await read(
        page,
        "outbox_messages",
        `select=status,send_at,entity_snapshot&id=eq.${messageId}`,
      );
      expect(after.status).toBe("queued");
      expect(Date.parse(after.send_at)).toBe(Date.parse(before.send_at));
      expect(after.entity_snapshot.approvedAt).toBeTruthy();
      await expectNoHorizontalOverflow(page);
      await expectNoSeriousAxeViolations(page);
      await page.screenshot({
        path: testInfo.outputPath("payment-approval-desktop.png"),
        fullPage: true,
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await expectNoHorizontalOverflow(page);
      await expectNoSeriousAxeViolations(page);
      await page.screenshot({
        path: testInfo.outputPath("payment-approval-mobile.png"),
        fullPage: true,
      });
      await page.setViewportSize({ width: 1440, height: 1000 });
    });
    await test.step("12 Outbox audit and suppression history remain visible", async () => {
      await page.goto(`/coach/students/${ids.operationalStudent}/account`);
      await page
        .locator("summary")
        .filter({ hasText: /^Communication$/ })
        .click();
      await page.getByRole("button", { name: "Recent & suppressed" }).click();
      await expect(
        page.getByText(`${runtime.runId} Suppressed payment reminder`, {
          exact: true,
        }),
      ).toBeVisible();
      await expect(
        page.getByText(/Suppressed: payment received/),
      ).toBeVisible();
      const runs = await read(
        page,
        "automation_runs",
        `select=result,explanation&rule_id=eq.${rule.id}`,
      );
      expect(
        runs.some((item: { result: string }) => item.result === "draft"),
      ).toBeTruthy();
      const approvals = await read(
        page,
        "audit_events",
        `select=action&entity_id=eq.${approvedMessageId}`,
      );
      expect(
        approvals.some(
          (item: { action: string }) =>
            item.action === "outbox.approve_message",
        ),
      ).toBeTruthy();
    });
    await test.step("13 Canonical CTA uses this isolated deployed origin; rule preview never queues", async () => {
      const messages = await read(
        page,
        "outbox_messages",
        `select=body,html_body&automation_rule_id=eq.${rule.id}`,
      );
      for (const message of messages) {
        expect(message.body).toContain(`${runtime.baseURL}/portal/payments`);
        expect(message.body).not.toContain("portal.daj.com");
        expect(message.html_body).toContain(
          `${runtime.baseURL}/portal/payments`,
        );
      }
      const before = messages.length;
      const result = await command(
        page,
        runtime,
        "automations",
        "test_rule",
        rule.id,
        rule.version + 2,
        { studentId: ids.operationalStudent, entityId: ids.lessonShortfall },
      );
      expect(result.resource.outboxIds).toHaveLength(0);
      expect(
        (
          await read(
            page,
            "outbox_messages",
            `select=id&automation_rule_id=eq.${rule.id}`,
          )
        ).length,
      ).toBe(before);
    });
    await test.step("14 Guardian remains isolated from operational minor and unrelated student", async () => {
      const guardian = await openOperationalCoach(browser, runtime, "guardian");
      await guardian.page.goto("/portal");
      const result = await read(
        guardian.page,
        "students",
        `select=id&id=in.(${ids.operationalStudent},${ids.unrelatedStudent})`,
      );
      expect(result).toEqual([]);
      const rules = await read(guardian.page, "automation_rules", "select=id");
      expect(rules).toEqual([]);
      const denied = await guardian.page.evaluate(
        async ({ token, data }) => {
          const response = await fetch("/api/v2/automations", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify(data),
          });
          const body = await response.json();
          return {
            status: response.status,
            code: body.code,
            message: body.message,
            details: body.details,
          };
        },
        {
          token: await accessToken(guardian.page),
          data: {
            command: "test_rule",
            entityId: rule.id,
            expectedVersion: rule.version + 2,
            idempotencyKey: crypto.randomUUID(),
            reason: "Isolated guardian role denial",
            payload: {
              studentId: ids.operationalStudent,
              entityId: ids.lessonDue,
            },
          },
        },
      );
      expect(
        denied,
        `Guardian automation API must reject before rule/data access: ${JSON.stringify(denied)}`,
      ).toMatchObject({ status: 403, code: "FORBIDDEN" });
      await guardian.context.close();
    });
    await test.step("15 Keyboard/axe/reflow on Today, Account, Payments, timeline and Settings", async () => {
      await page.goto(`/coach/students/${ids.operationalStudent}/payments`);
      await page
        .locator("summary")
        .filter({ hasText: "Financial configuration and forecasts" })
        .click();
      await expect(
        page.getByRole("heading", { name: "Financial setup" }),
      ).toBeVisible();
      await expectFinancialInset(page);
      await expectNoSeriousAxeViolations(page);
      await page.screenshot({
        path: testInfo.outputPath("student-payments-desktop.png"),
        fullPage: true,
      });
      await page.goto("/coach/settings");
      await page
        .getByRole("button", { name: /Communications and Notifications/ })
        .click();
      await expect(
        page.getByRole("heading", { name: "Automation rules" }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Edit Payment due", exact: true })
        .focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await expectNoSeriousAxeViolations(page);
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("button", { name: "Edit Payment due", exact: true }),
      ).toBeFocused();
      await page.screenshot({
        path: testInfo.outputPath("automation-settings-desktop.png"),
        fullPage: true,
      });
    });
    // Restore the rule baseline in global teardown; leave message/run history for cleanup verification.
    await coach.context.close();
  });
});

test("@mobile @mobile-only @a11y Operational mobile surfaces retain hierarchy, reflow and keyboard access", async ({
  browser,
  runtime,
}, testInfo) => {
  requireFixtures(runtime);
  const { context, page } = await openOperationalCoach(browser, runtime);
  await page.setViewportSize({ width: 393, height: 851 });
  await page.goto(`/coach/students/${runtime.ids!.operationalStudent}/account`);
  const [lesson] = await read(
    page,
    "lessons",
    `select=starts_at&id=eq.${runtime.ids!.lessonPaid}`,
  );
  await page.clock.install({ time: Date.parse(lesson.starts_at) - 60000 });
  for (const [name, path] of [
    ["today", "/coach/today"],
    ["account", `/coach/students/${runtime.ids!.operationalStudent}/account`],
    ["payments", `/coach/students/${runtime.ids!.operationalStudent}/payments`],
    ["settings", "/coach/settings"],
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(
      new RegExp(`${path.replaceAll("/", "\\/")}(?:\\?|$)`),
    );
    if (name === "settings") {
      await expect(
        page.getByRole("combobox", { name: "Settings section" }),
      ).toHaveValue("profile");
      await page
        .getByRole("combobox", { name: "Settings section" })
        .selectOption("communications");
      await expect(
        page.getByRole("heading", { name: "Automation rules" }),
      ).toBeVisible();
    }
    await expect(page.locator("main")).toBeVisible();
    if (name === "account") {
      const payerName = page.locator(".household-contact-row strong");
      await expect(payerName).toHaveText("E2E Primary payer");
      expect((await payerName.boundingBox())?.width).toBeGreaterThan(100);
    }
    if (name === "account") {
      const billing = page.getByRole("link", {
        name: "Open billing, invoices and payment history",
      });
      await expect(billing).toBeVisible();
      await expect(billing).toHaveAttribute(
        "href",
        `/coach/students/${runtime.ids!.operationalStudent}/payments`,
      );
    }
    if (name === "payments") {
      await page
        .locator("summary")
        .filter({ hasText: "Financial configuration and forecasts" })
        .click();
      await expectFinancialInset(page);
    }
    await expectNoHorizontalOverflow(page);
    await expectNoSeriousAxeViolations(page);
    await page.screenshot({
      path: testInfo.outputPath(`${name}-mobile.png`),
      fullPage: true,
    });
    if (name === "today") await page.clock.setFixedTime(Date.now());
  }
  await context.close();
});
