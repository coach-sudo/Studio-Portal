// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { Context } from "@netlify/functions";
import {
  dispatchScheduledWorker,
  runScheduledWorker,
} from "./scheduled-worker";
import { safeWorkerError } from "./worker-telemetry";
import { GoogleAvailabilityError, GoogleAuthorizationError } from "./google";
import Stripe from "stripe";

const f = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("./supabase", () => ({ serviceClient: () => ({ rpc: f.rpc }) }));
const job = "10000000-0000-4000-8000-000000000001";
const context = {
  requestId: "execution-test",
  site: { name: "e2e-test" },
  deploy: { id: "6ad8e4ee73c3bc97c37dd94f" },
} as Context;
beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal("Netlify", {
    env: {
      get: (key: string) =>
        key.startsWith("WORKER_") ? "true" : "isolated-test-key",
    },
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  f.rpc
    .mockReset()
    .mockImplementation((name: string) =>
      response(
        name === "enqueue_scheduled_worker"
          ? job
          : name === "claim_scheduled_worker"
            ? "claim-token"
            : true,
      ),
    );
});
function response(data: unknown) {
  const promise = Promise.resolve({ data, error: null });
  return Object.assign(promise, { abortSignal: () => promise });
}
async function dispatchedRequest() {
  const fetch = vi.fn(async () => new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetch);
  await dispatchScheduledWorker("provider-intake", context);
  const [url, options] = fetch.mock.calls[0] as unknown as [
    string,
    ConstructorParameters<typeof Request>[1],
  ];
  return new Request(url, options);
}
it("awaits accepted delivery to the same artifact before acknowledging", async () => {
  const request = await dispatchedRequest();
  expect(request.url).toBe(
    `https://${context.deploy.id}--e2e-test.netlify.app/.netlify/functions/provider-intake-background`,
  );
  expect(request.headers.get("x-worker-signature")).toMatch(/^[a-f0-9]{64}$/);
  expect(await request.text()).not.toContain("isolated-test-key");
});
it.each([200, 401, 404, 500])(
  "rejects a dispatch response of %s without dropping its pending receipt",
  async (status) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status })),
    );
    await expect(
      dispatchScheduledWorker("provider-intake", context),
    ).rejects.toThrow("Provider operation failed.");
    expect(f.rpc.mock.calls.map((c) => c[0])).toEqual([
      "enqueue_scheduled_worker",
    ]);
  },
);
it("leaves an ambiguous transport delivery recoverable", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new DOMException("sensitive upstream", "TimeoutError");
    }),
  );
  await expect(
    dispatchScheduledWorker("provider-intake", context),
  ).rejects.toThrow("timed out");
  expect(f.rpc).toHaveBeenCalledTimes(1);
});
it("does not dispatch while the persisted lease is active", async () => {
  f.rpc.mockReturnValue(response(null));
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  expect(
    (await dispatchScheduledWorker("provider-intake", context)).status,
  ).toBe(200);
  expect(fetch).not.toHaveBeenCalled();
});
it("authenticates and completes a claimed job", async () => {
  const request = await dispatchedRequest(),
    process = vi.fn(async () => {});
  await runScheduledWorker("provider-intake", request, context, process);
  expect(process).toHaveBeenCalledOnce();
  expect(f.rpc).toHaveBeenLastCalledWith(
    "finish_scheduled_worker",
    expect.objectContaining({ p_job: job, p_token: "claim-token" }),
  );
});
it("rejects unsigned and tampered deliveries before claiming or mutating", async () => {
  const valid = await dispatchedRequest(),
    body = await valid.text();
  f.rpc.mockClear();
  const process = vi.fn();
  for (const request of [
    new Request(valid.url, { method: "POST", body }),
    new Request(valid.url, {
      method: "POST",
      body: body + " ",
      headers: valid.headers,
    }),
  ])
    await expect(
      runScheduledWorker("provider-intake", request, context, process),
    ).rejects.toThrow();
  expect(f.rpc).not.toHaveBeenCalled();
  expect(process).not.toHaveBeenCalled();
});
it("rejects cross-worker and cross-deploy replay", async () => {
  const request = await dispatchedRequest();
  const process = vi.fn();
  await expect(
    runScheduledWorker(
      "booking-maintenance",
      request.clone(),
      context,
      process,
    ),
  ).rejects.toThrow();
  await expect(
    runScheduledWorker(
      "provider-intake",
      request,
      { ...context, deploy: { ...context.deploy, id: "different-deploy" } },
      process,
    ),
  ).rejects.toThrow();
  expect(process).not.toHaveBeenCalled();
});
it("does not process a duplicate delivery whose claim is unavailable", async () => {
  const request = await dispatchedRequest();
  f.rpc.mockResolvedValue({ data: null, error: null });
  const process = vi.fn();
  await runScheduledWorker("provider-intake", request, context, process);
  expect(process).not.toHaveBeenCalled();
});
it("persists safe failure and throws so the background platform can retry", async () => {
  const request = await dispatchedRequest();
  await expect(
    runScheduledWorker("provider-intake", request, context, async (log) => {
      log.stage("gmail_processing");
      throw {
        code: "40001",
        message: "private student/token data",
        details: "secret",
      };
    }),
  ).rejects.toThrow("Database operation failed.");
  expect(f.rpc).toHaveBeenLastCalledWith(
    "finish_scheduled_worker",
    expect.objectContaining({ p_error: "database" }),
  );
  const logs = JSON.stringify(vi.mocked(console.error).mock.calls);
  expect(logs).toContain("gmail_processing");
  expect(logs).toContain("execution-test");
  expect(logs).not.toMatch(/private|secret|student\/token/);
});
it("classifies object errors without serializing unsafe messages", () => {
  expect(
    safeWorkerError({ code: "23505", message: "private row" }),
  ).toMatchObject({ category: "database", retryable: false });
  expect(
    safeWorkerError(new DOMException("private", "TimeoutError")),
  ).toMatchObject({ category: "timeout", retryable: true });
});

