import type { Note } from "../domain/model";
import { supabase } from "../lib/supabase";
import { openLessonNoteRecovery } from "./lessonNoteRecovery";

type NoteRecord = Pick<Note, "id" | "status">;

export function lessonNoteAction(
  notes: readonly NoteRecord[],
  recoverable = false,
) {
  const draft = notes.find((note) => note.status === "draft");
  const published = notes.find((note) => note.status === "published");
  if (draft)
    return {
      label: published ? "Continue editing" : "Continue draft",
      noteId: draft.id,
      view: false,
    } as const;
  if (published)
    return {
      label: recoverable ? "Continue editing" : "View notes",
      noteId: published.id,
      view: !recoverable,
    } as const;
  return {
    label: recoverable ? "Continue draft" : "Write notes",
    noteId: null,
    view: false,
  } as const;
}

export async function readLessonNoteAction(
  actorId: string,
  studentId: string,
  lessonId: string,
  signal: AbortSignal,
) {
  if (!supabase) throw Error("Lesson notes are unavailable.");
  const { data, error } = await supabase
    .from("notes")
    .select("id,status")
    .eq("student_id", studentId)
    .eq("lesson_id", lessonId)
    .in("status", ["draft", "published"])
    .order("updated_at", { ascending: false })
    .order("id")
    .abortSignal(signal);
  if (error) throw Error("Lesson notes are unavailable.");
  const selected = lessonNoteAction(data);
  const reader = await openLessonNoteRecovery(
    studentId,
    selected.noteId,
    lessonId,
  );
  if (reader.actorId !== actorId) throw Error("Lesson notes are unavailable.");
  const recovery = await reader.read();
  if (recovery && recovery.lessonId !== lessonId)
    throw Error("The working copy is associated with another lesson.");
  return lessonNoteAction(data, !!recovery && !recovery.committed);
}
