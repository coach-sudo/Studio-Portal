import { calendarDays, scheduledFormat } from "../../src/domain/publicClasses";
import { publicIntroduction } from "../../src/domain/bookingPage";
import { portalOrigin } from "./_shared/portal-url";
import type { Config, Context } from "@netlify/functions";
import Stripe from "stripe";
import { z } from "zod";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { apiError, correlationId, json } from "./_shared/http";
import { googleAccessToken, googleFreeBusy } from "./_shared/google";
import { availableInstallments } from "../../src/domain/installments";
import { installmentMode } from "./_shared/booking-installments";
import { publicBookingSchema, publicManageBookingSchema } from "./_shared/schemas";
import { serviceClient, userClient } from "./_shared/supabase";
import {
  recurringDates,
  wallParts,
  zonedDateTimeToUtc,
} from "./_shared/timezone";
import { ensureBookingPortalAccess } from "./_shared/portal-access";
import { giftBookingSession, resolvePersonalGift } from "./_shared/gift-booking-access";
import { sendGiftBookingConfirmation } from "./_shared/gift-booking-communication";
import { queueBookingEmails } from "./_shared/booking-email";
import { cancelConfirmedBooking } from "./_shared/booking-cancellation";
import {
  slotIsVisible,
  visibleSlotsPercent,
} from "../../src/domain/availabilityVisibility";
import {
  continuationStart,
  selectRecurringOccurrences,
} from "../../src/domain/recurringOccurrences";
import {
  formatStudioDateTime,
  studioDateKey,
} from "../../src/domain/presentation";
import {
  lessonPaymentState,
  trainingObligations,
} from "../../src/domain/trainingArrangement";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && aEnd > bStart;
const reference = () => `SS-${Math.floor(100000 + Math.random() * 899999)}`;
const integrationIdentifier = () =>
  `studio_${Array.from(randomBytes(8), (value) => String.fromCharCode(97 + (value % 26))).join("")}`;
const TERMS_VERSION = "2026-08-20";
const localSlot = (value: string, timeZone: string) => {
  const date = new Date(value),
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date),
    weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(
      parts.find((item) => item.type === "weekday")?.value || "",
    );
  return {
    weekday,
    minutes:
      Number(parts.find((item) => item.type === "hour")?.value) * 60 +
      Number(parts.find((item) => item.type === "minute")?.value),
  };
};
const timeMinutes = (value: string) => {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
};
async function publicStudioId(db: ReturnType<typeof serviceClient>) {
  const configured = Netlify.env.get("STUDIO_ID");
  if (configured) return configured;
  const slug = Netlify.env.get("STUDIO_SLUG") || "stage-story",
    { data, error } = await db
      .from("studios")
      .select("id")
      .eq("slug", slug)
      .single();
  if (error || !data) throw new Error("SERVICE_NOT_FOUND");
  return data.id as string;
}

type LessonRate = {
  id: string;
  price_minor: number;
  deposit_minor: number | null;
  location_price_adjustments: Record<string, number>;
};

async function bookingLearner(
  userDb: ReturnType<typeof userClient>,
  studio: string,
  student: string,
) {
  const access = await userDb.rpc("can_manage_student_lessons", {
    target_student: student,
  });
  if (access.error || !access.data) throw new Error("FORBIDDEN");
  const result = await userDb
    .from("students")
    .select("id,email,guardian_email,special_pricing_enabled")
    .eq("id", student)
    .eq("studio_id", studio)
    .is("deleted_at", null)
    .maybeSingle();
  if (result.error || !result.data) throw new Error("FORBIDDEN");
  return result.data;
}

async function personalizedRate(
  db: ReturnType<typeof serviceClient>,
  studio: string,
  student: string,
  service: string,
  at: string,
) {
  const result = await db.rpc("read_student_lesson_rate", {
    p_studio: studio,
    p_student: student,
    p_service: service,
    p_at: at,
  });
  if (result.error) throw result.error;
  return result.data as LessonRate | null;
}

async function quoteBookingLesson(request: Request) {
  const input = z
    .object({
      student: z.uuid(),
      service: z.uuid(),
      startsAt: z.iso.datetime(),
      location: z.enum(["google_meet", "in_person"]),
    })
    .parse(Object.fromEntries(new URL(request.url).searchParams));
  const db = serviceClient();
  const studioId = await publicStudioId(db);
  const student = await bookingLearner(
    userClient(request),
    studioId,
    input.student,
  );
  const [service, studio] = await Promise.all([
    db
      .from("booking_services")
      .select(
        "category,price_minor,currency,deposit_minor,deposit_type,deposit_percentage,location_options,location_price_adjustments",
      )
      .eq("id", input.service)
      .eq("studio_id", studioId)
      .eq("published", true)
      .single(),
    db.from("studios").select("settings").eq("id", studioId).single(),
  ]);
  if (service.error || studio.error || !service.data || !studio.data)
    throw new Error("SERVICE_NOT_FOUND");
  if (!service.data.location_options.includes(input.location))
    throw new Error("VALIDATION_FAILED");
  const group = service.data.category === "group_class";
  const rate = group ? null : await personalizedRate(db, studioId, student.id, input.service, input.startsAt);
  const adjustment = group ? 0 : Number(
    rate?.location_price_adjustments?.[input.location] ??
      service.data.location_price_adjustments?.[input.location] ??
      (input.location === "in_person"
        ? studio.data.settings?.bookingDefaults?.inPersonUpchargeMinor
        : 0) ??
      0,
  );
  const amount =
    Number(rate?.price_minor ?? service.data.price_minor) + adjustment;
  const deposit =
    service.data.deposit_type === "full"
      ? amount
      : service.data.deposit_type === "percentage"
        ? Math.round(
            (amount * Number(service.data.deposit_percentage || 0)) / 100,
          )
        : Number(rate?.deposit_minor ?? service.data.deposit_minor);
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new Error("VALIDATION_FAILED: Lesson price is unavailable.");
  return {
    adjustmentMinor: adjustment,
    amountMinor: amount,
    depositMinor: Math.min(amount, deposit),
    standardMinor: group ? amount :
      Number(service.data.price_minor) +
      Number(
        service.data.location_price_adjustments?.[input.location] ??
          (input.location === "in_person"
            ? studio.data.settings?.bookingDefaults?.inPersonUpchargeMinor
            : 0) ??
          0,
      ),
    currency: service.data.currency,
    individualized: Boolean(rate),
  };
}

async function scheduledClasses(db: ReturnType<typeof serviceClient>, studioId: string, rows: {
  id: string; service_id: string; starts_at: string; lesson_ids: string[];
  enrollment_closes_at: string; capacity: number; enrolled: number;
}[]) {
  if (!rows.length) return [];
  const { data, error } = await db
    .from("lessons")
    .select("id,service_id,offering_id,starts_at,ends_at,location_type,status")
    .eq("studio_id", studioId)
    .eq("status", "scheduled")
    .in(
      "offering_id",
      rows.map((row) => row.id),
    );
  if (error) throw error;
  const sessions = (data || []).map((row) => ({
    id: row.id,
    serviceId: row.service_id,
    offeringId: row.offering_id,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    locationType: row.location_type,
    status: row.status,
  }));
  return rows.flatMap(row => {
    const entry = {
      id: row.id,
      serviceId: row.service_id,
      lessonIds: row.lesson_ids,
      startsAt: row.starts_at,
      enrollmentClosesAt: row.enrollment_closes_at,
      capacity: row.capacity,
      enrolled: row.enrolled,
      published: true,
    };
    const format = scheduledFormat(entry, sessions);
    const days = calendarDays(entry, sessions).map(({ startsAt, endsAt }) => ({
      startsAt,
      endsAt,
    }));
    return format ? [{ ...row, days, scheduled_format: format }] : [];
  });
}

