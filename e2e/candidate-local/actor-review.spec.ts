import { expect, test } from "@playwright/test";
import { ids, installFixture } from "./fixture";

test("a long draft can be approved without moving the reviewed public revision", async ({
  page,
  context,
}) => {
  const state = await installFixture(context, "coach");
  const profile = {
    id: "70000000-0000-4000-8000-000000000039",
    student_id: ids.student,
    slug: "synthetic-review",
    display_name: "Synthetic Performer",
    bio: "An acting biography with credits and training. ".repeat(55),
    status: "published",
    draft_status: "review_requested",
    published_revision_id: "70000000-0000-4000-8000-000000000040",
    updated_at: "2026-11-26T18:00:00Z",
    version: 3,
  };
  state.actorProfiles.push(profile);
  const commands: unknown[] = [];
  await context.route("**/api/v2/actor-pages", async (route) => {
    const body = route.request().postDataJSON();
    commands.push(body);
    expect(body).toMatchObject({
      command: "review",
      entityId: profile.id,
      expectedVersion: 3,
      payload: { status: "approved" },
    });
    profile.version++;
    profile.draft_status = "approved";
    await route.fulfill({ json: { resource: profile } });
  });
  await page.goto("/coach/actor-pages");
  const row = page
    .getByRole("listitem")
    .filter({ hasText: profile.display_name });
  await row.getByRole("button", { name: "Review draft" }).click();
  const dialog = page.getByRole("dialog", { name: "Approve draft" });
  const confirm = dialog.getByRole("button", { name: "Confirm approval" });
  await expect(confirm).toBeInViewport();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText("Draft: approved");
  expect(commands).toHaveLength(1);
  await page.reload();
  await expect(
    row.getByRole("button", { name: "Review & publish" }),
  ).toBeVisible();
  await expect(
    row.getByRole("link", { name: "View live page" }),
  ).toHaveAttribute("href", "/actors/synthetic-review");
  expect(profile.published_revision_id).toBe(
    "70000000-0000-4000-8000-000000000040",
  );
});
