import { describe, expect, it } from "vitest";
import systemData from "./__fixtures__/templates/_system/data.json";
import { SYSTEM_TEXTS, systemText } from "./system-texts";

describe("system texts", () => {
  it("equal the texts of the frontend's _system fragment", () => {
    const fragment: Record<string, Record<string, string>> = {};
    Object.entries(systemData as Record<string, Record<string, unknown>>).forEach(
      ([slug, fields]) =>
        Object.entries(fields).forEach(([id, value]) => {
          // texts only, and not the empty ones (legal.text): those the
          // runtime never draws
          const isText =
            typeof value === "object" &&
            value !== null &&
            Object.values(value).some((text) => text !== "");
          if (isText) {
            fragment[`${slug}.${id}`] = value as Record<string, string>;
          }
        }),
    );
    expect(SYSTEM_TEXTS).toEqual(fragment);
  });

  it("takes the language, its base, the app's language, then English", () => {
    expect(systemText("payment.divider", "ru")).toBe("или");
    expect(systemText("payment.divider", "ru-RU")).toBe("или");
    expect(systemText("payment.divider", "de")).toBe("or");
    expect(systemText("payment.divider", "de", "ru")).toBe("или");
    expect(systemText("payment.divider", "de", "ru-RU")).toBe("или");
    expect(systemText("payment.divider", "en", "ru")).toBe("or");
    expect(systemText("plans.0.title", "en")).toBe("");
  });
});
