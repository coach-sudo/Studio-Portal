import { z } from "zod";
import { lessonChangeRequest } from "../../../src/domain/lessonChanges";
import {
  lessonBulkPreviewRequest,
  lessonBulkExecutionRequest,
  lessonBulkProgressRequest,
  lessonBulkCandidateRequest,
} from "../../../src/domain/lessonBulk";
export const commandSchema = z.object({
  command: z.string().min(1),
  idempotencyKey: z.string().min(8).max(200),
  expectedVersion: z.number().int().min(0),
  reason: z.string().min(3).max(500),
  entityType: z
    .enum(["student", "lesson", "note", "assignment", "material"])
    .optional(),
  entityId: z.string().uuid().optional(),
  nextStatus: z.string().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type CommandInput = z.infer<typeof commandSchema>;

const uuid = z.string().uuid();
const dateTime = z.string().datetime();
const commandPayloadSchemas = {
  "lessons:preview_bulk": lessonBulkPreviewRequest,
  "lessons:execute_bulk": lessonBulkExecutionRequest,
  "lessons:retry_bulk": lessonBulkExecutionRequest,
  "lessons:bulk_progress": lessonBulkProgressRequest,
  "lessons:bulk_candidates": lessonBulkCandidateRequest,
  "lessons:record_history": z
    .object({
      lessonId: uuid,
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(50),
    })
    .strict(),
  "lessons:preview_change": lessonChangeRequest,
  "lessons:execute_change": lessonChangeRequest,
  "students:recover_portal_access": z
    .object({ linkedContactId: uuid.optional(), expectedLoginEmail: z.email() })
    .strict(),
  "students:save_linked_contact": z
    .object({
      contactId: uuid.optional(),
      fullName: z.string().trim().min(2).max(120),
      email: z.string().trim().email(),
      isPrimaryPayer: z.boolean().optional(),
      isPrimarySchedulingContact: z.boolean().optional(),
      receivesFinancialEscalations: z.boolean().optional(),
      canViewFinance: z.boolean().optional(),
      canViewWork: z.boolean().optional(),
      canViewSchedule: z.boolean().optional(),
      canManageLessons: z.boolean().optional(),
      canManageProfile: z.boolean().optional(),
      canReceiveNotifications: z.boolean().optional(),
      portalEnabled: z.boolean().optional(),
    })
    .passthrough(),
  "students:create": z
    .object({
      fullName: z.string().trim().min(2).max(120),
      email: z.string().trim().email().optional().or(z.literal("")),
      phone: z.string().trim().max(30).optional(),
      focusArea: z.string().trim().max(200).optional(),
      leadSource: z.string().trim().max(120).optional(),
      isMinor: z.boolean().optional(),
      guardianName: z.string().trim().max(120).optional(),
      guardianEmail: z.string().trim().email().optional().or(z.literal("")),
    })
    .passthrough(),
  "lessons:create": z
    .object({
      studentId: uuid,
      startsAt: dateTime,
      endsAt: dateTime,
      recurrence: z.enum(["none", "weekly", "biweekly"]).optional(),
      occurrenceCount: z.number().int().min(1).max(52).optional(),
    })
    .passthrough()
    .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
      path: ["endsAt"],
      message: "Lesson end must be after its start.",
    }),
  "lessons:reschedule": z
    .object({ startsAt: dateTime, endsAt: dateTime })
    .passthrough()
    .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
      path: ["endsAt"],
      message: "Lesson end must be after its start.",
    }),
  "messages:send": z
    .object({
      body: z.string().max(4_000).default(""),
      conversationId: uuid.optional(),
      studentId: uuid.optional(),
      offeringId: uuid.optional(),
      attachments: z
        .array(
          z
            .object({
              name: z.string().trim().min(1).max(255),
              path: z.string().max(73),
            })
            .strict(),
        )
        .max(8)
        .optional(),
      attachmentIds: z.array(uuid).max(20).optional(),
    })
    .passthrough()
    .refine(
      (value) =>
        value.body.trim().length > 0 || Boolean(value.attachmentIds?.length),
      { path: ["body"], message: "A message or attachment is required." },
    ),
  "finance:adjust_account_credit": z
    .object({
      amountMinor: z
        .number()
        .int()
        .safe()
        .refine((value) => value !== 0),
      reason: z.string().trim().min(3).max(500),
      currency: z.string().trim().length(3).optional(),
    })
    .passthrough(),
  "finance:checkout": z.object({ packageId: uuid }).passthrough(),
} satisfies Record<string, z.ZodType<Record<string, unknown>>>;

export function parseCommand(domain: string, value: unknown): CommandInput {
  const command = commandSchema.parse(value);
  const schema =
    commandPayloadSchemas[
      `${domain}:${command.command}` as keyof typeof commandPayloadSchemas
    ];
  return schema
    ? { ...command, payload: schema.parse(command.payload) }
    : command;
}

export const bookingAdminCommandSchema = z.object({
  command: z.string().min(1).max(80),
  id: uuid.optional(),
  expectedVersion: z.number().int().min(0).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
});

export const bookingPortalCommandSchema = z.object({
  studentId: uuid.optional(),
  bookingId: uuid.optional(),
  startsAt: dateTime.optional(),
  endsAt: dateTime.optional(),
  scope: z.enum(["occurrence", "series"]).optional(),
});

export const portalLoginSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(
      z.union([
        z.string().email().max(254),
        z.string().regex(/^[a-z][a-z0-9._-]{2,31}$/),
      ]),
    ),
  password: z.string().min(8).max(200),
});

