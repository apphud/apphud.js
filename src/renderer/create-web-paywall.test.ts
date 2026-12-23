import { afterEach, describe, expect, it, vi } from "vitest";
import {
  WEB_PAYWALL_TEMPLATES,
  type WebPaywallTemplate,
} from "./__fixtures__/templates";
import { createWebPaywall } from "./create-web-paywall";
import { createMockCheckout, type MockCheckoutOptions } from "./mock-checkout";
import type { PaymentLayout } from "./payment-layout";
import type {
  CheckoutContext,
  CreateWebPaywallOptions,
  JsonObject,
  PayResult,
  PlanProduct,
} from "./types";

// Microtasks stay real (vitest does not fake queueMicrotask by default): onChange
// is batched through it, and a faked queue would count as a pending "timer".
const useFakeTimers = () => vi.useFakeTimers();

const createHost = () => {
  const host = document.createElement("div");
  document.body.append(host);
  return { host, shadow: host.attachShadow({ mode: "open" }) };
};

const fixture = (name: string) => {
  const template = WEB_PAYWALL_TEMPLATES.find((tpl) => tpl.name === name);
  if (!template) throw new Error(`no fixture ${name}`);
  return template;
};

type CreateOptions = Partial<CreateWebPaywallOptions> & {
  template?: string | WebPaywallTemplate;
  mock?: MockCheckoutOptions;
};

// A fixture template (or the given one) with the mock checkout, as the builder
// mounts it.
const create = (shadow: ShadowRoot, options: CreateOptions = {}) => {
  const { template = "apphud_branded", mock: mockOptions, ...rest } = options;
  const tpl = typeof template === "string" ? fixture(template) : template;
  const mock = createMockCheckout(mockOptions);
  const paywall = createWebPaywall(shadow, {
    html: tpl.html,
    css: tpl.css,
    data: tpl.data,
    checkout: mock.checkout,
    ...rest,
  });
  return Object.assign(paywall, { mock });
};

const rootOf = (shadow: ShadowRoot) => {
  const root = shadow.getElementById("wp-root");
  if (!root) throw new Error("#wp-root is not rendered");
  return root;
};

const planNodes = (root: HTMLElement) =>
  Array.from(
    root.querySelectorAll<HTMLElement>('[data-list="plans"] > [data-index]'),
  );

const submit = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>("#wp-cta")?.click();

