import {
  workerEnabled,
  assertWorkerEnabled,
  WorkerDisabledError,
} from "./worker-controls";
import { safeWorkerError, type WorkerTelemetry } from "./worker-telemetry";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GoogleAuthorizationError, GoogleAvailabilityError } from "./google";
type CalendarEvent = {
  id?: string;
  etag?: string;
  recurrence?: string[];
  status?: string;
  summary?: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
  location?: string;
  description?: string;
  attendees?: { email?: string }[];
  attendeesOmitted?: boolean;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] };
};
type ClaimedItem = { projection: unknown; lesson: unknown };
type Projection = {
  id: string;
  claim_token: string;
  external_event_id?: string;
  external_version?: string;
  conference_request_id?: string;
};
import type { Tables } from "../../../src/types/database.generated";
/** Recover a successful insert after losing its response without duplicating the event. */
export const lessonCalendarId = (lessonId: string) =>
  `coachd${lessonId.replaceAll("-", "").toLowerCase()}`;
export async function projectCalendarItem(
  db: SupabaseClient,
  item: ClaimedItem,
  accessToken: () => Promise<string>,
  calendarId: string,
  telemetry?: WorkerTelemetry,
) {
  if (!workerEnabled("calendar")) return false;
  const p = item.projection as Projection,
    l = item.lesson as Tables<"lessons">;
  const physical=l.location_type==="in_person"||l.meeting_provider==="in_person";
  let result: CalendarEvent = {};
  let checkpointing = false;
  const finish = async (failed = false, errorCode?: string) => {
    checkpointing = true;
    telemetry?.stage("checkpoint");
    const receipt = {
      p_id: p.id,
      p_token: p.claim_token,
      p_failed: failed,
      p_result: {
        ...result,
        errorCode,
        joinUrl: physical?undefined:
          result.hangoutLink ||
          result.conferenceData?.entryPoints?.find(
            (e) => e.entryPointType === "video",
          )?.uri,
      },
    };
    let response = await db.rpc("finish_calendar_projection", receipt);
    if (response.error && safeWorkerError(response.error).retryable) {
      // Retry the same fenced receipt, without repeating the Calendar mutation.
      telemetry?.failure(response.error, "checkpoint_retry");
      response = await db.rpc("finish_calendar_projection", receipt);
    }
    if (response.error) throw response.error;
    return response.data === true;
  };
  try {
    telemetry?.stage("provider_authorization");
    const token = await accessToken();
    const root = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
    const eventId = p.external_event_id || lessonCalendarId(l.id),
      url = `${root}/${encodeURIComponent(eventId)}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
    assertWorkerEnabled("calendar");
    telemetry?.stage("provider_lookup");
    const lookup = await fetch(url, { headers });
    const existing = lookup.ok
      ? ((await lookup.json()) as CalendarEvent)
      : null;
    if (!lookup.ok && ![404, 410].includes(lookup.status))
      throw new Error(`calendar_lookup_${lookup.status}`);
    if (existing?.recurrence?.length)
      throw new Error("calendar_series_requires_review");
    const externalChange = Boolean(
      existing?.etag &&
      p.external_version &&
      existing.etag !== p.external_version &&
      Netlify.env.get("GOOGLE_CALENDAR_INBOUND_ENABLED") === "true" &&
      workerEnabled("provider-intake"),
    );
    if (existing && !externalChange) result = existing;
    if (existing?.etag) headers["If-Match"] = existing.etag;
    telemetry?.stage("validate_claim");
    const current = await db.rpc("calendar_claim_current", {
      p_id: p.id,
      p_token: p.claim_token,
    });
    if (current.error) throw current.error;
    if (!current.data) return await finish();
    assertWorkerEnabled("calendar");
    if (["cancelled", "late_cancelled"].includes(l.status)) {
      if (externalChange)
        throw new Error("calendar_external_change_requires_review");
      if (existing) {
        telemetry?.stage("provider_delete");
        const response = await fetch(`${url}?sendUpdates=all`, {
          method: "DELETE",
          headers,
        });
        if (!response.ok && ![404, 410].includes(response.status))
          throw new Error(`calendar_delete_${response.status}`);
      }
      return await finish();
    }
    if (p.external_event_id && !existing)
      throw new Error("calendar_event_missing_requires_review");
    telemetry?.stage("read_lesson_context");
    const [
      { data: participants, error: participantError },
      { data: studio, error: studioError },
    ] = await Promise.all([
      db
        .from("lesson_participants")
        .select("email")
        .eq("lesson_id", l.id)
        .eq("status", "confirmed"),
      db.from("studios").select("name").eq("id", l.studio_id).single(),
    ]);
    if (participantError || studioError) throw participantError || studioError;
    const place=physical?(await db.rpc("ip01_arrival",{p:{op:"calendar",lesson:l.id}})).data:null;
    const body = {
      summary: l.topic,
      start: { dateTime: l.starts_at },
      end: { dateTime: l.ends_at },
      location: physical?(place?.label??(l.location_type==="in_person"?"In person":undefined)):l.location_label,
      description: [
        `Managed by ${studio?.name || "Studio"}`,
        physical&&l.location_type==="in_person"?"See your lesson or arrival email for directions.":!physical&&l.join_url && l.meeting_provider !== "google_meet"
          ? `Join: ${l.join_url}`
          : null,
      ]
        .filter(Boolean)
        .join("\n"),
      attendees: (participants || [])
        .filter((p) => p.email)
        .map((p) => ({ email: p.email })),
    };

    telemetry?.stage("validate_claim");
    const check = await db.rpc("calendar_claim_current", {
      p_id: p.id,
      p_token: p.claim_token,
    });
    if (check.error) throw check.error;
    if (!check.data) return await finish();
    assertWorkerEnabled("calendar");
    // A stale claim may follow a provider write whose receipt was lost. Confirm
    // the projected fields before sending another update to the attendees.
    if (
      existing &&
      existing.id === eventId &&
      existing.status !== "cancelled" &&
      (!physical||(!existing.conferenceData&&!existing.hangoutLink)) &&
      !existing.attendeesOmitted &&
      existing.summary === body.summary &&
      Date.parse(existing.start?.dateTime ?? "") ===
        Date.parse(body.start.dateTime) &&
      Date.parse(existing.end?.dateTime ?? "") ===
        Date.parse(body.end.dateTime) &&
      (existing.location || "") === (body.location || "") &&
      (existing.description || "") === body.description &&
      JSON.stringify(
        (existing.attendees || [])
          .map(({ email }) => email?.toLowerCase())
          .sort(),
      ) ===
        JSON.stringify(
          body.attendees.map(({ email }) => email.toLowerCase()).sort(),
        )
    ) {
      result = existing;
      telemetry?.outcome("provider_already_current", { reconciled: 1 });
      return await finish();
    }
    if (externalChange)
      throw new Error("calendar_external_change_requires_review");
    telemetry?.stage("provider_write");
    const response = await fetch(
      `${existing ? url : root}?conferenceDataVersion=1&sendUpdates=all`,
      {
        method: existing ? "PATCH" : "POST",
        headers,
        body: JSON.stringify({
          ...body,
          ...(!existing && { id: eventId }),
          ...(physical?{conferenceData:null}:{}),
          ...(!physical&&!existing &&
            l.meeting_provider === "google_meet" && {
              conferenceData: {
                createRequest: {
                  requestId: p.conference_request_id || `meet-${l.id}`,
                  conferenceSolutionKey: { type: "hangoutsMeet" },
                },
              },
            }),
        }),
      },
    );
    if (!response.ok) throw new Error(`calendar_write_${response.status}`);
    result = (await response.json()) as CalendarEvent;
    return await finish();
  } catch (error) {
    if (checkpointing) throw error;
    if (!(error instanceof WorkerDisabledError))
      telemetry?.failure(error, "projection_pending");
    await finish(
      true,
      error instanceof WorkerDisabledError
        ? "worker_disabled"
        : error instanceof GoogleAuthorizationError
          ? "calendar_authorization"
          : error instanceof GoogleAvailabilityError && error.throttled
            ? "calendar_lookup_429"
            : error instanceof Error &&
                ["AbortError", "TimeoutError"].includes(error.name)
              ? "calendar_timeout"
              : error instanceof Error && /^calendar_/.test(error.message)
                ? error.message
                : "calendar_sync_failed",
    );
    return false;
  }
}
