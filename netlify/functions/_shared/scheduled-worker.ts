import {
  workerEnabled,
  assertWorkerEnabled,
  disabledWorkerResponse,
  WorkerDisabledError,
} from "./worker-controls";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "@netlify/functions";
import { serviceClient } from "./supabase";
import {
  safeWorkerError,
  workerTelemetry,
  type WorkerTelemetry,
} from "./worker-telemetry";

export type ScheduledWorker = "provider-intake" | "booking-maintenance";
function signature(body: string) {
  const key = Netlify.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new Error("Worker configuration is unavailable.");
  // Domain separation: the service key itself never leaves this process.
  return createHmac("sha256", key)
    .update("coachd-scheduled-worker-v1\n" + body)
    .digest("hex");
}

export async function dispatchScheduledWorker(
  worker: ScheduledWorker,
  context: Context,
) {
  if (!workerEnabled(worker)) return disabledWorkerResponse(worker);
  const telemetry = workerTelemetry(worker, context.requestId);
  try {
    telemetry.stage("enqueue");
    if (
      !/^[a-z0-9-]+$/.test(context.site.name || "") ||
      !/^[a-f0-9]{24}$/.test(context.deploy.id)
    )
      throw new Error("Worker configuration is unavailable.");
    const db = serviceClient();
    const job = await db
      .rpc("enqueue_scheduled_worker", { p_worker: worker })
      .abortSignal(AbortSignal.timeout(5000));
    if (job.error) throw job.error;
    if (!job.data) {
      telemetry.success("already_running");
      return Response.json({ ok: true, status: "already_running" });
    }
    telemetry.correlate(job.data);
    telemetry.stage("dispatch");
    assertWorkerEnabled(worker);
    const body = JSON.stringify({
      worker,
      jobId: job.data,
      deployId: context.deploy.id,
    });
    // Pin dispatch to the invoking artifact; never follow a redirect to another host.
    const response = await fetch(
      `https://${context.deploy.id}--${context.site.name}.netlify.app/.netlify/functions/${worker}-background`,
      {
        method: "POST",
        body,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: {
          "content-type": "application/json",
          "x-worker-signature": signature(body),
        },
      },
    );
    if (response.status !== 202)
      throw new Error(
        "PROVIDER_UNAVAILABLE: Background dispatch was not accepted.",
      );
    telemetry.success("accepted");
    return Response.json(
      { ok: true, status: "accepted", jobId: job.data },
      { status: 202 },
    );
  } catch (error) {
    if (error instanceof WorkerDisabledError)
      return disabledWorkerResponse(worker);
    const safe = telemetry.failure(error);
    // Pending receipt survives failed/ambiguous delivery; the next schedule retries it.
    throw new Error(safe.message);
  }
}

export async function runScheduledWorker(
  worker: ScheduledWorker,
  request: Request,
  context: Context,
  process: (telemetry: WorkerTelemetry) => Promise<unknown>,
) {
  const telemetry = workerTelemetry(worker, context.requestId);
  let token: string | undefined, jobId: string | undefined;
  let workCompleted = false;
  try {
    telemetry.stage("authorization");
    const body = await request.text(),
      supplied = request.headers.get("x-worker-signature") || "";
    const expected = signature(body);
    if (
      request.method !== "POST" ||
      !/^[a-f0-9]{64}$/.test(supplied) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
    )
      throw new Error("Worker authorization failed.");
    const input = JSON.parse(body);
    if (
      input.worker !== worker ||
      input.deployId !== context.deploy.id ||
      !/^[a-f0-9-]{36}$/.test(input.jobId)
    )
      throw new Error("Worker authorization failed.");
    if (!workerEnabled(worker)) return disabledWorkerResponse(worker);
    jobId = input.jobId as string;
    telemetry.correlate(jobId);
    telemetry.stage("claim");
    const db = serviceClient();
    const claim = await db.rpc("claim_scheduled_worker", {
      p_worker: worker,
      p_job: jobId,
    });
    if (claim.error) throw claim.error;
    if (!claim.data) {
      telemetry.success("claim_unavailable");
      return;
    }
    token = claim.data;
    assertWorkerEnabled(worker);
    await process(telemetry);
    workCompleted = true;
    telemetry.stage("completion");
    const receipt = { p_worker: worker, p_job: jobId, p_token: token };
    let finish = await db.rpc("finish_scheduled_worker", receipt);
    if (finish.error && safeWorkerError(finish.error).retryable) {
      // Retain the same lease and checkpoint the completed work. A failed write
      // must not convert completed effects into an immediate work retry.
      telemetry.failure(finish.error, "checkpoint_retry");
      finish = await db.rpc("finish_scheduled_worker", receipt);
    }
    if (finish.error) throw finish.error;
    if (!finish.data) throw new Error("Worker completion claim expired.");
    telemetry.success();
  } catch (error) {
    const disabled = error instanceof WorkerDisabledError;
    const safe = disabled
      ? { category: "configuration", message: "Worker execution is disabled." }
      : telemetry.failure(
          error,
          workCompleted ? "checkpoint_pending" : "failed",
        );
    if (token && !workCompleted) {
      try {
        telemetry.stage("failure_receipt");
        const db = serviceClient();
        const finish = await db.rpc("finish_scheduled_worker", {
          p_worker: worker,
          p_job: jobId,
          p_token: token,
          p_error: safe.category === "transport" ? "provider" : safe.category,
        });
        if (finish.error) telemetry.failure(finish.error, "checkpoint_pending");
        else if (!finish.data)
          telemetry.failure(
            new Error("Worker receipt unavailable."),
            "checkpoint_unconfirmed",
          );
      } catch (receiptError) {
        telemetry.failure(receiptError, "checkpoint_pending");
      }
    }
    if (disabled) return disabledWorkerResponse(worker);
    // Reject, rather than returning an error Response: Netlify background retries
    // only see handler errors. Lost completion replies remain fenced/recoverable.
    throw new Error(safe.message);
  }
}