const typeInto = (input: HTMLInputElement, value: string) => {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

const textOf = (root: HTMLElement, selector: string) =>
  root.querySelector(selector)?.textContent;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("createWebPaywall lifecycle", () => {
  it("leaves no listeners, timers, lang or head styles after 10 cycles", async () => {
    useFakeTimers();
    document.documentElement.lang = "xx";
    const headBefore = document.head.innerHTML;
    // jsdom's selector engine (nwsapi) adds its own hover listeners to the
    // document on the first query; run one before counting ours.
    document.querySelector(":hover");
    const add = vi.spyOn(EventTarget.prototype, "addEventListener");
    const remove = vi.spyOn(EventTarget.prototype, "removeEventListener");
    const onChange = vi.fn();

    for (let i = 0; i < 10; i++) {
      const { host, shadow } = createHost();
      const template = WEB_PAYWALL_TEMPLATES[i % 3].name;
      const paywall = create(shadow, {
        template,
        locale: i % 2 ? "ru" : "en",
        onChange,
        onEvent: vi.fn(),
      });
      await paywall.ready;

      expect(rootOf(shadow).lang).toBe(i % 2 ? "ru" : "en");
      if (template === "packages_app") {
        // the countdown is running, so the zero count below means something
        expect(vi.getTimerCount()).toBeGreaterThan(0);
      }

      paywall.destroy();
      const callsAtDestroy = onChange.mock.calls.length;
      await Promise.resolve();
      expect(onChange).toHaveBeenCalledTimes(callsAtDestroy);
      expect(shadow.childNodes).toHaveLength(0);
      expect(host.childNodes).toHaveLength(0);
      host.remove();
    }

    const active = add.mock.calls.filter(([type, listener, options]) => {
      // jsdom's selector engine (nwsapi) watches hover on queried elements
      if (type === "mouseover" || type === "mouseout") return false;
      const signal = typeof options === "object" ? options.signal : undefined;
      if (signal?.aborted) return false;
      return !remove.mock.calls.some(
        ([removedType, removed]) =>
          removedType === type && removed === listener,
      );
    });
    expect(add.mock.calls.length).toBeGreaterThanOrEqual(30);
    expect(active).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(document.documentElement.lang).toBe("xx");
    expect(document.head.innerHTML).toBe(headBefore);
  });
});

describe("createWebPaywall viewport units", () => {
  const template: WebPaywallTemplate = {
    ...fixture("apphud_branded"),
    css: ".hero { height: 58vh; }",
  };
  const templateCss = (shadow: ShadowRoot) =>
    shadow.querySelector("style[data-wp-template]")?.textContent;

  it("measures them by the box outside the hosted page", () => {
    const { host, shadow } = createHost();
    Object.defineProperty(host, "clientWidth", { value: 390 });
    Object.defineProperty(host, "clientHeight", { value: 844 });
    create(shadow, { template });
    expect(templateCss(shadow)).toBe(
      ".hero { height: calc(58 * var(--wp-vh, 1vh)); }",
    );
    expect(shadow.textContent).toContain("--wp-vh: 8.44px");
  });

  it("keeps the device's own units on the hosted page", () => {
    const { shadow } = createHost();
    create(shadow, { template, hosted: true });
    expect(templateCss(shadow)).toBe(".hero { height: 58vh; }");
    expect(shadow.textContent).not.toContain("--wp-vh");
  });
});

describe("createWebPaywall states", () => {
  it("switches plan and preview state on #wp-root", async () => {
    const events: string[] = [];
    const payloads: Record<string, unknown>[] = [];
    const { shadow } = createHost();
    const paywall = create(shadow, {
      mock: { wallet: "apple_pay" },
      // the template's prices are Liquid: the server renders them
      texts: { "$plans.1.cta": "Subscribe for $9.99" },
      onEvent: (event, payload) => {
        events.push(event);
        payloads.push(payload);
      },
    });
    await paywall.ready;
    const root = rootOf(shadow);

    expect(planNodes(root)).toHaveLength(2);
    expect(planNodes(root)[0].classList.contains("is-selected")).toBe(true);
    expect(paywall.mock.walletAvailable).toBe(true);
    expect(events).toEqual(["shown"]);
    expect(paywall.state).toEqual({
      locale: "en",
      plan: 0,
      status: "idle",
      error: null,
    });

    planNodes(root)[1].click();
    expect(paywall.state.plan).toBe(1);
    expect(planNodes(root)[1].getAttribute("aria-checked")).toBe("true");
    expect(planNodes(root)[0].classList.contains("is-selected")).toBe(false);
    expect(textOf(root, "#wp-cta-label")).toBe("Subscribe for $9.99");
    expect(payloads[events.indexOf("plan_selected")]).toEqual({
      index: 1,
      bundle_id: "",
    });

    paywall.preview("error");
    expect(root.classList.contains("has-error")).toBe(true);
    expect(textOf(root, "#wp-error-text")).toBe(
      "Your card was declined. Try another card.",
    );

    paywall.preview("success");
    expect(root.classList.contains("is-success")).toBe(true);
    expect(root.classList.contains("has-error")).toBe(false);
    expect(textOf(root, ".aph-success__title")).toBe("Welcome to Premium!");

    paywall.destroy();
  });

  it("writes colors as tokens and is light or dark by the background", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow);
    await paywall.ready;
    const root = rootOf(shadow);

    expect(root.style.getPropertyValue("--wp-background")).toBe("#05080F");
    expect(root.style.getPropertyValue("--wp-badge")).toBe("#20BF55");
    expect(root.style.getPropertyValue("--wp-radius")).toBe("18px");
    expect(root.dataset.theme).toBe("dark");

    paywall.updateData((draft) => {
      draft.colors = { background: "#F4F7FB", on_accent: "#000" };
    });
    expect(root.dataset.theme).toBe("light");
    expect(root.style.getPropertyValue("--wp-on-accent")).toBe("#000");
    // a key the data dropped leaves no token behind
    expect(root.style.getPropertyValue("--wp-badge")).toBe("");

    // no color in data: the template's own CSS value decides
    paywall.updateData((draft) => {
      delete draft.colors;
    });
    expect(root.style.getPropertyValue("--wp-background")).toBe("");
    paywall.destroy();

    // a light-DOM container: jsdom cascades no shadow-root stylesheets
    const light = document.createElement("div");
    document.body.append(light);
    const page = createWebPaywall(light, {
      html: fixture("apphud_branded").html,
      css: ".wp { --wp-background: #ffffff; }",
      data: {},
      checkout: createMockCheckout().checkout,
    });
    await page.ready;
    expect(light.querySelector<HTMLElement>("#wp-root")?.dataset.theme).toBe(
      "light",
    );
    page.destroy();
  });

  it("runs the mock card checkout: incomplete, processing, declined", async () => {
    useFakeTimers();
    const events: string[] = [];
    const payloads: Record<string, unknown>[] = [];
    const { shadow } = createHost();
    const paywall = create(shadow, {
      mock: { wallet: "none" },
      onEvent: (event, payload) => {
        events.push(event);
        payloads.push(payload);
      },
    });
    await paywall.ready;
    const root = rootOf(shadow);
    expect(
      root.querySelector<HTMLElement>(".aph-mock__wallet")?.hidden,
    ).toBe(true);

    submit(root);
    expect(paywall.state.error).toBe("incomplete");
    expect(root.querySelector(".aph-mock__fields")?.classList).toContain(
      "is-invalid",
    );
    expect(events).not.toContain("checkout_initiated");
    expect(events).not.toContain("payment_error");

    const [number, expiry, cvc] = Array.from(
      root.querySelectorAll<HTMLInputElement>(".aph-mock input"),
    );
    expect(number.placeholder).toBe("Card number");
    typeInto(number, "4000000000000002");
    typeInto(expiry, "1230");
    typeInto(cvc, "123");
    expect(number.value).toBe("4000 0000 0000 0002");
    expect(expiry.value).toBe("12 / 30");
    expect(paywall.state.error).toBeNull();

    submit(root);
    expect(paywall.state.status).toBe("processing");
    expect(root.classList.contains("is-processing")).toBe(true);
    expect(textOf(root, "#wp-cta-label")).toBe("Processing…");
    expect(events).toContain("checkout_initiated");

    await vi.advanceTimersByTimeAsync(1500);
    expect(paywall.state.status).toBe("idle");
    expect(paywall.state.error).toBe("declined");
    expect(root.classList.contains("has-error")).toBe(true);
    expect(payloads[events.indexOf("payment_error")]).toEqual({
      provider: "mock",
      code: "card_declined",
      message: undefined,
      bundle_id: "",
    });

    typeInto(number, "4242424242424242");
    submit(root);
    await vi.advanceTimersByTimeAsync(1500);
    expect(paywall.state.status).toBe("success");

    paywall.destroy();
  });

  it("reads the flat lists and the default plan from plans_settings", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, { template: "packages_app" });
    await paywall.ready;
    const root = rootOf(shadow);

    expect(
      root.querySelectorAll('[data-list="reviews"] > [data-index]'),
    ).toHaveLength(3);
    expect(
      root.querySelectorAll('[data-list="features"] > [data-index]'),
    ).toHaveLength(3);

    paywall.updateData((draft) => {
      const plans = draft.plans as Record<string, unknown>[];
      plans.push({ ...plans[0], title: { en: "Second" } });
      draft.plans_settings = { default_plan: 2 };
    });
    paywall.setPlan(-1);
    expect(paywall.state.plan).toBe(1);
    expect(planNodes(root)[1].classList.contains("is-selected")).toBe(true);
    paywall.destroy();
  });

  it("sends the plan's bundle_id with checkout_initiated", async () => {
    useFakeTimers();
    const payloads: Record<string, unknown>[] = [];
    const { shadow } = createHost();
    const paywall = create(shadow, {
      mock: { wallet: "apple_pay" },
      onEvent: (event, payload) => {
        if (event === "checkout_initiated") payloads.push(payload);
      },
    });
    await paywall.ready;
    paywall.updateData((draft) => {
      (draft.plans as JsonObject[])[0].product = { bundle_id: " bundle-1 " };
    });
    rootOf(shadow)
      .querySelector<HTMLButtonElement>(".aph-mock__wallet")
      ?.click();
    expect(payloads).toEqual([{ method: "apple_pay", bundle_id: "bundle-1" }]);
    paywall.destroy();
  });

  it("leaves an onerror/script payload from template html inert", async () => {
    const marker = window as Window & { __xss?: boolean };
    marker.__xss = false;
    const { shadow } = createHost();
    const paywall = create(shadow, {
      template: {
        name: "evil",
        title: "Evil",
        css: ".wp{}",
        schema: [],
        data: { features: [{}] },
        html: `
          <p id="kept">Safe copy</p>
          <img id="live" src="x" alt="" onerror="window.__xss = true">
          <script>window.__xss = true</script>
          <iframe src="javascript:window.__xss = true"></iframe>
          <object data="javascript:window.__xss = true"></object>
          <embed src="javascript:window.__xss = true">
          <a id="js-link" href="javascript:window.__xss = true">go</a>
          <a id="ok-link" href="https://example.com/terms">terms</a>
          <div data-list="features">
            <template>
              <div>
                <img src="x" alt="" onerror="window.__xss = true">
                <script>window.__xss = true</script>
                <a href="javascript:window.__xss = true">x</a>
              </div>
            </template>
          </div>
        `,
      },
    });
    await paywall.ready;
    const root = rootOf(shadow);

    expect(marker.__xss).toBe(false);
    expect(textOf(root, "#kept")).toBe("Safe copy");
    expect(root.querySelector("script")).toBeNull();
    expect(root.querySelector("iframe")).toBeNull();
    expect(root.querySelector("object")).toBeNull();
    expect(root.querySelector("embed")).toBeNull();
    const live = root.querySelector<HTMLImageElement>("#live");
    expect(live?.hasAttribute("onerror")).toBe(false);
    expect(live?.onerror).toBeNull();
    expect(root.querySelector("#js-link")?.hasAttribute("href")).toBe(false);
    expect(root.querySelector("#ok-link")?.getAttribute("href")).toBe(
      "https://example.com/terms",
    );

    const row = root.querySelector('[data-list="features"] > [data-index]');
    expect(row).not.toBeNull();
    expect(row?.querySelector("script")).toBeNull();
    expect(row?.querySelector("img")?.hasAttribute("onerror")).toBe(false);
    expect(row?.querySelector("a")?.getAttribute("href") ?? "").not.toMatch(
      /javascript:/i,
    );
    const stored = root.querySelector("template");
    expect(stored?.content.querySelector("script")).toBeNull();
    expect(stored?.content.querySelector("img")?.hasAttribute("onerror")).toBe(
      false,
    );

    paywall.destroy();
    delete marker.__xss;
  });
});