it("reports PostgREST maintenance and correlates background outcomes without logging a claim token", async () => {
  expect(
    safeWorkerError({ code: "PT503", message: "private release data" }),
  ).toMatchObject({
    category: "database",
    code: "PT503",
    retryable: true,
  });
  const request = await dispatchedRequest();
  await runScheduledWorker("provider-intake", request, context, async () => {});
  const outcomes = vi
    .mocked(console.info)
    .mock.calls.map(([line]) => JSON.parse(line));
  expect(outcomes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        stage: "dispatch",
        outcome: "accepted",
        jobId: job,
      }),
      expect.objectContaining({
        stage: "completion",
        outcome: "completed",
        jobId: job,
      }),
    ]),
  );
  expect(JSON.stringify(outcomes)).not.toContain("claim-token");
});

it.each([true, false])(
  "keeps a completed job fenced when its receipt retry succeeds: %s",
  async (recover) => {
    const request = await dispatchedRequest();
    const effect = vi.fn();
    const unavailable = {
      data: null,
      error: { code: "PT503", message: "private" },
    };
    f.rpc
      .mockResolvedValueOnce({ data: "claim-token", error: null })
      .mockResolvedValueOnce(unavailable)
      .mockResolvedValueOnce(
        recover ? { data: true, error: null } : unavailable,
      );
    const completion = runScheduledWorker(
      "provider-intake",
      request,
      context,
      effect,
    );
    if (recover) await completion;
    else await expect(completion).rejects.toThrow("Database operation failed.");
    expect(effect).toHaveBeenCalledOnce();
    const receipts = f.rpc.mock.calls.filter(
      ([name]) => name === "finish_scheduled_worker",
    );
    expect(receipts).toHaveLength(2);
    expect(receipts[0]).toEqual(receipts[1]);
    expect(receipts[1][1]).not.toHaveProperty("p_error");
  },
);

it("classifies provider SDK errors and retryable PostgREST transport envelopes", () => {
  expect(
    safeWorkerError(new Stripe.errors.StripeConnectionError()),
  ).toMatchObject({
    category: "provider",
    retryable: true,
  });
  expect(
    safeWorkerError(new GoogleAvailabilityError("private", false, true)),
  ).toMatchObject({
    category: "provider",
    retryable: true,
  });
  expect(
    safeWorkerError(new GoogleAuthorizationError("authorization")),
  ).toMatchObject({
    category: "provider",
    retryable: false,
  });
  expect(
    safeWorkerError({ code: "", message: "TypeError: fetch failed" }),
  ).toMatchObject({
    category: "database",
    retryable: true,
  });
});
