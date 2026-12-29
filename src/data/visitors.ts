import { studioDateKey } from "../domain/presentation";
import { isDemoMode, supabase } from "../lib/supabase";

type Counts = { visitors: number; views: number };
export type VisitorSummary = Counts & {
  today: string;
  daily: (Counts & { day: string })[];
  pages: (Counts & { path: string })[];
};

const demoKey = "studio-demo-views";
const browserKey = "studio-visitor-id";

function demoViews(): { time: number; path: string }[] {
  return JSON.parse(localStorage.getItem(demoKey) || "[]");
}

export async function recordView(path: string) {
  if (
    navigator.doNotTrack === "1" ||
    ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl)
  )
    return;
  if (!supabase && isDemoMode) {
    const time = Date.now();
    const views = demoViews().filter((v) => time - v.time < 91 * 86400000);
    views.push({ time, path });
    localStorage.setItem(demoKey, JSON.stringify(views));
    return;
  }
  const visitor = localStorage.getItem(browserKey) || crypto.randomUUID();
  localStorage.setItem(browserKey, visitor);
  await fetch("/api/v2/public/view", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
    body: JSON.stringify({ visitor, path }),
  });
}

export function dayKeys(today: string, days: number) {
  const end = Date.parse(today);
  return Array.from({ length: days }, (_, i) =>
    new Date(end - (days - i - 1) * 86400000).toISOString().slice(0, 10),
  );
}

export async function loadVisitors(
  studioId: string,
  timezone: string,
  days: number,
): Promise<VisitorSummary> {
  if (supabase) {
    const { data, error } = await supabase.rpc("studio_visitor_summary", {
      p_studio: studioId,
      p_days: days,
    });
    if (error || !data) throw new Error("Visitor counts unavailable.");
    return data as VisitorSummary;
  }
  if (!isDemoMode) throw new Error("Studio unavailable.");
  // A local demo can only observe this browser.
  const today = studioDateKey(new Date(), timezone);
  const dates = new Set(dayKeys(today, days));
  const daily = new Map<string, number>();
  const pages = new Map<string, number>();
  let views = 0;
  for (const { time, path } of demoViews()) {
    const day = studioDateKey(new Date(time), timezone);
    if (!dates.has(day)) continue;
    daily.set(day, (daily.get(day) ?? 0) + 1);
    pages.set(path, (pages.get(path) ?? 0) + 1);
    views++;
  }
  return {
    today,
    visitors: views ? 1 : 0,
    views,
    daily: Array.from(daily, ([day, views]) => ({ day, views, visitors: 1 })),
    pages: Array.from(pages, ([path, views]) => ({
      path,
      views,
      visitors: 1,
    })).sort((a, b) => b.views - a.views),
  };
}
