import { calendarOAuthStudio } from "./calendar-oauth";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { renderStudioEmail } from "./email-presentation";
import { gmailGrantStatus, gmailOAuthConfig } from "./gmail-oauth";
import { googleAccessToken, sendGmail } from "./google";
import { portalOrigin } from "./portal-url";

type Kind = "verification" | "approval" | "transfer" | "certificate";
type DeliveryRequest = {
  kind: Kind;
  actor: string | null;
  id?: string;
  sessionHash?: string;
  resend?: boolean;
  transferSecret?: string;
  privateCode?: string;
};
type GiftMessage = {
  id: string;
  studioId: string;
  title: string;
  claimBy: string;
  quantity: number;
  duration: number;
  currency: string;
  retailMinor: number;
  serviceSlug: string;
  packageId: string | null;
  studentId: string | null;
  contact: {
    email: string;
    name: string;
    mode: string;
    actor?: string;
    message?: string;
  };
};

export function giftMailEnabled() {
  return (
    globalThis.Netlify?.env.get("GIFT_TRANSACTIONAL_EMAIL_ENABLED") ===
      "true" && globalThis.Netlify?.env.get("E2E_EPHEMERAL") !== "true"
  );
}

export async function giftMailAvailable(db: SupabaseClient, studio: string) {
  if (!giftMailEnabled()) return false;
  try {
    const config = gmailOAuthConfig();
    if (
      !config ||
      config.redirect.origin !== portalOrigin() ||
      (await calendarOAuthStudio(db)) !== studio
    )
      return false;
    const grant = await gmailGrantStatus(db, studio, config.clientId);
    return grant?.clientMatches === true && grant.account === config.account;
  } catch {
    return false;
  }
}

export function giftMessageContent(
  kind: Kind,
  gift: GiftMessage,
  origin: string,
  action: { label: string; url: string },
  coachName: string,
  studioName: string,
  privateCode?: string,
) {
  const quantity = `${gift.quantity} × ${gift.duration}-minute virtual acting ${gift.quantity === 1 ? "lesson" : "lessons"}`;
  const deadline = new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(gift.claimBy + "T00:00:00Z"));
  const first = gift.contact.name.trim().split(/\s+/)[0];
  const subject = {
    verification: "One quick step to claim your gifted acting lessons",
    approval:
      gift.quantity === 1
        ? "Your gifted acting lesson is ready to book!"
        : "Your gifted acting lessons are ready to book!",
    transfer: "Someone has gifted you acting lessons!",
    certificate: "Your Coach’D gift certificate",
  }[kind];
  const account = `Use ${gift.contact.email} to sign in and book so Coach’D can find your gift.`;
  const guardian =
    gift.contact.mode === "guardian"
      ? ` Book on behalf of ${gift.contact.actor || "your learner"} using your guardian account.`
      : "";
  const message = {
    verification: `Confirm your email so your coach can review your claim. You’ll hear from us when your gift is ready to book.\n\n${account}`,
    approval: `${action.label === "Activate your account" ? "Activate your account first, then sign in and choose your gifted lesson." : "Sign in and choose your gifted lesson."}${guardian} Choose an available appointment and confirm with your gift credit applied. Your total for the gifted lesson is $0.00.\n\n${account}${gift.quantity > 1 ? " You can book each lesson separately." : ""}`,
    certificate: `Your private redemption code is ${privateCode}. Open the Coach’D claim page and enter the code to see your gift. Keep it private. Use ${gift.contact.email} when claiming. Claim by ${deadline}, Eastern Time.`,
    transfer: `Accept the gift to see the terms and start your claim. A guardian can accept for a minor. Your coach will review the claim after your email is verified.${gift.contact.message ? `\n\nMessage from the gifter: ${gift.contact.message}` : ""}`,
  }[kind];
  return {
    subject,
    ...renderStudioEmail({
      heading: subject,
      greeting: `Hey, ${first || "there"}!`,
      message,
      summary: `${gift.title}\n${quantity}\n${new Intl.NumberFormat("en-US", { style: "currency", currency: gift.currency }).format(gift.retailMinor / 100)} retail value\n$0.00 due for eligible gifted lessons`,
      primaryAction: action,
      secondaryAction: {
        label: "Contact Coach’D",
        url: "https://www.d-a-j.com/",
      },
      coachName,
      studioName,
    }),
  };
}

