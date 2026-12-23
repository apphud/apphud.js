import { describe, expect, it } from "vitest";
import {
  paymentLayout,
  paymentParts,
  walletHeight,
  type PaymentLayout,
  type PaymentParts,
} from "./payment-layout";

const shown = (parts: PaymentParts) =>
  (Object.keys(parts) as (keyof PaymentParts)[])
    .filter((key) => parts[key])
    .join(" ");

describe("payment layout", () => {
  it("reads a missing or unknown value as wallet_card_inline", () => {
    expect(paymentLayout(undefined)).toBe("wallet_card_inline");
    expect(paymentLayout("")).toBe("wallet_card_inline");
    expect(paymentLayout("modal")).toBe("wallet_card_inline");
    expect(paymentLayout("wallet")).toBe("wallet");
  });

  // layout → [wallet unknown, no wallet, wallet + card closed, wallet + card open]
  const table: Record<PaymentLayout, string[]> = {
    wallet_card_inline: [
      "card cta",
      "card cta",
      "express divider card cta",
      "express divider card cta",
    ],
    wallet: ["placeholder", "card cta", "express", "express divider card cta"],
    wallet_card_link: [
      "placeholder",
      "card cta",
      "express link",
      "express divider card cta",
    ],
    wallet_card_on_tap: [
      "placeholder cta",
      "card cta",
      "express cta",
      "express divider card cta",
    ],
  };

  it.each(Object.entries(table))("lays out %s", (layout, rows) => {
    const name = layout as PaymentLayout;
    expect([
      shown(paymentParts(name, null, false)),
      shown(paymentParts(name, false, false)),
      shown(paymentParts(name, true, false)),
      shown(paymentParts(name, true, true)),
    ]).toEqual(rows);
  });

  it("keeps a way to pay in every state", () => {
    Object.keys(table).forEach((layout) => {
      [null, false, true].forEach((wallet) => {
        [false, true].forEach((open) => {
          const parts = paymentParts(layout as PaymentLayout, wallet, open);
          // something to pay with now, or the wallet's place being decided
          expect(parts.express || parts.cta || parts.placeholder).toBe(true);
          if (wallet === false) expect(parts.card && parts.cta).toBe(true);
        });
      });
    });
  });

  it("opens the card while the wallet is not known yet", () => {
    expect(shown(paymentParts("wallet_card_on_tap", null, true))).toBe(
      "placeholder card cta",
    );
  });

  it("takes the pay button's height within Stripe's range", () => {
    expect(walletHeight("54px")).toBe(54);
    expect(walletHeight(" 56px")).toBe(55);
    expect(walletHeight("30px")).toBe(40);
    expect(walletHeight(undefined)).toBe(48);
    expect(walletHeight("auto")).toBe(48);
  });
});
