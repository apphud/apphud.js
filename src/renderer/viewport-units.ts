// Viewport units in a template's css mean the phone's screen. Outside the
// hosted page (the builder's device frame, the dashboard's template cards) the
// paywall sits in a box of the dashboard page, where vh and vw are the
// dashboard window's, so the layout would follow the browser window. There the
// renderer rewrites them to the box: `--wp-vh` and `--wp-vw` are 1% of its
// height and width, and without them (a box with no size yet) the units stay
// the window's. The box must have a size of its own (the dashboard's are
// absolutely positioned): one sized by its content would grow with
// `min-height: 100vh` on every measure.

// Left as they are: strings, comments, url(), and the preludes of @media,
// @container and @supports, where var() is not allowed. Else a number, not
// part of a name, with vh / svh / lvh / dvh or their vw forms, any case.
const VIEWPORT_UNIT =
  /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|url\([^)]*\)|@(?:media|container|supports)\b[^{;]*)|(^|[^\w.#+-])([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)[sld]?v([hw])\b/gi;

export const scopeViewportUnits = (css: string): string =>
  css.replace(
    VIEWPORT_UNIT,
    (
      match: string,
      kept: string | undefined,
      before: string,
      value: string,
      axis: string,
    ) => {
      if (kept !== undefined) return match;
      const unit = axis.toLowerCase();
      return `${before}calc(${value} * var(--wp-v${unit}, 1v${unit}))`;
    },
  );

// The custom properties of a box of this size; empty while it has none.
export const viewportUnitsCss = (width: number, height: number): string => {
  if (!(width > 0 && height > 0)) return "";
  return `:host, #wp-root { --wp-vw: ${width / 100}px; --wp-vh: ${height / 100}px; }`;
};
