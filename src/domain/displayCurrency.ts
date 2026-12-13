export const displayCurrencies = [
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "AUD",
  "NZD",
  "CHF",
  "JPY",
  "SEK",
  "NOK",
  "DKK",
] as const;
export type DisplayCurrency = (typeof displayCurrencies)[number];

export type RateDay = { date: string; rates: Record<string, string> };
export const maxRateAgeDays = 7;
const dayMs = 86_400_000;

export function isDisplayCurrency(value: unknown): value is DisplayCurrency {
  return (
    typeof value === "string" &&
    displayCurrencies.some((currency) => currency === value)
  );
}

export function currencyMinorDigits(currency: string) {
  return (
    new Intl.NumberFormat("en", {
      style: "currency",
      currency,
    }).resolvedOptions().maximumFractionDigits ?? 2
  );
}

export function rateOnOrBefore(days: RateDay[], date: string) {
  const target = Date.parse(date);
  return days.find(({ date: supplied }) => {
    const age = target - Date.parse(supplied);
    return age >= 0 && age <= maxRateAgeDays * dayMs;
  });
}

function decimal(value: string) {
  if (!/^\d{1,12}(?:\.\d{1,12})?$/.test(value)) return undefined;
  const [whole, fraction = ""] = value.split(".");
  const numerator = BigInt(whole + fraction);
  if (!numerator) return undefined;
  return { numerator, denominator: 10n ** BigInt(fraction.length) };
}

/** EUR reference rates form a single cross-rate. Round once to the target's minor unit. */
export function convertDisplayMinor(
  minor: number,
  source: string,
  target: string,
  day: RateDay,
) {
  if (!Number.isSafeInteger(minor)) return undefined;
  if (source === target) return minor;
  const from = decimal(source === "EUR" ? "1" : (day.rates[source] ?? ""));
  const to = decimal(target === "EUR" ? "1" : (day.rates[target] ?? ""));
  if (!from || !to) return undefined;
  const numerator =
    BigInt(Math.abs(minor)) *
    to.numerator *
    from.denominator *
    10n ** BigInt(currencyMinorDigits(target));
  const divisor =
    to.denominator *
    from.numerator *
    10n ** BigInt(currencyMinorDigits(source));
  const rounded = Number((numerator * 2n + divisor) / (divisor * 2n));
  return Number.isSafeInteger(rounded)
    ? minor < 0
      ? -rounded
      : rounded
    : undefined;
}
