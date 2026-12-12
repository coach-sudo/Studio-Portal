import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { z } from "zod";
import { studioCommand } from "../../data/bookingCommands";
import { useSearchIdentity } from "../../data/globalSearch";
import type { Invoice } from "../../domain/invoices";
import { formatStudioDateTime } from "../../domain/presentation";
import { formatCurrencyAmount } from "../../domain/finance";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import {
  packageCoverageSchema,
  packageCoverageReasons,
} from "./packageInvoiceCoverage";

const allocationList = z.array(
  z.object({
    lessonId: z.uuid(),
    topic: z.string(),
    startsAt: z.string(),
    state: z.enum(["pending", "reserved", "released", "review", "excluded"]),
    reason: z.string().nullable(),
    version: z.number().int().positive(),
  }),
);
const stateLabel = {
  pending: "Package payment pending",
  reserved: "Covered by purchased credit",
  released: "Coverage released",
  review: "Coach review needed",
  excluded: "Excluded at review",
};
const reasonLabel: Record<string, string> = {
  lesson_status: "Lesson already occurred or its status changed",
  existing_payment: "Existing payment needs review",
  existing_invoice: "Linked invoice needs review",
  existing_credit: "Existing credit history",
  booking_review: "Booking details need review",
  terms: "Lesson is outside the package terms",
  expiry: "Lesson is after the expiration window",
  credit_review: "Review the issued package and lesson together",
  credit_released: "The credit returned to the package",
};
const existingReview = z.union([
  z.object({ blocker: z.string() }),
  packageCoverageSchema.extend({ invoiceVersion: z.number().int().positive() }),
]);

