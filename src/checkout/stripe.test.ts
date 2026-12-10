import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebPaywall } from "../renderer/create-web-paywall";
import type { PayResult } from "../renderer/types";
import type { ApiClient, ApiResponse } from "./api";
import { createPageCheckout } from "./checkout";
import { parsePayload } from "./payload";
import { WALLET_TIMEOUT } from "./stripe";

const html = `
  <div data-list="plans">
    <template><div class="plan"><span data-item-bind="title"></span></div></template>
  </div>
  <div data-checkout></div>
  <div id="wp-error"><span id="wp-error-text"></span></div>
  <button type="button" id="wp-cta"><span id="wp-cta-label" data-plan-bind="cta"></span></button>
`;

const data = {
  plans: [
    { product: { bundle_id: "b-stripe" }, title: "Monthly", cta: "Continue" },
    { product: { bundle_id: "b-both" }, title: "Yearly", cta: "Continue" },
  ],
  errors: {
    incomplete: { en: "Enter your full card details." },
    declined: { en: "Your card was declined." },
    generic: { en: "Something went wrong." },
  },
  payment: { processing: { en: "Processing…" } },
};

const rawPayload = (overrides: Record<string, unknown> = {}) => ({
  screen: { html, css: "", data },
  customer: { id: "cust-1", locale: "en", environment: "sandbox" },
  email_required: false,
  environment: "sandbox",
  api_key: "k",
  api_host: "https://api.example.com",
  paywall_id: "pw",
  placement_id: "pl",
  variation_id: "var",
  providers: [
    { id: "prov-stripe", kind: "stripe", identifier: "acct_1", token: "pk" },
    { id: "prov-paddle", kind: "paddle", identifier: "", token: "test_tok" },
  ],
  payment_kinds: { "b-stripe": ["stripe"], "b-both": ["paddle", "stripe"] },
  ...overrides,
});

const pagePayload = (overrides: Record<string, unknown> = {}) =>
  parsePayload(rawPayload(overrides));

const withResults = (results: Record<string, unknown>): ApiResponse => ({
  status: 200,
  body: {
    data: {
      results: { id: "cs_1", client_secret: "cs_1_secret", ...results },
    },
  },
});

const created = withResults({});

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

type Handler = (event: unknown) => void;

// Stripe.js v9 as far as the page uses it: a Checkout Elements SDK per session
// with an Express Checkout Element and a Payment Element.
const fakeStripe = () => {
  const handlers: Record<"express" | "card", Record<string, Handler>> = {
    express: {},
    card: {},
  };
  const element = (name: "express" | "card") => ({
    on: vi.fn((event: string, handler: Handler) => {
      handlers[name][event] = handler;
    }),
    mount: vi.fn(),
    destroy: vi.fn(),
    focus: vi.fn(),
  });
  let express: ReturnType<typeof element> | null = null;
  let card: ReturnType<typeof element> | null = null;
  const actions = {
    confirm: vi.fn(async (): Promise<unknown> => ({
      type: "success",
      session: { id: "cs_1" },
    })),
    updateEmail: vi.fn(async (): Promise<unknown> => ({ type: "success" })),
    getSession: vi.fn((): unknown => ({ recurring: { interval: "year" } })),
  };
  const sdk = {
    loadActions: vi.fn(async () => ({ type: "success", actions })),
    changeAppearance: vi.fn(),
    createExpressCheckoutElement: vi.fn(() => (express = element("express"))),
    createPaymentElement: vi.fn(() => (card = element("card"))),
    getExpressCheckoutElement: () => express,
    getPaymentElement: () => card,
  };
  const stripe = { initCheckoutElementsSdk: vi.fn(() => sdk) };
  return {
    stripe,
    sdk,
    actions,
    handlers,
    card: () => card,
    loadStripe: vi.fn(async () => stripe as never),
  };
};

