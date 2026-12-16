import {withArrival} from "./arrival-mail";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Tables } from "../../../src/types/database.generated";
import { recordLink } from "../../../src/app/recordLinks";
import { checkOutboxEligibility, messageIntent } from "./outbox-eligibility";
import { planNotificationBatches } from "./notification-batches";
import { notificationRecipientContext } from "./notification-recipients";
import { resolveNotificationRecipients } from "../../../src/domain/notificationRecipients";
import { renderStudioEmail } from "./email-presentation";
import { presentOutboxMessage, type EmailStudio } from "./outbox-presentation";
import { GmailRateLimited, googleAccessToken, sendGmail } from "./google";
import { releaseMetadata } from "./release";
import {
  emailDeliveryEnabled,
  assertEmailDeliveryEnabled,
  EmailDeliveryHeldError,
  forwardEmailCutoff,
} from "./worker-controls";
import { portalOrigin } from "./portal-url";

type Message = Tables<"outbox_messages">;
type Claim = {
  id: string;
  studio_id: string;
  recipient: string;
  principal: string;
  lease_id: string;
};

export function renderNotificationBatch(
  messages: readonly Pick<
    Message,
    | "subject"
    | "body"
    | "event_key"
    | "lesson_id"
    | "student_id"
    | "entity_snapshot"
  >[],
  studio: EmailStudio,
  origin: string,
) {
  const first = messages[0];
  const heading =
    messages.length === 1 ? first.subject : `${messages.length} studio updates`;
  const sections = messages.map((message) => {
    const snapshot = message.entity_snapshot as {
      recordId?: string;
      recordKind?: string;
      linkId?: string;
    } | null;
    const target =
      snapshot?.recordKind === "note" || snapshot?.recordKind === "resource"
        ? snapshot.recordId &&
          recordLink("student", {
            kind: snapshot.recordKind,
            id: snapshot.recordId,
            studentId: message.student_id,
            assignmentId: snapshot.linkId,
          })
        : snapshot?.recordKind === "assignment" && snapshot.recordId
          ? `/portal/work?practice=${encodeURIComponent(snapshot.recordId)}&student=${encodeURIComponent(message.student_id ?? "")}`
          : message.lesson_id &&
            recordLink("student", {
              kind: "lesson",
              id: message.lesson_id,
              studentId: message.student_id,
            });
    const bookingUrl =
      message.event_key === "booking.confirmed.student"
        ? message.body.match(/https?:\/\/[^\s<>]+/g)?.find((value) => {
            const parsed = URL.parse(value);
            return (
              parsed?.origin === origin &&
              /^\/booking\/[A-Za-z0-9_-]+$/.test(parsed.pathname)
            );
          })
        : undefined;
    const detail = message.body
      .replace(/^(?:Hi|Hello)[^\n]*[,:]\s*/i, "")
      .replace(/https?:\/\/[^\s<>]+/g, "")
      .replace(
        new RegExp(
          `\\n\\s*${escapeRegex(studio.settings?.coachName || "Darius")}\\s*\\n\\s*${escapeRegex(studio.name)}\\s*$`,
        ),
        "",
      )
      .trim();
    return {
      title: message.subject,
      label:
        snapshot?.recordKind === "note"
          ? "Read feedback"
          : snapshot?.recordKind === "assignment"
            ? "Open assignment"
            : snapshot?.recordKind === "resource"
              ? "Open material"
              : message.event_key === "booking.confirmed.student"
                ? "View booking"
                : "View lesson",
      detail,
      url: bookingUrl ?? (target ? new URL(target, origin).href : undefined),
    };
  });
  // A lone legacy entry retains exactly the original branded content and links.
  if (
    messages.length === 1 &&
    !(first.entity_snapshot as { recordKind?: string } | null)?.recordKind
  )
    return { subject: heading, ...presentOutboxMessage(first, studio, origin) };
  return {
    subject: heading,
    ...renderStudioEmail({
      heading,
      studioUpdate: true,
      greeting: "Hello,",
      message: messages.length === 1 ? sections[0].detail : "",
      items: messages.length > 1 ? sections : undefined,
      primaryAction:
        sections.length === 1 && sections[0].url
          ? { label: sections[0].label, url: sections[0].url }
          : undefined,
      coachName: studio.settings?.coachName || "Darius",
      studioName: studio.name,
      logoUrl: studio.settings?.branding?.logoUrl,
    }),
  };
}
const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function dispatchNotificationBatches(
  db: SupabaseClient,
  splitOnly = false,
) {
  if (
    !emailDeliveryEnabled("automated") ||
    (Netlify.env.get("E2E_EPHEMERAL") === "true" &&
      releaseMetadata().context !== "production")
  )
    return { batchesSent: 0 };
  const forward = forwardEmailCutoff();
  const result = await db.rpc(
    forward
      ? "claim_forward_notification_batches"
      : "claim_notification_batches",
    { p_limit: 2, ...(forward ? { p_floor: forward } : {}) },
  );
  if (result.error) throw result.error;
  let batchesSent = 0;
  for (const claim of (result.data ?? []) as Claim[]) {
    let started = false;
    const settle = async (
      outcome:
        "retry" | "release" | "rate_limited" | "split" | "sent" | "unverified",
      reference?: string,
    ) => {
      const reply = await db.rpc("settle_notification_batch", {
        p_batch: claim.id,
        p_lease: claim.lease_id,
        p_outcome: outcome,
        p_reference: reference ?? null,
      });
      if (reply.error) throw reply.error;
      return reply.data === true;
    };
    try {
      assertEmailDeliveryEnabled("automated");
      if (splitOnly) {
        if (forward) await settle("split");
        continue;
      }
      const [members, settings, preferences] = await Promise.all([
        db
          .from("outbox_messages")
          .select("*")
          .eq("notification_batch_id", claim.id)
          .in("status", ["queued", "failed"]),
        db
          .from("studios")
          .select("name,settings")
          .eq("id", claim.studio_id)
          .single(),
        db
          .from("notification_batch_preferences")
          .select("enabled,household")
          .eq("studio_id", claim.studio_id)
          .maybeSingle(),
      ]);
      if (members.error || settings.error || preferences.error)
        throw members.error || settings.error || preferences.error;
      if (
        !preferences.data?.enabled ||
        (claim.principal.startsWith("household:") &&
          !preferences.data.household)
      ) {
        await settle("split");
        continue;
      }
      const rows = members.data as Message[];
      const studio = settings.data as EmailStudio;
      const logoPath = studio.settings?.branding?.logoStoragePath;
      if (logoPath) {
        const asset = await db.storage
          .from("studio-materials")
          .createSignedUrl(logoPath, 7 * 86400);
        if (asset.error) throw asset.error;
        studio.settings = {
          ...studio.settings,
          branding: {
            ...studio.settings?.branding,
            logoUrl: asset.data.signedUrl,
          },
        };
      }
      // Resolve provider credentials before the final authorization pass. No provider
      // request starts until the database fences every member of the final plan.
      const token = rows.length
        ? await googleAccessToken(undefined, {
            gmailDeliveryStudio: claim.studio_id,
          })
        : "";
      const suppressions = new Map<string, string>();
      const candidates: Parameters<
        typeof planNotificationBatches
      >[0][number][] = [];
      let useIndividualDelivery = false;
      for (const row of rows) {
        const intent = messageIntent(row);
        const current = await checkOutboxEligibility(db, row, Date.now(), {
          requireApproval: true,
        });
        if (
          !current.allowed ||
          !row.student_id ||
          !intent ||
          intent === "coach"
        ) {
          suppressions.set(
            row.id,
            current.allowed ? "recipient_no_longer_eligible" : current.reason,
          );
          continue;
        }
        const context = await notificationRecipientContext(db, row.student_id);
        const authorized = resolveNotificationRecipients(
          context.student,
          context.contacts,
          intent,
          {
            mandatory: [
              "lesson_confirmation",
              "schedule_change",
              "cancellation",
            ].includes(intent),
          },
        ).recipients;
        const recipient = authorized.find(
          (entry) => entry.email.toLowerCase() === claim.recipient,
        );
        const contact = recipient?.linkedContactId
          ? await db
              .from("linked_contacts")
              .select("user_id")
              .eq("id", recipient.linkedContactId)
              .eq("student_id", row.student_id)
              .eq("studio_id", claim.studio_id)
              .maybeSingle()
          : null;
        if (contact?.error) throw contact.error;
        const principal =
          recipient?.source === "student"
            ? `student:${row.student_id}`
            : claim.principal.startsWith("household:")
              ? `household:${contact?.data?.user_id}`
              : `contact:${recipient?.linkedContactId}`;
        if (
          !recipient ||
          principal !== claim.principal ||
          context.student.studioId !== claim.studio_id
        ) {
          suppressions.set(row.id, "recipient_permission_changed");
          continue;
        }
        if (
          recipient.source === "student" &&
          (!context.student.portalEnabled || context.student.isMinor)
        ) {
          // Keep valid scheduling mail on the legacy path when it cannot use the batch fence.
          useIndividualDelivery = true;
          break;
        }
        candidates.push({
          id: row.id,
          studioId: row.studio_id,
          studentId: row.student_id,
          recipient,
          intent,
          eligibility: current,
          queuedAt: Date.parse(row.created_at),
          subject: row.subject,
          detail: row.body,
          schedule:
            row.lesson_id &&
            ["lesson_confirmation", "schedule_change", "cancellation"].includes(
              intent,
            )
              ? {
                  recordKey: JSON.stringify([
                    row.student_id,
                    row.lesson_id,
                    row.booking_id,
                  ]),
                  latestDeliveryAt: Number.MAX_SAFE_INTEGER,
                }
              : undefined,
        });
      }
      if (useIndividualDelivery) {
        await settle("split");
        continue;
      }
      for (const row of planNotificationBatches(candidates, 60).suppressed)
        suppressions.set(row.id, row.reason);
      const ready = rows
        .filter((row) => !suppressions.has(row.id))
        .sort(
          (a, b) =>
            a.created_at.localeCompare(b.created_at) ||
            a.id.localeCompare(b.id),
        );
      const rendered = ready.length
        ? renderNotificationBatch(ready, studio, portalOrigin())
        : null;
      assertEmailDeliveryEnabled("automated");
      const fence = await db.rpc(
        forward
          ? "start_forward_notification_batch"
          : "start_notification_batch",
        {
          p_batch: claim.id,
          p_lease: claim.lease_id,
          ...(forward ? { p_floor: forward } : {}),
          p_plan: rows.map((row) => ({
            id: row.id,
            version: row.version,
            reason: suppressions.get(row.id) ?? null,
          })),
        },
      );
      if (fence.error) throw fence.error;
      if (!fence.data || !rendered) continue;
      started = true;
      assertEmailDeliveryEnabled("automated");
      const outgoing=await withArrival(db,ready,rendered);
      assertEmailDeliveryEnabled("automated");
      const receipt = await sendGmail(token, {
        recipient: claim.recipient,
        subject: rendered.subject,
        body: outgoing.text,
        html_body: outgoing.html,
      });
      if (!receipt.id)
        throw new Error("Gmail acceptance could not be confirmed.");
      if (await settle("sent", receipt.id)) batchesSent++;
    } catch (error) {
      if (error instanceof EmailDeliveryHeldError && !started) {
        await settle("release");
        break;
      }
      await settle(
        started
          ? error instanceof GmailRateLimited
            ? "rate_limited"
            : "unverified"
          : "retry",
      );
    }
  }
  return { batchesSent };
}
