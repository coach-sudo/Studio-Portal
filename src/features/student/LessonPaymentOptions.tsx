import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Dialog, EmptyState, Section } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { useInvoices } from "../../data/invoices";
import { useSearchIdentity } from "../../data/globalSearch";
import { formatMoney } from "../../domain/finance";
import { invoiceDue } from "../../domain/invoices";
import {
  formatCalendarDateKey,
  formatStudioDateTime,
  studioDateKey,
} from "../../domain/presentation";
import type { Lesson, StudioSnapshot } from "../../domain/model";
import { portalContextLink } from "../../domain/coachingContext";
import {
  trainingArrangement,
  trainingObligations,
  type LessonObligation,
} from "../../domain/trainingArrangement";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useTrainingPayers } from "./useTrainingPayers";
import { useDirectLessonOptions } from "./useDirectLessonOptions";
import "./LessonPaymentOptions.css";

interface CheckoutResult {
  id: string;
  status: "open" | "processing" | "settled" | "expired" | "failed" | "review";
  url?: string;
}

type VerifiedLessonQuote = {
  description: string;
  date: string;
  currency: string;
  version: number;
  amountMinor: number;
};

type PayableLesson = LessonObligation & {
  directTerms?: string;
  paidMinor?: number;
};
const lineKey = (item: PayableLesson) =>
  item.directTerms
    ? `direct:${item.lessonId}`
    : `${item.invoiceId}:${item.lineId}`;

const paymentNotice: Record<
  Exclude<CheckoutResult["status"], "open">,
  string
> = {
  processing:
    "Your payment is processing. Check its status before paying again.",
  settled: "Payment confirmed. Your selected lessons have been paid.",
  expired:
    "This payment link has expired. Review the current balances to make a new payment.",
  failed: "The payment failed. You can select the lessons again and retry.",
  review: "The studio needs to review this payment.",
};