async function publicServices(request: Request, context: Context) {
  const db = serviceClient();
  const studioId = await publicStudioId(db),
    [
      { data: studio, error: studioError },
      { data: services, error },
      { data: offerings, error: offeringError },
    ] = await Promise.all([
      db.from("studios").select("name,timezone,settings").eq("id", studioId).single(),
      db
        .from("booking_services")
        .select(
          "id,slug,name,description,category,duration_minutes,price_minor,deposit_minor,deposit_type,deposit_percentage,balance_due_timing,balance_due_hours,auto_charge_balance,currency,capacity,location_options,default_location,recurrence_options,payment_policies,buffer_before_minutes,buffer_after_minutes,buffer_by_location,location_price_adjustments,minimum_notice_hours,booking_horizon_days,slot_interval_minutes,policy,policy_version,version,updated_at",
        )
        .eq("studio_id", studioId)
        .eq("published", true)
        .neq("category", "course")
        .order("price_minor"),
      db
        .from("service_offerings")
        .select(
          "id,service_id,starts_at,ends_at,enrollment_closes_at,capacity,enrolled,lesson_ids,version,updated_at",
        )
        .eq("studio_id", studioId)
        .eq("published", true)
        .gt("enrollment_closes_at", new Date().toISOString())
        .order("starts_at"),
    ]);
  if (studioError || error || offeringError)
    throw studioError || error || offeringError;
  let personalizedStudentId: string | undefined;
  const requestedStudent = new URL(request.url).searchParams.get("student");
  if (requestedStudent || request.headers.has("authorization")) {
    const userDb = userClient(request);
    const { data: auth } = await userDb.auth.getUser();
    if (requestedStudent) {
      const learner = await bookingLearner(
        userDb,
        studioId,
        z.uuid().parse(requestedStudent),
      );
      if (learner.special_pricing_enabled) personalizedStudentId = learner.id;
    } else if (auth.user) {
      const own = await userDb
        .from("students")
        .select("id,special_pricing_enabled")
        .eq("studio_id", studioId)
        .eq("user_id", auth.user.id)
        .is("deleted_at", null)
        .limit(2);
      if (
        !own.error &&
        own.data?.length === 1 &&
        own.data[0].special_pricing_enabled
      )
        personalizedStudentId = own.data[0].id;
    }
  }
  const branding = { ...(studio.settings?.branding || {}) };
  delete branding.coachProfilePhotoUrl;
  delete branding.coachProfilePhotoStoragePath;
  delete branding.coachProfilePhotoPosition;
  const bookingPage = { ...studio.settings?.bookingPage };
  async function publicPhoto(path: unknown) {
    if (typeof path !== "string" || !path.startsWith(studioId + "/")) return;
    const { data: image } = await db.from("file_assets").select("id")
      .eq("studio_id", studioId)
      .eq("storage_path", path)
      .eq("visibility", "public_actor")
      .is("owner_student_id", null)
      .in("mime_type", ["image/jpeg", "image/png", "image/webp"])
      .maybeSingle();
    if (!image) return;
    const { data } = await db.storage.from("studio-materials").createSignedUrl(path, 3600);
    return data?.signedUrl;
  }
  const path = bookingPage.headshotStoragePath;
  async function publicLogo() {
    if (!branding.logoStoragePath) return;
    delete branding.logoUrl;
    const { data: signed } = await db.storage
      .from("studio-materials")
      .createSignedUrl(branding.logoStoragePath, 3600);
    if (signed?.signedUrl) branding.logoUrl = signed.signedUrl;
  }
  async function loadPricing() {
    const pricingRules = new Map<string, LessonRate>();
    if (personalizedStudentId) {
      const at = new Date().toISOString();
      await Promise.all(
        (services ?? []).filter(item => item.category !== "group_class").map(async ({ id }) => {
          const rate = await personalizedRate(
            db,
            studioId,
            personalizedStudentId!,
            id,
            at,
          );
          if (rate) pricingRules.set(id, rate);
        }),
      );
    }
    return pricingRules;
  }
  const [pricingRules, arrival, scheduled, banner, portrait] = await Promise.all([
    loadPricing(),
    services?.some(item => item.location_options.includes("in_person"))
      ? db.rpc("ip01_arrival", { p: { op: "public", studio: studioId } }).then(result => result.data)
      : null,
    scheduledClasses(db, studioId, offerings || []),
    publicPhoto(bookingPage.classHeaderStoragePath),
    bookingPage.showCoachIntro !== false && !bookingPage.hideHeadshot
      ? publicPhoto(path) : undefined,
    publicLogo(),
  ]);
  const normalizedServices = (services || [])
      .map((item) => {
        const rate = pricingRules.get(item.id);
        return {
          ...item,
          location_options:item.location_options.filter((v:string)=>v!=="in_person"||arrival),
          default_location:!arrival&&item.default_location==="in_person"?"google_meet":item.default_location,
          payment_policies: item.payment_policies.filter(
            (policy: string) => policy !== "installments" ||
              (studio.settings?.bookingDefaults?.installments?.enabled === true &&
                item.payment_policies.includes("pay_now") && !!installmentMode(context)),
          ),
          price_minor: Number(rate?.price_minor ?? item.price_minor),
          deposit_minor: Number(rate?.deposit_minor ?? item.deposit_minor),
          location_price_adjustments: item.category === "group_class" ? {} : {
            google_meet: 0,
            in_person: Number(
              studio.settings?.bookingDefaults?.inPersonUpchargeMinor || 0,
            ),
            ...(item.location_price_adjustments || {}),
            ...(rate?.location_price_adjustments || {}),
          },
          personalized: Boolean(rate),
        };
      })
      .filter((item) => item.location_options.length>0 && item.payment_policies.length > 0);
  const dates = scheduled.flatMap(date => {
    const service = normalizedServices.find(item => item.id === date.service_id);
    if (!service || service.category !== "group_class" ||
        !service.location_options.includes(date.scheduled_format) ||
        Date.parse(date.starts_at) > Date.now() + service.booking_horizon_days * 86400000)
      return [];
    return [{ ...date, title: service.name, description: service.description }];
  });
  delete bookingPage.classHeaderStoragePath;
  bookingPage.classHeaderUrl = banner;
  if (!banner) delete bookingPage.classHeaderAlt;
  delete bookingPage.giftCoachIntro;
  delete bookingPage.headshotStoragePath;
  delete bookingPage.headshotUrl;
  const intro = publicIntroduction(studio.settings || {});
  if (bookingPage.showCoachIntro !== false) {
    bookingPage.coachBio = intro.bio;
    bookingPage.headshotUrl = path ? portrait : intro.photo;
    if (path && !bookingPage.headshotUrl) bookingPage.hideHeadshot = true;
  } else delete bookingPage.coachBio;
  return {
    studio: {
      arrival,
      name: studio.name,
      timezone: studio.timezone,
      coachName: studio.settings?.coachName,
      branding,
      bookingCopy: studio.settings?.bookingCopy,
      bookingPage,
      bookingDefaults: studio.settings?.bookingDefaults,
      contactEmail: studio.settings?.contactEmail,
    },
    services: normalizedServices.filter(service => service.category === "private" ||
      dates.some(date => date.service_id === service.id)),
    offerings: dates,
  };
}

