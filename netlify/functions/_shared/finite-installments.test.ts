// @vitest-environment node
import { refundInstallments } from "./refund-installments";
import { PGlite } from "@electric-sql/pglite";
import { seedInstallments } from "./finite-installments.fixture";
import { it, expect, vi } from "vitest";
import {
  activateInstallments,
  collectInstallment,
  type Charge,
} from "./booking-installments";
import {
  availableInstallments,
  installmentPlan,
} from "../../../src/domain/installments";

it("verifies the paid Checkout and saved card before activating a finite plan", async () => {
  vi.stubGlobal("Netlify", {
    env: {
      get: (key: string) =>
        (
          ({
            E2E_EPHEMERAL: "true",
            STRIPE_SECRET_KEY: "sk_test_mock",
            STRIPE_WEBHOOK_SECRET: "mock",
          }) as Record<string, string>
        )[key],
    },
  });
  try {
    const rpc = vi.fn(async () => ({ data: {}, error: null }));
    const session = {
      livemode: false,
      mode: "payment",
      payment_status: "paid",
      id: "cs",
      currency: "usd",
      amount_total: 500,
      customer: "cus",
      payment_intent: "pi",
      metadata: { booking_id: "b", hold_id: "h" },
    };
    const intent = {
      ...session,
      status: "succeeded",
      id: "pi",
      amount_received: 500,
      setup_future_usage: "off_session",
      metadata: { installment_booking: "b" },
      payment_method: "pm",
    };
    const run = () =>
      activateInstallments(
        { rpc } as never,
        { paymentIntents: { retrieve: async () => intent } } as never,
        session as never,
        {} as never,
      );
    await run();
    expect(rpc).toHaveBeenCalledWith("booking_installment", {
      p_action: "activate",
      p_value: {
        booking: "b",
        hold: "h",
        amount: 500,
        currency: "usd",
        method: "pm",
        customer: "cus",
        session: "cs",
        intent: "pi",
      },
    });
    intent.amount_received = 499;
    await expect(run()).rejects.toThrow(/mismatch/);
    expect(rpc).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("offers only payment frequencies that finish before the first session cutoff", () => {
  const options = (date: string) =>
    availableInstallments(
      { enabled: true, count: 3 },
      3000,
      date + "T12:00Z",
      "UTC",
      new Date("2031-01-01T08:00Z"),
    ).map((plan) => plan.cadence);
  expect(options("2031-01-15")).toEqual([]);
  expect(options("2031-01-16")).toEqual(["weekly"]);
  expect(options("2031-01-30")).toEqual(["weekly", "biweekly"]);
  expect(options("2031-03-02")).toEqual(["weekly", "biweekly", "monthly"]);
});
it("preserves studio calendar days, cent totals and the first-day deadline", () => {
  const zone = "America/New_York",
    now = new Date("2031-01-31T16:00Z");
  const plan = installmentPlan(
    { enabled: true, count: 3, cadence: "monthly" },
    10001,
    "2031-04-03T12:00Z",
    zone,
    now,
  );
  expect(plan?.payments).toEqual([
    { amountMinor: 3333, dueAt: null },
    { amountMinor: 3333, dueAt: "2031-02-28T14:00:00.000Z" },
    { amountMinor: 3335, dueAt: "2031-03-31T13:00:00.000Z" },
  ]);
  const settings = { enabled: true, count: 2, cadence: "biweekly" } as const;
  expect(
    installmentPlan(settings, 101, "2031-02-15T13:59Z", zone, now),
  ).toBeNull();
  expect(
    installmentPlan(settings, 101, "2031-02-15T14:00Z", zone, now)?.payments[1],
  ).toEqual({ amountMinor: 51, dueAt: "2031-02-14T13:45:00.000Z" });
  expect(
    installmentPlan(
      { ...settings, cadence: "weekly" },
      100,
      "2031-02-15T14:00Z",
      zone,
      now,
    )?.payments[1].dueAt,
  ).toBe("2031-02-07T14:00:00.000Z");
  expect(
    installmentPlan(
      { ...settings, enabled: false },
      100,
      "2031-02-15T14:00Z",
      zone,
      now,
    ),
  ).toBeNull();
});

it("binds before charging and recovers a lost Stripe response without charging again", async () => {
  const charge: Charge = {
    booking: "b",
    sequence_no: 2,
    currency: "usd",
    amount: 503,
    customer: "cus",
    method: "pm",
    intent: null,
    deadline: new Date(Date.now() + 3600000).toISOString(),
  };
  const pi = {
    id: "pi",
    metadata: { installment_booking: "b", sequence: "2" },
    customer: "cus",
    payment_method: "pm",
    amount: 503,
    currency: "usd",
    livemode: false,
  };
  const rpc = vi.fn(
    async (_name: string, { p_action }: { p_action: string }) => ({
      data: { submit: p_action === "submit" },
    }),
  );
  const paymentIntents = {
    create: vi.fn(async () => ({ ...pi, status: "requires_confirmation" })),
    confirm: vi.fn(async () => {
      expect(rpc.mock.calls[0][1].p_action).toBe("submit");
      throw Error("timeout");
    }),
    retrieve: vi.fn(async () => ({
      ...pi,
      status: "succeeded",
      amount_received: 503,
    })),
  };
  const run = (c: Charge) =>
    collectInstallment({ rpc } as never, { paymentIntents } as never, c, false);
  await run(charge);
  await run({ ...charge, intent: "pi" });
  expect(paymentIntents.confirm).toHaveBeenCalledTimes(1);
  expect(paymentIntents.create).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls.map((c) => c[1].p_action)).toEqual([
    "submit",
    "paid",
    "paid",
  ]);
  await run({ ...charge, deadline: new Date(0).toISOString() });
  expect(rpc.mock.calls.at(-1)?.[1].p_action).toBe("failed");
  expect(paymentIntents.create).toHaveBeenCalledTimes(1);
});

it("activates and settles each part once, stops at three and guards older clients", async () => {
  const db = new PGlite();
  const booking = "10000000-0000-4000-8000-000000000001";
  try {
    await seedInstallments(db, booking);
    await expect(
      db.exec("insert into bookings(id) values(gen_random_uuid())"),
    ).rejects.toThrow(/unavailable/);
    const plan = installmentPlan(
      { enabled: true, count: 3, cadence: "weekly" },
      1001,
      new Date(Date.now() + 40 * 86400000).toISOString(),
      "UTC",
    )!;
    await db.query(
      "insert into bookings(id,installment_count,pricing_snapshot) values($1,3,$2)",
      [
        booking,
        JSON.stringify({
          installmentPlan: { ...plan, authorizedAt: new Date().toISOString() },
        }),
      ],
    );
    const call = async (action: string, value: Record<string, unknown> = {}) =>
      (
        await db.query<{ v: unknown }>("select booking_installment($1,$2) v", [
          action,
          JSON.stringify({ booking, ...value }),
        ])
      ).rows[0].v;
    const checkout = {
      hold: booking,
      amount: 333,
      session: "cs",
      intent: "pi_first",
      customer: "cus",
      method: "pm",
      currency: "usd",
    };
    await expect(
      call("activate", { ...checkout, amount: 334 }),
    ).rejects.toThrow(/match/);
    await call("activate", checkout);
    await call("activate", checkout);
    await db.exec(
      "insert into lessons select id,studio_id,starts_at,'scheduled' from bookings; insert into lesson_participants select id,id,'confirmed' from bookings",
    );
    expect(await call("claim")).toBeNull();
    await expect(
      db.exec("update bookings set starts_at=now()+interval '1 day'"),
    ).rejects.toThrow(/too early/);
    await db.exec(
      "update workspace_internal.booking_charges set due_at=now()-interval '2 minutes'",
    );
    await db.exec("begin");
    await call("pause", { intent: "pi_first" });
    expect(await call("claim")).toBeNull();
    await db.exec("rollback");
    await db.exec("begin");
    expect(await call("refund_parts", { version: 1 })).toEqual([
      { intent: "pi_first", amount: 333 },
    ]);
    expect(await call("claim")).toBeNull();
    await db.exec("rollback");
    for (const sequence of [2, 3]) {
      const part = {
        sequence,
        intent: "pi_" + sequence,
        amount: sequence === 2 ? 333 : 335,
      };
      expect(await call("claim")).toMatchObject({ sequence_no: sequence });
      expect(await call("claim")).toBeNull();
      await db.exec("update lessons set starts_at=now()+interval '12 hours'");
      expect(await call("submit", part)).toEqual({ expired: true });
      await db.exec("update lessons set starts_at=now()+interval '40 days'");
      expect(await call("submit", part)).toEqual({ submit: true });
      await expect(
        call("refund_parts", { version: sequence - 1 }),
      ).rejects.toThrow(/Reconcile/);
      await expect(
        db.exec("update bookings set status='cancelled'"),
      ).rejects.toThrow(/processing/);
      await expect(
        call("paid", { ...part, intent: "different" }),
      ).rejects.toThrow(/Wrong payment/);
      await call("paid", part);
      await call("paid", part);
    }
    expect(await call("claim")).toBeNull();
    expect(
      (
        await db.query(
          "select installments_paid,paid_minor::int,payment_status from bookings",
        )
      ).rows,
    ).toEqual([
      { installments_paid: 3, paid_minor: 1001, payment_status: "paid" },
    ]);
    expect((await db.query("select * from payment_entries")).rows).toHaveLength(
      2,
    );
    const parts = await call("refund_parts", { version: 3 });
    expect(parts).toEqual([
      { intent: "pi_first", amount: 333 },
      { intent: "pi_2", amount: 333 },
      { intent: "pi_3", amount: 335 },
    ]);
    const receipts = new Map();
    const refunds = {
      list: async ({ payment_intent: key }: { payment_intent: string }) => ({
        data: receipts.has(key) ? [receipts.get(key)] : [],
      }),
      create: vi.fn(async (part: { payment_intent: string }) => {
        const receipt = {
          ...part,
          id: "re_" + part.payment_intent,
          currency: "usd",
          status: "succeeded",
        };
        receipts.set(part.payment_intent, receipt);
        return receipt;
      }),
    };
    const ledger = new Map();
    const fake = {
      rpc: async () => ({ data: parts }),
      from: () => ({
        upsert: async (row: { external_reference: string }) => {
          ledger.set(row.external_reference, row);
          return {};
        },
      }),
    };
    for (let i = 0; i < 2; i++)
      await refundInstallments(fake as never, { refunds } as never, {
        id: booking,
        version: 3,
        paid_minor: 1001,
        currency: "USD",
        reference: "test",
        student_id: "test",
        installments_paid: 3,
      });
    expect(refunds.create).toHaveBeenCalledTimes(3);
    expect([...ledger.values()].map((row) => row.amount_minor)).toEqual([
      333, 333, 335,
    ]);
  } finally {
    await db.close();
  }
}, 30000);
