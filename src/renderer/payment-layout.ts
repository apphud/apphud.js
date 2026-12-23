// How a checkout lays out its slot and the template's pay button (#wp-cta)
// for the screen's `payment.layout`. One table for the hosted page's Stripe
// form and the builder's mock, so the preview shows what the buyer gets.

export const PAYMENT_LAYOUTS = [
  // the wallet, a divider, the card form and the pay button: as before layouts
  "wallet_card_inline",
  // the wallet button where the pay button was, no card form
  "wallet",
  // the wallet button and a "pay with card" link that opens the card form
  "wallet_card_link",
  // the wallet button and the pay button; its first press opens the card form
  "wallet_card_on_tap",
] as const;

export type PaymentLayout = (typeof PAYMENT_LAYOUTS)[number];

// A missing or unknown value is the default layout.
export const paymentLayout = (value: unknown): PaymentLayout =>
  PAYMENT_LAYOUTS.find((layout) => layout === value) ?? "wallet_card_inline";

export interface PaymentParts {
  // the wallet button shows
  express: boolean;
  // the wallet is not known yet: its place is kept free
  placeholder: boolean;
  // "or" between the wallet and the card form
  divider: boolean;
  // the "pay with card" link
  link: boolean;
  // the email (when the session asks for it) and the card form
  card: boolean;
  // the template's pay button
  cta: boolean;
}

/**
 * The parts to show. `wallet`: the device has one (Apple Pay, Google Pay),
 * hasn't, or is not known yet. `cardOpen`: the buyer opened the card form (the
 * link, the first press in `wallet_card_on_tap`), or the page fell back to it.
 * Without a wallet every layout shows the card form and the pay button.
 */
export function paymentParts(
  layout: PaymentLayout,
  wallet: boolean | null,
  cardOpen: boolean,
): PaymentParts {
  const inline = layout === "wallet_card_inline";
  const card = inline || cardOpen || wallet === false;
  return {
    express: wallet === true,
    placeholder: wallet === null && !inline,
    divider: wallet === true && card,
    link: layout === "wallet_card_link" && wallet === true && !card,
    card,
    cta: card || layout === "wallet_card_on_tap",
  };
}

// The wallet button copies the template's pay button: `--wp-cta-height`
// within what Stripe allows, else 48 px.
export const WALLET_HEIGHT = { min: 40, max: 55, fallback: 48 };

export const walletHeight = (token: string | undefined): number => {
  const value = Number.parseFloat(token ?? "");
  if (!Number.isFinite(value)) return WALLET_HEIGHT.fallback;
  return Math.min(WALLET_HEIGHT.max, Math.max(WALLET_HEIGHT.min, value));
};
