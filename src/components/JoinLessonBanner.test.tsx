import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { demoSnapshot } from "../data/demo";
import { formatStudioDateTime, formatStudioTime } from "../domain/presentation";
import { JoinLessonBanner } from "./JoinLessonBanner";

afterEach(() => {
  vi.useRealTimers();
});
it.each([
  "2026-01-01T05:15:00Z",
  "2026-03-08T09:59:00Z",
  "2026-03-08T10:01:00Z",
  "2026-11-01T08:30:00Z",
  "2026-11-01T09:30:00Z",
])("matches the schedule and lesson detail at %s", (startsAt) => {
  const timezone = "America/Los_Angeles";
  vi.useFakeTimers({ now: Date.parse(startsAt) });
  const lesson = {
    ...demoSnapshot.lessons[0],
    startsAt,
    endsAt: new Date(Date.now() + 3600000).toISOString(),
    status: "scheduled" as const,
    locationType: "virtual" as const,
    joinUrl: "https://example.test/lesson",
  };
  render(<JoinLessonBanner lessons={[lesson]} timezone={timezone} />);
  const banner = screen.getByRole("complementary");
  expect(banner).toHaveTextContent(formatStudioDateTime(startsAt, timezone));
  expect(banner).toHaveTextContent(formatStudioTime(startsAt, timezone));
});
