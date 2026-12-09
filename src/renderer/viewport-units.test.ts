import { describe, expect, it } from "vitest";
import { scopeViewportUnits, viewportUnitsCss } from "./viewport-units";

describe("scopeViewportUnits", () => {
  it("rewrites every viewport height and width unit to the box's", () => {
    expect(
      scopeViewportUnits(
        ".a { height: 58vh; min-height: 100dvh; max-height: 60svh; top: 10lvh; width: 50vw; }",
      ),
    ).toBe(
      ".a { height: calc(58 * var(--wp-vh, 1vh)); min-height: calc(100 * var(--wp-vh, 1vh)); max-height: calc(60 * var(--wp-vh, 1vh)); top: calc(10 * var(--wp-vh, 1vh)); width: calc(50 * var(--wp-vw, 1vw)); }",
    );
  });

  it("keeps fractions, negative values and units inside expressions", () => {
    expect(
      scopeViewportUnits(
        "padding: max(280px, 48vh) 0 calc(100% - .5vh); margin:-12.5vh;",
      ),
    ).toBe(
      "padding: max(280px, calc(48 * var(--wp-vh, 1vh))) 0 calc(100% - calc(.5 * var(--wp-vh, 1vh))); margin:calc(-12.5 * var(--wp-vh, 1vh));",
    );
  });

  it("reads signs, exponents and any case", () => {
    expect(scopeViewportUnits("top: +5vh; height: 1e1VH; width: 10Dvw;")).toBe(
      "top: calc(+5 * var(--wp-vh, 1vh)); height: calc(1e1 * var(--wp-vh, 1vh)); width: calc(10 * var(--wp-vw, 1vw));",
    );
  });

  it("leaves names, other units and the rest of the css alone", () => {
    const css =
      ".x1vh, #id2vh { width: 10vmin; height: 5vmax; font: 12px a; background: url(img-100vh.png); }";
    expect(scopeViewportUnits(css)).toBe(css);
  });

  it("leaves strings, comments, urls and query preludes alone", () => {
    const css = [
      '.a::after { content: "10vh"; }',
      "[data-x='5vh'] { color: red; }",
      "/* 100vh hero */",
      'b { background: url("/img/100vh.png"); }',
      "@media (min-height: 50vh) { .c { height: 20vh; } }",
      "@container (min-width: 50vw) { .d { width: 1vw; } }",
    ].join("\n");
    expect(scopeViewportUnits(css)).toBe(
      [
        '.a::after { content: "10vh"; }',
        "[data-x='5vh'] { color: red; }",
        "/* 100vh hero */",
        'b { background: url("/img/100vh.png"); }',
        "@media (min-height: 50vh) { .c { height: calc(20 * var(--wp-vh, 1vh)); } }",
        "@container (min-width: 50vw) { .d { width: calc(1 * var(--wp-vw, 1vw)); } }",
      ].join("\n"),
    );
  });
});

describe("viewportUnitsCss", () => {
  it("is 1% of the box", () => {
    expect(viewportUnitsCss(390, 844)).toBe(
      ":host, #wp-root { --wp-vw: 3.9px; --wp-vh: 8.44px; }",
    );
  });

  it("is empty for a box without a size", () => {
    expect(viewportUnitsCss(0, 0)).toBe("");
    expect(viewportUnitsCss(390, 0)).toBe("");
  });
});
