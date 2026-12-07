import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Dialog, Status } from "../../components/Primitives";
import { studioCommand } from "../../data/bookingCommands";
import { formatStudioDateTime } from "../../domain/presentation";
import type { GmailConnection } from "../../domain/systemHealth";
import { supabase } from "../../lib/supabase";
import type { Tables } from "../../types/database.generated";

const categories = {
  booking_confirmations: "Booking confirmations",
  booking_changes: "Reschedules and cancellations",
  lesson_reminders: "Lesson reminders",
  published_feedback: "Published feedback",
  assignments: "Assignments",
} as const;
const events: Record<keyof typeof categories, string[]> = {
  booking_confirmations: [
    "booking.confirmed.student",
    "booking.confirmed.coach",
  ],
  booking_changes: [
    "lesson.rescheduled.student",
    "lesson.rescheduled.coach",
    "lesson.cancelled.student",
    "lesson.cancelled.coach",
  ],
  lesson_reminders: ["booking.reminder.student"],
  published_feedback: ["note.published.student"],
  assignments: ["assignment.assigned.student"],
};
type Row = Pick<
  Tables<"outbox_messages">,
  | "id"
  | "subject"
  | "recipient"
  | "status"
  | "delivery_mode"
  | "event_key"
  | "send_at"
  | "created_at"
  | "last_error"
  | "notification_batch_id"
  | "delivery_provider_started_at"
  | "coach_held_at"
  | "version"
>;
type Action =
  | "cancel"
  | "hold"
  | "resume"
  | "retry"
  | "send_now"
  | "reschedule"
  | "approve"
  | "regenerate";
const actionLabel: Record<Action, string> = {
  cancel: "Cancel delivery",
  hold: "Hold",
  resume: "Resume",
  retry: "Retry delivery",
  send_now: "Send now",
  reschedule: "Reschedule",
  approve: "Approve draft",
  regenerate: "Prepare current reminder",
};
function outboxStatus(row: Row, gmail?: GmailConnection) {
  if (row.status === "sent") return "Gmail accepted";
  if (row.status === "cancelled") return "Canceled";
  if (
    row.last_error === "delivery_outcome_unverified" ||
    (row.status !== "sending" && row.delivery_provider_started_at)
  )
    return "Delivery uncertain";
  if (row.status === "sending") return "Processing";
  if (row.delivery_mode === "held")
    return row.event_key === "booking.reminder.student" &&
      Date.parse(row.send_at) < Date.now() - 15 * 60_000
      ? "Stale historical reminder"
      : "Historical hold";
  if (
    row.coach_held_at ||
    (row.delivery_mode === "automated" && gmail?.deliveryHeld) ||
    (row.delivery_mode === "manual" && gmail?.manualDeliveryHeld) ||
    (row.delivery_mode === "transactional" && gmail?.transactionalDeliveryHeld)
  )
    return "Held";
  if (row.status === "failed") return "Failed";
  if (row.status === "draft") return "Draft";
  if (Date.parse(row.send_at) > Date.now()) return "Scheduled";
  return "Queued";
}
const cancelable = (row: Row) =>
  !row.delivery_provider_started_at &&
  row.last_error !== "delivery_outcome_unverified" &&
  ["draft", "approved", "queued", "failed", "sending"].includes(row.status);

