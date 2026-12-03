// Data paths and localized values. The renderer knows no Liquid: the backend
// renders it (the page's `rendered_texts`, the builder's render after a save)
// and the frontend renders samples before a save; see `WebPaywall.setTexts`.

export const getPath = (source: unknown, path: string): unknown =>
  path
    .split(".")
    .reduce<unknown>(
      (value, key) =>
        value == null ? undefined : (value as Record<string, unknown>)[key],
      source,
    );

/**
 * Localized value = `{ <locale>: string }` or a plain string. A missing
 * language falls back the same way everywhere (renderer, backend render,
 * builder): `locale` → `defaultLocale` (the app's) → `en` → the first value.
 */
export const translate = (
  value: unknown,
  locale: string,
  defaultLocale = "en",
): string => {
  if (value == null) return "";
  if (typeof value === "object") {
    const map = value as Record<string, unknown>;
    const text =
      map[locale] ??
      map[defaultLocale] ??
      map.en ??
      Object.values(map).find((item) => item != null);
    return text == null || typeof text === "object" ? "" : String(text);
  }
  return String(value);
};

// `{{ … }}` or `{% … %}`: Liquid that only the server or the builder renders.
const LIQUID = /\{\{|\{%/;
export const hasLiquid = (text: string) => LIQUID.test(text);
