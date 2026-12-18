import { formatZonedInput, zonedInputInstants } from "./zonedInput";

export interface InstallmentSettings {
  enabled: boolean;
  count: 2 | 3;
}
export const defaultInstallments: InstallmentSettings = {
  enabled: false,
  count: 2,
};
export const intervalNames = {
  weekly: "Weekly",
  biweekly: "Biweekly (every two weeks)",
  monthly: "Monthly",
};
export type InstallmentPlan = {
  cadence: keyof typeof intervalNames;
  payments: { amountMinor: number; dueAt: string | null }[];
};

// Anchor each month to the original day, even after a short February.
export function installmentPlan(
  settings:
    (InstallmentSettings & { cadence: InstallmentPlan["cadence"] }) | undefined,
  total: number,
  startsAt: string | undefined,
  zone: string,
  now = new Date(),
): InstallmentPlan | null {
  if (
    !settings?.enabled ||
    ![2, 3].includes(settings.count) ||
    !Object.hasOwn(intervalNames, settings.cadence) ||
    !Number.isSafeInteger(total) ||
    total < 50 * settings.count ||
    !startsAt ||
    !Number.isFinite(Date.parse(startsAt))
  )
    return null;
  const { count, cadence } = settings;
  const [year, month, day] = formatZonedInput(now, zone)
    .slice(0, 10)
    .split("-")
    .map(Number);
  const base = Math.floor(total / count);
  const payments: InstallmentPlan["payments"] = [
    { amountMinor: base, dueAt: null },
  ];
  for (let i = 1; i < count; i++) {
    const date =
      cadence === "monthly"
        ? new Date(
            Date.UTC(
              year,
              month - 1 + i,
              Math.min(
                day,
                new Date(Date.UTC(year, month + i, 0)).getUTCDate(),
              ),
            ),
          )
        : new Date(
            Date.UTC(
              year,
              month - 1,
              day + i * (cadence === "weekly" ? 7 : 14),
            ),
          );
    const [dueAt] = zonedInputInstants(
      date.toISOString().slice(0, 10) + "T09:00",
      zone,
    );
    if (!dueAt || Date.parse(dueAt) > Date.parse(startsAt) - 86400000)
      return null;
    // Leave a collection window even when 9 am is exactly the 24-hour cutoff.
    const scheduled = Math.min(
      Date.parse(dueAt),
      Date.parse(startsAt) - 86400000 - 15 * 60000,
    );
    payments.push({
      dueAt: new Date(scheduled).toISOString(),
      amountMinor: i === count - 1 ? total - base * i : base,
    });
  }
  return { cadence, payments };
}

export function availableInstallments(
  settings: InstallmentSettings | undefined,
  total: number,
  startsAt: string | undefined,
  zone: string,
  now = new Date(),
): InstallmentPlan[] {
  if (!settings?.enabled) return [];
  return (["weekly", "biweekly", "monthly"] as const).flatMap((cadence) => {
    const plan = installmentPlan(
      { ...settings, cadence },
      total,
      startsAt,
      zone,
      now,
    );
    return plan ? [plan] : [];
  });
}
