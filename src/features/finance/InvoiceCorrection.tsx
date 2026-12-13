import { useState, useId } from "react";
import { useQuery } from "@tanstack/react-query";
import { Dialog } from "../../components/Primitives";
import { supabase } from "../../lib/supabase";
import { usePrivateIdentity } from "../../hooks/usePrivateIdentity";
import {
  invoiceCorrection,
  invoiceLineTotal,
  invoiceName,
  type Invoice,
} from "../../domain/invoices";
import { formatCurrencyAmount } from "../../domain/finance";
import { currencyMinorDigits } from "../../domain/displayCurrency";
import type { StudioSnapshot } from "../../domain/model";

export function InvoiceHistory({ invoice }: { invoice: Invoice }) {
  const [open, setOpen] = useState(false);
  const identity = usePrivateIdentity();
  const history = useQuery({
    queryKey: ["corrections", identity, invoice.id, invoice.version],
    enabled: open && !!identity,
    gcTime: 0,
    queryFn: async () => {
      const result = await supabase!
        .from("audit_events")
        .select("id,created_at,reason,before_state,after_state")
        .eq("studio_id", invoice.studio_id)
        .eq("entity_type", "invoice")
        .eq("action", "invoice.corrected")
        .eq("entity_id", invoice.id)
        .order("created_at", { ascending: false })
        .limit(20);
      if (result.error) throw result.error;
      return result.data;
    },
  });
  return (
    <details
      className="disclosure-section"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Correction history</summary>
      {history.isError ? (
        <button onClick={() => void history.refetch()}>Retry history</button>
      ) : history.isPending ? (
        <p role="status">Loading changes…</p>
      ) : !history.data.length ? (
        <p>No corrections.</p>
      ) : (
        history.data.map((row) => {
          const previous = row.before_state as unknown as Invoice;
          const after = row.after_state as unknown as Invoice;
          return (
            <article key={row.id}>
              <strong>
                {new Date(row.created_at).toLocaleString()} · {row.reason}
              </strong>
              <p>
                Version {previous.version} → {after.version} · Due{" "}
                {previous.due_date} → {after.due_date}
              </p>
              <p>
                {formatCurrencyAmount(previous.total_minor, previous.currency)}{" "}
                → {formatCurrencyAmount(after.total_minor, after.currency)}
              </p>
              <details>
                <summary>Previous version</summary>
                <p>
                  {invoiceName({
                    ...previous,
                    billingDetails: invoice.billingDetails,
                  })}
                </p>
                {invoice.billingDetails?.address && (
                  <p>{invoice.billingDetails.address}</p>
                )}
                <p>{previous.introduction}</p>
                {previous.items.map((item) => (
                  <p key={item.id}>
                    {item.description} · {item.quantity} ×{" "}
                    {formatCurrencyAmount(item.unitMinor, previous.currency)}
                  </p>
                ))}
                <p>{previous.notes}</p>
                <p>{previous.footer}</p>
              </details>
            </article>
          );
        })
      )}
    </details>
  );
}

