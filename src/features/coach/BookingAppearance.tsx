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
  logo,
  loading,
}: {
  form: StudioSettings;
  update: (changes: Partial<StudioSettings["bookingPage"]>) => void;
  url?: string;
  banner?: Palette;
  logo?: Palette;
  loading: boolean;
}) {
  const page = form.bookingPage;
  const source = page.colorSource ?? "custom";
  const image = source === "logo" ? logo : banner;
  const colors = bookingColors(page, form.branding, image);
  const sources = [
    ["banner", "Banner", !!url],
    ["logo", "Coach logo", !!form.branding.logoUrl],
    ["portal", "Studio colors", true],
    ["custom", "Custom", true],
  ] as const;
  const choices = (
    [
      ["primary", "Main"],
      ["secondary", "Secondary"],
      ["accent", "Accent"],
      ["background", "Background"],
    ] as const
  )
    .filter(([key]) => key !== "accent" || source === "portal" || image?.accent)
    .map(([key, label]) => ({
      key,
      label,
      color: bookingColors({ ...page, colorSwatch: key }, form.branding, image)
        .primary,
    }));
  const fromImage = source === "banner" || source === "logo";
  const variant = page.colorVariant ?? "original";
  const [view, setView] = useState<"private" | "group">("group");
  const group = view === "group";
  return (
    <div className="full booking-appearance">
      <div className="appearance-tools">
        <h3>Booking page colors</h3>
        <p>
          Choose a main color. Buttons, icons and highlights use matching shades
          on both booking pages.
        </p>
        <div
          className="appearance-sources"
          role="group"
          aria-label="Color source"
        >
          {sources.map(([key, title, enabled]) => {
            const sample =
              key === "logo" ? logo : key === "banner" ? banner : undefined;
            const palette = bookingColors(
              { ...page, colorSource: key, colorSwatch: "primary" },
              form.branding,
              sample,
            );
            return (
              <button
                key={key}
                type="button"
                aria-pressed={source === key}
                disabled={!enabled}
                onClick={() => {
                  if (source !== key)
                    update({
                      colorSource: key,
                      colorSwatch: "primary",
                      colorVariant: "original",
                      ...(key === "custom" && !page.customColors
                        ? { customColors: colors }
                        : {}),
                    });
                }}
              >
                <span aria-hidden="true">
                  {enabled &&
                  (key === "portal" || key === "custom" || sample) ? (
                    [
                      palette.primary,
                      palette.secondary,
                      palette.background,
                    ].map((c, i) => (
                      <i key={i} style={{ backgroundColor: c }} />
                    ))
                  ) : (
                    <i />
                  )}
                </span>
                {title}
              </button>
            );
          })}
        </div>
        {(!url || !form.branding.logoUrl) && (
          <p className="source-hint">
            {!url && <a href="#class-header-file">Add a banner below.</a>}{" "}
            {!form.branding.logoUrl && "Add a logo in Profile and branding."}
          </p>
        )}
        {fromImage && !image && (
          <p role="status">
            {loading
              ? "Finding colors…"
              : "This image couldn't be sampled. Showing default colors. Choose another source or upload a different image."}
          </p>
        )}
        {source !== "custom" && (!fromImage || image) && (
          <div
            className="appearance-swatches"
            role="group"
            aria-label="Main color"
          >
            {choices.map(({ key, label, color }) => (
              <button
                type="button"
                key={key}
                aria-pressed={
                  (page.colorSwatch === "accent" &&
                  source !== "portal" &&
                  !image?.accent
                    ? "primary"
                    : (page.colorSwatch ?? "primary")) === key
                }
                title={label + " " + color}
                onClick={() =>
                  update({ colorSwatch: key, colorVariant: "original" })
                }
              >
                <i style={{ backgroundColor: color }} />
                {label}
              </button>
            ))}
          </div>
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
                <span aria-hidden="true" style={themeStyle(palette)}>
                  {[
                    "var(--book-bg)",
                    "var(--book-primary)",
                    "var(--book-tint)",
                  ].map((c, i) => (
                    <i key={i} style={{ backgroundColor: c }} />
                  ))}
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
          {page.showTrustRow && (
            <div className="preview-highlight">
              {group ? "Group learning" : "Live availability"}
            </div>
          )}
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
