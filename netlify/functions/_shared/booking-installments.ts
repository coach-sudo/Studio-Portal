import type { Context } from "@netlify/functions";
import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";
import { isLiveTrainingDeployment, trainingSandbox } from "./training-autopay";
import { queuePaymentFailedEmail } from "./payment-notifications";

export function installmentMode(context: Context) {
  if (!Netlify.env.get("STRIPE_WEBHOOK_SECRET")) return null;
  if (isLiveTrainingDeployment(context)) return "live";
  return trainingSandbox(context) ? "test" : null;
}

export async function activateInstallments(
  db: SupabaseClient,
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  context: Context,
) {
  const mode = installmentMode(context);
  if (
    !mode ||
    session.livemode !== (mode === "live") ||
    session.mode !== "payment" ||
    session.payment_status !== "paid" ||
    typeof session.payment_intent !== "string" ||
    typeof session.customer !== "string"
  )
    throw Error("Invalid installment checkout");
  const intent = await stripe.paymentIntents.retrieve(session.payment_intent);
  if (
    intent.status !== "succeeded" ||
    intent.livemode !== session.livemode ||
    intent.customer !== session.customer ||
    typeof intent.payment_method !== "string" ||
    intent.amount_received !== session.amount_total ||
    intent.currency !== session.currency ||
    intent.metadata.installment_booking !== session.metadata?.booking_id ||
    intent.setup_future_usage !== "off_session"
  )
    throw Error("Installment authorization mismatch");
  return db.rpc("booking_installment", {
    p_action: "activate",
    p_value: {
      booking: session.metadata?.booking_id,
      hold: session.metadata?.hold_id,
      session: session.id,
      intent: intent.id,
      customer: session.customer,
      method: intent.payment_method,
      amount: intent.amount_received,
      currency: intent.currency,
    },
  });
}

export type Charge = {
  booking: string;
  sequence_no: number;
  currency: string;
  amount: number;
  customer: string;
  method: string;
  intent: string | null;
  deadline: string;
};

// Record a single unconfirmed PaymentIntent before ever submitting a charge.
// A timeout can only resume that intent, even after Stripe's idempotency window.
export async function collectInstallment(
  db: SupabaseClient,
  stripe: Stripe,
  charge: Charge,
  live: boolean,
) {
  const {
    booking,
    sequence_no: sequence,
    amount,
    currency,
    method,
    customer,
  } = charge;
  const key = "booking-part:" + booking + ":" + sequence;
  const deadline = Date.parse(charge.deadline);
  const command = async (action: string, intent: string | null) => {
    const { data, error } = await db.rpc("booking_installment", {
      p_action: action,
      p_value: { booking, sequence, intent, amount },
    });
    if (error) throw error;
    if (data?.changed && (action === "failed" || action === "review"))
      await queuePaymentFailedEmail(db, booking);
    return data;
  };
  if (!charge.intent && Date.now() >= deadline) return command("failed", null);
  let intent = charge.intent
    ? await stripe.paymentIntents.retrieve(charge.intent)
    : await stripe.paymentIntents.create(
        {
          amount,
          currency,
          customer,
          payment_method: method,
          payment_method_types: ["card"],
          metadata: {
            installment_booking: booking,
            sequence: String(sequence),
          },
          description: "Booking installment " + sequence,
        },
        { idempotencyKey: key },
      );
  const verify = (pi: Stripe.PaymentIntent) => {
    if (
      pi.livemode !== live ||
      pi.amount !== amount ||
      pi.currency !== currency ||
      pi.customer !== customer ||
      pi.metadata.installment_booking !== booking ||
      pi.metadata.sequence !== String(sequence) ||
      (pi.payment_method && pi.payment_method !== method)
    )
      throw Error("Installment reference mismatch");
  };
  verify(intent);
  let bound = charge.intent;
  if (intent.status === "requires_confirmation" && !intent.last_payment_error) {
    if (Date.now() >= deadline) return command("failed", charge.intent);
    const permission = await command("submit", intent.id);
    if (permission?.expired) return command("review", bound);
    if (!permission?.submit) return;
    bound = intent.id;
    if (Date.now() >= deadline) return command("failed", intent.id);
    try {
      intent = await stripe.paymentIntents.confirm(
        intent.id,
        { off_session: true },
        { idempotencyKey: key + ":confirm" },
      );
    } catch {
      intent = await stripe.paymentIntents.retrieve(intent.id);
    }
    verify(intent);
  }
  if (intent.status === "succeeded" && intent.amount_received === amount)
    return command("paid", intent.id);
  if (
    ["requires_payment_method", "requires_action", "canceled"].includes(
      intent.status,
    ) ||
    intent.last_payment_error
  )
    return command("failed", bound);
  if (Date.now() >= deadline) return command("review", bound);
}
