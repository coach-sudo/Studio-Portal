// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleFinanceCommands } from "./finance";

const quoteStudent = "00000000-0000-4000-8000-000000000001";
const quoteOffering = "00000000-0000-4000-8000-000000000002";

const mocks = vi.hoisted(() => ({
  service: vi.fn(),
  retrieve: vi.fn(),
  create: vi.fn(),
  checkout: vi.fn(),
  retrieveCheckout: vi.fn(),
  listCheckout: vi.fn(),
  pageCheckout: vi.fn(),
}));
vi.mock("../_shared/supabase", () => ({ serviceClient: mocks.service }));
vi.mock("stripe", () => ({
  default: class {
    prices = { retrieve: mocks.retrieve, create: mocks.create };
    checkout = {
      sessions: {
        create: mocks.checkout,
        retrieve: mocks.retrieveCheckout,
        list: mocks.listCheckout,
      },
    };
  },
}));

function fixture(
  enabled = true,
  pricingError = false,
  financeAccess = true,
  canPay = true,
) {
  const writes: Array<{
    table: string;
    action: string;
    values: Record<string, unknown>;
  }> = [];
  const filters: Array<[string, string, unknown]> = [];
  let attempt: Record<string, unknown> | undefined;
  const rows: Record<string, Record<string, unknown>> = {
    packages: {
      id: "existing-package",
      student_id: "student",
      stripe_price_id: "price-original",
    },
    students: {
      id: "student",
      studio_id: "studio",
      special_pricing_enabled: enabled,
    },
    package_subscriptions: {
      id: "subscription",
      studio_id: "studio",
      student_id: "student",
      version: 0,
      renewal_mode: "monthly",
      stripe_subscription_id: "sub-original",
    },
    package_definitions: {
      id: "definition",
      studio_id: "studio",
      name: "Four lessons",
      price_minor: 36000,
      currency: "USD",
      session_count: 4,
      version: 1,
      pricing_service_id: "service",
      discount_type: "percent",
      discount_basis_points: 1000,
      stripe_price_id: "price-original",
    },
    booking_services: {
      id: "service",
      name: "Coaching",
      duration_minutes: 60,
      price_minor: 12000,
      currency: "USD",
      version: 2,
    },
    studios: { settings: { bookingDefaults: { inPersonUpchargeMinor: 2500 } } },
    student_pricing_rules: { price_minor: 8000 },
    package_billing_options: {
      id: "option",
      stripe_price_id: "price-original",
    },
    student_credit_accounts: { auto_apply: false },
  };
  const db = {
    auth: {
      getUser: async () => ({ data: { user: { id: "coach" } }, error: null }),
    },
    rpc: vi.fn(async (name: string, args: any) => {
      if (name === "is_studio_coach") return { data: false, error: null };
      if (name === "training_lesson_checkout")
        return {
          data: { studentIds: canPay ? ["student", quoteStudent] : [] },
          error: null,
        };
      if (name === "can_view_student_finance")
        return {
          data:
            ["student", quoteStudent].includes(args.target_student) &&
            financeAccess,
          error: null,
        };
      if (name === "claim_package_purchase") {
        if (!attempt && (args.p_quote || args.p_package)) {
          const packageId = args.p_package || "purchase";
          if (args.p_quote) {
            writes.push({
              table: "packages",
              action: "insert",
              values: {
                student_id: args.p_student,
                price_minor: args.p_quote.price_minor,
                currency: args.p_quote.currency,
                stripe_price_id: args.p_price,
                credit_quantity: 4,
              },
            });
          }
          attempt = {
            id: "attempt",
            student_id: args.p_student,
            package_id: packageId,
            definition_id: args.p_definition,
            session_id: null,
            status: "awaiting_payment",
            stripe_price_id: args.p_price || "price-original",
            return_url: args.p_return_url,
            created_at: new Date().toISOString(),
            provider_expires_at: Math.floor(Date.now() / 1000) + 7200,
          };
        }
        return { data: attempt ?? null, error: null };
      }
      if (name === "record_package_purchase_event")
        return { data: "paid_pending_fulfillment", error: null };
      return {
        data: {
          package: {
            id: "purchase",
            price_minor: args.p_value.package.priceMinor,
          },
          coverage: {
            applied: 0,
            alreadyCovered: 0,
            skipped: 0,
            failed: 0,
            autoApplyPending: false,
          },
          auditEventId: "atomic-audit",
        },
        error: null,
      };
    }),
    from(table: string) {
      let inserted: Record<string, unknown> | undefined;
      const query = {
        select() {
          return query;
        },
        eq(column: string, value: unknown) {
          filters.push([table, column, value]);
          return query;
        },
        in(column: string, values: string[]) {
          filters.push([table, column, values]);
          return query;
        },
        async not(column: string, operator: string, value: unknown) {
          filters.push([table, `${column}:${operator}`, value]);
          return { data: [{ ...rows[table], id: quoteOffering }], error: null };
        },
        is(column: string, value: unknown) {
          filters.push([table, column, value]);
          return query;
        },
        lte(column: string, value: unknown) {
          filters.push([table, column, value]);
          return query;
        },
        or(value: string) {
          filters.push([table, "or", value]);
          return query;
        },
        order() {
          return query;
        },
        limit() {
          return query;
        },
        insert(values: Record<string, unknown>) {
          inserted = values;
          writes.push({ table, action: "insert", values });
          return query;
        },
        update(values: Record<string, unknown>) {
          if (table === "package_purchase_attempts" && attempt) {
            if (values.status) writes.push({ table, action: "update", values });
            Object.assign(attempt, values);
          }
          return query;
        },
        delete() {
          writes.push({ table, action: "delete", values: {} });
          return query;
        },
        async single() {
          return {
            data: inserted ? { id: "purchase", ...inserted } : rows[table],
            error: null,
          };
        },
        async maybeSingle() {
          return {
            data: table === "package_purchase_attempts" ? attempt : rows[table],
            error:
              pricingError && table === "student_pricing_rules"
                ? new Error("Pricing unavailable")
                : null,
          };
        },
      };
      return query;
    },
  };
  mocks.service.mockReturnValue(db);
  const audit = vi.fn().mockResolvedValue("audit");
  const requireCoach = vi.fn().mockResolvedValue("studio");
  const command = (
    domain = "finance",
    name = "checkout_definition",
    amount = enabled ? 28800 : 43200,
  ) =>
    handleFinanceCommands({
      db,
      domain,
      input: {
        command: name,
        entityId:
          name === "cancel_package_subscription" ? "subscription" : undefined,
        idempotencyKey: "purchase-key",
        expectedVersion: 0,
        payload:
          name === "package_offer_quotes"
            ? {
                studentId: quoteStudent,
                definitionIds: [quoteOffering],
              }
            : {
                packageId: "existing-package",
                packageDefinitionId: "definition",
                definitionId: "definition",
                studentId: "student",
                renewalMode: "one_time",
                expectedPriceMinor: amount,
                expectedCurrency: "USD",
              },
      },
      audit,
      requireCoach,
    } as never);
  const setCheckoutExpiry = (timestamp: number) => {
    if (!attempt) throw new Error("Expected an existing purchase attempt");
    attempt.provider_expires_at = timestamp;
    attempt.created_at = new Date((timestamp - 7200) * 1000).toISOString();
  };
  return {
    writes,
    filters,
    command,
    requireCoach,
    rpc: db.rpc,
    setCheckoutExpiry,
  };
}

