import type { Config, Context } from "@netlify/functions";
import { healthRpc, runStudioHealth } from "./_shared/studio-health";
import { serviceClient } from "./_shared/supabase";
import { workerTelemetry } from "./_shared/worker-telemetry";

export default async function studioHealthMonitor(
  _request?: Request,
  context?: Context,
) {
  const configured = Netlify.env.get("STUDIO_HEALTH_MONITOR_ENABLED");
  const production =
    Netlify.env.get("SITE_ID") === "93829451-dbcf-4863-a07f-fa448cb17494" &&
    Netlify.env.get("CONTEXT") === "production";
  if (configured === undefined ? !production : configured !== "true")
    return Response.json({ status: "disabled" });
  const telemetry = workerTelemetry(
    "studio-health-monitor",
    context?.requestId ?? crypto.randomUUID(),
  );
  try {
    telemetry.stage("find_due_checks");
    const db = serviceClient();
    // Bound total work per invocation. The durable per-studio lease also fences manual checks.
    const studios = await healthRpc<string[]>(db, "studio_health_due");
    const batch = studios.slice(0, 3);
    telemetry.stage("check_studios");
    const results = await Promise.allSettled(
      batch.map((studio) => runStudioHealth(db, studio, true)),
    );
    let checked = 0,
      failed = 0,
      recentOrRunning = 0,
      evidenceFailures = 0,
      observationsNeedingAttention = 0,
      observationsUnavailable = 0;
    for (const result of results) {
      if (result.status === "rejected") {
        failed++;
        telemetry.failure(result.reason, "monitor_execution_failed");
      } else if (result.value.state === "recent_or_running") {
        recentOrRunning++;
      } else {
        checked++;
        evidenceFailures += result.value.evidenceFailures ?? 0;
        for (const observation of result.value.health.observations) {
          if (observation.state === "unavailable") observationsUnavailable++;
          if (
            observation.state === "attention" ||
            observation.state === "degraded"
          )
            observationsNeedingAttention++;
        }
      }
    }
    const counts = {
      checked,
      failed,
      recentOrRunning,
      evidenceFailures,
      observationsNeedingAttention,
      observationsUnavailable,
    };
    telemetry.success(
      failed
        ? "monitor_execution_incomplete"
        : evidenceFailures
          ? "observations_with_missing_evidence"
          : checked
            ? "observations_recorded"
            : "no_new_checks",
      counts,
    );
    return Response.json(counts, { status: failed ? 503 : 200 });
  } catch (error) {
    telemetry.failure(error, "monitor_execution_failed");
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
export const config: Config = { schedule: "*/15 * * * *" };
