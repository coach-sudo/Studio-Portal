import { useId, useRef, useState } from "react";
import { z } from "zod";
import { Dialog } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { formatStudioDateTime } from "../../domain/presentation";
import { zonedInputInstants } from "../../domain/zonedInput";

const previewSchema = z.object({
  current: z.string(),
  proposed: z.string(),
  reviewKey: z.string(),
  reservations: z.array(
    z.object({ id: z.uuid(), topic: z.string(), startsAt: z.string() }),
  ),
});

export function PackageExpirationExtension({
  studentId,
  packageId,
  expiration,
  timezone,
  onClose,
  onApplied,
}: {
  studentId: string;
  packageId: string;
  expiration: string;
  timezone: string;
  onClose: () => void;
  onApplied: () => Promise<void>;
}) {
  const fieldId = useId();
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<z.infer<typeof previewSchema>>();
  const intent = useRef<{ reason: string; key: string } | null>(null);

  async function review() {
    const instants = zonedInputInstants(date, timezone);
    if (instants.length !== 1) {
      setError("Choose one unambiguous studio date and time.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await studioCommand("packages", {
        command: "review_extension",
        expectedVersion: 0,
        payload: { studentId, packageId, proposed: instants[0] },
        reason: "Review package expiration",
      });
      setPreview(previewSchema.parse(response.resource));
      intent.current = null;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Expiration could not be reviewed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview || busy || reason.trim().length < 3) return;
    setBusy(true);
    setError("");
    if (intent.current?.reason !== reason.trim())
      intent.current = { reason: reason.trim(), key: crypto.randomUUID() };
    try {
      await studioCommand("packages", {
        command: "extend_expiration",
        expectedVersion: 0,
        idempotencyKey: intent.current.key,
        payload: {
          studentId,
          packageId,
          proposed: preview.proposed,
          reviewKey: preview.reviewKey,
          reason: reason.trim(),
        },
        reason: reason.trim(),
      });
      await onApplied();
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Expiration could not be updated.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Extend package expiration"
      onClose={() => !busy && onClose()}
    >
      <div className="workflow-content">
        <p>
          Current expiration ·{" "}
          {formatStudioDateTime(preview?.current ?? expiration, timezone)}
        </p>
        <label htmlFor={`${fieldId}-date`}>
          New expiration ({timezone})
          <input
            id={`${fieldId}-date`}
            type="datetime-local"
            value={date}
            disabled={busy}
            onChange={(event) => {
              setDate(event.target.value);
              setPreview(undefined);
            }}
          />
        </label>
        {preview && (
          <>
            <p>
              New expiration ·{" "}
              {formatStudioDateTime(preview.proposed, timezone)}
            </p>
            <p>
              {preview.reservations.length} upcoming reservations keep their
              credits.
            </p>
            {!!preview.reservations.length && (
              <ul>
                {preview.reservations.map(({ id, topic, startsAt }) => (
                  <li key={id}>
                    {formatStudioDateTime(startsAt, timezone)} · {topic}
                  </li>
                ))}
              </ul>
            )}
            <label htmlFor={`${fieldId}-reason`}>
              Reason for extension
              <input
                id={`${fieldId}-reason`}
                value={reason}
                maxLength={500}
                disabled={busy}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="form-actions">
        <button type="button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !date}
          onClick={() => void review()}
        >
          Preview extension
        </button>
        {preview && (
          <button
            type="button"
            className="primary"
            disabled={busy || reason.trim().length < 3}
            onClick={() => void confirm()}
          >
            Confirm extension
          </button>
        )}
      </div>
    </Dialog>
  );
}
