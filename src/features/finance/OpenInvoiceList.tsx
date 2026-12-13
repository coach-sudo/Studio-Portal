import { Link, useLocation } from "react-router-dom";
import { Section, Status } from "../../components/Primitives";
import { DisplayMoney } from "./PreferredMoney";
import { formatCurrencyAmount } from "../../domain/finance";
import {
  hasOpenInvoiceBalance,
  invoiceDue,
  type Invoice,
} from "../../domain/invoices";
import { formatStudioDate } from "../../domain/presentation";
import "./ContextualBilling.css";

export function OpenInvoiceList({
  invoices,
  today,
  invoiceLink,
  allLink,
  primaryOriginal = false,
}: {
  invoices: Invoice[] | undefined;
  today: string;
  invoiceLink: (invoice: Invoice) => string;
  allLink: string;
  primaryOriginal?: boolean;
}) {
  const { state } = useLocation();
  const open =
    invoices
      ?.filter(hasOpenInvoiceBalance)
      .sort(
        (a, b) =>
          a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id),
      ) ?? [];
  if (!open.length) return null;
  return (
    <Section
      title="Open invoices"
      aside={
        open.length > 3 && (
          <Link state={state} to={allLink}>
            All invoices
          </Link>
        )
      }
    >
      <div className="table-list contextual-billing-rows">
        {open.slice(0, 3).map((invoice) => (
          <article key={invoice.id}>
            <div>
              <strong>{invoice.number}</strong>
              <small>
                Due {formatStudioDate(invoice.due_date + "T12:00:00Z", "UTC")}
              </small>
            </div>
            <div className="contextual-billing-actions">
              {invoice.due_date < today ? (
                <Status tone="warn">Overdue</Status>
              ) : null}
              {invoice.checkout_key ? (
                <Status tone="neutral">Payment processing</Status>
              ) : invoice.status === "partially_paid" ? (
                <Status tone="neutral">Partially paid</Status>
              ) : null}
              <strong>
                {primaryOriginal ? (
                  formatCurrencyAmount(invoiceDue(invoice), invoice.currency)
                ) : (
                  <DisplayMoney
                    minor={invoiceDue(invoice)}
                    currency={invoice.currency}
                  />
                )}
              </strong>
              <Link
                state={state}
                to={invoiceLink(invoice)}
                aria-label={`Open invoice ${invoice.number}`}
              >
                Open invoice
              </Link>
            </div>
          </article>
        ))}
      </div>
    </Section>
  );
}