it("returns only the learner's canonical public offer quote when its pricing service is hidden", async () => {
  const { command, filters, writes } = fixture();
  const response = await command("finance", "package_offer_quotes");
  expect(await response?.json()).toEqual({
    resource: [
      {
        id: quoteOffering,
        priceMinor: 28800,
        currency: "USD",
        discountMinor: 3200,
      },
    ],
  });
  expect(filters).toEqual(
    expect.arrayContaining([
      ["package_definitions", "studio_id", "studio"],
      ["package_definitions", "visibility", "public"],
      ["package_definitions", "active", true],
      ["package_definitions", "direct_purchase", true],
      ["package_definitions", "pricing_status", "current"],
      [
        "package_definitions",
        "package_billing_options.stripe_price_id:is",
        null,
      ],
      ["student_pricing_rules", "student_id", quoteStudent],
    ]),
  );
  expect(response?.headers.get("cache-control")).toBe("no-store");
  expect(writes).toEqual([]);
});

it.each([
  [false, true],
  [true, false],
])(
  "denies package quotes without finance access and payer authority (%s,%s)",
  async (finance, payer) => {
    const { command, filters } = fixture(true, false, finance, payer);
    await expect(command("finance", "package_offer_quotes")).rejects.toThrow(
      "FORBIDDEN",
    );
    expect(filters.some(([table]) => table === "package_definitions")).toBe(
      false,
    );
  },
);

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("Netlify", {
    env: {
      get: (key: string) =>
        key === "STRIPE_SECRET_KEY"
          ? "test-only-key"
          : key === "DEPLOY_PRIME_URL"
            ? "https://portal.example.test"
            : undefined,
    },
  });
  mocks.retrieve.mockResolvedValue({
    id: "price-original",
    product: "product",
    unit_amount: 36000,
    currency: "usd",
    metadata: {},
  });
  mocks.create.mockResolvedValue({ id: "price-quoted" });
  mocks.checkout.mockResolvedValue({
    id: "checkout",
    url: "https://checkout.example.test",
    status: "open",
  });
  mocks.listCheckout.mockReturnValue({ autoPagingToArray: mocks.pageCheckout });
  mocks.pageCheckout.mockResolvedValue([]);
});

