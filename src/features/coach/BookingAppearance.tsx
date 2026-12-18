import { BookingIntro } from "../booking/BookingIntro";
import { useState } from "react";
import {
  arrange,
  arrangements,
  bookingColors,
  themeStyle,
  type Palette,
  baseColors,
} from "../../domain/bookingColors";

import type { StudioSettings } from "../../domain/model";
import "./bookingAppearance.css";

export function BookingAppearance({
  form,
  update,
  url,
  banner,
  loading,
}: {
  form: StudioSettings;
  update: (changes: Partial<StudioSettings["bookingPage"]>) => void;
  url?: string;
  banner?: Palette;
  loading: boolean;
}) {
  const page = form.bookingPage;
  const source = page.colorSource ?? "custom";
  const colors = bookingColors(page, form.branding, banner);
  const variant = page.colorVariant ?? "original";
  const [view, setView] = useState<"private" | "group">("group");
  const group = view === "group";
  return (
    <div className="full booking-appearance">
      <div className="appearance-tools">
        <h3>Booking page colors</h3>
        <p>
          One theme for private lessons and group classes. Preview changes
          before saving.
        </p>
        <div
          className="appearance-switch"
          role="group"
          aria-label="Color source"
        >
          {(
            [
              ["portal", "Match portal"],
              ["banner", "From banner"],
              ["custom", "Custom"],
            ] as const
          ).map(([key, title]) => (
            <button
              key={key}
              type="button"
              aria-pressed={source === key}
              disabled={key === "banner" && !url}
              onClick={() =>
                update({
                  colorSource: key,
                  ...(key === "custom" && !page.customColors
                    ? { customColors: colors }
                    : {}),
                })
              }
            >
              {title}
            </button>
          ))}
        </div>
        {!url && (
          <a href="#class-header-file">Add a banner to use its colors</a>
        )}
        {source === "banner" && (
          <p role="status">
            {loading
              ? "Finding colors…"
              : banner
                ? "Colors sampled from your group class banner."
                : "Couldn’t sample this image. Using studio defaults. Try another image or choose Custom."}
          </p>
        )}
        {source === "custom" && (
          <div className="appearance-pickers">
            {(
              [
                ["background", "Background"],
                ["primary", "Primary"],
                ["secondary", "Secondary"],
              ] as const
            ).map(([key, label]) => (
              <label key={key} htmlFor={"color-" + key}>
                <input
                  id={"color-" + key}
                  type="color"
                  value={colors[key]}
                  onChange={(e) =>
                    update({
                      colorSource: "custom",
                      customColors: { ...colors, [key]: e.target.value },
                    })
                  }
                />
                {label}
                <small>{colors[key]}</small>
              </label>
            ))}
          </div>
        )}
        {source === "custom" && page.customColors && (
          <button
            className="appearance-reset"
            type="button"
            onClick={() =>
              update({ customColors: baseColors, colorVariant: "original" })
            }
          >
            Reset to default colors
          </button>
        )}
        <strong>Color arrangement</strong>
        <div
          className="appearance-options"
          role="group"
          aria-label="Color arrangement"
        >
          {arrangements.map(([key, label]) => {
            const palette = arrange(colors, key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={key === variant}
                onClick={() => update({ colorVariant: key })}
              >
                <span aria-hidden="true">
                  {[palette.background, palette.primary, palette.secondary].map(
                    (c, i) => (
                      <i key={i} style={{ backgroundColor: c }} />
                    ),
                  )}
                </span>
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="appearance-stage">
        <div
          className="appearance-switch"
          role="group"
          aria-label="Page preview"
        >
          <button
            type="button"
            aria-pressed={!group}
            onClick={() => setView("private")}
          >
            Private lessons
          </button>
          <button
            type="button"
            aria-pressed={group}
            onClick={() => setView("group")}
          >
            Group classes
          </button>
        </div>
        <div
          className="appearance-preview"
          aria-label="Booking page preview"
          role="region"
          style={themeStyle(arrange(colors, variant))}
        >
          <BookingIntro
            preview
            classes={group}
            studio={{ ...form, bookingPage: { ...page, classHeaderUrl: url } }}
          />
          <span>
            {group
              ? page.registerLabel || "Register"
              : form.bookingDefaults.bookingButtonLabel || "View times"}{" "}
            →
          </span>
        </div>
      </div>
    </div>
  );
}