describe("createWebPaywall images and texts", () => {
  const template: WebPaywallTemplate = {
    name: "content",
    title: "Content",
    schema: [],
    css: "",
    html: `
      <img class="icon" data-bind-src="header.app_icon" alt="">
      <i class="glyph" data-bind-icon="trust.icon"></i>
      <ul data-list="features">
        <template><li><img data-item-src="icon" alt=""><span data-item-bind="title"></span></li></template>
      </ul>
      <a class="terms" data-bind="legal.terms_title"></a>
      <p class="legal" data-bind="legal.text"></p>
      <h1 class="title" data-bind="header.title"></h1>
      <div data-checkout></div>
      <div id="wp-error"><span id="wp-error-text"></span></div>
      <button type="button" id="wp-cta"><span id="wp-cta-label" data-bind="payment.cta"></span></button>
    `,
    data: {
      header: {
        app_icon: "https://cdn.example.com/icon.png",
        title: { en: "Hello", de: "Hallo" },
      },
      trust: { icon: "@lock" },
      features: [
        { icon: "@check", title: "One" },
        { icon: "", title: "Two" },
        { icon: "data:image/png;base64,AAAA", title: "Three" },
      ],
      legal: { text: { en: "", ru: "" } },
      errors: { generic: { en: "" } },
    },
  };

  const imageShown = (node: Element | null | undefined) => {
    const img = node as HTMLImageElement;
    return !img.hidden && img.style.display !== "none" && img.hasAttribute("src");
  };

  it("shows image URLs, hides empty ones and never resolves @ names", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, { template });
    await paywall.ready;
    const root = rootOf(shadow);

    expect(root.querySelector(".icon")?.getAttribute("src")).toBe(
      "https://cdn.example.com/icon.png",
    );
    expect(imageShown(root.querySelector(".icon"))).toBe(true);
    const images = Array.from(root.querySelectorAll("li img"));
    expect(images.map(imageShown)).toEqual([false, false, true]);
    // data-bind-icon is not a binding any more
    expect(
      root.querySelector<HTMLElement>(".glyph")?.style.getPropertyValue(
        "--wp-icon",
      ),
    ).toBe("");

    paywall.updateData((draft) => {
      (draft.header as JsonObject).app_icon = "";
    });
    expect(imageShown(root.querySelector(".icon"))).toBe(false);
    paywall.updateData((draft) => {
      (draft.header as JsonObject).app_icon = "https://cdn.example.com/2.png";
    });
    expect(imageShown(root.querySelector(".icon"))).toBe(true);
  });

  it("takes system texts for paths the data lacks, and keeps empty ones empty", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, { template, locale: "ru" });
    await paywall.ready;
    const root = rootOf(shadow);

    expect(textOf(root, ".terms")).toBe("Условия использования");
    expect(textOf(root, ".legal")).toBe("");
    paywall.preview("error");
    expect(textOf(root, "#wp-error-text")).toBe(
      "Карта отклонена. Попробуйте другую карту.",
    );
    paywall.updateData((draft) => {
      draft.errors = { declined: { ru: "" } };
    });
    paywall.preview("error");
    // an empty error text falls back to the system one
    expect(textOf(root, "#wp-error-text")).toBe(
      "Карта отклонена. Попробуйте другую карту.",
    );
  });

  it("falls back to the app's default language, then English", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, {
      template,
      locale: "fr",
      defaultLocale: "de",
    });
    await paywall.ready;
    const root = rootOf(shadow);
    expect(textOf(root, ".title")).toBe("Hallo");

    paywall.setLocale("es");
    expect(textOf(root, ".title")).toBe("Hallo");
    paywall.updateData((draft) => {
      (draft.header as JsonObject).title = { en: "Hello", it: "Ciao" };
    });
    expect(textOf(root, ".title")).toBe("Hello");
  });
});

