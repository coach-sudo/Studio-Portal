import { createHash, randomBytes } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import {
  giftMailAvailable,
  sendGiftCommunication,
} from "./_shared/gift-communication";
import {
  giftBookingCookie, giftBookingHash, giftBookingSession, newGiftBookingToken,
  resolvePersonalGift, type PersonalGift,
} from "./_shared/gift-booking-access";
import { sendGiftBookingConfirmation } from "./_shared/gift-booking-communication";
import { giftCoachProfile } from "./_shared/gift-coach-profile";
import { AppError, json } from "./_shared/http";
import { provisionPortalAccount } from "./_shared/portal-access";
import { serviceClient, userClient } from "./_shared/supabase";

const path = "/api/v2/gift-certificates";
const cookie = "coachd_gift_claim";
const secret = () => randomBytes(32).toString("base64url");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const uuid = z.uuid();
const name = z.string().trim().min(2).max(120);
const message = z.string().trim().max(500).optional();
const email = z.string().trim().max(254).email().toLowerCase();
const date = z.iso.date();
const claim = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("self"),
    name,
    email,
    adult: z.literal(true),
    experience: message,
    message,
  }),
  z.object({
    mode: z.literal("guardian"),
    name,
    email,
    actor: name,
    consent: z.literal(true),
  }),
  z.object({
    mode: z.literal("transfer"),
    name,
    email,
    actor: name,
    message,
    recipientEmail: email.optional(),
  }),
]);
const creation = z.object({
  serviceId: uuid,
  title: name,
  occasion: name,
  category: z.enum(["Community promotion", "Raffle", "Complimentary gift"]),
  quantity: z.number().int().min(1).max(100),
  retailMinor: z.number().int().min(0).max(10000000),
  claimBy: date,
  transferable: z.boolean(),
  intendedActor: name.optional(),
  recipientEmail: email.optional(),
  message,
  notes: message,
});
const registration = creation.extend({
  certificateId: z.enum(["HPAC-2026-01", "HPAC-2026-02"]),
  codeHash: z.string().regex(/^[a-f0-9]{64}$/),
  issuedOn: z.literal("2026-12-05"),
  claimBy: z.literal("2027-03-05"),
});
const list = z.object({
  search: z.string().trim().max(100),
  status: z.enum([
    "",
    "issued",
    "transfer_pending",
    "claim_pending",
    "redeemed",
    "revoked",
    "deadline_passed",
  ]),
  page: z.number().int().min(0).max(10000),
});
const reference = z.object({ id: uuid });
const templates = {
  "HPAC-2026-01": {
    title: "The Actor’s Session",
    quantity: 1,
    retailMinor: 6000,
  },
  "HPAC-2026-02": {
    title: "The Actor’s Intensive",
    quantity: 4,
    retailMinor: 24000,
  },
};

export function normalizeGiftCode(value: string) {
  const compact = value.toUpperCase().replace(/[\s-]/g, "");
  if (!/^[a-zA-Z0-9\s-]+$/.test(value)) return undefined;
  return /^(?:[A-Z0-9]{12}|[0-9A-HJKMNP-TV-Z]{24})$/.test(compact)
    ? compact
    : undefined;
}

function issueCode() {
  // Keep the HPAC input compatible while generating 120-bit codes for future gifts.
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const compact = Array.from(
    randomBytes(24),
    (byte) => alphabet[byte & 31],
  ).join("");
  return { display: compact.match(/.{4}/g)!.join("-"), hash: hash(compact) };
}

function invalid() {
  return json(
    {
      message:
        "We couldn’t open this gift. Check the code or ask your coach for help.",
    },
    400,
  );
}

function claimCookie(request: Request, value: string, age: number) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${cookie}=${value}; Max-Age=${age}; Path=${path}/; HttpOnly; SameSite=Strict${secure}`;
}

function claimSession(request: Request) {
  const value = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookie}=`))
    ?.slice(cookie.length + 1);
  return token.safeParse(value).success ? value : undefined;
}

