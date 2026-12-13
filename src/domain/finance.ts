import { currencyMinorDigits } from "./displayCurrency";
import type { CreditEntry, PackageAccount, PaymentEntry } from "./model";

export const creditBalance = (packageId: string, entries: CreditEntry[]) =>
  entries
    .filter((entry) => entry.packageId === packageId)
    .reduce((sum, entry) => sum + entry.quantity, 0);
export const studentBalanceMinor = (
  studentId: string,
  entries: PaymentEntry[],
  currency?: string,
) =>
  entries
    .filter(
      (entry) =>
        entry.studentId === studentId &&
        entry.accountCredit !== false &&
        (!currency || entry.currency === currency),
    )
    .reduce(
      (sum, entry) =>
        sum +
        (entry.kind === "refund" ? entry.amountMinor : -entry.amountMinor),
      0,
    );
export const packageSummary = (
  pkg: PackageAccount,
  credits: CreditEntry[],
) => ({
  ...pkg,
  remainingCredits:
    pkg.expiresAt && new Date(pkg.expiresAt) <= new Date()
      ? 0
      : creditBalance(pkg.id, credits),
});
export const formatMoney = (minor: number, currency = "USD") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    minor / 10 ** currencyMinorDigits(currency),
  );

export const formatCurrencyAmount = (minor: number, currency: string) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "code",
  }).format(minor / 10 ** currencyMinorDigits(currency));