describe("createWebPaywall checkout", () => {
  const fakeCheckout = () => {
    let ctx: CheckoutContext | null = null;
    let resolvePay: (result: PayResult) => void = () => {};
    const checkout = {
      slot: null as HTMLElement | null,
      plans: [] as (PlanProduct | null)[],
      mount: vi.fn((slot: HTMLElement, context: CheckoutContext) => {
        checkout.slot = slot;
        ctx = context;
        slot.append(document.createElement("iframe"));
      }),
      setPlan: vi.fn((product: PlanProduct | null) => {
        checkout.plans.push(product);
      }),
      submit: vi.fn(() => {
        void ctx?.pay(
          "stripe",
          () => new Promise<PayResult>((resolve) => (resolvePay = resolve)),
        );
      }),
      unmount: vi.fn(),
      ctx: () => ctx as CheckoutContext,
      settle: (result: PayResult) => resolvePay(result),
    };
    return checkout;
  };

  it("mounts into [data-checkout], follows the plan and runs its payment", async () => {
    const checkout = fakeCheckout();
    const events: [string, Record<string, unknown>][] = [];
    const { shadow } = createHost();
    const paywall = create(shadow, {
      checkout,
      returnUrl: "apphudtestapp://ddd.aphd.cc/_apphud/return?status=success",
      onEvent: (event, payload) => events.push([event, payload]),
    });
    await paywall.ready;
    const root = rootOf(shadow);

    expect(checkout.slot).toBe(root.querySelector("[data-checkout]"));
    expect(root.querySelector(".aph-mock")).toBeNull();
    expect(checkout.plans).toEqual([{ bundle_id: "" }]);

    paywall.updateData((draft) => {
      (draft.plans as JsonObject[])[1].product = { bundle_id: "b-2" };
    });
    planNodes(root)[1].click();
    expect(checkout.plans.at(-1)).toEqual({ bundle_id: "b-2" });

    submit(root);
    expect(checkout.submit).toHaveBeenCalledTimes(1);
    expect(paywall.state.status).toBe("processing");
    submit(root);
    expect(checkout.submit).toHaveBeenCalledTimes(1);

    checkout.settle({
      error: "declined",
      provider: "stripe",
      code: "card_declined",
      message: "Declined by bank",
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(paywall.state.status).toBe("idle");
    expect(textOf(root, "#wp-error-text")).toBe("Declined by bank");
    expect(events.find(([name]) => name === "payment_error")?.[1]).toEqual({
      provider: "stripe",
      code: "card_declined",
      message: "Declined by bank",
      bundle_id: "b-2",
    });

    submit(root);
    checkout.settle({ ok: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(paywall.state.status).toBe("success");
    expect(root.classList.contains("has-error")).toBe(false);
    const button = root.querySelector<HTMLAnchorElement>(
      ".aph-success__button",
    );
    expect(button?.hidden).toBe(false);
    expect(button?.getAttribute("href")).toBe(
      "apphudtestapp://ddd.aphd.cc/_apphud/return?status=success",
    );
    expect(root.querySelector<HTMLElement>(".aph-success__hint")?.hidden).toBe(
      true,
    );

    paywall.destroy();
    expect(checkout.unmount).toHaveBeenCalled();
  });

  it("hides the template's pay button when the checkout asks", async () => {
    const checkout = fakeCheckout();
    const { shadow } = createHost();
    const paywall = create(shadow, { checkout });
    await paywall.ready;
    const cta = rootOf(shadow).querySelector<HTMLElement>("#wp-cta");

    expect(cta?.style.display).toBe("");
    checkout.ctx().setSubmit(false);
    expect(cta?.style.display).toBe("none");
    paywall.setLocale("ru");
    expect(cta?.style.display).toBe("none");

    checkout.ctx().fail({ error: "incomplete" });
    expect(paywall.state.error).toBe("incomplete");
    expect(textOf(rootOf(shadow), "#wp-error-text")).toBe(
      "Заполните данные карты полностью.",
    );
    paywall.destroy();
  });

  it("shows the success page without a return link and with system texts", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, {
      template: "baby_cry",
      locale: "ru",
      returnUrl: null,
    });
    await paywall.ready;
    // the fixture has its own success_page: drop it to get the system texts
    paywall.updateData((draft) => {
      delete draft.success_page;
    });
    paywall.preview("success");
    const root = rootOf(shadow);

    expect(textOf(root, ".aph-success__title")).toBe("Оплата прошла");
    expect(
      root.querySelector<HTMLElement>(".aph-success__button")?.hidden,
    ).toBe(true);
    const hint = root.querySelector<HTMLElement>(".aph-success__hint");
    expect(hint?.hidden).toBe(false);
    expect(hint?.textContent).toMatch(/^Вернитесь в приложение/);

    paywall.updateData((draft) => {
      draft.success_page = {
        title: { en: "Done", ru: "Готово" },
        css: ".aph-success { background: red; }",
      };
    });
    expect(textOf(root, ".aph-success__title")).toBe("Готово");
    // success_page.css is not read any more: stage, viewport units, template
    // and the mock checkout's style only
    expect(shadow.querySelectorAll("style")).toHaveLength(4);
    expect(shadow.textContent).not.toContain("background: red");
    paywall.destroy();
  });

  it("drops a return URL with a script scheme", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, { returnUrl: "javascript://%0Aalert(1)" });
    await paywall.ready;
    const root = rootOf(shadow);
    expect(
      root.querySelector(".aph-success__button")?.hasAttribute("href"),
    ).toBe(false);
    expect(
      root.querySelector<HTMLElement>(".aph-success__button")?.hidden,
    ).toBe(true);
    expect(root.querySelector<HTMLElement>(".aph-success__hint")?.hidden).toBe(
      false,
    );
    paywall.destroy();
  });
});