async function availability(url: URL) {
  const serviceId = url.searchParams.get("serviceId");
  if (!serviceId) throw new Error("VALIDATION_FAILED: serviceId is required.");
  const from = new Date(url.searchParams.get("from") || Date.now());
  if (Number.isNaN(from.getTime()))
    throw new Error("VALIDATION_FAILED: from must be an ISO timestamp.");
  const db = serviceClient(),
    studioId = await publicStudioId(db),
    { data: service, error: serviceError } = await db
      .from("booking_services")
      .select("*")
      .eq("id", serviceId)
      .eq("studio_id", studioId)
      .eq("published", true)
      .single();
  if (serviceError || !service)
    throw serviceError || new Error("SERVICE_NOT_FOUND");
  if (service.category === "group_class") return [];
  const absoluteHorizon =
    Date.now() + Number(service.booking_horizon_days) * 86400000;
  if (from.getTime() > absoluteHorizon) return [];
  const horizon = new Date(
    Math.min(from.getTime() + 45 * 86400000, absoluteHorizon),
  );
  const [
    busy,
    { data: rules, error: rulesError },
    { data: exceptions, error: exceptionsError },
    { data: lessons, error: lessonsError },
    { data: holds, error: holdsError },
    { data: studio, error: studioError },
  ] = await Promise.all([
    googleAccessToken().then((token) =>
      googleFreeBusy(token, from.toISOString(), horizon.toISOString()),
    ),
    db
      .from("availability_rules")
      .select("*")
      .eq("studio_id", studioId)
      .or(`service_id.is.null,service_id.eq.${serviceId}`)
      .eq("active", true),
    db
      .from("availability_exceptions")
      .select("*")
      .eq("studio_id", studioId)
      .or(`service_id.is.null,service_id.eq.${serviceId}`)
      .gte("ends_at", from.toISOString()),
    db
      .from("lessons")
      .select("starts_at,ends_at,status")
      .eq("studio_id", studioId)
      .eq("status", "scheduled")
      .gte("ends_at", from.toISOString()),
    db
      .from("booking_holds")
      .select("starts_at,ends_at")
      .eq("studio_id", studioId)
      .eq("status", "active")
      .gt("expires_at", new Date().toISOString()),
    db.from("studios").select("settings").eq("id", studioId).single(),
  ]);
  if (rulesError || exceptionsError || lessonsError || holdsError || studioError)
    throw rulesError || exceptionsError || lessonsError || holdsError || studioError;
  const blocks = [
    ...(lessons || []),
    ...(holds || []),
    ...busy,
    ...(exceptions || []).filter((item) => item.kind === "unavailable"),
  ].map((item: any) => ({
    start: new Date(item.starts_at || item.start).getTime(),
    end: new Date(item.ends_at || item.end).getTime(),
  }));
  const windows: { start: number; end: number }[] = [];
  for (const rule of rules || []) {
    const zone = rule.timezone || "America/New_York",
      first = wallParts(from, zone),
      [sh, sm] = String(rule.starts_at_local).split(":").map(Number),
      [eh, em] = String(rule.ends_at_local).split(":").map(Number);
    for (let day = 0; day < 45; day++) {
      const localDay = new Date(
        Date.UTC(first.year, first.month - 1, first.day + day),
      );
      if (localDay.getUTCDay() !== rule.weekday) continue;
      const date = {
        year: localDay.getUTCFullYear(),
        month: localDay.getUTCMonth() + 1,
        day: localDay.getUTCDate(),
      };
      windows.push({
        start: zonedDateTimeToUtc(
          { ...date, hour: sh, minute: sm },
          zone,
        ).getTime(),
        end: zonedDateTimeToUtc(
          { ...date, hour: eh, minute: em },
          zone,
        ).getTime(),
      });
    }
  }
  for (const item of (exceptions || []).filter(
    (value) => value.kind === "available",
  ))
    windows.push({
      start: new Date(item.starts_at).getTime(),
      end: new Date(item.ends_at).getTime(),
    });
  const unique = new Map<string, { startsAt: string; endsAt: string }>();
  for (const window of windows) {
    for (
      let cursor = window.start;
      cursor + service.duration_minutes * 60000 <= window.end;
      cursor += service.slot_interval_minutes * 60000
    ) {
      const slotEnd = cursor + service.duration_minutes * 60000;
      if (
        cursor > Date.now() + service.minimum_notice_hours * 3600000 &&
        cursor <= horizon.getTime() &&
        !blocks.some((block) =>
          overlaps(
            cursor - service.buffer_before_minutes * 60000,
            slotEnd + service.buffer_after_minutes * 60000,
            block.start,
            block.end,
          ),
        )
      ) {
        const value = {
          startsAt: new Date(cursor).toISOString(),
          endsAt: new Date(slotEnd).toISOString(),
        };
        unique.set(value.startsAt, value);
      }
    }
  }
  return [...unique.values()]
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .filter((slot) => slotIsVisible(serviceId, slot.startsAt, visibleSlotsPercent(studio?.settings?.bookingDefaults?.visibleSlotsPercent)))
    .slice(0, 1000);
}

