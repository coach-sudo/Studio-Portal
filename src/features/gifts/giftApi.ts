import { supabase } from "../../lib/supabase";

export type GiftSummary = {
  title: string;
  occasion: string;
  quantity: number;
  duration: number;
  retailMinor: number;
  currency: string;
  claimBy: string;
  transferable: boolean;
  issuedOn: string;
  canSubmit?: boolean;
  message?: string;
};

export async function giftRequest<T>(
  action: string,
  data: Record<string, unknown>,
  signal?: AbortSignal,
  idempotencyKey?: string,
): Promise<T> {
  const session = await supabase?.auth.getSession();
  const authorization = session?.data.session?.access_token;
  const response = await fetch(`/api/v2/gift-certificates/${action}`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      ...(authorization ? { Authorization: `Bearer ${authorization}` } : {}),
    },
    body: JSON.stringify(data),
    signal,
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(
      result.message || "The gift could not be opened. Try again.",
    );
  return result;
}

export function giftDeadline(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}