describe("mock checkout layouts", () => {
  const withLayout = (layout?: PaymentLayout) => {
    const tpl = fixture("apphud_branded");
    const data = JSON.parse(JSON.stringify(tpl.data)) as JsonObject;
    if (layout) (data.payment as JsonObject).layout = layout;
    else delete (data.payment as JsonObject).layout;
    return { ...tpl, data };
  };

  // what the buyer sees in the slot and of the pay button
  const visible = (root: HTMLElement) => {
    const shown = (selector: string) => {
      const node = root.querySelector<HTMLElement>(selector);
      return !!node && !node.hidden && !node.closest("[hidden]");
    };
    return [
      shown(".aph-mock__wallet") && "wallet",
      root.querySelector(".aph-mock__express.is-pending") && "placeholder",
      shown(".aph-mock__or") && "or",
      shown(".aph-mock__link") && "link",
      shown(".aph-mock__fields") && "card",
      root.querySelector<HTMLElement>("#wp-cta")?.style.display !== "none" &&
        "cta",
    ]
      .filter(Boolean)
      .join(" ");
  };

  const mountWith = async (
    layout: PaymentLayout | undefined,
    wallet: "apple_pay" | "none",
    simulatePayments = true,
  ) => {
    const { shadow } = createHost();
    const paywall = create(shadow, {
      template: withLayout(layout),
      mock: { wallet, simulatePayments },
    });
    await paywall.ready;
    return { paywall, root: rootOf(shadow) };
  };

  it.each([
    [undefined, "wallet or card cta"],
    ["wallet_card_inline", "wallet or card cta"],
    ["wallet", "wallet"],
    ["wallet_card_link", "wallet link"],
    ["wallet_card_on_tap", "wallet cta"],
  ] as const)("lays out %s on a device with a wallet", async (layout, parts) => {
    const { root } = await mountWith(layout, "apple_pay");
    expect(visible(root)).toBe(parts);
  });

  it.each(["wallet_card_inline", "wallet", "wallet_card_link", "wallet_card_on_tap"] as const)(
    "gives %s the card and the pay button without a wallet",
    async (layout) => {
      const { root } = await mountWith(layout, "none");
      expect(visible(root)).toBe("card cta");
    },
  );

  it("opens the card with the link", async () => {
    const { root } = await mountWith("wallet_card_link", "apple_pay");
    root.querySelector<HTMLButtonElement>(".aph-mock__link")?.click();
    expect(visible(root)).toBe("wallet or card cta");
  });

  it("opens the card on the first press, then validates on the next", async () => {
    const { paywall, root } = await mountWith("wallet_card_on_tap", "apple_pay");
    submit(root);
    expect(visible(root)).toBe("wallet or card cta");
    expect(paywall.state.error).toBeNull();
    submit(root);
    expect(paywall.state.error).toBe("incomplete");
  });

  it("opens the card in the page's preview, where nothing pays", async () => {
    const { paywall, root } = await mountWith(
      "wallet_card_on_tap",
      "apple_pay",
      false,
    );
    submit(root);
    expect(visible(root)).toBe("wallet or card cta");
    submit(root);
    expect(paywall.state.error).toBeNull();
    expect(paywall.state.status).toBe("idle");
  });

  it("follows layout edits and the preview device", async () => {
    const onWallet = vi.fn();
    const { shadow } = createHost();
    const paywall = create(shadow, {
      template: withLayout("wallet_card_on_tap"),
      mock: { wallet: "apple_pay", onWallet },
    });
    await paywall.ready;
    const root = rootOf(shadow);
    submit(root);
    expect(visible(root)).toBe("wallet or card cta");

    // another layout starts closed
    paywall.updateData((draft) => {
      (draft.payment as JsonObject).layout = "wallet";
    });
    expect(visible(root)).toBe("wallet");

    await paywall.mock.setWallet("none");
    expect(paywall.mock.walletAvailable).toBe(false);
    expect(visible(root)).toBe("card cta");
    await paywall.mock.setWallet("apple_pay");
    expect(visible(root)).toBe("wallet");
    expect(onWallet.mock.calls).toEqual([[true], [false], [true]]);
  });

  it("asks this browser in auto mode", async () => {
    const { root } = await mountWith("wallet", "none");
    expect(visible(root)).toBe("card cta");

    (window as Window & { ApplePaySession?: unknown }).ApplePaySession = {
      canMakePayments: () => true,
    };
    try {
      const { shadow } = createHost();
      const paywall = create(shadow, { template: withLayout("wallet") });
      await paywall.ready;
      expect(visible(rootOf(shadow))).toBe("wallet");
    } finally {
      delete (window as Window & { ApplePaySession?: unknown })
        .ApplePaySession;
    }
  });

  // the slot's card fields sit at `top`..`top + 200`, the box shows 0..700
  const placeForm = (root: HTMLElement, top: number) => {
    const host = (root.getRootNode() as ShadowRoot).host as HTMLElement;
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: 0, width: 390, height: 700 }),
    );
    const grid = root.querySelector<HTMLElement>(".aph-mock__fields");
    if (!grid) throw new Error("no card fields");
    vi.spyOn(grid, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 0, y: top, width: 390, height: 200 }),
    );
    const calls: string[] = [];
    const scroll = vi.fn((options?: ScrollIntoViewOptions) => {
      calls.push(`scroll:${options?.block}:${options?.behavior}`);
    });
    grid.scrollIntoView = scroll;
    const number = root.querySelector<HTMLInputElement>(
      '[data-field="number"]',
    );
    if (!number) throw new Error("no card number");
    const focus = number.focus.bind(number);
    vi.spyOn(number, "focus").mockImplementation((options) => {
      calls.push(`focus:${options?.preventScroll ?? false}`);
      focus(options);
    });
    return { grid, number, scroll, calls };
  };

  it("marks the root while the pay button is hidden", async () => {
    const wallet = await mountWith("wallet", "apple_pay");
    expect(wallet.root.classList.contains("is-cta-hidden")).toBe(true);
    const link = await mountWith("wallet_card_link", "apple_pay");
    expect(link.root.classList.contains("is-cta-hidden")).toBe(true);
    link.root.querySelector<HTMLButtonElement>(".aph-mock__link")?.click();
    expect(link.root.classList.contains("is-cta-hidden")).toBe(false);
    const none = await mountWith("wallet", "none");
    expect(none.root.classList.contains("is-cta-hidden")).toBe(false);
  });

  it("brings the card fields into view on a press, before their focus", async () => {
    const { root } = await mountWith("wallet_card_on_tap", "apple_pay");
    const { calls } = placeForm(root, 900);
    submit(root);
    expect(calls).toEqual(["scroll:start:instant", "focus:true"]);
    // the press counts as being in the form, whether the focus lands or not
    expect(root.classList.contains("is-checkout-focused")).toBe(true);

    // the next press finds the card incomplete: the fields again
    calls.length = 0;
    submit(root);
    expect(calls).toEqual(["scroll:start:instant", "focus:true"]);
  });

  it("does not scroll card fields already in view", async () => {
    const { root } = await mountWith("wallet_card_link", "apple_pay");
    const { scroll, calls } = placeForm(root, 300);
    root.querySelector<HTMLButtonElement>(".aph-mock__link")?.click();
    expect(scroll).not.toHaveBeenCalled();
    expect(calls).toEqual(["focus:true"]);
  });

  it("drops an old error when the link opens the card", async () => {
    const { paywall, root } = await mountWith("wallet_card_link", "apple_pay");
    paywall.preview("error");
    expect(root.classList.contains("has-error")).toBe(true);
    root.querySelector<HTMLButtonElement>(".aph-mock__link")?.click();
    expect(paywall.state.error).toBeNull();
    expect(root.classList.contains("has-error")).toBe(false);
  });

  it("is in the form while a card field has the focus", async () => {
    const { root } = await mountWith(undefined, "none");
    const number = root.querySelector<HTMLInputElement>(
      '[data-field="number"]',
    );
    number?.focus();
    expect(root.classList.contains("is-checkout-focused")).toBe(true);
    number?.blur();
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(root.classList.contains("is-checkout-focused")).toBe(false);
  });

  it("keeps the card open when the wallet answers late, as Stripe does", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, {
      template: withLayout("wallet"),
      mock: { wallet: "apple_pay", walletLate: 20 },
    });
    await Promise.resolve();
    await Promise.resolve();
    // the late wallet first answers "none": the card form shows
    expect(visible(rootOf(shadow))).toBe("card cta");
    await paywall.ready;
    expect(visible(rootOf(shadow))).toBe("wallet or card cta");
    paywall.destroy();
  });
});

