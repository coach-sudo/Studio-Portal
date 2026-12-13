// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withArrival } from "./arrival-mail";
import {
  initialArrival,
  directions,
  address,
} from "../../../src/domain/arrival";
const details = {
  ...initialArrival,
  street: "24 Test Street",
  unit: "Suite B",
  entry: "<script>private</script>\nRing twice",
  parking: "Rear lot",
  city: "City",
};
const row = {
  lesson_id: "lesson",
  student_id: "attendee",
  recipient: "test@example.test",
  recipient_intent: "lesson_confirmation",
};
const base = { text: "Confirmation", html: "<body>Confirmation</body>" };
it("keeps arrival details out of directions and stored content, rechecks retries", async () => {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: { details, label: "District" } })
    .mockResolvedValueOnce({ data: { label: "District", message: "Public" } })
    .mockResolvedValue({ data: null });
  const db = { rpc } as unknown as SupabaseClient;
  const sent = await withArrival(db, [row], base);
  expect(sent.text).toContain(details.street);
  expect(sent.html).toContain("&lt;script&gt;");
  expect(sent.html).not.toContain("<script>");
  expect(new URL(directions(details)).searchParams.get("destination")).toEqual(
    address(details),
  );
  expect(directions(details)).not.toContain("private");
  expect(base.text).toBe("Confirmation");
  const retry = await withArrival(db, [row], base);
  expect(retry.text).toContain("Public");
  expect(retry.html).not.toContain(details.street);
  expect(await withArrival(db, [row], base)).toEqual(base);
  expect(rpc).toHaveBeenCalledTimes(3);
});
it("never decorates cancellation, financial messages or unverified addresses", async () => {
  const rpc = vi.fn().mockResolvedValue({ error: true });
  const outgoing = await withArrival(
    { rpc } as unknown as SupabaseClient,
    [
      { ...row, recipient_intent: "cancellation" },
      { ...row, recipient_intent: "payment_due" },
      { ...row, recipient_intent: "lesson_reminder" },
    ],
    base,
  );
  expect(outgoing).toEqual(base);
  expect(rpc).toHaveBeenCalledTimes(1);
});
