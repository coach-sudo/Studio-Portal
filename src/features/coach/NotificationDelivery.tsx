import { CalendarClock, Check, ChevronRight, Mail, Timer } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Status } from "../../components/Primitives";
import { recordLink } from "../../app/recordLinks";
import { formatStudioDateTime } from "../../domain/presentation";
import { supabase } from "../../lib/supabase";
import { useGmailConnection } from "../../data/systemHealth";
import type { StudioSnapshot } from "../../domain/model";
import "./notification-delivery.css";

const initialPreference = {
  enabled: false,
  window_minutes: 15,
  household: false,
};
type Preference = typeof initialPreference;
const queueGroups = ["Waiting", "Sent", "Needs review", "Skipped"] as const;
type QueueGroup = (typeof queueGroups)[number];
const statusFilters = {
  Waiting: ["queued", "approved", "sending", "draft"],
  Sent: ["sent"],
  "Needs review": ["failed"],
  Skipped: ["cancelled"],
} as const;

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
  const [group, setGroup] = useState<QueueGroup>("Waiting");
  const [page, setPage] = useState(0);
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
  const queue = useQuery({
    queryKey: ["notification-delivery", studio, group, page],
    enabled: !isDemo && !!supabase,
    queryFn: async ({ signal }) => {
      const reply = await supabase!
        .from("outbox_messages")
        .select(
          "id,student_id,lesson_id,booking_id,subject,status,delivery_mode,send_at,updated_at,last_error,suppression_reason,notification_batch_id,entity_snapshot",
        )
        .eq("studio_id", studio)
        .eq("channel", "email")
        .in("status", statusFilters[group])
        .order(group === "Waiting" ? "send_at" : "updated_at", {
          ascending: group === "Waiting",
        })
        .order("id")
        .range(page * 12, page * 12 + 12)
        .abortSignal(signal);
      if (reply.error) throw reply.error;
      return reply.data;
    },
    refetchInterval: 20_000,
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
            {gmail.data?.deliveryHeld && (
              <Status tone="warn">Automated delivery paused</Status>
            )}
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
        <section
          className="delivery-queue"
          aria-labelledby="delivery-queue-title"
        >
          <h3 id="delivery-queue-title">Delivery queue</h3>
          <div
            className="delivery-filters"
            role="group"
            aria-label="Filter delivery queue"
          >
            {queueGroups.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={group === item}
                onClick={() => {
                  setGroup(item);
                  setPage(0);
                }}
              >
                {item}
              </button>
            ))}
          </div>
          {isDemo || queue.isSuccess ? (
            <div className="delivery-rows">
              {queue.data?.slice(0, 12).map((row) => {
                const snapshot = row.entity_snapshot as {
                  recordId?: string;
                  recordKind?: string;
                  linkId?: string;
                } | null;
                const workTarget =
                  snapshot?.recordId &&
                  (snapshot.recordKind === "note" ||
                    snapshot.recordKind === "resource")
                    ? recordLink("coach", {
                        kind: snapshot.recordKind,
                        id: snapshot.recordId,
                        assignmentId: snapshot.linkId,
                        studentId: row.student_id,
                      })
                    : snapshot?.recordId &&
                        snapshot.recordKind === "assignment" &&
                        row.student_id
                      ? `/coach/students/${encodeURIComponent(row.student_id)}/work#practice-${encodeURIComponent(snapshot.recordId)}`
                      : undefined;
                const target = row.booking_id
                  ? { kind: "booking" as const, id: row.booking_id }
                  : row.lesson_id
                    ? { kind: "lesson" as const, id: row.lesson_id }
                    : null;
                const learner = data.students.find(
                  (student) => student.id === row.student_id,
                )?.fullName;
                const held =
                  row.delivery_mode === "held" ||
                  (row.delivery_mode === "automated" &&
                    gmail.data?.deliveryHeld) ||
                  (row.delivery_mode === "manual" &&
                    gmail.data?.manualDeliveryHeld) ||
                  (row.delivery_mode === "transactional" &&
                    gmail.data?.transactionalDeliveryHeld);
                const label =
                  row.status === "sent"
                    ? "Accepted by Gmail"
                    : held &&
                        ["queued", "approved", "draft", "failed"].includes(
                          row.status,
                        ) &&
                        row.last_error !== "delivery_outcome_unverified"
                      ? "Held"
                      : row.status === "failed"
                        ? row.last_error === "delivery_outcome_unverified"
                          ? "Outcome unconfirmed"
                          : "Failed · retry pending"
                        : row.status === "cancelled"
                          ? "Skipped"
                          : row.status === "sending"
                            ? "Sending"
                            : row.status === "draft"
                              ? "Needs approval"
                              : row.notification_batch_id &&
                                  Date.parse(row.send_at) > Date.now()
                                ? "Collecting"
                                : "Queued";
                return (
                  <article key={row.id}>
                    <CalendarClock size={17} aria-hidden />
                    <div>
                      {workTarget ? (
                        <Link to={workTarget}>{row.subject}</Link>
                      ) : target ? (
                        <Link
                          to={recordLink("coach", {
                            ...target,
                            studentId: row.student_id,
                          })}
                        >
                          {row.subject}
                        </Link>
                      ) : (
                        <strong>{row.subject}</strong>
                      )}
                      <small>
                        {learner && `${learner} · `}
                        {formatStudioDateTime(
                          group === "Waiting" ? row.send_at : row.updated_at,
                          data.settings.timezone,
                        )}
                      </small>
                    </div>
                    <Status
                      tone={
                        row.status === "failed"
                          ? "warn"
                          : row.status === "sent"
                            ? "good"
                            : "neutral"
                      }
                    >
                      {label}
                    </Status>
                  </article>
                );
              })}
              {!queue.data?.length && (
                <p>
                  {group === "Waiting"
                    ? "Nothing is waiting to send."
                    : "No matching email activity."}
                </p>
              )}
            </div>
          ) : queue.isError ? (
            <p role="alert">
              Delivery activity is unavailable.{" "}
              <button type="button" onClick={() => void queue.refetch()}>
                Retry
              </button>
            </p>
          ) : (
            <p role="status">Loading delivery activity…</p>
          )}
          {(page > 0 || (queue.data?.length ?? 0) > 12) && (
            <div className="form-actions">
              <button
                type="button"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <button
                type="button"
                disabled={(queue.data?.length ?? 0) <= 12}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