describe("createWebPaywall lists", () => {
  const template: WebPaywallTemplate = {
    name: "lists",
    title: "Lists",
    schema: [],
    css: "",
    html: `
      <ul data-list="features">
        <template><li class="feature"><span data-item-bind="text"></span></li></template>
      </ul>
      <div data-list="plans">
        <template><div class="plan"><span data-item-bind="title"></span></div></template>
      </div>
    `,
    data: {
      features: [{ text: "One" }, { text: "Two" }],
      plans: [{ title: "Year" }, { title: "Month" }],
    },
  };

  const featureNodes = (root: HTMLElement) =>
    Array.from(root.querySelectorAll<HTMLElement>(".feature"));

  it("binds the items already drawn in place on an edit", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, { template });
    await paywall.ready;
    const root = rootOf(shadow);
    const cards = planNodes(root);
    const features = featureNodes(root);

    paywall.updateData((draft) => {
      (draft.plans as JsonObject[])[0].title = "Annual";
      (draft.features as JsonObject[])[1].text = "Second";
    });

    // the same nodes: no entry animation replayed on every keystroke
    expect(planNodes(root)).toEqual(cards);
    expect(featureNodes(root)).toEqual(features);
    expect(cards.map((node) => node.textContent)).toEqual(["Annual", "Month"]);
    expect(features.map((node) => node.textContent)).toEqual(["One", "Second"]);
  });

  it("clones only the items added and removes the ones gone", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, { template });
    await paywall.ready;
    const root = rootOf(shadow);
    const [year, month] = planNodes(root);

    paywall.updateData((draft) => {
      (draft.plans as JsonObject[]).push({ title: "Week" });
    });
    const grown = planNodes(root);
    expect(grown.slice(0, 2)).toEqual([year, month]);
    expect(grown.map((node) => node.textContent)).toEqual([
      "Year",
      "Month",
      "Week",
    ]);
    expect(grown[2].dataset.index).toBe("2");
    expect(grown[2].style.getPropertyValue("--i")).toBe("2");

    // the first plan goes: the nodes left show the plans that moved up
    paywall.updateData((draft) => {
      (draft.plans as unknown[]).shift();
    });
    const shrunk = planNodes(root);
    expect(shrunk).toEqual([year, month]);
    expect(shrunk.map((node) => node.textContent)).toEqual(["Month", "Week"]);
    expect(shrunk.map((node) => node.dataset.index)).toEqual(["0", "1"]);
  });
});

