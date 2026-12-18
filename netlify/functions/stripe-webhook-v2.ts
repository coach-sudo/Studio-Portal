import { activateInstallments } from "./_shared/booking-installments";
import { portalOrigin } from "./_shared/portal-url";
import type { Config, Context } from "@netlify/functions";
import Stripe from "stripe";
import { apiError, correlationId, json } from "./_shared/http";
import { serviceClient } from "./_shared/supabase";
import { ensureBookingPortalAccess } from "./_shared/portal-access";
import {
  queueBookingEmails,
  queueLessonChangeEmails,
  queuePaymentFailedEmail,
} from "./_shared/booking-email";
import { dispatchOutbox } from "./_shared/outbox-dispatch";
import { processStripeInstallmentEffects } from "./_shared/stripe-installment-effects";
import {
  reconcileTrainingCheckoutEvent,
  trainingCheckout,
} from "./_shared/training-checkout";
import {
  autopay,
  isLiveTrainingDeployment,
  trainingSandbox,
  reconcileAutopayIntent,
  reconcileAutopaySetup,
} from "./_shared/training-autopay";

export default async (request: Request, context: Context) => {
  const id = correlationId(request, context.requestId);
  let eventId: string | undefined;
  try {
    if (request.method !== "POST")
      return json(
        {
          code: "METHOD_NOT_ALLOWED",
          message: "Method not allowed.",
          retryable: false,
          correlationId: id,
        },
        405,
      );
    const key = Netlify.env.get("STRIPE_SECRET_KEY"),
      secret = Netlify.env.get("STRIPE_WEBHOOK_SECRET");
    if (!key || !secret) throw new Error("Stripe webhook is not configured.");
    const stripe = new Stripe(key, { apiVersion: "2026-07-29.dahlia" });
    const raw = await request.text();
    const event = stripe.webhooks.constructEvent(
      raw,
      request.headers.get("stripe-signature") || "",
      secret,
    );
    const liveTraining = isLiveTrainingDeployment(context);
    const acceptsTrainingMode =
      event.livemode === liveTraining &&
      (liveTraining || Boolean(trainingSandbox(context)));
    const db = serviceClient();
    eventId = event.id;
    const { data: existing, error: receiptError } = await db
      .from("webhook_events")
      .select("status")
      .eq("id", event.id)
      .maybeSingle();
    if (receiptError) throw receiptError;
    if (existing?.status === "processed")
      return json({ ok: true, duplicate: true });
    if (existing) {
      const processing = await db
        .from("webhook_events")
        .update({
          status: "processing",
          error: null,
          processed_at: null,
          payload: event as unknown as Record<string, unknown>,
        })
        .eq("id", event.id);
      if (processing.error) throw processing.error;
    } else {
      const { error } = await db.from("webhook_events").insert({
        id: event.id,
        provider: "stripe",
        event_type: event.type,
        payload: event as unknown as Record<string, unknown>,
        status: "processing",
      });
      if (error) throw error;
    }
    const done = async (payload: Record<string, unknown> = {}) => {
      const completed = await db
        .from("webhook_events")
        .update({
          status: "processed",
          processed_at: new Date().toISOString(),
          error: null,
        })
        .eq("id", event.id);
      if (completed.error) throw completed.error;
      return json({ ok: true, ...payload });
    };

    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded" ||
      event.type === "checkout.session.async_payment_failed" ||
      event.type === "checkout.session.expired"
    ) {
      const session = event.data.object;
      const attemptId = session.metadata?.package_purchase_attempt_id;
      if (attemptId) {
        const current = await stripe.checkout.sessions.retrieve(session.id);
        if (
          current.livemode !== event.livemode ||
          current.metadata?.package_purchase_attempt_id !== attemptId
        )
          throw new Error(
            "VALIDATION_FAILED: Package Checkout provider evidence changed.",
          );
        const paid =
          current.payment_status === "paid" ||
          (current.payment_status === "no_payment_required" &&
            current.amount_total === 0);
        const paidEvent =
          event.type === "checkout.session.completed" ||
          event.type === "checkout.session.async_payment_succeeded";
        const state = await db.rpc("record_package_purchase_event", {
          p_attempt: attemptId,
          p_session: current.id,
          p_event: paid
            ? "checkout.session.completed"
            : current.status === "expired"
              ? "checkout.session.expired"
              : event.type,
          p_object: current,
        });
        if (state.error) throw state.error;
        if (!paid || !paidEvent || state.data === "fulfilled")
          return await done({ packagePurchaseStatus: state.data });
        const settled = await db.rpc("process_stripe_checkout", {
          event_id: event.id,
          event_type: event.type,
          event_payload: { ...event, data: { ...event.data, object: current } },
          session_id: current.id,
          student_id: current.metadata?.student_id,
          package_id: current.metadata?.package_id,
          amount_minor: current.amount_total,
          currency: current.currency,
        });
        if (settled.error) throw settled.error;
        return await done({
          packagePurchaseStatus: "fulfilled",
          ...settled.data,
        });
      }
      if (session.metadata?.training_autopay_mandate) {
        if (!acceptsTrainingMode)
          throw new Error(
            "PROVIDER_UNAVAILABLE: Stripe training webhook mode mismatch.",
          );
        const plan = await reconcileAutopaySetup(stripe, session, liveTraining);
        return await done({ autopayStatus: plan?.status ?? "pending_setup" });
      }
      if (session.metadata?.training_checkout_id) {
        if (!acceptsTrainingMode)
          throw new Error(
            "PROVIDER_UNAVAILABLE: Stripe training webhook mode mismatch.",
          );
        // A delayed event can contain an earlier unpaid snapshot. Read Stripe's
        // current state before releasing a checkout hold or applying payment.
        const checkout = await reconcileTrainingCheckoutEvent(
          stripe,
          session,
          event.type,
          liveTraining,
        );
        return await done({ trainingCheckoutStatus: checkout.status });
      }
    }
    if (
      event.type === "setup_intent.succeeded" &&
      event.data.object.metadata?.training_autopay_mandate
    ) {
      if (!acceptsTrainingMode)
        throw new Error(
          "PROVIDER_UNAVAILABLE: Stripe training webhook mode mismatch.",
        );
      const intent = event.data.object;
      const setup = await autopay<{ session: string | null }>(
        "setup_reference",
        {
          id: intent.metadata?.training_autopay_mandate,
        },
      );
      if (!setup.session) return await done({ ignored: true });
      const session = await stripe.checkout.sessions.retrieve(setup.session);
      if (session.status !== "complete")
        throw new Error(
          "PROVIDER_UNAVAILABLE: Stripe Checkout is recording the payment setup.",
        );
      const plan = await reconcileAutopaySetup(stripe, session, liveTraining);
      return await done({ autopayStatus: plan?.status ?? "pending_setup" });
    }
    if (
      (event.type === "payment_intent.succeeded" ||
        event.type === "payment_intent.canceled" ||
        event.type === "payment_intent.processing" ||
        event.type === "payment_intent.payment_failed") &&
      event.data.object.metadata.training_autopay_attempt
    ) {
      if (!acceptsTrainingMode)
        throw new Error(
          "PROVIDER_UNAVAILABLE: Stripe training webhook mode mismatch.",
        );
      const attempt = await reconcileAutopayIntent(
        event.data.object,
        liveTraining,
      );
      return await done({ autopayStatus: attempt.status });
    }
    if (
      acceptsTrainingMode &&
      (event.type === "charge.refunded" ||
        event.type === "refund.updated" ||
        event.type === "charge.dispute.created" ||
        event.type === "charge.dispute.closed")
    ) {
      const payment = event.data.object.payment_intent;
      const intent = typeof payment === "string" ? payment : payment?.id;
      if (intent && (event.type==="charge.dispute.created"||event.type==="charge.refunded"||(event.type==="refund.updated"&&event.data.object.status==="succeeded"))) {
        const paused = await db.rpc("booking_installment", {
          p_action:"pause", p_value:{intent}
        });
        if(paused.error) throw paused.error;
        // Suspend future access for the verified checkout without rewriting payment history.
        const sessions=await stripe.checkout.sessions.list({payment_intent:intent,limit:1});
        for(const session of sessions.data){
          if(session.livemode!==event.livemode||(!session.metadata?.booking_id&&!session.metadata?.studio_invoice_id))continue;
          const held=await db.rpc("ip01_arrival",{p:{op:"review",session:session.id}});
          if(held.error)throw held.error;
        }
      }
      if (intent) {
        const attempt = await trainingCheckout<{ status: string } | null>(
          "review",
          { intent, eventId: event.id },
        );
        if (attempt)
          return await done({ trainingCheckoutStatus: attempt.status });
      }
    }

    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const object = event.data.object;
      if (object.metadata?.studio_invoice_id) {
        if (object.payment_status !== "paid")
          return await done({ invoicePaymentPending: true });
        const invoice = await db
          .from("studio_invoices")
          .select("currency")
          .eq("id", object.metadata.studio_invoice_id)
          .single();
        if (
          invoice.error ||
          invoice.data?.currency.toLowerCase() !== object.currency
        )
          throw new Error(
            "VALIDATION_FAILED: Invoice payment currency mismatch.",
          );
        const settled = await db.rpc("settle_studio_invoice_checkout", {
          p_invoice: object.metadata.studio_invoice_id,
          p_key: object.metadata.invoice_checkout_key,
          p_session: object.id,
          p_amount: object.amount_total,
        });
        if (settled.error) throw settled.error;
        return await done({ invoice: settled.data });
      }
      // Payment-method Checkout sessions are completed by the subsequent
      // setup_intent event; they are never package purchases.
      if (object.mode === "setup") return await done({ setup: true });
      const giftId = object.metadata?.package_gift_id;
      const packageId = object.metadata?.package_id;
      const bookingId = object.metadata?.booking_id;
      const holdId = object.metadata?.hold_id;
      const isPackageCheckout = Boolean(giftId || packageId);
      const isLegacySubscriptionSetup =
        !giftId &&
        Boolean(packageId && object.metadata?.package_subscription_id) &&
        object.mode === "subscription";
      if (
        event.type === "checkout.session.async_payment_succeeded" &&
        !isPackageCheckout &&
        !(object.mode === "payment" && bookingId && holdId)
      )
        return await done();
      // Checkout completion can precede settlement for delayed payment methods.
      // Explicit zero-price checkouts remain valid provider-confirmed purchases.
      if (
        isPackageCheckout &&
        !isLegacySubscriptionSetup &&
        object.payment_status !== "paid" &&
        !(
          object.payment_status === "no_payment_required" &&
          object.amount_total === 0
        )
      )
        return await done({ packagePaymentPending: true });
      if (giftId) {
        const { data: gift, error: giftError } = await db
          .from("package_gifts")
          .select("*,package_definitions(*)")
          .eq("id", giftId)
          .single();
        if (giftError || !gift)
          throw giftError || new Error("Package gift not found.");
        if (
          gift.stripe_checkout_session_id &&
          gift.stripe_checkout_session_id !== object.id
        )
          throw new Error(
            "VALIDATION_FAILED: Package gift Checkout reference mismatch.",
          );
        const giftPrice = object.metadata?.package_price_minor;
        const giftCurrency = object.metadata?.package_currency;
        if (
          (giftPrice !== undefined &&
            Number(giftPrice) !== object.amount_total) ||
          (giftCurrency !== undefined &&
            giftCurrency.toLowerCase() !== object.currency)
        )
          throw new Error(
            "VALIDATION_FAILED: Package gift payment terms mismatch.",
          );
        const definition = Array.isArray(gift.package_definitions)
          ? gift.package_definitions[0]
          : gift.package_definitions;
        let { data: recipient } = await db
          .from("students")
          .select("id")
          .eq("studio_id", gift.studio_id)
          .ilike("email", gift.recipient_email)
          .is("deleted_at", null)
          .limit(1)
          .maybeSingle();
        if (!recipient) {
          const legacy = await db
            .from("students")
            .select("id")
            .eq("studio_id", gift.studio_id)
            .ilike("guardian_email", gift.recipient_email)
            .is("deleted_at", null)
            .limit(1)
            .maybeSingle();
          recipient = legacy.data;
        }
        if (!recipient) {
          const { data: contact } = await db
            .from("linked_contacts")
            .select("student_id")
            .eq("studio_id", gift.studio_id)
            .ilike("email", gift.recipient_email)
            .eq("portal_enabled", true)
            .limit(1)
            .maybeSingle();
          if (contact) recipient = { id: contact.student_id };
        }
        await db
          .from("package_gifts")
          .update({ status: "purchased", updated_at: new Date().toISOString() })
          .eq("id", gift.id)
          .eq("status", "pending_payment");
        const deliversLater = Boolean(
          gift.deliver_at && new Date(gift.deliver_at) > new Date(),
        );
        if (recipient && !deliversLater) {
          const claimed = await db.rpc("claim_package_gift", {
            target_gift: gift.id,
            target_student: recipient.id,
            apply_automatically: false,
          });
          if (claimed.error) throw claimed.error;
        }
        const claimUrl = `${portalOrigin()}/gift/claim/${object.metadata?.claim_token}`;
        await db.from("outbox_messages").upsert(
          {
            studio_id: gift.studio_id,
            channel: "email",
            recipient: gift.recipient_email,
            subject: `${gift.purchaser_name} sent you a Coach'D lesson package`,
            body: [
              `Hello ${gift.recipient_name},`,
              "",
              `${gift.purchaser_name} sent you ${definition.name}.`,
              gift.message ? `Message: ${gift.message}` : "",
              recipient
                ? deliversLater
                  ? "The credits will be added to your portal on the delivery date."
                  : "The credits are already in your portal."
                : `Claim your gift: ${claimUrl}`,
              "",
              "Gifts never create recurring charges.",
            ]
              .filter(Boolean)
              .join("\n"),
            status: "queued",
            send_at: gift.deliver_at || new Date().toISOString(),
            event_key: "package.gift",
            dedupe_key: `package-gift:${gift.id}:delivery`,
            priority: 85,
          },
          { onConflict: "dedupe_key", ignoreDuplicates: true },
        );
        return await done({ packageGift: true });
      }
      if (bookingId && holdId) {
        if (
          object.mode === "payment" &&
          object.payment_status !== "paid" &&
          !(
            object.payment_status === "no_payment_required" &&
            object.amount_total === 0
          )
        )
          return await done({ bookingPaymentPending: true });
        const amount =
          object.mode === "subscription" ? 0 : object.amount_total || 0;
        const finitePlan = object.metadata?.installment_plan === "finite";
        const { data, error } = finitePlan
          ? await activateInstallments(db, stripe, object, context)
          : await db.rpc("confirm_booking", {
          target_booking: bookingId,
          target_hold: holdId,
          amount_paid: amount,
          provider_reference: object.id,
        });
        if (error) throw error;
        if (object.subscription) {
          const subscriptionId = String(object.subscription);
          const { data: booking } = await db
            .from("bookings")
            .update({ stripe_subscription_id: subscriptionId })
            .eq("id", bookingId)
            .select("series_id")
            .single();
          if (booking?.series_id)
            await db
              .from("recurring_series")
              .update({ stripe_subscription_id: subscriptionId })
              .eq("id", booking.series_id);
        }
        const manageToken = object.metadata?.manage_token;
        if (object.customer && !finitePlan) {
          const { data: confirmed } = await db
            .from("bookings")
            .update({ stripe_customer_id: String(object.customer) })
            .eq("id", bookingId)
            .select("student_id")
            .single();
          if (confirmed?.student_id)
            await db
              .from("students")
              .update({
                stripe_customer_id: String(object.customer),
                updated_at: new Date().toISOString(),
              })
              .eq("id", confirmed.student_id);
        }
        await queueBookingEmails(db, bookingId, manageToken);
        try {
          const access = await ensureBookingPortalAccess(db, bookingId);
          const accounts = Array.isArray((access as any).accounts)
            ? (access as any).accounts
            : [access];
          const ids = accounts
            .map((account: any) => account?.outboxMessageId)
            .filter(Boolean);
          if (ids.length) context.waitUntil(dispatchOutbox({ ids }));
        } catch (inviteError) {
          await db.from("recommendations").upsert(
            {
              studio_id: (
                await db
                  .from("bookings")
                  .select("studio_id")
                  .eq("id", bookingId)
                  .single()
              ).data?.studio_id,
              entity_type: "booking",
              entity_id: bookingId,
              reason_code: "portal_invitation_failed",
              title: "Portal invitation needs retry",
              explanation:
                "The booking is confirmed, but Supabase could not send or link portal access.",
              evidence: [String(inviteError)],
              urgency: 4,
              suggested_action: "retry_portal_invitation",
              requires_confirmation: false,
              status: "open",
              dedupe_key: `booking:${bookingId}:portal-invite`,
            },
            { onConflict: "dedupe_key" },
          );
        }
        return await done(data as Record<string, unknown>);
      }
      const studentId = object.metadata?.student_id;
      if (!studentId || !packageId)
        throw new Error("VALIDATION_FAILED: Checkout metadata is incomplete.");
      const packageSubscriptionId = object.metadata?.package_subscription_id;
      let data: unknown = {
        subscriptionCheckout: object.mode === "subscription",
      };
      if (!(packageSubscriptionId && object.mode === "subscription")) {
        if (object.amount_total === null || !object.currency)
          throw new Error(
            "VALIDATION_FAILED: Package payment amount or currency is missing.",
          );
        const processed = await db.rpc("process_stripe_checkout", {
          event_id: event.id,
          event_type: event.type,
          event_payload: event as unknown as Record<string, unknown>,
          session_id: object.id,
          student_id: studentId,
          package_id: packageId,
          amount_minor: object.amount_total,
          currency: object.currency,
        });
        if (processed.error) throw processed.error;
        data = processed.data;
      }
      if (packageSubscriptionId) {
        const stripeSubscriptionId = object.subscription
          ? String(object.subscription)
          : null;
        const subscriptionDetails = (
          object as Stripe.Checkout.Session & {
            subscription_details?: { current_period_end?: number };
          }
        ).subscription_details;
        await db
          .from("package_subscriptions")
          .update({
            status: "active",
            stripe_customer_id: object.customer
              ? String(object.customer)
              : null,
            stripe_subscription_id: stripeSubscriptionId,
            next_billing_at: stripeSubscriptionId
              ? new Date(
                  (subscriptionDetails?.current_period_end || 0) * 1000 ||
                    Date.now(),
                ).toISOString()
              : null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", packageSubscriptionId);
        if (object.customer)
          await db
            .from("students")
            .update({
              stripe_customer_id: String(object.customer),
              updated_at: new Date().toISOString(),
            })
            .eq("id", studentId);
      }
      return await done(data as Record<string, unknown>);
    }

    if (
      event.type === "invoice.payment_failed" ||
      event.type === "invoice.paid"
    ) {
      const object = event.data.object;
      const legacySubscription = (
        object as Stripe.Invoice & {
          subscription?: string | Stripe.Subscription | null;
        }
      ).subscription;
      const subscriptionId = String(
        object.parent?.subscription_details?.subscription ||
          legacySubscription ||
          "",
      );
      const metadata = {
        ...(object.metadata || {}),
        ...(object.parent?.subscription_details?.metadata || {}),
      };
      let bookingId = metadata.booking_id as string | undefined;
      if (!bookingId && subscriptionId) {
        const subscription =
          await stripe.subscriptions.retrieve(subscriptionId);
        bookingId = subscription.metadata.booking_id;
        Object.assign(metadata, subscription.metadata);
      }
      const packageSubscriptionId = String(
        metadata.package_subscription_id || "",
      );
      if (packageSubscriptionId) {
        const { data: packageSubscription, error: packageSubscriptionError } =
          await db
            .from("package_subscriptions")
            .select("*,packages(credit_quantity,currency)")
            .eq("id", packageSubscriptionId)
            .single();
        if (packageSubscriptionError || !packageSubscription)
          throw (
            packageSubscriptionError ||
            new Error("Package subscription not found.")
          );
        if (event.type === "invoice.payment_failed") {
          await db
            .from("package_subscriptions")
            .update({
              status: "past_due",
              last_invoice_id: object.id,
              renewal_in_flight: false,
              renewal_attempt_key: null,
              renewal_claimed_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", packageSubscription.id);
          const { data: student } = await db
            .from("students")
            .select("email,guardian_email,full_name,is_minor")
            .eq("id", packageSubscription.student_id)
            .single();
          const recipient = student?.is_minor
            ? student.guardian_email || student.email
            : student?.email || student?.guardian_email;
          if (recipient)
            await db.from("outbox_messages").upsert(
              {
                studio_id: packageSubscription.studio_id,
                student_id: packageSubscription.student_id,
                channel: "email",
                recipient,
                subject: "Your Coach'D package renewal needs attention",
                body: "We could not collect your package renewal. Your existing earned lesson credits remain available. Please update your payment method in the portal.",
                status: "queued",
                send_at: new Date().toISOString(),
                event_key: "package.renewal_failed",
                dedupe_key: `package-subscription:${packageSubscription.id}:invoice:${object.id}:failed`,
                priority: 90,
              },
              { onConflict: "dedupe_key", ignoreDuplicates: true },
            );
        } else {
          const purchased = Array.isArray(packageSubscription.packages)
            ? packageSubscription.packages[0]
            : packageSubscription.packages;
          if (!purchased?.credit_quantity)
            throw new Error(
              "Purchased package renewal credits are unavailable.",
            );
          const fulfilled = await db.rpc("command_grant_student_credits", {
            p_student: packageSubscription.student_id,
            p_key: `package-subscription-invoice:${object.id}`,
            p_value: {
              packageId: packageSubscription.package_id,
              kind: "purchase",
              quantity: Number(purchased.credit_quantity),
              reason: `Package renewal · ${object.id}`,
            },
          });
          if (fulfilled.error) throw fulfilled.error;
          const agreementUpdated = await db
            .from("package_subscriptions")
            .update({
              status: "active",
              last_invoice_id: object.id,
              next_billing_at: object.lines?.data?.[0]?.period?.end
                ? new Date(
                    Number(object.lines.data[0].period.end) * 1000,
                  ).toISOString()
                : null,
              renewal_in_flight: false,
              renewal_attempt_key: null,
              renewal_claimed_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", packageSubscription.id);
          if (agreementUpdated.error) throw agreementUpdated.error;
          if (Number(object.amount_paid || 0) > 0) {
            const paymentRecorded = await db.from("payment_entries").upsert(
              {
                student_id: packageSubscription.student_id,
                package_id: packageSubscription.package_id,
                kind: "payment",
                amount_minor: Number(object.amount_paid),
                currency: String(
                  object.currency || purchased.currency || "USD",
                ).toUpperCase(),
                external_reference: object.id,
                reason: "Package subscription renewal",
              },
              { onConflict: "external_reference", ignoreDuplicates: true },
            );
            if (paymentRecorded.error) throw paymentRecorded.error;
          }
        }
        return await done({ packageSubscription: true });
      }
      if (event.type === "invoice.paid" && subscriptionId) {
        let agreement = db.from("bookings").select("id,payment_policy");
        agreement = bookingId
          ? agreement.eq("id", bookingId)
          : agreement.eq("stripe_subscription_id", subscriptionId);
        const linked = await agreement.maybeSingle();
        if (linked.error) throw linked.error;
        if (linked.data?.payment_policy === "installments") {
          const settled = await db.rpc("settle_stripe_booking_invoice", {
            p_value: {
              bookingId: linked.data.id,
              invoiceId: object.id,
              subscriptionId,
              amountMinor: Number(object.amount_paid || 0),
              currency: String(object.currency || "").toUpperCase(),
              customerId:
                typeof object.customer === "string"
                  ? object.customer
                  : object.customer?.id,
              holdId: metadata.hold_id || null,
              manageToken: metadata.manage_token || null,
            },
          });
          if (settled.error) throw settled.error;
          await processStripeInstallmentEffects(db, stripe, object.id);
          return await done({
            installment: settled.data,
            providerEffects: "completed",
          });
        }
      }
      if (event.type === "invoice.paid" && bookingId && metadata.hold_id) {
        const { data: current } = await db
          .from("bookings")
          .select("status")
          .eq("id", bookingId)
          .maybeSingle();
        if (current && current.status !== "confirmed") {
          const { error } = await db.rpc("confirm_booking", {
            target_booking: bookingId,
            target_hold: metadata.hold_id,
            amount_paid: object.amount_paid || 0,
            provider_reference: object.id,
          });
          if (error) throw error;
          await queueBookingEmails(db, bookingId, metadata.manage_token);
          const access = await ensureBookingPortalAccess(db, bookingId);
          const accounts = Array.isArray((access as any).accounts)
            ? (access as any).accounts
            : [access];
          const ids = accounts
            .map((account: any) => account?.outboxMessageId)
            .filter(Boolean);
          if (ids.length) context.waitUntil(dispatchOutbox({ ids }));
        }
      }
      if (subscriptionId) {
        const status = event.type === "invoice.paid" ? "paid" : "past_due";
        const { data: series } = await db
          .from("recurring_series")
          .select("id,studio_id")
          .eq("stripe_subscription_id", subscriptionId)
          .maybeSingle();
        if (series) {
          await db
            .from("bookings")
            .update({
              payment_status: status,
              status: status === "past_due" ? "needs_attention" : "confirmed",
              updated_at: new Date().toISOString(),
            })
            .eq("series_id", series.id);
          await db.from("recommendations").upsert(
            {
              studio_id: series.studio_id,
              entity_type: "recurring_series",
              entity_id: series.id,
              reason_code:
                status === "past_due"
                  ? "subscription_past_due"
                  : "subscription_recovered",
              title:
                status === "past_due"
                  ? "Subscription payment needs attention"
                  : "Subscription payment recovered",
              explanation:
                status === "past_due"
                  ? "Stripe could not collect the recurring payment. Future occurrences are protected for seven days."
                  : "The recurring payment is current again.",
              evidence: [`Stripe invoice ${object.id}`],
              urgency: status === "past_due" ? 5 : 2,
              suggested_action: "review_subscription",
              requires_confirmation: true,
              status: status === "past_due" ? "open" : "resolved",
              dedupe_key: `subscription:${subscriptionId}:payment`,
            },
            { onConflict: "dedupe_key" },
          );
          if (status === "past_due")
            await db.from("outbox_messages").insert({
              studio_id: series.studio_id,
              booking_id: bookingId ?? null,
              channel: "email",
              recipient:
                Netlify.env.get("GOOGLE_ACCOUNT_EMAIL") ||
                "coach@stageandstory.local",
              subject: "A recurring payment failed",
              body: `Stripe invoice ${object.id} failed. The seven-day grace period has started.`,
              status: "queued",
              send_at: new Date().toISOString(),
            });
        }
        const { data: linked } = bookingId
          ? await db
              .from("bookings")
              .select(
                "id,studio_id,student_id,guest_email,guardian_email,currency,paid_minor,installments_paid,installment_count,installment_remainder_minor,payment_policy",
              )
              .eq("id", bookingId)
              .maybeSingle()
          : await db
              .from("bookings")
              .select(
                "id,studio_id,student_id,guest_email,guardian_email,currency,paid_minor,installments_paid,installment_count,installment_remainder_minor,payment_policy",
              )
              .eq("stripe_subscription_id", subscriptionId)
              .maybeSingle();
        if (linked) {
          if (event.type === "invoice.payment_failed") {
            await db
              .from("bookings")
              .update({
                payment_status: "past_due",
                status: "needs_attention",
                updated_at: new Date().toISOString(),
              })
              .eq("id", linked.id);
            await queuePaymentFailedEmail(db, linked.id);
          } else {
            const amount = Number(object.amount_paid || 0);
            // Installments are handled by the invoice-identity transaction above.
            await db
              .from("bookings")
              .update({
                payment_status: "paid",
                status: "confirmed",
                paid_minor: amount,
                updated_at: new Date().toISOString(),
              })
              .eq("id", linked.id);
            if (linked.student_id && amount > 0)
              await db.from("payment_entries").upsert(
                {
                  student_id: linked.student_id,
                  kind: "payment",
                  amount_minor: amount,
                  currency: String(
                    object.currency || linked.currency,
                  ).toUpperCase(),
                  external_reference: object.id,
                  reason:
                    linked.payment_policy === "installments"
                      ? "Booking installment"
                      : "Subscription payment",
                },
                { onConflict: "external_reference", ignoreDuplicates: true },
              );
          }
        }
      }
      return await done();
    }

    if (event.type === "customer.subscription.updated") {
      const object = event.data.object;
      const status = object.cancel_at_period_end
        ? "cancel_at_period_end"
        : object.status === "active"
          ? "active"
          : undefined;
      if (status) {
        const { data: packageSubscription } = await db
          .from("package_subscriptions")
          .update({
            status,
            next_billing_at: object.items?.data?.[0]?.current_period_end
              ? new Date(
                  Number(object.items.data[0].current_period_end) * 1000,
                ).toISOString()
              : null,
            updated_at: new Date().toISOString(),
          })
          .eq("stripe_subscription_id", String(object.id))
          .select("id")
          .maybeSingle();
        if (!packageSubscription)
          await db
            .from("recurring_series")
            .update({ status, updated_at: new Date().toISOString() })
            .eq("stripe_subscription_id", String(object.id));
      }
      return await done();
    }
    if (event.type === "setup_intent.succeeded") {
      const object = event.data.object;
      const customerId =
          typeof object.customer === "string"
            ? object.customer
            : object.customer?.id,
        paymentMethodId =
          typeof object.payment_method === "string"
            ? object.payment_method
            : object.payment_method?.id;
      if (customerId && paymentMethodId) {
        const method = await stripe.paymentMethods.retrieve(paymentMethodId),
          card = method.card,
          summary = card
            ? {
                label: `${card.brand.toUpperCase()} ending in ${card.last4}`,
                brand: card.brand,
                last4: card.last4,
                expires: `${card.exp_month}/${card.exp_year}`,
              }
            : { label: "Payment method saved" };
        const { error: updateError } = await db
          .from("students")
          .update({
            payment_method_summary: summary,
            updated_at: new Date().toISOString(),
          })
          .eq("stripe_customer_id", customerId);
        if (updateError) throw updateError;
      }
      return await done();
    }
    if (event.type === "customer.subscription.deleted") {
      const object = event.data.object;
      const subscriptionId = String(object.id);
      const { data: packageSubscription } = await db
        .from("package_subscriptions")
        .update({ status: "cancelled", updated_at: new Date().toISOString() })
        .eq("stripe_subscription_id", subscriptionId)
        .select("id")
        .maybeSingle();
      if (packageSubscription) return await done({ packageSubscription: true });
      const { data: linked } = await db
        .from("bookings")
        .select("id,payment_policy,installments_paid,installment_count")
        .eq("stripe_subscription_id", subscriptionId)
        .maybeSingle();
      const installmentsComplete = Boolean(
        linked?.payment_policy === "installments" &&
        linked.installment_count &&
        linked.installments_paid >= linked.installment_count,
      );
      const cutoffSeconds = Number(
        object.ended_at ||
          object.cancel_at ||
          object.items?.data?.[0]?.current_period_end ||
          Math.floor(Date.now() / 1000),
      );
      const { data: termination, error: terminationError } = await db.rpc(
        "finalize_subscription_termination",
        {
          subscription_id: subscriptionId,
          cutoff: new Date(cutoffSeconds * 1000).toISOString(),
          installments_complete: installmentsComplete,
        },
      );
      if (terminationError) throw terminationError;
      for (const lessonId of Array.isArray(termination?.lessonIds)
        ? termination.lessonIds
        : [])
        await queueLessonChangeEmails(db, lessonId, "cancelled", id);
      return await done({ installmentsComplete });
    }
    if (
      event.type === "checkout.session.async_payment_failed" &&
      event.data.object.metadata?.studio_invoice_id
    ) {
      const object = event.data.object;
      const released = await db.rpc("release_studio_invoice_checkout", {
        p_invoice: object.metadata!.studio_invoice_id,
        p_key: object.metadata!.invoice_checkout_key,
      });
      if (released.error) throw released.error;
      return await done({ invoicePaymentFailed: true });
    }
    if (event.type === "checkout.session.expired") {
      const object = event.data.object;
      if (object.metadata?.studio_invoice_id) {
        const released = await db.rpc("release_studio_invoice_checkout", {
          p_invoice: object.metadata.studio_invoice_id,
          p_key: object.metadata.invoice_checkout_key,
        });
        if (released.error) throw released.error;
        return await done({ invoicePaymentExpired: true });
      }
      if (object.metadata?.package_gift_id) {
        await db
          .from("package_gifts")
          .update({ status: "expired", updated_at: new Date().toISOString() })
          .eq("id", object.metadata.package_gift_id)
          .eq("status", "pending_payment");
        return await done({ packageGift: true });
      }
      if (object.metadata?.package_id) {
        const packageId = String(object.metadata.package_id),
          packageSubscriptionId = String(
            object.metadata.package_subscription_id || "",
          );
        if (packageSubscriptionId)
          await db
            .from("package_subscriptions")
            .delete()
            .eq("id", packageSubscriptionId)
            .eq("status", "pending");
        const { count } = await db
          .from("package_credit_entries")
          .select("id", { count: "exact", head: true })
          .eq("package_id", packageId);
        if (!count) await db.from("packages").delete().eq("id", packageId);
        return await done({ packageCheckout: true });
      }
      const { data: expiredBooking } = await db
        .from("bookings")
        .select("id,hold_ids,status,discount_code_id")
        .eq("stripe_checkout_session_id", object.id)
        .maybeSingle();
      if (expiredBooking?.status !== "pending_payment") return await done();
      if (expiredBooking.hold_ids?.length)
        await db
          .from("booking_holds")
          .update({ status: "expired" })
          .in("id", expiredBooking.hold_ids);
      else
        await db
          .from("booking_holds")
          .update({ status: "expired" })
          .eq("checkout_session_id", object.id);
      await db
        .from("bookings")
        .update({
          status: "expired",
          payment_status: "failed",
          updated_at: new Date().toISOString(),
        })
        .eq("id", expiredBooking.id);
      if (expiredBooking.discount_code_id) {
        await db
          .from("discount_redemptions")
          .delete()
          .eq("booking_id", expiredBooking.id);
        await db.rpc("release_booking_discount", {
          target_code: expiredBooking.discount_code_id,
        });
      }
      return await done();
    }
    if (event.type === "charge.refunded" || event.type === "refund.updated") {
      let charge: Stripe.Charge | undefined;
      let refund: Stripe.Refund | undefined;
      if (event.type === "charge.refunded") {
        charge = event.data.object;
        refund =
          charge.refunds?.data?.find((item) => item.status === "succeeded") ??
          charge.refunds?.data?.[0];
      } else {
        refund = event.data.object;
      }
      const bookingId = refund?.metadata?.booking_id;
      const giftId =
        refund?.metadata?.package_gift_id || charge?.metadata?.package_gift_id;
      if (giftId && (!refund?.status || refund.status === "succeeded")) {
        const reversed = await db.rpc("refund_package_gift", {
          target_gift: giftId,
        });
        if (reversed.error) throw reversed.error;
        return await done({ packageGift: true });
      }
      if (
        refund &&
        bookingId &&
        (!refund.status || refund.status === "succeeded")
      ) {
        const { data: booking } = await db
          .from("bookings")
          .update({
            payment_status: "refunded",
            updated_at: new Date().toISOString(),
          })
          .eq("id", bookingId)
          .select("student_id,currency,reference")
          .maybeSingle();
        if (booking?.student_id)
          await db.from("payment_entries").upsert(
            {
              student_id: booking.student_id,
              kind: "refund",
              amount_minor: Number(
                refund.amount || charge?.amount_refunded || 0,
              ),
              currency: String(
                refund.currency || charge?.currency || booking.currency,
              ).toUpperCase(),
              external_reference: refund.id,
              reason: `Stripe refund ${booking.reference}`,
            },
            { onConflict: "external_reference", ignoreDuplicates: true },
          );
      }
      return await done();
    }
    return await done({ ignored: event.type });
  } catch (error) {
    if (eventId) {
      try {
        await serviceClient()
          .from("webhook_events")
          .update({
            status: "failed",
            error: String(error),
            processed_at: new Date().toISOString(),
          })
          .eq("id", eventId);
      } catch {
        /* preserve original error */
      }
    }
    return apiError(error, id);
  }
};

export const config: Config = { path: "/api/v2/stripe-webhook" };
