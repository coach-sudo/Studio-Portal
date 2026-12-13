import { expect, it, vi } from "vitest";
import referrals from "./referrals";

const clients = vi.hoisted(() => ({
  userClient: vi.fn(),
  serviceClient: vi.fn(),
}));
vi.mock("./_shared/supabase", () => clients);

const student = "10000000-0000-4000-8000-000000000001";
const user = "20000000-0000-4000-8000-000000000001";
it.each([
  ["finance-only payer", student, { id: student, canViewFinance: true }],
  ["different learner", student, { id: user, canViewWork: true }],
  ["revoked learner", student, null],
  ["missing learner", "", null],
] as const)(
  "does not read any rewards for a %s",
  async (_, requested, selected) => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    const rpc = vi.fn().mockResolvedValue({ data: { selected }, error: null });
    clients.userClient.mockReturnValue({
      auth: {
        getUser: async () => ({ data: { user: { id: user } }, error: null }),
      },
      from: () => query,
      rpc,
    });
    const response = await referrals(
      new Request(
        "https://example.test/api/v2/referrals?student=" + requested,
        { headers: { authorization: "Bearer test-session" } },
      ),
    );
    expect(response.status).toBe(403);
    expect(query.eq).toHaveBeenCalledWith("user_id", user);
    if (requested)
      expect(rpc).toHaveBeenCalledWith("portal_student_contexts", {
        p_student: student,
      });
    expect(clients.serviceClient).not.toHaveBeenCalled();
  },
);
