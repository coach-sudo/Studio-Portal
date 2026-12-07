import type { Config, Context } from "@netlify/functions";
import { workerTelemetry } from "./_shared/worker-telemetry";
import { runLessonAutopay, trainingStripe } from "./_shared/training-autopay";

export default async (_request: Request, context: Context) => {
  if (Netlify.env.get("TRAINING_AUTOPAY_WORKER") !== "true")
    return Response.json({ status: "disabled" });
  const provider = trainingStripe(context);
  if (!provider) return Response.json({ status: "disabled" });
  const telemetry = workerTelemetry("training-autopay", context.requestId);
  try {
    const result = await runLessonAutopay(
      provider.stripe,
      provider.live,
      telemetry,
    );
    telemetry.success(
      result.pending
        ? "reconciliation_pending"
        : result.processed
          ? "reconciled"
          : "no_claims",
      result,
    );
    return Response.json({
      status: provider.live ? "live-mode" : "test-mode",
      ...result,
    });
  } catch (error) {
    throw new Error(telemetry.failure(error).message);
  }
};

export const config: Config = { schedule: "*/2 * * * *" };
