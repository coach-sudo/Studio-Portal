import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import type { StudioSnapshot } from "../../src/domain/model";

const now = new Date("2026-11-26T17:00:00Z");
const widths = [1440, 768, 390];
const headshot = "/synthetic-performer-headshot.jpg";
const headshotFile = fileURLToPath(
  new URL("./performer-headshot.jpg", import.meta.url),
);

test.use({ serviceWorkers: "block" });

async function seedDashboard(page: Page, baseURL: string) {
  await page.route(
    (url) => url.origin !== baseURL,
    (route) => route.abort(),
  );
  await page.route(`**${headshot}`, (route) =>
    route.fulfill({ path: headshotFile, contentType: "image/jpeg" }),
  );
  await page.clock.setFixedTime(now);
  await page.goto("/coach/today");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible({ timeout: 10000 });
  const data: StudioSnapshot = await page.evaluate(async () => {
    const path = "/src/data/demo.ts";
    return structuredClone(
      (await import(/* @vite-ignore */ path)).demoSnapshot,
    );
  });
  const maya = data.students.find((item) => item.id === "student-maya")!;
  const sarah = data.students.find((item) => item.id === "student-sarah")!;
  maya.profilePhotoUrl = headshot;
  data.displayName = "Candidate Coach";
  data.settings.coachName = "Candidate Coach";
  data.settings.studioName = "Rehearsal Studio";
  maya.guardianEmail = sarah.guardianEmail;
  maya.guardianName = sarah.guardianName;
  data.students = [maya, sarah];
  const template = data.lessons[0];
  data.lessons = [
    {
      ...template,
      id: "scene-study-dashboard",
      studentId: maya.id,
      topic: "Scene study",
      status: "scheduled",
      startsAt: "2026-11-26T20:00:00Z",
      endsAt: "2026-11-26T21:00:00Z",
      offeringId: undefined,
      joinUrl: undefined,
      locationLabel: "Studio",
      preparation: { planned: true, setupReady: true, materialsReady: false },
    },
    {
      ...template,
      id: "monologue-dashboard",
      studentId: sarah.id,
      topic: "Monologue rehearsal",
      status: "scheduled",
      startsAt: "2026-11-26T22:00:00Z",
      endsAt: "2026-11-26T23:00:00Z",
      offeringId: undefined,
      joinUrl: undefined,
      locationLabel: "Online",
    },
    {
      ...template,
      id: "voice-dashboard",
      studentId: sarah.id,
      topic: "Voice and text",
      status: "completed",
      startsAt: "2026-11-26T15:00:00Z",
      endsAt: "2026-11-26T16:00:00Z",
      locationLabel: "Studio 2",
    },
    ...[25, 24, 23, 22].map((day) => ({
      ...template,
      id: `review-${day}`,
      studentId: maya.id,
      topic: `Coach follow-up ${day}`,
      status: "completed" as const,
      startsAt: `2026-11-${day}T20:00:00Z`,
      endsAt: `2026-11-${day}T21:00:00Z`,
    })),
  ];
  data.notes = [
    {
      id: "feedback-dashboard",
      studentId: maya.id,
      lessonId: "scene-study-dashboard",
      title: "Adjusting the stakes",
      body: "Let the silence land before the first line. When you listen for the change in your scene partner, the decision to stay becomes much clearer.",
      status: "published",
      version: 1,
      updatedAt: now.toISOString(),
    },
  ];
  data.assignments = [
    {
      id: "practice-dashboard",
      studentId: maya.id,
      title: "Run the scene",
      details:
        "Run the last page twice, each time with a different objective. Mark the beat where your partner changes your mind.",
      dueAt: "2026-11-27T22:00:00Z",
      status: "assigned",
      helpRequested: false,
      version: 1,
      updatedAt: now.toISOString(),
    },
    {
      id: "selftape-dashboard",
      studentId: maya.id,
      title: "Record a second self-tape",
      details:
        "Try the new opening and keep the framing the same in both takes.",
      status: "in_progress",
      helpRequested: false,
      version: 1,
      updatedAt: now.toISOString(),
    },
    {
      id: "restricted-dashboard",
      studentId: sarah.id,
      title: "Restricted assignment",
      details: "Private fixture.",
      status: "assigned",
      helpRequested: false,
      version: 1,
      updatedAt: now.toISOString(),
    },
  ];
  const contact = data.linkedContacts[0];
  data.linkedContacts = data.students.map((student) => ({
    ...contact,
    id: `guardian-${student.id}`,
    email: student.guardianEmail!,
    studentId: student.id,
    canViewSchedule: true,
    canViewWork: student.id === maya.id,
    canViewFinance: student.id === maya.id,
  }));
  data.integrationImports = [];
  data.materials = [
    ...data.materials,
    {
      id: "warmup-dashboard",
      studentId: maya.id,
      title: "Vocal warm-up for rehearsal",
      instructions: "Listen through once before rehearsing the opening beat.",
      category: "Audio",
      role: "library",
      status: "active",
      approvalStatus: "not_public",
      mediaKind: "audio",
      version: 1,
      updatedAt: now.toISOString(),
    },
  ];
  data.bookings = [];
  data.actorProfiles = [];
  await page.evaluate((snapshot) => {
    localStorage.setItem(
      "stage-story-studio-core-v2",
      JSON.stringify(snapshot),
    );
    sessionStorage.setItem(
      "fixture-guardian-permissions",
      JSON.stringify(snapshot.linkedContacts),
    );
  }, data);
}