describe("createWebPaywall rendered texts", () => {
  const template: WebPaywallTemplate = {
    name: "texts",
    title: "Texts",
    schema: [],
    css: "",
    html: `
      <h1 class="title" data-bind="title.text"></h1>
      <p class="note" data-bind="note"></p>
      <div data-list="plans">
        <template><div class="plan"><span data-item-bind="price"></span></div></template>
      </div>
      <p class="plan-price" data-plan-bind="price"></p>
      <div data-checkout></div>
      <button type="button" id="wp-cta"><span id="wp-cta-label" data-plan-bind="cta"></span></button>
    `,
    data: {
      title: { text: { en: "Now {{ product.formatted_price }}" } },
      note: { en: "Plain" },
      plans: [
        {
          product: { bundle_id: "b1" },
          price: "{{ product.price }}",
          cta: "Buy",
        },
        { product: { bundle_id: "b2" }, price: "Two", cta: "Buy two" },
      ],
      success_page: { title: "{{ product.price }}" },
    },
  };

  const checkoutStub = () => ({
    mount: vi.fn(),
    setPlan: vi.fn(),
    refresh: vi.fn(),
    submit: vi.fn(),
    unmount: vi.fn(),
  });

  it("shows the texts over data, in every kind of binding", async () => {
    const { shadow } = createHost();
    const checkout = checkoutStub();
    const paywall = create(shadow, { template, checkout });
    await paywall.ready;
    const root = rootOf(shadow);
    checkout.setPlan.mockClear();
    checkout.refresh.mockClear();

    paywall.setTexts({
      "$title.text": "Now $10",
      "$plans.0.price": "$10",
      "$plans.0.cta": "Buy for $10",
      "$plans.1.price": "",
      "$success_page.title": "Paid $10",
    });

    expect(textOf(root, ".title")).toBe("Now $10");
    // no key: the data path, as before
    expect(textOf(root, ".note")).toBe("Plain");
    const cards = planNodes(root).map((node) => node.textContent);
    expect(cards).toEqual(["$10", ""]);
    // the selection survives the redrawn plan cards
    expect(planNodes(root)[0].classList.contains("is-selected")).toBe(true);
    expect(textOf(root, ".plan-price")).toBe("$10");
    expect(textOf(root, "#wp-cta-label")).toBe("Buy for $10");
    expect(textOf(root, ".aph-success__title")).toBe("Paid $10");
    // texts redraw nothing the checkout hears about
    expect(checkout.setPlan).not.toHaveBeenCalled();
    expect(checkout.refresh).not.toHaveBeenCalled();
    // the data keeps the Liquid the dashboard saves
    expect(paywall.data.title).toEqual(template.data.title);

    planNodes(root)[1].click();
    expect(textOf(root, ".plan-price")).toBe("");
    expect(textOf(root, "#wp-cta-label")).toBe("Buy two");

    // the texts are replaced, not merged: Liquid nobody rendered shows empty
    paywall.setTexts({ $note: "server note" });
    expect(textOf(root, ".title")).toBe("");
    expect(textOf(root, ".note")).toBe("server note");
    paywall.setTexts(null);
    expect(textOf(root, ".note")).toBe("Plain");
    // a success title with Liquid and no text takes the system one
    paywall.preview("success");
    expect(textOf(root, ".aph-success__title")).toBe("Payment successful");
  });

  it("redraws texts in the nodes already there", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, { template });
    await paywall.ready;
    const root = rootOf(shadow);
    const card = planNodes(root)[1];
    card.tabIndex = 0;
    card.focus();

    paywall.setTexts({ "$plans.1.price": "$20" });
    // the same card, still focused: no list rebuilt under the buyer
    expect(planNodes(root)[1]).toBe(card);
    expect(shadow.activeElement).toBe(card);
    expect(card.textContent).toBe("$20");
  });

  it("lets the checkout redraw its texts after the call, not inside it", async () => {
    const { shadow } = createHost();
    const checkout = checkoutStub();
    const paywall = create(shadow, { template, checkout });
    await paywall.ready;
    checkout.refresh.mockClear();

    paywall.setTexts({ "$payment.divider": "o" });
    expect(checkout.refresh).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(checkout.refresh).toHaveBeenCalledTimes(1);
  });

  it("shows given texts from the first render", async () => {
    const { shadow } = createHost();
    const paywall = create(shadow, {
      template,
      hosted: true,
      texts: { "$title.text": "Now $10" },
    });
    await paywall.ready;
    const root = rootOf(shadow);
    expect(textOf(root, ".title")).toBe("Now $10");
    expect(textOf(root, ".plan-price")).toBe("");
  });
});

