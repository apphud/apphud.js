import { safeImageSrc } from "./safe-url";

const svgUri = (svg: string) =>
  "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);

const glyph = (body: string, width = 2) =>
  svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  );

export type BuiltinIcon =
  "check" | "apple" | "card_generic" | "visa" | "mastercard" | "amex";

// The runtime's own pictures: the success page check, the mock's Apple logo
// and card logos. Screen data never names them: its images are URLs.
const ICONS: Record<BuiltinIcon, string> = {
  check: glyph('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 3),
  apple: svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>',
  ),
  card_generic: svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect x="0.75" y="0.75" width="28.5" height="18.5" rx="3.25" fill="none" stroke="#8C98AB" stroke-width="1.5"/><rect x="0.75" y="5" width="28.5" height="3" fill="#8C98AB"/><rect x="4" y="12" width="8" height="2" rx="1" fill="#8C98AB"/></svg>',
  ),
  visa: svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect width="30" height="20" rx="4" fill="#fff"/><rect x=".5" y=".5" width="29" height="19" rx="3.5" fill="none" stroke="#D9E0EA"/><text x="15" y="13.6" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="8.6" font-weight="800" font-style="italic" fill="#1A1F71" letter-spacing=".2">VISA</text></svg>',
  ),
  mastercard: svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect width="30" height="20" rx="4" fill="#fff"/><rect x=".5" y=".5" width="29" height="19" rx="3.5" fill="none" stroke="#D9E0EA"/><circle cx="12" cy="10" r="5.5" fill="#EB001B"/><circle cx="18" cy="10" r="5.5" fill="#F79E1B"/><path d="M15 5.39A5.5 5.5 0 0 1 15 14.61A5.5 5.5 0 0 1 15 5.39Z" fill="#FF5F00"/></svg>',
  ),
  amex: svgUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><rect width="30" height="20" rx="4" fill="#1F72CD"/><text x="15" y="13.2" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="7.6" font-weight="800" fill="#fff" letter-spacing=".4">AMEX</text></svg>',
  ),
};

export const builtinIcon = (name: BuiltinIcon): string => ICONS[name];

// An image of the screen data: an http(s) or image data URL, else "". Built-in
// icon names (`@check`) are not data any more and give "" too.
export const imageSrc = (value: unknown): string => safeImageSrc(value);
