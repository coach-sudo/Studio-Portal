import { expect, test } from "@playwright/test";
import { demoSnapshot } from "../../src/data/demo";

test.use({ reducedMotion: "reduce" });

const widths = [320, 360, 375, 390, 412, 768, 1440];
const portrait =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#345b4e"/></svg>',
  );

for (const [name, photo] of [
  ["Morgan Reed · Release F Preview", undefined],
  ["Alexandria-Margaret Montgomery de la Cruz", portrait],
  ["Jo", "/missing-profile-preview.png"],
] as const) {
  test(`record identity stays readable for ${name}`, async ({
    page,
    context,
    baseURL,
  }, info) => {
    const email = "morgan.reed.long-rehearsal-profile@example.test";
    const studentId = "student-maya";
    const snapshot = structuredClone(demoSnapshot);
    const student = snapshot.students.find((row) => row.id === studentId)!;
    Object.assign(student, { fullName: name, email, profilePhotoUrl: photo });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (!url.startsWith(baseURL + "/")) return route.abort();
      if (url.endsWith("/missing-profile-preview.png"))
        return route.fulfill({ status: 404 });
      return route.continue();
    });
    await context.addInitScript((value) => {
      localStorage.setItem("stage-story-studio-core-v2", JSON.stringify(value));
    }, snapshot);
    await page.setViewportSize({ width: 320, height: 900 });
    const record = "/coach/students/" + studentId;
    await page.goto(record);
    const header = page.locator(".student-record-header");
    const identity = header.locator(".student-record-identity");
    const nameHeading = header.getByRole("heading", { name, exact: true });
    await expect(nameHeading).toBeVisible();
    await expect(identity.getByText(email, { exact: false })).toBeVisible();
    await expect(identity.locator("img")).toHaveCount(
      photo === portrait ? 1 : 0,
    );
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await nameHeading.evaluate((heading) => {
        const identity = heading.closest(".student-record-identity")!;
        const actions =
          identity.parentElement!.querySelector(".record-actions")!;
        const details = heading.parentElement!.querySelector("p")!;
        return {
          identityWidth: identity.getBoundingClientRect().width,
          nameWidth: heading.getBoundingClientRect().width,
          nameLines:
            heading.getBoundingClientRect().height /
            parseFloat(getComputedStyle(heading).lineHeight),
          detailsLines:
            details.getBoundingClientRect().height /
            parseFloat(getComputedStyle(details).lineHeight),
          actionHeight: actions.getBoundingClientRect().height,
        };
      });

      if (
        name.startsWith("Morgan") &&
        [320, 390, 768, 1440].includes(width) &&
        info.project.name === "v2-chromium"
      ) {
        await page.screenshot({
          path: info.outputPath(`profile-${width}.png`),
          animations: "disabled",
        });
      }
      await test.step(`${width} CSS px`, async () => {
        expect(layout.nameWidth).toBeGreaterThan(layout.identityWidth * 0.65);
        expect(layout.nameLines).toBeLessThanOrEqual(4);
        expect(layout.detailsLines).toBeLessThanOrEqual(3);
        if (width <= 412) expect(layout.actionHeight).toBeLessThan(160);
      });
    }
    await page.setViewportSize({ width: 320, height: 900 });
    const tabs = page.getByRole("navigation", { name: name + " sections" });
    await expect(
      tabs.getByRole("link", { name: "Overview", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await tabs.getByRole("link", { name: "Account", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(record + "/account"));
    await page.reload();
    await expect(nameHeading).toBeVisible();
    await expect(
      tabs.getByRole("link", { name: "Account", exact: true }),
    ).toHaveAttribute("aria-current", "page");
  });
}
