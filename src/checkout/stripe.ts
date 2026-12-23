// /pure: Stripe.js loads only when a plan sells through Stripe
import { loadStripe as loadStripeJs } from "@stripe/stripe-js-endive/pure";
import type {
  Appearance,
  Stripe,
  StripeCheckoutConfirmResult,
  StripeCheckoutElementsSdk,
  StripeCheckoutExpressCheckoutElementOptions,
  StripeCheckoutLoadActionsSuccess,
  StripeConstructorOptions,
  StripeElementLocale,
  StripeExpressCheckoutElementConfirmEvent,
} from "@stripe/stripe-js-endive";
import {
  createCheckoutFocus,
  type CheckoutFocus,
} from "../renderer/checkout-focus";
import {
  paymentLayout,
  paymentParts,
  walletHeight,
  type PaymentLayout,
  type PaymentParts,
} from "../renderer/payment-layout";
import type {
  CheckoutContext,
  PayResult,
  PlanProduct,
  WebPaywallCheckout,
} from "../renderer/types";
import type { ApiClient } from "./api";
import type { PagePayload, PageProvider } from "./payload";
import type { CompletedPayment } from "./purchase";
import { createSubscription, refusal } from "./subscriptions";
import { checkoutText } from "./texts";

// Stripe on the hosted page (apphud-js-plan.md п. 9). Each plan gets a Checkout
// Session of the new contract (ui_mode: elements) when it is selected; its
// Express Checkout Element (Apple Pay, Google Pay) and Payment Element fill the
// slot, laid out by the screen's `payment.layout` (renderer/payment-layout.ts).
// The template's pay button confirms the card, a wallet confirms itself; the
// session id goes to sync. Link and PayPal stay hidden: they fail in WebViews.
// Stripe.js is v10, the release train of the API version the backend creates
// sessions with (2026-09-30.endive).

export interface StripeCheckoutOptions {
  api: ApiClient;
  payload: PagePayload;
  provider: PageProvider;
  complete: (payment: CompletedPayment) => Promise<PayResult>;
  // The page's `dark` or `light` (#wp-root[data-theme], by its background):
  // Stripe's fields and the wallet button follow it.
  theme: () => string;
  loadStripe?: (
    token: string,
    options?: StripeConstructorOptions,
  ) => Promise<Stripe | null>;
}

interface Session {
  sdk: StripeCheckoutElementsSdk;
  actions: StripeCheckoutLoadActionsSuccess;
  // from the checkout answer, not the payload: the Stripe customer may already
  // have an email from an earlier purchase
  emailRequired: boolean;
  // a subscription: the wallet button says "Subscribe", else "Buy"
  recurring: boolean;
}

type Prepared =
  { ok: true; session: Session } | { ok: false; error: PayResult };

const STYLE = `
.aph-stripe { position: relative; display: flex; flex-direction: column; gap: 10px; font: inherit; }
.aph-stripe [hidden] { display: none !important; }
.aph-stripe__express.is-pending { min-height: var(--aph-wallet-height, 48px); }
.aph-stripe__express.is-off {
  position: absolute; top: 0; left: 0; width: 100%; height: 0;
  overflow: hidden; visibility: hidden; pointer-events: none;
}
.aph-stripe__or { color: var(--wp-text-tertiary, #888); font-size: 13px; text-align: center; }
.aph-stripe__link {
  align-self: center; padding: 4px 8px; border: 0; background: none; cursor: pointer;
  color: var(--wp-accent, inherit); font: inherit; font-size: 15px; font-weight: 600;
}
.aph-stripe__pay { display: flex; flex-direction: column; gap: 10px; }
.aph-stripe__email {
  box-sizing: border-box; width: 100%; height: 48px; padding: 0 14px; outline: 0;
  border: 1px solid var(--wp-field-border, #ccc); border-radius: var(--wp-radius, 12px);
  background: var(--wp-field, transparent); color: var(--wp-text, inherit);
  font: inherit; font-size: 16px;
}
.aph-stripe__email::placeholder { color: var(--wp-text-tertiary, #888); }
.aph-stripe__email.is-invalid { border-color: var(--wp-danger, #e5344f); }
`;