export async function sendGiftCommunication(
  db: SupabaseClient,
  input: DeliveryRequest,
) {
  if (!giftMailEnabled()) return "unavailable";
  let gift: GiftMessage | undefined;
  let providerStarted = false;
  const attempt = crypto.randomUUID();
  const token =
    input.kind === "certificate"
      ? input.privateCode?.replaceAll("-", "")
      : input.kind === "transfer"
        ? input.transferSecret
        : randomBytes(32).toString("base64url");
  const { actor, kind, id, sessionHash, resend } = input;
  const scope = { kind, id, sessionHash, resend };

  async function finish(status: string) {
    if (!gift) return;
    const result = await db.rpc("gift_followup", {
      p_action: "finish_delivery",
      p: { ...scope, attempt, status },
      p_actor: actor,
    });
    if (result.error) throw result.error;
  }
  try {
    const origin = portalOrigin();
    const config = gmailOAuthConfig();
    if (!config || config.redirect.origin !== origin || !token)
      return "unavailable";
    const started = await db.rpc("gift_followup", {
      p_action: "start_delivery",
      p: {
        ...scope,
        attempt,
        tokenHash: createHash("sha256").update(token).digest("hex"),
      },
      p_actor: actor,
    });
    if (started.error) return "failed";
    if (!started.data?.send) return started.data?.status ?? "unavailable";
    gift = started.data as GiftMessage;
    const grant = await gmailGrantStatus(db, gift.studioId, config.clientId);
    if (
      !grant?.clientMatches ||
      grant.account !== config.account ||
      (await calendarOAuthStudio(db)) !== gift.studioId
    ) {
      await finish("failed");
      return "unavailable";
    }
    const studio = await db
      .from("studios")
      .select("name,settings")
      .eq("id", gift.studioId)
      .single();
    if (studio.error) throw studio.error;
    const settings = studio.data.settings as { coachName?: string } | null;
    const book = `/book/${encodeURIComponent(gift.serviceSlug)}?gift=${gift.packageId}`;
    let action =
      input.kind === "verification"
        ? {
            label: "Verify my email",
            url: `${origin}/gift/claim#verify=${token}`,
          }
        : input.kind === "transfer"
          ? {
              label: "Accept your gift",
              url: `${origin}/gift/claim#accept=${token}`,
            }
          : input.kind === "certificate"
            ? { label: "Claim your gift", url: `${origin}/gift/claim` }
            : {
                label: "Book your gifted lesson",
                url: `${origin}/login?returnTo=${encodeURIComponent(book)}`,
              };
    if (input.kind === "approval" && gift.studentId) {
      const account = await db
        .from("portal_accounts")
        .select("user_id,must_change_password")
        .eq("student_id", gift.studentId)
        .eq("email", gift.contact.email)
        .eq(
          "account_type",
          gift.contact.mode === "guardian" ? "guardian" : "student",
        )
        .is("linked_contact_id", null)
        .maybeSingle();
      if (account.error) throw account.error;
      if (account.data?.must_change_password) {
        const { data, error } = await db.auth.admin.generateLink({
          type: "magiclink",
          email: gift.contact.email,
        });
        if (error || !data.properties.hashed_token)
          throw new Error("Invitation unavailable");
        action = {
          label: "Activate your account",
          url: `${origin}/gift/claim#login=${data.properties.hashed_token}&booking=${encodeURIComponent(book)}`,
        };
      }
    }
    const content = giftMessageContent(
      input.kind,
      gift,
      origin,
      action,
      settings?.coachName || "Darius",
      studio.data.name,
      input.privateCode,
    );
    const google = await googleAccessToken(AbortSignal.timeout(5000), {
      gmailDeliveryStudio: gift.studioId,
    });
    if (!giftMailEnabled()) {
      await finish("failed");
      return "unavailable";
    }
    providerStarted = true;
    await sendGmail(google, {
      recipient: gift.contact.email,
      subject: content.subject,
      body: content.text,
      html_body: content.html,
    });
    await finish("accepted");
    return "accepted";
  } catch {
    const status = providerStarted ? "uncertain" : "failed";
    await finish(status).catch(() => undefined);
    return status;
  }
}
