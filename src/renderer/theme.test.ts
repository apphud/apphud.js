import { describe, expect, it } from "vitest";
import { colorModeOf } from "./theme";

describe("color mode by the background", () => {
  it("reads the templates' backgrounds as their old modes", () => {
    expect(colorModeOf("#05080F")).toBe("dark");
    expect(colorModeOf("#FFFDFB")).toBe("light");
    expect(colorModeOf("#FFFFFF")).toBe("light");
  });

  it("reads short hex, alpha hex and rgb()", () => {
    expect(colorModeOf("#fff")).toBe("light");
    expect(colorModeOf("#000c")).toBe("dark");
    expect(colorModeOf("#F4F7FBFF")).toBe("light");
    expect(colorModeOf("rgb(20, 20, 30)")).toBe("dark");
    expect(colorModeOf("rgba(250,250,250,0.9)")).toBe("light");
  });

  it("takes mid tones by the contrast crossover", () => {
    expect(colorModeOf("#6E6E6E")).toBe("dark");
    expect(colorModeOf("#808080")).toBe("light");
  });

  it("falls back to dark for a gradient, a var() or nothing", () => {
    expect(colorModeOf("linear-gradient(#fff, #eee)")).toBe("dark");
    expect(colorModeOf("var(--x)")).toBe("dark");
    expect(colorModeOf("")).toBe("dark");
    expect(colorModeOf(undefined)).toBe("dark");
  });
});
