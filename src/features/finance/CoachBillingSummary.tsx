import { DisplayBalanceTotal, DisplayMoney } from "./PreferredMoney";
import { useQuery } from "@tanstack/react-query";
import { useStudentFinancialOverview } from "../../hooks/useStudentFinancialOverview";
import { loadCreditCoverage } from "../../data/creditCoverage";
import { useInvoices } from "../../data/invoices";
import { creditTotals } from "../../domain/credits";
import { studentBalanceMinor } from "../../domain/finance";
import {
  invoiceDue,
  lessonInvoiceFor,
  verifiedInvoiceLesson,
} from "../../domain/invoices";
import type { StudioSnapshot } from "../../domain/model";
import { studioDateKey } from "../../domain/presentation";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import "./InvoiceWorkspace.css";

export function CoachBillingSummary({
  data,
  studentId,
  isDemo,
}: {
  data: StudioSnapshot;
  studentId: string;
  isDemo: boolean;
}) {
  const identity = usePrivateIdentity();
  const overview = useStudentFinancialOverview(studentId, !isDemo);
  const invoices = useInvoices(isDemo, data.invoices);
  const coverage = useQuery({
    queryKey: ["credit-coverage", identity, studentId, 1],
    enabled: !isDemo && !!identity,
    queryFn: ({ signal }) =>
      loadCreditCoverage({ studentId, page: 1, pageSize: 5 }, signal),
  });
  const knownInvoices = (invoices.data ?? []).filter(
    (invoice) => invoice.student_id === studentId,
  );
  const currency = data.settings.currency;
  const today = studioDateKey(new Date(), data.settings.timezone);
  const overdue = knownInvoices.filter(
    (invoice) => invoice.due_date < today && invoiceDue(invoice) > 0,
  );
  const available = isDemo
    ? creditTotals(
        data.packages,
        data.creditEntries,
        data.lessons,
        studentId,
        Date.now(),
        data.lessonParticipants,
      ).available
    : coverage.isError
      ? undefined
      : coverage.data?.summary.available;
  const verifiedLessons = isDemo
    ? data.lessons.filter(
        (lesson) =>
          verifiedInvoiceLesson(data, lesson, studentId) &&
          !lessonInvoiceFor(
            knownInvoices.filter((invoice) => invoice.status !== "draft"),
            lesson.id,
          ),
      )
    : [];
  const demoTotal =
    verifiedLessons.reduce((sum, lesson) => sum + lesson.priceMinor!, 0) +
    knownInvoices.reduce((sum, invoice) => sum + invoiceDue(invoice), 0);
  const balances = isDemo
    ? [
        {
          currency,
          dueMinor: demoTotal,
          dollarCreditMinor: studentBalanceMinor(
            studentId,
            data.payments,
            currency,
          ),
        },
      ]
    : overview.data?.balances;

  return (
    <div className="coach-billing-metrics" aria-label="Billing summary">
      <div className="coach-billing-due">
        <small>Amount due</small>
        {overview.isError ? (
          <strong>Unavailable</strong>
        ) : (
          <>
            {overview.data?.reviewRequired && (
              <small>Recorded amounts need review</small>
            )}
            <div className="billing-amounts total-amounts">
              {balances?.length ? (
                <DisplayBalanceTotal
                  amounts={balances.map(({ dueMinor, currency }) => ({
                    minor: dueMinor,
                    currency,
                  }))}
                />
              ) : balances ? (
                <strong>No recorded amount due</strong>
              ) : (
                <strong>Loading…</strong>
              )}
            </div>
          </>
        )}
        {!!overview.data?.pendingPayments && <small>Payment processing</small>}
        {invoices.error ? (
          <small>Invoice status unavailable</small>
        ) : (
          overdue.length > 0 && (
            <small className="billing-overdue">
              {overdue.length} overdue{" "}
              {overdue.length === 1 ? "invoice" : "invoices"}
            </small>
          )
        )}
      </div>
      <div>
        <small>Available lesson credits</small>
        <strong>
          {coverage.isError
            ? "Unavailable"
            : coverage.data?.summary.needsReview
              ? "Needs review"
              : (available ?? "Loading…")}
        </strong>
        {!!coverage.data?.summary.reserved && (
          <small>{coverage.data.summary.reserved} reserved</small>
        )}
        {!!overview.data?.expiringPackages && (
          <small>{overview.data.expiringPackages} expiring soon</small>
        )}
      </div>
      {!overview.isError &&
        balances?.some(({ dollarCreditMinor }) => dollarCreditMinor !== 0) && (
          <div>
            <small>Account credit</small>
            <div className="billing-amounts">
              {balances
                .filter(({ dollarCreditMinor }) => dollarCreditMinor !== 0)
                .map(({ dollarCreditMinor, currency }) => (
                  <strong key={currency}>
                    <DisplayMoney
                      minor={dollarCreditMinor}
                      currency={currency}
                    />
                    {dollarCreditMinor < 0 && <small>Needs review</small>}
                  </strong>
                ))}
            </div>
          </div>
        )}
    </div>
  );
}
