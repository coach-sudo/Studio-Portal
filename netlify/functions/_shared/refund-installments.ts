import type { SupabaseClient } from "@supabase/supabase-js";
import type Stripe from "stripe";

export async function refundInstallments(
  db: SupabaseClient,
  stripe: Stripe,
  booking: {
    id: string;
    version: number;
    currency: string;
    student_id: string;
    paid_minor: number;
    reference: string;
    installments_paid: number;
  },
) {
  const { data, error } = await db.rpc("booking_installment", {
    p_action: "refund_parts",
    p_value: { booking: booking.id, version: booking.version },
  });
  if (error) throw error;
  const parts = data as { intent: string; amount: number }[];
  if (
    !parts?.length ||
    parts.length !== booking.installments_paid ||
    new Set(parts.map((p) => p.intent)).size !== parts.length ||
    parts.reduce((total, p) => total + p.amount, 0) !== booking.paid_minor
  )
    throw Error(
      "REVIEW_REQUIRED: Collected payments do not match the booking.",
    );
  for (const { intent, amount } of parts) {
    const previous = await stripe.refunds.list({
      payment_intent: intent,
      limit: 2,
    });
    const existing = previous.data[0];
    if (
      previous.has_more ||
      previous.data.length > 1 ||
      (existing && existing.metadata?.installment_booking !== booking.id)
    )
      throw Error("REVIEW_REQUIRED: Check previous refunds for this payment.");
    const refund =
      existing ??
      (await stripe.refunds.create(
        {
          payment_intent: intent,
          amount,
          metadata: { installment_booking: booking.id },
        },
        { idempotencyKey: "booking-part-refund:" + intent },
      ));
    if (
      refund.payment_intent !== intent ||
      refund.amount !== amount ||
      refund.currency !== booking.currency.toLowerCase() ||
      refund.status !== "succeeded"
    )
      throw Error(
        "REVIEW_REQUIRED: Installment refund not complete. Check Stripe before retrying.",
      );
    const recorded = await db.from("payment_entries").upsert(
      {
        student_id: booking.student_id,
        kind: "refund",
        amount_minor: amount,
        currency: booking.currency,
        external_reference: refund.id,
        reason: "Booking installment refund " + booking.reference,
      },
      { onConflict: "external_reference", ignoreDuplicates: true },
    );
    if (recorded.error) throw recorded.error;
  }
}