export function InvoiceCorrection({
  invoice,
  services,
  onClose,
  onSaved,
}: {
  invoice: Invoice;
  services: StudioSnapshot["bookingServices"];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const fields = useId();
  const allowed = invoiceCorrection(invoice) === "items";
  const eligible = services.filter(
    (item) =>
      item.currency === invoice.currency && item.studioId === invoice.studio_id,
  );
  const digits = currencyMinorDigits(invoice.currency),
    unit = 10 ** digits;
  const price = (minor: number) => (minor / unit).toFixed(digits);
  const [lines, setLines] = useState(() =>
    invoice.items.map((item) => ({
      key: item.id,
      referenceId: item.referenceId,
      description: item.description,
      quantity: String(item.quantity),
      price: price(item.unitMinor),
      startsOn: item.startsOn,
      endsOn: item.endsOn,
    })),
  );
  const [due, setDue] = useState(invoice.due_date),
    [billTo, setBillTo] = useState(invoiceName(invoice)),
    [reason, setReason] = useState("");
  const [introduction, setIntroduction] = useState(invoice.introduction),
    [notes, setNotes] = useState(invoice.notes),
    [footer, setFooter] = useState(invoice.footer);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [review, setReview] = useState(false);
  const items = lines.map(
    ({ referenceId, description, quantity, price, startsOn, endsOn }) => ({
      referenceId,
      description,
      quantity: Number(quantity),
      unitMinor: Math.round(Number(price) * unit),
      startsOn,
      endsOn,
    }),
  );
  const changed =
    allowed &&
    (items.length !== invoice.items.length ||
      items.some((item, index) => {
        const original = invoice.items[index];
        return (
          item.referenceId !== original.referenceId ||
          item.description.trim() !== original.description ||
          item.quantity !== original.quantity ||
          item.unitMinor !== original.unitMinor ||
          item.startsOn !== original.startsOn ||
          item.endsOn !== original.endsOn
        );
      }));
  const unchanged =
    !changed &&
    due === invoice.due_date &&
    billTo.trim() === invoiceName(invoice) &&
    introduction === invoice.introduction &&
    notes === invoice.notes &&
    footer === invoice.footer;
  let total = invoice.total_minor;
  if (changed) {
    try {
      total = items.reduce((sum, line) => sum + invoiceLineTotal(line), 0);
    } catch {
      total = 0;
    }
  }
  const money = (value: number) =>
    formatCurrencyAmount(value, invoice.currency);
  const save = async () => {
    if (busy || unchanged) return;
    setBusy(true);
    setError("");
    try {
      const result = await supabase!.rpc("correct_issued_invoice", {
        p_invoice: invoice.id,
        p_version: invoice.version,
        p_change: {
          billTo,
          due,
          introduction,
          notes,
          footer,
          reason,
          ...(changed ? { items } : {}),
        },
      });
      if (result.error) {
        const messages: Record<string, string> = {
          VERSION_CONFLICT: "This invoice changed. Reopen it before editing.",
          PAYMENT_LOCKED:
            "Payment or credit activity prevents this edit. Review settlement first.",
          DELIVERY_LOCKED: "Check the pending email in Outbox before editing.",
          COMMITTED_ITEMS:
            "Linked items are locked. Reopen to correct wording or the due date.",
          INVALID_ITEMS: "Check the service, price, quantity and dates.",
        };
        setError(
          messages[result.error.message] ||
            "Couldn’t save. Review the invoice and try again.",
        );
        return;
      }
      await onSaved();
    } catch {
      setError("Check the invoice history before trying again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={"Edit invoice " + invoice.number}
      description={invoice.recipient.studentName || invoice.recipient.name}
      onClose={() => !busy && onClose()}
    >
      <form
        className="workflow-form invoice-correction"
        onSubmit={(e) => {
          e.preventDefault();
          if (unchanged) return;
          if (!due || due < invoice.issue_date) {
            setError("Choose a due date on or after the issue date.");
            return;
          }
          if (
            changed &&
            items.some(
              (item) =>
                !item.startsOn || !item.endsOn || item.endsOn < item.startsOn,
            )
          ) {
            setError(
              "Check the service dates. The end must be on or after the start.",
            );
            return;
          }
          setError("");
          if (review) void save();
          else setReview(true);
        }}
      >
        {!review ? (
          <>
            <label htmlFor={`${fields}-name`}>
              Bill to name
              <input
                id={`${fields}-name`}
                required
                maxLength={100}
                value={billTo}
                onChange={(e) => setBillTo(e.target.value)}
              />
            </label>
            <label htmlFor={`${fields}-due`}>
              Due date
              <input
                id={`${fields}-due`}
                required
                type="date"
                min={invoice.issue_date}
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            {allowed ? (
              <div className="full">
                {lines.map((line, index) => {
                  const change = (patch: Partial<typeof line>) => {
                    setLines(
                      lines.map((row) =>
                        row === line ? { ...row, ...patch } : row,
                      ),
                    );
                  };
                  return (
                    <fieldset key={line.key} className="workflow-form">
                      <legend>Item {index + 1}</legend>
                      <label
                        htmlFor={`${fields}-service-${index}`}
                        className="full"
                      >
                        Service
                        <select
                          id={`${fields}-service-${index}`}
                          required
                          value={line.referenceId}
                          onChange={(e) => {
                            const service = eligible.find(
                              (s) => s.id === e.target.value,
                            );
                            if (service)
                              change({
                                referenceId: service.id,
                                description: service.name,
                                price: price(service.priceMinor),
                              });
                          }}
                        >
                          {!eligible.some((s) => s.id === line.referenceId) && (
                            <option value={line.referenceId}>
                              {line.description}
                            </option>
                          )}
                          {eligible.map((service) => (
                            <option key={service.id} value={service.id}>
                              {service.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label
                        htmlFor={`${fields}-description-${index}`}
                        className="full"
                      >
                        Description
                        <input
                          id={`${fields}-description-${index}`}
                          required
                          maxLength={500}
                          value={line.description}
                          onChange={(e) =>
                            change({ description: e.target.value })
                          }
                        />
                      </label>
                      <label htmlFor={`${fields}-quantity-${index}`}>
                        Quantity
                        <input
                          id={`${fields}-quantity-${index}`}
                          type="number"
                          required
                          min={1}
                          max={500}
                          value={line.quantity}
                          onChange={(e) => change({ quantity: e.target.value })}
                        />
                      </label>
                      <label htmlFor={`${fields}-price-${index}`}>
                        Unit price ({invoice.currency})
                        <input
                          id={`${fields}-price-${index}`}
                          type="number"
                          inputMode="decimal"
                          required
                          min="0"
                          step={1 / unit}
                          value={line.price}
                          onChange={(e) => change({ price: e.target.value })}
                        />
                      </label>
                      <label htmlFor={`${fields}-start-${index}`}>
                        From
                        <input
                          id={`${fields}-start-${index}`}
                          type="date"
                          required
                          value={line.startsOn}
                          onChange={(e) => change({ startsOn: e.target.value })}
                        />
                      </label>
                      <label htmlFor={`${fields}-end-${index}`}>
                        Through
                        <input
                          id={`${fields}-end-${index}`}
                          type="date"
                          required
                          min={line.startsOn}
                          value={line.endsOn}
                          onChange={(e) => change({ endsOn: e.target.value })}
                        />
                      </label>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setLines(lines.filter((row) => row !== line));
                          }}
                        >
                          Remove item {index + 1}
                        </button>
                      )}
                    </fieldset>
                  );
                })}
                {eligible.length > 0 && lines.length < 50 && (
                  <button
                    type="button"
                    onClick={() => {
                      const service = eligible[0];

                      setLines([
                        ...lines,
                        {
                          key: crypto.randomUUID(),
                          referenceId: service.id,
                          description: service.name,
                          price: price(service.priceMinor),
                          quantity: "1",
                          startsOn: invoice.issue_date,
                          endsOn: invoice.issue_date,
                        },
                      ]);
                    }}
                  >
                    Add service
                  </button>
                )}
              </div>
            ) : (
              <p className="full">
                Linked lesson and package terms stay fixed.
              </p>
            )}
            <label htmlFor={`${fields}-intro`} className="full">
              Introduction
              <textarea
                id={`${fields}-intro`}
                maxLength={3000}
                value={introduction}
                onChange={(e) => setIntroduction(e.target.value)}
              />
            </label>
            <label htmlFor={`${fields}-notes`} className="full">
              Notes
              <textarea
                id={`${fields}-notes`}
                maxLength={5000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <label htmlFor={`${fields}-footer`} className="full">
              Footer
              <textarea
                id={`${fields}-footer`}
                maxLength={2000}
                value={footer}
                onChange={(e) => setFooter(e.target.value)}
              />
            </label>
            <label htmlFor={`${fields}-reason`} className="full">
              Reason for correction
              <input
                id={`${fields}-reason`}
                required
                minLength={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </>
        ) : (
          <div className="full" role="status">
            <strong>
              {billTo} · Due {due}
            </strong>
            <p>{introduction}</p>
            {items.map((item, i) => (
              <p key={lines[i].key}>
                {item.description} · {item.quantity} × {money(item.unitMinor)} ·{" "}
                {item.startsOn} – {item.endsOn}
              </p>
            ))}
            <p>{notes}</p>
            <p>{footer}</p>
            <p>Reason · {reason}</p>
            <p>
              The invoice number and delivery recipient stay the same. No email
              will be sent.
            </p>
          </div>
        )}
        <strong className="full">
          {total > 0
            ? money(invoice.total_minor) + " → " + money(total)
            : "Enter a valid positive total."}
        </strong>
        {error && (
          <p className="full" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions full">
          <button
            type="button"
            disabled={busy}
            onClick={() => (review ? setReview(false) : onClose())}
          >
            {review ? "Back" : "Cancel"}
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              unchanged ||
              total <= 0 ||
              reason.trim().length < 3 ||
              !billTo.trim()
            }
          >
            {busy
              ? "Saving…"
              : review
                ? "Save correction"
                : "Review correction"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