export function LessonPaymentOptions({
  data,
  isDemo,
  studentId,
  lesson,
  hasPackages,
  householdStudentIds = [],
}: {
  data: StudioSnapshot;
  isDemo: boolean;
  studentId: string;
  lesson?: Lesson;
  hasPackages: boolean;
  householdStudentIds?: readonly string[];
}) {
  const [params, setParams] = useSearchParams();
  const navigationState = useLocation().state;
  const queryClient = useQueryClient();
  const identity = useSearchIdentity();
  const selectedLesson = params.get("lesson");
  const upcomingOnly = params.get("upcoming") === "1";
  const attemptId = params.get("attempt");
  const {
    data: invoices,
    isLoading,
    error,
    refetch,
  } = useInvoices(isDemo, data.invoices, true);
  const studioInvoices = (invoices ?? []).filter(
    (invoice) => invoice.studio_id === data.studioId,
  );
  const invoiceById = new Map(
    studioInvoices.map((invoice) => [invoice.id, invoice]),
  );
  const today = studioDateKey(new Date(), data.settings.timezone);
  const studentIds = [
    ...new Set([
      studentId,
      ...householdStudentIds,
      ...studioInvoices.flatMap((invoice) =>
        ["open", "partially_paid"].includes(invoice.status)
          ? [invoice.student_id]
          : [],
      ),
    ]),
  ]
    .sort()
    .slice(0, 50);
  const payer = useTrainingPayers(
    studentId,
    studentIds,
    !isDemo && Boolean(invoices),
  );
  const direct = useDirectLessonOptions(
    studentId,
    selectedLesson || upcomingOnly ? [studentId] : studentIds,
    !isDemo && !attemptId && Boolean(payer.data?.ready),
    selectedLesson ?? undefined,
    upcomingOnly,
  );
  const attempt = useQuery({
    queryKey: ["training-payment-attempt", identity, attemptId, studentId],
    enabled: !isDemo && Boolean(attemptId && identity),
    retry: false,
    queryFn: async () =>
      (
        await studioCommand(
          "invoices",
          {
            command: "training_status",
            entityId: attemptId ?? undefined,
            expectedVersion: 0,
            reason: "Check selected lesson payment status",
          },
          identity ?? undefined,
        )
      ).resource as CheckoutResult,
    refetchInterval: (query) =>
      query.state.data?.status === "processing" ? 4000 : false,
  });
  const canUseSelection = isDemo || Boolean(payer.data?.ready);
  const payableStudents = isDemo ? [studentId] : (payer.data?.studentIds ?? []);
  const studentInvoices = studioInvoices.filter(
    (invoice) => invoice.student_id === studentId,
  );
  const arrangement = trainingArrangement(data, studentId);
  const upcomingIds = new Set(
    arrangement.upcoming.map(({ lesson }) => lesson.id),
  );
  const currentObligations = trainingObligations(
    studentInvoices,
    studentId,
    arrangement,
  ).filter(
    (item) =>
      (!selectedLesson || item.lessonId === selectedLesson) &&
      (!upcomingOnly || upcomingIds.has(item.lessonId)),
  );
  const unbilled = useQuery({
    queryKey: ["training-verified-lesson", identity, studentId, selectedLesson],
    enabled: Boolean(
      identity &&
      selectedLesson &&
      !attemptId &&
      payer.data?.ready &&
      payableStudents.includes(studentId) &&
      !currentObligations.length &&
      data.settings.bookingDefaults.allowLearnerLessonInvoices &&
      !direct.data?.enabled &&
      !direct.isLoading &&
      !direct.isError,
    ),
    retry: false,
    queryFn: async () => {
      const { resource } = await studioCommand(
        "invoices",
        {
          command: "training_invoice_quote",
          expectedVersion: 0,
          payload: { studentId, lessonId: selectedLesson },
          reason: "Review an existing lesson price",
        },
        identity ?? undefined,
      );
      return resource?.version !== undefined
        ? (resource as VerifiedLessonQuote)
        : null;
    },
  });
  const householdObligations =
    selectedLesson || upcomingOnly
      ? []
      : payableStudents
          .filter((id) => id !== studentId)
          .flatMap((id) => trainingObligations(studioInvoices, id));
  const obligations: PayableLesson[] = [
    ...currentObligations,
    ...householdObligations,
    ...(direct.data?.items ?? []).map((item): PayableLesson => ({
      ...item,
      invoiceId: "",
      invoiceVersion: 0,
      invoiceNumber: "",
      lineId: item.lessonId,
      directTerms: item.terms,
      amountMinor: item.remainingMinor,
      adjustmentsMinor: 0,
      eligible: true,
      pending: false,
    })),
  ];
  const eligible = obligations.filter(
    (item) => item.eligible && payableStudents.includes(item.studentId),
  );
  const [editedSelection, setEditedSelection] = useState<{
    scope: string;
    keys: string[];
  }>();
  const scope = `${identity}:${studentId}:${selectedLesson ?? ""}:${upcomingOnly}:${attemptId ?? ""}`;
  const keys =
    editedSelection?.scope === scope
      ? editedSelection.keys
      : selectedLesson
        ? eligible.map(lineKey)
        : [];
  const selected = eligible.filter((item) => keys.includes(lineKey(item)));
  const currencies = new Set(selected.map((item) => item.currency));
  const mixed =
    new Set(selected.map((item) => Boolean(item.directTerms))).size > 1;
  const total = selected.reduce((sum, item) => sum + item.amountMinor, 0);
  const [review, setReview] = useState<{
    scope: string;
    signature: string;
    rows: PayableLesson[];
  }>();
  const signature = JSON.stringify(
    selected.map((item) => [
      lineKey(item),
      item.invoiceVersion,
      item.amountMinor,
      item.currency,
      item.directTerms,
    ]),
  );
  const reviewing = review?.scope === scope ? review : undefined;
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const settlement = attempt.data?.status;
  useEffect(() => {
    if (!settlement || settlement === "open" || settlement === "processing")
      return;
    void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    void queryClient.invalidateQueries({
      queryKey: ["training-payment-payers"],
    });
    void queryClient.invalidateQueries({
      queryKey: ["household-payment-history"],
    });
    void queryClient.invalidateQueries({
      queryKey: ["training-direct-options"],
    });
    void invalidateStudioDomains(queryClient, [
      "finance",
      "lessons",
      "booking",
    ]);
  }, [queryClient, settlement]);

  const readyLegacyInvoices = studentInvoices.filter(
    (invoice) =>
      !invoice.checkout_key?.startsWith("training:") &&
      invoiceDue(invoice) > 0 &&
      (!upcomingOnly ||
        invoice.items.every(
          (line) =>
            line.cancelled ||
            (line.kind === "service" &&
              line.lessonIds.length === 1 &&
              upcomingIds.has(line.lessonIds[0])),
        )) &&
      (!selectedLesson ||
        (invoice.items.filter((line) => !line.cancelled).length === 1 &&
          invoice.items.some(
            (line) =>
              !line.cancelled &&
              line.kind === "service" &&
              line.lessonIds.length === 1 &&
              line.lessonIds[0] === selectedLesson,
          ))),
  );
  const noAttempt = new URLSearchParams(params);
  noAttempt.delete("attempt");

  function select(next: string[]) {
    setEditedSelection({ scope, keys: next });
  }
  function showAttempt(id: string) {
    const next = new URLSearchParams(params);
    next.set("attempt", id);
    setParams(next, { replace: true, state: navigationState });
  }
  async function startPayment() {
    if (
      reviewing?.signature !== signature ||
      !selected.length ||
      currencies.size !== 1 ||
      mixed ||
      checkoutBusy
    )
      return;
    if (isDemo) {
      setReview(undefined);
      setNotice("Demo mode does not open a payment provider.");
      return;
    }
    const id = crypto.randomUUID();
    setNotice("");
    setCheckoutBusy(true);
    try {
      const { resource } = await studioCommand("invoices", {
        command: selected[0].directTerms
          ? "training_start_direct"
          : "training_start",
        expectedVersion: 0,
        idempotencyKey: id,
        payload: {
          studentId,
          items: selected.map((item) =>
            item.directTerms
              ? {
                  studentId: item.studentId,
                  lessonId: item.lessonId,
                  amountMinor: item.amountMinor,
                  currency: item.currency,
                  terms: item.directTerms,
                }
              : {
                  invoiceId: item.invoiceId,
                  invoiceVersion: item.invoiceVersion,
                  lineId: item.lineId,
                  lessonId: item.lessonId,
                  amountMinor: item.amountMinor,
                },
          ),
        },
        reason: "Payer confirmed selected lesson balances",
      });
      showAttempt(id);
      if (resource.url) window.location.assign(resource.url);
    } catch (error) {
      setReview(undefined);
      setNotice(
        error instanceof Error ? error.message : "Unable to start payment.",
      );
      // A provider session may have been created despite a lost response. The
      // available-attempt list will recover the same reservation.
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      void queryClient.invalidateQueries({
        queryKey: ["training-direct-options"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["training-payment-payers"],
      });
    } finally {
      setCheckoutBusy(false);
    }
  }
  async function cancelPayment() {
    if (!attemptId || checkoutBusy) return;
    setCheckoutBusy(true);
    setNotice("");
    try {
      await studioCommand("invoices", {
        command: "training_cancel",
        entityId: attemptId,
        expectedVersion: 0,
        reason: "Payer closed selected lesson checkout",
      });
      await attempt.refetch();
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Unable to close this payment.",
      );
    } finally {
      setCheckoutBusy(false);
    }
  }
  async function prepareInvoice(quote: VerifiedLessonQuote) {
    if (!selectedLesson || checkoutBusy) return;
    setCheckoutBusy(true);
    setNotice("");
    try {
      const { resource } = await studioCommand(
        "invoices",
        {
          command: "training_invoice_issue",
          expectedVersion: quote.version,
          payload: {
            studentId,
            lessonId: selectedLesson,
            version: quote.version,
            amountMinor: quote.amountMinor,
          },
          reason:
            "Payer approved creating the invoice at the verified lesson price",
        },
        identity ?? undefined,
      );
      if (!resource?.invoiceId)
        throw new Error(
          "The studio needs to review this lesson before you can pay.",
        );
      await refetch();
      void invalidateStudioDomains(queryClient, ["lessons", "finance"]);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "The invoice could not be prepared.",
      );
      await unbilled.refetch();
    } finally {
      setCheckoutBusy(false);
    }
  }
  const makeLink = (change: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(change)) next.set(key, value);
    return { search: next.toString() };
  };
  const invoicesAvailable =
    (!canUseSelection || isDemo) &&
    Boolean(readyLegacyInvoices.length) &&
    (isDemo || payableStudents.includes(studentId));
  const showEmpty =
    !isLoading &&
    !error &&
    !payer.isLoading &&
    !attemptId &&
    !obligations.length &&
    !invoicesAvailable &&
    !unbilled.isLoading &&
    !direct.isLoading &&
    !unbilled.data;
  const showSelection =
    canUseSelection && Boolean(obligations.length) && !attemptId;
  const canPickAll =
    eligible.length > 1 &&
    eligible.length <= 50 &&
    new Set(eligible.map((item) => Boolean(item.directTerms))).size === 1 &&
    new Set(eligible.map((item) => item.currency)).size === 1;

  return (
    <Section title="Pay for my lesson" marked>
      {lesson && (
        <p>
          <strong>{lesson.topic}</strong> ·{" "}
          {formatStudioDateTime(lesson.startsAt, data.settings.timezone)}
        </p>
      )}
      {(isLoading || payer.isLoading || attempt.isLoading) && (
        <p role="status">Checking lesson payments…</p>
      )}
      {error && (
        <p role="alert">
          Invoices are unavailable.{" "}
          <button type="button" onClick={() => void refetch()}>
            Retry
          </button>
        </p>
      )}
      {payer.error && (
        <p role="alert">
          Payer access could not be verified.{" "}
          <button type="button" onClick={() => void payer.refetch()}>
            Retry
          </button>
        </p>
      )}
      {direct.isError && (
        <p role="alert">
          Direct lesson balances could not be checked.{" "}
          <button type="button" onClick={() => void direct.refetch()}>
            Retry
          </button>
        </p>
      )}
      {direct.data?.hasMore && (
        <p>
          Showing the first 50 payable lessons. Open a lesson from your schedule
          to review it individually.
        </p>
      )}
      {notice && (
        <p className="portal-notice" role="status">
          {notice}
        </p>
      )}
      {unbilled.isLoading && (
        <p role="status">Checking the saved lesson price…</p>
      )}
      {!obligations.length && unbilled.data && !attemptId && (
        <div className="training-payment-review">
          <p>
            <strong>{unbilled.data.description}</strong> ·{" "}
            {formatCalendarDateKey(unbilled.data.date)} ·{" "}
            {formatMoney(unbilled.data.amountMinor, unbilled.data.currency)}
          </p>
          <p>Prepare the invoice to review the full balance before payment.</p>
          <button
            type="button"
            className="primary"
            disabled={checkoutBusy}
            onClick={() => unbilled.data && void prepareInvoice(unbilled.data)}
          >
            Prepare invoice
          </button>
        </div>
      )}
      {!attemptId &&
        payer.data?.attempts.map((saved) => (
          <p key={saved.id}>
            <Link
              to={makeLink({ attempt: saved.id, student: saved.studentId })}
              state={navigationState}
            >
              {saved.status === "review"
                ? "View payment under review"
                : "Resume open lesson payment"}
            </Link>
          </p>
        ))}
      {attemptId && (
        <div className="training-payment-outcome">
          {attempt.error && (
            <p role="alert">
              This payment attempt is unavailable. Return to lesson payments to
              check current balances.
            </p>
          )}
          {attempt.data?.status === "open" ? (
            <>
              <p>Your lesson payment is open.</p>
              <div className="page-actions">
                {attempt.data.url && (
                  <a className="button-link primary" href={attempt.data.url}>
                    Resume secure checkout
                  </a>
                )}
                <button
                  type="button"
                  disabled={checkoutBusy}
                  onClick={() => void cancelPayment()}
                >
                  Close checkout
                </button>
              </div>
            </>
          ) : (
            settlement &&
            settlement !== "open" && (
              <p role="status">{paymentNotice[settlement]}</p>
            )
          )}
          <Link to={{ search: noAttempt.toString() }} state={navigationState}>
            Back to lesson payments
          </Link>
        </div>
      )}
      {showSelection && (
        <>
          <fieldset className="training-payment-picker">
            <legend>
              {selectedLesson ? "Lesson balance" : "Choose lessons to pay for"}
            </legend>
            {canPickAll && (
              <button
                type="button"
                onClick={() =>
                  select(
                    selected.length === eligible.length
                      ? []
                      : eligible.map(lineKey),
                  )
                }
              >
                {selected.length === eligible.length
                  ? "Clear selection"
                  : "Select all eligible lessons"}
              </button>
            )}
            {obligations.map((item) => {
              const invoice = invoiceById.get(item.invoiceId);
              const paid =
                item.paidMinor ??
                invoice?.items.find((line) => line.id === item.lineId)
                  ?.paidMinor ??
                0;
              const status = item.pending
                ? "Payment processing"
                : !item.eligible
                  ? "Needs billing review"
                  : !payableStudents.includes(item.studentId)
                    ? "Your designated payer manages this payment"
                    : invoice && invoice.due_date < today
                      ? "Payment overdue"
                      : paid > 0
                        ? "Balance remaining"
                        : "Payment needed";
              return (
                <label
                  className="training-payment-line"
                  key={lineKey(item)}
                  htmlFor={`obligation-${lineKey(item)}`}
                >
                  <input
                    id={`obligation-${lineKey(item)}`}
                    type="checkbox"
                    checked={selected.some(
                      (row) => lineKey(row) === lineKey(item),
                    )}
                    disabled={
                      checkoutBusy ||
                      !item.eligible ||
                      !payableStudents.includes(item.studentId)
                    }
                    onChange={(event) =>
                      select(
                        event.target.checked
                          ? [...keys, lineKey(item)]
                          : keys.filter((key) => key !== lineKey(item)),
                      )
                    }
                  />
                  <span>
                    <strong>{item.description}</strong>
                    <small>
                      {formatCalendarDateKey(item.date)}
                      {item.invoiceNumber && ` · ${item.invoiceNumber}`}
                      {item.studentId !== studentId
                        ? ` · ${item.studentName ?? "Household lesson"}`
                        : ""}
                    </small>
                    <small>{status}</small>
                    {item.adjustmentsMinor > 0 && (
                      <small>
                        Adjusted by{" "}
                        {formatMoney(item.adjustmentsMinor, item.currency)}
                      </small>
                    )}
                  </span>
                  <strong>
                    {formatMoney(item.amountMinor, item.currency)}
                  </strong>
                </label>
              );
            })}
          </fieldset>
          {selected.length > 0 && (
            <div className="training-payment-review">
              {mixed ? (
                <p role="alert">
                  Review invoiced lessons and direct lesson balances as separate
                  payments.
                </p>
              ) : currencies.size > 1 ? (
                <p role="alert">Choose one currency for each payment.</p>
              ) : (
                <p aria-live="polite">
                  <strong>
                    {selected.length}{" "}
                    {selected.length === 1 ? "lesson" : "lessons"} selected ·{" "}
                    {formatMoney(total, selected[0].currency)} total
                  </strong>
                </p>
              )}
              <button
                type="button"
                className="primary"
                disabled={
                  checkoutBusy ||
                  mixed ||
                  currencies.size !== 1 ||
                  selected.length > 50
                }
                onClick={() => setReview({ scope, signature, rows: selected })}
              >
                Review payment
              </button>
            </div>
          )}
        </>
      )}
      {reviewing && (
        <Dialog
          title="Review selected lessons"
          className="training-payment-confirmation"
          description="Confirm the lesson balances before continuing to Stripe."
          onClose={() => {
            if (!checkoutBusy) setReview(undefined);
          }}
        >
          {reviewing.signature !== signature && (
            <p role="alert">
              The balance changed. Return to the selection and review the
              updated amount.
            </p>
          )}
          <div className="training-payment-confirmation-grid">
            {/* eslint-disable jsx-a11y/no-noninteractive-tabindex -- The scrollable payment review needs keyboard focus. */}
            <div
              className="training-payment-review-list"
              role="region"
              aria-label="Lessons in this payment"
              tabIndex={0}
            >
              {reviewing.rows.map((row) => (
                <div className="training-payment-review-row" key={lineKey(row)}>
                  <div>
                    <strong>{row.description}</strong>
                    <small>
                      {formatCalendarDateKey(row.date)}
                      {row.invoiceNumber && ` · ${row.invoiceNumber}`}
                      {row.studentName ? ` · ${row.studentName}` : ""}
                    </small>
                  </div>
                  <strong>{formatMoney(row.amountMinor, row.currency)}</strong>
                </div>
              ))}
            </div>
            {/* eslint-enable jsx-a11y/no-noninteractive-tabindex */}
            <div className="training-payment-total">
              <p>
                <strong>
                  Total{" "}
                  {formatMoney(
                    reviewing.rows.reduce(
                      (sum, row) => sum + row.amountMinor,
                      0,
                    ),
                    reviewing.rows[0].currency,
                  )}
                </strong>
              </p>
              <p>One-time payment. You can pay without saving a card.</p>
            </div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              disabled={checkoutBusy}
              onClick={() => setReview(undefined)}
            >
              Back to selection
            </button>
            <button
              type="button"
              className="primary"
              disabled={checkoutBusy || reviewing.signature !== signature}
              onClick={() => void startPayment()}
            >
              {checkoutBusy
                ? "Opening checkout…"
                : "Continue to secure checkout"}
            </button>
          </div>
        </Dialog>
      )}
      {!attemptId && invoicesAvailable && (
        <div className="page-actions">
          {readyLegacyInvoices.map((invoice) => (
            <Link
              key={invoice.id}
              className="button-link"
              to={makeLink({ invoice: invoice.id })}
              state={navigationState}
            >
              {invoice.checkout_key ? "Open payment status" : "Pay invoice"}
              {!selectedLesson && ` ${invoice.number}`}
            </Link>
          ))}
        </div>
      )}
      {showEmpty && (
        <EmptyState
          title={
            selectedLesson
              ? "No payable balance for this lesson"
              : "No eligible lesson balances"
          }
          detail={
            selectedLesson
              ? "Check with the studio if you expected a payment to be due."
              : "You can review past invoices and available packages in Payments."
          }
        />
      )}
      {!canUseSelection &&
        obligations.length > 0 &&
        !invoicesAvailable &&
        !attemptId && (
          <p>
            {payableStudents.includes(studentId)
              ? "Exact lesson checkout is currently unavailable. Ask the studio to review these balances."
              : "Your designated payer can manage the lesson balance."}
          </p>
        )}
      <div className="page-actions">
        {hasPackages && (
          <a href="#lesson-packages" className="button-link">
            Compare packages
          </a>
        )}
        {selectedLesson && showEmpty && (
          <Link to={portalContextLink("/portal/inbox", studentId)}>
            Message the studio
          </Link>
        )}
      </div>
    </Section>
  );
}
