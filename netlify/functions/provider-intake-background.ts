import type { Config, Context } from "@netlify/functions";
import { runScheduledWorker } from "./_shared/scheduled-worker";
import { runProviderIntake } from "./_shared/provider-intake";

export default async (request: Request, context: Context) => {
  return await runScheduledWorker(
    "provider-intake",
    request,
    context,
    async (telemetry) => {
      const result = await runProviderIntake(telemetry);
      if ("calendarImported" in result) {
        const { calendarImported, calendarReview, gmailImported, gmailReview } =
          result;
        telemetry.outcome("intake_completed", {
          calendarImported,
          calendarReview,
          gmailImported,
          gmailReview,
        });
      }
    },
  );
};

export const config: Config = { background: true };
