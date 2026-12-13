import { invoiceName } from "../../domain/invoices";
import { formatCurrencyAmount, formatMoney } from "../../domain/finance";
import { invoiceDue, type Invoice } from "../../domain/invoices";
export function InvoiceDocument({
  invoice,
  logoUrl,
  onPay,
  paymentBusy = false,
  learnerView = false,
}: {
  invoice: Invoice;
  logoUrl?: string;
  onPay?: () => void;
  paymentBusy?: boolean;
  learnerView?: boolean;
}) {
  return (
    <article className="invoice-paper" aria-label={`Invoice ${invoice.number}`}>
      <header className="invoice-paper-header">
        <div>
          {logoUrl ? (
            <img src={logoUrl} alt={`${invoice.branding.studioName} logo`} />
          ) : (
            <div className="invoice-monogram">
              {invoice.branding.studioName.slice(0, 2).toUpperCase()}
            </div>
          )}
          <strong>{invoice.branding.studioName}</strong>
          {invoice.branding.email && <small>{invoice.branding.email}</small>}
        </div>
        <div>
          <span className="invoice-eyebrow">STATEMENT OF SERVICES</span>
          <h2>Invoice</h2>
          <strong>{invoice.number}</strong>
          <span className={`invoice-badge ${invoice.status}`}>
            {learnerView && !["draft", "void"].includes(invoice.status)
              ? invoiceDue(invoice)
                ? "Unpaid"
                : "Paid"
              : invoice.status.replaceAll("_", " ")}
          </span>
        </div>
      </header>
      <div className="invoice-meta">
        <div>
          <span className="invoice-eyebrow">BILL TO</span>
          <strong>{invoiceName(invoice)}</strong>
          {invoice.billingDetails?.address && (
            <small>{invoice.billingDetails.address}</small>
          )}
          {invoiceName(invoice) !== invoice.recipient.name && (
            <small>Payer: {invoice.recipient.name}</small>
          )}
          {invoice.recipient.email && <small>{invoice.recipient.email}</small>}
          {invoice.recipient.studentName && (
            <small>For student: {invoice.recipient.studentName}</small>
          )}
        </div>
        <dl>
          <div>
            <dt>Issued</dt>
            <dd>{invoice.issue_date}</dd>
          </div>
          <div>
            <dt>Due</dt>
            <dd>{invoice.due_date}</dd>
          </div>
        </dl>
      </div>
      <div className="form-actions invoice-due-now">
        {onPay && invoiceDue(invoice) > 0 && (
          <strong>
            Amount due ·{" "}
            {formatCurrencyAmount(invoiceDue(invoice), invoice.currency)}
          </strong>
        )}
        <button
          type="button"
          className="primary"
          onClick={onPay}
          disabled={!onPay || paymentBusy || invoiceDue(invoice) <= 0}
        >
          {invoice.status === "paid"
            ? "Paid in full"
            : paymentBusy
              ? "Please wait…"
              : "Pay invoice"}
        </button>
      </div>
      {invoice.introduction && (
        <p className="invoice-copy">{invoice.introduction}</p>
      )}
      <div className="invoice-items">
        {invoice.items.map((line) => (
          <div className="invoice-item" key={line.id}>
            <div>
              <strong>{line.description}</strong>
              <small>
                {line.startsOn} – {line.endsOn}
              </small>
              <small>
                {line.quantity} ×{" "}
                {formatMoney(line.unitMinor, invoice.currency)}
                {!learnerView && line.creditMinor > 0
                  ? " · Lesson credit applied"
                  : ""}
                {line.cancelled ? " · Cancelled" : ""}
              </small>
              {!!line.packageCoverageCount && (
                <small>
                  {line.packageCoverageCount} lessons selected for coverage at
                  issue
                </small>
              )}
            </div>
            <strong>
              {formatMoney(line.quantity * line.unitMinor, invoice.currency)}
            </strong>
          </div>
        ))}
      </div>
      <div className="invoice-bottom">
        <div>
          {invoice.notes && (
            <>
              <span className="invoice-eyebrow">NOTES & PAYMENT DETAILS</span>
              <p className="invoice-copy">{invoice.notes}</p>
            </>
          )}
        </div>
        <dl className="invoice-totals">
          <div>
            <dt>Total</dt>
            <dd>{formatMoney(invoice.total_minor, invoice.currency)}</dd>
          </div>
          {(!learnerView || invoice.credit_minor > 0) && (
            <div>
              <dt>{learnerView ? "Adjustments" : "Credits / adjustments"}</dt>
              <dd>−{formatMoney(invoice.credit_minor, invoice.currency)}</dd>
            </div>
          )}
          {!!invoice.waived_minor && (
            <div>
              <dt>Cancelled charges</dt>
              <dd>−{formatMoney(invoice.waived_minor, invoice.currency)}</dd>
            </div>
          )}
          <div>
            <dt>Payments</dt>
            <dd>−{formatMoney(invoice.paid_minor, invoice.currency)}</dd>
          </div>
          <div className="invoice-amount-due">
            <dt>
              {invoice.status === "draft" ? "Draft total" : "Balance due"}
            </dt>
            <dd>
              {formatMoney(
                invoice.status === "draft"
                  ? invoice.total_minor
                  : invoiceDue(invoice),
                invoice.currency,
              )}
            </dd>
          </div>
        </dl>
      </div>
      <footer className="invoice-paper-footer">
        <p className="invoice-copy">
          {invoice.footer || "Thank you for being part of our studio."}
        </p>
        <small>
          {invoice.branding.studioName} · {invoice.number}
        </small>
      </footer>
    </article>
  );
}