function ExistingCoverageReview({
  invoice,
  timezone,
}: {
  invoice: Invoice;
  timezone: string;
}) {
  const client = useQueryClient();
  const identity = useSearchIdentity();
  const [choice, setChoice] = useState<{ ids: string[]; excluded: string[] }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const intent = useRef<{ signature: string; key: string } | null>(null);
  const query = useQuery({
    queryKey: [
      "existing-package-coverage",
      identity,
      invoice.id,
      invoice.version,
    ],
    enabled: Boolean(identity),
    queryFn: async () =>
      existingReview.parse(
        (
          await studioCommand("invoices", {
            command: "review_existing_package",
            expectedVersion: invoice.version,
            payload: { invoiceId: invoice.id },
            reason: "Review existing package invoice coverage",
          })
        ).resource,
      ),
  });
  const review = query.data && "lessons" in query.data ? query.data : undefined;
  const eligible = review?.lessons.filter(({ reason }) => !reason) ?? [];
  const ids =
    choice?.ids ?? eligible.slice(0, review?.credits ?? 0).map(({ id }) => id);
  const selected = eligible.filter(({ id }) => ids.includes(id));
  const movedMinor = selected.reduce(
    (sum, lesson) => sum + (lesson.amountMinor ?? 0),
    0,
  );
  async function confirm() {
    if (
      !review ||
      busy ||
      !selected.length ||
      ids.length !== selected.length ||
      query.isFetching
    )
      return;
    const payload = {
      invoiceId: invoice.id,
      selection: {
        definitionVersion: review.definitionVersion,
        selected: selected.map(({ id, version }) => ({ id, version })),
        excluded: choice?.excluded ?? [],
      },
    };
    const signature = JSON.stringify([review.invoiceVersion, payload]);
    if (intent.current?.signature !== signature)
      intent.current = { signature, key: crypto.randomUUID() };
    setError("");
    setBusy(true);
    try {
      await studioCommand("invoices", {
        command: "confirm_existing_package",
        expectedVersion: review.invoiceVersion,
        payload,
        idempotencyKey: intent.current.key,
        reason: "Coach confirmed the package invoice covers these lessons",
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: ["invoices"] }),
        client.invalidateQueries({ queryKey: ["student-workspace-summary"] }),
        invalidateStudioDomains(client, ["finance", "lessons", "booking"]),
      ]);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Coverage could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (query.data && "blocker" in query.data)
    return <p role="status">{query.data.blocker}</p>;
  if (!review)
    return (
      <p role={query.isError ? "alert" : "status"}>
        {query.isError
          ? "Coverage review could not load."
          : "Checking accepted package terms…"}
      </p>
    );
  return (
    <div>
      <p>
        {selected.length} to cover ·{" "}
        {formatCurrencyAmount(movedMinor, review.currency)} in separate lesson
        balances moves to package coverage.
      </p>
      {review.lessons.length === 0 && <p>No upcoming unpaid lessons.</p>}
      <fieldset disabled={busy}>
        <legend>Lessons covered by this invoice</legend>
        <div className="package-invoice-selection">
          {review.lessons.map((lesson) => (
            <label
              key={lesson.id}
              htmlFor={`existing-${invoice.id}-${lesson.id}`}
            >
              <input
                id={`existing-${invoice.id}-${lesson.id}`}
                type="checkbox"
                checked={ids.includes(lesson.id)}
                disabled={
                  !!lesson.reason ||
                  (!ids.includes(lesson.id) &&
                    selected.length >= review.credits)
                }
                onChange={(event) =>
                  setChoice({
                    ids: event.target.checked
                      ? [...ids, lesson.id]
                      : ids.filter((id) => id !== lesson.id),
                    excluded: event.target.checked
                      ? (choice?.excluded ?? []).filter(
                          (id) => id !== lesson.id,
                        )
                      : [...new Set([...(choice?.excluded ?? []), lesson.id])],
                  })
                }
              />
              <span>
                {lesson.topic}
                <small>
                  {formatStudioDateTime(lesson.startsAt, timezone)}
                  {lesson.reason &&
                    " · " +
                      (packageCoverageReasons[lesson.reason] ?? "Needs review")}
                </small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button
          type="button"
          disabled={busy || query.isFetching}
          onClick={() => {
            setChoice(undefined);
            void query.refetch();
          }}
        >
          Refresh coverage
        </button>
        <button
          className="primary"
          type="button"
          disabled={
            busy ||
            query.isFetching ||
            !selected.length ||
            selected.length !== ids.length
          }
          onClick={() => void confirm()}
        >
          Confirm pending coverage
        </button>
      </div>
    </div>
  );
}

export function InvoicePackageAllocations({
  invoice,
  timezone,
}: {
  invoice: Invoice;
  timezone: string;
}) {
  const [open, setOpen] = useState(false);
  const identity = useSearchIdentity();
  const client = useQueryClient();
  const { state } = useLocation();
  const [action, setAction] = useState<{
    lessonId: string;
    version: number;
    apply: boolean;
  }>();
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const intent = useRef<{ signature: string; key: string } | null>(null);
  const assigned = invoice.items.some(
    (line) => line.packageCoverageCount !== undefined,
  );
  const query = useQuery({
    queryKey: [
      "invoice-package-allocations",
      identity,
      invoice.id,
      invoice.version,
    ],
    enabled: Boolean(identity && open && assigned),
    queryFn: async () => {
      const answer = await studioCommand("invoices", {
        command: "review_package_allocations",
        expectedVersion: 0,
        payload: { invoiceId: invoice.id },
        reason: "Review exact package coverage",
      });
      return allocationList.parse(answer.resource);
    },
  });
  async function resolve() {
    if (!action || saving || reason.trim().length < 3) return;
    const signature = JSON.stringify([action, reason.trim()]);
    if (intent.current?.signature !== signature)
      intent.current = { signature, key: crypto.randomUUID() };
    setSaving(true);
    setNotice("");
    try {
      await studioCommand("invoices", {
        command: "resolve_package_lesson",
        payload: {
          invoiceId: invoice.id,
          lessonId: action.lessonId,
          apply: action.apply,
          reason: reason.trim(),
        },
        expectedVersion: action.version,
        idempotencyKey: intent.current.key,
        reason: reason.trim(),
      });
      setAction(undefined);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["invoices"] }),
        client.invalidateQueries({ queryKey: ["invoice-package-allocations"] }),
        client.invalidateQueries({ queryKey: ["credit-coverage"] }),
        client.invalidateQueries({ queryKey: ["student-workspace-summary"] }),
        invalidateStudioDomains(client, ["finance", "lessons", "booking"]),
      ]);
    } catch (failure) {
      setNotice(
        failure instanceof Error
          ? failure.message
          : "Coverage review could not be recorded.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <details
      className="disclosure-section"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Package lesson coverage</summary>
      {open && !assigned && (
        <ExistingCoverageReview
          key={invoice.version}
          invoice={invoice}
          timezone={timezone}
        />
      )}
      {open && assigned && query.isPending && (
        <p role="status">Checking coverage…</p>
      )}
      {query.isError && (
        <p role="alert">
          Coverage could not load.{" "}
          <button type="button" onClick={() => void query.refetch()}>
            Retry
          </button>
        </p>
      )}
      {query.data?.length === 0 && (
        <p>No lessons are designated for coverage.</p>
      )}
      {!!query.data?.length && (
        <div className="table-list">
          {query.data.map((row) => (
            <article key={row.lessonId}>
              <div>
                <Link
                  to={`/coach/students/${invoice.student_id}/lessons/${row.lessonId}`}
                  state={state}
                >
                  {row.topic}
                </Link>
                <small>{formatStudioDateTime(row.startsAt, timezone)}</small>
              </div>
              <div>
                <strong>{stateLabel[row.state]}</strong>
                {row.reason && reasonLabel[row.reason] && (
                  <small>{reasonLabel[row.reason]}</small>
                )}
                {row.state === "review" &&
                  action?.lessonId !== row.lessonId && (
                    <div className="header-actions">
                      {invoice.status === "paid" && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setReason("");
                            setAction({
                              lessonId: row.lessonId,
                              version: row.version,
                              apply: true,
                            });
                          }}
                        >
                          Apply purchased credit
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setReason("");
                          setAction({
                            lessonId: row.lessonId,
                            version: row.version,
                            apply: false,
                          });
                        }}
                      >
                        Release coverage
                      </button>
                    </div>
                  )}
                {action?.lessonId === row.lessonId && (
                  <>
                    <p>
                      {action.apply
                        ? "Apply one purchased credit and keep the recorded lesson outcome."
                        : "Return this lesson to its ordinary billing rules."}
                    </p>
                    <label htmlFor={`coverage-reason-${row.lessonId}`}>
                      Reason{" "}
                      <input
                        id={`coverage-reason-${row.lessonId}`}
                        value={reason}
                        disabled={saving}
                        maxLength={500}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                    <div className="form-actions">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setAction(undefined)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="primary"
                        disabled={saving || reason.trim().length < 3}
                        onClick={() => void resolve()}
                      >
                        {action.apply ? "Confirm credit" : "Confirm release"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {notice && <p role="alert">{notice}</p>}
    </details>
  );
}