function rowActions(row: Row, gmail?: GmailConnection): Action[] {
  if (!cancelable(row)) return [];
  if (
    row.delivery_mode === "held" &&
    row.event_key === "booking.reminder.student" &&
    !row.notification_batch_id
  )
    return ["regenerate", "cancel"];
  if (
    row.status === "draft" &&
    row.delivery_mode === "automated" &&
    gmail?.deliveryHeld === false
  )
    return ["approve", "cancel"];
  if (
    row.delivery_mode === "held" ||
    row.notification_batch_id ||
    row.status === "sending" ||
    row.status === "draft"
  )
    return ["cancel"];
  const laneHeld =
    row.delivery_mode === "manual"
      ? gmail?.manualDeliveryHeld
      : row.delivery_mode === "transactional"
        ? gmail?.transactionalDeliveryHeld
        : gmail?.deliveryHeld;
  const result: Action[] = ["cancel"];
  if (row.coach_held_at) {
    if (laneHeld === false) result.unshift("resume");
    return result;
  }
  result.unshift("hold");
  if (laneHeld === false && row.status === "failed") result.unshift("retry");
  if (laneHeld === false && ["approved", "queued"].includes(row.status)) {
    if (
      row.event_key !== "booking.reminder.student" ||
      Date.parse(row.send_at) <= Date.now()
    )
      result.unshift("send_now");
    if (row.delivery_mode === "manual") result.unshift("reschedule");
  }
  return result;
}
const readableFailure: Record<string, string> = {
  delivery_outcome_unverified:
    "Gmail may have accepted this message. Check Gmail Sent before considering a replacement.",
  delivery_preflight_failed:
    "The message failed before submission. You can retry after checking the recipient.",
  recipient_permission_changed:
    "The recipient is no longer eligible for this email.",
};

export function AutomaticEmailCategories({
  studio,
  isDemo,
}: {
  studio: string;
  isDemo: boolean;
}) {
  const cache = useQueryClient();
  const categoryId = useId();
  const key = ["studio-email-categories", studio];
  const active = useQuery({
    queryKey: key,
    enabled: !isDemo && Boolean(supabase),
    queryFn: async () => {
      const result = await supabase!
        .from("studio_email_categories")
        .select("category,enabled_since")
        .eq("studio_id", studio);
      if (result.error) throw result.error;
      return result.data;
    },
  });
  const toggle = useMutation({
    mutationFn: ({
      category,
      enabled,
    }: {
      category: string;
      enabled: boolean;
    }) =>
      studioCommand("outbox", {
        command: "category_delivery",
        expectedVersion: 1,
        reason: "Change automatic email category",
        payload: { category, enabled },
      }),
    onSuccess: () => cache.invalidateQueries({ queryKey: key }),
  });
  return (
    <fieldset className="outbox-categories">
      <legend>Automatic email</legend>
      {Object.entries(categories).map(([key, label]) => (
        <label
          key={key}
          className="delivery-option"
          htmlFor={`${categoryId}-${key}`}
        >
          <input
            id={`${categoryId}-${key}`}
            type="checkbox"
            checked={Boolean(
              active.data?.find((row) => row.category === key)?.enabled_since,
            )}
            disabled={isDemo || !active.isSuccess || toggle.isPending}
            onChange={(event) =>
              toggle.mutate({
                category: key,
                enabled: event.currentTarget.checked,
              })
            }
          />
          <span>{label}</span>
        </label>
      ))}
      <small>
        Category changes apply to new events. Lesson reminder intervals are
        under Automation rules.
      </small>
      {(active.isError || toggle.isError) && (
        <p role="alert">Category preferences are unavailable.</p>
      )}
    </fieldset>
  );
}

