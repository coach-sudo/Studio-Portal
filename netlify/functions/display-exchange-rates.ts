import type { Config } from "@netlify/functions";
import {
  displayCurrencies,
  isDisplayCurrency,
  maxRateAgeDays,
  type RateDay,
} from "../../src/domain/displayCurrency";

const dayMs = 86_400_000;
const source = "https://data-api.ecb.europa.eu/service/data/EXR/";
const series = displayCurrencies.filter((item) => item !== "EUR").join("+");
const formatDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function parseEcbRates(
  csv: string,
  start: string,
  end: string,
): RateDay[] {
  const [headline, ...lines] = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  const fields = (line: string) =>
    line
      .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
      .map((cell) => cell.replace(/^"|"$/g, ""));
  const headers = fields(headline);
  const currencyIndex = headers.indexOf("CURRENCY");
  const dayIndex = headers.indexOf("TIME_PERIOD");
  const valueIndex = headers.indexOf("OBS_VALUE");
  if ([currencyIndex, dayIndex, valueIndex].includes(-1))
    throw new Error("ECB rate fields unavailable");
  const rates = new Map<string, RateDay>();
  for (const line of lines) {
    const row = fields(line);
    const currency = row[currencyIndex],
      date = row[dayIndex],
      value = row[valueIndex];
    if (
      !isDisplayCurrency(currency) ||
      currency === "EUR" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      date < start ||
      date > end ||
      !/^\d{1,12}(?:\.\d{1,12})?$/.test(value) ||
      Number(value) <= 0
    )
      continue;
    const bucket = rates.get(date) ?? { date, rates: {} };
    bucket.rates[currency] = value;
    rates.set(date, bucket);
  }
  return [...rates.values()].sort((left, right) =>
    right.date.localeCompare(left.date),
  );
}

export default async (request: Request) => {
  const url = new URL(request.url);
  const month = url.searchParams.get("month") ?? "";
  const today = formatDay(Date.now());
  if (
    request.method !== "GET" ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
    month < "1999-01" ||
    month > today.slice(0, 7)
  )
    return Response.json(
      { error: "Choose a valid reference-rate month." },
      { status: 400 },
    );
  const [year, number] = month.split("-").map(Number);
  const from = formatDay(
    Date.UTC(year, number - 1, 1) - maxRateAgeDays * dayMs,
  );
  const lastDay = formatDay(Date.UTC(year, number, 1) - dayMs);
  const to = lastDay < today ? lastDay : today;
  const provider = new URL(source + "D." + series + ".EUR.SP00.A");
  provider.search = new URLSearchParams({
    startPeriod: from,
    endPeriod: to,
    format: "csvdata",
    detail: "dataonly",
  }).toString();
  try {
    const response = await fetch(provider, {
      signal: AbortSignal.timeout(5000),
      redirect: "error",
      headers: { Accept: "text/csv" },
    });
    if (!response.ok) throw new Error("ECB unavailable");
    const rates = parseEcbRates(await response.text(), from, to);
    const recent =
      Date.parse(today) - Date.parse(lastDay) <= maxRateAgeDays * dayMs;
    return Response.json(
      { rates },
      {
        headers: {
          "Cache-Control": "public, max-age=900",
          "Netlify-CDN-Cache-Control": recent
            ? "public, durable, s-maxage=3600"
            : "public, durable, s-maxage=86400",
        },
      },
    );
  } catch {
    return Response.json(
      { error: "Reference rates unavailable." },
      { status: 503 },
    );
  }
};
export const config: Config = { path: "/api/display-exchange-rates" };
