import type { SupabaseClient } from "@supabase/supabase-js";
import { renderStudioEmail } from "./email-presentation";
import { giftCoachProfile } from "./gift-coach-profile";
import { giftMailAvailable, giftMailEnabled } from "./gift-communication";
import type { PersonalGift } from "./gift-booking-access";
import { googleAccessToken, sendGmail } from "./google";
import { portalOrigin } from "./portal-url";

type BookingMail = PersonalGift & {
  title: string;
  duration: number;
  startsAt: string;
  timezone: string;
  reference: string;
};

export async function sendGiftBookingConfirmation(
  db: SupabaseClient,
  sessionHash: string,
  bookingId: string,
  resend = false,
): Promise<string> {
  if (!giftMailEnabled()) return "unavailable";
  const attempt = crypto.randomUUID();
  const scope = { sessionHash, bookingId, attempt };
  let started = false;
  let providerStarted = false;
  async function finish(status: string) {
    const result = await db.rpc("gift_booking_access", {
      p_action: "mail_finish",
      p: { ...scope, status },
    });
    if (result.error || !result.data)
      throw new Error("Delivery status unavailable");
  }
  try {
    const delivery = await db.rpc("gift_booking_access", {
      p_action: "mail_start",
      p: { ...scope, resend },
    });
    if (delivery.error) return "failed";
    if (!delivery.data?.send) return delivery.data?.status || "unavailable";
    started = true;
    const gift = delivery.data as BookingMail;
    if (!(await giftMailAvailable(db, gift.studioId))) {
      await finish("failed");
      return "unavailable";
    }
    const [studio, account] = await Promise.all([
      db
        .from("studios")
        .select("name,settings")
        .eq("id", gift.studioId)
        .single(),
      db
        .from("portal_accounts")
        .select("must_change_password")
        .eq("studio_id", gift.studioId)
        .eq("user_id", gift.recipientId)
        .eq("student_id", gift.recipient.id)
        .eq("account_type", gift.recipient.isMinor ? "guardian" : "student")
        .eq("email", gift.contact.email)
        .is("linked_contact_id", null)
        .maybeSingle(),
    ]);
    if (studio.error || account.error)
      throw new Error("Portal access unavailable");
    const coach = giftCoachProfile(studio.data.settings, studio.data.name);
    const origin = portalOrigin();
    let action = { label: "Sign in to Coach’D", url: `${origin}/login` };
    if (account.data?.must_change_password) {
      const invitation = await db.auth.admin.generateLink({
        type: "magiclink",
        email: gift.contact.email,
      });
      if (invitation.error || !invitation.data.properties.hashed_token)
        throw new Error("Portal invitation unavailable");
      action = {
        label: "Open my student portal",
        url: `${origin}/gift/claim#login=${invitation.data.properties.hashed_token}`,
      };
    }
    const when = new Intl.DateTimeFormat("en-US", {
      dateStyle: "full",
      timeStyle: "long",
      timeZone: gift.timezone,
    }).format(new Date(gift.startsAt));
    const subject = "You’re booked for your gifted acting lesson!";
    const content = renderStudioEmail({
      heading: subject,
      greeting: `Hey, ${gift.contact.name.trim().split(/\s+/)[0] || "there"}!`,
      message: `${gift.recipient.isMinor ? `You’ve booked a lesson for ${gift.recipient.name}.` : "Your lesson is officially booked."} Use Coach’D with ${gift.contact.email} to see your upcoming lesson, notes and resources. Your lesson’s Google Meet link will appear in the portal when your coach has prepared it.${gift.recipient.available > 0 ? " To book another gifted lesson, open the gift booking page in the same browser or use your portal. Your coach can send a fresh personal link if needed." : ""}`,
      summary: `${gift.title}\n${when}\n${gift.duration} minutes · Virtual\nGift credit applied · $0.00 due\nReference ${gift.reference}\n${gift.recipient.available} gifted ${gift.recipient.available === 1 ? "lesson" : "lessons"} available`,
      primaryAction: action,
      secondaryAction:
        gift.recipient.available > 0
          ? {
              label: "Book another gifted lesson",
              url: `${origin}/gift/book`,
            }
          : undefined,
      coachName: coach.name,
      studioName: studio.data.name,
      contactEmail: coach.email,
    });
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
      subject,
      body: content.text,
      html_body: content.html,
    });
    await finish("accepted");
    return "accepted";
  } catch {
    const status = providerStarted ? "uncertain" : "failed";
    if (started) await finish(status).catch(() => undefined);
    return status;
  }
}
