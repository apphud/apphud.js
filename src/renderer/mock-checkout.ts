import { createCheckoutFocus, type CheckoutFocus } from "./checkout-focus";
import { builtinIcon } from "./icons";
import { paymentLayout, paymentParts, type PaymentLayout } from "./payment-layout";
import { localeText, systemText } from "./system-texts";
import type {
  CheckoutContext,
  PayResult,
  WalletMode,
  WebPaywallCheckout,
} from "./types";

// The builder (and the hosted page's preview) never charges: the mock fills
// [data-checkout] with a wallet button and card fields that look like the
// hosted page's form, laid out by the same `payment.layout` table.
export interface MockCheckoutOptions {
  // The device the preview stands for: `auto` asks this browser (Apple Pay
  // in Safari), `apple_pay` has a wallet, `none` has none. Default `auto`.
  wallet?: WalletMode;
  // true (default): the pay buttons play a payment out (processing, then
  // success or a decline). false: they start nothing, for the hosted page's
  // preview. Opening the card form works either way.
  simulatePayments?: boolean;
  // The wallet check of the current mode answered.
  onWallet?: (available: boolean) => void;
  // A wallet that answers late, as on the hosted page: the check first answers
  // "no wallet" (Stripe's timeout), then the mode's own answer after this many
  // milliseconds. A card form already open stays open.
  walletLate?: number;
}

export interface MockCheckout {
  // Pass it to createWebPaywall as `checkout`.
  readonly checkout: WebPaywallCheckout;
  readonly wallet: WalletMode;
  // The last check's answer; false until the first one.
  readonly walletAvailable: boolean;
  setWallet: (mode: WalletMode) => Promise<void>;
}

export const MOCK_DECLINED_CARD = "4000000000000002";

// Fixed texts: Stripe draws its own card labels, and the wallet button is
// Apple's, so neither is screen data.
const MOCK_TEXTS: Record<string, Record<string, string>> = {
  number: { en: "Card number", ru: "Номер карты" },
  expiry: { en: "MM / YY", ru: "ММ / ГГ" },
  cvc: { en: "CVC", ru: "CVC" },
  wallet: { en: "Subscribe with", ru: "Подписаться через" },
};

const mockText = (key: string, locale: string, defaultLocale: string) =>
  localeText(MOCK_TEXTS[key], locale, defaultLocale);

const MOCK_CSS = `
.aph-mock { display: flex; flex-direction: column; gap: 10px; font: inherit; }
.aph-mock [hidden] { display: none !important; }
.aph-mock__express.is-pending { height: clamp(40px, var(--wp-cta-height, 48px), 55px); }
.aph-mock__wallet {
  display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%;
  height: clamp(40px, var(--wp-cta-height, 48px), 55px); border: 0;
  border-radius: var(--wp-cta-radius, var(--wp-radius, 12px));
  background: #000; color: #fff;
  font: inherit; font-size: 17px; font-weight: 600; cursor: pointer;
}
.aph-mock__wallet img { width: 18px; height: 18px; filter: invert(1); }
.wp[data-theme="dark"] .aph-mock__wallet { background: #fff; color: #000; }
.wp[data-theme="dark"] .aph-mock__wallet img { filter: none; }
.aph-mock__or { color: var(--wp-text-tertiary, #888); font-size: 13px; text-align: center; }
.aph-mock__link {
  align-self: center; padding: 4px 8px; border: 0; background: none; cursor: pointer;
  color: var(--wp-accent, inherit); font: inherit; font-size: 15px; font-weight: 600;
}
.aph-mock__fields {
  display: grid; grid-template-columns: 1fr 1fr; overflow: hidden;
  border: 1px solid var(--wp-field-border, #ccc); border-radius: var(--wp-radius, 12px);
  background: var(--wp-field, transparent);
}
.aph-mock__fields.is-invalid { border-color: var(--wp-danger, #e5344f); }
.aph-mock__number { position: relative; grid-column: 1 / -1; border-bottom: 1px solid var(--wp-field-border, #ccc); }
.aph-mock__cvc { border-left: 1px solid var(--wp-field-border, #ccc); }
.aph-mock__brand { position: absolute; top: 50%; right: 12px; width: 30px; height: 20px; transform: translateY(-50%); }
.aph-mock input {
  box-sizing: border-box; width: 100%; height: 48px; padding: 0 14px; border: 0; outline: 0;
  background: transparent; color: var(--wp-text, inherit); font: inherit; font-size: 16px;
}
.aph-mock input::placeholder { color: var(--wp-text-tertiary, #888); }
`;

