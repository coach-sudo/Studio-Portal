import { activeCalendarRoles } from "./_shared/calendar-roles";
import {
  workerEnabled,
  disabledWorkerResponse,
} from "./_shared/worker-controls";
import type { Config, Context } from "@netlify/functions";
import { googleAccessToken } from "./_shared/google";
import { serviceClient } from "./_shared/supabase";
import { projectCalendarItem } from "./_shared/calendar-projection";

import { workerTelemetry } from "./_shared/worker-telemetry";

export default async (_request?: Request, context?: Context) => {
  if (!workerEnabled("calendar")) return disabledWorkerResponse("calendar");
  const telemetry = workerTelemetry(
    "calendar",
    context?.requestId ?? crypto.randomUUID(),
  );
  try {
    telemetry.stage("claim");
    const db = serviceClient();
    const { data: items, error } = await db.rpc("claim_calendar_projections", {
      batch_size: 10,
    });
    if (error) throw error;
    if (!items?.length) {
      telemetry.success("no_claims", { claimed: 0 });
      return Response.json({ ok: true, processed: 0 });
    }
    telemetry.stage("calendar_roles");
    const { outgoing } = await activeCalendarRoles();
    let projected = 0;
    telemetry.stage("projection");
    for (const item of items) {
      if (!workerEnabled("calendar")) break;
      if (
        await projectCalendarItem(
          db,
          item,
          () => googleAccessToken(AbortSignal.timeout(3500)),
          outgoing,
          telemetry,
        )
      )
        projected++;
    }
    telemetry.success(
      projected === items.length ? "projected" : "projection_pending",
      { claimed: items.length, projected, pending: items.length - projected },
    );
    return Response.json({
      ok: true,
      processed: items.length,
      projected,
      pending: items.length - projected,
    });
  } catch (error) {
    throw new Error(telemetry.failure(error).message);
  }
};
export const config: Config = { schedule: "*/5 * * * *" };
