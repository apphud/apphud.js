import { describe, expect, it } from "vitest";
import { getPath, hasLiquid, translate } from "./macros";

describe("macros", () => {
  it("reads a data path", () => {
    expect(getPath({ a: { b: [1, { c: "x" }] } }, "a.b.1.c")).toBe("x");
    expect(getPath({ a: null }, "a.b")).toBeUndefined();
  });

  it("falls back: locale → the app's default → en → the first value", () => {
    const value = { de: "Hallo", en: "Hello", fr: "Bonjour" };
    expect(translate(value, "fr", "de")).toBe("Bonjour");
    expect(translate(value, "ru", "de")).toBe("Hallo");
    expect(translate(value, "ru", "es")).toBe("Hello");
    expect(translate({ fr: "Bonjour" }, "ru", "es")).toBe("Bonjour");
    expect(translate({ en: "" , ru: "Привет" }, "en")).toBe("");
    expect(translate("plain", "ru")).toBe("plain");
    expect(translate(7, "ru")).toBe("7");
    expect(translate(null, "ru")).toBe("");
    expect(translate({}, "ru")).toBe("");
  });

  it("spots Liquid output and tags", () => {
    expect(hasLiquid("{{ product.price }}")).toBe(true);
    expect(hasLiquid("{% if x %}a{% endif %}")).toBe(true);
    expect(hasLiquid("Price: $10 {x}")).toBe(false);
  });
});
