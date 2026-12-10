import { useQueries } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { Section, usePagedList } from "../../components/Primitives";
import { loadCreditCoverage } from "../../data/creditCoverage";
import { loadFinancialOverview } from "../../data/studentWorkspace";
import { formatMoney } from "../../domain/finance";
import { financialOverviewQuery } from "../../hooks/useStudentFinancialOverview";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import "./ContextualBilling.css";

export type BillingLearner = { id: string; name: string };
type Overview = Awaited<ReturnType<typeof loadFinancialOverview>>;

export function HouseholdBillingBalances({
  learners,
  title = "Billing by learner",
  nameFilter,
  showLessonCredits = false,
  renderActions,
  renderActivity,
}: {
  learners: BillingLearner[];
  title?: string;
  nameFilter?: boolean;
  showLessonCredits?: boolean;
  renderActions: (learner: BillingLearner) => ReactNode;
  renderActivity?: (scope: {
    learners: BillingLearner[];
    currency: string;
  }) => ReactNode;
}) {
  const identity = usePrivateIdentity();
  const fields = useId();
  const [learnerId, setLearnerId] = useState("");
  const [currency, setCurrency] = useState("");
  const unique = [
    ...new Map(learners.map((learner) => [learner.id, learner])).values(),
  ];
  const activeLearner = unique.some(({ id }) => id === learnerId)
    ? learnerId
    : "";
  const matching = unique.filter(
    (learner) => !activeLearner || learner.id === activeLearner,
  );
  const page = usePagedList(matching, 5);
  const queries = useQueries({
    queries: page.visible.map(({ id }) => financialOverviewQuery(identity, id)),
  });
  const credits = useQueries({
    queries: showLessonCredits
      ? page.visible.map(({ id }) => ({
          queryKey: ["credit-coverage", identity, id, 1],
          enabled: !!identity,
          queryFn: ({ signal }: { signal: AbortSignal }) =>
            loadCreditCoverage({ studentId: id, page: 1, pageSize: 5 }, signal),
        }))
      : [],
  });
  const snapshots = queries.map((query) =>
    query.isError ? undefined : query.data,
  );
  const totals = new Map<string, number>();
  for (const snapshot of snapshots) {
    for (const balance of snapshot?.balances ?? []) {
      totals.set(
        balance.currency,
        (totals.get(balance.currency) ?? 0) + balance.dueMinor,
      );
    }
  }
  const pending = queries.some((query) => query.isPending);
  const incomplete = snapshots.some(
    (snapshot) => !snapshot || snapshot.reviewRequired,
  );
  const currencies = [
    ...new Set([...totals.keys(), ...(currency ? [currency] : [])]),
  ].sort();

  function amounts(snapshot: Overview) {
    const visible = snapshot.balances.filter(
      (row) => !currency || row.currency === currency,
    );
    return visible.length
      ? visible
          .map(
            (row) =>
              formatMoney(row.dueMinor, row.currency) + " " + row.currency,
          )
          .join(" · ")
      : currency
        ? `No recorded amount due in ${currency}`
        : "No recorded amount due";
  }

  return (
    <Section title={title}>
      {unique.length > 1 && (
        <div className="contextual-billing-filters">
          {nameFilter && (
            <label htmlFor={fields + "-learner"}>
              Learner
              <select
                id={fields + "-learner"}
                value={activeLearner}
                onChange={(event) => {
                  setLearnerId(event.target.value);
                  page.setPage(1);
                }}
              >
                <option value="">All learners</option>
                {unique.map((learner) => (
                  <option key={learner.id} value={learner.id}>
                    {learner.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {currencies.length > 1 && (
            <label htmlFor={fields + "-currency"}>
              Currency
              <select
                id={fields + "-currency"}
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
              >
                <option value="">All currencies</option>
                {currencies.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {!matching.length ? (
        <p>No active learners.</p>
      ) : (
        <>
          <div className="contextual-billing-total">
            <strong>
              {matching.length > page.visible.length
                ? "Amount due for learners shown"
                : "Amount due"}
            </strong>
            <span role="status">
              {pending
                ? "Loading balances…"
                : incomplete
                  ? "Some balances need review"
                  : [...totals]
                      .filter(([code]) => !currency || code === currency)
                      .map(
                        ([code, amount]) =>
                          formatMoney(amount, code) + " " + code,
                      )
                      .join(" · ") || "No recorded amount due"}
            </span>
            {queries.some((query) => query.isError) && (
              <button
                type="button"
                onClick={() =>
                  queries.forEach((query) => {
                    if (query.isError) void query.refetch();
                  })
                }
              >
                Retry balances
              </button>
            )}
          </div>
          <div className="table-list contextual-billing-rows">
            {page.visible.map((learner, index) => {
              const snapshot = snapshots[index];
              const credit = credits[index];
              return (
                <article key={learner.id}>
                  <div>
                    <strong>{learner.name}</strong>
                    <small>
                      {queries[index].isPending
                        ? "Loading balance…"
                        : !snapshot
                          ? "Balance unavailable"
                          : snapshot.reviewRequired
                            ? `Needs review · Recorded: ${amounts(snapshot)}`
                            : amounts(snapshot)}
                    </small>
                    {snapshot && !currency && (
                      <small>
                        {snapshot.unpaidInvoices} open{" "}
                        {snapshot.unpaidInvoices === 1 ? "invoice" : "invoices"}{" "}
                        · {snapshot.activePackages} active{" "}
                        {snapshot.activePackages === 1 ? "package" : "packages"}
                        {!!snapshot.pendingPayments && " · Payment processing"}
                        {!!snapshot.expiringPackages &&
                          " · Packages expiring soon"}
                      </small>
                    )}
                    {credit && (
                      <small>
                        Lesson credits ·{" "}
                        {credit.isError
                          ? "Unavailable"
                          : credit.data?.summary.needsReview
                            ? "Needs review"
                            : credit.data
                              ? `${credit.data.summary.available} available · ${credit.data.summary.reserved} reserved`
                              : "Loading…"}
                      </small>
                    )}
                    {!!snapshot?.balances.some(
                      ({ dollarCreditMinor }) => dollarCreditMinor !== 0,
                    ) && (
                      <small>
                        Account credit ·{" "}
                        {snapshot.balances
                          .filter(
                            (row) =>
                              (!currency || currency === row.currency) &&
                              row.dollarCreditMinor !== 0,
                          )
                          .map((row) =>
                            row.dollarCreditMinor < 0
                              ? "Needs review"
                              : formatMoney(
                                  row.dollarCreditMinor,
                                  row.currency,
                                ) +
                                " " +
                                row.currency,
                          )
                          .join(" · ") || "None in selected currency"}
                      </small>
                    )}
                  </div>
                  <div className="contextual-billing-actions">
                    {renderActions(learner)}
                  </div>
                </article>
              );
            })}
          </div>
          {page.pageCount > 1 && (
            <div className="form-actions" aria-label="Billing learner pages">
              <button
                type="button"
                disabled={page.page === 1}
                onClick={() => page.setPage(page.page - 1)}
              >
                Previous learners
              </button>
              <button
                type="button"
                disabled={page.page === page.pageCount}
                onClick={() => page.setPage(page.page + 1)}
              >
                More learners
              </button>
            </div>
          )}
        </>
      )}
      {!!page.visible.length &&
        renderActivity?.({ learners: page.visible, currency })}
    </Section>
  );
}
