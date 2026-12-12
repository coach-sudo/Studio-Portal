import { useQuery } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { z } from "zod";
import { Dialog } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { formatCurrencyAmount } from "../../domain/finance";
import { formatStudioDateTime } from "../../domain/presentation";
import "./PaidPackageRecovery.css";

const recoverySchema = z.union([
  z.object({ blocker: z.string() }),
  z.object({
    packageId: z.uuid(),
    packageName: z.string(),
    invoiceNumber: z.string(),
    currency: z.string(),
    available: z.number().int(),
    reserved: z.number().int(),
    consumed: z.number().int(),
    reviewKey: z.string(),
    lessons: z.array(
      z.object({
        id: z.uuid(),
        startsAt: z.string(),
        title: z.string(),
        amountMinor: z.number().nullable(),
        reason: z.string().nullable(),
        retrospective: z.boolean(),
        status: z.enum(["scheduled", "completed"]),
      }),
    ),
  }),
]);

export function PaidPackageRecovery({
  studentId,
  identity,
  timezone,
  packages,
  onClose,
  onApplied,
}: {
  studentId: string;
  identity: string;
  timezone: string;
  packages: { id: string; name: string; available: number }[];
  onClose: () => void;
  onApplied: (result: {
    reserved: number;
    consumed: number;
    available: number;
  }) => Promise<void>;
}) {
  const formId = useId();
  const [packageId, setPackageId] = useState(
    packages.length === 1 ? packages[0].id : "",
  );
  const [selection, setSelection] = useState<{
    reviewKey: string;
    ids: string[];
  }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const intent = useRef<{ signature: string; key: string } | null>(null);
  const preview = useQuery({
    queryKey: [
      "credit-coverage",
      identity,
      studentId,
      "paid-recovery",
      packageId,
    ],
    enabled: !!packageId,
    staleTime: 0,
    retry: false,
    queryFn: async () =>
      recoverySchema.parse(
        (
          await studioCommand(
            "credits",
            {
              command: "preview_paid_package_recovery",
              expectedVersion: 0,
              payload: { studentId, packageId },
              reason: "Review existing paid package coverage",
            },
            identity,
          )
        ).resource,
      ),
  });
  const data =
    preview.data && "lessons" in preview.data ? preview.data : undefined;
  const selected = !data
    ? []
    : selection?.reviewKey === data.reviewKey
      ? selection.ids
      : data.lessons
          .filter(({ reason, retrospective }) => !reason && !retrospective)
          .slice(0, data.available)
          .map(({ id }) => id);
  const upcoming =
    data?.lessons.filter((lesson) => !lesson.retrospective) ?? [];
  const past = data?.lessons.filter((lesson) => lesson.retrospective) ?? [];
  const pastSelected = past.filter(({ id }) => selected.includes(id));
  const toUse = pastSelected.filter(
    ({ status }) => status === "completed",
  ).length;
  const confirm = async () => {
    if (!data || busy || preview.isFetching || !selected.length) return;
    const payload = {
      studentId,
      packageId,
      reviewKey: data.reviewKey,
      lessonIds: selected,
      retrospectiveLessonIds: pastSelected.map(({ id }) => id),
    };
    const signature = JSON.stringify(payload);
    if (intent.current?.signature !== signature) {
      intent.current = { signature, key: crypto.randomUUID() };
    }
    setBusy(true);
    setMessage("");
    try {
      const { resource } = await studioCommand(
        "credits",
        {
          command: "apply_paid_package_recovery",
          expectedVersion: 0,
          payload,
          idempotencyKey: intent.current.key,
          reason:
            "Coach confirmed the selected lessons for an existing paid package",
        },
        identity,
      );
      await onApplied(resource);
      onClose();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Package coverage could not be confirmed.",
      );
    } finally {
      setBusy(false);
    }
  };

  const renderLesson = (
    lesson: NonNullable<typeof data>["lessons"][number],
  ) => {
    const checked = selected.includes(lesson.id);
    return (
      <label key={lesson.id} htmlFor={formId + lesson.id}>
        <input
          id={formId + lesson.id}
          type="checkbox"
          checked={checked}
          disabled={
            !!lesson.reason ||
            (!checked && selected.length >= (data?.available ?? 0))
          }
          onChange={(event) => {
            if (!data) return;
            setSelection({
              reviewKey: data.reviewKey,
              ids: event.target.checked
                ? [...selected, lesson.id]
                : selected.filter((id) => id !== lesson.id),
            });
          }}
        />
        <span>
          <strong>{lesson.title}</strong>
          <small>
            {formatStudioDateTime(lesson.startsAt, timezone)}
            {lesson.amountMinor != null &&
              data &&
              " · " + formatCurrencyAmount(lesson.amountMinor, data.currency)}
            {lesson.retrospective &&
              (lesson.status === "completed"
                ? " · Completed"
                : " · Still scheduled")}
          </small>
          {lesson.reason && <small>{lesson.reason}</small>}
        </span>
      </label>
    );
  };

  return (
    <Dialog
      title="Apply credits from a paid package"
      className="paid-package-recovery"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="workflow-content">
        <label className="paid-package-select" htmlFor={formId + "-package"}>
          Package
          <select
            id={formId + "-package"}
            value={packageId}
            disabled={busy}
            onChange={(event) => {
              setPackageId(event.target.value);
              setSelection(undefined);
              setMessage("");
            }}
          >
            <option value="">Select a package</option>
            {packages.map((item) => (
              <option value={item.id} key={item.id}>
                {item.name} · {item.available} available
              </option>
            ))}
          </select>
        </label>
        {packageId && preview.isPending && (
          <p role="status">Checking the invoice and lessons…</p>
        )}
        {preview.isError && (
          <p role="alert">
            The review could not load. Try refreshing the preview.
          </p>
        )}
        {preview.data && "blocker" in preview.data && (
          <p role="status">{preview.data.blocker}</p>
        )}
        {data && (
          <>
            <p>
              {data.packageName} · Invoice {data.invoiceNumber}
            </p>
            {upcoming.length ? (
              <fieldset disabled={busy}>
                <legend>Upcoming lessons</legend>
                <div className="paid-package-lessons">
                  {upcoming.map(renderLesson)}
                </div>
              </fieldset>
            ) : (
              <p>No upcoming lessons to review.</p>
            )}
            {!!past.length && (
              <details className="paid-package-past">
                <summary>
                  Review past lessons
                  {pastSelected.length > 0 &&
                    ` · ${pastSelected.length} selected`}
                </summary>
                <fieldset disabled={busy} aria-label="Past lessons">
                  <p>
                    Select only lessons this purchase was intended to cover.
                    Attendance stays unchanged.
                  </p>
                  <div className="paid-package-lessons">
                    {past.map(renderLesson)}
                  </div>
                </fieldset>
              </details>
            )}
            <p>
              {data.available} available · {data.reserved} reserved ·{" "}
              {data.consumed} used
            </p>
          </>
        )}
        {message && <p role="alert">{message}</p>}
      </div>
      <footer>
        {data && (
          <p role="status">
            {selected.length - toUse} to reserve
            {toUse > 0 && ` · ${toUse} to use`} ·{" "}
            {data.available - selected.length} credits will remain available on
            this package.
          </p>
        )}
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          {packageId && (
            <button
              type="button"
              disabled={busy || preview.isFetching}
              onClick={() => void preview.refetch()}
            >
              Refresh preview
            </button>
          )}
          <button
            type="button"
            className="primary"
            disabled={!data || !selected.length || preview.isFetching || busy}
            onClick={() => void confirm()}
          >
            {busy
              ? "Applying credits…"
              : pastSelected.length
                ? "Confirm coverage"
                : "Confirm reservations"}
          </button>
        </div>
      </footer>
    </Dialog>
  );
}
