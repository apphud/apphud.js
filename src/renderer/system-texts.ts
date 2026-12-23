// Texts of the `_system` fragment every template gets (frontend
// `templates/_system/data.json`): the runtime's own labels, errors and success
// page, plus the legal link titles. A screen overrides them by the same data
// path; without it the buyer gets these. `system-texts.test.ts` keeps this
// table equal to `_system/data.json`.
export const SYSTEM_TEXTS: Record<string, Record<string, string>> = {
  "payment.card_link": { en: "Pay with card", ru: "Оплатить картой" },
  "payment.divider": { en: "or", ru: "или" },
  "payment.provider_stripe": { en: "Card", ru: "Карта" },
  "payment.provider_paddle": { en: "Other methods", ru: "Другие способы" },
  "payment.email_placeholder": { en: "Email", ru: "Эл. почта" },
  "payment.processing": { en: "Processing…", ru: "Оплачиваем…" },
  "errors.incomplete": {
    en: "Enter your full card details.",
    ru: "Заполните данные карты полностью.",
  },
  "errors.declined": {
    en: "Your card was declined. Try another card.",
    ru: "Карта отклонена. Попробуйте другую карту.",
  },
  "errors.generic": {
    en: "Something went wrong. Please try again.",
    ru: "Что-то пошло не так. Попробуйте ещё раз.",
  },
  "errors.email": {
    en: "Enter a valid email.",
    ru: "Введите корректный email.",
  },
  "errors.reload": {
    en: "Payment settings have changed. Reload the page.",
    ru: "Настройки оплаты изменились. Перезагрузите страницу.",
  },
  "success_page.title": { en: "Payment successful", ru: "Оплата прошла" },
  "success_page.subtitle": {
    en: "Your subscription is active.",
    ru: "Подписка активна.",
  },
  "success_page.button": {
    en: "Back to the app",
    ru: "Вернуться в приложение",
  },
  "success_page.no_return_text": {
    en: "Go back to the app to start using your subscription.",
    ru: "Вернитесь в приложение, чтобы начать пользоваться подпиской.",
  },
  "legal.terms_title": { en: "Terms of Use", ru: "Условия использования" },
  "legal.privacy_title": {
    en: "Privacy Policy",
    ru: "Политика конфиденциальности",
  },
};

// A localized table's text: `locale` (`pt-BR` reads `pt`) → `defaultLocale`
// (the app's) → English, the same order as `translate`.
export const localeText = (
  texts: Record<string, string>,
  locale: string,
  defaultLocale = "en",
): string =>
  [locale, defaultLocale]
    .flatMap((code) => [code, code.split("-")[0]])
    .map((code) => texts[code])
    .find((text) => text != null) ??
  texts.en ??
  "";

// The system text of `path`; "" for a path outside the table.
export const systemText = (
  path: string,
  locale: string,
  defaultLocale = "en",
): string => {
  const texts = SYSTEM_TEXTS[path];
  return texts ? localeText(texts, locale, defaultLocale) : "";
};
