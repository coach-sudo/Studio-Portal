import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  db: { rpc: vi.fn(), from: vi.fn() },
  eligibility: vi.fn(),
  suppress: vi.fn(),
  token: vi.fn(),
  send: vi.fn(),
}));
vi.mock("./supabase", () => ({ serviceClient: () => mocks.db }));
vi.mock("./outbox-eligibility", () => ({
  checkOutboxEligibility: mocks.eligibility,
  suppressOutbox: mocks.suppress,
}));
vi.mock("./google", () => ({
  googleAccessToken: mocks.token,
  sendGmail: mocks.send,
}));
vi.mock("./release", () => ({
  releaseMetadata: () => ({ context: "deploy-preview" }),
}));
import { dispatchOutbox } from "./outbox-dispatch";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.rpc.mockResolvedValue({
    data: [{ id: "message", correlation_id: "fixture-run" }],
    error: null,
  });
  mocks.suppress.mockResolvedValue(undefined);
  const query = {
    update: vi.fn(() => query),
    insert: vi.fn(() => query),
    eq: vi.fn(() => query),
    is: vi.fn(() => query),
    select: vi.fn(() => query),
    single: vi.fn(async () => ({
      data: {
        id: "message",
        studio_id: "studio",
        version: 1,
        updated_at: "2026-11-23",
        status: "sending",
        recipient: "fixture@example.test",
        subject: "Fixture",
        body: "Body",
      },
    })),
    maybeSingle: vi.fn(async () => ({ data: { id: "message" } })),
    then: (resolve: (value: unknown) => void) => resolve({ error: null }),
  };
  mocks.db.from.mockReturnValue(query);
  vi.stubGlobal("Netlify", { env: { get: () => undefined } });
});
describe("outbox remains the sole delivery boundary", () => {
  it("returns an unapproved legacy payer reminder to draft without provider access", async () => {
    mocks.eligibility.mockResolvedValue({
      allowed: false,
      reason: "approval_required",
    });
    expect(await dispatchOutbox()).toMatchObject({ processed: 1, sent: 0 });
    expect(mocks.db.from().update).toHaveBeenCalledWith(
      expect.objectContaining({ status: "draft" }),
    );
    expect(mocks.suppress).not.toHaveBeenCalled();
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each([
    "financial_condition_resolved",
    "recipient_no_longer_eligible",
    "lesson_rescheduled",
  ])("suppresses %s before acquiring provider credentials", async (reason) => {
    mocks.eligibility.mockResolvedValue({ allowed: false, reason });
    expect(await dispatchOutbox()).toMatchObject({
      processed: 1,
      suppressed: 1,
      sent: 0,
    });
    expect(mocks.suppress).toHaveBeenCalledWith(
      mocks.db,
      expect.objectContaining({ id: "message" }),
      reason,
    );
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("an isolated browser run cannot acquire a Gmail token even with eligible queued messages", async () => {
    vi.stubGlobal("Netlify", {
      env: {
        get: (key: string) => (key === "E2E_EPHEMERAL" ? "true" : undefined),
      },
    });
    mocks.eligibility.mockResolvedValue({ allowed: true });
    expect(await dispatchOutbox()).toMatchObject({ sent: 0 });
    expect(mocks.db.from).toHaveBeenCalledWith("outbox_messages");
    expect(mocks.token).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("records the provider boundary before sending and holds a lost response", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.eligibility.mockResolvedValue({ allowed: true });
    mocks.token.mockResolvedValue("synthetic");
    vi.stubGlobal("Netlify", {
      env: {
        get: (key: string) =>
          key === "DEPLOY_URL"
            ? "https://synthetic-preview.netlify.app"
            : undefined,
      },
    });
    const query = mocks.db.from();
    query.single
      .mockResolvedValueOnce({
        data: {
          id: "message",
          studio_id: "studio",
          version: 1,
          updated_at: "2026-11-23",
          status: "sending",
          recipient: "fixture@example.test",
          subject: "Fixture",
          body: "Body",
        },
      })
      .mockResolvedValueOnce({
        data: { name: "Fixture studio", settings: {} },
      });
    mocks.send.mockImplementationOnce(async () => {
      expect(query.update).toHaveBeenCalledWith(
        expect.objectContaining({
          delivery_provider_started_at: expect.any(String),
        }),
      );
      throw new Error("fixture provider response lost");
    });
    expect(await dispatchOutbox()).toMatchObject({ sent: 0 });
    expect(mocks.send).toHaveBeenCalledOnce();
    expect(query.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: "failed",
        last_error: "delivery_outcome_unverified",
      }),
    );
    log.mockRestore();
  });
  it("provider failures log only safe structured evidence, never a token or internal error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.eligibility.mockResolvedValue({ allowed: true });
    mocks.token.mockRejectedValue(new Error("private-provider-detail"));
    expect(await dispatchOutbox()).toMatchObject({ sent: 0 });
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('"code":"PROVIDER_UNAVAILABLE"'),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain(
      "private-provider-detail",
    );
    log.mockRestore();
  });
});

it("submits newly claimed manual email once while automated delivery remains paused", async () => {
  const values: Record<string, string> = {
    WORKER_AUTOMATIONS_ENABLED: "false",
    EMAIL_MANUAL_DELIVERY_ENABLED: "true",
    EMAIL_TRANSACTIONAL_DELIVERY_ENABLED: "false",
    DEPLOY_URL: "https://synthetic-preview.netlify.app",
  };
  vi.stubGlobal("Netlify", { env: { get: (key: string) => values[key] } });
  mocks.eligibility.mockResolvedValue({ allowed: true });
  mocks.token.mockResolvedValue("synthetic");
  mocks.send.mockResolvedValue({ id: "simulated-provider-receipt" });
  const query = mocks.db.from();
  const manual = {
    id: "message",
    studio_id: "studio",
    version: 1,
    updated_at: "2026-12-07",
    status: "sending",
    delivery_mode: "manual",
    recipient: "coach@example.test",
    subject: "Manual test",
    body: "Synthetic only",
  };
  query.single
    .mockResolvedValueOnce({ data: manual })
    .mockResolvedValueOnce({ data: { name: "Fixture studio", settings: {} } });
  mocks.db.rpc
    .mockResolvedValueOnce({ data: [manual] })
    .mockResolvedValueOnce({ data: [] });
  expect(await dispatchOutbox()).toMatchObject({ status: "disabled", sent: 0 });
  expect(await dispatchOutbox({ mode: "transactional" })).toMatchObject({
    status: "disabled",
    sent: 0,
  });
  expect(
    await dispatchOutbox({ mode: "manual", ids: ["message"] }),
  ).toMatchObject({ sent: 1 });
  expect(await dispatchOutbox({ mode: "manual" })).toMatchObject({ sent: 0 });
  expect(mocks.db.rpc.mock.calls).toEqual([
    [
      "claim_intentional_email",
      { p_mode: "manual", p_limit: 1, p_ids: ["message"] },
    ],
    ["claim_intentional_email", { p_mode: "manual", p_limit: 5 }],
  ]);
  expect(mocks.send).toHaveBeenCalledOnce();
  expect(query.insert).toHaveBeenCalledWith(
    expect.objectContaining({
      succeeded: true,
      provider: "gmail",
      provider_reference: "simulated-provider-receipt",
    }),
  );
  expect(query.update).toHaveBeenCalledWith(
    expect.objectContaining({ status: "sent" }),
  );
});
