import { expect, test } from "@playwright/test";

const widths = [320, 375, 390, 428, 768, 1024, 1280, 1440];
const portrait = "/synthetic-actor-portrait.svg";
const actorName = "Synthetic rehearsal portfolio";
const portraitBody =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 600"><rect width="480" height="600" fill="#dac9ae"/><circle cx="240" cy="230" r="100" fill="#6f5147"/><path d="M60 600V510a180 180 0 1 1 360 0v90" fill="#264a40"/></svg>';

for (const width of widths) {
  test(`private Actor Preview fits and returns to editing at ${width}px`, async ({
    page,
    context,
    baseURL,
  }, info) => {
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === portrait)
        return route.fulfill({
          contentType: "image/svg+xml",
          body: portraitBody,
        });
      return route.continue();
    });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await page.setViewportSize({ width, height: width <= 428 ? 790 : 900 });
    await page.addInitScript(
      ({ origin, image, name }) => {
        if (location.origin !== origin) return;
        const snapshot = {
          actorProfiles: [
            {
              id: "synthetic-actor",
              studentId: "student-maya",
              slug: "synthetic-actor",
              displayName: name,
              bio: "Synthetic biography for a private draft. ".repeat(36),
              status: "draft",
              updatedAt: "2026-11-23T12:00:00Z",
              version: 1,
            },
          ],
          materials: [
            {
              id: "synthetic-headshot",
              studentId: "student-maya",
              role: "actor_material",
              title: "Synthetic portrait",
              category: "Headshot",
              mediaKind: "image",
              mimeType: "image/svg+xml",
              approvalStatus: "approved",
              publicEmbed: true,
              status: "active",
              externalUrl: origin + image,
              updatedAt: "2026-11-23T12:00:00Z",
              version: 1,
            },
          ],
        };
        localStorage.setItem(
          "stage-story-studio-core-v2",
          JSON.stringify(snapshot),
        );
      },
      { origin: baseURL, image: portrait, name: actorName },
    );
    await page.goto("/portal/actor-page?student=student-maya");
    const edit = page.getByRole("button", { name: "Edit", exact: true });
    await edit.press("Enter");
    const builder = page.getByRole("dialog", { name: "My Actor Page" });
    const mobile = width <= 850;
    if ([390, 768, 1440].includes(width)) {
      await page.screenshot({
        path: info.outputPath(`builder-build-${width}.png`),
        animations: "disabled",
      });
    }
    await builder.getByRole("button", { name: /^Biography/ }).click();
    const bio = builder.getByRole("textbox", { name: "Bio", exact: true });
    await bio.fill("Unsent draft text must survive preview.");
    const toggle = builder.getByRole("button", {
      name: "Mobile preview",
      exact: true,
    });
    await builder.getByRole("button", { name: "Preview", exact: true }).click();
    if (!mobile) await toggle.click();

    const preview = builder.locator(".actor-builder-preview");
    const layout = builder.locator(".actor-builder-layout");
    const photo = preview.locator(".actor-headshot");
    await expect(photo).toBeVisible();
    await expect(preview.getByText(/Private preview/)).toBeVisible();
    await photo.evaluate((image: HTMLImageElement) => image.decode());
    if (mobile) {
      expect
        .soft(await layout.evaluate((element) => element.scrollTop))
        .toBe(0);
      await layout.evaluate((element) => {
        element.scrollTop = 0;
      });
    }
    if ([320, 390, 768, 1440].includes(width)) {
      await page.screenshot({
        path: info.outputPath(`builder-preview-${width}.png`),
        animations: "disabled",
      });
    }
    const bounds = await preview.evaluate((element) => {
      const frame = element.getBoundingClientRect();
      const photo = element
        .querySelector(".actor-headshot")!
        .getBoundingClientRect();
      return {
        fits: photo.left >= frame.left - 1 && photo.right <= frame.right + 1,
        contained: photo.height <= innerHeight * 0.38 + 1,
        nestedScroll:
          element.scrollHeight > element.clientHeight + 1 &&
          ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
      };
    });
    expect.soft(bounds.fits).toBe(true);
    if (mobile) {
      const titleFits = await preview.locator("h1").evaluate((title) => {
        const rect = title.getBoundingClientRect();
        return (
          title.scrollWidth <= title.clientWidth + 1 && rect.right <= innerWidth
        );
      });
      expect.soft(titleFits).toBe(true);
      await expect.soft(toggle).toBeHidden();
      expect.soft(bounds.contained).toBe(true);
      expect.soft(bounds.nestedScroll).toBe(false);
      await layout.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      const back = builder.getByRole("button", {
        name: "Build",
        exact: true,
      });
      await expect(back).toBeInViewport();
      await back.click();
    } else {
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      await expect(builder.locator(".actor-builder-viewport")).toHaveClass(
        /mobile/,
      );
    }
    await builder.getByRole("button", { name: "Review", exact: true }).click();
    await expect(
      builder.getByRole("heading", { name: "Review your Actor Page" }),
    ).toBeVisible();
    await expect(
      builder
        .getByRole("region", { name: "Review your Actor Page" })
        .getByText("Unsent draft text must survive preview.", {
          exact: true,
        }),
    ).toBeVisible();
    if ([390, 768, 1440].includes(width)) {
      await page.screenshot({
        path: info.outputPath(`builder-review-${width}.png`),
        animations: "disabled",
      });
    }
    await builder.getByRole("button", { name: "Build", exact: true }).click();
    await expect(bio).toHaveValue("Unsent draft text must survive preview.");
    const close = builder.getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeInViewport();
    page.once("dialog", (dialog) => dialog.accept());
    await close.click();
    await expect(builder).toBeHidden();
    await expect(edit).toBeFocused();

    await page
      .getByRole("button", { name: "Preview draft", exact: true })
      .click();
    const standalone = page.getByRole("dialog", {
      name: "Private actor-page preview",
    });
    await expect(
      standalone.getByText(actorName, { exact: true }).first(),
    ).toBeVisible();
    const standalonePhoto = standalone.locator(".actor-headshot");
    await expect(standalonePhoto).toBeVisible();
    if (mobile)
      expect
        .soft((await standalonePhoto.boundingBox())!.height)
        .toBeLessThanOrEqual(page.viewportSize()!.height * 0.38 + 1);
    await standalone
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await expect(standalone).toBeHidden();
  });
}