const setup = (
  // the API's answers in turn, a promise for one that is slow
  answers: (ApiResponse | Promise<ApiResponse>)[],
  payload = pagePayload(),
  defaultPlan?: number,
  layout?: string,
) => {
  const host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const post = vi.fn(async () => answers.shift() ?? created);
  const stripe = fakeStripe();
  const paddle = { Checkout: { open: vi.fn(), close: vi.fn() } };
  const complete = vi.fn(async (): Promise<PayResult> => ({ ok: true }));
  const events: [string, Record<string, unknown>][] = [];
  const paywall = createWebPaywall(shadow, {
    html,
    css: "",
    data: {
      ...data,
      ...(defaultPlan != null && {
        plans_settings: { default_plan: defaultPlan },
      }),
      ...(layout && { payment: { ...data.payment, layout } }),
    },
    checkout: createPageCheckout({
      payload,
      api: { post } as ApiClient,
      host,
      complete,
      loadStripe: stripe.loadStripe,
      loadPaddle: vi.fn(async () => paddle as never),
    }),
    onEvent: (name, properties) => events.push([name, properties]),
  });
  const root = () => shadow.getElementById("wp-root") as HTMLElement;
  const cta = () => root().querySelector<HTMLElement>("#wp-cta") as HTMLElement;
  const frame = () =>
    host.querySelector('[slot="apphud-checkout"]') as HTMLElement;
  const tab = (kind: string) =>
    frame().querySelector<HTMLButtonElement>(
      `.aph-providers button[data-kind="${kind}"]`,
    ) as HTMLButtonElement;
  return {
    host,
    paywall,
    post,
    paddle,
    complete,
    events,
    root,
    cta,
    frame,
    tab,
    ...stripe,
  };
};

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

// What the buyer sees of the Stripe slot and the template's pay button.
const parts = (page: ReturnType<typeof setup>) => {
  const box = page.frame().querySelector(".aph-stripe") as HTMLElement;
  const part = (name: string) =>
    box.querySelector<HTMLElement>(`.aph-stripe__${name}`) as HTMLElement;
  const express = part("express").classList;
  return [
    !express.contains("is-off") && !express.contains("is-pending") && "wallet",
    express.contains("is-pending") && "placeholder",
    !part("or").hidden && "or",
    !part("link").hidden && "link",
    !part("pay").hidden && "card",
    page.cta().style.display !== "none" && "cta",
  ]
    .filter(Boolean)
    .join(" ");
};