function sessionHash(request: Request) {
  const value = claimSession(request);
  return value ? hash(value) : undefined;
}

const publicActions = new Set([
  "open_code",
  "open_booking",
  "booking_session",
  "resend_booking",
  "open_transfer",
  "submit",
  "verify",
  "correct_email",
  "resend_verification",
]);
const detailActions = new Set([
  "detail",
  "rotate",
  "revoke",
  "reopen",
  "transfer_link",
  "verification_link",
]);

export default async (request: Request, context: Context) => {
  const action = context.params.action;
  const origin = new URL(request.url).origin;
  if (request.method !== "POST")
    return json({ message: "Method not allowed." }, 405);
  if (
    request.headers.get("origin") !== origin ||
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  ) {
    return json({ message: "This request could not be accepted." }, 403);
  }
  try {
    const db = serviceClient();
    if (publicActions.has(action)) {
      const address =
        context.ip ||
        request.headers.get("x-nf-client-connection-ip") ||
        "unknown";
      const { data: allowed, error } = await db.rpc("claim_public_rate_limit", {
        target_key: `gift:${action}:${hash(address)}`,
        target_limit: action === "submit" ? 15 : 12,
        target_window_seconds: 600,
      });
      if (error) throw error;
      if (!allowed)
        return json(
          { message: "Too many attempts. Try again in a few minutes." },
          429,
        );
    }
    const raw = await request.text();
    if (raw.length > 7000)
      return json({ message: "This request is too large." }, 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ message: "This request could not be read." }, 400);
    }
    if (action === "open_booking" || action === "booking_session") {
      let access: PersonalGift | null = null;
      let sessionSecret: string | undefined;
      if (action === "open_booking") {
        const parsed = z.object({ secret: token, session: token }).parse(body);
        const result = await db.rpc("gift_booking_access", {
          p_action: "exchange",
          p: {
            linkHash: giftBookingHash(parsed.secret),
            sessionHash: giftBookingHash(parsed.session),
            existingSessionHash: giftBookingSession(request),
          },
        });
        if (result.error) throw result.error;
        access = result.data as unknown as PersonalGift | null;
        if (access && !access.keepSession) sessionSecret = parsed.session;
      } else {
        const session = giftBookingSession(request);
        if (session) access = await resolvePersonalGift(db, session);
      }
      if (!access)
        return json({ message: "This personal booking link is unavailable. Ask your coach for a fresh link." }, 403);
      const studio = await db.from("studios").select("name,settings").eq("id", access.studioId).single();
      if (studio.error) throw studio.error;
      const [local, domain] = access.contact.email.split("@");
      const coach = giftCoachProfile(studio.data.settings, studio.data.name);
      return json({
        packageId: access.packageId,
        serviceSlug: access.serviceSlug,
        available: access.recipient.available,
        forMinor: access.recipient.isMinor,
        learner: access.recipient.isMinor ? access.recipient.name.split(/\s+/)[0] : undefined,
        maskedEmail: `${local.slice(0, 1)}•••@${domain}`,
        coach: { name: coach.name, title: coach.title, photo: coach.photo, website: coach.website, email: coach.email },
      }, 200, sessionSecret ? { "Set-Cookie": giftBookingCookie(sessionSecret) } : {});
    }
    if (action === "resend_booking") {
      const session = giftBookingSession(request);
      if (!session) return json({ message: "Ask your coach for a fresh booking link." }, 403);
      const { bookingId } = z.object({ bookingId: uuid }).parse(body);
      return json({ delivery: await sendGiftBookingConfirmation(db, session, bookingId, true) });
    }
    let actor: string | null = null;
    if (request.headers.get("authorization")) {
      const { data } = await userClient(request).auth.getUser();
      actor = data.user?.id ?? null;
    }
    if (publicActions.has(action)) {
      if (action === "correct_email" || action === "resend_verification") {
        const value = claimSession(request);
        if (!value) return invalid();
        const session = hash(value);
        if (action === "resend_verification")
          return json({
            delivery: await sendGiftCommunication(db, {
              kind: "verification",
              actor,
              sessionHash: session,
              resend: true,
            }),
          });
        const address = z.object({ email }).parse(body).email;
        const { data, error } = await db.rpc("gift_followup", {
          p_action: "correct",
          p: { sessionHash: session, email: address },
          p_actor: actor,
        });
        if (error) throw error;
        if (!data) return invalid();
        return json(
          {
            ...data,
            delivery: await sendGiftCommunication(db, {
              kind: "verification",
              actor,
              sessionHash: session,
              resend: true,
            }),
          },
          200,
          { "Set-Cookie": claimCookie(request, value, 1200) },
        );
      }
      if (
        action === "open_code" ||
        action === "open_transfer" ||
        action === "verify"
      ) {
        const source = z
          .object({ secret: z.string().max(120) })
          .safeParse(body);
        if (!source.success) return invalid();
        const value =
          action === "open_code"
            ? normalizeGiftCode(source.data.secret)
            : token.safeParse(source.data.secret).data;
        if (!value) return invalid();
        const session = secret();
        if (action === "verify") {
          const { data, error } = await db.rpc("gift_followup", {
            p_action: "verify",
            p: { sourceHash: hash(value) },
            p_actor: actor,
          });
          if (error) throw error;
          return data
            ? json(data)
            : json(
                {
                  message:
                    "This verification link has expired or been replaced. Ask your coach for a fresh link.",
                },
                400,
              );
        }
        const { data, error } = await db.rpc("gift_claim_command", {
          p_action: action,
          p_value: { sourceHash: hash(value), sessionHash: hash(session) },
          p_actor: actor,
        });
        if (error) throw error;
        if (!data) return invalid();
        return json(data, 200, {
          "Set-Cookie": claimCookie(request, session, 1200),
        });
      }
      const session = sessionHash(request);
      if (!session) return invalid();
      const details = claim.parse(body);
      const transfer = details.mode === "transfer" ? secret() : undefined;
      const { data, error } = await db.rpc("gift_claim_command", {
        p_action: action,
        p_value: {
          sessionHash: session,
          claim: details,
          transferHash: transfer ? hash(transfer) : undefined,
        },
        p_actor: actor,
      });
      if (error) throw error;
      if (!data) return invalid();
      const status =
        details.mode === "transfer"
          ? undefined
          : await db.rpc("gift_followup", {
              p_action: "claim_status",
              p: { sessionHash: session },
              p_actor: actor,
            });
      const delivery = status?.data?.verified
        ? "verified"
        : details.mode === "transfer"
          ? transfer && details.recipientEmail && !data.replayed
            ? await sendGiftCommunication(db, {
                kind: "transfer",
                actor,
                sessionHash: session,
                transferSecret: transfer,
              })
            : undefined
          : await sendGiftCommunication(db, {
              kind: "verification",
              actor,
              sessionHash: session,
            });
      return json({
        ...data,
        email: status?.data?.email,
        delivery,
        transferLink:
          transfer && !data.replayed
            ? `${origin}/gift/claim#accept=${transfer}`
            : undefined,
      });
    }
    if (!actor) return json({ message: "Sign in to continue." }, 401);
    if (action === "booking") {
      const { packageId, serviceId } = z
        .object({ packageId: uuid, serviceId: uuid })
        .parse(body);
      const { data, error } = await db.rpc("gift_booking_recipient", {
        p_package: packageId,
        p_service: serviceId,
        p_actor: actor,
      });
      if (error) throw error;
      if (!data)
        return json(
          {
            message:
              "Sign in with the learner’s authorized account to book this gift.",
          },
          403,
        );
      return json(data);
    }
    if (action === "wallet") {
      const { studentId } = z.object({ studentId: uuid }).parse(body);
      const { data, error } = await db.rpc("gift_credit_wallet", {
        p_student: studentId,
        p_actor: actor,
      });
      if (error) throw error;
      return json(data);
    }
    if (action === "send_certificate") {
      const { id, code } = reference
        .extend({ code: z.string().max(120) })
        .parse(body);
      const compact = normalizeGiftCode(code);
      if (!compact) return invalid();
      const review = await db.rpc("gift_followup", {
        p_action: "review",
        p: { id },
        p_actor: actor,
      });
      if (review.error) throw review.error;
      return json({
        delivery: await sendGiftCommunication(db, {
          kind: "certificate",
          actor,
          id,
          privateCode: compact.match(/.{4}/g)?.join("-"),
          resend: true,
        }),
      });
    }
    if (action === "personal_booking_link") {
      const { id } = reference.parse(body);
      const bookingToken = newGiftBookingToken();
      const { data, error } = await db.rpc("gift_booking_access", {
        p_action: "manual_issue", p: { id, actor, linkHash: giftBookingHash(bookingToken) },
      });
      if (error) throw error;
      if (!data) throw AppError.forbidden();
      return json({ link: `${origin}/gift/book#book=${bookingToken}` });
    }
    if (action === "send_verification" || action === "send_approval") {
      const { id } = reference.parse(body);
      const review = await db.rpc("gift_followup", {
        p_action: "review",
        p: { id },
        p_actor: actor,
      });
      if (review.error) throw review.error;
      return json({
        delivery: await sendGiftCommunication(db, {
          kind: action === "send_verification" ? "verification" : "approval",
          actor,
          id,
          resend: true,
        }),
      });
    }
    if (action === "correct_claim_email") {
      const { id, email: address } = reference.extend({ email }).parse(body);
      const { data, error } = await db.rpc("gift_followup", {
        p_action: "correct",
        p: { id, email: address },
        p_actor: actor,
      });
      if (error) throw error;
      return json(data);
    }
    let values: Record<string, unknown>;
    let privateCode: string | undefined;
    let link: string | undefined;
    if (action === "list") values = list.parse(body);
    else if (action === "register") {
      const value = registration.parse(body);
      const expected = templates[value.certificateId];
      if (
        value.title !== expected.title ||
        value.quantity !== expected.quantity ||
        value.retailMinor !== expected.retailMinor ||
        value.occasion !== "HPAC’s Friends & Family Day" ||
        value.category !== "Raffle" ||
        !value.transferable
      )
        throw AppError.validation();
      values = value;
    } else if (action === "create" || action === "rotate") {
      if (action === "rotate") {
        const { data: gift, error } = await db.rpc("gift_manage_command", {
          p_action: "detail",
          p_value: reference.parse(body),
          p_actor: actor,
        });
        if (error) throw error;
        if (Object.hasOwn(templates, gift.certificateId))
          return json(
            { message: "This certificate uses its original printed code." },
            409,
          );
      }
      const code = issueCode();
      privateCode = code.display;
      values =
        action === "create"
          ? {
              ...creation.parse(body),
              certificateId: `GIFT-${z.uuid().parse(request.headers.get("idempotency-key")).toUpperCase()}`,
              codeHash: code.hash,
            }
          : { ...reference.parse(body), codeHash: code.hash };
    } else if (action === "approve" || action === "onboarding") {
      values = reference.extend({ studentId: uuid }).parse(body);
    } else if (action === "extend")
      values = reference.extend({ claimBy: date }).parse(body);
    else if (detailActions.has(action)) {
      values = reference.parse(body);
      if (action === "transfer_link" || action === "verification_link") {
        const invitation = secret();
        values.tokenHash = hash(invitation);
        link = `${origin}/gift/claim#${action === "transfer_link" ? "accept" : "verify"}=${invitation}`;
      }
    } else return json({ message: "Unknown gift action." }, 404);
    if (action === "create" && values.recipientEmail && !values.intendedActor) {
      return json(
        { message: "Enter the name of the person receiving this certificate." },
        422,
      );
    }
    if (action === "create" && values.recipientEmail && privateCode) {
      const { data, error } = await db.rpc("gift_followup", {
        p_action: "create_named",
        p: values,
        p_actor: actor,
      });
      if (error) throw error;
      const delivery = data.replayed
        ? undefined
        : await sendGiftCommunication(db, {
            kind: "certificate",
            actor,
            id: data.id,
            privateCode,
          });
      return json({
        ...data,
        delivery,
        privateCode: data.replayed ? undefined : privateCode,
      });
    }
    if (action === "approve") {
      const { data, error } = await db.rpc("gift_followup", {
        p_action: "approve",
        p: values,
        p_actor: actor,
      });
      if (error) throw error;
      const delivery = await sendGiftCommunication(db, {
        kind: "approval",
        id: String(values.id),
        actor,
      });
      return json({ ...data, delivery });
    }
    const { data, error } = await db.rpc("gift_manage_command", {
      p_action: action,
      p_value: values,
      p_actor: actor,
    });
    if (error) throw error;
    if (action === "onboarding") {
      const access = await provisionPortalAccount(db, {
        studioId: data.studioId,
        studentId: data.studentId,
        accountType: data.accountType,
        expectedRecipient: data.email,
        expectedVersion: data.version,
        resetExisting: false,
        manualVerifiedInvite: true,
      });
      if (access.recipient !== data.email) throw AppError.forbidden();
      if (access.alreadyExisted) {
        const { data: account, error: accountError } = await db
          .from("portal_accounts")
          .select("user_id")
          .eq("student_id", data.studentId)
          .eq("account_type", data.accountType)
          .eq("email", data.email)
          .is("linked_contact_id", null)
          .maybeSingle();
        if (accountError || !account?.user_id)
          throw accountError || AppError.forbidden();
        const existing = await db.auth.admin.getUserById(account.user_id);
        if (
          existing.error ||
          !existing.data.user ||
          existing.data.user.last_sign_in_at ||
          existing.data.user.user_metadata.must_change_password !== true
        )
          throw new Error("REVIEW_REQUIRED");
      }
      return json({ prepared: true });
    }
    if (action === "detail") {
      const review = await db.rpc("gift_followup", {
        p_action: "review",
        p: values,
        p_actor: actor,
      });
      if (review.error) throw review.error;
      return json({
        ...data,
        ...review.data,
        emailAvailable: await giftMailAvailable(db, review.data.studioId),
      });
    }
    return json({
      ...data,
      privateCode: data.replayed ? undefined : privateCode,
      link,
    });
  } catch (error) {
    // Stay inside this response boundary. PostgREST and Zod errors can contain input.
    if (error instanceof z.ZodError || error instanceof AppError)
      return json(
        { message: "Check the required gift details and try again." },
        422,
      );
    const message =
      typeof error === "object" && error && "message" in error
        ? String(error.message)
        : "";
    if (message.includes("MAIL_COOLDOWN"))
      return json(
        {
          message:
            "A verification message is being prepared. Try again in two minutes.",
        },
        429,
      );
    if (message.includes("FORBIDDEN"))
      return json(
        {
          message: "You don’t have access to this gift action.",
        },
        403,
      );
    if (message.includes("REVIEW_REQUIRED"))
      return json(
        {
          message:
            "Review the email verification and the learner’s authorized portal access before approving.",
        },
        409,
      );
    if (message.includes("VERSION_CONFLICT"))
      return json(
        { message: "This gift changed. Refresh its details and try again." },
        409,
      );
    if (message.includes("VALIDATION_FAILED"))
      return json(
        { message: "Check the selected service and claim deadline." },
        422,
      );
    return json(
      {
        message:
          "The gift service is temporarily unavailable. Please try again.",
      },
      503,
    );
  }
};

export const config: Config = { path: "/api/v2/gift-certificates/:action" };
