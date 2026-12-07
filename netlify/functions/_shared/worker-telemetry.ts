export function safeWorkerError(error: unknown): {
  category: string;
  message: string;
  retryable: boolean;
  code?: string;
  operation?: string;
} {
  if (error instanceof WorkerOperationError)
    return { ...safeWorkerError(error.cause), operation: error.operation };
  const code =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : "";
  const name = error instanceof Error ? error.name : "";
  const errorType = error instanceof Error ? error.constructor.name : "";
  const message = error instanceof Error ? error.message : "";
  if (name === "AbortError" || name === "TimeoutError" || code === "57014")
    return {
      category: "timeout",
      message: "Worker operation timed out.",
      retryable: true,
    };
  if (
    /^(?:[0-9]{2}[0-9A-Z]{3}|[A-Z][0-9][0-9A-Z]{3}|(?:PT|HV|FD)[0-9]{3}|PGRST[0-9]{3})$/.test(
      code,
    )
  )
    return {
      category: "database",
      code,
      message: "Database operation failed.",
      retryable: /^(08|40|53|57|PGRST00)/.test(code) || code === "PT503",
    };
  if (
    !code &&
    typeof error === "object" &&
    error !== null &&
    !(error instanceof Error) &&
    "message" in error &&
    error.message === "TypeError: fetch failed"
  )
    return {
      category: "database",
      message: "Database request did not reach a confirmed outcome.",
      retryable: true,
    };
  const calendarStatus =
    /^calendar_(?:lookup|write|delete)_([1-5][0-9]{2})$/.exec(message);
  if (
    calendarStatus ||
    message.startsWith("PROVIDER_UNAVAILABLE") ||
    errorType === "GoogleAvailabilityError" ||
    errorType === "GoogleAuthorizationError" ||
    /^Stripe[A-Za-z]+Error$/.test(errorType)
  )
    return {
      category: "provider",
      message: "Provider operation failed.",
      retryable: calendarStatus
        ? /^(?:408|429|5[0-9]{2})$/.test(calendarStatus[1])
        : message.startsWith("PROVIDER_UNAVAILABLE") ||
          (errorType === "GoogleAvailabilityError" &&
            error instanceof Error &&
            "retryable" in error &&
            error.retryable === true) ||
          /^(?:StripeAPIError|StripeConnectionError|StripeRateLimitError)$/.test(
            errorType,
          ),
    };
  if (error instanceof TypeError && message === "fetch failed")
    return {
      category: "transport",
      message: "Worker network request failed.",
      retryable: true,
    };
  if (/not configured|Worker configuration/.test(message))
    return {
      category: "configuration",
      message: "Worker configuration is unavailable.",
      retryable: false,
    };
  return {
    category: "internal",
    message: "Worker operation failed.",
    retryable: false,
  };
}

export class WorkerOperationError extends Error {
  constructor(
    readonly operation: string,
    message: string,
    cause: unknown,
  ) {
    super(message, { cause });
  }
}

type Counts = Record<string, number>;

/** Only fixed stage names, aggregate counts and trusted execution IDs enter logs. */
export function workerTelemetry(worker: string, executionId: string) {
  const started = Date.now();
  let stage = "initialization",
    stageStarted = started;
  let jobId: string | undefined;
  const fields = () => ({
    worker,
    executionId,
    jobId,
    stage,
    elapsedMs: Date.now() - started,
    stageElapsedMs: Date.now() - stageStarted,
  });
  const log = (event: string, outcome?: string, counts?: Counts) =>
    console.info(JSON.stringify({ ...fields(), event, outcome, counts }));
  return {
    stage(next: string) {
      log("stage_completed");
      stage = next;
      stageStarted = Date.now();
      log("stage_started");
    },
    correlate(id: string) {
      jobId = id;
    },
    success(outcome = "completed", counts?: Counts) {
      log("completed", outcome, counts);
    },
    outcome(outcome: string, counts: Counts) {
      log("business_outcome", outcome, counts);
    },
    failure(error: unknown, outcome = "failed") {
      const safe = safeWorkerError(error);
      console.error(
        JSON.stringify({ ...fields(), event: "failed", outcome, ...safe }),
      );
      return safe;
    },
  };
}
export type WorkerTelemetry = ReturnType<typeof workerTelemetry>;
