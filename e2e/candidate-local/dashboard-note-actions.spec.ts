import { expect, test } from "@playwright/test";
import { ids, installFixture } from "./fixture";

const noteId = "70000000-0000-4000-8000-000000000095";
const recoveryId = "70000000-0000-4000-8000-000000000096";
const recoveredId = "70000000-0000-4000-8000-000000000097";
const variants = [
  { label: "Write notes", status: null, recovery: false },
  { label: "Continue draft", status: "draft", recovery: false },
  { label: "Continue draft", status: null, recovery: true },
  { label: "Continue editing", status: "published", recovery: true },
  { label: "View notes", status: "published", recovery: false },
] as const;

for (const variant of variants) {
  test(`${variant.label} opens its exact lesson note (${variant.status ?? "new"})`, async ({
    page,
    context,
  }) => {
    const state = await installFixture(context, "coach");
    state.notes.push({
      id: recoveryId,
      student_id: ids.student,
      lesson_id: recoveryId,
      title: "Unrelated lesson",
      body: "Unrelated note",
      status: "published",
      updated_at: "2026-11-26T18:00:00Z",
      version: 1,
    });
    if (variant.status) {
      state.notes.push({
        id: noteId,
        student_id: ids.student,
        lesson_id: ids.lesson,
        title: "Exact note record",
        body: "Exact note text",
        status: variant.status,
        updated_at: "2026-11-26T18:00:00Z",
        version: 1,
      });
    }
    await context.route(
      "**/rest/v1/rpc/manage_lesson_note_recovery",
      (route) => {
        const headers = {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
        };
        if (route.request().method() === "OPTIONS")
          return route.fulfill({ json: null, headers });
        const payload = route.request().postDataJSON();
        expect(payload).toMatchObject({
          p_action: "read",
          p_student_id: ids.student,
          p_note_id: variant.status ? noteId : null,
          p_launch_lesson_id: variant.status ? null : ids.lesson,
        });
        return route.fulfill({
          headers,
          json: variant.recovery
            ? {
                id: recoveryId,
                workingNoteId: variant.status ? noteId : recoveredId,
                baseVersion: variant.status ? 1 : 0,
                version: 1,
                lessonId: ids.lesson,
                title: "Recovered exact note",
                body: "Recovered exact text",
                bodyHtml: "<p>Recovered exact text</p>",
                committed: false,
              }
            : null,
        });
      },
    );
    await page.goto("/coach/today");
    const target = page
      .locator(".today-featured-actions")
      .getByRole("button", { name: variant.label, exact: true });
    await expect(target).toBeVisible();
    if (variant.label === "View notes") {
      await context.route("**/rest/v1/rpc/studio_record_target", (route) =>
        route.fulfill({
          json: { kind: "note", id: noteId, studentId: ids.student },
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers": "*",
          },
        }),
      );
      await target.click();
      await expect(page).toHaveURL(new RegExp(`/notes\\?note=${noteId}$`));
      await expect(
        page.getByRole("dialog").getByText("Exact note record"),
      ).toBeVisible();
      await expect(
        page.getByRole("dialog").getByText("Unrelated note"),
      ).toHaveCount(0);
      const dialog = page.getByRole("dialog");
      await dialog
        .locator(".form-actions")
        .getByRole("button", { name: "Close", exact: true })
        .click();
      await expect(dialog).toHaveCount(0);
      await expect(page).not.toHaveURL(/\bnote=/);
      const lesson = page
        .locator(".lesson-note-index button")
        .filter({ hasText: "Candidate scene study" });
      for (const dismiss of [
        () => dialog.locator("header > button[aria-label=Close]").click(),
        () => page.keyboard.press("Escape"),
        () =>
          page.locator(".dialog-backdrop").click({ position: { x: 4, y: 4 } }),
      ]) {
        await lesson.click();
        await expect(dialog.getByText("Exact note record")).toBeVisible();
        await dismiss();
        await expect(dialog).toHaveCount(0);
        await expect(lesson).toBeFocused();
        await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
      }
      return;
    }
    await target.click();
    await expect(page).toHaveURL(
      new RegExp(`/coach/students/${ids.student}/lessons/${ids.lesson}$`),
    );
    const editor = page.getByRole("dialog", {
      name: variant.status ? "Edit note" : "New note",
    });
    const title = editor.getByRole("textbox", { name: "Title" });
    await expect(title).toBeEditable();
    await expect(title).toHaveValue(
      variant.recovery
        ? "Recovered exact note"
        : variant.status
          ? "Exact note record"
          : "Lesson note",
    );
    expect(state.commands).not.toContain("create");
  });
}

test("an authorization failure never offers to create a duplicate", async ({
  page,
  context,
}) => {
  const state = await installFixture(context, "coach");
  await context.route("**/rest/v1/rpc/manage_lesson_note_recovery", (route) =>
    route.fulfill({
      status: 403,
      json: { message: "Forbidden", code: "42501" },
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      },
    }),
  );
  await page.goto("/coach/today");
  const controls = page.locator(".today-featured-actions");
  await expect(
    controls.getByRole("button", { name: "Retry loading notes" }),
  ).toBeVisible();
  await expect(
    controls.getByRole("button", { name: "Write notes" }),
  ).toHaveCount(0);
  await expect(
    controls.getByRole("button", { name: "Open lesson workspace" }),
  ).toBeVisible();
  expect(state.commands).not.toContain("create");
});