test("Coach dashboard keeps three regions and exact lesson actions at each width", async ({
  page,
  baseURL,
}, info) => {
  await seedDashboard(page, baseURL!);
  await page.goto("/coach/today");
  const dashboard = page.locator(".today-dashboard");
  await expect(dashboard).toBeVisible({ timeout: 15_000 });
  const priority = dashboard.locator(":scope > section:last-child");
  for (const width of widths) {
    await page.setViewportSize({ width, height: 980 });
    await expect(dashboard.locator(":scope > section")).toHaveCount(3);
    await expect(priority.locator(".dashboard-attention > li")).toHaveCount(3);
    await expect(
      dashboard.getByRole("heading", { name: "Scene study", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Monologue rehearsal", { exact: true }),
    ).toBeVisible();
    const preparation = dashboard.getByRole("checkbox", { name: "Materials" });
    await expect(preparation).toBeVisible();
    expect(
      await preparation.evaluate((checkbox) => {
        const label = checkbox.closest("label");
        const text = label?.querySelector("span");
        if (!text) return false;
        const range = document.createRange();
        range.selectNodeContents(text);
        return range.getClientRects().length === 1;
      }),
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (info.project.name === "v2-chromium") {
      await page.screenshot({
        path: info.outputPath(`coach-${width}.png`),
        animations: "disabled",
        fullPage: true,
      });
    }
  }
  await priority.getByText("All studio queues", { exact: true }).click();
  await expect(
    priority.getByRole("heading", { name: "Notes due within 48 hours" }),
  ).toBeVisible();
  await expect(
    priority.getByText("Coach follow-up 25", { exact: false }).last(),
  ).toBeVisible();
  await dashboard
    .getByRole("button", { name: "Open lesson workspace", exact: true })
    .click();
  await expect(page).toHaveURL(/\/lessons\/scene-study-dashboard/);
  await page.goto("/coach/today");
  await page.getByRole("link", { name: "New booking", exact: true }).click();
  await expect(
    page.getByRole("dialog", { name: "Create a booking" }),
  ).toBeVisible();
});

test("Student dashboard keeps lesson, practice and published feedback distinct at each width", async ({
  page,
  baseURL,
}, info) => {
  await seedDashboard(page, baseURL!);
  await page.goto("/portal?student=student-maya");
  for (const width of widths) {
    await page.setViewportSize({ width, height: 980 });
    await expect(
      page.getByRole("heading", { name: "Scene study", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Your practice", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Run the scene", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Adjusting the stakes", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Restricted assignment", { exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (info.project.name === "v2-chromium") {
      await page.screenshot({
        path: info.outputPath(`student-${width}.png`),
        animations: "disabled",
        fullPage: true,
      });
    }
  }
  await page.getByRole("button", { name: "View lesson", exact: true }).click();
  await expect(page).toHaveURL(
    /\/portal\/lessons\/scene-study-dashboard\?student=student-maya/,
  );
});

test("Family Hub combines authorized schedules while keeping work and payments learner-specific", async ({
  page,
  baseURL,
}, info) => {
  await seedDashboard(page, baseURL!);
  const html = await (
    await page.request.get(baseURL + "/e2e/workspace-preview.html")
  ).text();
  await page.route("**/portal**", (route) =>
    route.request().isNavigationRequest()
      ? route.fulfill({ status: 200, contentType: "text/html", body: html })
      : route.fallback(),
  );
  await page.goto("/portal?household=all&student=student-sarah");
  const filter = page.getByRole("navigation", { name: "Household learners" });
  for (const width of widths) {
    await page.setViewportSize({ width, height: 980 });
    await expect(
      page.getByRole("heading", { name: "Family Hub", exact: true }),
    ).toBeVisible();
    await expect(
      filter.getByRole("link", { name: "All students", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Scene study", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Monologue rehearsal", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Run the scene", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Restricted assignment", { exact: true }),
    ).toHaveCount(0);
    const payments = page
      .locator(".dashboard-family-links")
      .getByRole("link", { name: "Payments", exact: true });
    await expect(payments).toHaveCount(1);
    await expect(payments).toHaveAttribute(
      "href",
      "/portal/payments?student=student-maya",
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (info.project.name === "v2-chromium") {
      await page.screenshot({
        path: info.outputPath(`household-${width}.png`),
        animations: "disabled",
        fullPage: true,
      });
    }
  }
  await filter.getByRole("link", { name: /Sarah/ }).click();
  await expect(
    page.getByRole("heading", { name: "Upcoming lessons" }),
  ).toBeVisible();
  await expect(
    page.getByText("Monologue rehearsal", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Scene study", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("Restricted assignment", { exact: true }),
  ).toHaveCount(0);
});
