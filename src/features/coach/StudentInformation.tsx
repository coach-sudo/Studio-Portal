import { useId, useState, type FormEvent } from "react";
import { Drawer } from "../../components/Primitives";
import type { Student } from "../../domain/model";
import { useUnsavedWorkspaceChanges } from "../../hooks/useWorkspaceLocation";

const groups = [
  {
    title: "Personal & contact",
    fields: [
      ["fullName", "Full name"],
      ["preferredName", "Preferred name"],
      ["pronouns", "Pronouns"],
      ["email", "Email", "email"],
      ["phone", "Phone", "tel"],
    ],
  },
  {
    title: "Studio relationship",
    fields: [
      ["status", "Status", "status"],
      ["isMinor", "Student is under 18", "checkbox"],
      ["leadSource", "Lead source"],
      ["tags", "Tags"],
    ],
  },
  {
    title: "Training profile",
    fields: [
      ["focusArea", "Focus area"],
      ["goals", "Goals", "writing"],
      ["driveFolderUrl", "Google Drive folder", "url"],
    ],
  },
  {
    title: "Scheduling preferences",
    fields: [["timezone", "Time zone"]],
  },
  {
    title: "Private administrative notes",
    fields: [["privateNotes", "Coach-only notes", "writing"]],
  },
] as const;

type Group = (typeof groups)[number];
type Field = Group["fields"][number];
type Values = Partial<Student>;
type Save = (values: Values, version: number) => Promise<boolean>;

function fieldValue(student: Student, field: Field) {
  const value = student[field[0]];
  if (Array.isArray(value)) return value.join(", ");
  return typeof value === "boolean" ? value : (value ?? "");
}

export function StudentInformation({
  student,
  onSave,
}: {
  student: Student;
  onSave: Save;
}) {
  const [editing, setEditing] = useState<Group>();
  return (
    <div className="workspace-information" aria-label="Student information">
      {groups.map((group) => (
        <section className="workspace-information-group" key={group.title}>
          <header>
            <h2>{group.title}</h2>
            <button
              onClick={(event) => {
                event.currentTarget.focus();
                setEditing(group);
              }}
              aria-label={`Edit ${group.title.toLowerCase()}`}
            >
              Edit
            </button>
          </header>
          <dl>
            {group.fields.map((field) => {
              const value = fieldValue(student, field);
              return (
                <div
                  key={field[0]}
                  className={field[2] === "writing" ? "full" : undefined}
                >
                  {group.fields.length > 1 && <dt>{field[1]}</dt>}
                  <dd>
                    {typeof value === "boolean"
                      ? value
                        ? "Yes"
                        : "No"
                      : value ||
                        (field[0] === "timezone"
                          ? "Uses studio time zone"
                          : "Not recorded")}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
      {editing && (
        <InformationEditor
          group={editing}
          student={student}
          onSave={onSave}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}

function InformationEditor({
  group,
  student,
  onSave,
  onClose,
}: {
  group: Group;
  student: Student;
  onSave: Save;
  onClose: () => void;
}) {
  const formId = useId();
  const [original] = useState(() =>
    Object.fromEntries(
      group.fields.map((field) => [field[0], fieldValue(student, field)]),
    ),
  );
  const [version] = useState(student.version);
  const [values, setValues] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = group.fields.filter(([key]) => original[key] !== values[key]);
  const confirmClose = useUnsavedWorkspaceChanges(changed.length > 0);
  const close = () => {
    if (!busy && confirmClose()) onClose();
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !changed.length) return;
    if (values.fullName !== undefined && !String(values.fullName).trim()) {
      setError("Enter a full name.");
      return;
    }
    if (values.timezone !== undefined) {
      try {
        if (!String(values.timezone).trim()) throw new Error();
        new Intl.DateTimeFormat("en", {
          timeZone: String(values.timezone).trim(),
        });
      } catch {
        setError("Enter a valid time zone, such as America/New_York.");
        return;
      }
    }
    const updates = Object.fromEntries(
      changed.map(([key]) => {
        const value = values[key];
        const trimmed = typeof value === "string" ? value.trim() : value;
        return [
          key,
          key === "tags"
            ? String(trimmed)
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean)
            : trimmed,
        ];
      }),
    ) as Values;
    setBusy(true);
    setError("");
    try {
      if (await onSave(updates, version)) onClose();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Student information could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={`Edit ${group.title.toLowerCase()}`}
      description={student.fullName}
      onClose={close}
    >
      <form
        className="workflow-form workspace-information-form"
        onSubmit={(event) => void submit(event)}
      >
        {group.fields.map(([key, label, type]) => {
          const value = String(values[key]);
          const id = `${formId}-${key}`;
          const set = (next: string | boolean) =>
            setValues((current) => ({ ...current, [key]: next }));
          if (type === "checkbox")
            return (
              <label key={key} htmlFor={id} className="full workspace-checkbox">
                <input
                  id={id}
                  type="checkbox"
                  checked={Boolean(values[key])}
                  onChange={(event) => set(event.target.checked)}
                />
                {label}
              </label>
            );
          if (type === "writing")
            return (
              <label key={key} htmlFor={id} className="full">
                {label}
                <textarea
                  id={id}
                  value={value}
                  onChange={(event) => set(event.target.value)}
                />
              </label>
            );
          if (type === "status")
            return (
              <label key={key} htmlFor={id} className="full">
                {label}
                <select
                  id={id}
                  value={value}
                  onChange={(event) => set(event.target.value)}
                >
                  <option value="lead">Interested</option>
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="alumni">Alumni</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
            );
          return (
            <label key={key} htmlFor={id} className="full">
              {label}
              <input
                id={id}
                type={type || "text"}
                value={value}
                required={key === "fullName"}
                placeholder={
                  key === "timezone" ? "America/New_York" : undefined
                }
                onChange={(event) => set(event.target.value)}
              />
            </label>
          );
        })}
        {error && (
          <p role="alert" className="portal-notice full">
            {error}
          </p>
        )}
        <div className="form-actions full">
          <button type="button" onClick={close} disabled={busy}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !changed.length}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </Drawer>
  );
}
