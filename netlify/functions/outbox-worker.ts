import {queueArrivalUpdates} from "./_shared/arrival-mail";
import {
  workerEnabled,
  disabledWorkerResponse,
  disabledWorkerResult,
  emailDeliveryEnabled,
  forwardEmailDeliveryEnabled,
} from "./_shared/worker-controls";
import type { Config } from "@netlify/functions";
import { dispatchNotificationBatches } from "./_shared/dispatch-notification-batches";
import { dispatchOutbox } from "./_shared/outbox-dispatch";
import { evaluateStudioAutomations } from "./_shared/automation-engine";
import { serviceClient } from "./_shared/supabase";
export default async () => {
  // Claim only the explicitly authorized lanes, before running general automation.
  const manual = emailDeliveryEnabled("manual")
    ? await dispatchOutbox({ mode: "manual" })
    : null;
  const transactional = emailDeliveryEnabled("transactional")
    ? await dispatchOutbox({ mode: "transactional" })
    : null;
  const forward = forwardEmailDeliveryEnabled();
  const automated = forward ? await dispatchOutbox({ batchSize: 5 }) : null;
  if (forward && !workerEnabled("automations")) {
    const batches = await dispatchNotificationBatches(
      serviceClient(),
      Netlify.env.get("NOTIFICATION_BATCHES_ENABLED") !== "true",
    );
    return Response.json({
      ...disabledWorkerResult("automations"),
      manual,
      transactional,
      automated,
      ...batches,
    });
  }
  if (!workerEnabled("automations"))
    return manual || transactional
      ? Response.json({
          ...disabledWorkerResult("automations"),
          manual,
          transactional,
        })
      : disabledWorkerResponse("automations");
  const db = serviceClient(),
    studios = await db.from("studios").select("id");
  if (studios.error) throw studios.error;
  const deadline = Date.now() + 10_000;
  await queueArrivalUpdates(db, Date.now()+2000).catch(()=>console.warn("Arrival evaluation unavailable"));
  for (const studio of studios.data ?? []) {
    if (!workerEnabled("automations"))
      return disabledWorkerResponse("automations");
    if (Date.now() >= deadline) break;
    try {
      await evaluateStudioAutomations(
        db,
        studio.id,
        crypto.randomUUID(),
        deadline,
      );
    } catch {
      console.error(
        JSON.stringify({
          event: "automation.evaluation_failed",
          studioId: studio.id,
          code: "AUTOMATION_EVALUATION_FAILED",
        }),
      );
    }
  }
  return Response.json({
    ok: true,
    manual,
    transactional,
    ...(automated ?? (await dispatchOutbox({ batchSize: 5 }))),
    ...(emailDeliveryEnabled("automated") &&
    Netlify.env.get("NOTIFICATION_BATCHES_ENABLED") === "true"
      ? await dispatchNotificationBatches(db)
      : {}),
  });
};
export const config: Config = { schedule: "*/5 * * * *" };
