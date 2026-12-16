import { supabase } from "../lib/supabase";
export async function arrivalRequest<T>(
  input: Record<string, unknown>,
): Promise<T> {
  const session = input.token
    ? null
    : (await supabase?.auth.getSession())?.data.session;
  const response = await fetch("/api/v2/arrivals", {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: "Bearer " + session.access_token } : {}),
    },
    body: JSON.stringify(input),
  });
  if (!response.ok)
    throw Error(
      response.status === 409
        ? "Settings changed. Reload before saving."
        : "Arrival information is unavailable. Please contact the studio.",
    );
  return response.json();
}
