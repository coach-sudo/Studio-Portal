import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { BillingLearner } from "./HouseholdBillingBalances";
import { DisplayMoney } from "./PreferredMoney";
import { formatStudioDate } from "../../domain/presentation";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import { supabase } from "../../lib/supabase";

const pageSize = 10;
type Entry = {
  id: string;
  student_id: string;
  external_reference: string | null;
};

export function HouseholdPaymentHistory({
  studioId,
  timezone,
  learners,
  currency,
  renderReceipt,
}: {
  studioId: string;
  timezone: string;
  learners: BillingLearner[];
  currency: string;
  renderReceipt: (entry: Entry) => ReactNode;
}) {
  const identity = usePrivateIdentity();
  const [open, setOpen] = useState(false);
  const learnerIds = learners.map(({ id }) => id).sort();
  const scope = JSON.stringify([identity, studioId, learnerIds, currency]);
  const [selection, setSelection] = useState({ scope: "", page: 0 });
  const page = selection.scope === scope ? selection.page : 0;
  const history = useQuery({
    queryKey: [
      "household-payment-history",
      identity,
      studioId,
      learnerIds,
      currency,
      page,
    ],
    enabled: open && !!identity && learnerIds.length > 0,
    queryFn: async ({ signal }) => {
      const session = await supabase?.auth.getSession();
      if (!supabase || session?.data.session?.user.id !== identity)
        throw new Error("Sign in to view payment history.");
      const start = page * pageSize;
      let query = supabase
        .from("payment_entries")
        .select(
          "id,student_id,kind,amount_minor,currency,created_at,external_reference,students!inner(studio_id)",
        )
        .in("student_id", learnerIds)
        .eq("students.studio_id", studioId)
        .in("kind", ["payment", "refund"])
        .eq("account_credit", false);
      if (currency) query = query.eq("currency", currency);
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(start, start + pageSize)
        .abortSignal(signal);
      if (error) throw error;
      return {
        entries: data.slice(0, pageSize),
        hasMore: data.length > pageSize,
      };
    },
  });
  const rows = history.isError ? undefined : history.data;

  return (
    <details
      className="disclosure-section"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Household payment history</summary>
      {open && (
        <>
          {history.isPending && <p role="status">Loading payment history…</p>}
          {history.isError && (
            <p role="alert">
              Payment history could not load.{" "}
              <button type="button" onClick={() => void history.refetch()}>
                Retry history
              </button>
            </p>
          )}
          {rows?.entries.length === 0 && <p>No payments or refunds to show.</p>}
          <div className="table-list contextual-billing-rows">
            {rows?.entries.map((entry) => (
              <article key={entry.id}>
                <div>
                  <strong>
                    {learners.find(({ id }) => id === entry.student_id)?.name}
                  </strong>
                  <small>
                    {entry.kind === "refund" ? "Refund" : "Payment"} ·{" "}
                    {formatStudioDate(entry.created_at, timezone)}
                  </small>
                </div>
                <div className="contextual-billing-actions">
                  <strong>
                    <DisplayMoney
                      minor={entry.amount_minor}
                      currency={entry.currency}
                      date={entry.created_at}
                    />
                  </strong>
                  {renderReceipt(entry)}
                </div>
              </article>
            ))}
          </div>
          {(page > 0 || rows?.hasMore) && (
            <div
              className="form-actions"
              aria-label="Household payment history pages"
            >
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setSelection({ scope, page: page - 1 })}
              >
                Previous payments
              </button>
              <button
                type="button"
                disabled={!rows?.hasMore}
                onClick={() => setSelection({ scope, page: page + 1 })}
              >
                More payments
              </button>
            </div>
          )}
        </>
      )}
    </details>
  );
}
