import { releaseMetadata } from "./release";

export const workerSettings = {
  "provider-intake": "WORKER_PROVIDER_INTAKE_ENABLED",
  calendar: "WORKER_CALENDAR_ENABLED",
  "booking-maintenance": "WORKER_BOOKING_MAINTENANCE_ENABLED",
  automations: "WORKER_AUTOMATIONS_ENABLED",
} as const;
export type ControlledWorker = keyof typeof workerSettings;

/** Server configuration only. Never accept request headers, URLs or client flags. */
export function workerEnabled(worker: ControlledWorker): boolean {
  const get = (key: string) => globalThis.Netlify?.env.get(key);
  const configured = get(workerSettings[worker]);
  // An explicitly configured value always wins; only exact `true` enables work.
  if (configured !== undefined) return configured === "true";
  const site = get("SITE_ID");
  const context = get("CONTEXT") || releaseMetadata().context;
  if (site === "d83ff6cb-f57b-4741-8c3c-3eaae7adab19") return false;
  if (context === "production")
    return site === "93829451-dbcf-4863-a07f-fa448cb17494";
  // Preserve unlinked local/dev execution. Every hosted non-production site
  // requires explicit opt-in, including previews of the production site.
  return !site && ["local", "dev", "deploy-preview"].includes(context);
}

export class WorkerDisabledError extends Error {
  readonly worker: ControlledWorker;
  constructor(worker: ControlledWorker) {
    super("Worker execution is disabled.");
    this.worker = worker;
    this.name = "WorkerDisabledError";
  }
}
export function assertWorkerEnabled(worker: ControlledWorker) {
  if (!workerEnabled(worker)) throw new WorkerDisabledError(worker);
}
export function disabledWorkerResult(worker: ControlledWorker) {
  // Background return bodies are discarded by Netlify; the log is the evidence.
  console.info(JSON.stringify({ event: "worker.disabled", worker }));
  return { ok: true, status: "disabled", worker } as const;
}
export function disabledWorkerResponse(worker: ControlledWorker) {
  return Response.json(disabledWorkerResult(worker));
}

export type EmailDeliveryMode = "manual" | "transactional" | "automated";

export function emailEmergencyHold(): boolean {
  const value = globalThis.Netlify?.env.get("EMAIL_DELIVERY_ENABLED");
  return value !== undefined && value !== "true";
}

export function forwardEmailCutoff(): string | undefined {
  const get = (key: string) => globalThis.Netlify?.env.get(key);
  const cutoff = get("EMAIL_AUTOMATED_DELIVERY_NOT_BEFORE");
  if (
    get("EMAIL_AUTOMATED_DELIVERY_ENABLED") !== "true" ||
    emailEmergencyHold() ||
    !cutoff ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(cutoff) ||
    !Number.isFinite(Date.parse(cutoff))
  )
    return undefined;
  return cutoff;
}
export const forwardEmailDeliveryEnabled = () => Boolean(forwardEmailCutoff());

export function emailDeliveryEnabled(mode: EmailDeliveryMode): boolean {
  if (emailEmergencyHold()) return false;
  if (mode === "automated") {
    const automated = globalThis.Netlify?.env.get(
      "EMAIL_AUTOMATED_DELIVERY_ENABLED",
    );
    return automated === undefined
      ? workerEnabled("automations")
      : forwardEmailDeliveryEnabled();
  }
  const key =
    mode === "manual"
      ? "EMAIL_MANUAL_DELIVERY_ENABLED"
      : "EMAIL_TRANSACTIONAL_DELIVERY_ENABLED";
  const configured = globalThis.Netlify?.env.get(key);
  return configured === undefined
    ? workerEnabled("automations")
    : configured === "true";
}

export function anyOutboxDeliveryEnabled(): boolean {
  return (
    emailDeliveryEnabled("manual") ||
    emailDeliveryEnabled("transactional") ||
    emailDeliveryEnabled("automated")
  );
}

export class EmailDeliveryHeldError extends Error {
  constructor() {
    super("Email delivery is paused.");
  }
}

export function assertEmailDeliveryEnabled(mode: EmailDeliveryMode) {
  if (!emailDeliveryEnabled(mode)) throw new EmailDeliveryHeldError();
}
