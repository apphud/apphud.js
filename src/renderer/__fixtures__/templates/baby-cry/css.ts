export const css = `
.wp {
  --wp-font-family: "Inter";
  --wp-heading-font-family: "Manrope";
  --wp-radius: 12px;
  --wp-cta-height: 48px;
  --wp-cta-radius: 10px;
  --wp-inset-top: env(safe-area-inset-top, 0px);
  --wp-inset-bottom: env(safe-area-inset-bottom, 0px);

  /* base colours: the screen's colors section sets them */
  --wp-background: #FFFFFF;
  --wp-surface: #FFFFFF;
  --wp-text: #101828;
  --wp-accent: #8955FF;
  --wp-button: #344054;
  --wp-on-button: #FFFFFF;
  --wp-price-new: #F2303F;

  /* fixed colours */
  --wp-danger: #E5344F;
  --wp-success: #12B76A;

  /* derived from the base colours */
  --wp-hero: color-mix(in srgb, var(--wp-accent) 13%, var(--wp-surface));
  --wp-border: color-mix(in srgb, var(--wp-text) 10%, var(--wp-background));
  --wp-text-secondary: color-mix(in srgb, var(--wp-text) 65%, var(--wp-background));
  --wp-text-tertiary: color-mix(in srgb, var(--wp-text) 42%, var(--wp-background));
  --wp-radio: var(--wp-text-tertiary);
  --wp-accent-soft: color-mix(in srgb, var(--wp-accent) 10%, transparent);
  --wp-accent-ring: color-mix(in srgb, var(--wp-accent) 16%, transparent);
  --wp-danger-soft: color-mix(in srgb, var(--wp-danger) 8%, transparent);
  --wp-field: var(--wp-surface);
  --wp-field-border: color-mix(in srgb, var(--wp-text) 18%, var(--wp-background));

  --wp-font: var(--wp-font-family), -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --wp-heading: var(--wp-heading-font-family), var(--wp-font);

  position: relative;
  isolation: isolate;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
  overflow-x: clip;
  background: var(--wp-background);
  color: var(--wp-text);
  font-family: var(--wp-font);
  font-size: 14px;
  line-height: 1.4;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  -webkit-text-size-adjust: 100%;
  -webkit-tap-highlight-color: rgba(0, 0, 0, 0);
  color-scheme: light;
}
.wp[data-theme="dark"] { color-scheme: dark; }
.wp *, .wp *::before, .wp *::after { box-sizing: border-box; -webkit-tap-highlight-color: rgba(0, 0, 0, 0); }
.wp .is-empty { display: none !important; }
:where(.wp) button { font: inherit; color: inherit; margin: 0; cursor: pointer; }
:where(.wp) a { color: inherit; }

/* glyph = an icon of this template, painted with currentColor through a mask */
.wp__glyph {
  display: inline-block;
  flex: 0 0 auto;
  width: 1em;
  height: 1em;
  background-color: currentColor;
  -webkit-mask: var(--wp-icon) center / contain no-repeat;
  mask: var(--wp-icon) center / contain no-repeat;
}
.wp__glyph--alert { --wp-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 7.5v5'/%3E%3Cpath d='M12 16.2v.3'/%3E%3C/svg%3E"); }
.wp__glyph--shield { --wp-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z'/%3E%3Cpath d='M8.5 12l2.5 2.5 4.5-5'/%3E%3C/svg%3E"); }

/* an image with no value: hidden */
.wp img:not([src]), .wp img[src=""], .wp img[hidden] { display: none; }

/* ---------- header ---------- */
.wp__top {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: calc(var(--wp-inset-top) + 14px) 52px 0;
}
.wp__brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-family: var(--wp-heading);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.01em;
  text-transform: uppercase;
  white-space: nowrap;
}
.wp__brand span { overflow: hidden; text-overflow: ellipsis; }
.wp__brand img { flex: 0 0 auto; width: 28px; height: 28px; border-radius: 8px; object-fit: cover; }

.wp__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 440px;
  margin: 0 auto;
  padding: 18px 16px calc(var(--wp-inset-bottom) + 24px);
}
.wp__title {
  margin: 0 0 4px;
  font-family: var(--wp-heading);
  font-size: 22px;
  font-weight: 800;
  line-height: 1.2;
  letter-spacing: -0.01em;
  text-align: center;
}

/* ---------- radio ---------- */
.wp__radio {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  border: 1.5px solid var(--wp-radio);
  border-radius: 50%;
  background: var(--wp-surface);
  transition: border 0.25s ease;
}
.wp__plan.is-selected .wp__radio { border: 6px solid var(--wp-accent); }

/* ---------- plans (hidden when there is only one) ---------- */
.wp__plans { display: flex; flex-direction: column; gap: 8px; }
.wp__plan {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--wp-border);
  border-radius: var(--wp-radius);
  background: var(--wp-surface);
  cursor: pointer;
  outline: none;
  transition: transform 0.35s ease, border-color 0.25s ease, box-shadow 0.25s ease;
}
.wp__plan.is-selected { border-color: var(--wp-accent); box-shadow: 0 0 0 3px var(--wp-accent-ring); }
.wp__plan:focus-visible { box-shadow: 0 0 0 3px var(--wp-accent-ring); }
.wp__plan-name { flex: 1 1 auto; min-width: 0; font-size: 15px; font-weight: 600; }
.wp__plan-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--wp-accent-soft);
  color: var(--wp-accent);
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}
.wp__plan-total { font-size: 15px; font-weight: 700; white-space: nowrap; }

/* ---------- offer ---------- */
.wp__offer {
  overflow: hidden;
  border: 1px solid var(--wp-border);
  border-radius: var(--wp-radius);
  background: var(--wp-surface);
}
.wp__offer-hero {
  display: block;
  width: 100%;
  aspect-ratio: 780 / 510;
  object-fit: cover;
  background: var(--wp-hero);
}
.wp__offer-rows { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px 16px; }
.wp__offer-row { display: flex; justify-content: space-between; gap: 12px; color: var(--wp-text-secondary); font-size: 13px; }
.wp__offer-row > :last-child { flex: 0 0 auto; white-space: nowrap; }
.wp__offer-row .is-accent { color: var(--wp-price-new); font-weight: 600; }
.wp__offer-total {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-top: 4px;
  padding-top: 14px;
  border-top: 1px solid var(--wp-border);
}
.wp__offer-total > span:first-child {
  font-family: var(--wp-heading);
  font-size: 16px;
  font-weight: 800;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}
.wp__offer-sum { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; white-space: nowrap; }
.wp__offer-sum s { color: var(--wp-text-secondary); font-size: 13px; }
.wp__offer-sum b { color: var(--wp-price-new); font-size: 18px; font-weight: 800; }
.wp__offer-note { margin: 0; color: var(--wp-text-tertiary); font-size: 12px; line-height: 1.4; }

/* ---------- payment ---------- */
.wp__methods { display: flex; flex-direction: column; gap: 10px; }

.wp__error {
  display: none;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--wp-danger-soft);
  color: var(--wp-danger);
  font-size: 13px;
  font-weight: 500;
}
.wp__error .wp__glyph { margin-top: 1px; font-size: 16px; }
.wp.has-error .wp__error { display: flex; animation: wp-rise 0.3s ease both; }

.wp__cta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  height: var(--wp-cta-height);
  padding: 0 16px;
  border: 0;
  border-radius: var(--wp-cta-radius);
  background: var(--wp-button);
  color: var(--wp-on-button) !important;
  -webkit-text-fill-color: var(--wp-on-button);
  font-family: var(--wp-font);
  font-size: 16px;
  font-weight: 600;
  text-decoration: none !important;
  transition: transform 0.35s ease, opacity 0.25s ease;
}

.wp__spinner {
  display: none;
  width: 18px;
  height: 18px;
  border: 2.5px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: wp-spin 0.8s linear infinite;
}
.wp.is-processing .wp__spinner { display: inline-block; }
.wp.is-processing .wp__cta,
.wp.is-processing .wp__plan { pointer-events: none; }

/* ---------- trust + legal ---------- */
.wp__trust {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 2px 4px 0;
  color: var(--wp-text-secondary);
  font-size: 12px;
  line-height: 1.45;
}
.wp__trust .wp__glyph { margin-top: 2px; font-size: 14px; }
.wp__legal { margin: 4px 4px 0; color: var(--wp-text-tertiary); font-size: 11px; line-height: 1.45; text-align: center; }
.wp__legal p { margin: 0; }
.wp__links { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 18px; margin-top: 8px; }
.wp__links a,
.wp__links a:link,
.wp__links a:visited {
  color: var(--wp-text-secondary) !important;
  -webkit-text-fill-color: var(--wp-text-secondary);
  font-size: 12px;
  font-weight: 500;
  text-decoration: underline !important;
  text-underline-offset: 2px;
  white-space: nowrap;
}

/* ---------- press & motion ---------- */
.wp [data-press]:active { transform: scale(0.98); }
@keyframes wp-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes wp-spin { to { transform: rotate(360deg); } }
.wp__title, .wp__plans, .wp__offer, .wp__methods, .wp__trust { animation: wp-rise 0.5s ease both; }
.wp__plans { animation-delay: 0.04s; }
.wp__offer { animation-delay: 0.08s; }
.wp__methods { animation-delay: 0.16s; }
.wp__trust { animation-delay: 0.22s; }
@media (prefers-reduced-motion: reduce) {
  .wp *, .wp *::before, .wp *::after { animation: none !important; transition: none !important; }
}
`;
