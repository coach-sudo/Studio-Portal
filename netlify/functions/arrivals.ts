import { createHash } from "node:crypto";
import { z } from "zod";
import { json } from "./_shared/http";
import { serviceClient, userClient } from "./_shared/supabase";
import {
  locationFields,
  multiline,
  requiredFields,
  type LocationField,
} from "../../src/domain/arrival";
const details = z
  .object(
    Object.fromEntries(
      (Object.keys(locationFields) as LocationField[]).map((k) => [
        k,
        z
          .string()
          .trim()
          .min(requiredFields.includes(k) ? 1 : 0)
          .max(multiline.includes(k) ? 4000 : 200),
      ]),
    ),
  )
  .strict();
const command = z.discriminatedUnion("op", [
  z.object({ op: z.literal("settings"), studio: z.uuid() }),
  z.object({
    op: z.literal("save"),
    studio: z.uuid(),
    details,
    enabled: z.boolean(),
    revision: z.uuid().nullable(),
  }),
  z.object({
    op: z.enum(["status", "view", "release", "revoke", "apply", "notify"]),
    lesson: z.uuid(),
    student: z.uuid().optional(),
  }),
  z.object({
    op: z.literal("guest"),
    token: z.string().min(20).max(200),
    preview: z.boolean(),
  }),
]);
export default async (request: Request) => {
  if (request.method !== "POST") return json({}, 405);
  try {
    const input = command.parse(await request.json());
    const db = serviceClient();
    let p;
    if (input.op === "guest") {
      p = {
        op: "guest",
        hash: createHash("sha256").update(input.token).digest("hex"),
        preview: input.preview,
      };
    } else {
      const { data, error } = await userClient(request).auth.getUser();
      if (error || !data.user) return json({}, 401);
      p = { ...input, actor: data.user.id };
    }
    const { data, error } = await db.rpc("ip01_arrival", { p });
    if (error || !data)
      return json({}, error?.message === "VERSION_CONFLICT" ? 409 : 403);
    if (data.coach && "lesson" in input) {
      const last = await db
        .from("outbox_messages")
        .select("status")
        .eq("lesson_id", input.lesson)
        .like("dedupe_key", "arrival:%")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      data.delivery = last.data?.status;
    }
    return json(data, 200, {
      "Cache-Control": "private, no-store",
      Vary: "Authorization",
    });
  } catch {
    return json({}, 400);
  }
};
export const config = { path: "/api/v2/arrivals" };
