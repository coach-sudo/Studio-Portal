import { beforeEach, expect, it, vi } from "vitest";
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
        : {},
    error: null,
  }));
  const from = vi.fn(() => ({
    select: () => ({
      eq: () => ({
        single: async () => ({
          data: { name: "Coach’D", settings: {} },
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
  expect(rpc.mock.calls[1][1]).toMatchObject({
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
      label: "Activate your account",
      url: "https://gift.example.test/gift/claim#login=synthetic",
    },
    "Darius",
    "Coach’D",
  );
  expect(message.text).toContain("Book on behalf of Child Actor");
  expect(message.text).toContain("You can book each lesson separately.");
  expect(message.text).not.toContain("March 5");
});
