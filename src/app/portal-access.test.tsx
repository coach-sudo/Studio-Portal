import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { createElement, Suspense } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { AuthGate } from "./AuthRoutes";

const from = vi.hoisted(() => vi.fn());
vi.mock("../lib/supabase", () => ({
  isSupabaseConfigured: true,
  isDemoMode: false,
  supabase: {
    from,
    auth: {
      getSession: async () => ({ data: { session: { user: { id: "user" } } } }),
      onAuthStateChange: (notify: (event: string) => void) => {
        notify("INITIAL_SESSION");
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
  },
}));
vi.mock("../features/student/StudentPortal", () => ({
  StudentPortal: ({ role }: { role: string }) => <p>{role}</p>,
}));

it.each([
  { owned: true, related: true, account: false, expected: "student" },
  { owned: false, related: true, account: false, expected: "guardian" },
  { owned: false, related: true, account: true, expected: "student" },
  { owned: false, related: false, account: true, expected: "redirected" },
])(
  "checks portal access once for $expected (owned=$owned, related=$related, account=$account)",
  async ({ owned, related, account, expected }) => {
    from.mockClear().mockImplementation((table: string) => {
      const rows: Record<string, unknown[]> = {
        students: owned ? [{ id: "student" }] : [],
        linked_contacts: related ? [{ id: "contact" }] : [],
        portal_accounts: account ? [{ account_type: "student" }] : [],
      };
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        data: rows[table],
      };
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/portal"]}>
          <Suspense fallback={null}>
            <Routes>
              <Route
                path="/portal"
                element={createElement(AuthGate, { role: "portal" })}
              />
              <Route path="/" element={<p>redirected</p>} />
            </Routes>
          </Suspense>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(from.mock.calls.flat().sort()).toEqual([
      "linked_contacts",
      "portal_accounts",
      "students",
    ]);
  },
);
