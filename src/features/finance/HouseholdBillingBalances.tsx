import { DisplayBalanceTotal, DisplayMoney } from "./PreferredMoney";
import { useQueries } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { Section, usePagedList } from "../../components/Primitives";
import { loadCreditCoverage } from "../../data/creditCoverage";
import { loadFinancialOverview } from "../../data/studentWorkspace";
import { financialOverviewQuery } from "../../hooks/useStudentFinancialOverview";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import "./ContextualBilling.css";

export type BillingLearner = { id: string; name: string };
type Overview = Awaited<ReturnType<typeof loadFinancialOverview>>;

export function HouseholdBillingBalances({
  learners,
  title = "Billing by learner",
  allMembers = false,
  nameFilter,
  showLessonCredits = false,
  renderPayer,
  renderActions,
  renderActivity,
}: {
  learners: BillingLearner[];
  title?: string;
  allMembers?: boolean;
  nameFilter?: boolean;
  showLessonCredits?: boolean;
  renderPayer?: (learner: BillingLearner) => ReactNode;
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
    return snapshot.balances.filter(
      (row) => !currency || row.currency === currency,
    );
  }
  const visibleTotals = currencies.flatMap((code) =>
    (!currency || code === currency) && totals.has(code)
      ? [{ code, amount: totals.get(code)! }]
      : [],
  );

  return (
    <Section title={title}>
      {!!matching.length && (
        <div className="contextual-billing-total">
          <strong>
            {activeLearner
              ? "Selected learner amount due"
              : matching.length > page.visible.length
                ? "Amount due for learners shown"
                : allMembers
                  ? "Household amount due"
                  : "Amount due for authorized learners"}
          </strong>
          <div className="billing-amounts total-amounts" role="status">
            {pending ? (
              "Loading balances…"
            ) : incomplete ? (
              "Some balances need review"
            ) : visibleTotals.length ? (
              <DisplayBalanceTotal
                amounts={visibleTotals.map(({ code, amount }) => ({
                  currency: code,
                  minor: amount,
                }))}
              />
            ) : (
              "No recorded amount due"
            )}
          </div>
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
      )}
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
          <div className="table-list contextual-billing-rows">
            {page.visible.map((learner, index) => {
              const snapshot = snapshots[index];
              const credit = credits[index];
              const due = snapshot ? amounts(snapshot) : [];
              return (
                <article key={learner.id}>
                  <div>
                    <strong>{learner.name}</strong>
                    {renderPayer?.(learner)}
                    <div className="billing-amounts">
                      {queries[index].isPending ? (
                        "Loading balance…"
                      ) : !snapshot ? (
                        "Balance unavailable"
                      ) : (
                        <>
                          {snapshot.reviewRequired && (
                            <small>Recorded amounts need review</small>
                          )}
                          {due.length ? (
                            due.map((row) => (
                              <span key={row.currency}>
                                <DisplayMoney
                                  minor={row.dueMinor}
                                  currency={row.currency}
                                />
                              </span>
                            ))
                          ) : (
                            <small>No recorded amount due</small>
                          )}
                        </>
                      )}
                    </div>
                    {snapshot && !currency && (
                      <small>
                        {snapshot.unpaidInvoices} open{" "}
                        {snapshot.unpaidInvoices === 1 ? "invoice" : "invoices"}
                        {!!snapshot.activePackages &&
                          ` · ${snapshot.activePackages} active ${snapshot.activePackages === 1 ? "package" : "packages"}`}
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
                    {snapshot?.balances
                      .filter(
                        (row) =>
                          (!currency || currency === row.currency) &&
                          row.dollarCreditMinor !== 0,
                      )
                      .map((row) => (
                        <small key={row.currency}>
                          {row.dollarCreditMinor < 0
                            ? "Credit needs review"
                            : "Account credit"}{" "}
                          <DisplayMoney
                            minor={row.dollarCreditMinor}
                            currency={row.currency}
                          />
                        </small>
                      ))}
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