export function CoachOutbox({
  studio,
  timezone,
  isDemo,
  gmail,
}: {
  studio: string;
  timezone: string;
  isDemo: boolean;
  gmail?: GmailConnection;
}) {
  const cache = useQueryClient();
  const [search, setSearch] = useState(""),
    [status, setStatus] = useState(""),
    [origin, setOrigin] = useState(""),
    [category, setCategory] = useState(""),
    [date, setDate] = useState(""),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<Row[]>([]),
    [opened, setOpened] = useState<Row>(),
    [confirm, setConfirm] = useState<{ action: Action; rows: Row[] }>(),
    [sendAt, setSendAt] = useState(""),
    [notice, setNotice] = useState("");
  const fieldId = useId();
  const key = ["coach-outbox", studio];
  function reset() {
    setPage(0);
    setSelected([]);
  }
  const queue = useQuery({
    queryKey: [...key, search, status, origin, category, date, page],
    enabled: !isDemo && Boolean(supabase),
    queryFn: async ({ signal }) => {
      let q = supabase!
        .from("outbox_messages")
        .select(
          "id,subject,recipient,status,delivery_mode,event_key,send_at,created_at,last_error,notification_batch_id,delivery_provider_started_at,coach_held_at,version",
        )
        .eq("studio_id", studio)
        .eq("channel", "email");
      if (search.trim())
        q = q.ilike(
          "recipient",
          "%" + search.trim().replace(/[\\%_]/g, "\\$&") + "%",
        );
      if (status === "historical")
        q = q
          .eq("delivery_mode", "held")
          .in("status", ["queued", "failed", "approved", "draft"]);
      else if (status) q = q.eq("status", status as Row["status"]);
      if (origin) q = q.eq("delivery_mode", origin);
      if (category)
        q = q.in("event_key", events[category as keyof typeof categories]);
      if (date) {
        const day = new Date(date + "T00:00:00"),
          next = new Date(day);
        next.setDate(next.getDate() + 1);
        q = q
          .gte("send_at", day.toISOString())
          .lt("send_at", next.toISOString());
      }
      const result = await q
        .order("created_at", { ascending: false })
        .order("id")
        .range(page * 12, page * 12 + 12)
        .abortSignal(signal);
      if (result.error) throw result.error;
      return result.data;
    },
    refetchInterval: 20_000,
  });
  const historical = useQuery({
    queryKey: [...key, "historical-count"],
    enabled: !isDemo && Boolean(supabase),
    queryFn: async () => {
      const result = await supabase!
        .from("outbox_messages")
        .select("id", { count: "exact", head: true })
        .eq("studio_id", studio)
        .eq("channel", "email")
        .eq("delivery_mode", "held")
        .in("status", ["draft", "approved", "queued", "failed"]);
      if (result.error) throw result.error;
      return result.count ?? 0;
    },
  });
  const preview = useQuery({
    queryKey: [...key, "details", opened?.id],
    enabled: Boolean(opened && supabase),
    queryFn: async () => {
      const row = opened!;
      const privateContent =
        !row.event_key ||
        /account|credentials|invite|gift/i.test(row.event_key);
      const [content, attempts] = await Promise.all([
        privateContent
          ? Promise.resolve({ data: null, error: null })
          : supabase!
              .from("outbox_messages")
              .select("body")
              .eq("studio_id", studio)
              .eq("id", row.id)
              .single(),
        supabase!
          .from("delivery_attempts")
          .select("created_at,succeeded")
          .eq("outbox_message_id", row.id)
          .order("created_at", { ascending: false }),
      ]);
      if (content.error || attempts.error)
        throw content.error || attempts.error;
      return { body: content.data?.body, attempts: attempts.data };
    },
  });
  const change = useMutation({
    mutationFn: async ({ action, rows }: { action: Action; rows: Row[] }) => {
      const first = rows[0];
      const result =
        rows.length > 1
          ? await studioCommand("outbox", {
              command: "cancel_selected",
              expectedVersion: 1,
              reason: "Cancel selected outgoing emails",
              payload: {
                messages: rows.map(({ id, version }) => ({ id, version })),
              },
            })
          : await studioCommand("outbox", {
              command:
                action === "regenerate"
                  ? "regenerate_reminder"
                  : "delivery_action",
              entityId: first.id,
              expectedVersion: first.version,
              reason: "Manage outgoing email",
              payload: {
                action,
                ...(action === "reschedule"
                  ? { at: new Date(sendAt).toISOString() }
                  : {}),
              },
            });
      return result.resource as { changed: string[]; skipped: number };
    },
    onSuccess: (result) => {
      setNotice(
        result.skipped
          ? `${result.changed.length} updated. ${result.skipped} changed or started processing.`
          : actionSuccess(confirm?.action),
      );
      setSelected([]);
      setOpened(undefined);
      setConfirm(undefined);
      return cache.invalidateQueries({ queryKey: key });
    },
    onError: (error) =>
      setNotice(
        error instanceof Error
          ? error.message
          : "The email could not be updated.",
      ),
  });
  const select = (row: Row) =>
    setSelected((current) =>
      current.some((item) => item.id === row.id)
        ? current.filter((item) => item.id !== row.id)
        : [...current, row],
    );
  return (
    <section className="delivery-queue" aria-labelledby="delivery-queue-title">
      <h3 id="delivery-queue-title">Outbox</h3>
      <div className="delivery-filters outbox-filters">
        <label htmlFor={`${fieldId}-recipient`}>
          Recipient
          <input
            id={`${fieldId}-recipient`}
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              reset();
            }}
          />
        </label>
        <label htmlFor={`${fieldId}-status`}>
          Status
          <select
            id={`${fieldId}-status`}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              reset();
            }}
          >
            <option value="">All statuses</option>
            <option value="historical">
              Historical hold ({historical.data ?? 0})
            </option>
            <option value="draft">Draft</option>
            <option value="queued">Queued and scheduled</option>
            <option value="sending">Processing</option>
            <option value="failed">Failed or uncertain</option>
            <option value="sent">Gmail accepted</option>
            <option value="cancelled">Canceled</option>
          </select>
        </label>
        <label htmlFor={`${fieldId}-category`}>
          Category
          <select
            id={`${fieldId}-category`}
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              reset();
            }}
          >
            <option value="">All categories</option>
            {Object.entries(categories).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${fieldId}-origin`}>
          Origin
          <select
            id={`${fieldId}-origin`}
            value={origin}
            onChange={(e) => {
              setOrigin(e.target.value);
              reset();
            }}
          >
            <option value="">All origins</option>
            <option value="manual">Manual</option>
            <option value="automated">Automatic</option>
            <option value="transactional">Transactional</option>
          </select>
        </label>
        <label htmlFor={`${fieldId}-date`}>
          Delivery date
          <input
            id={`${fieldId}-date`}
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              reset();
            }}
          />
        </label>
      </div>
      {notice && <p role="status">{notice}</p>}
      {selected.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setNotice("");
            setConfirm({ action: "cancel", rows: selected });
          }}
        >
          Cancel selected ({selected.length})
        </button>
      )}
      {queue.isError && (
        <p role="alert">
          Outbox unavailable.{" "}
          <button type="button" onClick={() => void queue.refetch()}>
            Try again
          </button>
        </p>
      )}
      {queue.isPending && !isDemo && <p role="status">Loading Outbox…</p>}
      <div className="delivery-rows">
        {queue.data?.slice(0, 12).map((row) => (
          <article key={row.id}>
            <input
              type="checkbox"
              aria-label={`Select ${row.subject}`}
              disabled={!cancelable(row)}
              checked={selected.some((item) => item.id === row.id)}
              onChange={() => select(row)}
            />
            <div>
              <button
                type="button"
                className="outbox-subject"
                onClick={() => {
                  setOpened(row);
                  setNotice("");
                }}
              >
                {row.subject}
              </button>
              <small>
                {row.recipient} · {formatStudioDateTime(row.send_at, timezone)}
              </small>
            </div>
            <Status
              tone={
                row.status === "sent"
                  ? "good"
                  : row.status === "failed"
                    ? "warn"
                    : "neutral"
              }
            >
              {outboxStatus(row, gmail)}
            </Status>
          </article>
        ))}
        {(isDemo || (queue.isSuccess && !queue.data.length)) && (
          <p>No matching emails.</p>
        )}
      </div>
      {(page > 0 || (queue.data?.length ?? 0) > 12) && (
        <div className="form-actions">
          <button
            type="button"
            disabled={!page}
            onClick={() => {
              setSelected([]);
              setPage(page - 1);
            }}
          >
            Previous
          </button>
          <button
            type="button"
            disabled={(queue.data?.length ?? 0) <= 12}
            onClick={() => {
              setSelected([]);
              setPage(page + 1);
            }}
          >
            Next
          </button>
        </div>
      )}
      {opened && !confirm && (
        <Dialog title={opened.subject} onClose={() => setOpened(undefined)}>
          <p>
            {opened.recipient} · {outboxStatus(opened, gmail)}
          </p>
          {opened.notification_batch_id && <p>Part of a combined email.</p>}
          {opened.last_error && (
            <p>
              {readableFailure[opened.last_error] ??
                "Check the message and its source before trying again."}
            </p>
          )}
          {opened.delivery_mode === "held" && (
            <p>
              Historical email. Review its original content before choosing a
              disposition.
            </p>
          )}
          {preview.isError && (
            <p role="alert">
              Preview and delivery history could not be loaded.
            </p>
          )}
          {preview.data?.body ? (
            <p className="outbox-message-body">{preview.data.body}</p>
          ) : (
            preview.isSuccess && (
              <p>Message content is unavailable for preview.</p>
            )
          )}
          {Boolean(preview.data?.attempts?.length) && (
            <ul>
              {preview.data?.attempts?.map((attempt, i) => (
                <li key={i}>
                  {formatStudioDateTime(attempt.created_at, timezone)} ·{" "}
                  {attempt.succeeded
                    ? "Gmail accepted"
                    : "Attempt unsuccessful"}
                </li>
              ))}
            </ul>
          )}
          <div className="form-actions">
            {rowActions(opened, gmail).map((action) => (
              <button
                type="button"
                key={action}
                onClick={() => {
                  setSendAt("");
                  setConfirm({ action, rows: [opened] });
                }}
              >
                {actionLabel[action]}
              </button>
            ))}
            {opened.event_key === "manual.email" &&
              ["sent", "cancelled"].includes(opened.status) && (
                <Link
                  to={`/coach/inbox?replace=${encodeURIComponent(opened.id)}`}
                >
                  Edit a replacement
                </Link>
              )}
          </div>
        </Dialog>
      )}
      {confirm && (
        <Dialog
          title={actionLabel[confirm.action]}
          onClose={() => {
            if (!change.isPending) setConfirm(undefined);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change.mutate(confirm);
            }}
          >
            {confirm.action === "cancel" && (
              <p>
                Cancel{" "}
                {confirm.rows.length === 1
                  ? "this email"
                  : `${confirm.rows.length} emails`}
                ? Delivery history and source records will be kept.
              </p>
            )}
            {confirm.action === "retry" && (
              <p>The worker will check the recipient again before sending.</p>
            )}
            {confirm.action === "reschedule" && (
              <label htmlFor={`${fieldId}-new-time`}>
                New delivery time (local)
                <input
                  id={`${fieldId}-new-time`}
                  type="datetime-local"
                  required
                  value={sendAt}
                  onChange={(e) => setSendAt(e.target.value)}
                />
              </label>
            )}
            {notice && <p role="status">{notice}</p>}
            <div className="form-actions">
              <button
                type="button"
                disabled={change.isPending}
                onClick={() => setConfirm(undefined)}
              >
                Go back
              </button>
              <button
                type="submit"
                className={confirm.action === "cancel" ? "danger" : "primary"}
                disabled={change.isPending}
              >
                {actionLabel[confirm.action]}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
function actionSuccess(action?: Action) {
  if (action === "regenerate")
    return "A replacement draft is ready. The original remains held.";
  if (action === "cancel") return "Delivery canceled.";
  if (action === "hold") return "Email held.";
  if (action === "reschedule") return "Delivery rescheduled.";
  return "Email queued.";
}
