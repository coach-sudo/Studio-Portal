import { formatZonedInput, zonedInputInstants } from "./zonedInput";
export type Day = { date: string; start: string; end: string };
export function firstDay(zone: string): Day {
  return {
    date: formatZonedInput(new Date(Date.now() + 14 * 86400000), zone).slice(
      0,
      10,
    ),
    start: "10:00",
    end: "12:00",
  };
}
export function resolveDays(rows: Day[], zone: string) {
  return rows.map(({ date, start, end }, i) => {
    const starts = zonedInputInstants(date + "T" + start, zone);
    const ends = zonedInputInstants(date + "T" + end, zone);
    if (starts.length !== 1 || ends.length !== 1)
      throw Error(
        "Check day " +
          (i + 1) +
          ". Choose times outside the daylight saving transition.",
      );
    if (i && rows[i - 1].date >= date)
      throw Error("Each day needs a later date than the one before it.");
    if (ends[0] <= starts[0])
      throw Error("Day " + (i + 1) + " must end after it starts.");
    return { startsAt: starts[0], endsAt: ends[0] };
  });
}
