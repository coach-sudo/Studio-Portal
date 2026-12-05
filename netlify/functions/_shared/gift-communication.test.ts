import { beforeEach, expect, it, vi } from "vitest";
import { sendGiftBookingConfirmation } from "./gift-booking-communication";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  giftMessageContent,
  sendGiftCommunication,
} from "./gift-communication";

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  token: vi.fn(),
  grant: vi.fn(),
  studio: vi.fn(),
  config: vi.fn(),
}));
vi.mock("./google", () => ({
  googleAccessToken: mocks.token,
  sendGmail: mocks.send,
}));
vi.mock("./gmail-oauth", () => ({
  gmailGrantStatus: mocks.grant,
  gmailOAuthConfig: mocks.config,
}));
vi.mock("./calendar-oauth", () => ({ calendarOAuthStudio: mocks.studio }));
vi.mock("./portal-url", () => ({
  portalOrigin: () => "https://gift.example.test",
}));

const certificate = {
  id: "synthetic-gift",
  studioId: "studio",
  title: "<Acting & Voice>",
  quantity: 1,
  duration: 60,
  currency: "USD",
  retailMinor: 6000,
  claimBy: "2027-03-05",
  serviceSlug: "acting",
  packageId: "gift-package",
  studentId: null,
  contact: { email: "recipient@example.test", name: "<Example>", mode: "self" },
};

function dbFixture() {
  const rpc = vi.fn(async (_name: string, params: { p_action: string }) => ({
    data:
      params.p_action === "start_delivery"
        ? { ...certificate, send: true }
        : params.p_action === "issue" ? { issued: true } : {},
    error: null,
  }));
  const from = vi.fn(() => ({
    select: () => ({
      eq: () => ({
        single: async () => ({
          data: { name: "Coach’D", settings: { coachName: "Darius", contactEmail: "coach@d-a-j.com" } },
          error: null,
        }),
      }),
    }),
  }));
  return { db: { rpc, from } as unknown as SupabaseClient, rpc, from };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("Netlify", {
    env: {
      get: (key: string) =>
        key === "GIFT_TRANSACTIONAL_EMAIL_ENABLED" ? "true" : undefined,
    },
  });
  mocks.config.mockReturnValue({
    redirect: new URL("https://gift.example.test/callback"),
    clientId: "client",
    account: "sender@example.test",
  });
  mocks.studio.mockResolvedValue("studio");
  mocks.grant.mockResolvedValue({
    clientMatches: true,
    account: "sender@example.test",
  });
  mocks.token.mockResolvedValue("synthetic");
  mocks.send.mockResolvedValue({ id: "provider-id" });
});

it("sends a named certificate to its stored recipient independently of marketing preferences", async () => {
  const { db, rpc, from } = dbFixture();
  const code = "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA";
  expect(
    await sendGiftCommunication(db, {
      kind: "certificate",
      actor: "coach",
      id: certificate.id,
      privateCode: code,
    }),
  ).toBe("accepted");
  expect(from.mock.calls).toEqual([["studios"]]);
  expect(mocks.send).toHaveBeenCalledWith(
    "synthetic",
    expect.objectContaining({
      recipient: certificate.contact.email,
      body: expect.stringContaining(code),
      html_body: expect.stringContaining("&lt;Acting &amp; Voice&gt;"),
    }),
  );
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(code);
  expect(rpc.mock.calls[1][1]).toMatchObject({
    p_action: "finish_delivery",
    p: { status: "accepted" },
  });
});

