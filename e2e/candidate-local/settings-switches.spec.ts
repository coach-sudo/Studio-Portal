import { test, expect } from "@playwright/test";
import { installFixture } from "./fixture";

for (const [panel, labels, submit] of [
  ["workspace", ["Contact coach buttons", "Drive folder"], "Save workspace"],
  [
    "communications",
    [
      "Send automated email",
      "Notify me about new bookings",
      "Student confirmations",
      "Lesson reminders",
    ],
    "Save email automations",
  ],
] as const)
  test(
    panel + " switches retain edits through failure and save once on retry",
    async ({ page, context }) => {
      const settings: Record<string, unknown> = {};
      await installFixture(context, "coach", { settings });
      let release!: () => void;
      const blocked = new Promise<void>((resolve) => {
        release = resolve;
      });
      let count = 0;
      await page.route("**/api/v2/settings", async (r) => {
        const command = r.request().postDataJSON();
        if (command.command !== "update") return r.fallback();
        count++;
        if (count === 1) {
          await blocked;
          return r.fulfill({
            status: 503,
            json: {
              message: "Test save interrupted",
              code: "PROVIDER_UNAVAILABLE",
              retryable: true,
              correlationId: "settings-test",
            },
          });
        }
        Object.assign(settings, command.payload.settings);
        return r.fulfill({ json: { resource: { version: 2 } } });
      });
      const open = async () => {
        await page.goto("/coach/settings?panel=" + panel);
        if (panel === "communications")
          await page.getByText("Legacy email defaults and templates").click();
      };
      await open();
      const switches = labels.map((label) =>
        page.getByRole("switch", { name: new RegExp("^" + label) }),
      );
      const expected = [];
      for (const control of switches) {
        await expect(control).toBeEnabled();
        const next = (await control.getAttribute("aria-checked")) !== "true";
        await control.focus();
        await page.keyboard.press("Space");
        await expect(control).toHaveAttribute("aria-checked", String(next));
        expected.push(String(next));
      }
      const button = page.getByRole("button", { name: submit });
      await button.click();
      await expect(page.getByText("Saving settings…")).toBeVisible();
      for (const control of switches) await expect(control).toBeDisabled();
      await expect(button).toBeDisabled();
      expect(count).toBe(1);
      release();
      await expect(page.getByText("Test save interrupted")).toBeVisible();
      for (const [i, control] of switches.entries()) {
        await expect(control).toBeEnabled();
        await expect(control).toHaveAttribute("aria-checked", expected[i]);
      }
      await button.click();
      await expect(
        page.getByText(/(preferences|automation settings) saved\./),
      ).toBeVisible();
      expect(count).toBe(2);
      await open();
      for (const [i, control] of switches.entries())
        await expect(control).toHaveAttribute("aria-checked", expected[i]);
    },
  );
