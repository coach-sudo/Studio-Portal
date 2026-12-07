// @vitest-environment node
import type { Context } from "@netlify/functions";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import monitor from "../studio-health-monitor";
import { WorkerOperationError } from "./worker-telemetry";

const { due, check } = vi.hoisted(() => ({ due: vi.fn(), check: vi.fn() }));
vi.mock("./studio-health", () => ({ healthRpc: due, runStudioHealth: check }));
vi.mock("./supabase", () => ({ serviceClient: () => ({}) }));
const run = () => monitor(undefined, { requestId: "monitor-run" } as Context);

beforeEach(() => {
  due.mockReset();
  check.mockReset();
  vi.stubGlobal("Netlify", { env: { get: () => "true" } });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reports a recorded dependency observation separately from monitor failure", async () => {
  due.mockResolvedValue(["studio-a", "studio-b"]);
  check.mockResolvedValueOnce({
    state: "completed",
    health: { observations: [{ state: "unavailable" }] },
  });
  check.mockResolvedValueOnce({ state: "recent_or_running" });
  const response = await run();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    checked: 1,
    failed: 0,
    recentOrRunning: 1,
    observationsUnavailable: 1,
  });
  expect(console.error).not.toHaveBeenCalled();
});
it("reports database maintenance that prevents the monitor from obtaining evidence", async () => {
  due.mockRejectedValue(
    new WorkerOperationError("studio_health_due", "Evidence unavailable", {
      code: "PT503",
      message: "private database data",
    }),
  );
  expect((await run()).status).toBe(503);
  expect(JSON.parse(vi.mocked(console.error).mock.calls[0][0])).toMatchObject({
    stage: "find_due_checks",
    executionId: "monitor-run",
    outcome: "monitor_execution_failed",
    category: "database",
    code: "PT503",
    operation: "studio_health_due",
  });
  expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
    "private",
  );
  expect(check).not.toHaveBeenCalled();
});
