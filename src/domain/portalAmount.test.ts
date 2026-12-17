import { expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import type { Invoice } from "./invoices";
import { portalAmount } from "./portalAmount";

const id = demoSnapshot.students[0].id;
const lesson = {
  ...demoSnapshot.lessons[0],
  studentId: id,
  offeringId: undefined,
  status: "scheduled" as const,
  startsAt: "2026-10-05",
  priceMinor: 6000,
};
const data = {
  ...demoSnapshot,
  bookings: [],
  lessons: [{ ...lesson, startsAt: "2026-10-06", priceMinor: 9000 }, lesson],
};
const invoice = {
  studio_id: data.studioId,
  student_id: id,
  status: "partially_paid",
  number: "A",
  currency: "USD",
  total_minor: 15000,
  paid_minor: 5000,
  credit_minor: 1000,
  due_date: "2026-10-10",
} as Invoice;
const now = Date.parse("2026-10-04");
it("shows the earliest active invoice less payments and credits instead of lesson pricing", () => {
  expect(
    portalAmount(
      data,
      id,
      [{ ...invoice, due_date: "2026-10-14", number: "B" }, invoice],
      now,
    ),
  ).toEqual({ label: "Invoice A due", minor: 9000, currency: "USD" });
});
it("uses only the next scheduled lesson without an active invoice", () => {
  expect(
    portalAmount(
      data,
      id,
      [
        { ...invoice, status: "draft" },
        { ...invoice, status: "paid" },
        { ...invoice, status: "void" },
        { ...invoice, student_id: "other" },
      ],
      now,
    )?.minor,
  ).toBe(6000);
  expect(portalAmount(data, id, [], Date.parse("2026-11-01"))).toBeUndefined();
});
it("uses the registered student's group booking total", () => {
  const group = {
    ...data,
    lessons: [{ ...lesson, offeringId: "class", studentId: "other" }],
    lessonParticipants: [
      {
        ...data.lessonParticipants[0],
        lessonId: lesson.id,
        studentId: id,
        bookingId: "own",
        status: "confirmed" as const,
      },
    ],
    bookings: [
      {
        ...demoSnapshot.bookings[0],
        id: "own",
        studentId: id,
        totalMinor: 4300,
      },
    ],
  };
  expect(portalAmount(group, id, [], now)?.minor).toBe(4300);
});