describe("Stripe on the hosted page", () => {
  it("opens the plan's session, checks the card, confirms and syncs", async () => {
    const page = setup([]);
    await page.paywall.ready;
    await flush();

    expect(page.loadStripe).toHaveBeenCalledWith("pk", {
      stripeAccount: "acct_1",
      locale: "en",
    });
    expect(page.post).toHaveBeenCalledWith(
      "/v2/payment_providers/prov-stripe/checkout",
      {
        user_id: "cust-1",
        paywall_id: "pw",
        bundle_id: "b-stripe",
        placement_id: "pl",
        variation_id: "var",
      },
    );
    expect(page.stripe.initCheckoutElementsSdk).toHaveBeenCalledWith(
      expect.objectContaining({ clientSecret: "cs_1_secret" }),
    );
    expect(page.sdk.createExpressCheckoutElement).toHaveBeenCalledWith({
      paymentMethods: {
        link: "never",
        paypal: "never",
        amazonPay: "never",
        klarna: "never",
      },
      // a recurring session on a dark page, no --wp-cta-height
      buttonType: { applePay: "subscribe", googlePay: "subscribe" },
      buttonTheme: { applePay: "white", googlePay: "white" },
      buttonHeight: 48,
      layout: { maxColumns: 1, maxRows: 1, overflow: "never" },
      paymentMethodOrder: ["apple_pay", "google_pay"],
    });
    expect(page.sdk.createPaymentElement).toHaveBeenCalledWith(
      expect.objectContaining({
        wallets: { applePay: "never", googlePay: "never", link: "never" },
      }),
    );
    // Stripe's iframes mount into the light-DOM frame behind the slot
    const cardBox = page.frame().querySelector(".aph-stripe__card");
    expect(page.card()?.mount).toHaveBeenCalledWith(cardBox);
    expect(
      page.frame().querySelector<HTMLElement>(".aph-providers")?.hidden,
    ).toBe(true);
    expect(page.cta().style.display).toBe("");

    // an empty card: no payment, no event
    page.cta().click();
    expect(page.paywall.state.error).toBe("incomplete");
    expect(page.card()?.focus).toHaveBeenCalled();
    expect(page.actions.confirm).not.toHaveBeenCalled();
    expect(page.events.map(([name]) => name)).not.toContain(
      "checkout_initiated",
    );

    page.handlers.card.change({ complete: true });
    page.cta().click();
    expect(page.paywall.state.status).toBe("processing");
    await flush();
    expect(page.actions.confirm).toHaveBeenCalledWith({
      redirect: "if_required",
      returnUrl: location.href,
    });
    expect(page.actions.updateEmail).not.toHaveBeenCalled();
    expect(page.complete).toHaveBeenCalledWith({
      kind: "stripe",
      providerId: "prov-stripe",
      purchaseId: "cs_1",
    });
    expect(page.paywall.state.status).toBe("success");
    expect(page.events.find(([name]) => name === "checkout_initiated")).toEqual(
      ["checkout_initiated", { method: "card", bundle_id: "b-stripe" }],
    );
    page.paywall.destroy();
  });

  it("shows a decline and reports it, then pays again in the same session", async () => {
    const page = setup([]);
    await page.paywall.ready;
    await flush();
    page.handlers.card.change({ complete: true });
    page.actions.confirm.mockResolvedValueOnce({
      type: "error",
      error: {
        code: "paymentFailed",
        message: "Your card has insufficient funds.",
        paymentFailed: { declineCode: "insufficient_funds" },
      },
    });

    page.cta().click();
    await flush();
    expect(page.paywall.state.status).toBe("idle");
    expect(page.root().querySelector("#wp-error-text")?.textContent).toBe(
      "Your card was declined.",
    );
    expect(page.events.at(-1)).toEqual([
      "payment_error",
      {
        provider: "stripe",
        code: "insufficient_funds",
        message: "Your card has insufficient funds.",
        bundle_id: "b-stripe",
      },
    ]);

    page.cta().click();
    await flush();
    expect(page.post).toHaveBeenCalledTimes(1);
    expect(page.paywall.state.status).toBe("success");
    page.paywall.destroy();
  });

  it("pays with a wallet from the Express Checkout Element", async () => {
    const page = setup([]);
    await page.paywall.ready;
    await flush();
    expect(parts(page)).toBe("card cta");
    page.handlers.express.ready({
      availablePaymentMethods: { applePay: true, googlePay: false },
    });
    expect(parts(page)).toBe("wallet or card cta");
    expect(page.frame().querySelector(".aph-stripe__or")?.textContent).toBe(
      "or",
    );

    const event = { expressPaymentType: "apple_pay", paymentFailed: vi.fn() };
    page.handlers.express.confirm(event);
    await flush();
    expect(page.actions.confirm).toHaveBeenCalledWith({
      expressCheckoutConfirmEvent: event,
      redirect: "if_required",
      returnUrl: location.href,
    });
    expect(event.paymentFailed).not.toHaveBeenCalled();
    expect(page.events.find(([name]) => name === "checkout_initiated")).toEqual(
      ["checkout_initiated", { method: "apple_pay", bundle_id: "b-stripe" }],
    );
    expect(page.paywall.state.status).toBe("success");
    page.paywall.destroy();
  });

  it("asks for the email when the session requires it", async () => {
    const page = setup([withResults({ email_required: true })]);
    await page.paywall.ready;
    await flush();
    const email = page
      .frame()
      .querySelector<HTMLInputElement>(
        ".aph-stripe__email",
      ) as HTMLInputElement;
    expect(email.hidden).toBe(false);
    expect(email.placeholder).toBe("Email");
    page.handlers.card.change({ complete: true });

    email.value = "nope";
    page.cta().click();
    expect(email.classList.contains("is-invalid")).toBe(true);
    expect(page.root().querySelector("#wp-error-text")?.textContent).toBe(
      "Enter a valid email.",
    );
    expect(page.actions.updateEmail).not.toHaveBeenCalled();

    email.value = " buyer@example.com ";
    email.dispatchEvent(new Event("input"));
    expect(email.classList.contains("is-invalid")).toBe(false);
    page.cta().click();
    await flush();
    expect(page.actions.updateEmail).toHaveBeenCalledWith("buyer@example.com");
    expect(page.actions.confirm).toHaveBeenCalled();
    expect(page.paywall.state.status).toBe("success");
    page.paywall.destroy();
  });

  it("hides the email when the Stripe customer already has one", async () => {
    const page = setup(
      [withResults({ email_required: false })],
      pagePayload({ email_required: true }),
    );
    await page.paywall.ready;
    const email = page
      .frame()
      .querySelector<HTMLInputElement>(
        ".aph-stripe__email",
      ) as HTMLInputElement;
    // the payload's guess until the session answers
    expect(email.hidden).toBe(false);
    await flush();
    expect(email.hidden).toBe(true);

    page.handlers.card.change({ complete: true });
    page.cta().click();
    await flush();
    expect(page.actions.updateEmail).not.toHaveBeenCalled();
    expect(page.actions.confirm).toHaveBeenCalled();
    expect(page.paywall.state.status).toBe("success");
    page.paywall.destroy();
  });

  it("falls back to the payload's email flag when the answer has none", async () => {
    const page = setup([], pagePayload({ email_required: true }));
    await page.paywall.ready;
    await flush();
    const email = page
      .frame()
      .querySelector<HTMLInputElement>(".aph-stripe__email");
    expect(email?.hidden).toBe(false);
    page.paywall.destroy();
  });

  it("never starts Stripe on a session of another environment", async () => {
    const page = setup([withResults({ environment: "production" })]);
    await page.paywall.ready;
    await flush();
    expect(page.stripe.initCheckoutElementsSdk).not.toHaveBeenCalled();
    expect(page.paywall.state.error).toBe("reload");
    expect(page.root().querySelector("#wp-error-text")?.textContent).toBe(
      "Payment settings have changed. Reload the page.",
    );
    expect(page.events.map(([name]) => name)).not.toContain("payment_error");
    page.paywall.destroy();
  });

  it("passes the page's debug flag on and lets the server decide", async () => {
    const page = setup(
      [withResults({ environment: "sandbox" })],
      parsePayload(rawPayload(), "?apphud_user_id=cust-1&debug=true"),
    );
    await page.paywall.ready;
    await flush();
    expect(page.post).toHaveBeenCalledWith(
      "/v2/payment_providers/prov-stripe/checkout",
      expect.objectContaining({ debug: "true" }),
    );
    expect(page.stripe.initCheckoutElementsSdk).toHaveBeenCalled();
    page.paywall.destroy();
  });

  it("lets the buyer choose between Stripe and Paddle", async () => {
    const page = setup([], pagePayload(), 2);
    await page.paywall.ready;
    await flush();
    expect(
      page.frame().querySelector<HTMLElement>(".aph-providers")?.hidden,
    ).toBe(false);
    expect(page.tab("stripe").getAttribute("aria-selected")).toBe("true");
    expect(page.tab("stripe").textContent).toBe("Card");
    expect(page.tab("paddle").textContent).toBe("Other methods");
    expect(page.post).toHaveBeenCalledTimes(1);

    page.tab("paddle").click();
    expect(page.card()?.destroy).toHaveBeenCalled();
    expect(page.frame().querySelector(".aph-stripe")).toBeNull();
    expect(page.tab("paddle").getAttribute("aria-selected")).toBe("true");
    page.cta().click();
    await flush();
    expect(page.post).toHaveBeenLastCalledWith(
      "/v2/payment_providers/prov-paddle/checkout",
      expect.objectContaining({ bundle_id: "b-both" }),
    );
    expect(page.paddle.Checkout.open).toHaveBeenCalled();

    // the Stripe-only plan has no choice; back on the yearly plan the
    // buyer's Paddle stays
    page.paywall.setPlan(0);
    await flush();
    expect(
      page.frame().querySelector<HTMLElement>(".aph-providers")?.hidden,
    ).toBe(true);
    page.paywall.setPlan(1);
    expect(page.tab("paddle").getAttribute("aria-selected")).toBe("true");

    // going back to Stripe reuses the plan's session
    page.tab("stripe").click();
    await flush();
    const stripeCalls = page.post.mock.calls.filter(([path]) =>
      String(path).includes("prov-stripe"),
    );
    expect(
      stripeCalls.map(([, body]) => (body as { bundle_id: string }).bundle_id),
    ).toEqual(["b-both", "b-stripe"]);
    expect(page.sdk.createPaymentElement).toHaveBeenCalledTimes(3);
    page.paywall.destroy();
  });

  it("shows an error when the session is refused and retries on the pay button", async () => {
    const page = setup([
      { status: 422, body: { errors: [{ title: "No Stripe product" }] } },
    ]);
    await page.paywall.ready;
    await flush();
    expect(page.paywall.state.error).toBe("generic");
    expect(page.sdk.createPaymentElement).not.toHaveBeenCalled();
    expect(page.events.map(([name]) => name)).not.toContain("payment_error");
    expect(page.cta().style.display).toBe("");

    page.cta().click();
    expect(page.paywall.state.status).toBe("processing");
    await flush();
    expect(page.post).toHaveBeenCalledTimes(2);
    expect(page.paywall.state.status).toBe("idle");
    expect(page.paywall.state.error).toBeNull();
    expect(page.sdk.createPaymentElement).toHaveBeenCalledTimes(1);
    expect(page.actions.confirm).not.toHaveBeenCalled();
    page.paywall.destroy();
  });
});

