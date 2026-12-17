import {
  disabledWorkerResponse,
  emailDeliveryEnabled,
} from "../_shared/worker-controls";
import { z } from "zod";
import { AppError, json } from "../_shared/http";
import { dispatchOutbox } from "../_shared/outbox-dispatch";
import { serviceClient } from "../_shared/supabase";
import { handleOutboxManagement } from "./outbox-management";
import type { V2CommandContext } from "./types";
import {
  checkOutboxEligibility,
  manualEmailRecipientAllowed,
} from "../_shared/outbox-eligibility";
import type { RecipientIntent } from "../../../src/domain/notificationRecipients";
import type { Tables } from "../../../src/types/database.generated";

const manualTemplateIntents = {
  reminder: "lesson_reminder",
  schedule: "schedule_change",
  work: "lesson_content",
  lesson_payment: "payment_due",
  package: "package_low",
  access: "account_access",
} as const satisfies Record<string, RecipientIntent>;

export async function handleMessagingCommands(
  ctx: V2CommandContext,
): Promise<Response | null> {
  const { audit, context, db, domain, id, input, requireCoach } = ctx;
  const outbox = await handleOutboxManagement(ctx);
  if (outbox) return outbox;

  if (
    domain === "messages" &&
    ["send", "undo", "mark_read", "save_draft"].includes(input.command)
  ) {
    const service = serviceClient();
    const { data: authData } = await db.auth.getUser();
    const user = authData.user;
    if (!user) throw new Error("FORBIDDEN");

    if (["mark_read", "save_draft"].includes(input.command)) {
      const conversationId = String(
        input.entityId || input.payload.conversationId || "",
      );
      const { data: conversation, error: conversationError } = await db
        .from("conversations")
        .select("id,studio_id")
        .eq("id", conversationId)
        .single();
      if (conversationError || !conversation) throw new Error("FORBIDDEN");
      const draftBody =
        input.command === "save_draft"
          ? String(input.payload.body || "").slice(0, 4000)
          : undefined;
      const state: Record<string, unknown> = {
        conversation_id: conversation.id,
        user_id: user.id,
        ...(input.command === "mark_read"
          ? { last_read_at: new Date().toISOString() }
          : { draft_body: draftBody }),
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await service
        .from("conversation_states")
        .upsert(state, { onConflict: "conversation_id,user_id" })
        .select()
        .single();
      if (error) throw error;
      return json({
        resource: data,
        recommendations: [],
        queuedSideEffects: [],
      });
    }

    if (input.command === "undo") {
      const messageId = String(input.entityId || "");
      const { data: before, error: messageError } = await service
        .from("conversation_messages")
        .select("*,conversations!inner(studio_id)")
        .eq("id", messageId)
        .is("deleted_at", null)
        .single();
      if (
        messageError ||
        !before ||
        before.author_user_id !== user.id ||
        Date.now() - new Date(before.created_at).getTime() > 12_000
      )
        throw new Error(
          "VALIDATION_FAILED: This message can no longer be undone.",
        );
      const { data, error } = await service
        .from("conversation_messages")
        .update({ deleted_at: new Date().toISOString() })
        .eq("id", messageId)
        .eq("author_user_id", user.id)
        .is("deleted_at", null)
        .select()
        .single();
      if (error) throw error;
      const studioId = Array.isArray(before.conversations)
        ? before.conversations[0]?.studio_id
        : before.conversations?.studio_id;
      return json({
        resource: data,
        recommendations: [],
        auditEventId: await audit(
          studioId,
          "conversation_message",
          messageId,
          "conversation_message.undone",
          before,
          data,
        ),
        queuedSideEffects: [],
      });
    }

    const body = String(input.payload.body || "").trim();
    const requestedConversationId = String(input.payload.conversationId || "");
    const studentId = String(input.payload.studentId || "");
    const offeringId = String(input.payload.offeringId || "");
    if (
      !body ||
      body.length > 4000 ||
      (!requestedConversationId && !studentId && !offeringId)
    )
      throw new Error(
        "VALIDATION_FAILED: Write a message between 1 and 4,000 characters.",
      );

    let conversation: any;
    if (requestedConversationId) {
      const result = await db
        .from("conversations")
        .select("*")
        .eq("id", requestedConversationId)
        .single();
      if (result.error) throw new Error("FORBIDDEN");
      conversation = result.data;
    } else if (studentId) {
      const { data: student, error: studentError } = await service
        .from("students")
        .select("id,studio_id,full_name,preferred_name,user_id")
        .eq("id", studentId)
        .is("deleted_at", null)
        .single();
      if (studentError || !student) throw new Error("FORBIDDEN");
      const allowed = await db
        .from("students")
        .select("id")
        .eq("id", student.id)
        .maybeSingle();
      if (allowed.error || !allowed.data) throw new Error("FORBIDDEN");
      const existing = await service
        .from("conversations")
        .select("*")
        .eq("student_id", student.id)
        .eq("kind", "direct")
        .maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) conversation = existing.data;
      else {
        const created = await service
          .from("conversations")
          .insert({
            studio_id: student.studio_id,
            kind: "direct",
            student_id: student.id,
            title: student.preferred_name || student.full_name,
          })
          .select()
          .single();
        if (created.error) {
          const retry = await service
            .from("conversations")
            .select("*")
            .eq("student_id", student.id)
            .eq("kind", "direct")
            .single();
          if (retry.error) throw created.error;
          conversation = retry.data;
        } else conversation = created.data;
      }
    } else {
      const { data: offering, error: offeringError } = await service
        .from("service_offerings")
        .select("id,studio_id,title")
        .eq("id", offeringId)
        .single();
      if (offeringError || !offering) throw new Error("FORBIDDEN");
      const allowed = await db
        .from("service_offerings")
        .select("id")
        .eq("id", offering.id)
        .maybeSingle();
      if (allowed.error || !allowed.data) throw new Error("FORBIDDEN");
      const existing = await service
        .from("conversations")
        .select("*")
        .eq("offering_id", offering.id)
        .eq("kind", "class")
        .maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) conversation = existing.data;
      else {
        const created = await service
          .from("conversations")
          .insert({
            studio_id: offering.studio_id,
            kind: "class",
            offering_id: offering.id,
            title: offering.title,
          })
          .select()
          .single();
        if (created.error) {
          const retry = await service
            .from("conversations")
            .select("*")
            .eq("offering_id", offering.id)
            .eq("kind", "class")
            .single();
          if (retry.error) throw created.error;
          conversation = retry.data;
        } else conversation = created.data;
      }
    }

    const [{ data: coach }, { data: ownedStudent }, { data: linkedContact }] =
      await Promise.all([
        service
          .from("memberships")
          .select("display_name")
          .eq("studio_id", conversation.studio_id)
          .eq("user_id", user.id)
          .eq("role", "coach")
          .maybeSingle(),
        conversation.student_id
          ? service
              .from("students")
              .select("id,preferred_name,full_name")
              .eq("id", conversation.student_id)
              .eq("user_id", user.id)
              .maybeSingle()
          : service
              .from("students")
              .select("id,preferred_name,full_name")
              .eq("studio_id", conversation.studio_id)
              .eq("user_id", user.id)
              .limit(1)
              .maybeSingle(),
        service
          .from("linked_contacts")
          .select("full_name,student_id")
          .eq("studio_id", conversation.studio_id)
          .eq("user_id", user.id)
          .eq("portal_enabled", true)
          .limit(1)
          .maybeSingle(),
      ]);
    // The user-scoped reads above already enforce the conversation or
    // offering RLS policy, including enrolled-class access.
    const classParticipant = conversation.kind === "class";
    const directAllowed =
      conversation.kind === "direct" &&
      (ownedStudent || linkedContact?.student_id === conversation.student_id);
    if (!coach && !directAllowed && !classParticipant)
      throw new Error("FORBIDDEN");
    const attachments = input.payload.attachments ?? [];
    if (
      !Array.isArray(attachments) ||
      attachments.length > 8 ||
      (attachments.length && !coach) ||
      attachments.some(
        (file) =>
          !file ||
          typeof file.name !== "string" ||
          !file.name.trim() ||
          file.name.length > 255 ||
          typeof file.path !== "string" ||
          !file.path.startsWith(conversation.studio_id + "/") ||
          !/^[a-f0-9-]{36}\/[a-f0-9-]{36}$/.test(file.path),
      )
    )
      throw new Error("FORBIDDEN");
    const authorRole = coach ? "coach" : linkedContact ? "guardian" : "student";
    const authorName =
      coach?.display_name ||
      linkedContact?.full_name ||
      ownedStudent?.preferred_name ||
      ownedStudent?.full_name ||
      (authorRole === "guardian" ? "Support person" : "Student");
    const { data, error } = await service
      .from("conversation_messages")
      .insert({
        conversation_id: conversation.id,
        studio_id: conversation.studio_id,
        author_user_id: user.id,
        author_role: authorRole,
        author_name: authorName,
        attachments: attachments.map(({ path, name }) => ({ path, name })),
        body,
      })
      .select()
      .single();
    if (error) throw error;
    await service
      .from("conversations")
      .update({
        last_message_at: data.created_at,
        updated_at: data.created_at,
        version: conversation.version + 1,
      })
      .eq("id", conversation.id);
    await service.from("conversation_states").upsert(
      {
        conversation_id: conversation.id,
        user_id: user.id,
        last_read_at: data.created_at,
        draft_body: "",
        updated_at: data.created_at,
      },
      { onConflict: "conversation_id,user_id" },
    );
    return json(
      {
        resource: { ...data, conversation_id: conversation.id },
        recommendations: [],
        auditEventId: await audit(
          conversation.studio_id,
          "conversation_message",
          data.id,
          "conversation_message.created",
          null,
          { conversation_id: conversation.id, author_role: authorRole },
        ),
        queuedSideEffects: [],
      },
      201,
    );
  }

  if (domain === "outbox" && input.command === "retry_failed") {
    const authorizedStudio = await requireCoach();
    if (!emailDeliveryEnabled("automated"))
      return disabledWorkerResponse("automations");
    const service = serviceClient();
    const failed = await service
      .from("outbox_messages")
      .select("*")
      .eq("studio_id", authorizedStudio)
      .eq("status", "failed")
      .eq("delivery_mode", "automated")
      .is("delivery_provider_started_at", null);
    if (failed.error) throw failed.error;
    const auth = await db.auth.getUser();
    if (auth.error || !auth.data.user) throw AppError.forbidden();
    let retried = 0;
    for (const message of failed.data ?? []) {
      const eligible = await checkOutboxEligibility(
        service,
        message as Tables<"outbox_messages">,
        Date.now(),
        { requireApproval: true },
      );
      if (!eligible.allowed) continue;
      const recovery = await service.rpc("coach_outbox_action", {
        p_studio: authorizedStudio,
        p_actor: auth.data.user.id,
        p_message: message.id,
        p_version: message.version,
        p_action: "retry",
      });
      if (recovery.error) throw recovery.error;
      if (recovery.data) retried++;
    }
    const studioId = authorizedStudio;
    return json({
      resource: { retried },
      recommendations: [],
      auditEventId: await audit(
        studioId,
        "outbox",
        studioId,
        "outbox.retry_failed",
        null,
        { retried },
      ),
      queuedSideEffects: ["outbox_worker"],
    });
  }

  if (
    domain === "outbox" &&
    ["manual_send", "resend", "manual_replace", "cancel_manual"].includes(
      input.command,
    )
  ) {
    const studioId = await requireCoach();
    if (input.command !== "cancel_manual" && !emailDeliveryEnabled("manual"))
      throw new AppError("PROVIDER_UNAVAILABLE", {
        status: 503,
        message: "Manual email delivery is paused.",
      });
    const service = serviceClient();
    if (input.command === "cancel_manual") {
      const { data: before, error: beforeError } = await service
        .from("outbox_messages")
        .select("*")
        .eq("id", input.entityId)
        .eq("studio_id", studioId)
        .eq("status", "queued")
        .eq("delivery_mode", "manual")
        .single();
      if (beforeError || !before)
        throw new Error(
          "VALIDATION_FAILED: This email has already started sending and can no longer be undone.",
        );
      const { data, error } = await service
        .from("outbox_messages")
        .update({
          status: "cancelled",
          updated_at: new Date().toISOString(),
          version: Number(before.version || 1) + 1,
        })
        .eq("id", before.id)
        .eq("status", "queued")
        .eq("version", before.version)
        .is("delivery_provider_started_at", null)
        .select()
        .single();
      if (error)
        throw new Error(
          "VALIDATION_FAILED: This email has already started sending and can no longer be undone.",
        );
      return json({
        resource: data,
        recommendations: [],
        auditEventId: await audit(
          studioId,
          "outbox_message",
          data.id,
          "outbox.manual_send_undone",
          before,
          data,
        ),
        queuedSideEffects: [],
      });
    }

    let recipient = String(input.payload.recipient || "")
      .trim()
      .toLowerCase();
    let subject = String(input.payload.subject || "").trim();
    let body = String(input.payload.body || "").trim();
    let studentId = String(input.payload.studentId || "") || null;
    let sourceMessage: Tables<"outbox_messages"> | undefined;
    if (input.command === "resend" || input.command === "manual_replace") {
      const { data: source, error: sourceError } = await service
        .from("outbox_messages")
        .select("*")
        .eq("id", input.entityId)
        .eq("studio_id", studioId)
        .single();
      if (sourceError || !source)
        throw new Error(
          "VALIDATION_FAILED: The original email could not be found.",
        );
      if (
        source.version !== input.expectedVersion ||
        (source.status !== "sent" &&
          !(
            input.command === "manual_replace" &&
            source.status === "cancelled" &&
            !source.delivery_provider_started_at &&
            source.last_error !== "delivery_outcome_unverified"
          ))
      )
        throw new Error(
          "VALIDATION_FAILED: Only a previously sent email with a confirmed outcome can be sent again.",
        );
      if (input.command === "manual_replace" && source.status === "cancelled") {
        const receipt = await service
          .from("delivery_attempts")
          .select("id")
          .eq("outbox_message_id", source.id)
          .eq("succeeded", true)
          .limit(1);
        if (receipt.error) throw receipt.error;
        if (receipt.data.length)
          throw new AppError("REVIEW_REQUIRED", {
            status: 409,
            message:
              "Gmail already accepted the original. Review its delivery before replacing it.",
          });
      }
      if (source.campaign_id)
        throw new Error(
          "VALIDATION_FAILED: Campaign email must be sent from Campaigns so unsubscribes are respected.",
        );
      if (source.event_key !== "manual.email")
        throw new Error(
          "VALIDATION_FAILED: Compose a new email or use the original workflow for this notice.",
        );
      const eligibility = await checkOutboxEligibility(
        service,
        source as Tables<"outbox_messages">,
        Date.now(),
        { requireApproval: true },
      );
      if (!eligibility.allowed)
        throw new Error(
          "VALIDATION_FAILED: The original message's condition is no longer true. Compose a new human message instead.",
        );
      if (input.command === "resend") {
        recipient = source.recipient;
        subject = source.subject;
        body = source.body;
      } else {
        recipient = source.recipient;
      }
      studentId = source.student_id;
      sourceMessage = source;
    }
    if (
      !z.email().safeParse(recipient).success ||
      /[\r\n]/.test(subject) ||
      subject.length < 2 ||
      body.length < 2
    )
      throw new Error(
        "VALIDATION_FAILED: Add a recipient, subject, and message.",
      );
    const template = String(input.payload.template ?? "custom");
    const intent =
      (sourceMessage?.recipient_intent as RecipientIntent | undefined) ??
      (Object.hasOwn(manualTemplateIntents, template)
        ? manualTemplateIntents[template as keyof typeof manualTemplateIntents]
        : undefined);
    if (intent && !studentId)
      throw new AppError("VALIDATION_FAILED", {
        status: 422,
        message: "Choose a student for this email template.",
      });
    if (
      studentId &&
      (!z.uuid().safeParse(studentId).success ||
        !(await manualEmailRecipientAllowed(
          service,
          studioId,
          studentId,
          recipient,
          intent,
        )))
    )
      throw new AppError("VALIDATION_FAILED", {
        status: 422,
        message: "Choose a current, authorized email address for this student.",
      });
    const sendAt = new Date(Date.now() + 8_000).toISOString();
    const dedupeKey = "manual:" + input.idempotencyKey;
    const { data, error } = await service
      .from("outbox_messages")
      .insert({
        studio_id: studioId,
        student_id: studentId,
        channel: "email",
        recipient,
        subject,
        body,
        ...(sourceMessage
          ? {
              booking_id: sourceMessage.booking_id,
              automation_rule_id: sourceMessage.automation_rule_id,
              entity_snapshot: sourceMessage.entity_snapshot,
              ...(input.command === "resend" && {
                html_body: sourceMessage.html_body,
              }),
            }
          : {}),
        status: "queued",
        send_at: sendAt,
        next_attempt_at: sendAt,
        event_key: "manual.email",
        delivery_mode: "manual",
        dedupe_key: dedupeKey,
        recipient_intent: intent,
        priority: 100,
      })
      .select()
      .single();
    if (error) {
      if (
        error.code !== "23505" ||
        !error.message.includes("outbox_messages_dedupe_idx")
      )
        throw error;
      const replay = await service
        .from("outbox_messages")
        .select("*")
        .eq("studio_id", studioId)
        .eq("dedupe_key", dedupeKey)
        .eq("delivery_mode", "manual")
        .maybeSingle();
      if (replay.error) throw replay.error;
      const existing = replay.data;
      if (
        !existing ||
        existing.recipient !== recipient ||
        existing.student_id !== studentId ||
        existing.subject !== subject ||
        existing.body !== body ||
        existing.recipient_intent !== (intent ?? null)
      )
        throw new AppError("VERSION_CONFLICT", {
          status: 409,
          message: "This send request was already used for another email.",
        });
      return json({
        resource: existing,
        undoUntil: existing.send_at,
        replayed: true,
      });
    }
    context.waitUntil(
      new Promise((resolve) => setTimeout(resolve, 8_250)).then(() =>
        dispatchOutbox({ ids: [data.id], mode: "manual" }),
      ),
    );
    return json(
      {
        resource: data,
        undoUntil: sendAt,
        recommendations: [],
        auditEventId: await audit(
          studioId,
          "outbox_message",
          data.id,
          sourceMessage
            ? input.command === "manual_replace"
              ? "outbox.replaced_manually"
              : "outbox.resent_manually"
            : "outbox.manual_send_queued",
          null,
          data,
        ),
        queuedSideEffects: [
          "email_after_undo_window",
          "outbox_worker_fallback",
        ],
      },
      201,
    );
  }

  if (domain === "outbox" && input.command === "approve") {
    await requireCoach();
    if (!emailDeliveryEnabled("automated"))
      return disabledWorkerResponse("automations");
    const { data, error } = await db.rpc("command_approve_outbox", {
      message_id: input.entityId,
      expected_version: input.expectedVersion,
      reason: input.reason,
      idempotency_key: input.idempotencyKey,
      correlation_id: id,
    });
    if (error) throw error;
    return json(data);
  }

  return null;
}
