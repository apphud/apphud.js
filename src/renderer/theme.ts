// The page is light or dark by its background, not by a setting: the
// renderer puts the answer on #wp-root[data-theme], where Stripe's fields, the
// wallet button, the mock and the template's `color-scheme` read it.

export type ColorMode = "dark" | "light";

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i;

const channels = (color: string): [number, number, number] | null => {
  const value = color.trim();
  const hex = HEX.exec(value)?.[1];
  if (hex) {
    const full =
      hex.length <= 4
        ? hex
            .slice(0, 3)
            .split("")
            .map((c) => c + c)
            .join("")
        : hex.slice(0, 6);
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [
      number,
      number,
      number,
    ];
  }
  const rgb = RGB.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
};

// WCAG relative luminance, 0 (black) … 1 (white).
const luminance = ([r, g, b]: [number, number, number]) => {
  const linear = (c: number) => {
    const s = Math.min(255, Math.max(0, c)) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
};

// Light when dark text reads better on it than white text (the WCAG contrast
// crossover, luminance ≈ 0.179). A gradient or an unknown value: dark.
export const colorModeOf = (background: string | undefined): ColorMode => {
  const rgb = background ? channels(background) : null;
  return rgb && luminance(rgb) > 0.179 ? "light" : "dark";
};
