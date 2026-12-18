import process from "node:process";
import crypto from "node:crypto";
import console from "node:console";
import { URL } from "node:url";
import Stripe from "stripe";
import { refundInstallments } from "../netlify/functions/_shared/refund-installments.ts";
import { chromium } from "playwright";
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import {
  activateInstallments,
  collectInstallment,
} from "../netlify/functions/_shared/booking-installments.ts";
import { seedInstallments } from "../netlify/functions/_shared/finite-installments.fixture.ts";
import { installmentPlan } from "../src/domain/installments.ts";

const key = process.env.STRIPE_SECRET_KEY;
if (!key?.startsWith("rk_test_") || process.env.E2E_EPHEMERAL !== "true")
  throw Error("Restricted sandbox key required.");
delete process.env.STRIPE_SECRET_KEY;
const stripe = new Stripe(key);
const secret = crypto.randomUUID();
globalThis.Netlify = {
  env: {
    get: (name) =>
      ({
        STRIPE_SECRET_KEY: key,
        STRIPE_WEBHOOK_SECRET: secret,
        E2E_EPHEMERAL: "true",
      })[name],
  },
};
let step = "initialize";
async function verify(count) {
  const db = new PGlite();
  const booking = crypto.randomUUID();
  const rpc = async (_, { p_action, p_value }) => ({
    data: (
      await db.query("select booking_installment($1,$2) v", [
        p_action,
        JSON.stringify(p_value),
      ])
    ).rows[0].v,
  });
  const claim = async () =>
    (await rpc("", { p_action: "claim", p_value: {} })).data;
  const plan = installmentPlan(
    { enabled: true, count, cadence: "weekly" },
    1001,
    new Date(Date.now() + 40 * 86400000).toISOString(),
    "UTC",
  );
  let browser;
  try {
    step = "seed isolated database";
    await seedInstallments(db, booking);
    step = "create Checkout";
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_creation: "always",
      payment_method_types: ["card"],
      customer_email: "e2e-booking@example.invalid",
      payment_intent_data: {
        setup_future_usage: "off_session",
        metadata: { installment_booking: booking },
      },
      metadata: {
        booking_id: booking,
        hold_id: booking,
        installment_plan: "finite",
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: plan.payments[0].amountMinor,
            product_data: {
              name:
                count === 2 ? "Test private lesson" : "Test multi-day class",
            },
          },
        },
      ],
      success_url: "https://example.invalid/done",
      cancel_url: "https://example.invalid/cancel",
    });
    assert(
      !session.livemode &&
        session.id.startsWith("cs_test_") &&
        new URL(session.url).hostname === "checkout.stripe.com",
    );
    await db.query(
      "insert into bookings(id,installment_count,pricing_snapshot,stripe_checkout_session_id) values($1,$2,$3,$4)",
      [
        booking,
        count,
        JSON.stringify({
          installmentPlan: { ...plan, authorizedAt: new Date().toISOString() },
        }),
        session.id,
      ],
    );
    step = "hosted test checkout";
    browser = await chromium.launch();
    const page = await browser.newPage({ locale: "en-US" });
    await page.route("https://example.invalid/**", (r) =>
      r.fulfill({ body: "Complete" }),
    );
    await page.goto(session.url);
    let frame = page.mainFrame();
    for (let retry = 0; retry < 30; retry++) {
      const found = page
        .frames()
        .find((f) => f.url().includes("/elements-inner-habanero-"));
      if (found) {
        frame = found;
        break;
      }
      if (await page.locator("#cardNumber").isVisible()) break;
      await page.waitForTimeout(500);
    }
    if (frame !== page.mainFrame())
      await frame
        .getByText("Card", { exact: true })
        .first()
        .click({ timeout: 10000 });
    for (const [field, value] of Object.entries({
      "cc-number": "4242424242424242",
      "cc-exp": "1235",
      "cc-csc": "123",
      "cc-name": "Test Payer",
      "postal-code": "10001",
    })) {
      step = "Checkout field " + field;
      await frame
        .locator('input[autocomplete~="' + field + '"]:visible')
        .first()
        .fill(value, { timeout: 10000 });
    }
    const link = frame.locator("#payment-linkOptInInput");
    if (await link.isChecked({ timeout: 1200 }).catch(() => false))
      await link.uncheck();
    step = "confirm Checkout";
    await frame
      .getByRole("button", { name: /^Pay($|\s)/i })
      .last()
      .click({ timeout: 8000 });
    await page.waitForURL("https://example.invalid/done", { timeout: 30000 });
    step = "read test checkout";
    const paid = await stripe.checkout.sessions.retrieve(session.id);
    assert.equal(paid.payment_status, "paid");
    const payload = JSON.stringify({
      type: "checkout.session.completed",
      data: { object: paid },
    });
    const event = stripe.webhooks.constructEvent(
      payload,
      stripe.webhooks.generateTestHeaderString({ payload, secret }),
      secret,
    );
    step = "activate from locally signed test event";
    for (let i = 0; i < 2; i++)
      await activateInstallments({ rpc }, stripe, event.data.object, {});
    await db.exec(
      "insert into lessons select id,studio_id,starts_at,'scheduled' from bookings; insert into lesson_participants select id,id,'confirmed' from bookings",
    );
    if (count === 3)
      await db.exec(
        "insert into lessons select gen_random_uuid(),studio_id,starts_at+interval '1 day','scheduled' from bookings; insert into lesson_participants select b.id,l.id,'confirmed' from bookings b join lessons l on l.id<>b.id",
      );
    assert.equal(await claim(), null);
    for (let sequence = 2; sequence <= count; sequence++) {
      step = "off-session payment " + sequence;
      await db.query(
        "update workspace_internal.booking_charges set due_at=now()-interval '1 minute' where sequence_no=$1",
        [sequence],
      );
      const part = await claim();
      assert.equal(part.sequence_no, sequence);
      await collectInstallment({ rpc }, stripe, part, false);
    }
    step = "ledger reconciliation";
    assert.equal(await claim(), null);
    assert.deepEqual(
      (await db.query("select paid_minor::int,installments_paid from bookings"))
        .rows,
      [{ paid_minor: 1001, installments_paid: count }],
    );
    console.log(count + "-part sandbox plan settled exactly once.");
    step = "refund individual sandbox payments";
    const refunds = new Map();
    const client = {
      rpc,
      from: () => ({
        upsert: async (row) => {
          refunds.set(row.external_reference, row.amount_minor);
          return {};
        },
      }),
    };
    for (let i = 0; i < 2; i++)
      await refundInstallments(client, stripe, {
        id: booking,
        version: count,
        currency: "USD",
        student_id: booking,
        reference: "synthetic",
        paid_minor: 1001,
        installments_paid: count,
      });
    assert.equal(refunds.size, count);
    assert.equal(
      [...refunds.values()].reduce((a, b) => a + b, 0),
      1001,
    );
    console.log("Test refunds reconciled on replay.");
  } finally {
    await browser?.close();
    await db.close();
  }
}
try {
  await verify(2);
  await verify(3);
} catch (error) {
  console.error(
    "Sandbox failed at",
    step,
    error.type ?? error.name,
    error.statusCode ?? "",
    error.code ?? "",
    error.requestId ?? "",
  );
  process.exitCode = 1;
}
