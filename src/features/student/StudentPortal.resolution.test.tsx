import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { StudentPortal } from "./StudentPortal";

const fixture = vi.hoisted(() => ({
  id: "ae100000-0000-4000-8000-000000000001",
  request: vi.fn(),
  route: vi.fn(
    () => ({ data: undefined, isLoading: true }) as Record<string, unknown>,
  ),
}));

vi.mock("../../data/portalContext", () => ({
  usePortalContexts: fixture.request,
}));
vi.mock("../../lib/supabase", () => ({
  isDemoMode: false,
  isSupabaseConfigured: true,
}));
vi.mock("../../hooks/useStudio", () => ({
  useStudioRoute: fixture.route,
}));
vi.mock("../../state/StudioStore", async (importOriginal) => {
  const { demoSnapshot } = await import("../../data/demo");
  return {
    ...(await importOriginal<typeof import("../../state/StudioStore")>()),
    useStudioStore: () => ({ snapshot: demoSnapshot }),
  };
});

function openPortal(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <StudentPortal />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("learner URL resolution", () => {
  it("keeps checking access when an authorized default is added to the URL", async () => {
    fixture.route.mockClear();
    fixture.request.mockImplementation((student: string | undefined) => ({
      identity: "synthetic-user",
      data: student
        ? undefined
        : {
            items: [{ id: fixture.id, fullName: "Test student" }],
            selected: null,
          },
      isFetching: Boolean(student),
      isPending: Boolean(student),
    }));
    openPortal("/portal/work");
    expect(
      await screen.findByText("Checking student access…"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Record unavailable")).not.toBeInTheDocument();
    expect(fixture.route).not.toHaveBeenCalled();
  });

  it("offers a retry for a recoverable context request error", () => {
    fixture.request.mockReturnValue({
      identity: "synthetic-user",
      isError: true,
      refetch: vi.fn(),
    });
    openPortal("/portal/work?student=" + fixture.id);
    expect(
      screen.getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Record unavailable")).not.toBeInTheDocument();
  });

  it("only shows the unavailable state after an unauthorized learner is resolved", () => {
    fixture.request.mockReturnValue({
      identity: "synthetic-user",
      data: { items: [], selected: null },
    });
    openPortal("/portal/work?student=" + fixture.id);
    expect(
      screen.getByRole("heading", { name: "Record unavailable" }),
    ).toBeInTheDocument();
  });
});

describe("direct Materials workspace", () => {
  it("shows a loading state during an authorized cold request", () => {
    fixture.request.mockReturnValue({
      identity: "synthetic-user",
      data: { items: [], selected: { id: fixture.id } },
    });
    fixture.route.mockReturnValueOnce({ isLoading: true, isFetching: true });
    openPortal("/portal/materials?student=" + fixture.id);
    expect(
      screen.getByRole("status", { name: "Preparing your workspace…" }),
    ).toBeInTheDocument();
  });

  it("retries the failed workspace request without refreshing the page", () => {
    const refetch = vi.fn();
    fixture.request.mockReturnValue({
      identity: "synthetic-user",
      data: { items: [], selected: { id: fixture.id } },
    });
    fixture.route.mockReturnValueOnce({
      error: new Error("Synthetic unavailable"),
      refetch,
    });
    openPortal("/portal/materials?student=" + fixture.id);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });
});