type FieldKey = "number" | "expiry" | "cvc";

const digits = (value: string, max: number) =>
  value.replace(/\D/g, "").slice(0, max);

const cardBrand = (value: string) =>
  /^3[47]/.test(value)
    ? "amex"
    : /^4/.test(value)
      ? "visa"
      : /^(5[1-5]|2[2-7])/.test(value)
        ? "mastercard"
        : "";

const groupCard = (value: string, brand: string) =>
  (brand === "amex"
    ? [value.slice(0, 4), value.slice(4, 10), value.slice(10, 15)]
    : (value.match(/.{1,4}/g) ?? [])
  )
    .filter(Boolean)
    .join(" ");

type ApplePayWindow = Window & {
  ApplePaySession?: { canMakePayments: () => boolean };
};

interface MockBox {
  root: HTMLElement;
  express: HTMLElement;
  wallet: HTMLButtonElement;
  walletLabel: HTMLElement;
  or: HTMLElement;
  link: HTMLButtonElement;
  grid: HTMLElement;
  fields: Record<FieldKey, HTMLInputElement>;
}

export function createMockCheckout(
  options: MockCheckoutOptions = {},
): MockCheckout {
  const simulatePayments = options.simulatePayments ?? true;
  let mode: WalletMode = options.wallet ?? "auto";
  // null: the check of the current mode has not answered yet
  let available: boolean | null = null;
  let layout: PaymentLayout = "wallet_card_inline";
  let cardOpen = false;
  let ctx: CheckoutContext | null = null;
  let slot: HTMLElement | null = null;
  let box: MockBox | null = null;
  let listeners: AbortController | null = null;
  // the buyer is in the card fields: the paywall's `is-checkout-focused`
  let focus: CheckoutFocus | null = null;
  // Bumped on unmount and on each check: an answer that outlives either is dropped.
  let seq = 0;
  // Cleared on unmount, so a pending payment never resolves.
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const id = setTimeout(() => {
        timers.delete(id);
        resolve();
      }, ms);
      timers.add(id);
    });

  const ownText = (path: string) =>
    ctx
      ? ctx.text(path) || systemText(path, ctx.locale(), ctx.defaultLocale())
      : "";

  const relayout = () => {
    if (!ctx || !box) return;
    const parts = paymentParts(layout, available, cardOpen);
    box.express.hidden = !parts.express && !parts.placeholder;
    box.express.classList.toggle("is-pending", parts.placeholder);
    box.wallet.hidden = !parts.express;
    box.or.hidden = !parts.divider;
    box.link.hidden = !parts.link;
    box.grid.hidden = !parts.card;
    if (box.grid.hidden) focus?.reset();
    ctx.setSubmit(parts.cta);
  };

  const refreshTexts = () => {
    if (!ctx || !box) return;
    const locale = ctx.locale();
    const fallback = ctx.defaultLocale();
    box.fields.number.placeholder = mockText("number", locale, fallback);
    box.fields.expiry.placeholder = mockText("expiry", locale, fallback);
    box.fields.cvc.placeholder = mockText("cvc", locale, fallback);
    box.walletLabel.textContent = mockText("wallet", locale, fallback);
    box.or.textContent = ownText("payment.divider");
    box.link.textContent = ownText("payment.card_link");
  };

  const readLayout = () => {
    const next = paymentLayout(ctx?.text("payment.layout"));
    // another layout starts closed, as a buyer would see it
    if (next !== layout) cardOpen = false;
    layout = next;
  };

  const detectWallet = () => {
    try {
      const session = (ctx?.doc.defaultView as ApplePayWindow | null)
        ?.ApplePaySession;
      return !!session?.canMakePayments();
    } catch {
      return false;
    }
  };

  const checkWallet = async () => {
    const token = ++seq;
    const checked = mode;
    available = null;
    relayout();
    const answer =
      checked === "apple_pay" ? true : checked === "none" ? false : detectWallet();
    await Promise.resolve();
    if (token !== seq || !box) return;
    if (options.walletLate !== undefined) {
      available = false;
      relayout();
      await sleep(options.walletLate);
      if (token !== seq || !box) return;
      // Stripe's rule: the buyer may be filling the card already
      if (answer) cardOpen = true;
    }
    available = answer;
    relayout();
    options.onWallet?.(answer);
  };

  // A press needs the card fields, as on the hosted page: the buyer is in the
  // form from now, and it comes into view from its top.
  const revealForm = () => {
    if (!ctx || !box) return;
    focus?.set("pressed", true);
    ctx.reveal(box.grid, "start");
  };

  const openCard = () => {
    cardOpen = true;
    relayout();
    revealForm();
    box?.fields.number.focus({ preventScroll: true });
  };

  const setInvalid = (on: boolean) =>
    box?.grid.classList.toggle("is-invalid", on);

  const clearError = () => {
    setInvalid(false);
    ctx?.clearError();
  };

  const validate = () => {
    if (!box) return "incomplete";
    const { fields } = box;
    const number = digits(fields.number.value, 19);
    const expiry = digits(fields.expiry.value, 4);
    const cvc = digits(fields.cvc.value, 4);
    const month = Number(expiry.slice(0, 2));
    const complete =
      number.length >= (cardBrand(number) === "amex" ? 15 : 16) &&
      expiry.length === 4 &&
      cvc.length >= 3;
    return complete && month >= 1 && month <= 12 ? null : "incomplete";
  };

  const payCard = async (): Promise<PayResult> => {
    const number = digits(box?.fields.number.value ?? "", 19);
    await sleep(1500);
    return number === MOCK_DECLINED_CARD
      ? { error: "declined", provider: "mock", code: "card_declined" }
      : { ok: true };
  };

  const payWallet = async (): Promise<PayResult> => {
    await sleep(1300);
    return { ok: true };
  };

  const build = (doc: Document, signal: AbortSignal): MockBox => {
    const el = <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      className: string,
    ) => {
      const node = doc.createElement(tag);
      node.className = className;
      return node;
    };
    const root = el("div", "aph-mock");

    const express = el("div", "aph-mock__express");
    const wallet = el("button", "aph-mock__wallet");
    wallet.type = "button";
    const walletLabel = el("span", "aph-mock__wallet-label");
    const icon = el("img", "");
    icon.src = builtinIcon("apple");
    icon.alt = "";
    const pay = el("span", "");
    pay.textContent = "Pay";
    wallet.append(walletLabel, icon, pay);
    wallet.addEventListener(
      "click",
      () => {
        if (simulatePayments && ctx && !ctx.busy()) {
          clearError();
          void ctx.pay("apple_pay", payWallet);
        }
      },
      { signal },
    );
    express.append(wallet);

    const link = el("button", "aph-mock__link");
    link.type = "button";
    link.addEventListener(
      "click",
      () => {
        if (!ctx || ctx.busy()) return;
        clearError();
        openCard();
      },
      { signal },
    );

    const input = (key: FieldKey, attrs: Record<string, string>) => {
      const node = el("input", "");
      Object.entries(attrs).forEach(([name, value]) =>
        node.setAttribute(name, value),
      );
      node.type = "text";
      node.dataset.field = key;
      return node;
    };
    const number = input("number", {
      inputmode: "numeric",
      autocomplete: "cc-number",
      name: "cardnumber",
    });
    const expiry = input("expiry", {
      inputmode: "numeric",
      autocomplete: "cc-exp",
      name: "exp-date",
    });
    const cvc = input("cvc", {
      inputmode: "numeric",
      autocomplete: "cc-csc",
      name: "cvc",
    });
    const brand = el("img", "aph-mock__brand");
    brand.alt = "";
    const setBrand = (name: string) => {
      brand.src = builtinIcon(
        name === "visa" || name === "mastercard" || name === "amex"
          ? name
          : "card_generic",
      );
    };
    setBrand("");

    number.addEventListener(
      "input",
      () => {
        const value = digits(number.value, 19);
        const name = cardBrand(value);
        number.value = groupCard(value, name);
        setBrand(name);
        clearError();
      },
      { signal },
    );
    expiry.addEventListener(
      "input",
      () => {
        let value = digits(expiry.value, 4);
        if (value.length === 1 && value > "1") value = "0" + value;
        expiry.value =
          value.length > 2 ? `${value.slice(0, 2)} / ${value.slice(2)}` : value;
        clearError();
      },
      { signal },
    );
    cvc.addEventListener(
      "input",
      () => {
        cvc.value = digits(cvc.value, 4);
        clearError();
      },
      { signal },
    );

    const numberBox = el("div", "aph-mock__number");
    numberBox.append(number, brand);
    const cvcBox = el("div", "aph-mock__cvc");
    cvcBox.append(cvc);
    const grid = el("div", "aph-mock__fields");
    grid.append(numberBox, expiry, cvcBox);
    grid.addEventListener("focusin", () => focus?.set("card", true), {
      signal,
    });
    grid.addEventListener("focusout", () => focus?.set("card", false), {
      signal,
    });
    const or = el("div", "aph-mock__or");
    root.append(express, or, link, grid);
    return {
      root,
      express,
      wallet,
      walletLabel,
      or,
      link,
      grid,
      fields: { number, expiry, cvc },
    };
  };

  const checkout: WebPaywallCheckout = {
    async mount(target, context) {
      ctx = context;
      slot = target;
      listeners = new AbortController();
      const style = context.doc.createElement("style");
      style.textContent = MOCK_CSS;
      box = build(context.doc, listeners.signal);
      focus = createCheckoutFocus(
        context.doc,
        () => box?.grid ?? null,
        (focused) => ctx?.setFocused(focused),
      );
      target.append(style, box.root);
      readLayout();
      refreshTexts();
      await checkWallet();
    },
    setPlan() {
      /* the mock sells any plan */
    },
    submit() {
      if (!ctx || ctx.busy()) return;
      clearError();
      if (!paymentParts(layout, available, cardOpen).card) {
        openCard();
        return;
      }
      if (!simulatePayments) return;
      const invalid = validate();
      if (invalid) {
        setInvalid(true);
        ctx.fail({ error: invalid });
        revealForm();
        box?.fields.number.focus({ preventScroll: true });
        return;
      }
      void ctx.pay("card", payCard);
    },
    refresh() {
      readLayout();
      refreshTexts();
      relayout();
    },
    unmount() {
      seq++;
      focus?.reset();
      focus?.destroy();
      focus = null;
      timers.forEach((id) => clearTimeout(id));
      timers.clear();
      listeners?.abort();
      listeners = null;
      if (slot) slot.textContent = "";
      slot = null;
      box = null;
      ctx = null;
      available = null;
      cardOpen = false;
    },
  };

  return {
    checkout,
    get wallet() {
      return mode;
    },
    get walletAvailable() {
      return available === true;
    },
    async setWallet(next: WalletMode) {
      mode = next;
      if (box) await checkWallet();
    },
  };
}