export const packageGiftCommandSchema = z
  .object({
    definitionId: uuid.optional(),
    purchaserName: z.string().trim().max(120).optional(),
    purchaserEmail: z.string().trim().email().optional(),
    recipientName: z.string().trim().max(120).optional(),
    recipientEmail: z.string().trim().email().optional(),
    message: z.string().max(500).optional(),
    deliveryDate: dateTime.optional(),
    token: z.string().max(500).optional(),
    email: z.string().trim().email().optional(),
    fullName: z.string().trim().max(120).optional(),
    createPortalProfile: z.boolean().optional(),
    autoApply: z.boolean().optional(),
  })
  .passthrough();

export const publicManageBookingSchema = z.object({
  command: z.enum(["cancel", "reschedule"]),
  startsAt: dateTime.optional(),
  endsAt: dateTime.optional(),
  scope: z.enum(["occurrence", "series"]).optional(),
});
export const publicBookingSchema = z
  .object({
    serviceId: z.string().min(1),
    studentId: uuid.optional(),
    arrivalRevision: uuid.optional(),
    installmentAgreement: z.object({
      authorized:z.literal(true),
      currency:z.string().length(3),
      cadence:z.enum(["weekly","biweekly","monthly"]),
      payments:z.array(z.object({amountMinor:z.number().int().positive(),dueAt:z.string().datetime().nullable()})).min(2).max(3),
    }).optional(),
    quotedUnitMinor: z.number().int().nonnegative().max(99999999).optional(),
    giftPackageId: uuid.optional(),
    offeringId: z.string().uuid().optional(),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime(),
    location: z.enum(["google_meet", "in_person"]),
    recurrence: z.enum(["none", "weekly", "biweekly"]),
    paymentPolicy: z.enum([
      "pay_now",
      "pay_later",
      "deposit",
      "credits",
      "installments",
      "subscription",
    ]),
    guestName: z.string().trim().min(2).max(120),
    guestEmail: z
      .string()
      .email()
      .transform((value) => value.toLowerCase()),
    guestPhone: z.string().trim().min(7).max(30).optional(),
    forMinor: z.boolean().default(false),
    guardianName: z.string().trim().min(2).max(120).optional(),
    guardianEmail: z.string().email().optional(),
    createPortalProfile: z.boolean().default(false),
    timezone: z.string().min(3).max(80),
    occurrenceCount: z.number().int().min(2).max(52).optional(),
    skippedOccurrenceStarts: z.array(dateTime).max(51).optional(),
    reviewOnly: z.literal(true).optional(),
    reviewUnitMinor: z.number().int().nonnegative().max(99999999).optional(),
    continuation: z
      .object({ sourceSeriesId: uuid, studentId: uuid })
      .strict()
      .optional(),
    discountCode: z.string().trim().min(3).max(40).optional(),
    referralCode: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{16}$/)
      .transform((value) => value.toUpperCase())
      .optional(),
    termsAccepted: z.literal(true),
    termsVersion: z.literal("2026-08-20"),
  })
  .superRefine((value, ctx) => {
    if (
      value.giftPackageId &&
      (value.paymentPolicy !== "credits" ||
        value.location !== "google_meet" ||
        value.recurrence !== "none" ||
        value.offeringId ||
        value.continuation ||
        value.studentId ||
        value.discountCode ||
        value.referralCode ||
        value.createPortalProfile)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["giftPackageId"],
        message: "Choose one virtual lesson covered by the gift.",
      });
    }
    if (
      (value.reviewOnly || value.reviewUnitMinor !== undefined) &&
      !value.continuation
    )
      ctx.addIssue({
        code: "custom",
        path: ["reviewOnly"],
        message: "Review is available for a schedule extension.",
      });
    if (
      value.continuation &&
      (value.recurrence === "none" ||
        value.offeringId ||
        value.paymentPolicy !== "pay_later")
    )
      ctx.addIssue({
        code: "custom",
        path: ["continuation"],
        message: "A schedule extension uses the studio's pay-later option.",
      });
    if (
      value.skippedOccurrenceStarts?.length &&
      (value.recurrence === "none" ||
        value.offeringId ||
        value.paymentPolicy === "subscription" ||
        value.paymentPolicy === "deposit")
    )
      ctx.addIssue({
        code: "custom",
        path: ["skippedOccurrenceStarts"],
        message:
          "Choose a fixed private booking and a compatible payment option to skip dates.",
      });
    if (value.forMinor && !value.guardianName)
      ctx.addIssue({
        code: "custom",
        path: ["guardianName"],
        message: "Guardian name is required.",
      });
    if (value.forMinor && !value.guardianEmail)
      ctx.addIssue({
        code: "custom",
        path: ["guardianEmail"],
        message: "Guardian email is required.",
      });
    if (value.paymentPolicy === "installments" && (!value.installmentAgreement || value.recurrence !== "none" || value.giftPackageId || value.discountCode || value.continuation || value.reviewOnly))
      ctx.addIssue({
        code: "custom",
        path: ["paymentPolicy"],
        message:
          "Installment bookings are unavailable. Choose another payment option.",
      });
    if (value.recurrence === "none" && value.paymentPolicy === "subscription")
      ctx.addIssue({
        code: "custom",
        path: ["paymentPolicy"],
        message: "Recurring billing requires a recurring booking.",
      });
  });
