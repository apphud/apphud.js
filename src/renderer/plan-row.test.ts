import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebPaywall } from "./create-web-paywall";
import { createMockCheckout } from "./mock-checkout";

const html = `
  <div class="row" data-list="plans" data-scroll-selected>
    <template><div class="plan"><span data-item-bind="title"></span></div></template>
  </div>
`;

const plans = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ title: `Plan ${i}` }));

// A row 300 px wide of 200 px cards: card i starts at i * 200. The geometry
// is set before the first render, through the prototype, as layout would be.
const mount = (options: { count?: number; fits?: boolean } = {}) => {
  const { count = 3, fits = false } = options;
  const scrollTo = vi.fn();
  const proto = HTMLElement.prototype;
  const isRow = (node: HTMLElement) => node.classList.contains("row");
  const isPlan = (node: HTMLElement) => node.classList.contains("plan");
  vi.spyOn(proto, "clientWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isRow(this) ? 300 : 0;
  });
  vi.spyOn(proto, "scrollWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isRow(this)
      ? fits
        ? 300
        : this.querySelectorAll(".plan").length * 200
      : 0;
  });
  vi.spyOn(proto, "offsetParent", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isPlan(this) ? this.parentElement : null;
  });
  vi.spyOn(proto, "offsetLeft", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isPlan(this) ? Number(this.dataset.index) * 200 : 0;
  });
  vi.spyOn(proto, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isPlan(this) ? 200 : 0;
  });
  proto.scrollTo = scrollTo as never;

  const host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const paywall = createWebPaywall(shadow, {
    html,
    css: "",
    data: { plans: plans(count), plans_settings: { default_plan: 2 } },
    checkout: createMockCheckout().checkout,
  });
  const root = shadow.getElementById("wp-root") as HTMLElement;
  const planNodes = () =>
    Array.from(root.querySelectorAll<HTMLElement>(".plan"));
  return { paywall, scrollTo, planNodes };
};

afterEach(() => {
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo;
  document.body.innerHTML = "";
});

describe("plan rows that keep the selected plan centred", () => {
  it("centres the default plan at once, and a pressed one smoothly", () => {
    const { paywall, scrollTo, planNodes } = mount();
    // plan 1 (200..400) centred in 300: left 150
    expect(scrollTo).toHaveBeenCalledWith({ left: 150, behavior: "instant" });

    planNodes()[2].click();
    // plan 2 at 400: 350, clamped to the end (600 - 300)
    expect(scrollTo).toHaveBeenLastCalledWith({
      left: 300,
      behavior: "smooth",
    });
    planNodes()[0].click();
    expect(scrollTo).toHaveBeenLastCalledWith({ left: 0, behavior: "smooth" });
    paywall.destroy();
  });

  it("centres on the builder's plan switch, and not on an edit", () => {
    const { paywall, scrollTo } = mount();
    scrollTo.mockClear();

    paywall.setPlan(2);
    expect(scrollTo).toHaveBeenLastCalledWith({
      left: 300,
      behavior: "instant",
    });
    scrollTo.mockClear();

    paywall.updateData((draft) => {
      (draft.plans as { title: string }[])[0].title = "Edited";
    });
    expect(scrollTo).not.toHaveBeenCalled();
    paywall.destroy();
  });

  it("centres again when the row's width changes", () => {
    let resized: ResizeObserverCallback = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { paywall, scrollTo, planNodes } = mount();
    const row = planNodes()[0].parentElement as HTMLElement;
    const entries = [{ target: row }] as unknown as ResizeObserverEntry[];
    scrollTo.mockClear();
    // the same width: nothing
    resized(entries, {} as ResizeObserver);
    expect(scrollTo).not.toHaveBeenCalled();

    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(200);
    resized(entries, {} as ResizeObserver);
    // plan 1 (200..400) centred in 200: left 200
    expect(scrollTo).toHaveBeenCalledWith({ left: 200, behavior: "instant" });
    paywall.destroy();
    vi.unstubAllGlobals();
  });

  it("leaves a row that fits alone", () => {
    const { paywall, scrollTo, planNodes } = mount({ fits: true });
    planNodes()[2].click();
    expect(scrollTo).not.toHaveBeenCalled();
    paywall.destroy();
  });
});
