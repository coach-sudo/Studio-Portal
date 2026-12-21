import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DailyPopup } from "./DailyPopup";
import type { StudioSettings } from "../domain/model";

const popup: StudioSettings["dailyPopup"] = {
  enabled: true,
  heading: "Studio news",
  body: "Registration opens today.",
  backgroundColor: "#173f35",
  backgroundImageUrl: "",
  textTone: "light",
  alignment: "center",
  style: "simple",
};

describe("daily popup", () => {
  beforeEach(() => localStorage.clear());

  it("appears once per day per portal viewer and is easy to dismiss", async () => {
    const user = userEvent.setup();
    const first = render(
      <DailyPopup popup={popup} studioId="studio" viewerId="student-a" />,
    );
    expect(
      await screen.findByRole("dialog", { name: "Studio news" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Close announcement" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    first.unmount();

    const second = render(
      <DailyPopup popup={popup} studioId="studio" viewerId="student-a" />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    second.unmount();

    render(<DailyPopup popup={popup} studioId="studio" viewerId="student-b" />);
    expect(
      await screen.findByRole("dialog", { name: "Studio news" }),
    ).toBeInTheDocument();
  });

  it("contains keyboard focus and returns to the workspace without an opener", async () => {
    const user = userEvent.setup();
    render(
      <>
        <main id="portal-main-content" tabIndex={-1}>
          Home
        </main>
        <DailyPopup popup={popup} studioId="studio" viewerId="student" />
      </>,
    );
    const close = await screen.findByRole("button", {
      name: "Close announcement",
    });
    expect(close).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(close).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("main")).toHaveFocus();
    expect(document.body.style.overflow).toBe("");
  });
  it("limits repeat announcements when storage is blocked", async () => {
    const storage = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    try {
      const item = (
        <DailyPopup popup={popup} studioId="blocked" viewerId="student" />
      );
      const first = render(item);
      expect(await screen.findByRole("dialog")).toBeVisible();
      first.unmount();
      render(item);
      expect(screen.queryByRole("dialog")).toBeNull();
      render(
        <DailyPopup popup={popup} studioId="another" viewerId="student" />,
      );
      expect(await screen.findByRole("dialog")).toBeVisible();
    } finally {
      storage.mockRestore();
    }
  });
  it("stays hidden when disabled", () => {
    render(
      <DailyPopup
        popup={{ ...popup, enabled: false }}
        studioId="studio"
        viewerId="student-a"
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
