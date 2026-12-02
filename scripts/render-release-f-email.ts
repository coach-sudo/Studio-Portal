import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { format } from "prettier";
import { renderNotificationBatch } from "../netlify/functions/_shared/dispatch-notification-batches";

const studio = {
  name: "Coach’D Rehearsal Studio",
  settings: { coachName: "Coach Ellis" },
};
const origin = "https://studio.example.test";
const folder = resolve(process.argv[2] ?? "docs/redesign/evidence/f");
mkdirSync(folder, { recursive: true });
const student = {
  student_id: "learner-morgan",
  event_key: null,
  lesson_id: null,
  entity_snapshot: {},
};
const assignment = {
  ...student,
  subject: "New assignment",
  body: "Morgan Reed\nMonologue objectives — due Thursday",
  entity_snapshot: {
    recordId: "assignment-objectives",
    recordKind: "assignment",
  },
};
const messages = [
  {
    ...student,
    event_key: "booking.confirmed.student",
    subject: "Rehearsal booked",
    body: "Morgan Reed · Scene Study\nTuesday, December 15 at 4:00 PM · online",
    lesson_id: "lesson-scene-study",
  },
  {
    ...student,
    event_key: "lesson.cancelled.student",
    subject: "Rehearsal cancelled",
    body: "Morgan Reed · Cold Read\nWednesday, December 16 at 3:00 PM",
    lesson_id: "lesson-cold-read",
  },
  {
    ...student,
    event_key: "lesson.cancelled.student",
    subject: "Rehearsal cancelled",
    body: "Morgan Reed · Accent Clinic\nThursday, December 17 at 5:00 PM",
    lesson_id: "lesson-accent",
  },
  {
    ...student,
    event_key: "lesson.rescheduled.student",
    subject: "Rehearsal rescheduled",
    body: "Morgan Reed · Audition Prep\nNew time: Friday, December 18 at 4:30 PM",
    lesson_id: "lesson-audition",
  },
  assignment,
  {
    ...student,
    subject: "Material shared",
    body: "Morgan Reed\nAudition sides · Read Act II before Friday",
    entity_snapshot: {
      recordId: "material-audition-sides",
      recordKind: "resource",
      linkId: "shared-audition-sides",
    },
  },
  {
    ...student,
    subject: "Feedback published",
    body: "Morgan Reed\nScene Study feedback",
    entity_snapshot: { recordId: "note-scene-study", recordKind: "note" },
  },
];
for (const [name, rows] of [
  ["single-update", [assignment]],
  ["consolidated-updates", messages],
] as const) {
  const result = renderNotificationBatch(rows, studio, origin);
  writeFileSync(
    join(folder, name + ".html"),
    await format(result.html, { parser: "html" }),
  );
}
