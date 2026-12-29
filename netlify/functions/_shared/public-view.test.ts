// @vitest-environment node
import type { Context } from "@netlify/functions";
import { afterEach, expect, it, vi } from "vitest";
import handleView from "../public-view";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./supabase", () => ({ typedServiceClient: () => ({ rpc }) }));
const context = { ip: "192.0.2.1", requestId: "test" } as Context;
const visitor = "20000000-0000-4000-8000-000000000001";
function send(path: string) {
  return handleView(
    new Request("https://example.test/api/v2/public/view", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ visitor, path }),
    }),
    context,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  rpc.mockReset();
});

it("rejects private paths, tokens and search strings before reaching the database", async () => {
  for (const path of [
    "/coach/settings",
    "/gift/claim/token",
    "/booking/token",
    "/login?email=a",
    "/book?ref=code",
    "/portal",
  ]) {
    expect((await send(path)).status).toBe(400);
  }
  expect(rpc).not.toHaveBeenCalled();
});

it("rate limits public views and uses the configured site for accepted views", async () => {
  vi.stubGlobal("Netlify", {
    env: {
      get: (key: string) => (key === "STUDIO_SLUG" ? "example" : undefined),
    },
  });
  rpc.mockResolvedValueOnce({ data: false });
  expect((await send("/book")).status).toBe(429);
  expect(rpc).toHaveBeenCalledTimes(1);
  rpc
    .mockResolvedValueOnce({ data: true })
    .mockResolvedValueOnce({ error: null });
  expect((await send("/book/intro")).status).toBe(204);
  expect(rpc).toHaveBeenLastCalledWith("record_public_view", {
    p_path: "/book/intro",
    p_visitor: visitor,
    p_site_slug: "example",
    p_site_id: undefined,
  });
});
