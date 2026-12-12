import { z } from "zod";

export const packageCoverageSchema = z.object({
  definitionVersion: z.number().int().positive(),
  credits: z.number().int().positive(),
  currency: z.string(),
  lessons: z.array(
    z.object({
      id: z.uuid(),
      version: z.number().int().positive(),
      topic: z.string(),
      startsAt: z.iso.datetime({ offset: true }),
      amountMinor: z.number().nullable(),
      reason: z.string().nullable(),
    }),
  ),
});

export const packageCoverageReasons: Record<string, string> = {
  learner: "Learner needs review",
  lesson_status: "Schedule changed",
  existing_payment: "Payment already recorded or pending",
  existing_invoice: "Already linked to an invoice",
  existing_credit: "Already has credit history",
  booking_review: "Booking needs individual review",
  terms: "Outside this package’s service, duration or format",
  expiry: "After the package expiration window",
};
