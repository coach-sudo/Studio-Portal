// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { lessonCalendarId, projectCalendarItem } from "./calendar-projection";
const lesson = {
  id: "a6000000-0000-4000-8000-000000000001",
  studio_id: "studio",
  version: 2,
  status: "scheduled",
  topic: "Lesson",
  starts_at: "2099-01-01T12:00:00Z",
  ends_at: "2099-01-01T13:00:00Z",
  meeting_provider: "in_person",
};
function client(current = true) {
  const rpc = vi.fn(async (name: string, ...args: unknown[]) => ({
    data: name === "calendar_claim_current" ? current : Boolean(args[0]),
    error: null,
  }));
  const db = {
    rpc,
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        single: async () => ({ data: { name: "Studio" }, error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({
            data:
              table === "lesson_participants"
                ? [{ email: "affected@example.test" }]
                : [],
            error: null,
          }).then(resolve),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { db, rpc };
}
const item = (status = "scheduled", external?: string) => ({
  lesson: { ...lesson, status },
  projection: {
    id: "projection",
    claim_token: "lease",
    external_event_id: external,
  },
});
afterEach(() => vi.unstubAllGlobals());
describe("calendar occurrence synchronization recovery", () => {
  it("deletes only an individual event using its current etag", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ id: "one-instance", etag: '"etag"' }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    const { db } = client();
    expect(
      await projectCalendarItem(
        db,
        item("cancelled", "one-instance"),
        async () => "token",
        "primary",
      ),
    ).toBe(true);
    expect(fetch.mock.calls[1][0]).toContain("/one-instance?sendUpdates=all");
    expect(fetch.mock.calls[1][1]).toMatchObject({
      method: "DELETE",
      headers: { "If-Match": '"etag"' },
    });
  });
  it("refuses a provider recurring master rather than deleting the whole series", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ id: "master", recurrence: ["RRULE:FREQ=WEEKLY"] }),
      );
    vi.stubGlobal("fetch", fetch);
    const { db, rpc } = client();
    expect(
      await projectCalendarItem(
        db,
        item("cancelled", "master"),
        async () => "token",
        "primary",
      ),
    ).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenLastCalledWith(
      "finish_calendar_projection",
      expect.objectContaining({
        p_failed: true,
        p_result: expect.objectContaining({
          errorCode: "calendar_series_requires_review",
        }),
      }),
    );
  });
  it("does not write obsolete claims and retains an obtained identity", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ id: "instance", etag: "etag" }));
    vi.stubGlobal("fetch", fetch);
    const { db, rpc } = client(false);
    await projectCalendarItem(
      db,
      item("scheduled", "instance"),
      async () => "token",
      "primary",
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenLastCalledWith(
      "finish_calendar_projection",
      expect.objectContaining({
        p_result: expect.objectContaining({ id: "instance" }),
      }),
    );
  });
  it("recovers a lost insert response through deterministic identity and updates the existing event", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValueOnce(
        Response.json({ id: lessonCalendarId(lesson.id), etag: "first-etag" }),
      )
      .mockResolvedValueOnce(
        Response.json({ id: lessonCalendarId(lesson.id), etag: "second-etag" }),
      );
    vi.stubGlobal("fetch", fetch);
    const { db } = client();
    expect(
      await projectCalendarItem(db, item(), async () => "token", "primary"),
    ).toBe(false);
    expect(
      await projectCalendarItem(db, item(), async () => "token", "primary"),
    ).toBe(true);
    expect(JSON.parse(fetch.mock.calls[1][1].body).id).toBe(
      lessonCalendarId(lesson.id),
    );
    expect(fetch.mock.calls[3][1].method).toBe("PATCH");
    expect(
      fetch.mock.calls.filter(([, o]) => o.method === "POST"),
    ).toHaveLength(1);
  });
  it("records recoverable token failures without abandoning a projecting item", async () => {
    const { db, rpc } = client();
    expect(
      await projectCalendarItem(
        db,
        item(),
        async () => {
          throw Error("credential failure");
        },
        "primary",
      ),
    ).toBe(false);
    expect(rpc).toHaveBeenCalledWith(
      "finish_calendar_projection",
      expect.objectContaining({
        p_failed: true,
        p_result: expect.objectContaining({
          errorCode: "calendar_sync_failed",
        }),
      }),
    );
  });
});

it("retries a transient fenced checkpoint without repeating the provider write", async () => {
  const event = { id: lessonCalendarId(lesson.id), etag: "etag" };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json(event));
  vi.stubGlobal("fetch", fetch);
  const { db, rpc } = client();
  let completion = 0;
  vi.mocked(db.rpc).mockImplementation(
    (name) =>
      Promise.resolve(
        name === "finish_calendar_projection" && completion++ === 0
          ? { data: null, error: { code: "PT503", message: "private" } }
          : { data: true, error: null },
      ) as unknown as ReturnType<typeof db.rpc>,
  );
  expect(
    await projectCalendarItem(db, item(), async () => "token", "primary"),
  ).toBe(true);
  const receipts = rpc.mock.calls.filter(
    ([name]) => name === "finish_calendar_projection",
  );
  expect(receipts).toHaveLength(2);
  expect(receipts[0]).toEqual(receipts[1]);
  expect(receipts[1]).toEqual([
    "finish_calendar_projection",
    expect.objectContaining({
      p_failed: false,
      p_result: expect.objectContaining(event),
    }),
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("reconciles an already-applied projection under a fresh lease without sending an update", async () => {
  const event = {
    id: "instance",
    etag: "provider-write",
    summary: lesson.topic,
    start: { dateTime: "2099-01-01T13:00:00+01:00" },
    end: { dateTime: "2099-01-01T14:00:00+01:00" },
    description: "Managed by Studio",
    attendees: [{ email: "Affected@example.test", responseStatus: "accepted" }],
  };
  const fetch = vi.fn().mockImplementation(async () => Response.json(event));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("Netlify", { env: { get: () => "true" } });
  const { db, rpc } = client();
  const claimed = item("scheduled", "instance");
  expect(
    await projectCalendarItem(
      db,
      {
        ...claimed,
        projection: { ...claimed.projection, external_version: "before-write" },
      },
      async () => "token",
      "primary",
    ),
  ).toBe(true);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][1]).not.toHaveProperty("method");
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_calendar_projection",
    expect.objectContaining({
      p_failed: false,
      p_result: expect.objectContaining({ etag: "provider-write" }),
    }),
  );
});

it("keeps a differing external edit under review without overwriting its checkpoint version", async () => {
  const event = {
    id: "instance",
    etag: "external-edit",
    summary: "Updated externally",
  };
  const fetch = vi.fn().mockResolvedValue(Response.json(event));
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("Netlify", { env: { get: () => "true" } });
  const { db, rpc } = client();
  const claimed = item("scheduled", "instance");
  expect(
    await projectCalendarItem(
      db,
      {
        ...claimed,
        projection: { ...claimed.projection, external_version: "previous" },
      },
      async () => "token",
      "primary",
    ),
  ).toBe(false);
  expect(fetch).toHaveBeenCalledOnce();
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_calendar_projection",
    expect.objectContaining({
      p_failed: true,
      p_result: expect.objectContaining({
        errorCode: "calendar_external_change_requires_review",
      }),
    }),
  );
  expect(rpc.mock.lastCall?.[1]).not.toHaveProperty("p_result.etag");
});
