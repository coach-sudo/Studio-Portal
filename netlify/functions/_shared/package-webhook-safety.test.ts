// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import webhook from "../stripe-webhook-v2";

const mocks = vi.hoisted(() => ({
  service: vi.fn(),
  event: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("./supabase", () => ({ serviceClient: mocks.service }));
vi.mock("stripe", () => ({
  default: class {
    webhooks = { constructEvent: mocks.event };
  },
}));

function event(type: string, state: string, forGift = false, amount = 40000) {
  return {
    id: type,
    type,
    data: {
      object: {
        id: "checkout",
        mode: "payment",
        payment_status: state,
        amount_total: amount,
        currency: "usd",
        metadata: forGift
          ? {
              package_gift_id: "gift",
              package_price_minor: "40000",
              package_currency: "USD",
            }
          : { package_id: "package", student_id: "student" },
      },
    },
  };
}

async function handle(payload: ReturnType<typeof event>) {
  mocks.event.mockReturnValue(payload);
  return webhook(
    new Request("https://portal.example.test/api/stripe", { method: "POST" }),
    { requestId: "synthetic-request" } as never,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("Netlify", {
    env: {
      get: (name: string) =>
        name === "DEPLOY_PRIME_URL"
          ? "https://portal.example.test"
          : name === "STRIPE_SECRET_KEY" || name === "STRIPE_WEBHOOK_SECRET"
            ? "test-only"
            : undefined,
    },
  });
  mocks.rpc.mockResolvedValue({ data: {}, error: null });
  mocks.service.mockReturnValue({
    rpc: mocks.rpc,
    from(table: string) {
      const query = {
        select: () => query,
        insert: () => query,
        update: () => query,
        upsert: () => query,
        eq: () => query,
        ilike: () => query,
        is: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({
          data:
            table === "package_gifts"
              ? {
                  id: "gift",
                  studio_id: "studio",
                  stripe_checkout_session_id: "checkout",
                  purchaser_name: "Synthetic purchaser",
                  recipient_name: "Synthetic recipient",
                  recipient_email: "recipient@example.test",
                  package_definitions: { name: "Synthetic package" },
                }
              : null,
          error: null,
        }),
      };
      return query;
    },
  });
});

it("waits for paid asynchronous success after unpaid package completion", async () => {
  const initial = await handle(event("checkout.session.completed", "unpaid"));
  expect(await initial.json()).toMatchObject({ packagePaymentPending: true });
  expect(mocks.rpc).not.toHaveBeenCalled();

  const settled = await handle(
    event("checkout.session.async_payment_succeeded", "paid"),
  );
  expect(settled.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    "process_stripe_checkout",
    expect.objectContaining({ session_id: "checkout", amount_minor: 40000 }),
  );
});

it("does not issue credits for asynchronous failure or a nonzero no-payment-required session", async () => {
  expect(
    (await handle(event("checkout.session.async_payment_failed", "unpaid")))
      .status,
  ).toBe(200);
  expect(
    (await handle(event("checkout.session.completed", "no_payment_required")))
      .status,
  ).toBe(200);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("hands a provider-confirmed zero-price package to guarded fulfillment", async () => {
  expect(
    (
      await handle(
        event("checkout.session.completed", "no_payment_required", false, 0),
      )
    ).status,
  ).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith(
    "process_stripe_checkout",
    expect.objectContaining({ amount_minor: 0 }),
  );
});

it("waits for paid gift settlement before accessing recipient details", async () => {
  const db = mocks.service();
  const read = vi.spyOn(db, "from");
  const initial = await handle(
    event("checkout.session.completed", "unpaid", true),
  );
  expect(await initial.json()).toMatchObject({ packagePaymentPending: true });
  expect(read).not.toHaveBeenCalledWith("package_gifts");

  const settled = await handle(
    event("checkout.session.async_payment_succeeded", "paid", true),
  );
  expect(await settled.json()).toMatchObject({ packageGift: true });
  expect(read).toHaveBeenCalledWith("package_gifts");
  expect(read).toHaveBeenCalledWith("outbox_messages");
  expect(mocks.rpc).not.toHaveBeenCalledWith(
    "process_stripe_checkout",
    expect.anything(),
  );
});