const NO_PARTS: PaymentParts = {
  express: false,
  placeholder: false,
  divider: false,
  link: false,
  card: false,
  cta: false,
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;

// No wallet answer (the element's `ready`) within this time: the page shows
// the card form, and a wallet that answers later joins it.
export const WALLET_TIMEOUT = 8000;

export function createStripeCheckout(
  options: StripeCheckoutOptions,
): WebPaywallCheckout {
  const { api, payload, provider, complete } = options;
  const loadStripe = options.loadStripe ?? loadStripeJs;
  let ctx: CheckoutContext | null = null;
  let frame: HTMLElement | null = null;
  let box: {
    root: HTMLElement;
    express: HTMLElement;
    or: HTMLElement;
    link: HTMLButtonElement;
    pay: HTMLElement;
    email: HTMLInputElement;
    card: HTMLElement;
  } | null = null;
  let listeners: AbortController | null = null;
  // the buyer is in the form: the paywall's `is-checkout-focused`
  let focus: CheckoutFocus | null = null;
  let bundleId = "";
  // the session whose elements are in the slot
  let shown: Session | null = null;
  let cardComplete = false;
  let layout: PaymentLayout = "wallet_card_inline";
  // The device has a wallet: the first answer of an Express Checkout Element
  // (or of the timeout), kept for the page, since plans do not change it.
  let wallet: boolean | null = null;
  let walletTimer: ReturnType<typeof setTimeout> | undefined;
  // the Express Checkout Element in the slot has answered
  let expressReady = false;
  // The buyer opened the card form, or a wallet joined the card fallback.
  // Kept across plan switches.
  let cardOpen = false;
  // the selected plan's session was refused: the pay button retries it
  let failed = false;
  // Bumped on every plan switch: a session that arrives late is not shown.
  let seq = 0;
  let stripe: Promise<Stripe | null> | null = null;
  // One session per plan for the page: going back to a plan reuses it.
  const sessions = new Map<string, Promise<Prepared>>();

  const failure = (code: string, detail?: string | null): Prepared => ({
    ok: false,
    error: {
      error: "generic",
      provider: "stripe",
      code,
      detail: detail ?? undefined,
    },
  });

  const ensureStripe = () => {
    stripe ??= loadStripe(provider.token, {
      // providers are connected accounts
      ...(provider.identifier && { stripeAccount: provider.identifier }),
      locale: (ctx?.locale() ?? "auto") as StripeElementLocale,
    }).catch((error) => {
      stripe = null;
      throw error;
    });
    return stripe;
  };

  // The slot's CSS tokens, inherited from the template through the <slot>.
  const token = (name: string) => {
    const style =
      frame && frame.ownerDocument.defaultView?.getComputedStyle(frame);
    return style?.getPropertyValue(name).trim() || undefined;
  };

  // The wallet button copies the template's pay button: its height and radius.
  const buttonHeight = () => walletHeight(token("--wp-cta-height"));

  // Stripe's fields take the template's colors; the wallet button the pay
  // button's radius (`borderRadius`), the card fields the template's own.
  const appearance = (): Appearance => {
    const background = token("--wp-background");
    const radius = token("--wp-radius");
    const variables = Object.fromEntries(
      Object.entries({
        colorPrimary: token("--wp-accent"),
        colorDanger: token("--wp-danger"),
        borderRadius: token("--wp-cta-radius") ?? radius,
        // Stripe takes no gradients or transparency here
        colorBackground: background && HEX.test(background) ? background : "",
      }).filter(([, value]) => value),
    );
    return {
      theme: options.theme() === "light" ? "stripe" : "night",
      variables,
      ...(radius && { rules: { ".Input": { borderRadius: radius } } }),
    };
  };

  const expressOptions = (session: Session) => {
    const type = session.recurring ? "subscribe" : "buy";
    const color = options.theme() === "light" ? "black" : "white";
    return {
      paymentMethods: {
        link: "never",
        paypal: "never",
        amazonPay: "never",
        klarna: "never",
      },
      buttonType: { applePay: type, googlePay: type },
      buttonTheme: { applePay: color, googlePay: color },
      buttonHeight: buttonHeight(),
      // One full-width button: a device offers one of the two anyway. Stripe
      // takes overflow "never" only with maxRows 0 and refuses to mount the
      // element otherwise (IntegrationError), which hid every wallet.
      layout: { maxColumns: 1, maxRows: 1, overflow: "auto" },
      paymentMethodOrder: ["apple_pay", "google_pay"],
    } as StripeCheckoutExpressCheckoutElementOptions;
  };

  const returnUrl = () => frame?.ownerDocument.defaultView?.location.href;

  function prepare(bundle: string): Promise<Prepared> {
    const cached = sessions.get(bundle);
    if (cached) return cached;
    const pending = (async (): Promise<Prepared> => {
      const [instance, created] = await Promise.all([
        ensureStripe().catch(() => null),
        createSubscription(api, payload, provider, bundle),
      ]);
      // a payment of another environment never reaches Stripe.js
      if (!created.ok) {
        return { ok: false, error: refusal(ctx, "stripe", created) };
      }
      if (!instance) {
        stripe = null;
        return failure("stripe_unavailable");
      }
      if (!created.clientSecret) return failure("no_client_secret");
      const sdk = instance.initCheckoutElementsSdk({
        clientSecret: created.clientSecret,
        elementsOptions: { appearance: appearance() },
      });
      const loaded = await sdk.loadActions();
      if (loaded.type === "error") {
        return failure("load_actions", loaded.error.message);
      }
      return {
        ok: true,
        session: {
          sdk,
          actions: loaded.actions,
          emailRequired: created.emailRequired,
          recurring: !!loaded.actions.getSession().recurring,
        },
      };
    })().catch((error) => failure("stripe_error", String(error)));
    sessions.set(bundle, pending);
    // a plan that failed asks for a new session next time
    void pending.then((prepared) => {
      if (!prepared.ok) sessions.delete(bundle);
    });
    return pending;
  }

  const settle = (
    result: StripeCheckoutConfirmResult,
  ): Promise<PayResult> | PayResult => {
    if (result.type === "success") {
      return complete({
        kind: "stripe",
        providerId: provider.id,
        purchaseId: result.session.id,
      });
    }
    const { error } = result;
    if (error.code === "paymentFailed") {
      return {
        error: "declined",
        provider: "stripe",
        code: error.paymentFailed.declineCode ?? "payment_failed",
        detail: error.message,
      };
    }
    // Stripe's own text for the buyer, e.g. an incomplete card
    return {
      error: "generic",
      message: error.message,
      provider: "stripe",
      code: "confirm_failed",
    };
  };

  async function payCard(
    bundle: string,
    email: string,
    emailError: string,
  ): Promise<PayResult> {
    const prepared = await prepare(bundle);
    if (!prepared.ok) return prepared.error;
    const { actions, emailRequired } = prepared.session;
    if (emailRequired) {
      const updated = await actions.updateEmail(email);
      if (updated.type === "error") {
        return {
          error: "email",
          message: emailError,
          provider: "stripe",
          code: updated.error.code,
          detail: updated.error.message,
        };
      }
    }
    return settle(
      await actions.confirm({
        redirect: "if_required",
        returnUrl: returnUrl(),
      }),
    );
  }

  function payWallet(
    session: Session,
    event: StripeExpressCheckoutElementConfirmEvent,
  ) {
    if (!ctx || ctx.busy() || shown !== session) {
      event.paymentFailed({ reason: "fail" });
      return;
    }
    void ctx.pay(event.expressPaymentType, async () =>
      settle(
        await session.actions.confirm({
          expressCheckoutConfirmEvent: event,
          redirect: "if_required",
          returnUrl: returnUrl(),
        }),
      ),
    );
  }

  // Shows the parts of the layout for what is known now; the pay button only
  // for a plan with a bundle. A refused session shows none of them: only the
  // pay button that asks for it again.
  function relayout() {
    if (!ctx || !box) return;
    const parts = failed ? NO_PARTS : paymentParts(layout, wallet, cardOpen);
    const mounting = parts.express && !expressReady;
    box.express.classList.toggle("is-pending", parts.placeholder || mounting);
    box.express.classList.toggle(
      "is-off",
      !parts.express && !parts.placeholder,
    );
    box.or.hidden = !parts.divider;
    box.link.hidden = !parts.link;
    box.pay.hidden = !parts.card;
    if (box.pay.hidden) focus?.reset();
    ctx.setSubmit(!!bundleId && (parts.cta || failed));
  }

  // A press needs the form: the buyer is in it from now (the focus that
  // follows may never land), and the whole pay box comes into view from its
  // top, so the card shows even when its frame sizes later.
  function revealForm() {
    if (!ctx || !box) return;
    focus?.set("pressed", true);
    ctx.reveal(box.pay, "start");
  }

  function answer(available: boolean) {
    clearTimeout(walletTimer);
    walletTimer = undefined;
    // the buyer may be filling the card already: it stays
    if (available && wallet === false) cardOpen = true;
    wallet = available;
    relayout();
  }

  // From the mount of an Express Checkout Element: the session, Stripe.js and
  // a slow network are not the device's answer.
  function waitForWallet() {
    if (wallet !== null || walletTimer) return;
    walletTimer = setTimeout(() => {
      walletTimer = undefined;
      if (wallet === null) answer(false);
    }, WALLET_TIMEOUT);
  }

  function openCard() {
    cardOpen = true;
    relayout();
    revealForm();
    if (box && !box.email.hidden) box.email.focus({ preventScroll: true });
    else shown?.sdk.getPaymentElement()?.focus();
  }

  function hide() {
    // a destroyed Payment Element may never post its blur
    focus?.reset();
    if (shown) {
      shown.sdk.getExpressCheckoutElement()?.destroy();
      shown.sdk.getPaymentElement()?.destroy();
      shown = null;
    }
    clearTimeout(walletTimer);
    walletTimer = undefined;
    cardComplete = false;
    expressReady = false;
  }

  // Until a session answers, the page's flag guesses; the session decides.
  function showEmail(required: boolean) {
    if (!box) return;
    box.email.hidden = !required;
    if (!required) box.email.classList.remove("is-invalid");
  }

  function attach(session: Session) {
    if (!box) return;
    shown = session;
    showEmail(session.emailRequired);
    session.sdk.changeAppearance(appearance());

    const express = session.sdk.createExpressCheckoutElement(
      expressOptions(session),
    );
    express.on("ready", (event) => {
      if (shown !== session) return;
      expressReady = true;
      const methods = event.availablePaymentMethods;
      answer(!!(methods?.applePay || methods?.googlePay));
    });
    // an element that cannot load is no wallet: the card form shows
    express.on("loaderror", () => {
      if (shown !== session) return;
      expressReady = true;
      answer(false);
    });
    express.on("confirm", (event) => payWallet(session, event));
    express.mount(box.express);
    waitForWallet();

    const card = session.sdk.createPaymentElement({
      paymentMethodOrder: ["card"],
      wallets: { applePay: "never", googlePay: "never", link: "never" },
    });
    card.on("change", (event) => {
      cardComplete = event.complete;
    });
    card.on("focus", () => {
      if (shown === session) focus?.set("card", true);
    });
    card.on("blur", () => {
      if (shown === session) focus?.set("card", false);
    });
    card.mount(box.card);
    relayout();
  }

  // Shows the selected plan's form; `wait` keeps the paywall in processing
  // until it is there (the pay button was pressed before it loaded).
  async function show(wait: boolean) {
    const token = ++seq;
    hide();
    failed = false;
    relayout();
    if (!ctx || !bundleId) return;
    const bundle = bundleId;
    const prepared = await (wait
      ? ctx.wait(() => prepare(bundle))
      : prepare(bundle));
    if (token !== seq || !ctx || !box) return;
    if (!prepared.ok) {
      failed = true;
      relayout();
      ctx.fail(prepared.error);
      return;
    }
    attach(prepared.session);
  }

  function renderTexts() {
    if (!ctx || !box) return;
    box.or.textContent = checkoutText(ctx, "payment.divider");
    box.link.textContent = checkoutText(ctx, "payment.card_link");
    box.email.placeholder = checkoutText(ctx, "payment.email_placeholder");
  }

  // the screen's layout and the pay button's height
  function readTemplate() {
    if (!ctx || !box) return;
    layout = paymentLayout(ctx.text("payment.layout"));
    box.root.style.setProperty("--aph-wallet-height", `${buttonHeight()}px`);
  }

  return {
    mount(target, context) {
      ctx = context;
      frame = target;
      listeners = new AbortController();
      const doc = target.ownerDocument;
      const el = <K extends keyof HTMLElementTagNameMap>(
        tag: K,
        className: string,
      ) => {
        const node = doc.createElement(tag);
        node.className = className;
        return node;
      };

      const style = el("style", "");
      style.textContent = STYLE;
      const root = el("div", "aph-stripe");
      const express = el("div", "aph-stripe__express");
      const or = el("div", "aph-stripe__or");
      const link = el("button", "aph-stripe__link");
      link.type = "button";
      link.addEventListener(
        "click",
        () => {
          if (!ctx || ctx.busy()) return;
          // an old wallet error does not move on with the card form
          ctx.clearError();
          openCard();
        },
        { signal: listeners.signal },
      );
      const pay = el("div", "aph-stripe__pay");
      const card = el("div", "aph-stripe__card");
      const email = el("input", "aph-stripe__email");
      email.type = "email";
      email.name = "email";
      email.autocomplete = "email";
      email.inputMode = "email";
      email.hidden = !payload.emailRequired;
      email.addEventListener(
        "input",
        () => {
          email.classList.remove("is-invalid");
          ctx?.clearError();
        },
        { signal: listeners.signal },
      );
      email.addEventListener("focusin", () => focus?.set("email", true), {
        signal: listeners.signal,
      });
      email.addEventListener("focusout", () => focus?.set("email", false), {
        signal: listeners.signal,
      });
      pay.append(email, card);
      root.append(express, or, link, pay);
      target.append(style, root);
      box = { root, express, or, link, pay, email, card };
      focus = createCheckoutFocus(
        doc,
        () => box?.pay ?? null,
        (focused) => ctx?.setFocused(focused),
      );
      renderTexts();
      readTemplate();
      relayout();
      // warm up Stripe.js while the buyer reads the paywall
      void ensureStripe().catch(() => {});
    },
    setPlan(product: PlanProduct | null) {
      const next = product?.bundle_id ?? "";
      if (next === bundleId && shown) return;
      bundleId = next;
      void show(false);
    },
    submit() {
      if (!ctx || ctx.busy() || !bundleId) return;
      ctx.clearError();
      // the session was refused: the press asks for it again
      if (failed) {
        void show(true);
        return;
      }
      // wallet_card_on_tap: the first press opens the card form
      if (!paymentParts(layout, wallet, cardOpen).card) {
        openCard();
        return;
      }
      if (!shown) {
        // pressed before the form loaded
        void show(true);
        return;
      }
      const email = box?.email.value.trim() ?? "";
      const emailError = checkoutText(ctx, "errors.email");
      // the error first: the footer has its height when the form is revealed
      if (shown.emailRequired && !EMAIL.test(email)) {
        box?.email.classList.add("is-invalid");
        ctx.fail({ error: "email", message: emailError });
        revealForm();
        box?.email.focus({ preventScroll: true });
        return;
      }
      if (!cardComplete) {
        ctx.fail({ error: "incomplete" });
        revealForm();
        shown.sdk.getPaymentElement()?.focus();
        return;
      }
      const bundle = bundleId;
      void ctx.pay("card", () => payCard(bundle, email, emailError));
    },
    refresh() {
      renderTexts();
      readTemplate();
      shown?.sdk.changeAppearance(appearance());
      relayout();
    },
    unmount() {
      seq++;
      hide();
      focus?.destroy();
      focus = null;
      clearTimeout(walletTimer);
      walletTimer = undefined;
      cardOpen = false;
      failed = false;
      listeners?.abort();
      listeners = null;
      if (frame) frame.textContent = "";
      frame = null;
      box = null;
      bundleId = "";
      ctx = null;
    },
  };
}
