import { z } from "zod";
import type { V2CommandContext } from "./types";
import { AppError, json } from "../_shared/http";
import { serviceClient } from "../_shared/supabase";
import { checkOutboxEligibility } from "../_shared/outbox-eligibility";
import { compatibleRule } from "../_shared/outbox-queue";
import { emailDefaults, renderEmailTemplate } from "../_shared/email-templates";
import { portalActionUrl, portalOrigin } from "../_shared/portal-url";
import { emailDeliveryEnabled } from "../_shared/worker-controls";
import type { Tables } from "../../../src/types/database.generated";

const categorySettings = z
  .object({
    category: z.enum([
      "booking_confirmations",
      "booking_changes",
      "lesson_reminders",
      "published_feedback",
      "assignments",
    ]),
    enabled: z.boolean(),
  })
  .strict();
const actionInput = z
  .object({
    action: z.enum([
      "cancel",
      "hold",
      "resume",
      "retry",
      "send_now",
      "reschedule",
      "approve",
    ]),
    at: z.iso.datetime({ offset: true }).optional(),
  })
  .strict()
  .refine(({ action, at }) => (action === "reschedule") === Boolean(at), {
    message: "Choose a delivery date only when rescheduling.",
  });
const outboxVersion = z
  .object({ id: z.uuid(), version: z.number().int().positive() })
  .strict();

