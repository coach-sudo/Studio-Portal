import {withArrival} from "./arrival-mail";
import {
  emailDeliveryEnabled,
  assertEmailDeliveryEnabled,
  EmailDeliveryHeldError,
  forwardEmailCutoff,
  type EmailDeliveryMode,
} from "./worker-controls";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "../../../src/types/database.generated";
import { googleAccessToken, sendGmail } from "./google";
import { serviceClient } from "./supabase";
import { checkOutboxEligibility, suppressOutbox } from "./outbox-eligibility";
import { releaseMetadata } from "./release";
import { presentOutboxMessage, type EmailStudio } from "./outbox-presentation";
import { portalOrigin } from "./portal-url";

export async function dispatchOutbox(
  input: { ids?: string[]; batchSize?: number; mode?: EmailDeliveryMode } = {},
) {
  const mode = input.mode ?? "automated";
  if (!emailDeliveryEnabled(mode) || input.ids?.length === 0)
    return {
      status: "disabled" as const,
      processed: 0,
      sent: 0,
      suppressed: 0,
    };
  const client = serviceClient(),
    db = client as SupabaseClient<Database>;
  const forward = mode === "automated" ? forwardEmailCutoff() : undefined;
  const claimed = forward
    ? await db.rpc("claim_forward_email", {
        p_floor: forward,
        p_limit: input.batchSize ?? input.ids?.length ?? 5,
        ...(input.ids ? { p_ids: input.ids } : {}),
      })
    : mode !== "automated"
      ? await db.rpc("claim_intentional_email", {
          p_mode: mode,
          p_limit: input.batchSize ?? input.ids?.length ?? 5,
          ...(input.ids ? { p_ids: input.ids } : {}),
        })
      : input.ids?.length
        ? await db
            .from("outbox_messages")
            .update({ status: "sending", updated_at: new Date().toISOString() })
            .in("id", input.ids)
            .eq("delivery_mode", "automated")
            .is("coach_held_at", null)
            .in("status", ["queued", "failed"])
            .is("delivery_provider_started_at", null)
            .is("notification_batch_id", null)
            .lte("send_at", new Date().toISOString())
            .select()
        : await db.rpc("claim_booking_reminders", {
            batch_size: input.batchSize ?? 20,
          });
  if (claimed.error) throw claimed.error;
  const messages = (claimed.data ?? []) as Tables<"outbox_messages">[];
  let sent = 0,
    suppressed = 0;
  const tokens = new Map<string, string>();
  // Restore only unstarted claims still owned by this batch. Never touch a newer
  // coach edit/cancellation or another claimant; delivery already started settles normally.
  const releaseUnstarted = async (remaining: Tables<"outbox_messages">[]) => {
    for (const message of remaining) {
      const released = await db
        .from("outbox_messages")
        .update({ status: "queued" })
        .eq("id", message.id)
        .eq("status", "sending")
        .is("delivery_provider_started_at", null)
        .eq("version", message.version)
        .eq("updated_at", message.updated_at);
      if (released.error) throw released.error;
    }
  };
  for (const [index, message] of messages.entries()) {
    let providerStarted = false;
    if (!emailDeliveryEnabled(mode)) {
      await releaseUnstarted(messages.slice(index));
      return {
        status: "disabled" as const,
        processed: index,
        sent,
        suppressed,
      };
    }
    try {
      const eligibility = await checkOutboxEligibility(
        client,
        message,
        Date.now(),
        { requireApproval: true },
      );
      assertEmailDeliveryEnabled(mode);
      if (!eligibility.allowed) {
        if (eligibility.reason === "approval_required") {
          const restored = await db
            .from("outbox_messages")
            .update({
              status: "draft",
              updated_at: new Date().toISOString(),
              version: message.version + 1,
            })
            .eq("id", message.id)
            .eq("status", "sending");
          if (restored.error) throw restored.error;
          continue;
        }
        if (await suppressOutbox(client, message, eligibility.reason))
          suppressed++;
        continue;
      }
      // Isolated browser tests assert queue/state only. Never acquire a real Gmail token there.
      if (
        Netlify.env.get("E2E_EPHEMERAL") === "true" &&
        releaseMetadata().context !== "production"
      ) {
        const restored = await db
          .from("outbox_messages")
          .update({
            status: "queued",
            next_attempt_at: new Date(Date.now() + 3600000).toISOString(),
          })
          .eq("id", message.id)
          .eq("status", "sending");
        if (restored.error) throw restored.error;
        continue;
      }
      assertEmailDeliveryEnabled(mode);
      let token = tokens.get(message.studio_id);
      if (!token) {
        token = await googleAccessToken(undefined, {
          gmailDeliveryStudio: message.studio_id,
        });
        tokens.set(message.studio_id, token);
      }
      // An authoritative trigger may have cancelled this item while provider auth was in flight.
      const current = await db
        .from("outbox_messages")
        .select("*")
        .eq("id", message.id)
        .single();
      if (current.error) throw current.error;
      if (current.data.status !== "sending" || current.data.coach_held_at)
        continue;
      const final = await checkOutboxEligibility(
        client,
        current.data,
        Date.now(),
        { requireApproval: true },
      );
      assertEmailDeliveryEnabled(mode);
      if (!final.allowed) {
        if (await suppressOutbox(client, current.data, final.reason))
          suppressed++;
        continue;
      }
      // SQL note/practice/invite producers use the same final presentation as booking rules.
      // Resolve private branding only at delivery so future queued messages never embed expired URLs.
      const studioResult = await db
        .from("studios")
        .select("name,settings")
        .eq("id", current.data.studio_id)
        .single();
      if (studioResult.error) throw studioResult.error;
      const studio: EmailStudio = {
        name: studioResult.data.name,
        settings: studioResult.data.settings as EmailStudio["settings"],
      };
      const path = studio.settings?.branding?.logoStoragePath;
      if (path) {
        const asset = await db.storage
          .from("studio-materials")
          .createSignedUrl(path, 7 * 86400);
        if (asset.error) throw asset.error;
        studio.settings = {
          ...studio.settings,
          branding: {
            ...studio.settings?.branding,
            logoUrl: asset.data.signedUrl,
          },
        };
      }
      // Already presented messages keep their scoped booking CTA; old plain-text producers
      // receive a trusted authenticated deep link. The presenter strips its own prior footer.
      const scopedAction = current.data.html_body?.match(
        /<a href="([^"]+)"[^>]*>([^<]+)<\/a>/,
      );
      const origin = portalOrigin();
      const action =
        scopedAction &&
        new URL(scopedAction[1].replace(/&amp;/g, "&")).origin === origin
          ? {
              url: scopedAction[1].replace(/&amp;/g, "&"),
              label: scopedAction[2].replace(/&amp;/g, "&"),
            }
          : undefined;
      const presented = presentOutboxMessage(
        current.data,
        studio,
        origin,
        action,
      );
      assertEmailDeliveryEnabled(mode);
      // Claim the provider boundary before sending. If the request or response
      // is lost, both worker paths fail closed instead of sending twice.
      const providerClaim = forward
        ? await db.rpc("begin_forward_email", {
            p_id: current.data.id,
            p_floor: forward,
            p_version: current.data.version,
            p_updated_at: current.data.updated_at,
          })
        : await client
            .from("outbox_messages")
            .update({ delivery_provider_started_at: new Date().toISOString() })
            .eq("id", current.data.id)
            .eq("status", "sending")
            .eq("version", current.data.version)
            .eq("updated_at", current.data.updated_at)
            .is("delivery_provider_started_at", null)
            .is("coach_held_at", null)
            .select("id")
            .maybeSingle();
      if (providerClaim.error) throw providerClaim.error;
      if (!providerClaim.data) {
        if (forward) await releaseUnstarted([message]);
        continue;
      }
      providerStarted = true;
      assertEmailDeliveryEnabled(mode);
      const outgoing=await withArrival(client,[current.data],presented);
      assertEmailDeliveryEnabled(mode);
      const result = await sendGmail(token, {
        ...current.data,
        body: outgoing.text,
        html_body: outgoing.html,
      });
      const attempt = await db.from("delivery_attempts").insert({
        outbox_message_id: message.id,
        provider: "gmail",
        provider_reference: result.id,
        response: { id: result.id ?? null },
        succeeded: true,
      });
      if (attempt.error) throw attempt.error;
      const updated = await db
        .from("outbox_messages")
        .update({
          status: "sent",
          last_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", message.id)
        .eq("status", "sending");
      if (updated.error) throw updated.error;
      sent++;
    } catch (error) {
      if (error instanceof EmailDeliveryHeldError && !providerStarted) {
        await releaseUnstarted(messages.slice(index));
        return {
          status: "disabled" as const,
          processed: index,
          sent,
          suppressed,
        };
      }
      console.error(
        JSON.stringify({
          event: "outbox.delivery_failed",
          correlationId: message.correlation_id ?? message.id,
          code: "PROVIDER_UNAVAILABLE",
        }),
      );
      const category = providerStarted
        ? "delivery_outcome_unverified"
        : "delivery_preflight_failed";
      const attempt = await db.from("delivery_attempts").insert({
        outbox_message_id: message.id,
        provider: "gmail",
        response: {},
        succeeded: false,
        error: category,
      });
      const updated = await db
        .from("outbox_messages")
        .update({
          status: "failed",
          last_error: category,
          next_attempt_at: new Date(Date.now() + 15 * 60000).toISOString(),
        })
        .eq("id", message.id)
        .eq("status", "sending");
      if (attempt.error || updated.error) throw attempt.error ?? updated.error;
    }
  }
  return { processed: messages.length, sent, suppressed };
}
