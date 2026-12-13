import { useStudentFinancialOverview } from "../hooks/useStudentFinancialOverview";
import { formatCurrencyAmount, formatMoney } from "../domain/finance";
import { Section } from "./Primitives";
import "./StudentFinancialSummary.css";

export function StudentFinancialSummary({ studentId }: { studentId: string }) {
  const query = useStudentFinancialOverview(studentId);
  const summary = query.isError ? undefined : query.data;
  const money =
    (summary?.balances.length ?? 0) > 1 ? formatCurrencyAmount : formatMoney;
  return (
    <Section title="Account summary">
      {summary ? (
        <>
          {summary.reviewRequired && (
            <p role="status">Some account records need review.</p>
          )}
          <div className="account-metrics">
            {summary.balances
              .filter((balance) => balance.dollarCreditMinor !== 0)
              .map((balance) => (
                <div key={`credit:${balance.currency}`}>
                  <small>Account credit · {balance.currency}</small>
                  <strong>
                    {balance.dollarCreditMinor < 0
                      ? "Review required"
                      : money(balance.dollarCreditMinor, balance.currency)}
                  </strong>
                </div>
              ))}
            <div>
              <small>Active packages</small>
              <strong>{summary.activePackages}</strong>
            </div>
          </div>
          {summary.pendingPayments > 0 && <p>A payment is processing.</p>}
          {summary.renewalExceptions > 0 && (
            <p>
              {summary.renewalExceptions} package renewal(s) need payment or
              activation review.
            </p>
          )}
          {summary.expiringPackages > 0 && (
            <p>{summary.expiringPackages} package(s) expire within 30 days.</p>
          )}
        </>
      ) : (
        <p role={query.isError ? "alert" : "status"}>
          {query.isError
            ? "Review required — financial summary unavailable."
            : "Loading account summary…"}
        </p>
      )}
      {query.isError && (
        <button onClick={() => void query.refetch()}>
          Retry account summary
        </button>
      )}
    </Section>
  );
}