describe("createWebPaywall select-plan action", () => {
  const template: WebPaywallTemplate = {
    name: "select_plan",
    title: "Select plan",
    schema: [],
    css: "",
    html: `
      <div data-list="plans">
        <template><div class="plan"><span data-item-bind="title"></span></div></template>
      </div>
      <div id="toggle" role="switch" tabindex="0" data-action="select-plan" data-plan="0 1"></div>
      <button id="button-toggle" type="button" data-action="select-plan" data-plan="1 0"></button>
      <button id="pick" type="button" data-action="select-plan" data-plan="2"></button>
      <div id="invalid" data-action="select-plan"></div>
      <div data-checkout></div>
      <div id="wp-error"><span id="wp-error-text"></span></div>
      <button id="wp-cta" type="button"><span id="wp-cta-label"></span></button>
    `,
    data: {
      plans: [
        { title: "Trial", product: { bundle_id: "b-trial" } },
        { title: "Year", product: { bundle_id: "b-year" } },
        { title: "Month", product: { bundle_id: "b-month" } },
      ],
    },
  };

  const mount = async (onEvent = vi.fn()) => {
    const { shadow } = createHost();
    const paywall = create(shadow, { template, onEvent });
    await paywall.ready;
    const root = rootOf(shadow);
    const node = (id: string) => {
      const found = root.querySelector<HTMLElement>(`#${id}`);
      if (!found) throw new Error(`no #${id}`);
      return found;
    };
    return { paywall, root, node, onEvent };
  };

  const press = (node: HTMLElement, key: string, repeat = false) =>
    node.dispatchEvent(
      new KeyboardEvent("keydown", { key, repeat, bubbles: true }),
    );

  it("selects a plan, and a toggle flips between its two", async () => {
    const { paywall, root, node, onEvent } = await mount();
    const setPlan = vi.spyOn(paywall.mock.checkout, "setPlan");

    expect(node("toggle").getAttribute("aria-checked")).toBe("true");
    expect(node("pick").hasAttribute("aria-checked")).toBe(false);

    node("toggle").click();
    expect(paywall.state.plan).toBe(1);
    expect(node("toggle").getAttribute("aria-checked")).toBe("false");
    expect(planNodes(root)[1].classList.contains("is-selected")).toBe(true);
    expect(setPlan).toHaveBeenLastCalledWith({ bundle_id: "b-year" });
    expect(onEvent).toHaveBeenLastCalledWith("plan_selected", {
      index: 1,
      bundle_id: "b-year",
    });

    node("toggle").click();
    expect(paywall.state.plan).toBe(0);
    expect(node("toggle").getAttribute("aria-checked")).toBe("true");

    node("pick").click();
    expect(paywall.state.plan).toBe(2);
    // a plan outside the pair: the toggle turns on
    expect(node("toggle").getAttribute("aria-checked")).toBe("false");
    node("toggle").click();
    expect(paywall.state.plan).toBe(0);

    // the button toggle's "on" plan is the second one
    expect(node("button-toggle").getAttribute("aria-checked")).toBe("false");
    node("button-toggle").click();
    expect(paywall.state.plan).toBe(1);
    expect(node("button-toggle").getAttribute("aria-checked")).toBe("true");
    paywall.destroy();
  });

  it.each([
    ["no plan", undefined],
    ["an empty plan", ""],
    ["spaces only", "  "],
    ["a negative index", "-1"],
    ["an index out of range", "3"],
    ["three indices", "0 1 2"],
    ["a word", "one"],
    ["a fraction", "1.5"],
  ])("does nothing for %s", async (_name, plan) => {
    const { paywall, node } = await mount();
    if (plan === undefined) node("invalid").removeAttribute("data-plan");
    else node("invalid").setAttribute("data-plan", plan);
    node("pick").click();
    const before = paywall.state.plan;

    node("invalid").click();
    expect(paywall.state.plan).toBe(before);
    expect(node("invalid").hasAttribute("aria-checked")).toBe(false);
    paywall.destroy();
  });

  it("reads indices split by any whitespace", async () => {
    const { paywall, node } = await mount();
    node("invalid").setAttribute("data-plan", " 2 \t 0 ");
    node("invalid").click();
    expect(paywall.state.plan).toBe(2);
    node("invalid").click();
    expect(paywall.state.plan).toBe(0);
    paywall.destroy();
  });

  it("does nothing while a payment is processing", async () => {
    const { paywall, node } = await mount();
    paywall.preview("processing");
    node("toggle").click();
    expect(paywall.state.plan).toBe(0);
    paywall.destroy();
  });

  it("runs from the keyboard where the node is not a native control", async () => {
    const { paywall, node } = await mount();

    press(node("toggle"), "Enter");
    expect(paywall.state.plan).toBe(1);
    press(node("toggle"), " ");
    expect(paywall.state.plan).toBe(0);
    // a held key repeats nothing
    press(node("toggle"), "Enter", true);
    expect(paywall.state.plan).toBe(0);

    // a button gets its click from the browser: the keydown alone does nothing
    press(node("button-toggle"), "Enter");
    expect(paywall.state.plan).toBe(0);
    node("button-toggle").click();
    expect(paywall.state.plan).toBe(1);
    paywall.destroy();
  });
});