async function createBooking(request: Request, context: Context) {
  const idempotency = request.headers.get("idempotency-key") || randomUUID(),
    raw = await request.json(),
    input = publicBookingSchema.parse(raw),
    db = serviceClient(),
    requestHash = hash(JSON.stringify(raw));
  const personal = request.headers.get("x-gift-booking") === "personal";
  const sessionHash = personal ? giftBookingSession(request) : undefined;
  const personalGift = sessionHash ? await resolvePersonalGift(db, sessionHash) : null;
  if (personal && (request.headers.get("origin") !== new URL(request.url).origin ||
      !personalGift || personalGift.packageId !== input.giftPackageId ||
      personalGift.serviceId !== input.serviceId)) {
    throw new Error("FORBIDDEN: Ask your coach for a fresh personal booking link.");
  }
  const giftActor = input.giftPackageId && !personal
    ? (await userClient(request).auth.getUser()).data.user?.id : undefined;
  if (input.giftPackageId && !personalGift && !giftActor) throw new Error("FORBIDDEN");
  const giftRecipient = personalGift?.recipient ?? (input.giftPackageId && giftActor
    ? await db.rpc("gift_booking_recipient", {
        p_package: input.giftPackageId, p_service: input.serviceId, p_actor: giftActor,
      }).then(({ data, error }) => { if (error) throw error; return data; })
    : null);
  if (input.giftPackageId && !giftRecipient) throw new Error("FORBIDDEN");
  const idempotencyKey = input.giftPackageId
    ? `public-booking:gift:${hash(`${sessionHash || giftActor}:${input.giftPackageId}:${idempotency}`)}`
    : `public-booking:${idempotency}`;
  async function recoverPersonalBooking() {
    if (!sessionHash || !personalGift) return undefined;
    const { data } = await db.from("bookings").select("id,reference")
      .eq("studio_id", personalGift.studioId).eq("student_id", personalGift.recipient.id)
      .eq("service_id", personalGift.serviceId).eq("starts_at", input.startsAt)
      .eq("status", "confirmed").eq("policy_snapshot->>giftPackageId", personalGift.packageId)
      .eq("policy_snapshot->>giftBookingGrant", hash(sessionHash)).limit(1).maybeSingle();
    return data ? {
      bookingId: data.id, reference: data.reference, status: "confirmed",
      remaining: personalGift.recipient.available,
    } : undefined;
  }
  if (!input.reviewOnly) {
    const { data: existing } = await db
      .from("idempotency_keys")
      .select("request_hash,response")
      .eq("key", idempotencyKey)
      .maybeSingle();
    if (existing) {
      if (existing.request_hash !== requestHash)
        throw new Error(
          "VALIDATION_FAILED: Idempotency key was reused with different booking details.",
        );
      if (existing.response) return existing.response;
      const recovered = await recoverPersonalBooking();
      if (recovered) return recovered;
      throw new Error("BOOKING_PROCESSING");
    }
    const recovered = await recoverPersonalBooking();
    if (recovered) return recovered;
    const { error: claimError } = await db.from("idempotency_keys").insert({
      key: idempotencyKey,
      command: "public_booking",
      request_hash: requestHash,
      response: null,
    });
    if (claimError) {
      const { data: claimed } = await db
        .from("idempotency_keys")
        .select("request_hash,response")
        .eq("key", idempotencyKey)
        .maybeSingle();
      if (claimed && claimed.request_hash !== requestHash)
        throw new Error("VALIDATION_FAILED: Idempotency key was reused with different booking details.");
      if (claimed?.response) return claimed.response;
      const recovered = await recoverPersonalBooking();
      if (recovered) return recovered;
      throw new Error("BOOKING_PROCESSING");
    }
  }
  const finish = async (result: Record<string, unknown>) => {
    await db
      .from("idempotency_keys")
      .update({ response: result })
      .eq("key", idempotencyKey);
    return result;
  };
  let createdHoldIds: string[] = [],
    createdBookingId: string | undefined,
    createdSeriesId: string | undefined,
    createdCheckoutId: string | undefined,
    claimedDiscountId: string | undefined;
  try {
    const studioId = await publicStudioId(db),
      { data: service, error: serviceError } = await db
        .from("booking_services")
        .select("*")
        .eq("id", input.serviceId)
        .eq("studio_id", studioId)
        .eq("published", true)
        .single();
    if (personalGift && personalGift.studioId !== studioId) throw new Error("FORBIDDEN");
    if (serviceError || !service)
      throw new Error("VALIDATION_FAILED: Service is unavailable.");
    if (input.referralCode) {
      const { data: referrer, error: referralError } = await db.from("students")
        .select("id,email,guardian_email")
        .eq("studio_id", studioId)
        .eq("referral_code", input.referralCode)
        .is("deleted_at", null)
        .maybeSingle();
      if (referralError || !referrer)
        throw new Error("VALIDATION_FAILED: This referral link is unavailable.");
      const referrerEmails = [referrer.email, referrer.guardian_email]
        .filter(Boolean).map((value: string) => value.trim().toLowerCase());
      if (referrerEmails.includes(input.guestEmail) ||
        (input.guardianEmail && referrerEmails.includes(input.guardianEmail.trim().toLowerCase())))
        throw new Error("VALIDATION_FAILED: You cannot use your own referral link.");
    }
    const { data: studio, error: studioError } = await db
      .from("studios")
      .select("timezone,settings")
      .eq("id", studioId)
      .single();
    if (studioError || !studio)
      throw studioError || new Error("SERVICE_NOT_FOUND");
    const bookingTimezone = studio.timezone || "America/New_York";
    let authenticatedStudent: any = null,
      pricingRule: LessonRate | null = null;
    let authenticatedActor: string | undefined;
    try {
      const userDb = userClient(request),
        { data: auth } = await userDb.auth.getUser();
      authenticatedActor = auth.user?.id;
      if (input.continuation) {
        const { sourceSeriesId, studentId } = input.continuation;
        const permission = await userDb.rpc("can_manage_student_lessons",{ target_student: studentId });
        if (!auth.user || permission.error || !permission.data)
          throw new Error("FORBIDDEN: Sign in with scheduling access for this student.");
        if (input.reviewOnly) {
          const viewer = await userDb.rpc("can_view_student_schedule", { target_student: studentId });
          if (viewer.error || !viewer.data)
            throw new Error("FORBIDDEN: Schedule viewing is required for this review.");
        }
        const [source, lessons, student, extension] = await Promise.all([
          db.from("recurring_series").select("kind,status,cadence,ends_on,recurrence_rule").eq("id",sourceSeriesId)
            .eq("student_id",studentId).eq("studio_id",studioId).eq("service_id",service.id).maybeSingle(),
          db.from("lessons").select("starts_at,ends_at,status").eq("studio_id",studioId)
            .eq("student_id",studentId).eq("series_id",sourceSeriesId).order("starts_at",{ascending:false}).limit(1),
          db.from("students").select("id,email,guardian_email,special_pricing_enabled").eq("id",studentId).eq("studio_id",studioId).maybeSingle(),
          db.from("recurring_series").select("id").eq("student_id",studentId).eq("studio_id",studioId)
            .eq("recurrence_rule->>sourceSeriesId",sourceSeriesId).neq("status","cancelled").limit(1).maybeSingle(),
        ]);
        if (source.error || lessons.error || student.error || extension.error)
          throw source.error || lessons.error || student.error || extension.error;
        const verifiedStart = source.data && continuationStart({
          kind: source.data.kind, status: source.data.status, cadence: source.data.cadence,
          endsOn: source.data.ends_on, recurrenceRule: source.data.recurrence_rule,
        }, (lessons.data || []).map((lesson) => ({
          startsAt: lesson.starts_at, endsAt: lesson.ends_at, status: lesson.status,
        })), bookingTimezone, Number(service.duration_minutes));
        if (!verifiedStart || !student.data || extension.data ||
          input.recurrence !== source.data?.cadence || Date.parse(input.startsAt) !== Date.parse(verifiedStart))
          throw new Error("INVALID_TRANSITION: The series changed or needs review. Open your schedule to check the current dates.");
        authenticatedStudent = student.data;
      }
      if (auth.user) {
        if (
          input.studentId &&
          input.continuation &&
          input.studentId !== input.continuation.studentId
        )
          throw new Error("FORBIDDEN");
        if (!input.continuation && input.studentId) {
          authenticatedStudent = await bookingLearner(
            userDb,
            studioId,
            input.studentId,
          );
          const studentEmail = authenticatedStudent.email?.toLowerCase();
          const guardianEmail =
            authenticatedStudent.guardian_email?.toLowerCase();
          if (
            studentEmail &&
            input.guestEmail !== studentEmail &&
            input.guestEmail !== guardianEmail
          )
            throw new Error(
              "VALIDATION_FAILED: Use the selected learner’s saved email.",
            );
        } else if (!input.continuation) {
          const { data: visible } = await userDb
            .from("students")
            .select("id,email,guardian_email,special_pricing_enabled")
            .eq("studio_id", studioId)
            .is("deleted_at", null);
          const emails = [input.guestEmail, input.guardianEmail]
            .filter(Boolean)
            .map((value) => value!.toLowerCase());
          const matches = (visible ?? []).filter((row) =>
            [row.email, row.guardian_email].some(
              (value) => value && emails.includes(value.toLowerCase()),
            ),
          );
          if (matches.length === 1)
            authenticatedStudent = await bookingLearner(
              userDb,
              studioId,
              matches[0].id,
            ).catch(() => null);
        }
        if (service.category !== "group_class" && authenticatedStudent?.special_pricing_enabled)
          pricingRule = await personalizedRate(
            db,
            studioId,
            authenticatedStudent.id,
            service.id,
            input.startsAt,
          );
      } else if (input.studentId) {
        throw new Error("FORBIDDEN");
      }
    } catch (error) {
      if (input.continuation || input.studentId || authenticatedStudent)
        throw error;
      // Anonymous booking remains available at public pricing.
    }
    if(input.location==="in_person"){
      const location=await db.rpc("ip01_arrival",{p:{op:"public",studio:studioId}});
      if(!location.data)throw new Error("VALIDATION_FAILED: In-person booking is unavailable. Choose another format or contact the studio.");
      if(input.arrivalRevision!==location.data.revision)throw new Error("VERSION_CONFLICT: Studio information changed. Refresh and review the location.");
    }
    const preferences = studio.settings?.bookingDefaults || {};
    if (preferences.requirePhone && !input.guestPhone)
      throw new Error(
        "VALIDATION_FAILED: A phone number is required for this studio.",
      );
    if (
      preferences.allowRecurring === false &&
      service.category === "private" &&
      input.recurrence !== "none"
    )
      throw new Error(
        "VALIDATION_FAILED: Recurring booking is not currently available.",
      );
    if (
      preferences.allowPayLater === false &&
      input.paymentPolicy === "pay_later"
    )
      throw new Error(
        "VALIDATION_FAILED: Pay later is not currently available.",
      );
    if (
      !service.location_options.includes(input.location) ||
      !service.payment_policies.includes(input.paymentPolicy) ||
      !service.recurrence_options.includes(input.recurrence) ||
      (service.category === "group_class" && (!input.offeringId || input.recurrence !== "none")) ||
      (service.category === "private" && input.offeringId) ||
      (input.paymentPolicy === "deposit" && Number(service.deposit_minor) <= 0)
    )
      throw new Error(
        "VALIDATION_FAILED: This service does not support that option.",
      );
    const start = new Date(input.startsAt),
      end = new Date(input.endsAt),
      expectedEnd = start.getTime() + Number(service.duration_minutes) * 60000;
    if (
      (service.category !== "group_class" &&
        Math.abs(end.getTime() - expectedEnd) > 1000) ||
      start.getTime() >
        Date.now() + Number(service.booking_horizon_days) * 86400000
    )
      throw new Error(
        "VALIDATION_FAILED: The requested time is outside this service's booking rules.",
      );
    let classDayCount = 0;
    let offeringOccurrenceCount = 1;
    if (input.offeringId) {
      const { data: offering, error: offeringError } = await db
        .from("service_offerings")
        .select(
          "id,service_id,starts_at,enrollment_closes_at,capacity,enrolled,lesson_ids",
        )
        .eq("id", input.offeringId)
        .eq("studio_id", studioId)
        .eq("service_id", service.id)
        .eq("published", true)
        .single();
      if (
        offeringError ||
        !offering ||
        new Date(offering.enrollment_closes_at) <= new Date() ||
        new Date(offering.starts_at).getTime() !== start.getTime() ||
        offering.enrolled >= offering.capacity
      )
        throw new Error("OFFERING_FULL");
      if (service.category === "group_class") {
        const [date] = await scheduledClasses(db, studioId, [offering]);
        if (
          !date ||
          date.scheduled_format !== input.location ||
          Date.parse(date.days[0].endsAt) !== end.getTime()
        )
          throw new Error("OFFERING_FULL");
        classDayCount = date.days.length;
      }
      offeringOccurrenceCount = Math.max(1, offering.lesson_ids?.length || 1);
    }
    const proposedCount =
      input.offeringId && service.category === "course"
        ? offeringOccurrenceCount
        : input.recurrence === "none" || service.category !== "private"
          ? 1
          : input.occurrenceCount || 6;
    const proposedStarts =
      input.offeringId || input.recurrence === "none"
        ? [input.startsAt]
        : recurringDates(input.startsAt, input.recurrence, proposedCount, bookingTimezone);
    const skippedStarts = input.skippedOccurrenceStarts ?? [];
    if (skippedStarts.length && service.category !== "private")
      throw new Error(
        "VALIDATION_FAILED: Only private series support skipped dates.",
      );
    const occurrenceStarts = selectRecurringOccurrences(
      proposedStarts,
      skippedStarts,
    );
    if (
      (skippedStarts.length || input.continuation) &&
      occurrenceStarts.some(
        (date) =>
          Date.parse(date) >
          Date.now() + Number(service.booking_horizon_days) * 86400000,
      )
    )
      throw new Error(
        "VALIDATION_FAILED: One or more dates are beyond the booking window. Change the number of lessons or skip those dates.",
      );
    const occurrenceCount = input.offeringId
      ? proposedCount
      : occurrenceStarts.length;
    if (
      service.category !== "group_class" &&
      authenticatedStudent?.special_pricing_enabled &&
      occurrenceStarts.length > 1 &&
      input.paymentPolicy !== "credits"
    ) {
      const results = await db.rpc("review_lesson_rate_dates", {
        p_studio: studioId,
        p_student: authenticatedStudent.id,
        p_service: service.id,
        p_dates: occurrenceStarts,
      });
      if (results.error) throw results.error;
      const quoted = results.data as { rate: LessonRate | null }[];
      if (quoted.length !== occurrenceStarts.length)
        throw new Error(
          "VALIDATION_FAILED: Could not check prices for those dates.",
        );
      const equivalent = (rate: LessonRate | null) =>
        JSON.stringify([
          Number(rate?.price_minor ?? service.price_minor),
          Number(
            rate?.location_price_adjustments?.[input.location] ??
              service.location_price_adjustments?.[input.location] ??
              (input.location === "in_person"
                ? studio.settings?.bookingDefaults?.inPersonUpchargeMinor
                : 0) ??
              0,
          ),
          service.deposit_type === "fixed"
            ? Number(rate?.deposit_minor ?? service.deposit_minor)
            : null,
        ]);
      const first = equivalent(quoted[0].rate);
      if (quoted.some(({ rate }) => equivalent(rate) !== first))
        throw new Error(
          "VALIDATION_FAILED: The lesson rate changes during these dates. Choose dates with the same rate or ask your coach to schedule the series.",
        );
      pricingRule = quoted[0].rate;
    }
    const locationUpcharge = service.category === "group_class" ? 0 : Number(
      pricingRule?.location_price_adjustments?.[input.location] ??
        service.location_price_adjustments?.[input.location] ??
        (input.location === "in_person"
          ? studio.settings?.bookingDefaults?.inPersonUpchargeMinor
          : 0) ??
        0,
    );
    const unitPrice =
      Number(pricingRule?.price_minor ?? service.price_minor) +
      locationUpcharge;
    const plan = input.paymentPolicy === "installments"
      ? availableInstallments(preferences.installments, unitPrice, input.startsAt, bookingTimezone)
          .find(option => option.cadence === input.installmentAgreement?.cadence)
      : null;
    if (input.paymentPolicy === "installments" && (
      !plan || !installmentMode(context) || !service.payment_policies.includes("pay_now") ||
      !["private", "group_class"].includes(service.category) ||
      input.quotedUnitMinor !== unitPrice || input.installmentAgreement?.currency !== service.currency ||
      input.installmentAgreement?.cadence !== plan.cadence ||
      JSON.stringify(input.installmentAgreement.payments) !== JSON.stringify(plan.payments)
    )) throw new Error("VALIDATION_FAILED: This payment plan is no longer available. Refresh to check dates and prices, or pay in full.");
    if (
      (input.reviewUnitMinor !== undefined &&
        input.reviewUnitMinor !== unitPrice) ||
      (input.quotedUnitMinor !== undefined &&
        input.quotedUnitMinor !== unitPrice)
    )
      throw new Error(
        "VERSION_CONFLICT: The lesson price changed. Review the price again.",
      );
    const firstOccurrenceAt = occurrenceStarts[0];
    const firstOccurrenceEndsAt = classDayCount
      ? end.toISOString()
      : new Date(
          Date.parse(firstOccurrenceAt) +
            Number(service.duration_minutes) * 60000,
        ).toISOString();
    const lastEnd = new Date(Date.parse(occurrenceStarts.at(-1)!) +
      Number(service.duration_minutes) * 60000).toISOString();
    if (!input.offeringId) {
      const availabilityUrl = new URL(request.url);
      availabilityUrl.searchParams.set("serviceId", service.id);
      availabilityUrl.searchParams.set(
        "from",
        new Date(
          Math.max(Date.now(), Date.parse(firstOccurrenceAt) - 86400000),
        ).toISOString(),
      );
      const available = await availability(availabilityUrl);
      if (
        !available.some(
          (slot) =>
            Date.parse(slot.startsAt) === Date.parse(firstOccurrenceAt) &&
            Date.parse(slot.endsAt) === Date.parse(firstOccurrenceEndsAt),
        )
      )
        throw new Error("SLOT_UNAVAILABLE");
    }
    if (giftRecipient) {
      if (giftRecipient.available < 1) throw new Error("CREDIT_UNAVAILABLE");
      authenticatedStudent = giftRecipient;
      // Resolve identity and contact details from the authorized learner, not the form.
      input.guestName = giftRecipient.name;
      input.guestEmail = giftRecipient.email;
      input.forMinor = giftRecipient.isMinor;
      input.guardianName = giftRecipient.isMinor ? giftRecipient.guardianName : undefined;
      input.guardianEmail = giftRecipient.isMinor ? giftRecipient.guardianEmail : undefined;
      if (personalGift && !preferences.requirePhone) input.guestPhone = undefined;
    } else if (input.paymentPolicy === "credits") {
      const authenticated = userClient(request);
      const {
        data: { user },
        error: userError,
      } = await authenticated.auth.getUser();
      if (userError || !user)
        throw new Error("FORBIDDEN: Sign in to use an existing package.");
      const { data: student } = await authenticated
        .from("students")
        .select("id,email")
        .eq("studio_id", service.studio_id)
        .ilike("email", input.guestEmail)
        .single();
      if (!student)
        throw new Error(
          "FORBIDDEN: This sign-in is not linked to the student being booked.",
        );
      if (student.email?.toLowerCase() !== input.guestEmail.toLowerCase())
        throw new Error("FORBIDDEN: This sign-in is not linked to the student being booked.");
      const { data: eligibility, error } = await db.rpc("wave3_booking_credit_check", {
        p_actor: user.id,
        p_student: student.id,
        p_service: service.id,
        p_starts: occurrenceStarts,
        p_offering: input.offeringId || null,
        p_location: input.location,
      });
      if (error) throw error;
      authenticatedStudent = student;
      if (eligibility === "review")
        throw new Error("INVALID_TRANSITION: Ask the studio to review the eligible shared packages.");
      if (eligibility !== "eligible")
        throw new Error(
          "VALIDATION_FAILED: No eligible package has enough credits for these lessons.",
        );
    }
    if (occurrenceStarts.length > 1 || (input.location === "in_person" && !input.offeringId)) {
      const [
        { data: rules, error: ruleError },
        { data: exceptions, error: exceptionError },
      ] = await Promise.all([
        db
          .from("availability_rules")
          .select("weekday,starts_at_local,ends_at_local,timezone")
          .eq("studio_id", studioId)
          .or(`service_id.is.null,service_id.eq.${service.id}`)
          .eq("active", true),
        db
          .from("availability_exceptions")
          .select("starts_at,ends_at,kind")
          .eq("studio_id", studioId)
          .or(`service_id.is.null,service_id.eq.${service.id}`)
          .gte("ends_at", occurrenceStarts[0])
          .lte("starts_at", lastEnd),
      ]);
      if (ruleError || exceptionError) throw ruleError || exceptionError;
      for (const value of occurrenceStarts) {
        if (!slotIsVisible(service.id, value, visibleSlotsPercent(preferences.visibleSlotsPercent)))
          throw new Error("SLOT_UNAVAILABLE");
        const occurrenceEnd = new Date(
            new Date(value).getTime() +
              Number(service.duration_minutes) * 60000,
          ).getTime(),
          withinRule = (rules || []).some((rule) => {
            const local = localSlot(value, rule.timezone);
            return (
              local.weekday === rule.weekday &&
              local.minutes >= timeMinutes(rule.starts_at_local) &&
              (input.location !== "in_person" ||
                ((local.minutes - timeMinutes(rule.starts_at_local)) % service.slot_interval_minutes === 0 && Date.parse(value) % 60000 === 0)) &&
              local.minutes + Number(service.duration_minutes) <=
                timeMinutes(rule.ends_at_local)
            );
          }),
          extraWindow = input.location === "in_person" && (exceptions || []).some(
            item => item.kind === "available" &&
              Date.parse(item.starts_at) <= Date.parse(value) &&
              Date.parse(item.ends_at) >= occurrenceEnd &&
              (Date.parse(value) - Date.parse(item.starts_at)) % (service.slot_interval_minutes * 60000) === 0,
          ),
          blocked = (exceptions || []).some(
            (item) =>
              item.kind === "unavailable" &&
              overlaps(
                new Date(value).getTime(),
                occurrenceEnd,
                new Date(item.starts_at).getTime(),
                new Date(item.ends_at).getTime(),
              ),
          );
        if ((!withinRule && !extraWindow) || blocked)
          throw new Error(`SLOT_UNAVAILABLE: ${formatStudioDateTime(value, bookingTimezone)} is unavailable. Review the proposed dates.`);
      }
    }
    if (!input.offeringId) {
      const googleToken = await googleAccessToken(),
        busy = await googleFreeBusy(googleToken, start.toISOString(), lastEnd);
      const conflict = occurrenceStarts.find((value) => {
        const occurrenceStart = new Date(value).getTime(),
          occurrenceEnd =
            occurrenceStart + Number(service.duration_minutes) * 60000;
        return busy.some((block) =>
          overlaps(
            occurrenceStart,
            occurrenceEnd,
            new Date(block.start).getTime(),
            new Date(block.end).getTime(),
          ),
        );
      });
      if (conflict)
        throw new Error(
          `SLOT_UNAVAILABLE: ${formatStudioDateTime(conflict, bookingTimezone)} is unavailable. Review the proposed dates.`,
        );
    }
    if (input.reviewOnly && input.continuation && authenticatedActor) {
      const { studentId } = input.continuation;
      const [scheduled, payer] = await Promise.all([
        db
          .from("lessons")
          .select(
            "id,starts_at,topic,payment_status,invoice_payment_pending,payment_needs_review",
          )
          .eq("studio_id", studioId)
          .eq("student_id", studentId)
          .eq("status", "scheduled")
          .gte("starts_at", new Date().toISOString())
          .order("starts_at")
          .limit(100),
        db.rpc("training_lesson_checkout", {
          p_action: "payers",
          p_value: { actor: authenticatedActor, studentIds: [studentId] },
        }),
      ]);
      if (scheduled.error || payer.error) throw scheduled.error || payer.error;
      const canPay = payer.data.studentIds.includes(studentId);
      const invoices = canPay
        ? await db
            .from("studio_invoices")
            .select("*")
            .eq("studio_id", studioId)
            .eq("student_id", studentId)
            .in("status", ["open", "partially_paid"])
        : null;
      if (invoices?.error) throw invoices.error;
      const amounts = new Map(
        trainingObligations(invoices?.data ?? [], studentId)
          .filter(({ eligible }) => eligible)
          .map(({ lessonId, amountMinor, currency }) => [lessonId, { amountMinor, currency }]),
      );
      const local = await db
        .from("lessons")
        .select("starts_at,ends_at")
        .eq("studio_id", studioId)
        .eq("status", "scheduled")
        .lt("starts_at", lastEnd)
        .gt(
          "ends_at",
          new Date(
            Date.parse(firstOccurrenceAt) -
              Number(service.buffer_before_minutes) * 60000,
          ).toISOString(),
        );
      if (local.error) throw local.error;
      const conflicts = occurrenceStarts.filter((instant) =>
        local.data.some((existing) =>
          overlaps(
            Date.parse(instant) - Number(service.buffer_before_minutes) * 60000,
            Date.parse(instant) +
              (Number(service.duration_minutes) +
                Number(service.buffer_after_minutes)) *
                60000,
            Date.parse(existing.starts_at),
            Date.parse(existing.ends_at),
          ),
        ),
      );
      const timing = studio.settings?.trainingAutopay;
      const automaticPayment = canPay && preferences.allowLearnerLessonInvoices === true
        && Netlify.env.get("TRAINING_AUTOPAY_PREVIEW") === "true" && timing
        ? {
            chargeAtLocal: timing.chargeAtLocal,
            minimumLeadDays: timing.minimumLeadDays,
            maximumLeadDays: timing.maximumLeadDays,
            maximumLessonMinor: timing.maximumLessonMinor,
          }
        : undefined;
      return {
        status: "review",
        starts: occurrenceStarts,
        skipped: skippedStarts,
        conflicts,
        timeZone: bookingTimezone,
        currency: service.currency,
        unitMinor: unitPrice,
        canPay,
        invoicesEnabled: preferences.allowLearnerLessonInvoices === true,
        automaticPayment,
        existing: scheduled.data.map((lesson) => ({
          startsAt: lesson.starts_at,
          topic: lesson.topic,
          payment: canPay
            ? lessonPaymentState({
                status: "scheduled",
                paymentStatus: lesson.payment_status,
                invoicePaymentPending: lesson.invoice_payment_pending,
                paymentNeedsReview: lesson.payment_needs_review,
              })
            : undefined,
          balance: canPay ? amounts.get(lesson.id) : undefined,
        })),
      };
    }
    let hold: { id: string; expires_at?: string };
    if (occurrenceStarts.length > 1) {
      const { data: ids, error: holdError } = await db.rpc(
        "create_booking_series_holds",
        { target_service: input.serviceId, target_starts: occurrenceStarts },
      );
      if (holdError || !ids?.length)
        throw holdError || new Error("SLOT_UNAVAILABLE");
      createdHoldIds = ids;
      const { data: first } = await db
        .from("booking_holds")
        .select("id,expires_at")
        .eq("id", ids[0])
        .single();
      hold = first!;
    } else {
      const { data: first, error: holdError } = await db.rpc(
        "create_booking_hold",
        {
          target_service: input.serviceId,
          target_offering: input.offeringId || null,
          target_start: firstOccurrenceAt,
          target_end: firstOccurrenceEndsAt,
        },
      );
      if (holdError) throw holdError;
      hold = first;
      createdHoldIds = [first.id];
    }
    let seriesId: string | undefined;
    if (service.category === "private" && input.recurrence !== "none") {
      const { data: series, error } = await db
        .from("recurring_series")
        .insert({
          studio_id: service.studio_id,
          service_id: service.id,
          student_id: authenticatedStudent?.id || null,
          kind: input.paymentPolicy === "subscription" ? "ongoing" : "fixed",
          cadence: input.recurrence,
          status: "active",
          starts_on: input.startsAt,
          ...(input.paymentPolicy !== "subscription" ? {
            ends_on: studioDateKey(proposedStarts.at(-1)!, bookingTimezone),
            recurrence_rule: {
              intervalWeeks: input.recurrence === "biweekly" ? 2 : 1,
              slots: [{
                weekday: localSlot(input.startsAt, bookingTimezone).weekday,
                time: new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: bookingTimezone }).format(start),
              }],
              skippedOccurrenceStarts: skippedStarts,
              proposedOccurrenceCount: proposedCount,
              ...(input.continuation ? { sourceSeriesId: input.continuation.sourceSeriesId } : {}),
            },
          } : {}),
          occurrence_count:
            input.paymentPolicy === "subscription" ? null : occurrenceCount,
          payment_policy: input.paymentPolicy,
        })
        .select("id")
        .single();
      if (error?.code === "23505" && input.continuation)
        throw new Error("INVALID_TRANSITION: This schedule already has a continuation. Review it in Schedule.");
      if (error) throw error;
      seriesId = series.id;
      createdSeriesId = series.id;
    }
    const subtotalMinor =
      service.category === "private" &&
      input.recurrence !== "none" &&
      input.paymentPolicy !== "subscription"
        ? unitPrice * occurrenceCount
        : unitPrice;
    let discountMinor = 0;
    let appliedDiscountCode = input.discountCode;
    if (!plan && !appliedDiscountCode && authenticatedStudent && input.paymentPolicy !== "credits" && subtotalMinor > 0) {
      const { data: availableReward, error: rewardError } = await db.from("discount_codes")
        .select("code").eq("studio_id", studioId)
        .eq("restricted_student_id", authenticatedStudent.id)
        .eq("referral_reward_kind", "paid_lesson")
        .eq("active", true).eq("redemption_count", 0)
        .order("created_at", { ascending: true }).limit(1).maybeSingle();
      if (rewardError) throw rewardError;
      appliedDiscountCode = availableReward?.code;
    }
    if (appliedDiscountCode) {
      const { data: discount, error: discountError } = await db.rpc(
        "claim_booking_discount",
        {
          target_studio: service.studio_id,
          target_service: service.id,
          target_code: appliedDiscountCode,
          target_subtotal: subtotalMinor,
          target_student: authenticatedStudent?.id || null,
          target_recurrence: input.recurrence,
        },
      );
      if (discountError || !discount?.length)
        throw new Error(
          "VALIDATION_FAILED: This discount code is invalid, expired, or unavailable.",
        );
      claimedDiscountId = discount[0].code_id;
      discountMinor = Number(discount[0].discount_minor || 0);
    }
    const totalMinor = input.giftPackageId ? 0 : Math.max(0, subtotalMinor - discountMinor),
      billingCount =
        plan?.payments.length ?? 1,
      installmentUnit =
        input.paymentPolicy === "installments"
          ? Math.floor(totalMinor / billingCount)
          : Math.max(
              0,
              unitPrice -
                (input.paymentPolicy === "subscription" ? discountMinor : 0),
            ),
      installmentRemainder =
        input.paymentPolicy === "installments"
          ? totalMinor - installmentUnit * billingCount
          : 0;
    const depositAmount = Math.min(
        totalMinor,
        service.deposit_type === "full"
          ? totalMinor
          : service.deposit_type === "percentage"
            ? Math.round(
                (totalMinor * Number(service.deposit_percentage || 0)) / 100,
              )
            : Number(pricingRule?.deposit_minor ?? service.deposit_minor),
      ),
      manageToken = randomBytes(32).toString("base64url"),
      bookingReference = reference(),
      immediate =
        totalMinor === 0 ||
        ["pay_later", "credits"].includes(input.paymentPolicy),
      initialCharge =
        input.paymentPolicy === "deposit"
          ? depositAmount
          : input.paymentPolicy === "pay_now"
            ? totalMinor
            : input.paymentPolicy === "installments"
              ? installmentUnit
              : Math.max(0, unitPrice - discountMinor),
      balanceDueAt =
        service.balance_due_timing === "before_start"
          ? new Date(
              start.getTime() -
                Number(service.balance_due_hours || 0) * 3600000,
            ).toISOString()
          : null;
    const acceptedByName = input.forMinor
        ? input.guardianName!
        : input.guestName,
      acceptedByEmail = input.forMinor
        ? input.guardianEmail!
        : input.guestEmail,
      acceptedAt = new Date().toISOString();
    const { data: booking, error: bookingError } = await db
      .from("bookings")
      .insert({
        studio_id: service.studio_id,
        reference: bookingReference,
        service_id: service.id,
        student_id: authenticatedStudent?.id || null,
        offering_id: input.offeringId || null,
        series_id: seriesId,
        guest_name: input.guestName,
        guest_email: input.guestEmail,
        guest_phone: input.guestPhone || null,
        guardian_name: input.guardianName || null,
        guardian_email: input.guardianEmail || null,
        for_minor: input.forMinor,
        portal_requested: input.createPortalProfile,
        starts_at: firstOccurrenceAt,
        ends_at: firstOccurrenceEndsAt,
        timezone: bookingTimezone,
        location: input.location,
        status: immediate ? "held" : "pending_payment",
        payment_policy: input.paymentPolicy,
        payment_status: immediate ? "due" : "processing",
        total_minor: totalMinor,
        paid_minor: 0,
        discount_code_id: claimedDiscountId || null,
        discount_minor: discountMinor,
        referral_code: input.referralCode || null,
        currency: service.currency,
        policy_snapshot: {
          ...service.policy,
          policyVersion: service.policy_version,
          ...(input.location==="in_person"?{arrivalRevision:input.arrivalRevision,arrivalGuest:!authenticatedStudent}:{}),
          giftPackageId: input.giftPackageId,
          ...(sessionHash ? { giftBookingGrant: hash(sessionHash) } : {}),
        },
        pricing_snapshot: {
          ...(plan ? { installmentPlan: { ...plan, authorizedAt: acceptedAt } } : {}),
          basePriceMinor: Number(pricingRule?.price_minor ?? service.price_minor),
          locationUpchargeMinor: locationUpcharge,
          unitPriceMinor: unitPrice,
          subtotalMinor,
          discountMinor,
          discountCode: appliedDiscountCode || null,
          depositType: service.deposit_type,
          depositAmountMinor: depositAmount,
          balanceDueTiming: service.balance_due_timing,
          studentPricingRuleId: pricingRule?.id || null,
        },
        balance_due_at: plan ? plan.payments.at(-1)!.dueAt : balanceDueAt,
        auto_charge_balance: !plan && Boolean(service.auto_charge_balance),
        manage_token_hash: hash(manageToken),
        hold_ids: createdHoldIds,
        installment_count:
          input.paymentPolicy === "installments" ? billingCount : null,
        installment_remainder_minor: installmentRemainder,
        terms_version: TERMS_VERSION,
        terms_accepted_at: acceptedAt,
        terms_accepted_by_name: acceptedByName,
      })
      .select("id,reference")
      .single();
    if (bookingError) throw bookingError;
    createdBookingId = booking.id;
    if (claimedDiscountId) {
      const { error: redemptionError } = await db
        .from("discount_redemptions")
        .insert({
          discount_code_id: claimedDiscountId,
          booking_id: booking.id,
          amount_minor: discountMinor,
        });
      if (redemptionError) throw redemptionError;
    }
    const { error: termsError } = await db
      .from("terms_acceptances")
      .insert({
        studio_id: service.studio_id,
        booking_id: booking.id,
        version: TERMS_VERSION,
        accepted_by_name: acceptedByName,
        accepted_by_email: acceptedByEmail,
        accepted_as_guardian: input.forMinor,
        accepted_at: acceptedAt,
        ip_hash: hash(
          request.headers.get("x-nf-client-connection-ip") ||
            request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
            "unknown",
        ),
        user_agent: (request.headers.get("user-agent") || "").slice(0, 500),
      });
    if (termsError) throw termsError;
    if (immediate) {
      const { data: confirmation, error } =
        input.paymentPolicy === "pay_later" && authenticatedStudent
          ? await db.rpc("training_confirm_pay_later", {
              p_booking: booking.id,
              p_hold: hold.id,
            })
          : await db.rpc("confirm_booking", {
              target_booking: booking.id,
              target_hold: hold.id,
              amount_paid: 0,
              provider_reference: `invoice:${booking.id}`,
            });
      if (error) throw error;
      // The booking is committed. A failed confirmation message must not
      // delete the lessons, release their discount, or reopen the hold.
      createdBookingId = undefined;
      createdSeriesId = undefined;
      createdHoldIds = [];
      claimedDiscountId = undefined;
      if (sessionHash && personalGift) {
        // Persist confirmation before any provider call, so an email retry can
        // never recreate the booking or reserve another credit.
        const result = {
          bookingId: booking.id,
          reference: booking.reference,
          status: "confirmed",
        };
        await finish(result);
        const [delivery, gift] = await Promise.all([
          sendGiftBookingConfirmation(db, sessionHash, booking.id),
          resolvePersonalGift(db, sessionHash).catch(() => null),
        ]);
        return finish({ ...result, remaining: gift?.recipient.available, delivery });
      }
      const result = await finish({
        bookingId: booking.id,
        reference: booking.reference,
        status: "confirmed",
        manageUrl: `/booking/${manageToken}`,
        invoicePrepared: Boolean(confirmation?.financial?.invoiceId),
      });
      try {
        await queueBookingEmails(db, booking.id, manageToken);
      } catch {
        console.error(
          "Could not queue committed booking confirmation",
          booking.id,
        );
      }
      try {
        await ensureBookingPortalAccess(
          db,
          booking.id,
        );
      } catch (inviteError) {
        await db
          .from("recommendations")
          .upsert(
            {
              studio_id: service.studio_id,
              entity_type: "booking",
              entity_id: booking.id,
              reason_code: "portal_invitation_failed",
              title: "Portal invitation needs retry",
              explanation:
                "The booking is confirmed, but Supabase could not send or link portal access.",
              evidence: [String(inviteError)],
              urgency: 4,
              suggested_action: "retry_portal_invitation",
              requires_confirmation: false,
              status: "open",
              dedupe_key: `booking:${booking.id}:portal-invite`,
            },
            { onConflict: "dedupe_key" },
          );
      }
      return result;
    }
    const stripeKey = Netlify.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("Stripe is not configured.");
    const stripe = new Stripe(stripeKey, { apiVersion: "2026-07-29.dahlia" }),
      origin = portalOrigin(context),
      recurring = input.paymentPolicy === "subscription";
    const session = await stripe.checkout.sessions.create(
      {
        mode: recurring ? "subscription" : "payment",
        ...(plan ? {
          customer_creation: "always" as const,
          payment_method_types: ["card" as const],
          payment_intent_data: {setup_future_usage:"off_session" as const,metadata:{installment_booking:booking.id}},
        } : {}),
        integration_identifier: integrationIdentifier(),
        customer_email: input.guardianEmail || input.guestEmail,
        line_items: [
          {
            price_data: {
              currency: service.currency.toLowerCase(),
              unit_amount: initialCharge,
              product_data: {
                name: plan ? service.name + " · Payment 1 of " + billingCount : service.name,
                description: classDayCount
                  ? `Group class · ${classDayCount} ${classDayCount === 1 ? "day" : "days"}`
                  : `${service.duration_minutes} minute ${service.category.replaceAll("_", " ")}`,
              },
              ...(recurring
                ? {
                    recurring: {
                      interval: "week" as const,
                      interval_count: input.recurrence === "biweekly" ? 2 : 1,
                    },
                  }
                : {}),
            },
            quantity: 1,
          },
        ],
        success_url: `${origin}/booking/${manageToken}?checkout=processing`,
        cancel_url: `${origin}/book/${service.slug}?checkout=cancelled`,
        expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
        client_reference_id: booking.id,
        metadata: {
          booking_id: booking.id,
          hold_id: hold.id,
          manage_token: manageToken,
          idempotency_key: idempotency,
          ...(input.paymentPolicy === "installments"
            ? { installment_count: String(billingCount), installment_plan: "finite" }
            : {}),
        },
        subscription_data: recurring
          ? {
              metadata: {
                booking_id: booking.id,
                hold_id: hold.id,
                series_id: seriesId || "",
                manage_token: manageToken,
                payment_policy: input.paymentPolicy,
              },
            }
          : undefined,
      },
      { idempotencyKey: idempotency },
    );
    createdCheckoutId = session.id;
    await Promise.all([
      db
        .from("bookings")
        .update({ stripe_checkout_session_id: session.id })
        .eq("id", booking.id),
      db
        .from("booking_holds")
        .update({ checkout_session_id: session.id })
        .eq("id", hold.id),
    ]);
    return await finish({
      bookingId: booking.id,
      reference: booking.reference,
      status: "pending_payment",
      checkoutUrl: session.url,
      expiresAt: hold.expires_at,
    });
  } catch (error) {
    if (input.reviewOnly) throw error;
    if (createdBookingId) {
      const committed = await db
        .from("bookings")
        .select("id,reference,status")
        .eq("id", createdBookingId)
        .maybeSingle();
      // When the confirm request times out, keep its receipts and recover any
      // committed booking before the failure path is allowed to clean up.
      if (committed.error) throw error;
      if (committed.data?.status === "confirmed")
        return await finish({
          bookingId: committed.data.id,
          reference: committed.data.reference,
          status: "confirmed",
          followUpRequired: true,
        });
    }
    if (createdCheckoutId) {
      try {
        const stripeKey = Netlify.env.get("STRIPE_SECRET_KEY");
        if (stripeKey)
          await new Stripe(stripeKey, {
            apiVersion: "2026-07-29.dahlia",
          }).checkout.sessions.expire(createdCheckoutId);
      } catch {}
    }
    if (createdBookingId)
      await db.from("bookings").delete().eq("id", createdBookingId);
    if (claimedDiscountId)
      await db.rpc("release_booking_discount", {
        target_code: claimedDiscountId,
      });
    if (createdSeriesId)
      await db.from("recurring_series").delete().eq("id", createdSeriesId);
    if (createdHoldIds.length)
      await db
        .from("booking_holds")
        .update({ status: "expired" })
        .in("id", createdHoldIds);
    await db
      .from("idempotency_keys")
      .delete()
      .eq("key", idempotencyKey)
      .is("response", null);
    throw error;
  }
}

