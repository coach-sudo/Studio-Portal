import { expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { colorContrast } from "../lib/branding";
import { headerStyle } from "./bookingPage";
import {
  arrange,
  arrangements,
  bookingColors,
  themeStyle,
  sampleBanner,
  baseColors,
} from "./bookingColors";
const { bookingPage: page, branding } = demoSnapshot.settings;

it("keeps the uploaded aspect ratio unless crop mode is selected", () => {
  expect(headerStyle({ ...page, classHeaderFit: "contain" })).toMatchObject({
    aspectRatio: "auto",
    height: "auto",
    backgroundColor: "transparent",
  });
  expect(headerStyle({ ...page, classHeaderFit: "cover" }).aspectRatio).toBe(
    "2 / 1",
  );
});
it("samples opaque colors, including a smaller logo on a light banner", () => {
  const pixels = new Uint8ClampedArray([
    255, 255, 255, 255, 255, 255, 255, 255, 100, 10, 10, 255, 30, 110, 180, 255,
    0, 0, 0, 0,
  ]);
  const palette = sampleBanner(pixels)!;
  expect(palette.background).toBe("#ffffff");
  expect([palette.primary, palette.secondary].sort()).toEqual([
    "#1e6eb4",
    "#640a0a",
  ]);
  expect(sampleBanner(new Uint8ClampedArray(4))).toBeUndefined();
  expect(bookingColors(page, branding, palette)).toEqual(baseColors);
  expect(
    bookingColors({ ...page, colorSource: "banner" }, branding, palette),
  ).toEqual(palette);
});
it("resolves portal and custom palettes without allowing invalid CSS", () => {
  expect(
    bookingColors(
      { ...page, colorSource: "portal" },
      {
        ...branding,
        primaryColor: "#456",
        surfaceColor: "#123456",
        secondaryColor: "#abcdef",
      },
    ),
  ).toEqual({
    background: "#123456",
    primary: "#445566",
    secondary: "#abcdef",
  });
  expect(
    bookingColors(
      {
        ...page,
        colorSource: "custom",
        customColors: { ...baseColors, primary: "url(other)" },
      },
      branding,
    ),
  ).toEqual(baseColors);
  expect(arrange(baseColors, "bold").background).toBe(baseColors.primary);
  expect(arrange(baseColors, "swap").primary).toBe(baseColors.secondary);
});
it("maintains readable text across all arrangements and both dark and light backgrounds", () => {
  for (const background of [
    "#111111",
    "#ffffff",
    "#d4ca98",
    "#747475",
    "#e30000",
    "#229955",
  ])
    for (const [variant] of arrangements) {
      const vars = themeStyle(
        arrange(
          { background, primary: "#fffefe", secondary: "#373732" },
          variant,
        ),
      ) as Record<string, string>;
      for (const key of ["ink", "muted", "accent", "detail"])
        expect(
          colorContrast(vars["--book-" + key], vars["--book-bg"]),
        ).toBeGreaterThanOrEqual(4.5);
      for (const key of ["primary", "secondary"])
        expect(
          colorContrast(vars["--book-on-" + key], vars["--book-" + key]),
        ).toBeGreaterThanOrEqual(4.5);
    }
});

it("uses the selected logo or banner swatch and derives highlights only from the main color", () => {
  const image = {
    primary: "#133f57",
    secondary: "#a32247",
    background: "#fafafa",
  };
  for (const colorSource of ["banner", "logo"] as const) {
    const source = { ...page, colorSource, colorSwatch: "secondary" as const };
    expect(bookingColors(source, branding, image).primary).toBe("#a32247");
    expect(
      bookingColors(source, branding, { ...image, secondary: "#207843" })
        .primary,
    ).toBe("#207843");
    expect(bookingColors(source, branding)).toEqual(baseColors);
  }
  const style = (color: string) =>
    themeStyle({ ...image, secondary: color }) as Record<string, string>;
  expect(style("#220000")["--book-secondary"]).toBe(
    style("#002233")["--book-secondary"],
  );
  expect(style("#002233")["--book-secondary"]).not.toBe(image.primary);
});
it("offers all four saved studio colors", () => {
  const brand = {
    ...branding,
    primaryColor: "#001122",
    secondaryColor: "#334455",
    accentColor: "#667788",
    surfaceColor: "#99aabb",
  };
  const shades = (
    ["primary", "secondary", "accent", "background"] as const
  ).map(
    (colorSwatch) =>
      bookingColors({ ...page, colorSource: "portal", colorSwatch }, brand)
        .primary,
  );
  expect(shades).toEqual([
    brand.primaryColor,
    brand.secondaryColor,
    brand.accentColor,
    brand.surfaceColor,
  ]);
});

it("keeps a smaller accent hue available on uploaded artwork", () => {
  const pixels = new Uint8ClampedArray(
    [
      ...Array(100).fill([250, 250, 250, 255]),
      ...Array(12).fill([120, 12, 11, 255]),
      ...Array(8).fill([10, 110, 12, 255]),
      [15, 20, 170, 255],
    ].flat(),
  );
  const palette = sampleBanner(pixels)!;
  expect(palette.accent).toBe("#0f14aa");
  for (const colorSource of ["logo", "banner"] as const)
    expect(
      bookingColors(
        { ...page, colorSource, colorSwatch: "accent" },
        branding,
        palette,
      ).primary,
    ).toBe(palette.accent);
});