describe("new package purchases and assignments", () => {
  it.each([true, false])(
    "snapshots and charges the current quote with special pricing enabled=%s",
    async (enabled) => {
      const { command, writes, filters } = fixture(enabled);
      const amount = enabled ? 28800 : 43200;
      const response = await command();
      expect(response?.status).toBe(200);
      expect(writes).toEqual([
        {
          table: "packages",
          action: "insert",
          values: expect.objectContaining({
            student_id: "student",
            price_minor: amount,
            currency: "USD",
            stripe_price_id: "price-quoted",
            credit_quantity: 4,
          }),
        },
      ]);
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ unit_amount: amount }),
        {
          idempotencyKey: expect.stringMatching(
            /^package-price:[a-f0-9]{64}:price$/,
          ),
        },
      );
      expect(mocks.checkout).toHaveBeenCalledWith(
        expect.objectContaining({
          line_items: [{ price: "price-quoted", quantity: 1 }],
        }),
        { idempotencyKey: "package-purchase:attempt" },
      );
      expect(filters).toContainEqual([
        "booking_services",
        "studio_id",
        "studio",
      ]);
      if (enabled) {
        expect(filters).toContainEqual([
          "student_pricing_rules",
          "studio_id",
          "studio",
        ]);
        expect(
          filters.some(
            ([table, column]) =>
              table === "student_pricing_rules" && column === "starts_at",
          ),
        ).toBe(true);
        expect(
          filters.some(
            ([table, column, value]) =>
              table === "student_pricing_rules" &&
              column === "or" &&
              String(value).startsWith("ends_at.is.null,ends_at.gte."),
          ),
        ).toBe(true);
      } else
        expect(
          filters.some(([table]) => table === "student_pricing_rules"),
        ).toBe(false);
    },
  );
  it("reuses the one-time package and identical Stripe request after a lost response", async () => {
    const { command, writes } = fixture();
    mocks.checkout.mockRejectedValueOnce(new Error("Checkout response lost"));
    await expect(command()).rejects.toThrow("Checkout response lost");
    expect((await command())?.status).toBe(200);
    expect(mocks.checkout).toHaveBeenCalledTimes(2);
    expect(mocks.checkout.mock.calls[1]).toEqual(mocks.checkout.mock.calls[0]);
    expect(writes).toEqual([
      expect.objectContaining({ table: "packages", action: "insert" }),
    ]);
  });
  it("does not collect again when the provider reports an existing paid session", async () => {
    const { command, rpc } = fixture();
    await command();
    mocks.retrieveCheckout.mockResolvedValue({
      id: "checkout",
      status: "complete",
      payment_status: "paid",
    });
    const response = await command();
    expect(await response?.json()).toMatchObject({
      resource: { status: "paid_pending_fulfillment", url: null },
    });
    expect(rpc).toHaveBeenCalledWith(
      "record_package_purchase_event",
      expect.objectContaining({ p_attempt: "attempt" }),
    );
    expect(mocks.checkout).toHaveBeenCalledOnce();
  });
  it("releases an interrupted attempt only after the entire provider window clears", async () => {
    const { command, filters, writes, setCheckoutExpiry } = fixture();
    mocks.checkout.mockRejectedValueOnce(new Error("Checkout interrupted"));
    await expect(command()).rejects.toThrow("Checkout interrupted");
    const now = Math.floor(Date.now() / 1000);
    setCheckoutExpiry(now - 60);
    await expect(command()).rejects.toThrow("needs payment reconciliation");
    expect(mocks.listCheckout).not.toHaveBeenCalled();

    const expiry = now - 360;
    setCheckoutExpiry(expiry);
    expect(await (await command())?.json()).toMatchObject({
      resource: { id: null, status: "expired", url: null },
    });
    expect(mocks.listCheckout).toHaveBeenCalledWith({
      created: { gte: expiry - 7500, lte: expiry + 300 },
      limit: 100,
    });
    expect(mocks.pageCheckout).toHaveBeenCalledWith({ limit: 201 });
    expect(mocks.checkout).toHaveBeenCalledOnce();
    expect(filters).toEqual(
      expect.arrayContaining([
        ["package_purchase_attempts", "id", "attempt"],
        ["package_purchase_attempts", "status", "awaiting_payment"],
        ["package_purchase_attempts", "provider_expires_at", expiry],
        ["package_purchase_attempts", "session_id", null],
      ]),
    );
    expect(writes).toEqual([
      expect.objectContaining({ table: "packages", action: "insert" }),
      expect.objectContaining({
        table: "package_purchase_attempts",
        action: "update",
        values: expect.objectContaining({ status: "expired" }),
      }),
    ]);
    expect(await (await command())?.json()).toMatchObject({
      resource: { id: null, status: "expired", url: null },
    });
    expect(mocks.listCheckout).toHaveBeenCalledOnce();
  });
  it("reconciles a paid provider session that was never bound to the attempt", async () => {
    const { command, writes, rpc, setCheckoutExpiry } = fixture();
    mocks.checkout.mockRejectedValueOnce(new Error("Checkout response lost"));
    await expect(command()).rejects.toThrow("Checkout response lost");
    setCheckoutExpiry(Math.floor(Date.now() / 1000) - 360);
    const session = {
      id: "unbound-paid-checkout",
      status: "complete",
      payment_status: "paid",
      client_reference_id: "student:purchase",
      metadata: { package_purchase_attempt_id: "attempt" },
    };
    mocks.pageCheckout.mockResolvedValue([session]);
    expect(await (await command())?.json()).toMatchObject({
      resource: {
        id: session.id,
        status: "paid_pending_fulfillment",
        url: null,
      },
    });
    expect(rpc).toHaveBeenCalledWith("record_package_purchase_event", {
      p_attempt: "attempt",
      p_session: session.id,
      p_event: "checkout.session.completed",
      p_object: session,
    });
    expect(mocks.checkout).toHaveBeenCalledOnce();
    expect(writes).toEqual([expect.objectContaining({ action: "insert" })]);
  });
  it.each([
    { sessions: Array.from({ length: 201 }, () => ({})) },
    { sessions: [{ client_reference_id: "student:purchase" }] },
    {
      sessions: [
        {
          metadata: { package_purchase_attempt_id: "attempt" },
          status: "expired",
          payment_status: "paid",
        },
      ],
    },
    {
      sessions: [
        {
          metadata: { package_purchase_attempt_id: "attempt" },
          status: "open",
        },
      ],
    },
  ])(
    "keeps a late attempt held when provider evidence is incomplete or ambiguous",
    async ({ sessions }) => {
      const { command, writes, setCheckoutExpiry } = fixture();
      mocks.checkout.mockRejectedValueOnce(new Error("Checkout response lost"));
      await expect(command()).rejects.toThrow("Checkout response lost");
      setCheckoutExpiry(Math.floor(Date.now() / 1000) - 360);
      mocks.pageCheckout.mockResolvedValue(sessions);
      await expect(command()).rejects.toThrow("needs payment reconciliation");
      expect(mocks.checkout).toHaveBeenCalledOnce();
      expect(writes).toEqual([expect.objectContaining({ action: "insert" })]);
    },
  );
  it("requires payer authority for the existing-package Checkout command", async () => {
    const denied = fixture(true, false, true, false);
    await expect(denied.command("finance", "checkout")).rejects.toThrow(
      "FORBIDDEN",
    );
    expect(mocks.checkout).not.toHaveBeenCalled();

    const allowed = fixture();
    expect((await allowed.command("finance", "checkout"))?.status).toBe(200);
    expect(mocks.checkout).toHaveBeenCalledOnce();
  });
  it("uses the same effective quote when a coach assigns a new package", async () => {
    const { command, writes, requireCoach, rpc } = fixture();
    await command("packages", "assign");
    expect(requireCoach).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith(
      "command_grant_student_credits",
      expect.objectContaining({
        p_student: "student",
        p_actor: "coach",
        p_key: "coach-package:purchase-key",
        p_value: expect.objectContaining({
          quantity: 4,
          package: expect.objectContaining({
            priceMinor: 28800,
            currency: "USD",
          }),
        }),
      }),
    );
    expect(writes).toEqual([]);
    expect(
      writes.some(
        (w) =>
          w.table === "package_definitions" ||
          w.table === "package_billing_options",
      ),
    ).toBe(false);
  });
  it("rejects a changed displayed price before creating a price, package, or checkout", async () => {
    const { command, writes } = fixture();
    await expect(
      command("finance", "checkout_definition", 36000),
    ).rejects.toThrow("Refresh and review");
    expect(writes).toEqual([]);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.checkout).not.toHaveBeenCalled();
  });
  it("rejects purchasing a package for a student without financial access", async () => {
    const { command, writes } = fixture(true, false, false);
    await expect(command()).rejects.toThrow("FORBIDDEN");
    expect(writes).toEqual([]);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("keeps package purchasing unavailable to a finance viewer", async () => {
    const { command, writes } = fixture(true, false, true, false);
    await expect(command()).rejects.toThrow("FORBIDDEN");
    expect(writes).toEqual([]);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });

  it("keeps renewal changes unavailable to a finance viewer", async () => {
    const { command, writes } = fixture(true, false, true, false);
    await expect(
      command("finance", "cancel_package_subscription"),
    ).rejects.toThrow("FORBIDDEN");
    expect(writes).toEqual([]);
  });

  it("fails closed when student pricing cannot be read", async () => {
    const { command, writes } = fixture(true, true);
    await expect(command()).rejects.toThrow("Pricing unavailable");
    expect(writes).toEqual([]);
    expect(mocks.checkout).not.toHaveBeenCalled();
  });
});
