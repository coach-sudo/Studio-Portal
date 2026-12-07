import {
  workerEnabled,
  disabledWorkerResponse,
} from "../_shared/worker-controls";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "../../../src/types/database.generated";
import { z } from "zod";
import { automationConfigSchema } from "../_shared/automation-config";
import { evaluateAndQueueRule } from "../_shared/automation-engine";
import {
  checkOutboxEligibility,
  messageIntent,
  suppressOutbox,
} from "../_shared/outbox-eligibility";
import { AppError, json } from "../_shared/http";
import { serviceClient } from "../_shared/supabase";
import type { V2CommandContext } from "./types";
import { paymentReminderNeedsApproval } from "../../../src/domain/paymentReminder";

export async function handleAutomationCommands(
  ctx: V2CommandContext,
): Promise<Response | null> {
  if (ctx.domain !== "automations") return null;
  if (!ctx.input.entityId)
    throw AppError.validation({ entityId: "An entity ID is required." });
  const studioId = await ctx.requireCoach();
  if (
    [
      "test_rule",
      "run_rule",
      "approve_message",
      "send_now",
      "retry_message",
    ].includes(ctx.input.command) &&
    !workerEnabled("automations")
  )
    return disabledWorkerResponse("automations");
  const client = serviceClient(),
    db = client as SupabaseClient<Database>;
  if (ctx.input.command === "save_rule") {
    const value = automationConfigSchema.parse(ctx.input.payload);
    const before = await db
      .from("automation_rules")
      .select("*")
      .eq("id", ctx.input.entityId!)
      .eq("studio_id", studioId)
      .single();
    if (before.error) throw AppError.forbidden(before.error);
    const result = await db
      .from("automation_rules")
      .update({
        ...value,
        timing: value.timing as Json,
        escalation: value.escalation as Json,
        template: value.template as Json,
        version: ctx.input.expectedVersion + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("id", before.data.id)
      .eq("version", ctx.input.expectedVersion)
      .select()
      .maybeSingle();
    if (result.error) throw result.error;
    if (!result.data)
      throw new AppError("VERSION_CONFLICT", {
        status: 409,
        message: "The rule changed. Refresh and try again.",
      });
    if (!value.enabled || value.mode === "off") {
      const suppressed = await db
        .from("outbox_messages")
        .update({
          status: "cancelled",
          suppression_reason: "rule_off",
          updated_at: new Date().toISOString(),
        })
        .eq("studio_id", studioId)
        .eq("automation_rule_id", result.data.id)
        .in("status", ["draft", "approved", "queued", "failed"]);
      if (suppressed.error) throw suppressed.error;
    }
    return json({
      resource: result.data,
      auditEventId: await ctx.audit(
        studioId,
        "automation_rule",
        result.data.id,
        "automation.rule_saved",
        before.data,
        result.data,
      ),
      recommendations: [],
      queuedSideEffects: [],
    });
  }
  if (["test_rule", "run_rule"].includes(ctx.input.command)) {
    const value = z
      .object({
        studentId: z.string().uuid().optional(),
        entityId: z.string().uuid(),
      })
      .strict()
      .parse(ctx.input.payload);
    const rule = await db
      .from("automation_rules")
      .select("*")
      .eq("id", ctx.input.entityId!)
      .eq("studio_id", studioId)
      .single();
    if (rule.error) throw AppError.forbidden(rule.error);
    if (rule.data.version !== ctx.input.expectedVersion)
      throw new AppError("VERSION_CONFLICT", {
        status: 409,
        message: "The rule changed. Refresh before evaluating it.",
      });
    const result = await evaluateAndQueueRule(
      client,
      rule.data,
      value.entityId,
      value.studentId,
      ctx.id,
      ctx.input.command === "test_rule",
    );
    return json({
      resource: result,
      recommendations: [],
      queuedSideEffects:
        ctx.input.command === "test_rule" ? [] : ["outbox_worker"],
    });
  }
  if (
    ["cancel_message", "approve_message", "send_now", "retry_message"].includes(
      ctx.input.command,
    )
  ) {
    const result = await db
      .from("outbox_messages")
      .select("*")
      .eq("id", ctx.input.entityId!)
      .eq("studio_id", studioId)
      .single();
    if (result.error) throw AppError.forbidden(result.error);
    const message = result.data;
    if (
      ctx.input.command !== "cancel_message" &&
      (message.delivery_mode === "held" || message.delivery_provider_started_at)
    )
      throw new AppError("REVIEW_REQUIRED", {
        status: 409,
        message:
          "Review the source record and delivery history before composing another email.",
      });
    if (message.version !== ctx.input.expectedVersion)
      throw new AppError("VERSION_CONFLICT", {
        status: 409,
        message: "The message changed. Refresh before continuing.",
      });
    if (!["queued", "failed", "draft", "approved"].includes(message.status))
      throw AppError.validation({
        message: "This message cannot be changed after delivery has started.",
      });
    const pendingPaymentApproval =
      message.status === "queued" &&
      paymentReminderNeedsApproval(messageIntent(message) ?? "") &&
      !(message.entity_snapshot as { approvedAt?: string } | null)?.approvedAt;
    if (
      ctx.input.command === "approve_message" &&
      message.status !== "draft" &&
      !pendingPaymentApproval
    )
      throw AppError.validation({
        message:
          "Only an unapproved draft or queued payer reminder can be approved.",
      });
    if (ctx.input.command === "cancel_message") {
      const auth = await ctx.db.auth.getUser();
      if (auth.error || !auth.data.user) throw AppError.forbidden();
      const changed = await client.rpc("coach_outbox_action", {
        p_studio: studioId,
        p_actor: auth.data.user.id,
        p_message: message.id,
        p_version: message.version,
        p_action: "cancel",
      });
      if (changed.error) throw changed.error;
      if (!changed.data)
        throw new AppError("VERSION_CONFLICT", {
          status: 409,
          message: "The email changed or already started processing.",
        });
      return json({
        resource: { id: message.id },
        recommendations: [],
        queuedSideEffects: [],
      });
    } else {
      const eligible = await checkOutboxEligibility(client, message);
      if (!eligible.allowed) {
        await suppressOutbox(client, message, eligible.reason);
        throw new AppError("VALIDATION_FAILED", {
          status: 422,
          message: "The message is no longer appropriate and was suppressed.",
          details: { reason: eligible.reason },
        });
      }
      const sendAt =
        ctx.input.command === "approve_message" && message.send_at
          ? new Date(
              Math.max(Date.now(), Date.parse(message.send_at)),
            ).toISOString()
          : new Date().toISOString();
      const updated = await db
        .from("outbox_messages")
        .update({
          status: "queued",
          send_at: sendAt,
          next_attempt_at: sendAt,
          last_error: null,
          entity_snapshot: {
            ...((message.entity_snapshot as Record<string, Json>) ?? {}),
            approvedAt: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
          version: message.version + 1,
        })
        .eq("id", message.id)
        .eq("version", message.version)
        .eq("status", message.status)
        .is("delivery_provider_started_at", null)
        .is("notification_batch_id", null)
        .select("id")
        .maybeSingle();
      if (updated.error) throw updated.error;
      if (!updated.data)
        throw new AppError("VERSION_CONFLICT", {
          status: 409,
          message: "The message changed. Refresh before continuing.",
        });
    }
    return json({
      resource: { id: message.id },
      auditEventId: await ctx.audit(
        studioId,
        "outbox_message",
        message.id,
        `outbox.${ctx.input.command}`,
        { status: message.status },
        { command: ctx.input.command },
      ),
      recommendations: [],
      queuedSideEffects: ["outbox_worker"],
    });
  }
  return null;
}
