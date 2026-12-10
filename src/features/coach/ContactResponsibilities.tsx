import type { LinkedContact } from "../../domain/model";

export function ContactResponsibilities({
  contact,
}: {
  contact: LinkedContact;
}) {
  const responsibilities = [
    contact.isPrimaryPayer && "Primary payer",
    contact.isPrimarySchedulingContact && "Primary scheduling contact",
    contact.portalEnabled && contact.canManageLessons && "Can manage lessons",
  ].filter(Boolean);
  return responsibilities.length ? (
    <ul className="contact-responsibilities" aria-label="Responsibilities">
      {responsibilities.map((label) => (
        <li key={String(label)}>{label}</li>
      ))}
    </ul>
  ) : null;
}
