import { describe, expect, it } from "vitest";
import {
  learnerDestination,
  portalNavigation,
  canOpenReferrals,
} from "./portalNavigation";
import { invoiceCorrection, type Invoice } from "../domain/invoices";

describe("Connected learner workspaces", () => {
  const learner = {
    id: "new",
    canViewWork: true,
    canViewFinance: true,
    canViewSchedule: true,
  };
  it("preserves a permitted destination and drops the previous record", () => {
    expect(learnerDestination("/portal/lessons/previous", learner)).toBe(
      "/portal/bookings?student=new",
    );
    for (const path of [
      "work",
      "settings",
      "materials",
      "payments",
      "inbox",
      "bookings",
    ])
      expect(learnerDestination("/portal/" + path, learner)).toBe(
        "/portal/" + path + "?student=new",
      );
  });
  it("never selects a restricted destination for a finance-only contact", () => {
    for (const path of [
      "work",
      "materials",
      "lessons/old",
      "records/note/private",
      "actor-page",
      "bookings",
    ])
      expect(
        learnerDestination("/portal/" + path, {
          id: "new",
          canViewFinance: true,
        }),
      ).toBe("/portal?student=new");
  });
  it("keeps referrals out of payer navigation and direct access", () => {
    const payer = {
      canViewFinance: true,
      canViewWork: false,
      canViewSchedule: false,
      canManageProfile: false,
    };
    expect(canOpenReferrals("guardian", payer)).toBe(false);
    expect(
      portalNavigation("guardian", true, payer).map(({ to }) => to),
    ).toEqual(["", "inbox", "payments", "settings"]);
    expect(canOpenReferrals("student", payer)).toBe(true);
    expect(canOpenReferrals("guardian", { ...payer, canViewWork: true })).toBe(
      true,
    );
  });
  it("limits authorized invoice corrections to the uncommitted portion", () => {
    const service = { kind: "service", lessonIds: [] };
    const invoice = { status: "open", items: [service] } as unknown as Invoice;
    expect(invoiceCorrection(invoice)).toBe("items");
    for (const change of [
      { status: "draft" },
      { status: "paid" },
      { checkout_key: "active" },
      { credit_minor: 10 },
      { paid_minor: 1 },
      { waived_minor: 30 },
    ])
      expect(invoiceCorrection({ ...invoice, ...change } as Invoice)).toBe(
        "locked",
      );
    expect(
      invoiceCorrection({
        ...invoice,
        items: [{ ...invoice.items[0], lessonIds: ["lesson"] }],
      }),
    ).toBe("wording");
    expect(
      invoiceCorrection({
        ...invoice,
        items: [{ ...invoice.items[0], kind: "package" }],
      }),
    ).toBe("wording");
  });
});
