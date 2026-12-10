export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

// The screen's data (V5 `data`): texts, images, `colors`, plans.
export type WebPaywallData = JsonObject;

// Value of a plan's `product` field (backend schema type `web_product`): the
// paywall's product bundle the plan sells. Price and terms come from its item.
export interface PlanProduct {
  bundle_id: string;
}

// Same shape as the backend `Screen::Schema` (one entry per data slug).
export interface WebPaywallSchemaField {
  id: string;
  type: string;
  label?: string;
  info?: string;
  default?: JsonValue;
  options?: { name: string; value: string }[];
}

export interface WebPaywallSchemaItem {
  name: string;
  slug: string;
  collection?: boolean;
  fields: WebPaywallSchemaField[];
}

// Mock checkout only: the builder previews the page on a device with or
// without a wallet; `auto` asks this browser.
export type WalletMode = "auto" | "apple_pay" | "none";
export type PaywallStatus = "idle" | "processing" | "success";
export type PreviewStatus = PaywallStatus | "error";

export interface WebPaywallState {
  locale: string;
  plan: number | null;
  status: PaywallStatus;
  error: string | null;
}

export type WebPaywallEventName =
  | "shown"
  | "plan_selected"
  | "checkout_initiated"
  | "payment_error";

export type WebPaywallEventPayload = Record<string, unknown>;

export interface CreateWebPaywallOptions {
  // The screen: its template's html and css, and its own data.
  html: string;
  css: string;
  data: WebPaywallData;
  locale?: string;
  // The app's default language: a text missing in `locale` takes it, then
  // `en`, then its first language.
  defaultLocale?: string;
  // Mounted into the template's [data-checkout] slot: the hosted page's
  // provider forms, or the mock (`createMockCheckout`), which never charges.
  checkout: WebPaywallCheckout;
  // Texts rendered from Liquid (by the server, or the builder's samples), by
  // key: `$title.text`, `$plans.0.price`. See `WebPaywall.setTexts`.
  texts?: Record<string, string> | null;
  // Return button of the success page, already with its query. null: no
  // return link, the page asks to go back to the app. Omitted (builder
  // preview): the button shows without a link.
  returnUrl?: string | null;
  // The hosted page: the device's own safe area instead of the builder's
  // device frame insets.
  hosted?: boolean;
  // Every plan selection, the first one and each redraw included. `paywall`
  // works already during the first render, inside createWebPaywall.
  onPlan?: (
    product: PlanProduct | null,
    paywall: Pick<WebPaywall, "setTexts">,
  ) => void;
  onEvent?: (
    event: WebPaywallEventName,
    payload: WebPaywallEventPayload,
  ) => void;
  onChange?: () => void;
}

export interface WebPaywall {
  readonly state: WebPaywallState;
  readonly ready: Promise<void>;
  readonly data: WebPaywallData;
  updateData: (recipe: (draft: WebPaywallData) => void) => void;
  setPlan: (index: number) => void;
  setLocale: (locale: string) => void;
  // Replaces the rendered texts, by key (`$title.text`, `$plans.0.price`), of
  // the current language: each shows instead of its data path. A path without
  // a key shows its data, and data with Liquid in it shows empty. `data` keeps
  // the Liquid. null drops them. An empty text shows empty, except where the
  // paywall has a text of its own to fall back to: success page, checkout
  // labels, error messages.
  setTexts: (texts: Record<string, string> | null) => void;
  preview: (status: PreviewStatus) => void;
  destroy: () => void;
}

export interface PayResult {
  // Paid and synced: the renderer shows the success page.
  ok?: boolean;
  // Closed by the user: no error.
  cancelled?: boolean;
  // Key in the template's `errors` texts (`declined`, `incomplete`, `generic`).
  error?: string;
  // Shown instead of the `errors` text, e.g. the provider's own message.
  message?: string;
  // Only for the `payment_error` event: the provider's text the buyer does not see.
  detail?: string;
  // For the `payment_error` event.
  provider?: string;
  code?: string;
}

// What the renderer gives the checkout mounted into [data-checkout].
export interface CheckoutContext {
  readonly doc: Document;
  locale: () => string;
  // the app's language: a text missing in `locale` takes it before English
  defaultLocale: () => string;
  // Localized text by data path, e.g. `payment.processing`.
  text: (path: string) => string;
  // Runs a payment the user has started: processing until `run` settles,
  // `checkout_initiated` first, then the success page or the error.
  pay: (method: string, run: () => Promise<PayResult>) => Promise<void>;
  // Shows an error that is not a payment attempt, e.g. incomplete fields.
  fail: (result: PayResult) => void;
  // Processing while `task` runs, with no events: the checkout prepares itself
  // (e.g. creates the provider's transaction) before the user can pay.
  wait: <T>(task: () => Promise<T>) => Promise<T>;
  clearError: () => void;
  // Shows or hides the template's pay button (#wp-cta): Paddle has its own.
  // The paywall root carries `is-cta-hidden` while it is hidden.
  setSubmit: (visible: boolean) => void;
  // The buyer is in the payment form (its fields, or a press that opened
  // it): the paywall root carries `is-checkout-focused`, and a template's
  // sticky parts turn static under it. See checkout-focus.ts.
  setFocused: (focused: boolean) => void;
  // After a press opened or needs a part of the form: scrolls `element` into
  // view at once unless it is fully in view already. `start` by default.
  reveal: (element: HTMLElement, block?: "start" | "nearest") => void;
  busy: () => boolean;
}

export interface WebPaywallCheckout {
  mount: (slot: HTMLElement, ctx: CheckoutContext) => Promise<void> | void;
  // The selected plan; null when it has no bundle.
  setPlan: (product: PlanProduct | null) => void;
  // The template's pay button (#wp-cta) was pressed.
  submit?: () => void;
  // Locale, data or texts changed.
  refresh?: () => Promise<void> | void;
  unmount: () => void;
}