async function rateLimit(request: Request, action: string) {
  const address =
      request.headers.get("x-nf-client-connection-ip") ||
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown",
    limits: Record<string, [number, number]> = {
      services: [120, 60],
      availability: [120, 60],
      holds: [10, 600],
      manage: [30, 60],
    },
    [limit, window] = limits[action] || [30, 60],
    key = `${action}:${hash(address)}`;
  const { data, error } = await serviceClient().rpc("claim_public_rate_limit", {
    target_key: key,
    target_limit: limit,
    target_window_seconds: window,
  });
  if (error) throw error;
  if (!data) throw new Error("RATE_LIMITED");
}
async function manage(url: URL, request: Request) {
  const token = url.searchParams.get("token") || "";
  if (token.length < 20) throw new Error("FORBIDDEN");
  const db = serviceClient();
  const { data: booking, error } = await db
    .from("bookings")
    .select(
      "id,reference,studio_id,service_id,offering_id,student_id,starts_at,ends_at,timezone,location,status,payment_policy,payment_status,total_minor,paid_minor,currency,installments_paid,installment_plan:pricing_snapshot->installmentPlan,policy_snapshot,reschedule_count,guest_name,version,stripe_checkout_session_id",
    )
    .eq("manage_token_hash", hash(token))
    .single();
  if (error || !booking) throw new Error("FORBIDDEN");
  if (request.method === "GET" && booking.offering_id) {
    const { data, error } = await db
      .from("lessons")
      .select("starts_at,ends_at")
      .eq("studio_id", booking.studio_id)
      .eq("offering_id", booking.offering_id)
      .eq("status", "scheduled")
      .order("starts_at");
    if (error) throw error;
    return {
      ...booking,
      days: data?.map((row) => ({
        startsAt: row.starts_at,
        endsAt: row.ends_at,
      })),
    };
  }
  if (request.method === "GET") return booking;
  const body = publicManageBookingSchema.parse(await request.json());
  if (body.command === "cancel") {
    const result = await cancelConfirmedBooking({
      db,
      booking,
      correlationId: `token-cancel:${booking.id}:${booking.version}`,
      stripeIdempotencyPrefix: "public-cancel",
    });
    return result.booking;
  }
  if (
    body.command === "reschedule" &&
    !booking.offering_id &&
    body.startsAt &&
    body.endsAt &&
    booking.reschedule_count < Number(booking.policy_snapshot.rescheduleLimit)
  ) {
    if (
      new Date(booking.starts_at).getTime() - Date.now() <
      Number(booking.policy_snapshot.cancellationWindowHours) * 3600000
    )
      throw new Error(
        `VALIDATION_FAILED: Online rescheduling closes ${booking.policy_snapshot.cancellationWindowHours} hours before the lesson. Contact the studio if you need help.`,
      );
    const { data: participants } = await db
        .from("lesson_participants")
        .select("lesson_id")
        .eq("booking_id", booking.id),
      lessonIds = (participants || []).map((item) => item.lesson_id),
      { data: lessons } = lessonIds.length
        ? await db
            .from("lessons")
            .select("starts_at,ends_at")
            .in("id", lessonIds)
            .order("starts_at")
        : { data: [] },
      shift =
        new Date(body.startsAt).getTime() -
        new Date(booking.starts_at).getTime(),
      targets =
        body.scope === "series" ? lessons || [] : (lessons || []).slice(0, 1);
    if (!targets.length) throw new Error("INVALID_TRANSITION");
    const shifted = targets.map((lesson) => ({
        start: new Date(
          new Date(lesson.starts_at).getTime() + shift,
        ).toISOString(),
        end: new Date(new Date(lesson.ends_at).getTime() + shift).toISOString(),
      })),
      googleToken = await googleAccessToken(),
      busy = await googleFreeBusy(
        googleToken,
        shifted[0].start,
        shifted.at(-1)!.end,
      );
    if (!booking.offering_id) {
      const { data: studio, error: studioError } = await db.from("studios").select("settings").eq("id", booking.studio_id).single();
      if (studioError) throw studioError;
      const percent = visibleSlotsPercent(studio?.settings?.bookingDefaults?.visibleSlotsPercent);
      if (shifted.some((item) => !slotIsVisible(booking.service_id, item.start, percent)))
        throw new Error("SLOT_UNAVAILABLE");
    }
    if (
      shifted.some((item) =>
        busy.some((block) =>
          overlaps(
            new Date(item.start).getTime(),
            new Date(item.end).getTime(),
            new Date(block.start).getTime(),
            new Date(block.end).getTime(),
          ),
        ),
      )
    )
      throw new Error("SLOT_UNAVAILABLE");
    const { data: hold, error: holdError } = await db.rpc(
      "create_booking_hold",
      {
        target_service: booking.service_id,
        target_offering: null,
        target_start: body.startsAt,
        target_end: body.endsAt,
      },
    );
    if (holdError) throw holdError;
    const { data, error: updateError } = await db.rpc(
      "reschedule_booking_occurrences",
      {
        target_booking: booking.id,
        expected_version: booking.version,
        next_start: body.startsAt,
        next_end: body.endsAt,
        change_scope: body.scope || "occurrence",
      },
    );
    if (updateError) {
      await db
        .from("booking_holds")
        .update({ status: "expired" })
        .eq("id", hold.id);
      throw updateError;
    }
    await db
      .from("booking_holds")
      .update({ status: "converted" })
      .eq("id", hold.id);
    return data;
  }
  throw new Error(
    "VALIDATION_FAILED: Change is not permitted by this booking policy.",
  );
}

export default async (request: Request, context: Context) => {
  const id = correlationId(request, context.requestId);
  try {
    const action = context.params.action,
      url = new URL(request.url);
    await rateLimit(request, action);
    if (action === "services" && request.method === "GET")
      return json(await publicServices(request, context), 200, {
        "Cache-Control": "no-store",
        Vary: "Authorization",
        "Netlify-CDN-Cache-Control": "private, no-store",
      });
    if (action === "lesson-price" && request.method === "GET")
      return json(await quoteBookingLesson(request), 200, {
        "Cache-Control": "private, no-store",
      });
    if (action === "availability" && request.method === "GET")
      return json({ slots: await availability(url) });
    if (action === "holds" && request.method === "POST")
      return json(await createBooking(request, context), 201);
    if (
      action === "manage" &&
      (request.method === "GET" || request.method === "POST")
    )
      return json(await manage(url, request));
    return json(
      {
        code: "NOT_FOUND",
        message: "Unknown booking endpoint.",
        retryable: false,
        correlationId: id,
      },
      404,
    );
  } catch (error) {
    return apiError(error, id);
  }
};
export const config: Config = { path: "/api/v2/public/booking/:action" };
