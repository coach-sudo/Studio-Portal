import { useQuery } from "@tanstack/react-query";
import { ChartColumn, RefreshCw } from "lucide-react";
import { useState } from "react";
import {
  dayKeys,
  loadVisitors,
  type VisitorSummary,
} from "../../data/visitors";
import { formatCalendarDateKey } from "../../domain/presentation";
import "./Visitors.css";

const number = new Intl.NumberFormat();
const date = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function Visitors({
  studioId,
  timezone,
  isDemo,
}: {
  studioId: string;
  timezone: string;
  isDemo: boolean;
}) {
  const [days, setDays] = useState(30);
  const { data, isPending, isError, isFetching, refetch, dataUpdatedAt } =
    useQuery({
      queryKey: ["visitors", studioId, timezone, days],
      queryFn: () => loadVisitors(studioId, timezone, days),
      refetchInterval: 30_000,
      refetchOnWindowFocus: true,
      staleTime: 0,
    });
  return (
    <div className="visitor-report">
      <div className="visitor-controls">
        <span>
          {isDemo ? "Demo · This browser only" : "Public pages"} ·{" "}
          {timezone.replaceAll("_", " ")}
        </span>
        <select
          aria-label="Visitor date range"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {[7, 30, 90].map((n) => (
            <option key={n} value={n}>
              Last {n} days
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label="Refresh visitor counts"
          title="Refresh visitor counts"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          <RefreshCw size={16} aria-hidden />
        </button>
      </div>
      {isPending && <p role="status">Loading visitor counts…</p>}
      {isError && (
        <p role="alert">
          Couldn’t update visitor counts.{" "}
          {data && "Showing the last successful update. "}Try refreshing.
        </p>
      )}
      {data && (
        <>
          <section className="section" aria-label="Traffic overview">
            <dl className="visitor-totals">
              <div>
                <dt>Unique visitors</dt>
                <dd>{number.format(data.visitors)}</dd>
              </div>
              <div>
                <dt>Page views</dt>
                <dd>{number.format(data.views)}</dd>
              </div>
              <div>
                <dt>Visitors today</dt>
                <dd>
                  {number.format(
                    data.daily.find((v) => v.day === data.today)?.visitors ?? 0,
                  )}
                </dd>
              </div>
            </dl>
            {data.views ? (
              <DailyTraffic key={days} data={data} days={days} />
            ) : (
              <div className="visitor-empty">
                <ChartColumn aria-hidden />
                <h3>No visits in this period</h3>
                <p>
                  Visits will appear here when someone opens a public page, such
                  as{" "}
                  <a href="/book" target="_blank" rel="noreferrer">
                    your booking page
                  </a>
                  .
                </p>
              </div>
            )}
            <div className="visitor-updated">
              Updated{" "}
              {new Date(dataUpdatedAt).toLocaleTimeString(undefined, {
                timeZone: timezone,
              })}{" "}
              · Refreshes every 30 seconds
            </div>
          </section>
          {data.pages.length > 0 && (
            <section className="section">
              <h3>Visits by page</h3>
              <table aria-label="Visits by page">
                <thead>
                  <tr>
                    <th scope="col">Public page</th>
                    <th scope="col">Visitors</th>
                    <th scope="col">Views</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages.map(({ path, visitors, views }) => (
                    <tr key={path}>
                      <th scope="row">{path}</th>
                      <td>{number.format(visitors)}</td>
                      <td>{number.format(views)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          <p>
            Each browser counts once in the selected period, even across
            multiple pages. Reloads add views. Someone using two devices may
            count twice.
          </p>
        </>
      )}
    </div>
  );
}

function DailyTraffic({ data, days }: { data: VisitorSummary; days: number }) {
  const [index, setIndex] = useState(days - 1);
  const [metric, setMetric] = useState<"visitors" | "views">("visitors");
  const daily = new Map(data.daily.map((item) => [item.day, item]));
  const items = dayKeys(data.today, days).map(
    (day) => daily.get(day) ?? { day, visitors: 0, views: 0 },
  );
  const peak = Math.max(1, ...items.map((item) => item[metric]));
  const intervals = Math.min(4, peak);
  const step = Math.ceil(peak / intervals);
  const max = step * intervals;
  const current = items[index];
  const detail = `${formatCalendarDateKey(current.day)} · ${number.format(current.visitors)} ${current.visitors === 1 ? "visitor" : "visitors"} · ${number.format(current.views)} ${current.views === 1 ? "view" : "views"}`;
  return (
    <div className="visitor-trend">
      <div className="visitor-controls">
        <h3>Daily traffic</h3>
        <select
          aria-label="Daily traffic metric"
          value={metric}
          onChange={(e) =>
            setMetric(e.target.value === "views" ? "views" : "visitors")
          }
        >
          <option value="visitors">Unique visitors</option>
          <option value="views">Page views</option>
        </select>
      </div>
      <div className="visitor-readout">{detail}</div>
      <div className="visitor-plot">
        <div className="visitor-scale" aria-hidden="true">
          {Array.from({ length: intervals + 1 }, (_, i) => (
            <span key={i}>{number.format(max - i * step)}</span>
          ))}
        </div>
        <div
          className="visitor-bars"
          style={{ backgroundSize: `100% ${100 / intervals}%` }}
        >
          {items.map((item, i) => (
            <span
              key={item.day}
              aria-hidden="true"
              data-selected={index === i}
              style={{
                marginInline: `min(${12.5 / days}%, 4px)`,
                height: item[metric]
                  ? `max(3px, ${(item[metric] / max) * 100}%)`
                  : "0",
              }}
            />
          ))}
          <i
            aria-hidden="true"
            style={{ left: `${((index + 0.5) * 100) / days}%` }}
          />
          <input
            type="range"
            min={0}
            max={days - 1}
            value={index}
            aria-label="Explore daily traffic"
            aria-valuetext={detail}
            onChange={(e) => setIndex(Number(e.target.value))}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse") return;
              const { left, width } = e.currentTarget.getBoundingClientRect();
              setIndex(
                Math.max(
                  0,
                  Math.min(
                    days - 1,
                    Math.floor(((e.clientX - left) * days) / width),
                  ),
                ),
              );
            }}
          />
        </div>
        <div className="visitor-axis" aria-hidden="true">
          {[0, Math.floor(days / 2), days - 1].map((i) => (
            <span key={i}>{date.format(new Date(items[i].day))}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