it("keeps delivery off when the gift-only authorization is absent", async () => {
  vi.stubGlobal("Netlify", { env: { get: () => undefined } });
  const { db, rpc } = dbFixture();
  expect(
    await sendGiftCommunication(db, {
      kind: "verification",
      actor: null,
      sessionHash: "test",
    }),
  ).toBe("unavailable");
  expect(rpc).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it("preserves the separate approval outcome when email submission is uncertain", async () => {
  mocks.send.mockRejectedValueOnce(new Error("provider unreachable"));
  const { db, rpc } = dbFixture();
  expect(
    await sendGiftCommunication(db, {
      kind: "approval",
      actor: "coach",
      id: certificate.id,
    }),
  ).toBe("uncertain");
  expect(rpc.mock.calls[2][1]).toMatchObject({
    p_action: "finish_delivery",
    p: { status: "uncertain" },
  });
});

it("uses account-specific guardian guidance and excludes an unrelated claim deadline from approval", () => {
  const gift = {
    ...certificate,
    quantity: 4,
    contact: { ...certificate.contact, mode: "guardian", actor: "Child Actor" },
  };
  const message = giftMessageContent(
    "approval",
    gift,
    "https://gift.example.test",
    {
      label: "Book my gifted lesson",
      url: "https://gift.example.test/gift/book#book=synthetic",
    },
    "Darius",
    "Coach’D",
  );
  expect(message.text).toContain("Book on behalf of Child Actor");
  expect(message.text).toContain("You can book each lesson separately.");
  expect(message.text).not.toContain("March 5");
  expect(message.text).toContain("No account or credit card is required");
  expect(message.text).not.toContain("guardian account");
});

it("sends a booking-scoped fragment and verifies the coach introduction renders without images", async () => {
  const { db, rpc } = dbFixture();
  expect(await sendGiftCommunication(db, {
    kind: "approval", actor: "coach", id: certificate.id,
  })).toBe("accepted");
  const payload = mocks.send.mock.calls[0][1];
  const link = payload.body.match(/gift\/book#book=([A-Za-z0-9_-]{43})/)?.[1];
  expect(link).toBeDefined();
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(link);
  expect(rpc.mock.calls[1][1]).toMatchObject({
    p_action: "issue", p: { linkHash: expect.stringMatching(/^[a-f0-9]{64}$/) },
  });
  expect(payload.body).toContain("Meet your acting coach");
  expect(payload.body).toContain("Darius A. Journigan");
  expect(payload.body).toContain("https://www.d-a-j.com/");
  expect(payload.body).not.toContain("#login=");
  expect(payload.html_body).toContain('alt="Darius A. Journigan headshot"');
  expect(payload.html_body).toContain("169109_739295.png");
});

it("sends the verified guardian booking and activation instructions only after a confirmed gift booking", async () => {
  const confirmed = {
    ...certificate,
    contact: { email: "guardian@example.test", name: "Test Guardian", mode: "guardian" },
    recipient: { id: "learner", name: "Test Learner", isMinor: true, available: 3 },
    recipientId: "guardian-id",
    startsAt: "2027-01-15T15:00:00.000Z",
    timezone: "America/New_York",
    reference: "SYNTHETIC",
  };
  const rpc = vi.fn()
    .mockResolvedValueOnce({ data: null })
    .mockResolvedValueOnce({ data: { ...confirmed, send: true } })
    .mockResolvedValueOnce({ data: {} })
    .mockResolvedValueOnce({ data: { status: "accepted" } });
  const generateLink = vi.fn().mockResolvedValue({ data: {
    properties: { hashed_token: "synthetic-activation" },
  } });
  const studio = { name: "Coach’D", settings: { contactEmail: "coach@d-a-j.com" } };
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { must_change_password: true } }),
    single: vi.fn().mockResolvedValue({ data: studio }),
  };
  const db = { rpc, from: () => query, auth: { admin: { generateLink } } } as unknown as SupabaseClient;
  expect(await sendGiftBookingConfirmation(db, "session-hash", "booking-id")).toBe("unavailable");
  expect(generateLink).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
  expect(await sendGiftBookingConfirmation(db, "session-hash", "booking-id")).toBe("accepted");
  expect(generateLink).toHaveBeenCalledWith({ type: "magiclink", email: "guardian@example.test" });
  expect(mocks.send).toHaveBeenCalledWith("synthetic", expect.objectContaining({
    recipient: "guardian@example.test",
    body: expect.stringContaining("Test Learner"),
  }));
  expect(mocks.send.mock.calls[0][1].body).toContain("gift/claim#login=synthetic-activation");
  expect(mocks.send.mock.calls[0][1].body).toContain("$0.00 due");
  expect(await sendGiftBookingConfirmation(db, "session-hash", "booking-id", true)).toBe("accepted");
  expect(mocks.send).toHaveBeenCalledTimes(1);
});
