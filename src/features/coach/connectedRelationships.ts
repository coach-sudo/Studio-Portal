import type { LinkedContact, Student } from "../../domain/model";

export function connectedRelationships(
  students: Student[],
  contacts: LinkedContact[],
) {
  const byId = new Map(
    students
      .filter((student) => !student.deletedAt)
      .map((student) => [student.id, student]),
  );
  const groups = new Map<
    string,
    { contact: LinkedContact; student: Student }[]
  >();
  for (const contact of contacts) {
    const student = byId.get(contact.studentId);
    if (!student || student.studioId !== contact.studioId) continue;
    const key = contact.userId
      ? `${contact.studioId}/identity/${contact.userId}`
      : `${contact.studioId}/contact/${contact.id}`;
    const records = groups.get(key) ?? [];
    records.push({ contact, student });
    groups.set(key, records);
  }
  return [...groups.values()]
    .map((records) =>
      records.sort(
        (a, b) =>
          a.student.fullName.localeCompare(b.student.fullName) ||
          a.contact.id.localeCompare(b.contact.id),
      ),
    )
    .sort(
      (a, b) =>
        a[0].contact.fullName.localeCompare(b[0].contact.fullName) ||
        a[0].contact.id.localeCompare(b[0].contact.id),
    );
}

export function relationshipName(contact: LinkedContact) {
  return (
    contact.relationshipLabel || contact.relationshipType.replaceAll("_", " ")
  );
}
