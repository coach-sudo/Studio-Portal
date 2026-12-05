import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

const cookieName = "__Host-coachd_gift_booking";
export const giftBookingToken = /^[A-Za-z0-9_-]{43}$/;
export const newGiftBookingToken = () => randomBytes(32).toString("base64url");
export const giftBookingHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export type PersonalGift = {
  giftId: string;
  packageId: string;
  serviceId: string;
  serviceSlug: string;
  studioId: string;
  recipientId: string;
  keepSession?: boolean;
  contact: { email: string; name: string; mode: string; actor?: string };
  recipient: {
    id: string;
    name: string;
    email: string;
    available: number;
    isMinor: boolean;
    guardianName: string;
    guardianEmail: string;
  };
};

export function giftBookingSession(request: Request) {
  const value = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  return value && giftBookingToken.test(value)
    ? giftBookingHash(value)
    : undefined;
}

export function giftBookingCookie(secret: string) {
  return `${cookieName}=${secret}; Path=/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict`;
}

export async function resolvePersonalGift(
  db: SupabaseClient,
  sessionHash: string,
) {
  const { data, error } = await db.rpc("gift_booking_access", {
    p_action: "session",
    p: { sessionHash },
  });
  if (error) throw error;
  return data as PersonalGift | null;
}
