import { useId, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, Toggle } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { currencyMinorDigits } from "../../domain/displayCurrency";
import { formatCurrencyAmount } from "../../domain/finance";
import type {
  BookingService,
  Student,
  StudentPricingRule,
} from "../../domain/model";
import { formatStudioDateTime } from "../../domain/presentation";
import { formatZonedInput, zonedInputInstants } from "../../domain/zonedInput";
import { invalidateStudioDomains } from "../../hooks/useStudio";
import { useStudioStore } from "../../state/StudioStore";
import { DisplayMoney } from "../finance/PreferredMoney";
import type { Data } from "./StudentWorkspace.shared";

type Selection = {
  service: BookingService;
  source?: StudentPricingRule;
  endOnly?: boolean;
};
type RateTerms = {
  startsAt?: string;
  endsAt?: string;
  priceMinor: number;
  depositMinor?: number;
  locationPriceAdjustments: Record<string, number>;
  reason: string;
};
type Review = { key: string; terms?: RateTerms };

export function StudentPricing({
  data,
  student,
  isDemo,
  onSave,
}: {
  data: Data;
  student: Student;
  isDemo: boolean;
  onSave: (updates: Partial<Student>) => void;
}) {
  const queryClient = useQueryClient();
  const store = useStudioStore();
  const fields = useId();
  const [selection, setSelection] = useState<Selection>();
  const [review, setReview] = useState<Review>();
  const [draftFields, setDraftFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const now = Date.now();
  const timezone = data.settings.timezone;
  const applies = Boolean(student.specialPricingEnabled);
  const studentRates = data.studentPricingRules.filter(
    (rule) => rule.studentId === student.id,
  );
  const visibleRates = studentRates.filter(
    (rule) => rule.active && (!rule.endsAt || Date.parse(rule.endsAt) >= now),
  );
  const oldRates = studentRates.filter((rule) => !visibleRates.includes(rule));

  function open(next: Selection) {
    setSelection(next);
    setDraftFields({});
    setReview(next.endOnly ? { key: crypto.randomUUID() } : undefined);
    setError("");
  }

  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selection) return;
    setError("");
    const form = new FormData(event.currentTarget);
    setDraftFields(
      Object.fromEntries(
        Array.from(form.entries(), ([key, value]) => [key, String(value)]),
      ),
    );
    const instant = (key: string) => {
      const raw = String(form.get(key) ?? "");
      if (!raw) return undefined;
      const candidates = zonedInputInstants(raw, timezone);
      if (candidates.length !== 1)
        throw new Error(
          "Choose a date and time that occurs once in the studio timezone.",
        );
      return candidates[0];
    };
    const units = 10 ** currencyMinorDigits(selection.service.currency);
    const minor = (name: string) => Math.round(Number(form.get(name)) * units);
    try {
      const startsAt = instant("starts"),
        endsAt = instant("ends");
      const start = startsAt ? Date.parse(startsAt) : Date.now();
      if (
        start < Date.now() - 60_000 ||
        (endsAt && Date.parse(endsAt) <= start)
      )
        throw new Error(
          "Use a future start and an expiration after the start.",
        );
      const locationPriceAdjustments = Object.fromEntries(
        selection.service.locationOptions
          .filter((location) => String(form.get(location) ?? "").trim())
          .map((location) => [location, minor(location)]),
      );
      setReview({
        key: crypto.randomUUID(),
        terms: {
          startsAt,
          endsAt,
          priceMinor: minor("price"),
          depositMinor: String(form.get("deposit") ?? "").trim()
            ? minor("deposit")
            : undefined,
          locationPriceAdjustments,
          reason: String(form.get("reason") ?? "").trim(),
        },
      });
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Review the pricing dates.",
      );
    }
  }

  async function confirm() {
    if (!selection || !review || busy) return;
    const { service, source, endOnly } = selection;
    setBusy(true);
    setError("");
    try {
      if (isDemo) {
        store.transact((draft) => {
          const old = draft.studentPricingRules.find(
            ({ id }) => id === source?.id,
          );
          if (endOnly && old) {
            if (Date.parse(old.startsAt) > Date.now()) old.active = false;
            else old.endsAt = new Date().toISOString();
          } else if (review.terms) {
            const startsAt = review.terms.startsAt ?? new Date().toISOString();
            const values = {
              ...review.terms,
              startsAt,
              updatedAt: new Date().toISOString(),
            };
            if (old && Date.parse(old.startsAt) >= Date.now()) {
              Object.assign(old, values, { version: old.version + 1 });
            } else {
              if (old && (!old.endsAt || old.endsAt >= startsAt))
                old.endsAt = new Date(Date.parse(startsAt) - 1).toISOString();
              draft.studentPricingRules.push({
                id: review.key,
                version: 1,
                active: true,
                studioId: draft.studioId,
                studentId: student.id,
                serviceId: service.id,
                ...values,
              });
            }
          }
        });
      } else {
        await studioCommand("pricing", {
          command: "save_arrangement",
          idempotencyKey: review.key,
          entityId: source?.id,
          expectedVersion: source?.version ?? 0,
          payload: {
            studentId: student.id,
            serviceId: service.id,
            endOnly: !!endOnly,
            ...review.terms,
          },
          reason: "Coach confirmed future lesson pricing",
        });
        await invalidateStudioDomains(queryClient, [
          "finance",
          "booking",
          "lessons",
        ]);
      }
      setMessage(endOnly ? "Arrangement ended." : "Pricing arrangement saved.");
      setSelection(undefined);
      setReview(undefined);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Pricing could not be saved.",
      );
    } finally {
      setBusy(false);
    }
  }

  const service = selection?.service;
  const source = selection?.source;
  const terms = review?.terms;
  const divisor = service ? 10 ** currencyMinorDigits(service.currency) : 100;
  const isScheduled = source && Date.parse(source.startsAt) > now;
  const money = (minor: number) =>
    service ? formatCurrencyAmount(minor, service.currency) : "";

  return (
    <details
      className="disclosure-section"
      id="student-pricing"
      name="student-billing-tools"
    >
      <summary>
        Student pricing
        {visibleRates.length > 0 &&
          ` · ${visibleRates.length} arrangement${visibleRates.length === 1 ? "" : "s"}`}
      </summary>
      <div className="workflow-content">
        <Toggle
          checked={applies}
          onChange={() => onSave({ specialPricingEnabled: !applies })}
          label="Use individualized prices"
        />
        {!applies && (
          <p>Standard prices apply. Saved arrangements are paused.</p>
        )}
        {message && <p role="status">{message}</p>}
        <div className="special-pricing-list">
          {data.bookingServices.map((item) => {
            const arrangements = visibleRates
              .filter((rule) => rule.serviceId === item.id)
              .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
            const current = arrangements
              .filter((rule) => Date.parse(rule.startsAt) <= now)
              .sort(
                (a, b) =>
                  b.updatedAt.localeCompare(a.updatedAt) ||
                  a.id.localeCompare(b.id),
              )[0];
            return (
              <details key={item.id}>
                <summary>
                  <span>
                    <strong>{item.name}</strong>
                    <small>
                      {item.durationMinutes} min · Standard{" "}
                      <DisplayMoney
                        minor={item.priceMinor}
                        currency={item.currency}
                      />
                    </small>
                  </span>
                  <span>
                    {current && applies ? (
                      <DisplayMoney
                        minor={current.priceMinor}
                        currency={item.currency}
                      />
                    ) : (
                      "Standard price"
                    )}
                  </span>
                </summary>
                {arrangements.map((rule) => (
                  <div key={rule.id} className="header-actions">
                    <div>
                      <strong>
                        {formatCurrencyAmount(rule.priceMinor, item.currency)}{" "}
                        per lesson
                      </strong>
                      <p>
                        {formatStudioDateTime(rule.startsAt, timezone)}
                        {rule.endsAt
                          ? " to " + formatStudioDateTime(rule.endsAt, timezone)
                          : " · No expiration"}
                      </p>
                      {rule.reason && <small>{rule.reason}</small>}
                    </div>
                    <button
                      type="button"
                      onClick={() => open({ service: item, source: rule })}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        open({ service: item, source: rule, endOnly: true })
                      }
                    >
                      End
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => open({ service: item, source: current })}
                >
                  {current ? "Schedule a new rate" : "Add an arrangement"}
                </button>
              </details>
            );
          })}
        </div>
        {!!oldRates.length && (
          <details>
            <summary>Past arrangements</summary>
            <ul>
              {oldRates.map((rule) => {
                const item = data.bookingServices.find(
                  ({ id }) => id === rule.serviceId,
                );
                return (
                  <li key={rule.id}>
                    {item?.name ?? "Previous service"} ·{" "}
                    {formatCurrencyAmount(
                      rule.priceMinor,
                      item?.currency ?? data.settings.currency,
                    )}
                    {rule.endsAt &&
                      " · Ended " + formatStudioDateTime(rule.endsAt, timezone)}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
      {selection && service && (
        <Dialog
          title={
            selection.endOnly
              ? "End pricing arrangement"
              : "Review student pricing"
          }
          description={student.fullName + " · " + service.name}
          onClose={() => !busy && setSelection(undefined)}
        >
          {review ? (
            <div className="workflow-content">
              {terms ? (
                <>
                  <p>
                    {source
                      ? "Current " + money(source.priceMinor)
                      : "Standard " + money(service.priceMinor)}{" "}
                    · Proposed {money(terms.priceMinor)}
                  </p>
                  <p>
                    {terms.startsAt
                      ? formatStudioDateTime(terms.startsAt, timezone)
                      : "Starts now"}
                    {terms.endsAt
                      ? " to " + formatStudioDateTime(terms.endsAt, timezone)
                      : " · No expiration"}
                  </p>
                  {terms.depositMinor != null && (
                    <p>Deposit {money(terms.depositMinor)}</p>
                  )}
                  {Object.entries(terms.locationPriceAdjustments).map(
                    ([location, amount]) => (
                      <p key={location}>
                        {location === "in_person" ? "In person" : "Online"}{" "}
                        adjustment · {money(amount)}
                      </p>
                    ),
                  )}
                  {source && !isScheduled && (
                    <p>The previous rate ends when this one starts.</p>
                  )}
                  {!applies && (
                    <p>
                      Turn on individualized prices to use this arrangement.
                    </p>
                  )}
                  <p>
                    New bookings and eligible service-priced package quotes can
                    use this rate. Existing terms stay as agreed.
                  </p>
                </>
              ) : (
                <p>
                  {isScheduled
                    ? "Cancel this scheduled rate."
                    : "End this rate now. Future quotes use the next applicable rate."}{" "}
                  Existing terms stay as agreed.
                </p>
              )}
              <div className="form-actions">
                <button
                  disabled={busy}
                  onClick={() =>
                    terms ? setReview(undefined) : setSelection(undefined)
                  }
                >
                  {terms ? "Back" : "Cancel"}
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void confirm()}
                >
                  {busy
                    ? "Saving…"
                    : terms
                      ? "Save arrangement"
                      : "End arrangement"}
                </button>
              </div>
            </div>
          ) : (
            <form className="workflow-form" onSubmit={preview}>
              <label htmlFor={fields + "-price"}>
                Lesson rate ({service.currency})
                <input
                  id={fields + "-price"}
                  name="price"
                  type="number"
                  min="0"
                  max={100000000 / divisor}
                  step={1 / divisor}
                  defaultValue={
                    draftFields.price ??
                    (source?.priceMinor ?? service.priceMinor) / divisor
                  }
                  required
                />
              </label>
              <label htmlFor={fields + "-starts"}>
                Starts ({timezone})
                <input
                  id={fields + "-starts"}
                  name="starts"
                  type="datetime-local"
                  defaultValue={
                    draftFields.starts ??
                    (isScheduled
                      ? formatZonedInput(source.startsAt, timezone)
                      : undefined)
                  }
                />
                <small>Leave empty to start now.</small>
              </label>
              <label htmlFor={fields + "-ends"}>
                Expires ({timezone})
                <input
                  id={fields + "-ends"}
                  name="ends"
                  type="datetime-local"
                  defaultValue={
                    draftFields.ends ??
                    (source?.endsAt
                      ? formatZonedInput(source.endsAt, timezone)
                      : undefined)
                  }
                />
              </label>
              <label className="full" htmlFor={fields + "-reason"}>
                Private reason
                <textarea
                  id={fields + "-reason"}
                  name="reason"
                  defaultValue={draftFields.reason ?? source?.reason}
                  maxLength={1000}
                  rows={2}
                />
              </label>
              <details className="full">
                <summary>Deposit and lesson format</summary>
                <label htmlFor={fields + "-deposit"}>
                  Deposit ({service.currency})
                  <input
                    id={fields + "-deposit"}
                    name="deposit"
                    type="number"
                    min="0"
                    step={1 / divisor}
                    defaultValue={
                      draftFields.deposit ??
                      (source?.depositMinor == null
                        ? undefined
                        : source.depositMinor / divisor)
                    }
                  />
                  <small>Leave empty to use the service deposit.</small>
                </label>
                {service.locationOptions.map((location) => (
                  <label htmlFor={fields + location} key={location}>
                    {location === "in_person" ? "In-person" : "Online"}{" "}
                    adjustment ({service.currency})
                    <input
                      id={fields + location}
                      name={location}
                      type="number"
                      step={1 / divisor}
                      defaultValue={
                        draftFields[location] ??
                        (source?.locationPriceAdjustments?.[location] == null
                          ? undefined
                          : source.locationPriceAdjustments[location]! /
                            divisor)
                      }
                    />
                  </label>
                ))}
              </details>
              <div className="form-actions full">
                <button className="primary">Preview rate</button>
              </div>
            </form>
          )}
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
    </details>
  );
}
