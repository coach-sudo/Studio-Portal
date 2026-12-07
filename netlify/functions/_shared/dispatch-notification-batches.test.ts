import { beforeEach, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { dispatchNotificationBatches } from "./dispatch-notification-batches";
import { GmailRateLimited } from "./google";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  send: vi.fn(),
  refresh: vi.fn(),
  eligibility: vi.fn(),
  worker: vi.fn(),
  minor: false,
}));
vi.mock("./google", () => ({
  googleAccessToken: mocks.refresh,
  sendGmail: mocks.send,
  GmailRateLimited: class GmailRateLimited extends Error {},
}));
vi.mock("./worker-controls", () => ({
  emailDeliveryEnabled: mocks.worker,
  forwardEmailCutoff: () => undefined,
  EmailDeliveryHeldError: class EmailDeliveryHeldError extends Error {},
  assertEmailDeliveryEnabled: () => {
    if (!mocks.worker()) throw new Error("held");
  },
}));
vi.mock("./portal-url", () => ({
  portalOrigin: () => "https://studio.example.test",
}));
vi.mock("./outbox-eligibility", () => ({
  checkOutboxEligibility: mocks.eligibility,
  messageIntent: (row: { recipient_intent: string }) => row.recipient_intent,
}));
vi.mock("./notification-recipients", () => ({
  notificationRecipientContext: async () => ({
    student: {
      id: "learner",
      studioId: "studio",
      portalEnabled: true,
      isMinor: mocks.minor,
      email: "learner@example.test",
    },
    contacts: [],
  }),
}));

const common = {
  studio_id: "studio",
  student_id: "learner",
  booking_id: "booking",
  lesson_id: "lesson",
  status: "queued",
  version: 1,
  entity_snapshot: {},
};
const rows = [
  {
    ...common,
    id: "confirmation",
    subject: "Confirmation",
    body: "Old rehearsal time",
    recipient_intent: "lesson_confirmation",
    created_at: "2026-12-02T10:00:00Z",
  },
  {
    ...common,
    id: "cancellation",
    subject: "Cancellation",
    body: "Rehearsal cancelled Thursday",
    recipient_intent: "cancellation",
    created_at: "2026-12-02T10:01:00Z",
  },
  {
    ...common,
    id: "assignment",
    subject: "New assignment",
    body: "Read the new scene",
    recipient_intent: "assignment",
    created_at: "2026-12-02T10:02:00Z",
    entity_snapshot: { recordId: "work", recordKind: "assignment" },
  },
  {
    ...common,
    id: "note",
    subject: "Published feedback",
    body: "Scene notes",
    recipient_intent: "lesson_content",
    created_at: "2026-12-02T10:03:00Z",
    entity_snapshot: { recordId: "feedback", recordKind: "note" },
  },
];
const claim = [
  {
    id: "batch",
    studio_id: "studio",
    recipient: "learner@example.test",
    principal: "student:learner",
    lease_id: "lease",
  },
];
const db = {
  rpc: mocks.rpc,
  from: (table: string) => {
    const data =
      table === "outbox_messages"
        ? rows
        : table === "studios"
          ? { name: "Coach’D Rehearsal Studio" }
          : { enabled: true, household: false };
    const query = {
      select: () => query,
      eq: () => query,
      in: () => query,
      single: () => query,
      maybeSingle: () => query,
      then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
        Promise.resolve({ data, error: null }).then(resolve),
    };
    return query;
  },
} as unknown as SupabaseClient;
const settle = (outcome: string) =>
  expect(mocks.rpc).toHaveBeenLastCalledWith(
    "settle_notification_batch",
    expect.objectContaining({ p_outcome: outcome }),
  );
beforeEach(() => {
  vi.resetAllMocks();
  mocks.minor = false;
  vi.stubGlobal("Netlify", { env: { get: () => undefined } });
  mocks.worker.mockReturnValue(true);
  mocks.eligibility.mockImplementation(async (_db, row) =>
    row.id === "note"
      ? { allowed: false, reason: "permission_revoked" }
      : { allowed: true },
  );
  mocks.rpc.mockImplementation(async (name) => ({
    data: name === "claim_notification_batches" ? claim : true,
  }));
  mocks.send.mockResolvedValue({ id: "synthetic-provider-receipt" });
});

it("routes eligible minor scheduling mail to legacy delivery without calling Gmail from the batch", async () => {
  mocks.minor = true;
  await dispatchNotificationBatches(db);
  expect(mocks.send).not.toHaveBeenCalled();
  settle("split");
});
it("sends one branded email with exact records after reconciliation and permission checks", async () => {
  expect(await dispatchNotificationBatches(db)).toEqual({ batchesSent: 1 });
  expect(mocks.send).toHaveBeenCalledTimes(1);
  const message = mocks.send.mock.calls[0][1];
  expect(message).toMatchObject({
    recipient: "learner@example.test",
    subject: "2 studio updates",
  });
  expect(message.html_body).toContain(
    "/portal/records/lesson/lesson?student=learner",
  );
  expect(message.html_body).toContain(
    "/portal/work?practice=work&amp;student=learner",
  );
  expect(message.body).not.toMatch(/Old rehearsal time|Scene notes/);
  expect(mocks.rpc).toHaveBeenCalledWith(
    "start_notification_batch",
    expect.objectContaining({
      p_plan: expect.arrayContaining([
        {
          id: "confirmation",
          version: 1,
          reason: "schedule_update_superseded",
        },
        { id: "note", version: 1, reason: "permission_revoked" },
      ]),
    }),
  );
  settle("sent");
});

it("refuses to send if the lease, row version, or authorization fence was lost", async () => {
  mocks.rpc.mockImplementation(async (name) => ({
    data: name === "claim_notification_batches" ? claim : false,
  }));
  expect(await dispatchNotificationBatches(db)).toEqual({ batchesSent: 0 });
  expect(mocks.send).not.toHaveBeenCalled();
});

it("does not claim or use Gmail while automation delivery is held", async () => {
  mocks.worker.mockReturnValue(false);
  expect(await dispatchNotificationBatches(db)).toEqual({ batchesSent: 0 });
  expect(mocks.rpc).not.toHaveBeenCalled();
  expect(mocks.refresh).not.toHaveBeenCalled();
});

it("retries a failed token refresh without attempting delivery", async () => {
  mocks.refresh.mockRejectedValue(new Error("synthetic provider failure"));
  await dispatchNotificationBatches(db);
  expect(mocks.send).not.toHaveBeenCalled();
  settle("retry");
});

it.each([
  ["rate_limited", new GmailRateLimited()],
  ["unverified", new Error("connection interrupted after request")],
])(
  "records provider outcome %s with no in-process replay",
  async (outcome, error) => {
    mocks.send.mockRejectedValue(error);
    await dispatchNotificationBatches(db);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    settle(outcome);
  },
);
