import { expect, type Page } from "@playwright/test";
import type { FixtureRole } from "./runtime";

export type Target = { route: string; role: FixtureRole | "public" };
const timeout = 15000;
const catalog = ".service-next a[href], .service-catalog .booking-empty";
const coachActions = ".today-featured-actions";
const selectors: Record<string, string> = {
  "/book": catalog,
  "/classes": catalog,
  "/portal/inbox":
    ".inbox-composer textarea:enabled, .inbox-threads > button:enabled, .inbox-threads .empty-state",
  "/coach":
    coachActions +
    " button.primary:enabled, .today-dashboard > :first-child .empty-state",
};

export async function taskReady(page: Page, { role, route }: Target) {
  const record = route.startsWith("/coach/students/");
  const lesson = route.startsWith("/portal/lessons/");
  const selector = record
    ? ".record-actions #student-schedule-opener"
    : lesson
      ? ".lesson-immediate-actions a[href^='/portal/bookings']"
      : route === "/portal"
        ? role === "guardian"
          ? ".family-home .dashboard-family-row a, .family-home .family-empty, .family-home .payer-overview a"
          : ".training-home .training-lesson button.primary:enabled, .training-home .training-lesson .connected-row a, .training-home .training-practice button:enabled, .training-home .family-empty"
        : selectors[route];
  if (!selector) throw Error("Route has no task milestone");
  await page.waitForURL(
    (url) =>
      url.pathname === route ||
      (route === "/coach" && url.pathname === "/coach/today"),
    { timeout },
  );
  await page.waitForFunction(
    (selector) =>
      Array.from(document.querySelectorAll(selector)).some(
        (el) =>
          el.getClientRects().length &&
          getComputedStyle(el).visibility === "visible",
      ),
    selector,
    { timeout },
  );
  if (route === "/coach" && (await page.locator(coachActions).count())) {
    await page
      .locator(coachActions + " [role=status]")
      .waitFor({ state: "hidden", timeout });
    if (
      await page.locator(coachActions).getByText("Retry loading notes").count()
    )
      throw Error("Note lookup failed");
  }
  if (record)
    await page.locator(`.record-tabs a[href="${route}"]`).waitFor({ timeout });
  if (lesson) {
    const journal = page.getByRole("textbox", { name: "Your reflection" });
    if (await journal.count())
      await expect(journal.first()).toBeEditable({ timeout });
  }
}

// Use the application's links, then measure Back without resetting the document or session.
export async function leaveRoute(page: Page, { route }: Target) {
  const away =
    route === "/book"
      ? "/classes"
      : route === "/classes"
        ? "/book"
        : route === "/coach"
          ? "/coach/students"
          : route.startsWith("/coach/students/")
            ? "/coach/inbox"
            : route === "/portal/inbox"
              ? "/portal"
              : "/portal/inbox";
  const link = page
    .locator(`a[href="${away}"],a[href^="${away}?"]`)
    .filter({ visible: true })
    .first();
  await link.click({ timeout });
  await page.waitForURL((url) => url.pathname === away, { timeout });
  await page
    .locator(
      away === "/classes" || away === "/book"
        ? catalog
        : away.endsWith("/inbox")
          ? ".inbox-filters, .inbox-conversation"
          : away === "/portal"
            ? ".training-home"
            : "main h1",
    )
    .filter({ visible: true })
    .first()
    .waitFor({ timeout });
}

export async function focusNote(page: Page) {
  const button = page
    .getByRole("button", { name: "Write note", exact: true })
    .filter({ visible: true })
    .first();
  if (!(await button.isVisible()))
    await page.locator(".record-add-menu summary").click({ timeout });
  const start = await page.evaluate(() => performance.now());
  await button.click({ timeout });
  const editor = page
    .getByRole("dialog")
    .getByRole("textbox", { name: "Note", exact: true });
  await editor.waitFor({ timeout });
  await expect(editor).toBeEditable({ timeout });
  await editor.focus({ timeout });
  const focused = await editor.evaluate((el) =>
    el.contains(document.activeElement),
  );
  if (!focused) throw Error("Note did not receive focus");
  return page.evaluate((start) => Math.round(performance.now() - start), start);
}

export async function routeTiming(page: Page, target: Target) {
  const requests: string[] = [];
  const responseErrors: number[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) responseErrors.push(response.status());
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  page.on("request", (request) =>
    requests.push(new URL(request.url()).pathname),
  );
  const readings = [];
  let phase: "cold" | "away" | "warm" | "editor" = "cold";
  try {
    for (const kind of ["cold", "warm"] as const) {
      let start = 0;
      if (kind === "cold") {
        await page.goto(target.route);
      } else {
        phase = "away";
        const origin = await page.evaluate(() => performance.timeOrigin);
        await leaveRoute(page, target);
        phase = "warm";
        requests.length = 0;
        start = await page.evaluate(() => {
          performance.clearResourceTimings();
          return performance.now();
        });
        await page.goBack({ timeout });
        if (await page.evaluate((t) => performance.timeOrigin !== t, origin))
          throw Error("Warm navigation reloaded the document");
      }
      const historical =
        target.route === "/book" || target.route === "/classes"
          ? catalog
          : "h1";
      const elapsed = () =>
        page.evaluate((t) => Math.round(performance.now() - t), start);
      const measured =
        target.route !== "/login" && !target.route.startsWith("/actors/");
      const [readyMs, taskReadyMs] = await Promise.all([
        page
          .locator(historical)
          .first()
          .waitFor({ timeout: 30000 })
          .then(elapsed),
        measured ? taskReady(page, target).then(elapsed) : undefined,
      ]);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      // Retain the historical post-font sampling window for late assets.
      await page.waitForTimeout(500);
      const resources = await page.evaluate(
        ({ kind, start }) => {
          const entries = [
            ...(kind === "cold"
              ? performance.getEntriesByType("navigation")
              : []),
            ...performance.getEntriesByType("resource"),
          ] as PerformanceResourceTiming[];
          return entries
            .filter((e) => e.startTime >= start)
            .map((e) => ({
              path: new URL(e.name).pathname,
              bytes: e.transferSize,
            }));
        },
        { kind, start },
      );
      const assets = resources
        .filter((r) => /\.(js|css)$/.test(r.path))
        .sort((a, b) => b.bytes - a.bytes);
      const bytes = (ext: string) =>
        assets
          .filter((a) => a.path.endsWith(ext))
          .reduce((n, a) => n + a.bytes, 0);
      readings.push({
        ...target,
        kind,
        readyMs,
        taskReadyMs,
        requestCount: requests.length,
        dataRequestCount: requests.filter((path) =>
          /^\/(rest\/v1|auth\/v1|api)\//.test(path),
        ).length,
        transferBytes: resources.reduce((sum, r) => sum + r.bytes, 0),
        javascriptBytes: bytes(".js"),
        stylesheetBytes: bytes(".css"),
        assets,
      });
      if (!measured) break;
    }
    let editorMs;
    if (target.route.startsWith("/coach/students/")) {
      phase = "editor";
      editorMs = await focusNote(page);
    }
    return { readings, editorMs, errors, responseErrors };
  } catch (reason) {
    const denied =
      responseErrors.some((s) => s === 401 || s === 403) ||
      (await page
        .getByText(
          /record unavailable|access denied|access required|not authorized/i,
        )
        .count()) ||
      new URL(page.url()).pathname.endsWith("/login");
    const failure = denied
      ? "denied"
      : reason instanceof Error && reason.name === "TimeoutError"
        ? "timeout"
        : "error";
    return { readings, errors, responseErrors, failure, phase };
  }
}
