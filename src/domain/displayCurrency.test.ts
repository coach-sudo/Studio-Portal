import { describe, expect, it } from "vitest";
import {
  convertDisplayMinor,
  currencyMinorDigits,
  rateOnOrBefore,
} from "./displayCurrency";

const reference = {
  date: "2026-12-03",
  rates: { USD: "1.125", GBP: "0.84375", JPY: "160" },
};

describe("display currency", () => {
  it("uses one cross-rate and rounds to the target minor unit", () => {
    expect(convertDisplayMinor(50000, "USD", "GBP", reference)).toBe(37500);
    expect(convertDisplayMinor(2, "USD", "GBP", reference)).toBe(2);
    expect(convertDisplayMinor(-2, "USD", "GBP", reference)).toBe(-2);
    expect(convertDisplayMinor(101, "EUR", "JPY", reference)).toBe(162);
    expect(currencyMinorDigits("JPY")).toBe(0);
    expect(currencyMinorDigits("KWD")).toBe(3);
  });

  it("preserves actual amounts when the selected reference rate is absent", () => {
    expect(convertDisplayMinor(50000, "USD", "USD", reference)).toBe(50000);
    expect(convertDisplayMinor(50000, "USD", "CHF", reference)).toBeUndefined();
    expect(rateOnOrBefore([reference], "2026-12-02")).toBeUndefined();
    expect(rateOnOrBefore([reference], "2026-12-10")).toEqual(reference);
    expect(rateOnOrBefore([reference], "2026-12-11")).toBeUndefined();
  });
});
