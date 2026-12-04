// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handleStudentsCommands } from "./students";

const { serviceClient } = vi.hoisted(() => ({ serviceClient: vi.fn() }));
vi.mock("../_shared/supabase", () => ({ serviceClient }));

function fixture({
  existingVersion = 3,
  writeConflict = false,
  coach = true,
}: {
  existingVersion?: number;
  writeConflict?: boolean;
  coach?: boolean;
} = {}) {
  const existing = {
    id: "current-rule",
    version: existingVersion,
    starts_at: "2026-01-01T00:00:00.000Z",
  };
  const update = vi.fn();
  const insert = vi.fn();
  const from = vi.fn((table: string) => {
    let writing = false;
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => query,
      single: async () => ({ data: { id: table }, error: null }),
      update: (value: unknown) => {
        writing = true;
        update(value);
        return query;
      },
      insert: (value: unknown) => {
        writing = true;
        insert(value);
        return query;
      },
      maybeSingle: async () => ({
        data: writing
          ? writeConflict
            ? null
            : { id: "current-rule" }
          : existingVersion
            ? existing
            : null,
        error: null,
      }),
    };
    return query;
  });
  serviceClient.mockReturnValue({ from });
  const save = (
    payload: Record<string, unknown> = {},
    expectedVersion = existingVersion,
    entityId = "current-rule",
  ) =>
    handleStudentsCommands({
      domain: "pricing",
      input: {
        command: "upsert_student_rate",
        expectedVersion,
        entityId,
        payload: {
          studentId: "student",
          serviceId: "booking-service",
          priceMinor: 4100,
          ...payload,
        },
      },
      requireCoach: async () => {
        if (!coach) throw new Error("FORBIDDEN");
        return "studio";
      },
      audit: async () => "audit",
    } as never);
  return { save, update, insert, from };
}

describe("private pricing reason edits", () => {
  it("omits the reason from a price-only update", async () => {
    const { save, update } = fixture();
    expect((await save())?.status).toBe(200);
    expect(update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        price_minor: 4100,
        starts_at: "2026-01-01T00:00:00.000Z",
        version: 4,
      }),
    );
    expect(update.mock.calls[0][0]).not.toHaveProperty("reason");
  });

  it.each(["Reviewed arrangement", ""])(
    "writes an explicit reason or clear (%j)",
    async (reason) => {
      const { save, update } = fixture();
      expect((await save({ reason }))?.status).toBe(200);
      expect(update).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ reason, version: 4 }),
      );
    },
  );

  it("conflicts when the form version or rule identity is stale", async () => {
    const { save, update } = fixture();
    await expect(save({ reason: "old draft" }, 2)).rejects.toThrow(
      "VERSION_CONFLICT",
    );
    await expect(save({ reason: "old draft" }, 3, "replaced")).rejects.toThrow(
      "VERSION_CONFLICT",
    );
    expect(update).not.toHaveBeenCalled();
  });

  it("reports an update race as a version conflict", async () => {
    const { save } = fixture({ writeConflict: true });
    await expect(save({ reason: "racing draft" })).rejects.toThrow(
      "VERSION_CONFLICT",
    );
  });

  it("checks coach authorization before looking up pricing records", async () => {
    const { save, from } = fixture({ coach: false });
    await expect(save({ reason: "unauthorized" })).rejects.toThrow("FORBIDDEN");
    expect(from).not.toHaveBeenCalled();
  });
});
