import { createHash } from "node:crypto";
import type { Config, Context } from "@netlify/functions";
import { z } from "zod";
import { apiError, correlationId, json } from "./_shared/http";
import { typedServiceClient } from "./_shared/supabase";

const view = z.strictObject({
  visitor: z.uuidv4(),
  path: z
    .string()
    .max(256)
    .regex(
      /^\/(?:login|terms|classes|book|(?:book|actors)\/[\w-]+|(?:package|gift)\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/,
    ),
});

export default async (request: Request, context: Context) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (
    !request.headers.get("content-type")?.startsWith("application/json") ||
    request.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return new Response(null, { status: 403 });
  }
  try {
    const body = view.safeParse(await request.json().catch(() => null));
    if (!body.success) return new Response(null, { status: 400 });
    const db = typedServiceClient();
    const address = createHash("sha256")
      .update(context.ip || "unknown")
      .digest("hex");
    const limit = await db.rpc("claim_public_rate_limit", {
      target_key: `public-view:${address}`,
      target_limit: 120,
      target_window_seconds: 60,
    });
    if (limit.error) throw limit.error;
    if (!limit.data) return json({ code: "RATE_LIMITED" }, 429);
    const { error } = await db.rpc("record_public_view", {
      p_path: body.data.path,
      p_visitor: body.data.visitor,
      p_site_id: Netlify.env.get("STUDIO_ID") || undefined,
      p_site_slug: Netlify.env.get("STUDIO_SLUG") || "stage-story",
    });
    if (error) throw error;
    return new Response(null, { status: 204 });
  } catch (error) {
    return apiError(error, correlationId(request, context.requestId));
  }
};

export const config: Config = { path: "/api/v2/public/view" };
