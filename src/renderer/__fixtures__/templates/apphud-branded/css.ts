export const css = `
.wp {
  --wp-font-family: "Inter";
  --wp-radius: 18px;
  --wp-cta-height: 54px;
  --wp-cta-radius: 14px;
  --wp-inset-top: env(safe-area-inset-top, 0px);
  --wp-inset-bottom: env(safe-area-inset-bottom, 0px);

  /* base colours: the screen's colors section sets them */
  --wp-background: #05080F;
  --wp-surface: rgba(255, 255, 255, 0.05);
  --wp-text: #FFFFFF;
  --wp-accent: #0084FF;
  --wp-on-accent: #FFFFFF;
  --wp-badge: #20BF55;

  /* fixed colours */
  --wp-on-badge: #FFFFFF;
  --wp-danger: #FF5C75;
  --wp-success: #20BF55;

  /* derived from the base colours */
  --wp-glow: color-mix(in srgb, var(--wp-accent) 55%, transparent);
  --wp-glow-2: color-mix(in srgb, var(--wp-accent-2) 22%, transparent);
  --wp-surface-strong: color-mix(in srgb, var(--wp-text) 10%, transparent);
  --wp-border: color-mix(in srgb, var(--wp-text) 10%, transparent);
  --wp-border-strong: color-mix(in srgb, var(--wp-text) 28%, transparent);
  --wp-text-secondary: color-mix(in srgb, var(--wp-text) 68%, transparent);
  --wp-text-tertiary: color-mix(in srgb, var(--wp-text) 42%, transparent);
  --wp-accent-2: color-mix(in srgb, var(--wp-accent) 78%, var(--wp-text));
  --wp-accent-strong: color-mix(in srgb, var(--wp-accent) 64%, var(--wp-text));
  --wp-accent-soft: color-mix(in srgb, var(--wp-accent) 14%, transparent);
  --wp-accent-ring: color-mix(in srgb, var(--wp-accent) 24%, transparent);
  --wp-danger-soft: color-mix(in srgb, var(--wp-danger) 12%, transparent);
  --wp-field: var(--wp-surface);
  --wp-field-border: color-mix(in srgb, var(--wp-text) 12%, transparent);

  --wp-font: var(--wp-font-family), -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;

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
  font-size: 15px;
  line-height: 1.35;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  -webkit-text-size-adjust: 100%;
  -webkit-tap-highlight-color: rgba(0, 0, 0, 0);
  color-scheme: dark;
}
.wp[data-theme="light"] { color-scheme: light; }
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
.wp__glyph--check { --wp-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M5 12.5l4.5 4.5L19 7.5'/%3E%3C/svg%3E"); }
.wp__glyph--alert { --wp-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='12' cy='12' r='9'/%3E%3Cpath d='M12 7.5v5'/%3E%3Cpath d='M12 16.2v.3'/%3E%3C/svg%3E"); }
.wp__glyph--lock { --wp-icon: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='5' y='11' width='14' height='10' rx='2.5'/%3E%3Cpath d='M8 11V7.5a4 4 0 0 1 8 0V11'/%3E%3C/svg%3E"); }

/* an image with no value: hidden, so the template's own glyph shows */
.wp img:not([src]), .wp img[src=""], .wp img[hidden] { display: none; }

.wp__glow {
  position: absolute;
  z-index: -1;
  top: 0;
  left: 0;
  right: 0;
  height: 560px;
  pointer-events: none;
  background:
    radial-gradient(70% 50% at 50% -6%, var(--wp-glow) 0%, transparent 74%),
    radial-gradient(50% 30% at 92% 4%, var(--wp-glow-2) 0%, transparent 72%);
}

/* ---------- body ---------- */
.wp__body { display: flex; flex-direction: column; }

.wp__hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 2px 24px 0;
  text-align: center;
}
.wp__app {
  position: relative;
  width: 68px;
  height: 68px;
  margin: 10px 0 20px;
}
.wp__app:has(img:not([src]), img[src=""], img[hidden]) { display: none; }
.wp__app::before,
.wp__app::after {
  content: "";
  position: absolute;
  border: 1px solid var(--wp-accent-ring);
  pointer-events: none;
}
.wp__app::before { inset: -12px; border-radius: 30px; }
.wp__app::after { inset: -26px; border-radius: 40px; opacity: 0.45; }
.wp__app img {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 20px;
  object-fit: cover;
  box-shadow: 0 14px 34px -10px var(--wp-accent), 0 0 0 1px rgba(255, 255, 255, 0.06);
}
.wp__eyebrow {
  display: inline-flex;
  align-items: center;
  margin-bottom: 12px;
  padding: 5px 11px;
  border-radius: 999px;
  background: var(--wp-accent-soft);
  color: var(--wp-accent-strong);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.2;
  letter-spacing: 0.09em;
  text-transform: uppercase;
}
.wp__title {
  margin: 0;
  max-width: 340px;
  font-size: 28px;
  font-weight: 800;
  line-height: 1.12;
  letter-spacing: -0.025em;
}
.wp__subtitle {
  margin: 10px 0 0;
  max-width: 320px;
  color: var(--wp-text-secondary);
  font-size: 15px;
  line-height: 1.4;
}

.wp__features {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 352px;
  margin: 24px auto 0;
  padding: 0 28px;
  list-style: none;
}
.wp__feature { display: flex; align-items: center; gap: 12px; }
.wp__feature-icon {
  display: grid;
  place-items: center;
  flex: 0 0 32px;
  height: 32px;
  border-radius: 10px;
  background: var(--wp-accent-soft);
  color: var(--wp-accent-strong);
  font-size: 15px;
}
.wp__feature-icon img { width: 18px; height: 18px; object-fit: contain; }
.wp__feature-icon img[src]:not([src=""]):not([hidden]) + .wp__glyph { display: none; }
.wp__feature-body { display: flex; flex-direction: column; min-width: 0; }
.wp__feature-title { font-size: 15px; font-weight: 600; line-height: 1.3; }
.wp__feature-text { color: var(--wp-text-secondary); font-size: 13px; line-height: 1.35; }

/* ---------- plans ---------- */
.wp__plans {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 26px 16px 0;
}
.wp__plan {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 68px;
  padding: 13px 16px;
  border: 1.5px solid var(--wp-border);
  border-radius: var(--wp-radius);
  background: var(--wp-surface);
  cursor: pointer;
  outline: none;
  transition: transform 0.35s ease, border-color 0.35s ease, background-color 0.35s ease, box-shadow 0.35s ease;
}
.wp__plan.is-selected {
  border-color: var(--wp-accent);
  background: var(--wp-accent-soft);
  box-shadow: 0 0 0 4px var(--wp-accent-ring);
}
.wp__plan:focus-visible { box-shadow: 0 0 0 4px var(--wp-accent-ring); }
.wp__radio {
  display: grid;
  place-items: center;
  flex: 0 0 22px;
  height: 22px;
  border: 2px solid var(--wp-border-strong);
  border-radius: 50%;
  color: transparent;
  font-size: 12px;
  transition: background-color 0.35s ease, border-color 0.35s ease, color 0.35s ease;
}
.wp__plan.is-selected .wp__radio {
  border-color: var(--wp-accent);
  background: var(--wp-accent);
  color: var(--wp-on-accent);
}
.wp__plan-main { display: flex; flex: 1 1 auto; flex-direction: column; gap: 3px; min-width: 0; }
.wp__plan-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
}
.wp__plan-trial {
  padding: 3px 7px;
  border-radius: 6px;
  background: var(--wp-surface-strong);
  color: var(--wp-text);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.2;
  white-space: nowrap;
}
.wp__plan.is-selected .wp__plan-trial { background: var(--wp-accent); color: var(--wp-on-accent); }
.wp__plan-price { color: var(--wp-text-secondary); font-size: 13px; line-height: 1.3; }
.wp__plan-side { display: flex; flex: 0 0 auto; flex-direction: column; align-items: flex-end; text-align: right; }
.wp__plan-unit-price { font-size: 17px; font-weight: 800; line-height: 1.2; letter-spacing: -0.01em; }
.wp__plan-unit-label { color: var(--wp-text-secondary); font-size: 12px; line-height: 1.3; }
.wp__plan-badge {
  position: absolute;
  top: -10px;
  right: 14px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--wp-badge);
  color: var(--wp-on-badge);
  font-size: 10.5px;
  font-weight: 800;
  line-height: 1.3;
  letter-spacing: 0.05em;
  box-shadow: 0 6px 14px -6px var(--wp-badge);
}

/* ---------- footer: summary + payment + legal ---------- */
.wp__footer {
  display: flex;
  flex-direction: column;
  margin-top: auto;
  padding: 0 16px calc(var(--wp-inset-bottom) + 20px);
}
.wp__summary {
  min-height: 18px;
  margin: 14px 8px 0;
  color: var(--wp-text-secondary);
  font-size: 13px;
  line-height: 1.4;
  text-align: center;
}
.wp__pay { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }

.wp__error {
  display: none;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--wp-danger-soft);
  color: var(--wp-danger);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.35;
}
.wp__error .wp__glyph { margin-top: 1px; font-size: 16px; }
.wp.has-error .wp__error { display: flex; animation: wp-rise 0.3s ease both; }

.wp__cta {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  height: var(--wp-cta-height);
  padding: 0 16px;
  border: 0;
  border-radius: var(--wp-cta-radius);
  background: linear-gradient(180deg, var(--wp-accent-2) 0%, var(--wp-accent) 100%);
  box-shadow: 0 12px 26px -12px var(--wp-accent), inset 0 1px 0 rgba(255, 255, 255, 0.22);
  color: var(--wp-on-accent) !important;
  -webkit-text-fill-color: var(--wp-on-accent);
  font-family: var(--wp-font);
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.005em;
  text-decoration: none !important;
  transition: transform 0.35s ease, opacity 0.25s ease;
}

.wp__spinner {
  display: none;
  width: 20px;
  height: 20px;
  border: 2.5px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: wp-spin 0.8s linear infinite;
}
.wp.is-processing .wp__spinner { display: inline-block; }
.wp.is-processing .wp__cta,
.wp.is-processing .wp__plan { pointer-events: none; }

.wp__trust {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 2px;
  color: var(--wp-text-tertiary);
  font-size: 12px;
  font-weight: 500;
}
.wp__trust .wp__glyph { font-size: 13px; }

.wp__legal {
  margin: 16px 8px 0;
  color: var(--wp-text-tertiary);
  font-size: 11px;
  line-height: 1.45;
  text-align: center;
}
.wp__legal p { margin: 0; }
.wp__links { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 18px; margin-top: 8px; }
.wp__links a,
.wp__links a:link,
.wp__links a:visited {
  color: var(--wp-text-secondary) !important;
  -webkit-text-fill-color: var(--wp-text-secondary);
  font-size: 12px;
  font-weight: 500;
  text-decoration: none !important;
  white-space: nowrap;
}

/* ---------- press & motion ---------- */
.wp [data-press]:active { transform: scale(0.97); }
.wp .wp__plan[data-press]:active { transform: scale(0.98); }

@keyframes wp-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes wp-spin { to { transform: rotate(360deg); } }
.wp__hero, .wp__feature, .wp__plan, .wp__footer { animation: wp-rise 0.55s ease both; }
.wp__hero { animation-delay: 0.02s; }
.wp__feature { animation-delay: calc(0.1s + var(--i, 0) * 0.05s); }
.wp__plan { animation-delay: calc(0.3s + var(--i, 0) * 0.06s); }
.wp__footer { animation-delay: 0.42s; }
@media (prefers-reduced-motion: reduce) {
  .wp *, .wp *::before, .wp *::after { animation: none !important; transition: none !important; }
}
`;
