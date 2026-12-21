import { expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { groupLessonNotes } from "./groupLessonNotes";
import type { Note } from "./model";

it("sorts only supplied notes by lesson or latest revision, retaining stable ties and separate general notes", () => {
  const note = (
    id: string,
    lessonId: string,
    day: string,
    status: Note["status"] = "published",
  ): Note => ({
    ...demoSnapshot.notes[0],
    id,
    lessonId,
    status,
    updatedAt: "2026-05-" + day,
  });
  const notes = [
    note("first", "known", "01"),
    note("new", "known", "03", "draft"),
    note("general", "", "02"),
    note("other", "", "02"),
    note("missing", "gone", "04"),
  ];
  const groups = groupLessonNotes(notes, [
    { id: "known", startsAt: "2026-05-05" },
  ]);
  expect(groups.map((g) => g.notes.map((n) => n.id))).toEqual([
    ["new", "first"],
    ["missing"],
    ["general"],
    ["other"],
  ]);
  expect(groups[0].updatedAt).toBe("2026-05-03");
  expect(notes[0].id).toBe("first");
});
