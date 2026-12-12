import { createHash } from "node:crypto";
import Stripe from "stripe";
import { z } from "zod";
import { json } from "../_shared/http";
import {
  derivePackageValues,
  quotePackageDefinition,
} from "../_shared/package-pricing";
import {
  packageStripePrice,
  assertPackageQuote,
} from "../_shared/package-stripe-price";
import { serviceClient } from "../_shared/supabase";
import { portalOrigin } from "../_shared/portal-url";
import { trainingCheckout } from "../_shared/training-checkout";
import type { V2CommandContext } from "./types";

export async function handleFinanceCommands(
  ctx: V2CommandContext,
): Promise<Response | null> {
  const { audit, db, domain, input, request, requireCoach } = ctx;
  const coachActor = async () => {
    const { data, error } = await db.auth.getUser();
    if (error || !data.user) throw new Error("FORBIDDEN");
    return data.user.id;
  };
  if (domain === "packages" && input.command === "prepare_contextual_option") {
    const studioId = await requireCoach();
    const { studentId, ...value } = z
      .object({
        studentId: z.uuid(),
        id: z.uuid(),
        name: z.string().trim().min(1).max(150),
        serviceId: z.uuid(),
        quantity: z.number().int().min(1).max(100),
        amountMinor: z.number().int().min(0).max(100000000),
        expirationDays: z.number().int().positive().nullable(),
        deliveryFormat: z.enum(["google_meet", "in_person"]),
        saveTemplate: z.boolean(),
      })
      .parse(input.payload);
    const result = await serviceClient().rpc(
      "create_contextual_package_option",
      {
        p_student: studentId,
        p_studio: studioId,
        p_actor: await coachActor(),
        p_value: value,
      },
    );
    if (result.error) throw result.error;
    return json({ resource: result.data, queuedSideEffects: [] });
  }
  if (
    domain === "packages" &&
    ["review_extension", "extend_expiration"].includes(input.command)
  ) {
    const studio = await requireCoach();
    const value = z
      .object({
        studentId: z.uuid(),
        packageId: z.uuid(),
        proposed: z.iso.datetime({ offset: true }),
        reviewKey: z.string().length(32).optional(),
        reason: z.string().trim().min(3).max(500).optional(),
      })
      .parse(input.payload);
    const student = await db
      .from("students")
      .select("id")
      .eq("id", value.studentId)
      .eq("studio_id", studio)
      .is("deleted_at", null)
      .maybeSingle();
    if (student.error || !student.data) throw new Error("FORBIDDEN");
    const args = {
      p_student: value.studentId,
      p_package: value.packageId,
      p_actor: await coachActor(),
      p_proposed: value.proposed,
    };
    const service = serviceClient();
    if (
      input.command === "extend_expiration" &&
      (!value.reviewKey || !value.reason)
    )
      throw new Error(
        "VALIDATION_FAILED: Review the extension and enter a reason.",
      );
    const result =
      input.command === "review_extension"
        ? await service.rpc("review_package_expiration_extension", args)
        : await service.rpc("extend_package_expiration", {
            ...args,
            p_review: value.reviewKey!,
            p_reason: value.reason!,
            p_key: "package-extension:" + input.idempotencyKey,
          });
    if (result.error) throw result.error;
    return json({ resource: result.data, queuedSideEffects: [] });
  }

  const canManagePackagePayment = async (
    actor: string,
    studentId: string,
    studioId: string,
  ) => {
    const coach = await db.rpc("is_studio_coach", { target_studio: studioId });
    if (coach.error) throw coach.error;
    if (coach.data) return true;
    const payers = await trainingCheckout<{ studentIds: string[] }>("payers", {
      actor,
      studentIds: [studentId],
    });
    return payers.studentIds.includes(studentId);
  };

  const claimPackagePurchase = async (args: Record<string, unknown>) => {
    const result = await serviceClient().rpc("claim_package_purchase", args);
    if (result.error) throw result.error;
    return result.data;
  };

  if (domain === "finance" && input.command === "package_offer_quotes") {
    const { studentId, definitionIds } = z
      .object({
        studentId: z.uuid(),
        definitionIds: z.array(z.uuid()).min(1).max(50),
      })
      .parse(input.payload);
    const [{ data: auth }, { data: student }, access] = await Promise.all([
      db.auth.getUser(),
      db
        .from("students")
        .select("studio_id")
        .eq("id", studentId)
        .is("deleted_at", null)
        .maybeSingle(),
      db.rpc("can_view_student_finance", { target_student: studentId }),
    ]);
    if (
      !auth.user ||
      !student ||
      access.error ||
      !access.data ||
      !(await canManagePackagePayment(
        auth.user.id,
        studentId,
        student.studio_id,
      ))
    )
      throw new Error("FORBIDDEN");
    const { data: definitions, error } = await db
      .from("package_definitions")
      .select("*,package_billing_options!inner(id)")
      .in("id", [...new Set(definitionIds)])
      .eq("studio_id", student.studio_id)
      .eq("active", true)
      .eq("visibility", "public")
      .eq("direct_purchase", true)
      .eq("pricing_status", "current")
      .eq("package_billing_options.active", true)
      .not("package_billing_options.stripe_price_id", "is", null);
    if (error) throw error;
    const service = serviceClient();
    const quotes = await Promise.allSettled(
      definitions.map(async (definition) => {
        const quote = await quotePackageDefinition(
          service,
          definition,
          studentId,
        );
        return {
          id: definition.id,
          priceMinor: quote.price_minor,
          currency: quote.currency,
          discountMinor: quote.discount_minor,
        };
      }),
    );
    return json({
      resource: quotes.flatMap((quote) =>
        quote.status === "fulfilled" ? [quote.value] : [],
      ),
    });
  }

  const resumePackageCheckout = async (
    stripe: Stripe,
    attempt: {
      id: string;
      session_id: string | null;
      status: string;
      stripe_price_id: string;
      stripe_customer_id: string | null;
      package_id: string;
      student_id: string;
      definition_id: string | null;
      created_at: string;
      provider_expires_at: number;
      return_url: string;
    },
  ) => {
    let session: Stripe.Checkout.Session | undefined;
    let status = attempt.status;
    if (status === "awaiting_payment") {
      if (attempt.session_id) {
        session = await stripe.checkout.sessions.retrieve(attempt.session_id);
      } else if (
        attempt.provider_expires_at <=
        Math.floor(Date.now() / 1000) + 1800
      ) {
        const reconciliationRequired = () =>
          new Error(
            "VERSION_CONFLICT: This Checkout needs payment reconciliation before another attempt.",
          );
        // Wait until even an unbound session would have expired. Allow five
        // minutes for clock differences across the recorded provider window.
        const providerGraceSeconds = 300;
        const createdAt = Math.floor(Date.parse(attempt.created_at) / 1000);
        const searchEnd = attempt.provider_expires_at + providerGraceSeconds;
        if (
          !Number.isFinite(createdAt) ||
          createdAt > attempt.provider_expires_at ||
          searchEnd > Math.floor(Date.now() / 1000)
        )
          throw reconciliationRequired();

        const sessions = await stripe.checkout.sessions
          .list({
            created: {
              gte: createdAt - providerGraceSeconds,
              lte: searchEnd,
            },
            limit: 100,
          })
          .autoPagingToArray({ limit: 201 });
        // A partial listing cannot prove that a provider session is absent.
        if (sessions.length > 200) throw reconciliationRequired();
        const matching = sessions.filter(
          (item) =>
            item.metadata?.package_purchase_attempt_id === attempt.id ||
            item.client_reference_id ===
              `${attempt.student_id}:${attempt.package_id}`,
        );
        if (matching.length > 1) throw reconciliationRequired();
        [session] = matching;
        if (session) {
          if (
            session.metadata?.package_purchase_attempt_id !== attempt.id ||
            (session.status !== "complete" &&
              (session.status !== "expired" ||
                session.payment_status !== "unpaid"))
          )
            throw reconciliationRequired();
        } else {
          // Compare with the original claim so a webhook or a concurrent
          // reconciliation can win. A new purchase requires a new review.
          const expired = await serviceClient()
            .from("package_purchase_attempts")
            .update({ status: "expired", updated_at: new Date().toISOString() })
            .eq("id", attempt.id)
            .eq("status", "awaiting_payment")
            .eq("provider_expires_at", attempt.provider_expires_at)
            .is("session_id", null)
            .select("id")
            .maybeSingle();
          if (expired.error) throw expired.error;
          if (!expired.data) throw reconciliationRequired();
          status = "expired";
        }
      } else {
        session = await stripe.checkout.sessions.create(
          {
            mode: "payment",
            expires_at: attempt.provider_expires_at,
            line_items: [{ price: attempt.stripe_price_id, quantity: 1 }],
            client_reference_id: `${attempt.student_id}:${attempt.package_id}`,
            success_url: `${attempt.return_url}&checkout=processing`,
            cancel_url: `${attempt.return_url}&checkout=cancelled`,
            ...(attempt.stripe_customer_id
              ? { customer: attempt.stripe_customer_id }
              : {}),
            metadata: {
              billing_kind: "package_purchase",
              package_purchase_attempt_id: attempt.id,
              student_id: attempt.student_id,
              package_id: attempt.package_id,
              package_definition_id: attempt.definition_id ?? "",
            },
          },
          { idempotencyKey: `package-purchase:${attempt.id}` },
        );
        const bound = await serviceClient()
          .from("package_purchase_attempts")
          .update({ session_id: session.id })
          .eq("id", attempt.id)
          .or(`session_id.is.null,session_id.eq.${session.id}`)
          .select("id")
          .maybeSingle();
        if (bound.error) throw bound.error;
        if (!bound.data)
          throw new Error("VERSION_CONFLICT: Checkout session changed.");
      }
      if (session && session.status !== "open") {
        const reconciled = await serviceClient().rpc(
          "record_package_purchase_event",
          {
            p_attempt: attempt.id,
            p_session: session.id,
            p_event:
              session.status === "expired"
                ? "checkout.session.expired"
                : "checkout.session.completed",
            p_object: session,
          },
        );
        if (reconciled.error) throw reconciled.error;
        status = reconciled.data;
      }
    }
    return json({
      resource: {
        id: session?.id ?? attempt.session_id,
        status,
        url: session?.status === "open" ? session.url : null,
      },
      recommendations: [],
      auditEventId: null,
      queuedSideEffects: ["stripe_webhook"],
    });
  };

  if (
    domain === "credits" &&
    [
      "set_total",
      "set_auto",
      "reconcile",
      "apply_upcoming",
      "preview_paid_package_recovery",
      "apply_paid_package_recovery",
      "package_review",
      "package_correct",
      "case_decide",
      "sharing_options",
      "set_sharing",
    ].includes(input.command)
  ) {
    const studioId = await requireCoach();
    const studentId = String(input.payload.studentId || "");
    const student = await db
      .from("students")
      .select("id")
      .eq("id", studentId)
      .eq("studio_id", studioId)
      .is("deleted_at", null)
      .single();
    if (student.error || !student.data) throw new Error("FORBIDDEN");
    const service = serviceClient();
    if (
      input.command === "set_total" &&
      (!Number.isInteger(input.payload.total) ||
        Number(input.payload.total) < 0 ||
        String(input.payload.reason || "").trim().length < 3)
    )
      throw new Error("VALIDATION_FAILED");
    if (
      input.command === "set_auto" &&
      typeof input.payload.enabled !== "boolean"
    )
      throw new Error("VALIDATION_FAILED");
    if (input.command === "reconcile") {
      const result = await service.rpc(
        "reconcile_student_credit_reservations",
        {
          p_student: studentId,
          p_version: input.expectedVersion,
        },
      );
      if (result.error) throw result.error;
      await audit(
        studioId,
        "student",
        studentId,
        "credits.reconcile",
        null,
        result.data,
      );
      return json({ resource: result.data });
    }
    const result = await service.rpc("command_student_credit_settings", {
      p_student: studentId,
      p_command: input.command,
      p_value: input.payload,
      p_version: input.expectedVersion,
      p_key: input.idempotencyKey,
      p_actor: await coachActor(),
    });
    if (result.error) throw result.error;
    return json({
      resource: result.data,
      auditEventId: result.data.auditEventId,
    });
  }

  if (domain === "packages" && input.command === "assign") {
    const studioId = await requireCoach(),
      definitionId = String(input.payload.definitionId || ""),
      studentId = String(input.payload.studentId || ""),
      service = serviceClient();
    const [
      { data: definition, error: definitionError },
      { data: student, error: studentError },
    ] = await Promise.all([
      db
        .from("package_definitions")
        .select("*")
        .eq("id", definitionId)
        .eq("studio_id", studioId)
        .eq("active", true)
        .single(),
      db
        .from("students")
        .select("id")
        .eq("id", studentId)
        .eq("studio_id", studioId)
        .single(),
    ]);
    if (definitionError || studentError || !definition || !student)
      throw new Error(
        "VALIDATION_FAILED: Choose an active package and studio student.",
      );
    const quote = await quotePackageDefinition(service, definition, student.id);
    assertPackageQuote(quote, input.payload);
    const courtesy = input.payload.courtesy === true;
    const reason = String(input.payload.reason || "").trim();
    if (courtesy && reason.length < 3)
      throw new Error(
        "VALIDATION_FAILED: Enter a reason for the courtesy grant.",
      );
    let stripePriceId = courtesy ? null : definition.stripe_price_id;
    if (stripePriceId) {
      const key = Netlify.env.get("STRIPE_SECRET_KEY");
      if (!key) throw new Error("Stripe is not configured.");
      stripePriceId = await packageStripePrice(
        new Stripe(key, { apiVersion: "2026-07-29.dahlia" }),
        stripePriceId,
        quote,
        input.idempotencyKey,
      );
    }
    const assigned = await service.rpc("command_grant_student_credits", {
      p_student: student.id,
      p_actor: await coachActor(),
      p_key: `coach-package:${input.idempotencyKey}`,
      p_value: {
        quantity: definition.session_count,
        kind: "adjustment",
        reason: reason || "Coach assigned package",
        package: {
          definitionId: definition.id,
          name: definition.name,
          priceMinor: courtesy ? 0 : quote.price_minor,
          currency: quote.currency,
          stripePriceId,
        },
      },
    });
    if (assigned.error) throw assigned.error;
    const { package: pkg, coverage, auditEventId } = assigned.data;
    return json({
      resource: {
        ...pkg,
        coverage,
        applied: coverage.applied,
        alreadyCovered: coverage.alreadyCovered,
        skipped: coverage.skipped,
        failed: coverage.failed,
        autoApplyPending: coverage.autoApplyPending,
      },
      recommendations: [],
      auditEventId,
      queuedSideEffects: coverage.applied
        ? [`credits_applied:${coverage.applied}`]
        : [],
    });
  }

  if (
    domain === "packages" &&
    ["create", "update", "recalculate", "bulk_create"].includes(input.command)
  ) {
    const studioId = await requireCoach();
    const service = serviceClient();
    const createOne = async (
      payload: Record<string, any>,
      existingId?: string,
      existingVersion = 0,
    ) => {
      const { values } = await derivePackageValues(
        service,
        studioId,
        payload,
        payload.studentId ? String(payload.studentId) : undefined,
      );
      const renewalModes = [
        ...new Set(
          (Array.isArray(payload.renewalModes)
            ? payload.renewalModes
            : ["one_time"]
          )
            .filter((mode) =>
              [
                "one_time",
                "weekly",
                "biweekly",
                "monthly",
                "balance_threshold",
              ].includes(String(mode)),
            )
            .map(String),
        ),
      ];
      if (!renewalModes.length) renewalModes.push("one_time");
      let before: any = null;
      if (existingId) {
        const read = await service
          .from("package_definitions")
          .select("*")
          .eq("id", existingId)
          .eq("studio_id", studioId)
          .single();
        if (read.error || !read.data) throw new Error("FORBIDDEN");
        before = read.data;
        if (before.version !== existingVersion)
          throw new Error(`VERSION_CONFLICT:${existingVersion}`);
      }
      const catalogUpdate = payload.preserveLegacyRenewals === true;
      if (catalogUpdate && before?.recurring_eligible)
        values.recurring_eligible = true;
      const archiveOnly = Boolean(catalogUpdate && before && !values.active);
      const requiresStripe =
        !archiveOnly &&
        (Boolean(values.direct_purchase) ||
          renewalModes.some((mode) => mode !== "one_time"));
      const definitionId = existingId || crypto.randomUUID();
      const saveValues = {
        ...values,
        pricing_status: archiveOnly
          ? before.pricing_status
          : requiresStripe
            ? "syncing"
            : "current",
      } as Record<string, unknown>;
      const save = existingId
        ? service
            .from("package_definitions")
            .update({
              ...saveValues,
              version: existingVersion + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", existingId)
            .eq("version", existingVersion)
        : service
            .from("package_definitions")
            .insert({ id: definitionId, ...saveValues });
      const { data: definition, error: saveError } = await save
        .select()
        .maybeSingle();
      if (saveError) throw saveError;
      if (!definition) throw new Error(`VERSION_CONFLICT:${existingVersion}`);
      if (archiveOnly) return { before, definition };
      let oneTimePriceId: string | null = null;
      try {
        let productId: string | undefined;
        if (requiresStripe) {
          const stripeKey = Netlify.env.get("STRIPE_SECRET_KEY");
          if (!stripeKey) throw new Error("Stripe is not configured.");
          const stripe = new Stripe(stripeKey, {
            apiVersion: "2026-07-29.dahlia",
          });
          if (before?.stripe_price_id) {
            try {
              const old = await stripe.prices.retrieve(before.stripe_price_id);
              productId =
                typeof old.product === "string" ? old.product : old.product?.id;
            } catch {
              /* create a replacement product */
            }
          }
          if (!productId) {
            const product = await stripe.products.create({
              name: String(values.name),
              description: String(values.description) || undefined,
              metadata: {
                studio_id: studioId,
                package_definition_id: definitionId,
                kind: "lesson_package",
              },
            });
            productId = product.id;
          } else
            await stripe.products.update(productId, {
              name: String(values.name),
              description: String(values.description) || undefined,
            });
          if (!catalogUpdate) {
            const retired = await service
              .from("package_billing_options")
              .update({ active: false, updated_at: new Date().toISOString() })
              .eq("definition_id", definitionId);
            if (retired.error) throw retired.error;
          }
          for (const mode of renewalModes) {
            const recurring =
              mode === "weekly"
                ? { interval: "week" as const, interval_count: 1 }
                : mode === "biweekly"
                  ? { interval: "week" as const, interval_count: 2 }
                  : mode === "monthly"
                    ? { interval: "month" as const, interval_count: 1 }
                    : undefined;
            const price = await stripe.prices.create({
              product: productId,
              unit_amount: Number(values.price_minor),
              currency: String(values.currency).toLowerCase(),
              ...(recurring ? { recurring } : {}),
              metadata: {
                studio_id: studioId,
                package_definition_id: definitionId,
                billing_kind: "package_subscription",
                renewal_mode: mode,
                session_count: String(values.session_count),
              },
            });
            if (mode === "one_time") oneTimePriceId = price.id;
            const synced = await service.from("package_billing_options").upsert(
              {
                studio_id: studioId,
                definition_id: definitionId,
                renewal_mode: mode,
                balance_threshold:
                  mode === "balance_threshold"
                    ? Math.max(0, Number(payload.balanceThreshold ?? 1))
                    : null,
                stripe_price_id: price.id,
                active: true,
                updated_at: new Date().toISOString(),
              },
              { onConflict: "definition_id,renewal_mode" },
            );
            if (synced.error) throw synced.error;
          }
        } else {
          const synced = await service.from("package_billing_options").upsert(
            {
              studio_id: studioId,
              definition_id: definitionId,
              renewal_mode: "one_time",
              stripe_price_id: null,
              active: true,
              updated_at: new Date().toISOString(),
            },
            { onConflict: "definition_id,renewal_mode" },
          );
          if (synced.error) throw synced.error;
        }
        const { data: current, error: currentError } = await service
          .from("package_definitions")
          .update({
            stripe_price_id: oneTimePriceId,
            pricing_status: "current",
            updated_at: new Date().toISOString(),
          })
          .eq("id", definitionId)
          .select()
          .single();
        if (currentError) throw currentError;
        return { before, definition: current };
      } catch (error) {
        await service
          .from("package_definitions")
          .update({
            pricing_status: "failed",
            updated_at: new Date().toISOString(),
          })
          .eq("id", definitionId);
        throw error;
      }
    };
    if (input.command === "bulk_create") {
      const payload = input.payload as Record<string, any>;
      const serviceIds = Array.isArray(payload.serviceIds)
        ? payload.serviceIds.map(String)
        : [];
      const sessionCounts = Array.isArray(payload.sessionCounts)
        ? payload.sessionCounts.map(Number)
        : [];
      const deliveryFormats = Array.isArray(payload.deliveryFormats)
        ? payload.deliveryFormats.map(String)
        : ["google_meet"];
      const combinations = serviceIds.flatMap((pricingServiceId) =>
        sessionCounts.flatMap((sessionCount) =>
          deliveryFormats.map((deliveryFormat) => ({
            ...payload,
            pricingServiceId,
            sessionCount,
            deliveryFormat,
          })),
        ),
      );
      if (!combinations.length || combinations.length > 36)
        throw new Error(
          "VALIDATION_FAILED: Create between 1 and 36 package combinations at a time.",
        );
      const created = [];
      for (const combination of combinations)
        created.push((await createOne(combination)).definition);
      return json({
        resource: created,
        recommendations: [],
        auditEventId: await audit(
          studioId,
          "package_definition",
          studioId,
          "package_definition.bulk_created",
          null,
          { count: created.length },
        ),
        queuedSideEffects: created.some((item) => item.stripe_price_id)
          ? ["stripe_prices_created"]
          : [],
      });
    }
    const payload = input.payload as Record<string, any>;
    const existingId =
      input.command === "create" ? undefined : String(input.entityId || "");
    const result = await createOne(payload, existingId, input.expectedVersion);
    return json({
      resource: result.definition,
      recommendations: [],
      auditEventId: await audit(
        studioId,
        "package_definition",
        result.definition.id,
        `package_definition.${input.command}`,
        result.before,
        result.definition,
      ),
      queuedSideEffects: result.definition.stripe_price_id
        ? ["stripe_price_created"]
        : [],
    });
  }

  if (
    domain === "packages" &&
    input.command === "toggle_auto_apply" &&
    input.entityId
  ) {
    const { data: before, error: readError } = await db
      .from("packages")
      .select("*,students!inner(studio_id)")
      .eq("id", input.entityId)
      .single();
    if (readError || !before) throw new Error("FORBIDDEN");
    throw new Error(
      "VALIDATION_FAILED: Review automatic credit use in the student’s payment workspace.",
    );
  }

  if (domain === "credits" && input.command === "grant") {
    const studioId = await requireCoach(),
      studentId = String(input.payload.studentId || ""),
      quantity = Number(input.payload.quantity || 0),
      reason = String(input.payload.reason || "Coach credit adjustment").trim();
    if (
      !studentId ||
      !Number.isInteger(quantity) ||
      quantity === 0 ||
      Math.abs(quantity) > 100 ||
      reason.length < 3
    )
      throw new Error(
        "VALIDATION_FAILED: Enter a student, a non-zero credit quantity, and a reason.",
      );
    const service = serviceClient(),
      { data: student, error: studentError } = await service
        .from("students")
        .select("id")
        .eq("id", studentId)
        .eq("studio_id", studioId)
        .single();
    if (studentError || !student) throw new Error("FORBIDDEN");
    const granted = await service.rpc("command_grant_student_credits", {
      p_student: studentId,
      p_actor: await coachActor(),
      p_key: `coach-credit:${input.idempotencyKey}`,
      p_value: {
        quantity,
        kind: "adjustment",
        reason,
        lessonId: String(input.payload.lessonId || "") || null,
      },
    });
    if (granted.error) throw granted.error;
    return json({
      resource: { ...granted.data.entry, coverage: granted.data.coverage },
      recommendations: [],
      auditEventId: granted.data.auditEventId,
      queuedSideEffects: [],
    });
  }

  if (
    domain === "credits" &&
    input.command === "use_for_lesson" &&
    input.entityId
  ) {
    const studioId = await requireCoach(),
      service = serviceClient();
    const { data: lesson, error: lessonError } = await service
      .from("lessons")
      .select("*")
      .eq("id", input.entityId)
      .eq("studio_id", studioId)
      .single();
    if (lessonError || !lesson || !lesson.student_id)
      throw new Error("FORBIDDEN");
    if (["cancelled", "late_cancelled"].includes(lesson.status))
      throw new Error(
        "INVALID_TRANSITION: A cancelled lesson cannot use a credit.",
      );
    const requestedPackage = String(input.payload.packageId || "");
    const { data: applied, error: applyError } = await service.rpc(
      "command_apply_lesson_credit",
      {
        target_lesson: lesson.id,
        requested_package: requestedPackage || null,
        entry_reason: String(
          input.payload.reason || `Credit used for ${lesson.topic}`,
        ),
        entry_idempotency_key: `lesson-credit:${lesson.id}`,
      },
    );
    if (applyError) throw applyError;
    const entry = applied.entry;
    return json({
      resource: { ...entry, creditCoverage: applied.creditCoverage },
      recommendations: [],
      auditEventId: await audit(
        studioId,
        "lesson",
        lesson.id,
        "lesson.paid_by_credit",
        lesson,
        { package_id: entry.package_id, credit_entry_id: entry.id },
      ),
      queuedSideEffects: [],
    });
  }

  if (
    domain === "discounts" &&
    ["create", "update", "archive"].includes(input.command)
  ) {
    const studioId = await requireCoach(),
      service = serviceClient(),
      payload = input.payload as Record<string, any>;
    let before: any = null;
    if (input.command !== "create") {
      const read = await service
        .from("discount_codes")
        .select("*")
        .eq("id", input.entityId)
        .eq("studio_id", studioId)
        .single();
      if (read.error || !read.data) throw new Error("FORBIDDEN");
      before = read.data;
      if (before.version !== input.expectedVersion)
        throw new Error(`VERSION_CONFLICT:${input.expectedVersion}`);
    }
    if (input.command === "archive") {
      const updated = await service
        .from("discount_codes")
        .update({
          active: false,
          version: before.version + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", before.id)
        .eq("version", before.version)
        .select()
        .single();
      if (updated.error) throw updated.error;
      return json({
        resource: updated.data,
        recommendations: [],
        auditEventId: await audit(
          studioId,
          "discount_code",
          before.id,
          "discount_code.archived",
          before,
          updated.data,
        ),
        queuedSideEffects: [],
      });
    }
    const code = String(payload.code || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, "");
    const discountType = payload.discountType === "fixed" ? "fixed" : "percent",
      amount = Number(payload.amount || 0);
    if (
      code.length < 3 ||
      amount <= 0 ||
      (discountType === "percent" && amount > 100)
    )
      throw new Error(
        "VALIDATION_FAILED: Use a 3+ character code and a valid discount amount.",
      );
    const values = {
      studio_id: studioId,
      code,
      description: String(payload.description || ""),
      discount_type: discountType,
      amount,
      currency: String(payload.currency || "USD").toUpperCase(),
      service_ids: Array.isArray(payload.serviceIds) ? payload.serviceIds : [],
      active: payload.active !== false,
      starts_at: payload.startsAt || null,
      ends_at: payload.endsAt || null,
      max_redemptions: payload.maxRedemptions
        ? Number(payload.maxRedemptions)
        : null,
    };
    const result =
      input.command === "create"
        ? await service.from("discount_codes").insert(values).select().single()
        : await service
            .from("discount_codes")
            .update({
              ...values,
              version: before.version + 1,
              updated_at: new Date().toISOString(),
            })
            .eq("id", before.id)
            .eq("version", before.version)
            .select()
            .single();
    if (result.error) throw result.error;
    return json({
      resource: result.data,
      recommendations: [],
      auditEventId: await audit(
        studioId,
        "discount_code",
        result.data.id,
        `discount_code.${input.command}d`,
        before,
        result.data,
      ),
      queuedSideEffects: [],
    });
  }

  if (
    domain === "finance" &&
    input.command === "cancel_package_subscription" &&
    input.entityId
  ) {
    const service = serviceClient();
    const [{ data: authData }, { data: before, error: subscriptionError }] =
      await Promise.all([
        db.auth.getUser(),
        service
          .from("package_subscriptions")
          .select("*")
          .eq("id", input.entityId)
          .single(),
      ]);
    if (!authData.user || subscriptionError || !before)
      throw new Error("FORBIDDEN");
    if (
      !(await canManagePackagePayment(
        authData.user.id,
        before.student_id,
        before.studio_id,
      ))
    )
      throw new Error("FORBIDDEN");
    if (
      input.expectedVersion != null &&
      Number(input.expectedVersion) !== Number(before.version)
    )
      throw new Error("VERSION_CONFLICT:" + input.expectedVersion);

    let nextStatus = "cancelled";
    if (
      before.renewal_mode !== "balance_threshold" &&
      before.stripe_subscription_id
    ) {
      const stripeKey = Netlify.env.get("STRIPE_SECRET_KEY");
      if (!stripeKey) throw new Error("Stripe is not configured.");
      const stripe = new Stripe(stripeKey, {
        apiVersion: "2026-07-29.dahlia",
      });
      await stripe.subscriptions.update(before.stripe_subscription_id, {
        cancel_at_period_end: true,
      });
      nextStatus = "cancel_at_period_end";
    }

    const { data, error } = await service
      .from("package_subscriptions")
      .update({
        status: nextStatus,
        renewal_in_flight: false,
        renewal_attempt_key: null,
        renewal_claimed_at: null,
        next_billing_at:
          nextStatus === "cancel_at_period_end" ? before.next_billing_at : null,
        version: Number(before.version) + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", before.id)
      .eq("version", before.version)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error(`VERSION_CONFLICT:${input.expectedVersion}`);
    return json({
      resource: data,
      recommendations: [],
      auditEventId: await audit(
        before.studio_id,
        "package_subscription",
        before.id,
        nextStatus === "cancel_at_period_end"
          ? "package_subscription.cancel_scheduled"
          : "package_subscription.cancelled",
        before,
        data,
      ),
      queuedSideEffects:
        nextStatus === "cancel_at_period_end"
          ? ["stripe_subscription_updated"]
          : [],
    });
  }

  if (domain === "finance" && input.command === "checkout_definition") {
    const definitionId = String(input.payload.packageDefinitionId || "");
    const requestedMode = String(input.payload.renewalMode || "one_time");
    const selectedStudent =
      typeof input.payload.studentId === "string"
        ? input.payload.studentId
        : undefined;
    const studentQuery = db
      .from("students")
      .select("id,studio_id,stripe_customer_id");
    if (selectedStudent) {
      const access = await db.rpc("can_view_student_finance", {
        target_student: selectedStudent,
      });
      if (access.error || !access.data) throw new Error("FORBIDDEN");
    }
    const { data: student, error: studentError } = await (
      selectedStudent
        ? studentQuery.eq("id", selectedStudent)
        : studentQuery.limit(1)
    )
      .is("deleted_at", null)
      .single();
    const { data: authData, error: actorError } = await db.auth.getUser();
    if (
      studentError ||
      !student ||
      actorError ||
      !authData.user ||
      !(await canManagePackagePayment(
        authData.user.id,
        student.id,
        student.studio_id,
      ))
    )
      throw new Error("FORBIDDEN");
    const stripeKey = Netlify.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("Stripe is not configured.");
    const stripe = new Stripe(stripeKey, { apiVersion: "2026-07-29.dahlia" });
    const oneTime = requestedMode === "one_time";
    const returnParams = new URLSearchParams({ student: student.id });
    const lessonId = input.payload.lessonId;
    if (typeof lessonId === "string" && /^[a-f0-9-]{36}$/i.test(lessonId)) {
      returnParams.set("pay", "lesson");
      returnParams.set("lesson", lessonId);
    }
    const origin = portalOrigin(ctx.context);
    const claim = {
      p_actor: authData.user.id,
      p_student: student.id,
      p_definition: definitionId,
      p_package: null,
      p_version: null,
      p_key: input.idempotencyKey,
      p_quote: null,
      p_price: null,
      p_return_url: `${origin}/portal/payments?${returnParams}`,
    };
    if (oneTime) {
      const existing = await claimPackagePurchase(claim);
      if (existing) return resumePackageCheckout(stripe, existing);
    }
    const [
      { data: definition, error: definitionError },
      { data: billingOption, error: optionError },
    ] = await Promise.all([
      db
        .from("package_definitions")
        .select("*")
        .eq("id", definitionId)
        .eq("studio_id", student.studio_id)
        .eq("active", true)
        .eq("visibility", "public")
        .eq("direct_purchase", true)
        .eq("pricing_status", "current")
        .single(),
      db
        .from("package_billing_options")
        .select("*")
        .eq("definition_id", definitionId)
        .eq("renewal_mode", requestedMode)
        .eq("active", true)
        .maybeSingle(),
    ]);
    if (
      definitionError ||
      !definition ||
      optionError ||
      !billingOption?.stripe_price_id
    )
      throw new Error(
        "VALIDATION_FAILED: This package is not available for direct purchase.",
      );
    const service = serviceClient();
    const quote = await quotePackageDefinition(service, definition, student.id);
    assertPackageQuote(quote, input.payload);
    const checkoutKey = createHash("sha256")
      .update(
        JSON.stringify([
          authData.user.id,
          student.id,
          definition.id,
          input.idempotencyKey,
        ]),
      )
      .digest("hex");
    const stripePriceId = await packageStripePrice(
      stripe,
      billingOption.stripe_price_id,
      quote,
      `package-price:${checkoutKey}`,
    );
    if (oneTime) {
      const attempt = await claimPackagePurchase({
        ...claim,
        p_version: definition.version,
        p_quote: quote,
        p_price: stripePriceId,
      });
      return resumePackageCheckout(stripe, attempt);
    }
    const creditAccount = await db
      .from("student_credit_accounts")
      .select("auto_apply")
      .eq("student_id", student.id)
      .maybeSingle();
    if (creditAccount.error) throw creditAccount.error;
    const autoApply = creditAccount.data?.auto_apply === true;
    const { data: pkg, error: packageError } = await service
      .from("packages")
      .insert({
        student_id: student.id,
        definition_id: definition.id,
        name: definition.name,
        price_minor: quote.price_minor,
        currency: quote.currency,
        expires_at: definition.expiration_days
          ? new Date(
              Date.now() + Number(definition.expiration_days) * 86400000,
            ).toISOString()
          : null,
        stripe_price_id: stripePriceId,
        credit_quantity: definition.session_count,
        auto_apply: autoApply,
      })
      .select()
      .single();
    if (packageError || !pkg) throw packageError || new Error("NOT_FOUND");
    let packageSubscriptionId: string | undefined;
    try {
      const scheduled = ["weekly", "biweekly", "monthly"].includes(
        requestedMode,
      );
      if (requestedMode !== "one_time") {
        const { data: subscription, error: subscriptionError } = await service
          .from("package_subscriptions")
          .insert({
            studio_id: student.studio_id,
            student_id: student.id,
            definition_id: definition.id,
            billing_option_id: billingOption.id,
            package_id: pkg.id,
            stripe_customer_id: student.stripe_customer_id,
            renewal_mode: requestedMode,
            balance_threshold:
              requestedMode === "balance_threshold"
                ? Number(billingOption.balance_threshold ?? 1)
                : null,
            auto_apply: autoApply,
            status: "pending",
          })
          .select("id")
          .single();
        if (subscriptionError) throw subscriptionError;
        packageSubscriptionId = subscription.id;
      }
      const integrationBytes = crypto.getRandomValues(new Uint8Array(8));
      const integrationIdentifier = `coachd_pkg_${Array.from(integrationBytes, (value) => String.fromCharCode(97 + (value % 26))).join("")}`;
      const checkout = await stripe.checkout.sessions.create(
        {
          mode: scheduled ? "subscription" : "payment",
          integration_identifier: integrationIdentifier,
          line_items: [{ price: stripePriceId, quantity: 1 }],
          client_reference_id: `${student.id}:${pkg.id}`,
          success_url: `${origin}/portal/payments?${returnParams}&checkout=processing`,
          cancel_url: `${origin}/portal/payments?${returnParams}&checkout=cancelled`,
          ...(student.stripe_customer_id
            ? { customer: student.stripe_customer_id }
            : {}),
          ...(!scheduled && requestedMode === "balance_threshold"
            ? {
                payment_intent_data: {
                  setup_future_usage: "off_session" as const,
                },
              }
            : {}),
          ...(scheduled
            ? {
                subscription_data: {
                  metadata: {
                    billing_kind: "package_subscription",
                    package_subscription_id: packageSubscriptionId!,
                    package_definition_id: definition.id,
                    package_id: pkg.id,
                    student_id: student.id,
                  },
                },
              }
            : {}),
          metadata: {
            student_id: student.id,
            package_id: pkg.id,
            package_definition_id: definition.id,
            package_subscription_id: packageSubscriptionId || "",
            billing_kind: "package_subscription",
            renewal_mode: requestedMode,
            auto_apply: String(pkg.auto_apply),
            idempotency_key: input.idempotencyKey,
          },
        },
        { idempotencyKey: input.idempotencyKey },
      );
      return json({
        resource: { id: checkout.id, url: checkout.url },
        recommendations: [],
        auditEventId: null,
        queuedSideEffects: ["stripe_webhook"],
      });
    } catch (error) {
      if (packageSubscriptionId)
        await service
          .from("package_subscriptions")
          .delete()
          .eq("id", packageSubscriptionId);
      await service.from("packages").delete().eq("id", pkg.id);
      throw error;
    }
  }

  if (
    domain === "finance" &&
    input.command === "adjust_account_credit" &&
    input.entityId
  ) {
    const studioId = await requireCoach();
    const amountMinor = Math.round(Number(input.payload.amountMinor || 0));
    const reason = String(input.payload.reason || "").trim();
    if (
      !Number.isSafeInteger(amountMinor) ||
      amountMinor === 0 ||
      reason.length < 3
    )
      throw new Error(
        "VALIDATION_FAILED: Enter a non-zero amount and a reason.",
      );
    const service = serviceClient();
    const { data: student, error: studentError } = await service
      .from("students")
      .select("id")
      .eq("id", input.entityId)
      .eq("studio_id", studioId)
      .single();
    if (studentError || !student) throw new Error("FORBIDDEN");
    const reference = `account-credit:${student.id}:${crypto.randomUUID()}`;
    const { data, error } = await service
      .from("payment_entries")
      .insert({
        student_id: student.id,
        kind: amountMinor > 0 ? "refund" : "adjustment",
        amount_minor: Math.abs(amountMinor),
        currency: String(input.payload.currency || "USD").toUpperCase(),
        external_reference: reference,
        account_credit: true,
        reason,
      })
      .select()
      .single();
    if (error) throw error;
    return json({
      resource: data,
      recommendations: [],
      auditEventId: await audit(
        studioId,
        "student",
        student.id,
        "finance.account_credit_adjusted",
        null,
        { amountMinor, reason },
      ),
      queuedSideEffects: [],
    });
  }

  if (domain === "finance" && input.command === "checkout") {
    const packageId = String(input.payload.packageId || "");
    const { data: pkg, error: pkgError } = await db
      .from("packages")
      .select("id,student_id,name,stripe_price_id")
      .eq("id", packageId)
      .single();
    if (pkgError || !pkg?.stripe_price_id)
      throw new Error("VALIDATION_FAILED: Package price is not configured.");
    const { data: student, error: studentError } = await db
      .from("students")
      .select("id,studio_id")
      .eq("id", pkg.student_id)
      .is("deleted_at", null)
      .single();
    const { data: identity, error: identityError } = await db.auth.getUser();
    if (
      studentError ||
      !student ||
      identityError ||
      !identity.user ||
      !(await canManagePackagePayment(
        identity.user.id,
        student.id,
        student.studio_id,
      ))
    )
      throw new Error("FORBIDDEN");
    const stripeKey = Netlify.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("Stripe is not configured.");
    const stripe = new Stripe(stripeKey, { apiVersion: "2026-07-29.dahlia" });
    const url = new URL("/portal/payments", portalOrigin(ctx.context));
    url.searchParams.set("student", student.id);
    const attempt = await claimPackagePurchase({
      p_actor: identity.user.id,
      p_student: student.id,
      p_definition: null,
      p_package: pkg.id,
      p_version: null,
      p_key: input.idempotencyKey,
      p_quote: null,
      p_price: null,
      p_return_url: url.toString(),
    });
    return resumePackageCheckout(stripe, attempt);
  }

  return null;
}
