import { createHash } from "node:crypto";
import type { Context } from "@netlify/functions";
import { beforeEach, expect, it, vi } from "vitest";
import handler, { normalizeGiftCode } from "../gift-certificates";

const { rpc, getUser } = vi.hoisted(() => ({
  rpc: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("./supabase", () => ({
  serviceClient: () => ({
    rpc,
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({
      data: { name: "Synthetic studio", settings: { contactEmail: "coach@d-a-j.com" } },
    }) }) }) }),
  }),
  userClient: () => ({ auth: { getUser } }),
}));

const origin = "https://gift.example.test";

function send(
  action: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  const request = new Request(`${origin}/api/v2/gift-certificates/${action}`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const context = { ip: "192.0.2.1", params: { action } } as unknown as Context;
  return handler(request, context);
}

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: true, error: null });
  getUser.mockReset();
});

it("uses the compact uppercase manifest v2 normalization", () => {
  expect(normalizeGiftCode(" demo\t-\nGift---0001 ")).toBe("DEMOGIFT0001");
  expect(normalizeGiftCode("DEMO-GIFT-000")).toBeUndefined();
  expect(normalizeGiftCode("DEMO/GIFT/0001")).toBeUndefined();
  expect(normalizeGiftCode("demo–gift–0001")).toBeUndefined();
  expect(normalizeGiftCode("AAAA-AAAA-AAAA-AAAA-AAAA-AAAA")).toBe(
    "A".repeat(24),
  );
});

it("passes only hashes to the database and scopes the session cookie to the gift API", async () => {
  const fixture = { title: "Synthetic one-session gift", quantity: 1 };
  rpc
    .mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: fixture, error: null });
  const result = await send("open_code", { secret: "demo-gift-0001" });
  const session = result.headers.get("Set-Cookie")!;
  expect(session).toMatch(
    /Max-Age=1200; Path=\/api\/v2\/gift-certificates\/; HttpOnly; SameSite=Strict; Secure/,
  );
  expect(await result.json()).toEqual(fixture);
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  expect(rpc).toHaveBeenLastCalledWith("gift_claim_command", {
    p_action: "open_code",
    p_value: {
      sourceHash: createHash("sha256").update("DEMOGIFT0001").digest("hex"),
      sessionHash: createHash("sha256")
        .update(session.split(/[=;]/)[1])
        .digest("hex"),
    },
    p_actor: null,
  });
});

it("uses the same public response for malformed and unmatched codes", async () => {
  const malformed = await send("open_code", { secret: "invalid" });
  rpc
    .mockResolvedValueOnce({ data: true, error: null })
    .mockResolvedValueOnce({ data: null, error: null });
  const unmatched = await send("open_code", { secret: "demo-gift-0001" });
  expect(malformed.status).toBe(400);
  expect(unmatched.status).toBe(400);
  expect(await malformed.json()).toEqual(await unmatched.json());
  expect(unmatched.headers.get("Set-Cookie")).toBeNull();
});

it("rejects cross-origin submissions and unauthenticated management before database commands", async () => {
  expect(
    (await send("submit", {}, { Origin: "https://different.example.test" }))
      .status,
  ).toBe(403);
  expect((await send("approve", {})).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
});

it("applies the existing rate limit before looking up a code", async () => {
  rpc.mockResolvedValueOnce({ data: false, error: null });
  expect((await send("open_code", { secret: "demo-gift-0001" })).status).toBe(
    429,
  );
  expect(rpc).toHaveBeenCalledTimes(1);
});

it("exchanges a personal link for a secure cookie and exposes only minimal booking context", async () => {
  const link = "a".repeat(43);
  const session = "b".repeat(43);
  const contact = { name: "Example guardian", email: "guardian@example.test" };
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: {
    packageId: "gift-package", serviceSlug: "eligible-lesson", studioId: "studio",
    recipientId: "internal-guardian", contact,
    recipient: { id: "internal-learner", name: "Example Learner", available: 4, isMinor: true },
  } });
  const result = await send("open_booking", { secret: link, session });
  expect(result.status).toBe(200);
  expect(result.headers.get("Set-Cookie")).toContain("HttpOnly; Secure; SameSite=Strict");
  expect(result.headers.get("Cache-Control")).toBe("no-store");
  expect(await result.json()).toMatchObject({
    packageId: "gift-package", serviceSlug: "eligible-lesson",
    available: 4, maskedEmail: "g•••@example.test", learner: "Example",
  });
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(link);
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(session);
  expect(getUser).not.toHaveBeenCalled();
});
