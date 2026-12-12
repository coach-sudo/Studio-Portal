import { useId, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { studioCommand } from "../../data/bookingCommands";
import type { StudioSnapshot } from "../../domain/model";

const optionSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  price_minor: z.number().int().nonnegative(),
  currency: z.string(),
});

export type PreparedPackageOption = z.infer<typeof optionSchema>;

export function PrivatePackageOption({
  studentId,
  currency,
  services,
  onClose,
  onPrepare,
}: {
  studentId: string;
  currency: string;
  services: StudioSnapshot["bookingServices"];
  onClose: () => void;
  onPrepare: (option: PreparedPackageOption) => void;
}) {
  const fieldId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const intent = useRef<{ signature: string; id: string } | undefined>(
    undefined,
  );

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const expiry = form.get("expiry");
    const payload = {
      studentId,
      name: String(form.get("name") ?? "").trim(),
      serviceId: String(form.get("service") ?? ""),
      quantity: Number(form.get("quantity")),
      amountMinor: Math.round(Number(form.get("price")) * 100),
      expirationDays: expiry ? Number(expiry) : null,
      deliveryFormat: String(form.get("format")),
      saveTemplate: form.has("template"),
    };
    const signature = JSON.stringify(payload);
    if (intent.current?.signature !== signature)
      intent.current = { signature, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      const response = await studioCommand("packages", {
        command: "prepare_contextual_option",
        expectedVersion: 0,
        idempotencyKey: intent.current.id,
        payload: { ...payload, id: intent.current.id },
        reason: "Coach prepared private package terms",
      });
      const option = optionSchema.parse(response.resource);
      if (option.currency !== currency)
        throw new Error("Choose a lesson service in the invoice currency.");
      onPrepare(option);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Private package could not be prepared.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="workflow-form private-package-option" onSubmit={prepare}>
      <label className="full" htmlFor={`${fieldId}-name`}>
        Package name
        <input id={`${fieldId}-name`} name="name" required maxLength={150} />
      </label>
      <label className="full" htmlFor={`${fieldId}-service`}>
        Eligible service
        <select
          id={`${fieldId}-service`}
          name="service"
          required
          defaultValue=""
        >
          <option value="">Choose a service</option>
          {services
            .filter((service) => service.currency === currency)
            .map((service) => (
              <option value={service.id} key={service.id}>
                {service.name} · {service.durationMinutes} min
              </option>
            ))}
        </select>
      </label>
      <label htmlFor={`${fieldId}-quantity`}>
        Lesson credits
        <input
          id={`${fieldId}-quantity`}
          name="quantity"
          type="number"
          min={1}
          max={100}
          defaultValue={4}
          required
        />
      </label>
      <label htmlFor={`${fieldId}-price`}>
        Total price ({currency})
        <input
          id={`${fieldId}-price`}
          name="price"
          type="number"
          min="0.01"
          max={1000000}
          step="0.01"
          required
        />
      </label>
      <label htmlFor={`${fieldId}-format`}>
        Lesson format
        <select id={`${fieldId}-format`} name="format">
          <option value="google_meet">Online</option>
          <option value="in_person">In person</option>
        </select>
      </label>
      <label htmlFor={`${fieldId}-expiry`}>
        Expires after payment (days)
        <input
          id={`${fieldId}-expiry`}
          name="expiry"
          type="number"
          min={1}
          max={3650}
          placeholder="No expiration"
        />
      </label>
      <label className="full" htmlFor={`${fieldId}-template`}>
        <span>
          <input id={`${fieldId}-template`} name="template" type="checkbox" />{" "}
          Save as a reusable private offering
        </span>
      </label>
      {error && (
        <p className="full inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="form-actions full">
        <button type="button" disabled={busy} onClick={onClose}>
          Back
        </button>
        <button className="primary" disabled={busy}>
          {busy ? "Preparing…" : "Review coverage"}
        </button>
      </div>
    </form>
  );
}
