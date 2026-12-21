import type { Lesson, Note } from "./model";

// Callers supply only notes already in scope for this viewer, filter and page.
export function groupLessonNotes(
  notes: readonly Note[],
  lessons: readonly Pick<Lesson, "id" | "startsAt">[],
) {
  const dates = new Map(lessons.map((lesson) => [lesson.id, lesson.startsAt]));
  const groups = new Map<
    string,
    { lessonId: string; notes: Note[]; updatedAt: string }
  >();
  for (const note of [...notes].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  )) {
    const key = note.lessonId || `general-${note.id}`;
    const group = groups.get(key);
    if (group) group.notes.push(note);
    else
      groups.set(key, {
        lessonId: note.lessonId,
        notes: [note],
        updatedAt: note.updatedAt,
      });
  }
  return [...groups.values()].sort((a, b) =>
    (dates.get(b.lessonId) || b.updatedAt).localeCompare(
      dates.get(a.lessonId) || a.updatedAt,
    ),
  );
}
