import type { CSSProperties } from "react";
import type { StudioSettings } from "./model";
import { brandingForeground, colorContrast } from "../lib/branding";

type Page = StudioSettings["bookingPage"];
export type Palette = NonNullable<Page["bannerColors"]>;
export const baseColors: Palette = {
  background: "#fcfbfd",
  primary: "#762d77",
  secondary: "#9b59a3",
};
export const arrangements = [
  ["original", "Original"],
  ["swap", "Swap accents"],
  ["bold", "Bold background"],
] as const;
function valid(value: string | undefined, fallback: string) {
  const match = value?.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  return match
    ? "#" + (match.length === 3 ? [...match].map((c) => c + c).join("") : match)
    : fallback;
}
export function bookingColors(
  page: Page,
  brand: StudioSettings["branding"],
  image?: Palette,
): Palette {
  const source = page.colorSource ?? "custom";
  const colors =
    source === "portal"
      ? {
          background: brand.surfaceColor,
          primary: brand.primaryColor,
          secondary: brand.secondaryColor,
        }
      : source === "banner" || source === "logo"
        ? image
        : page.customColors;
  const palette = {
    background: valid(colors?.background, baseColors.background),
    primary: valid(colors?.primary, baseColors.primary),
    secondary: valid(colors?.secondary, baseColors.secondary),
  };
  if (source === "custom" || !colors) return palette;
  if (page.colorSwatch === "secondary") return arrange(palette, "swap");
  if (page.colorSwatch === "accent")
    return {
      ...palette,
      primary: valid(
        source === "portal" ? brand.accentColor : image?.accent,
        palette.primary,
      ),
    };
  if (page.colorSwatch === "background")
    return {
      ...palette,
      primary: palette.background,
      background: baseColors.background,
    };
  return palette;
}
export function arrange(
  { background, primary, secondary }: Palette,
  variant: Page["colorVariant"],
): Palette {
  if (variant === "swap")
    return { background, primary: secondary, secondary: primary };
  if (variant === "bold")
    return { background: primary, primary: secondary, secondary: background };
  return { background, primary, secondary };
}
function hex(channels: number[]) {
  return (
    "#" +
    channels.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")
  );
}
function blend(a: string, b: string, t: number) {
  return hex(
    [1, 3, 5].map(
      (i) =>
        parseInt(a.slice(i, i + 2), 16) * (1 - t) +
        parseInt(b.slice(i, i + 2), 16) * t,
    ),
  );
}
function readable(ink: string, paper: string) {
  const target = brandingForeground(paper)!;
  for (let i = 0; i <= 20; i++) {
    const shade = blend(ink, target, i / 20);
    if (colorContrast(shade, paper) >= 4.5) return shade;
  }
  return target;
}
export function themeStyle({ background, primary }: Palette) {
  const secondary = blend(primary, "#ffffff", 0.23);
  const ink =
    brandingForeground(background) === "#ffffff"
      ? "#ffffff"
      : readable(blend(primary, "#201e1e", 0.84), background);
  const muted = readable(blend(ink, background, 0.29), background);
  const card = blend(background, "#ffffff", 0.94);
  return {
    "--book-tint": blend(primary, card, 0.92),
    "--book-bg": background,
    "--book-ink": ink,
    "--book-muted": muted,
    "--book-accent": readable(primary, background),
    "--book-detail": readable(secondary, background),
    "--book-paper": card,
    "--book-card-accent": readable(primary, card),
    "--book-primary": primary,
    "--book-on-primary": brandingForeground(primary),
    "--book-secondary": secondary,
    "--book-on-secondary": brandingForeground(secondary),
    "--book-rule": blend(ink, background, 0.8),
  } as CSSProperties;
}

// Reduce similar pixels to a single swatch so JPEG noise does not dominate.
export function sampleBanner(pixels: Uint8ClampedArray): Palette | undefined {
  const bins = new Map<number, { sum: number[]; n: number }>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const id = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
    const bin = bins.get(id) ?? { sum: [0, 0, 0], n: 0 };
    bin.n++;
    bin.sum[0] += r;
    bin.sum[1] += g;
    bin.sum[2] += b;
    bins.set(id, bin);
  }
  const swatches = [...bins.values()]
    .map(({ sum, n }) => {
      const rgb = sum.map((x) => x / n);
      return {
        rgb,
        color: hex(rgb),
        n,
        chroma: Math.max(...rgb) - Math.min(...rgb),
      };
    })
    .sort((a, b) => b.n - a.n);
  const dominant = swatches[0];
  if (!dominant) return;
  const background =
    colorContrast(dominant.color, "#ffffff") < 1.55
      ? dominant.color
      : blend(dominant.color, "#ffffff", 0.93);
  const ranked = swatches
    .filter(
      (x) =>
        x.n >= dominant.n * 0.001 && colorContrast(x.color, background) > 1.65,
    )
    .sort(
      (a, b) =>
        Math.sqrt(b.n) * (b.chroma + 16) - Math.sqrt(a.n) * (a.chroma + 16),
    );
  // Prefer a deep brand ink and a distinct hue over two shades of the same color.
  const main =
    ranked.find(
      (x) =>
        colorContrast(x.color, background) > 7 &&
        x.chroma > 40 &&
        x.chroma / Math.max(...x.rgb) > 0.8,
    ) ??
    ranked.find(
      (x) => colorContrast(x.color, background) > 7 && x.chroma > 32,
    ) ??
    ranked[0] ??
    dominant;
  const direction = (rgb: number[]) => {
    const mean = rgb.reduce((a, b) => a + b, 0) / 3;
    const centered = rgb.map((v) => v - mean);
    const norm = Math.max(1, Math.hypot(...centered));
    return centered.map((v) => v / norm);
  };
  const hue = direction(main.rgb);
  const accent =
    ranked.find(
      (x) =>
        x.chroma > 30 &&
        Math.hypot(...direction(x.rgb).map((v, i) => v - hue[i])) > 0.5,
    ) ??
    ranked.find(
      (x) => Math.hypot(...x.rgb.map((v, i) => v - main.rgb[i])) > 84,
    );
  // Keep a smaller, distinct hue even when most pixels belong to the background.
  const used = [hue, ...(accent ? [direction(accent.rgb)] : [])];
  const extra = ranked.find(
    (x) =>
      x.chroma >= 40 &&
      used.every(
        (other) =>
          Math.hypot(...direction(x.rgb).map((v, i) => v - other[i])) > 0.25,
      ),
  );
  return {
    ...(extra && { accent: extra.color }),
    background,
    primary: readable(main.color, background),
    secondary: accent?.color ?? blend(main.color, "#252128", 0.48),
  };
}
