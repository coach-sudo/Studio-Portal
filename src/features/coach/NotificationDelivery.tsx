import { Check, ChevronRight, Mail, Timer } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Status } from "../../components/Primitives";
import { supabase } from "../../lib/supabase";
import { useGmailConnection } from "../../data/systemHealth";
import type { StudioSnapshot } from "../../domain/model";
import { AutomaticEmailCategories, CoachOutbox } from "./CoachOutbox";
import "./notification-delivery.css";

const initialPreference = {
  enabled: false,
  window_minutes: 15,
  household: false,
};
type Preference = typeof initialPreference;
function PreferenceForm({
  initial,
  save,
  pending,
}: {
  initial: Preference;
  save: (value: Preference) => void;
  pending: boolean;
}) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const id = useId();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    save({
      enabled,
      household: values.has("household"),
      window_minutes: Number(values.get("window") ?? initial.window_minutes),
    });
  }
  return (
    <form className="delivery-preferences" onSubmit={submit}>
      <label className="delivery-option" htmlFor={id + "-enabled"}>
        <input
          id={id + "-enabled"}
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
        />
        <span>
          Combine compatible emails
          <small>In-app updates still appear right away.</small>
        </span>
      </label>
      <label className="delivery-time" htmlFor={id + "-window"}>
        Collection window
        <span>
          <input
            name="window"
            id={id + "-window"}
            type="number"
            min="1"
            max="60"
            step="1"
            required
            defaultValue={initial.window_minutes}
          />{" "}
          minutes
        </span>
      </label>
      <label className="delivery-option" htmlFor={id + "-household"}>
        <input
          id={id + "-household"}
          type="checkbox"
          name="household"
          defaultChecked={initial.household}
        />
        <span>
          Combine updates for authorized households
          <small>Every update still needs its own learner permission.</small>
        </span>
      </label>
      <button type="submit" className="primary" disabled={pending}>
        <Check size={16} />
        {pending ? "Saving…" : "Save delivery preferences"}
      </button>
    </form>
  );
}

export function NotificationDelivery({
  data,
  isDemo,
}: {
  data: StudioSnapshot;
  isDemo: boolean;
}) {
  const queryClient = useQueryClient();
  const studio = data.studioId;
  const gmail = useGmailConnection(isDemo ? "" : studio);
  const preferenceKey = ["notification-batch-preferences", studio];
  const preferences = useQuery({
    queryKey: preferenceKey,
    enabled: !isDemo && !!supabase,
    queryFn: async ({ signal }) => {
      const reply = await supabase!
        .from("notification_batch_preferences")
        .select("enabled,window_minutes,household")
        .eq("studio_id", studio)
        .abortSignal(signal)
        .maybeSingle();
      if (reply.error) throw reply.error;
      return reply.data ?? initialPreference;
    },
  });
  const save = useMutation({
    mutationFn: async (value: Preference) => {
      if (isDemo) return value;
      const reply = await supabase!
        .from("notification_batch_preferences")
        .upsert({ studio_id: studio, ...value });
      if (reply.error) throw reply.error;
      return value;
    },
    onSuccess: (value) => queryClient.setQueryData(preferenceKey, value),
  });
  const value = preferences.data ?? initialPreference;
  return (
    <section
      id="communications-delivery"
      className="delivery-workspace"
      aria-label="Email delivery"
    >
      <header className="delivery-heading">
        <span className="delivery-icon">
          <Mail size={20} />
        </span>
        <div>
          <h2>Email delivery</h2>
          <div className="delivery-health">
            {gmail.data &&
              (gmail.data.emergencyHold ? (
                <Status tone="danger">Emergency Gmail shutdown</Status>
              ) : (
                <Status tone={gmail.data?.deliveryHeld ? "warn" : "neutral"}>
                  {gmail.data?.deliveryHeld
                    ? "Automatic email paused by deployment"
                    : "Category preferences control automatic email"}
                </Status>
              ))}
            {gmail.data?.manualDeliveryHeld !== undefined && (
              <Status tone={gmail.data.manualDeliveryHeld ? "warn" : "neutral"}>
                {gmail.data.manualDeliveryHeld
                  ? "Manual email unavailable"
                  : "Manual email enabled"}
              </Status>
            )}
            {gmail.isError ? (
              <Status tone="warn">Gmail status unavailable</Status>
            ) : gmail.data?.authorization === "configuration" ? (
              <Status tone="warn">Gmail needs configuration</Status>
            ) : gmail.data?.authorization === "managed" ||
              gmail.data?.authorization === "legacy" ? (
              <Status tone="neutral">Gmail authorization available</Status>
            ) : null}
          </div>
        </div>
        <Link to="/coach/settings?panel=integrations&service=email">
          Gmail connection <ChevronRight size={16} />
        </Link>
      </header>
      <div className="delivery-columns">
        <section
          className="delivery-settings"
          aria-labelledby="delivery-settings-title"
        >
          <AutomaticEmailCategories studio={studio} isDemo={isDemo} />
          <h3 id="delivery-settings-title">
            <Timer size={18} /> Batching preferences
          </h3>
          {isDemo || preferences.isSuccess ? (
            <PreferenceForm
              key={JSON.stringify(value)}
              initial={value}
              save={(next) => save.mutate(next)}
              pending={save.isPending}
            />
          ) : preferences.isError ? (
            <p role="alert">
              Preferences couldn’t load.{" "}
              <button type="button" onClick={() => void preferences.refetch()}>
                Retry
              </button>
            </p>
          ) : (
            <p role="status">Loading preferences…</p>
          )}
          {save.isError && (
            <p role="alert">Preferences couldn’t be saved. Try again.</p>
          )}
          {save.isSuccess && <p role="status">Delivery preferences saved.</p>}
          <small>
            Urgent changes, security alerts, and receipts are sent separately.
          </small>
        </section>
        <CoachOutbox
          studio={studio}
          timezone={data.settings.timezone}
          isDemo={isDemo}
          gmail={gmail.data}
        />
      </div>
    </section>
  );
}
