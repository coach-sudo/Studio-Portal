import { writeFile } from "node:fs/promises";
import { expect, test } from "./support/fixtures";
import { storageStatePath } from "./support/runtime";

import { routeTiming, type Target } from "./support/routeReadiness";

test("@perf @mobile measures cold representative routes", async ({
  browser,
  runtime,
}, testInfo) => {
  test.skip(!runtime.fixtureReady, `BLOCKED: ${runtime.blockedReason}`);
  test.setTimeout(180_000);
  const routes: Target[] = [
    { route: "/login", role: "public" },
    { route: "/book", role: "public" },
    { route: "/classes", role: "public" },
    { route: "/portal", role: "guardian" },
    { route: `/actors/${runtime.actorSlug}`, role: "public" },
    { route: "/portal", role: "student" },
    { route: `/portal/lessons/${runtime.ids?.lessonPending}`, role: "student" },
    { route: "/portal/inbox", role: "student" },
    { route: "/coach", role: "coach" },
    { route: `/coach/students/${runtime.ids?.student}`, role: "coach" },
  ];
  const results = [];

  for (const { route, role } of routes) {
    const context = await browser.newContext({
      baseURL: runtime.baseURL,
      bypassCSP: process.env.E2E_EPHEMERAL === "true",
      viewport: testInfo.project.use.viewport,
      isMobile: testInfo.project.use.isMobile,
      hasTouch: testInfo.project.use.hasTouch,
      deviceScaleFactor: testInfo.project.use.deviceScaleFactor,
      userAgent: testInfo.project.use.userAgent,
      serviceWorkers: "block",
      ...(role === "public" ? {} : { storageState: storageStatePath(role) }),
    });
    try {
      const page = await context.newPage();
      results.push({
        route,
        role,
        ...(await routeTiming(page, { route, role })),
      });
    } finally {
      await context.close();
    }
  }

  const samples = results.flatMap((r) =>
    r.readings.filter((x) => x.kind === "cold"),
  );
  const body = JSON.stringify(
    {
      method:
        "Fresh context to catalog action or empty result, otherwise first heading. Task readiness uses route-specific controls. Warm samples use same-context Back and normal caching. Editor time ends at focused, editable Note. Transfer sampled after fonts and 500 ms.",
      project: testInfo.project.name,
      samples,
      results,
    },
    null,
    2,
  );
  await writeFile(testInfo.outputPath("route-performance.json"), `${body}\n`);
  await testInfo.attach("route-performance", {
    body,
    contentType: "application/json",
  });
  expect(
    results
      .filter((r) => r.failure || r.errors.length)
      .map(({ route, role, failure, phase, errors }) => ({
        route,
        role,
        failure,
        phase,
        errors,
      })),
  ).toEqual([]);
});
