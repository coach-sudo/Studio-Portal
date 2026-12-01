import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts } from "pdf-lib";

const widths = [320, 375, 390, 428, 768, 1024, 1280, 1440];
const portrait = "/synthetic-performer-headshot.jpg";
const portraitFile = fileURLToPath(
  new URL("./performer-headshot.jpg", import.meta.url),
);
const resume = "/synthetic-performer-resume.pdf";
const voice = "/synthetic-voice-sample.wav";
const actorName = "Maya Carter";
const biography =
  "Maya Carter is a stage and screen actor drawn to intimate, character-led stories. She trained in scene study and voice at the Rehearsal Studio and has performed in new-work readings and small ensemble productions. Her current work explores the space between restraint and impulse.";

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
          contentType: "image/jpeg",
          path: portraitFile,
        });
      return route.continue();
    });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await page.setViewportSize({ width, height: width <= 428 ? 790 : 900 });
    await page.addInitScript(
      ({ origin, image, name, biography }) => {
        if (location.origin !== origin) return;
        const snapshot = {
          actorProfiles: [
            {
              id: "synthetic-actor",
              studentId: "student-maya",
              slug: "synthetic-actor",
              displayName: name,
              bio: biography,
              draftContent: {
                headline: "Stage & screen actor",
                credits:
                  "The Seagull — Nina · Rehearsal Studio\nThe Quiet Room — June · Studio Lab",
              },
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
              mimeType: "image/jpeg",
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
      {
        origin: baseURL,
        image: portrait,
        name:
          width === 320
            ? "Maya Carter — Stage and Screen Portfolio"
            : actorName,
        biography,
      },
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
    if ([390, 768, 1440].includes(width)) {
      await page.screenshot({
        path: info.outputPath(`builder-biography-${width}.png`),
        animations: "disabled",
      });
      await builder.getByRole("button", { name: "All sections" }).click();
      await builder.getByRole("button", { name: /^Media & résumé/ }).click();
      await page.screenshot({
        path: info.outputPath(`builder-media-${width}.png`),
        animations: "disabled",
      });
      await builder.getByRole("button", { name: "All sections" }).click();
      await builder.getByRole("button", { name: /^Biography/ }).click();
    }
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
      standalone
        .getByText(
          width === 320
            ? "Maya Carter — Stage and Screen Portfolio"
            : actorName,
          { exact: true },
        )
        .first(),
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
    route.fulfill({ contentType: "image/jpeg", path: portraitFile }),
  );
  const pdf = await PDFDocument.create();
  const cv = pdf.addPage([420, 530]);
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  cv.drawText("Maya Carter", { x: 42, y: 464, font, size: 34 });
  cv.drawText("Actor | Stage and screen", { x: 43, y: 433, font, size: 14 });
  cv.drawText("The Seagull  /  Nina\nThe Quiet Room  /  June", {
    x: 43,
    y: 377,
    font,
    size: 15,
    lineHeight: 25,
  });
  const resumeFile = Buffer.from(await pdf.save());
  await page.route(`**${resume}`, (route) =>
    route.fulfill({ contentType: "application/pdf", body: resumeFile }),
  );
  const sample = Buffer.alloc(16044);
  sample.write("RIFF", 0);
  sample.writeUInt32LE(sample.length - 8, 4);
  sample.write("WAVEfmt ", 8);
  sample.writeUInt32LE(16, 16);
  sample.writeUInt16LE(1, 20);
  sample.writeUInt16LE(1, 22);
  sample.writeUInt32LE(8000, 24);
  sample.writeUInt32LE(16000, 28);
  sample.writeUInt16LE(2, 32);
  sample.writeUInt16LE(16, 34);
  sample.write("data", 36);
  sample.writeUInt32LE(sample.length - 44, 40);
  await page.route(`**${voice}`, (route) =>
    route.fulfill({ contentType: "audio/wav", body: sample }),
  );
  await page.addInitScript(
    ({ name, image, biography, resume, voice }) => {
      localStorage.setItem(
        "stage-story-studio-core-v2",
        JSON.stringify({
          actorProfiles: [
            {
              id: "synthetic-published",
              studentId: "student-maya",
              slug: "synthetic-published",
              displayName: name,
              bio: biography,
              status: "published",
              draftStatus: "draft",
              draftContent: {
                profileLabel: "Stage & screen actor",
                primaryHeadshotMaterialId: "public-portrait",
                credits:
                  "The Seagull — Nina · Rehearsal Studio\nThe Quiet Room — June · Studio Lab\nSummer Rooms — Ensemble · New Works Reading",
                skills:
                  "Contemporary performance · Stage movement · Voice and text",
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
              role: "actor_material",
              mediaKind: "image",
              mimeType: "image/jpeg",
              approvalStatus: "approved",
              publicEmbed: true,
              status: "active",
              externalUrl: image,
            },
            {
              id: "public-resume",
              studentId: "student-maya",
              title: "Maya Carter — résumé",
              category: "Résumé",
              role: "actor_material",
              mediaKind: "document",
              mimeType: "application/pdf",
              approvalStatus: "approved",
              publicEmbed: true,
              status: "active",
              externalUrl: resume,
            },
            {
              id: "public-voice",
              studentId: "student-maya",
              title: "Voice sample",
              category: "Voice & text",
              role: "actor_material",
              mediaKind: "audio",
              mimeType: "audio/wav",
              approvalStatus: "approved",
              publicEmbed: true,
              status: "active",
              externalUrl: voice,
            },
          ],
        }),
      );
    },
    {
      name: actorName,
      image: baseURL + portrait,
      biography,
      resume: baseURL + resume,
      voice: baseURL + voice,
    },
  );
  await page.goto("/actors/synthetic-published");
  await expect(
    page.getByRole("heading", { name: actorName, exact: true }),
  ).toBeVisible({ timeout: 10000 });
  await expect(
    page.getByRole("img", { name: `${actorName} headshot` }),
  ).toBeVisible();
  await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "View or download résumé" }),
  ).toBeVisible();
  const resumePreview = page.getByText("Preview résumé", { exact: true });
  const resumeFrame = page.locator("iframe[title$='résumé preview']");
  await expect(resumeFrame).toBeHidden();
  await resumePreview.click();
  await expect(resumeFrame).toBeVisible();
  await resumePreview.click();
  await expect(page.locator('audio[aria-label="Voice sample"]')).toHaveCount(1);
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
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/coach/actor-pages");
  await expect(
    page.getByRole("heading", { name: "Publishing workflow" }),
  ).toBeVisible({ timeout: 15000 });
  const record = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: actorName }) });
  await expect(record.getByText("published", { exact: true })).toBeVisible();
  await expect(record.locator(".actor-publishing-identity img")).toBeVisible();
  await expect(
    record.getByText("Draft in progress", { exact: true }),
  ).toBeVisible();
  await expect(
    record.getByRole("link", { name: "View live page" }),
  ).toHaveAttribute("href", "/actors/synthetic-published");
  await expect(
    record.getByRole("link", { name: "Open actor workspace" }),
  ).toHaveAttribute("href", "/coach/students/student-maya/actor-page");
  await record.getByText("More actions", { exact: true }).click();
  await expect(record.getByRole("button", { name: "Unpublish" })).toBeVisible();
  await record.getByText("More actions", { exact: true }).click();
  if (info.project.name === "v2-chromium") {
    await page.screenshot({
      path: info.outputPath("actor-publishing-390.png"),
      fullPage: true,
    });
  }
});
