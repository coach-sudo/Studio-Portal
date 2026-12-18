import type { Config, Context } from "@netlify/functions";
import Stripe from "stripe";
import { serviceClient } from "./_shared/supabase";
import {
  collectInstallment,
  installmentMode,
} from "./_shared/booking-installments";

export default async (_request: Request, context: Context) => {
  const mode = installmentMode(context);
  if (!mode) return Response.json({ status: "disabled" });
  const db = serviceClient();
  const stripe = new Stripe(Netlify.env.get("STRIPE_SECRET_KEY")!, {
    timeout: 5000,
    maxNetworkRetries: 0,
  });
  const start = Date.now();
  let processed = 0;
  while (processed < 20 && Date.now() - start < 12000) {
    const { data, error } = await db.rpc("booking_installment", {
      p_action: "claim",
      p_value: {},
    });
    if (error) throw error;
    if (!data) break;
    await collectInstallment(db, stripe, data, mode === "live");
    processed++;
  }
  return Response.json({ processed });
};
export const config: Config = { schedule: "* * * * *" };
