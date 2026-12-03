import { expect, test } from "@playwright/test";
import { ids, installFixture } from "./fixture";

test("a clock ahead of the server cannot trap access in a token refresh loop", async ({
  page,
  context,
}) => {
  await installFixture(context, "coach", { resumeSession: true });
  const path = `/coach/students/${ids.student}/work?view=notes`;
  await page.goto(path);
  await expect(
    page.getByRole("heading", { name: "Coach notes" }),
  ).toBeVisible();
  await page.clock.install({ time: new Date(Date.now() + 2 * 60 * 60 * 1000) });
  const refresh = page.waitForResponse((response) =>
    response.url().includes("/auth/v1/token?grant_type=refresh_token"),
  );
  await page.goto("/coach/today");
  expect((await refresh).ok()).toBe(true);
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Verifying secure access…")).toHaveCount(0);
});

test("same-origin user-agent reload, tab switches and refresh preserve the exact coach route", async ({
  page,
  context,
  browserName,
}) => {
  await installFixture(context, "coach", { resumeSession: true });
  const path = `/coach/students/${ids.student}/work?view=notes&q=audition`;
  const verify = async () => {
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
      path,
    );
    await expect(
      page.getByRole("heading", { name: "Coach notes" }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Search this student’s notes" }),
    ).toHaveValue("audition");
  };
  const desktop = await page.evaluate(() => navigator.userAgent);
  const cdp =
    browserName === "chromium" ? await context.newCDPSession(page) : null;
  const mobile =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
  await cdp?.send("Network.setUserAgentOverride", { userAgent: mobile });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await verify();
  if (cdp) expect(await page.evaluate(() => navigator.userAgent)).toBe(mobile);
  await cdp?.send("Network.setUserAgentOverride", { userAgent: desktop });
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.evaluate(() => {
    const key = "sb-127-auth-token";
    const session = JSON.parse(localStorage.getItem(key)!);
    session.expires_at = Math.floor(Date.now() / 1000) - 60;
    localStorage.setItem(key, JSON.stringify(session));
  });
  const refresh = page.waitForResponse((response) =>
    response.url().includes("/auth/v1/token?grant_type=refresh_token"),
  );
  await page.reload();
  expect((await refresh).ok()).toBe(true);
  await expect(
    page
      .getByRole("status", { name: "Opening the studio…" })
      .or(page.getByRole("heading", { name: "Coach notes" })),
  ).toBeVisible();
  await page.clock.resume();
  await verify();
  await cdp?.send("Network.setUserAgentOverride", { userAgent: mobile });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.reload();
  await verify();
  const otherTab = await context.newPage();
  await otherTab.goto(path);
  await expect(
    otherTab.getByRole("heading", { name: "Coach notes" }),
  ).toBeVisible();
  await page.bringToFront();
  await page.setViewportSize({ width: 390, height: 844 });
  await verify();
  await otherTab.close();
});

test("a temporary role lookup failure preserves the exact direct route and allows retry", async ({
  page,
  context,
}) => {
  await installFixture(context, "coach");
  const path = `/coach/students/${ids.student}/notes?q=audition`;
  let unavailable = true;
  await context.route("**/rest/v1/memberships?*", (route) =>
    unavailable
      ? route.fulfill({
          status: 502,
          headers: { "Access-Control-Allow-Origin": "*" },
          json: { message: "Synthetic service interruption" },
        })
      : route.fallback(),
  );
  await page.goto(path);
  const retry = page.getByRole("button", { name: "Retry access check" });
  await expect(retry).toBeVisible();
  await expect(page).toHaveURL(new RegExp(path.replace("?", "\\?") + "$"));
  await expect(page.getByRole("heading", { name: "Coach notes" })).toHaveCount(
    0,
  );
  unavailable = false;
  await retry.click();
  await expect(
    page.getByRole("heading", { name: "Coach notes" }),
  ).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Search this student’s notes" }),
  ).toHaveValue("audition");
});