export async function handleOutboxManagement(ctx: V2CommandContext) {
  const { input, db } = ctx;
  if (
    ctx.domain !== "outbox" ||
    ![
      "delivery_action",
      "cancel_selected",
      "category_delivery",
      "regenerate_reminder",
    ].includes(input.command)
  )
    return null;
  const studio = await ctx.requireCoach();
  const auth = await db.auth.getUser();
  if (auth.error || !auth.data.user) throw AppError.forbidden();
  const client = serviceClient();
  if (input.command === "category_delivery") {
    const { category, enabled } = categorySettings.parse(input.payload);
    const changed = await client.rpc("set_studio_email_category", {
      p_studio: studio,
      p_actor: auth.data.user.id,
      p_category: category,
      p_enabled: enabled,
    });
    if (changed.error) throw changed.error;
    if (!changed.data) throw AppError.forbidden();
    return json({
      resource: { category, enabled },
      recommendations: [],
      queuedSideEffects: [],
    });
  }
  if (input.command === "regenerate_reminder") {
    const target = outboxVersion.parse({
      id: input.entityId,
      version: input.expectedVersion,
    });
    const messageResult = await client
      .from("outbox_messages")
      .select("*")
      .eq("studio_id", studio)
      .eq("id", target.id)
      .maybeSingle();
    if (messageResult.error) throw messageResult.error;
    const source = messageResult.data as Tables<"outbox_messages"> | null;
    if (
      !source?.lesson_id ||
      source.event_key !== "booking.reminder.student" ||
      source.delivery_mode !== "held" ||
      !source.student_id
    )
      throw AppError.forbidden();
    const hours = Number(source.dedupe_key?.match(/:reminder:([0-9.]+):/)?.[1]);
    const [lesson, owner, student, rule] = await Promise.all([
      client
        .from("lessons")
        .select("starts_at,ends_at,status")
        .eq("studio_id", studio)
        .eq("id", source.lesson_id)
        .single(),
      client
        .from("studios")
        .select("name,timezone,settings")
        .eq("id", studio)
        .single(),
      client
        .from("students")
        .select("full_name,preferred_name")
        .eq("studio_id", studio)
        .eq("id", source.student_id)
        .single(),
      compatibleRule(client, studio, "lesson_reminder"),
    ]);
    if (lesson.error || owner.error || student.error)
      throw lesson.error || owner.error || student.error;
    const preferences = owner.data.settings as {
      reminderHours?: number[];
      emailAutomations?: Partial<typeof emailDefaults>;
    };
    const timing = rule?.timing as { hoursBefore?: number[] } | null;
    const settings = { ...emailDefaults, ...preferences?.emailAutomations };
    const eligible = await checkOutboxEligibility(client, {
      ...source,
      status: "draft",
      entity_snapshot: {
        startsAt: lesson.data.starts_at,
        endsAt: lesson.data.ends_at,
      },
    });
    if (
      !eligible.allowed ||
      !settings.enabled ||
      (rule ? !rule.enabled || rule.mode === "off" : !settings.reminders) ||
      !(
        timing?.hoursBefore ??
        preferences?.reminderHours ?? [72, 24, 2]
      ).includes(hours)
    )
      throw new AppError("REVIEW_REQUIRED", {
        status: 409,
        message: "No current reminder matches this recipient and interval.",
      });
    const values = {
      studioName: owner.data.name,
      studentName: student.data.preferred_name || student.data.full_name,
      startsAt: new Intl.DateTimeFormat("en-US", {
        timeZone: owner.data.timezone,
        dateStyle: "full",
        timeStyle: "short",
      }).format(new Date(lesson.data.starts_at)),
      hours: String(hours),
      manageUrl: portalActionUrl(portalOrigin(), "lesson", source.lesson_id),
    };
    const template = rule?.template as {
      subject?: string;
      body?: string;
    } | null;
    const draft = await client.rpc("prepare_outbox_reminder", {
      p_studio: studio,
      p_actor: auth.data.user.id,
      p_message: source.id,
      p_version: target.version,
      p_hours: hours,
      p_starts: lesson.data.starts_at,
      p_source_start_iso: lesson.data.starts_at,
      p_ends: lesson.data.ends_at,
      p_subject: renderEmailTemplate(
        template?.subject || settings.reminderSubject,
        values,
      ),
      p_body: renderEmailTemplate(
        template?.body || settings.reminderBody,
        values,
      ),
    });
    if (draft.error) throw draft.error;
    if (!draft.data)
      throw new AppError("REVIEW_REQUIRED", {
        status: 409,
        message:
          "This reminder is out of date, or a replacement already exists.",
      });
    return json({
      resource: { changed: [draft.data], skipped: 0 },
      recommendations: [],
      queuedSideEffects: [],
    });
  }
  const bulk = input.command === "cancel_selected";
  const selection = bulk
    ? z
        .object({ messages: z.array(outboxVersion).min(1).max(25) })
        .strict()
        .parse(input.payload).messages
    : [
        outboxVersion.parse({
          id: input.entityId,
          version: input.expectedVersion,
        }),
      ];
  const { action, at } = bulk
    ? { action: "cancel" as const, at: undefined }
    : actionInput.parse(input.payload);
  if (action !== "cancel" && action !== "hold") {
    const id = selection[0].id;
    const result = await client
      .from("outbox_messages")
      .select("*")
      .eq("studio_id", studio)
      .eq("id", id)
      .maybeSingle();
    if (result.error) throw result.error;
    const message = result.data as Tables<"outbox_messages"> | null;
    if (!message || message.delivery_mode === "held")
      throw AppError.forbidden();
    const mode =
      message.delivery_mode === "manual" ||
      message.delivery_mode === "transactional"
        ? message.delivery_mode
        : "automated";
    if (!emailDeliveryEnabled(mode))
      throw new AppError("PROVIDER_UNAVAILABLE", {
        status: 503,
        message: "Delivery is paused for this message.",
      });
    const eligibility = await checkOutboxEligibility(
      client,
      message,
      Date.now(),
      { requireApproval: action !== "approve" },
    );
    if (!eligibility.allowed)
      throw new AppError("REVIEW_REQUIRED", {
        status: 409,
        message:
          "This message is out of date or its recipient is no longer eligible.",
      });
  }
  const changed: string[] = [];
  for (const item of selection) {
    const result = await client.rpc("coach_outbox_action", {
      p_studio: studio,
      p_actor: auth.data.user.id,
      p_message: item.id,
      p_version: item.version,
      p_action: action,
      p_at: at ?? null,
    });
    if (result.error) throw result.error;
    if (result.data) changed.push(item.id);
  }
  if (!bulk && changed.length !== 1)
    throw new AppError("VERSION_CONFLICT", {
      status: 409,
      message:
        "The email changed or is already processing. Refresh and review its current status.",
    });
  return json({
    resource: { changed, skipped: selection.length - changed.length },
    recommendations: [],
    queuedSideEffects: [],
  });
}
