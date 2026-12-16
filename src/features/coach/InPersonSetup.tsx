import { useEffect, useState } from "react";
import { arrivalRequest } from "../../data/arrivalRequest";
import { ArrivalCard } from "../../components/ArrivalDetails";
import { Section } from "../../components/Primitives";
import {
  initialArrival,
  locationFields,
  multiline,
  requiredFields,
  type ArrivalConfig,
  type LocationField,
} from "../../domain/arrival";
import type { StudioSettings } from "../../domain/model";

export function CoachLocation({ studio }: { studio: string }) {
  const [config, setConfig] = useState<ArrivalConfig>();
  useEffect(() => {
    arrivalRequest<ArrivalConfig>({ op: "settings", studio })
      .then(setConfig)
      .catch(() => setConfig(undefined));
  }, [studio]);
  return (
    <div className="arrival-panel full">
      <strong>
        In person ·{" "}
        {config?.details?.custom ||
          config?.details?.city ||
          "Set up a studio under Booking"}
      </strong>
      <p>{config?.details?.message}</p>
    </div>
  );
}
export function InPersonSetup({
  studio,
  defaults,
  onSave,
}: {
  studio: string;
  defaults: StudioSettings["bookingDefaults"];
  onSave: (changes: Partial<StudioSettings>) => Promise<void>;
}) {
  const [saved, setSaved] = useState<ArrivalConfig>(),
    [form, setForm] = useState(initialArrival),
    [enabled, setEnabled] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [price, setPrice] = useState(String(defaults.inPersonUpchargeMinor / 100));
  const dirty =
    saved &&
    (enabled !== saved.enabled ||
      JSON.stringify(form) !==
        JSON.stringify(saved.details ?? initialArrival) ||
      Number(price) * 100 !== defaults.inPersonUpchargeMinor);
  function load(value: ArrivalConfig) {
    setSaved(value);
    setForm(value.details ?? initialArrival);
    setEnabled(value.enabled);
  }
  useEffect(() => {
    let active = true;
    arrivalRequest<ArrivalConfig>({ op: "settings", studio })
      .then((v) => {
        if (active) load(v);
      })
      .catch(() =>
        setMessage(
          "Sign in as the studio coach to manage arrival information.",
        ),
      );
    return () => {
      active = false;
    };
  }, [studio]);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const missing = requiredFields.filter((k) => !form[k].trim());
  function field(k: LocationField) {
    const props = {
      id: "arrival-" + k,
      value: form[k],
      maxLength: multiline.includes(k) ? 4000 : 200,
      onChange: (event: { target: { value: string } }) => {
        setMessage("");
        setForm({ ...form, [k]: event.target.value });
      },
    };
    const label =
      locationFields[k] + (requiredFields.includes(k) ? " *" : " (optional)");
    return multiline.includes(k) ? (
      <label key={k} htmlFor={props.id}>
        {label}
        <textarea {...props} rows={5} />
      </label>
    ) : (
      <label key={k} htmlFor={props.id}>
        {label}
        <input
          {...props}
          placeholder={k === "custom" ? form.city : undefined}
        />
      </label>
    );
  }
  async function save() {
    if (!saved || busy) return;
    setBusy(true);
    try {
      const minor = Math.round(Number(price) * 100);
      if (!price || !Number.isSafeInteger(minor) || minor < 0)
        throw Error("Check the extra charge.");
      if (minor !== defaults.inPersonUpchargeMinor)
        await onSave({
          bookingDefaults: { ...defaults, inPersonUpchargeMinor: minor },
        });
      if (!missing.length)
        load(
          await arrivalRequest<ArrivalConfig>({
            op: "save",
            studio,
            enabled,
            details: Object.fromEntries(
              Object.keys(locationFields).map((k) => [
                k,
                form[k as LocationField],
              ]),
            ),
            revision: saved.revision,
          }),
        );
      setMessage(
        missing.length
          ? "Pricing saved. Complete the required fields to save studio information."
          : "Saved. Existing appointments have not changed.",
      );
    } catch (e) {
      setMessage(
        e instanceof Error ? e.message : "Check settings and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="In-person sessions" marked>
      {saved && (
        <div className="arrival-setup">
          {missing.length > 0 && (
            <small role="status">
              Complete{" "}
              {missing.map((k) => locationFields[k].toLowerCase()).join(", ")}{" "}
              to offer in-person booking. * Required
            </small>
          )}
          <details open>
            <summary>Availability</summary>
            <label htmlFor="arrival-enabled">
              <span>
                <input
                  id="arrival-enabled"
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => {
                    setEnabled(e.target.checked);
                    setMessage("");
                  }}
                />{" "}
                Accept new in-person bookings
              </span>
            </label>
            <small>
              Turning this off keeps existing lessons and directions intact.
            </small>
          </details>
          <details>
            <summary>Public booking information</summary>
            {field("custom")}
            <button
              type="button"
              disabled={!form.custom}
              onClick={() => setForm({ ...form, custom: "" })}
            >
              Use city or borough
            </button>
            {field("message")}
            <small>
              Visible to everyone. Keep addresses and entry codes private.
            </small>
            <div className="arrival-card">
              <strong>
                In person ·{" "}
                {form.custom.trim() || form.city || "City or borough"}
              </strong>
              <p>{form.message}</p>
            </div>
          </details>
          <details>
            <summary>Private arrival information</summary>
            <p>
              Only authorized attendees see this after full payment, eligible
              coverage or your explicit release.
            </p>
            {(Object.keys(locationFields) as LocationField[])
              .slice(2)
              .map(field)}
            <h4>Authorized preview</h4>
            <ArrivalCard details={form} />
          </details>
          <details>
            <summary>Pricing</summary>
            <label htmlFor="arrival-price">
              Default extra charge for in-person lessons (USD)
              <input
                id="arrival-price"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <small>
              Individual and service rates take priority over this default.
            </small>
          </details>
          <button
            type="button"
            className="primary"
            disabled={
              busy ||
              !dirty ||
              (!!missing.length &&
                Number(price) * 100 === defaults.inPersonUpchargeMinor)
            }
            onClick={save}
          >
            {busy ? "Saving…" : "Save in-person sessions"}
          </button>
          {saved.revision && saved.affected.length > 0 && (
            <details>
              <summary>
                Review {saved.affected.length} upcoming appointments
              </summary>
              <p>
                These lessons may have older directions. Apply the new location
                on each lesson, then choose Notify to send an update.
              </p>
              {saved.affected.map((item) => (
                <div key={item.id} className="arrival-actions">
                  {item.topic} · {new Date(item.start).toLocaleString()}
                  <button
                    type="button"
                    disabled={busy || !!dirty}
                    onClick={async () => {
                      if (
                        !confirm(
                          "Apply the saved location to this appointment? Review notifications separately.",
                        )
                      )
                        return;
                      setBusy(true);
                      try {
                        await arrivalRequest({ op: "apply", lesson: item.id });
                        load(
                          await arrivalRequest<ArrivalConfig>({
                            op: "settings",
                            studio,
                          }),
                        );
                        setMessage(
                          "Updated. Open the lesson to notify attendees.",
                        );
                      } catch {
                        setMessage("Refresh and check this appointment.");
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Apply location
                  </button>
                </div>
              ))}
            </details>
          )}
        </div>
      )}
      <p role="status">{message}</p>
    </Section>
  );
}
