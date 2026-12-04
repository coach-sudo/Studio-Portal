import { expect, it } from "vitest";
import { normalizeGiftCode } from "./gift-certificates";

it("uses the compact uppercase manifest v2 normalization", () => {
  expect(normalizeGiftCode(" demo\t-\nGift---0001 ")).toBe("DEMOGIFT0001");
  expect(normalizeGiftCode("DEMO-GIFT-000")).toBeUndefined();
  expect(normalizeGiftCode("DEMO/GIFT/0001")).toBeUndefined();
  expect(normalizeGiftCode("demo–gift–0001")).toBeUndefined();
  expect(normalizeGiftCode("AAAA-AAAA-AAAA-AAAA-AAAA-AAAA")).toBe(
    "A".repeat(24),
  );
});
