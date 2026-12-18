import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import type { BookingService, ServiceOffering } from "../../domain/model";

type Row = { service: BookingService; offering?: ServiceOffering };
function price({ service }: Row) {
  return (
    service.priceMinor +
    (service.locationOptions.length
      ? Math.min(
          ...service.locationOptions.map(
            (location) => service.locationPriceAdjustments[location] ?? 0,
          ),
        )
      : 0)
  );
}
export function useCatalogOptions(
  rows: Row[],
  classes: boolean,
  prices: boolean,
) {
  const [sort, setSort] = useState("default");
  const [format, setFormat] = useState("");
  const [duration, setDuration] = useState("");
  const [open, setOpen] = useState(false);
  const length = (row: Row) =>
    classes ? row.offering?.days?.length || 1 : row.service.durationMinutes;
  const durations = [...new Set(rows.map(length))].sort((a, b) => a - b);
  const active = !!(format || duration);
  const clear = () => {
    setFormat("");
    setDuration("");
  };
  const visible = rows.filter(
    (row) =>
      (!format || row.service.locationOptions.some((l) => l === format)) &&
      (!duration || String(length(row)) === duration),
  );
  if (sort === "price" && prices) visible.sort((a, b) => price(a) - price(b));
  if (sort === "name")
    visible.sort((a, b) =>
      (a.offering?.title || a.service.name).localeCompare(
        b.offering?.title || b.service.name,
      ),
    );
  if (sort === "short") visible.sort((a, b) => length(a) - length(b));
  const controls = (
    <div className="catalog-controls">
      <label htmlFor="catalog-sort">
        <span>Sort by</span>
        <select
          id="catalog-sort"
          aria-label="Sort by"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
        >
          <option value="default">
            {classes ? "Upcoming" : "Recommended"}
          </option>
          <option value="name">Name A–Z</option>
          {prices && <option value="price">Lowest price</option>}
          <option value="short">Shortest first</option>
        </select>
      </label>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="catalog-filters"
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={17} />
        Filter
        {active ? " (" + (Number(!!format) + Number(!!duration)) + ")" : ""}
      </button>
    </div>
  );
  const filters = (
    <div id="catalog-filters" hidden={!open} className="catalog-filters">
      <label htmlFor="catalog-format">
        Format
        <select
          id="catalog-format"
          value={format}
          onChange={(e) => setFormat(e.target.value)}
        >
          <option value="">All formats</option>
          <option value="in_person">In person</option>
          <option value="google_meet">Online</option>
        </select>
      </label>
      <label htmlFor="catalog-length">
        Duration
        <select
          id="catalog-length"
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
        >
          <option value="">Any length</option>
          {durations.map((n) => (
            <option value={n} key={n}>
              {n} {classes ? (n === 1 ? "day" : "days") : "min"}
            </option>
          ))}
        </select>
      </label>
      <button type="button" onClick={clear}>
        Clear filters
      </button>
    </div>
  );
  return { visible, controls, filters, clear };
}