describe("Stripe payment layouts", () => {
  const withWallet = { availablePaymentMethods: { applePay: true } };
  const noWallet = { availablePaymentMethods: undefined };

  it("puts the wallet where the pay button was: wallet", async () => {
    const page = setup([], pagePayload(), undefined, "wallet");
    await page.paywall.ready;
    await flush();
    // not known yet: the wallet's place is kept, nothing else shows
    expect(parts(page)).toBe("placeholder");
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet");

    const event = { expressPaymentType: "apple_pay", paymentFailed: vi.fn() };
    page.handlers.express.confirm(event);
    await flush();
    expect(page.paywall.state.status).toBe("success");
    page.paywall.destroy();
  });

  it.each(["wallet", "wallet_card_link", "wallet_card_on_tap"])(
    "gives %s the card and the pay button without a wallet",
    async (layout) => {
      const page = setup([], pagePayload(), undefined, layout);
      await page.paywall.ready;
      await flush();
      page.handlers.express.ready(noWallet);
      expect(parts(page)).toBe("card cta");
      page.paywall.destroy();
    },
  );

  it("counts an element that fails to load as no wallet", async () => {
    const page = setup([], pagePayload(), undefined, "wallet");
    await page.paywall.ready;
    await flush();
    page.handlers.express.loaderror({ error: {} });
    expect(parts(page)).toBe("card cta");
    page.paywall.destroy();
  });

  it("falls back to the card when the wallet never answers, and keeps it", async () => {
    vi.useFakeTimers();
    const page = setup([], pagePayload(), undefined, "wallet");
    await page.paywall.ready;
    await flush();
    expect(parts(page)).toBe("placeholder");
    await vi.advanceTimersByTimeAsync(WALLET_TIMEOUT);
    expect(parts(page)).toBe("card cta");
    // the wallet answers late: it joins the card the buyer may be filling
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet or card cta");
    page.paywall.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps the layout over a plan switch", async () => {
    const page = setup([], pagePayload(), undefined, "wallet");
    await page.paywall.ready;
    await flush();
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet");

    page.root().querySelectorAll<HTMLElement>(".plan")[1].click();
    // the next plan's button is mounting: its place stays, no pay button
    expect(parts(page)).toBe("placeholder");
    await flush();
    expect(page.sdk.createExpressCheckoutElement).toHaveBeenCalledTimes(2);
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet");
    page.paywall.destroy();
  });

  it("opens the card on the first press: wallet_card_on_tap", async () => {
    const page = setup([], pagePayload(), undefined, "wallet_card_on_tap");
    await page.paywall.ready;
    await flush();
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet cta");

    page.cta().click();
    expect(parts(page)).toBe("wallet or card cta");
    expect(page.card()?.focus).toHaveBeenCalled();
    expect(page.paywall.state.error).toBeNull();
    expect(page.events.map(([name]) => name)).not.toContain(
      "checkout_initiated",
    );

    page.handlers.card.change({ complete: true });
    page.cta().click();
    await flush();
    expect(page.actions.confirm).toHaveBeenCalledTimes(1);
    expect(page.paywall.state.status).toBe("success");
    page.paywall.destroy();
  });

  it("opens the card from the link: wallet_card_link", async () => {
    const page = setup([], pagePayload(), undefined, "wallet_card_link");
    await page.paywall.ready;
    await flush();
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet link");
    const link = page
      .frame()
      .querySelector<HTMLButtonElement>(".aph-stripe__link");
    expect(link?.textContent).toBe("Pay with card");

    link?.click();
    expect(parts(page)).toBe("wallet or card cta");
    // the card stays open on another plan
    page.root().querySelectorAll<HTMLElement>(".plan")[1].click();
    await flush();
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet or card cta");
    page.paywall.destroy();
  });

  it("times the wallet from the element's mount, not from the session", async () => {
    vi.useFakeTimers();
    const slow = new Promise<ApiResponse>((resolve) =>
      setTimeout(() => resolve(created), WALLET_TIMEOUT + 1000),
    );
    const page = setup([slow], pagePayload(), undefined, "wallet");
    await page.paywall.ready;
    await vi.advanceTimersByTimeAsync(WALLET_TIMEOUT + 1000);
    // the session took longer than the timeout: the wallet is still awaited
    expect(page.sdk.createExpressCheckoutElement).toHaveBeenCalledTimes(1);
    expect(parts(page)).toBe("placeholder");
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet");
    page.paywall.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("restarts the wait for the wallet on a plan switch", async () => {
    vi.useFakeTimers();
    const page = setup([], pagePayload(), undefined, "wallet");
    await page.paywall.ready;
    await vi.advanceTimersByTimeAsync(WALLET_TIMEOUT - 1000);
    page.root().querySelectorAll<HTMLElement>(".plan")[1].click();
    await vi.advanceTimersByTimeAsync(WALLET_TIMEOUT - 1000);
    expect(parts(page)).toBe("placeholder");
    await vi.advanceTimersByTimeAsync(1000);
    expect(parts(page)).toBe("card cta");
    page.paywall.destroy();
  });

  const refused: ApiResponse = {
    status: 422,
    body: { errors: [{ title: "No Stripe product" }] },
  };

  it.each([
    ["wallet", "wallet"],
    ["wallet_card_link", "wallet link"],
    ["wallet_card_on_tap", "wallet cta"],
  ])(
    "retries a refused session on the first press: %s",
    async (layout, shown) => {
      const page = setup([refused], pagePayload(), undefined, layout);
      await page.paywall.ready;
      await flush();
      expect(page.paywall.state.error).toBe("generic");
      // no session: no wallet place, no card, only the pay button
      expect(parts(page)).toBe("cta");

      page.cta().click();
      await flush();
      expect(page.post).toHaveBeenCalledTimes(2);
      expect(page.paywall.state.error).toBeNull();
      page.handlers.express.ready(withWallet);
      // the layout as it is, not the card the press used to open
      expect(parts(page)).toBe(shown);
      page.paywall.destroy();
    },
  );

  it("hides the known wallet's place on a refused plan", async () => {
    const page = setup(
      [created, refused],
      pagePayload(),
      undefined,
      "wallet_card_link",
    );
    await page.paywall.ready;
    await flush();
    page.handlers.express.ready(withWallet);
    expect(parts(page)).toBe("wallet link");

    page.root().querySelectorAll<HTMLElement>(".plan")[1].click();
    await flush();
    expect(page.paywall.state.error).toBe("generic");
    expect(parts(page)).toBe("cta");
    page.paywall.destroy();
  });

  it("says Buy on a one-time price and matches a light page", async () => {
    const page = setup([], pagePayload(), undefined, "wallet");
    page.root().dataset.theme = "light";
    page.actions.getSession.mockReturnValue({ recurring: null });
    await page.paywall.ready;
    await flush();
    expect(page.sdk.createExpressCheckoutElement).toHaveBeenCalledWith(
      expect.objectContaining({
        buttonType: { applePay: "buy", googlePay: "buy" },
        buttonTheme: { applePay: "black", googlePay: "black" },
      }),
    );
    page.paywall.destroy();
  });
});

describe("Stripe form in view and in use", () => {
  const withWallet = { availablePaymentMethods: { applePay: true } };

  // The pay box sits below the box the paywall shows (0..700); records the
  // scroll and the focus calls in order, and whether the error showed first.
  const watch = (page: ReturnType<typeof setup>) => {
    vi.spyOn(page.host, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 390, height: 700 }),
    );
    const pay = page.frame().querySelector<HTMLElement>(".aph-stripe__pay");
    const email = page
      .frame()
      .querySelector<HTMLInputElement>(".aph-stripe__email");
    if (!pay || !email) throw new Error("no Stripe form");
    vi.spyOn(pay, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 900, width: 390, height: 300 }),
    );
    const calls: string[] = [];
    const errorShown = () =>
      page.root().classList.contains("has-error") ? "+error" : "";
    pay.scrollIntoView = vi.fn((options?: ScrollIntoViewOptions) => {
      calls.push(
        `scroll:${options?.block}:${options?.behavior}${errorShown()}`,
      );
    });
    const focusEmail = email.focus.bind(email);
    vi.spyOn(email, "focus").mockImplementation((options) => {
      calls.push(`email:${options?.preventScroll ?? false}`);
      focusEmail(options);
    });
    page.card()?.focus.mockImplementation(() => calls.push("card"));
    return { calls, pay, email };
  };

  const focused = (page: ReturnType<typeof setup>) =>
    page.root().classList.contains("is-checkout-focused");

  it("brings the pay box into view from the link, before the card's focus", async () => {
    const page = setup([], pagePayload(), undefined, "wallet_card_link");
    await page.paywall.ready;
    await flush();
    page.handlers.express.ready(withWallet);
    const { calls } = watch(page);
    page.paywall.preview("error");

    page.frame().querySelector<HTMLButtonElement>(".aph-stripe__link")?.click();
    expect(calls).toEqual(["scroll:start:instant", "card"]);
    // the old error went; the press counts as being in the form
    expect(page.paywall.state.error).toBeNull();
    expect(focused(page)).toBe(true);
    page.paywall.destroy();
  });

  it("brings the pay box into view on the first press: wallet_card_on_tap", async () => {
    const page = setup([], pagePayload(), undefined, "wallet_card_on_tap");
    await page.paywall.ready;
    await flush();
    page.handlers.express.ready(withWallet);
    const { calls } = watch(page);
    page.cta().click();
    expect(calls).toEqual(["scroll:start:instant", "card"]);
    expect(focused(page)).toBe(true);
    page.paywall.destroy();
  });

  it("shows the error, then the pay box, then focuses the field", async () => {
    const page = setup([withResults({ email_required: true })]);
    await page.paywall.ready;
    await flush();
    const { calls, email } = watch(page);

    email.value = "nope";
    page.cta().click();
    expect(calls).toEqual(["scroll:start:instant+error", "email:true"]);

    calls.length = 0;
    email.value = "buyer@example.com";
    page.cta().click();
    // the card is incomplete
    expect(calls).toEqual(["scroll:start:instant+error", "card"]);
    page.paywall.destroy();
  });

  it("follows the email and the card, and clears on a plan switch", async () => {
    const page = setup([withResults({ email_required: true })]);
    await page.paywall.ready;
    await flush();
    const { email } = watch(page);

    email.focus();
    expect(focused(page)).toBe(true);
    // a late blur of the card does not turn off the email's focus
    page.handlers.card.blur({});
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(focused(page)).toBe(true);

    email.blur();
    page.handlers.card.focus({});
    expect(focused(page)).toBe(true);
    // the Payment Element is destroyed on another plan, without a blur
    page.root().querySelectorAll<HTMLElement>(".plan")[1].click();
    expect(focused(page)).toBe(false);
    page.paywall.destroy();
  });

  it("hides the pay button, and marks the root, for a plan without a bundle", async () => {
    const page = setup([]);
    await page.paywall.ready;
    await flush();
    expect(page.root().classList.contains("is-cta-hidden")).toBe(false);
    page.paywall.updateData((draft) => {
      (draft.plans as unknown[]).push({ title: "Free" });
    });
    page.paywall.setPlan(2);
    await flush();
    expect(page.cta().style.display).toBe("none");
    expect(page.root().classList.contains("is-cta-hidden")).toBe(true);
    page.paywall.destroy();
  });

  it("never scrolls without a press: wallet answers and the timeout", async () => {
    vi.useFakeTimers();
    const page = setup([], pagePayload(), undefined, "wallet_card_link");
    await page.paywall.ready;
    await flush();
    const { calls } = watch(page);
    await vi.advanceTimersByTimeAsync(WALLET_TIMEOUT);
    expect(parts(page)).toBe("card cta");
    page.handlers.express.ready(withWallet);
    expect(calls).toEqual([]);
    expect(focused(page)).toBe(false);
    page.paywall.destroy();
  });
});