test("public portfolio displays approved sections and links at phone, tablet and desktop widths", async ({
  page,
  baseURL,
}, info) => {
  await page.route(
    (url) => url.origin !== baseURL,
    (route) => route.abort(),
  );
  await page.route(`**${portrait}`, (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: portraitBody }),
  );
  await page.addInitScript(
    ({ name, image }) => {
      localStorage.setItem(
        "stage-story-studio-core-v2",
        JSON.stringify({
          actorProfiles: [
            {
              id: "synthetic-published",
              studentId: "student-maya",
              slug: "synthetic-published",
              displayName: name,
              bio: "An actor developing work for stage and screen.",
              status: "published",
              draftContent: {
                profileLabel: "Actor and performer",
                credits: "Scene Study Workshop\nVoice and Text Lab",
                contactEmail: "private@example.test",
                showEmail: false,
                presentation: {
                  version: 1,
                  layout: "classic",
                  sections: [
                    "biography",
                    "credits",
                    "headshots",
                    "skills",
                    "media",
                  ],
                },
              },
            },
          ],
          materials: [
            {
              id: "public-portrait",
              studentId: "student-maya",
              title: "Synthetic headshot",
              category: "Headshot",
              mediaKind: "image",
              mimeType: "image/svg+xml",
              approvalStatus: "approved",
              publicEmbed: true,
              status: "active",
              externalUrl: image,
            },
          ],
        }),
      );
    },
    { name: actorName, image: baseURL + portrait },
  );
  await page.goto("/actors/synthetic-published");
  await expect(
    page.getByRole("heading", { name: actorName, exact: true }),
  ).toBeVisible({ timeout: 10000 });
  await expect(
    page.getByRole("img", { name: `${actorName} headshot` }),
  ).toBeVisible();
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  const contents = page.getByRole("navigation", { name: "Portfolio sections" });
  await expect(contents.getByRole("link", { name: "Biography" })).toBeVisible();
  await contents.getByRole("link", { name: "Résumé & credits" }).click();
  await expect(page).toHaveURL(/#portfolio-credits$/);
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    if (info.project.name === "v2-chromium")
      await page.screenshot({
        path: info.outputPath(`portfolio-${width}.png`),
        fullPage: true,
        animations: "disabled",
      });
  }
});
