import { afterEach, describe, expect, it, vi } from "vitest";
import { createWebPaywall } from "./create-web-paywall";
import { createMockCheckout } from "./mock-checkout";

const frame = () => new Promise((resolve) => setTimeout(resolve, 40));

const mount = (html: string, data: Record<string, unknown> = {}) => {
  const host = document.createElement("div");
  document.body.append(host);
  const shadow = host.attachShadow({ mode: "open" });
  const paywall = createWebPaywall(shadow, {
    html,
    css: "",
    data: data as never,
    checkout: createMockCheckout().checkout,
  });
  const root = shadow.getElementById("wp-root") as HTMLElement;
  const all = (selector: string) =>
    Array.from(root.querySelectorAll<HTMLElement>(selector));
  const active = (selector: string) =>
    all(selector).findIndex((node) => node.classList.contains("is-active"));
  const one = (selector: string) => root.querySelector(selector) as HTMLElement;
  return { paywall, root, all, active, one };
};

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("carousels", () => {
  // chattr: stacked slides that switch by class, arrows, dots, a title each
  const stacked = `
    <div data-carousel>
      <p data-carousel-label>One</p><p data-carousel-label>Two</p><p data-carousel-label>Three</p>
      <div data-carousel-track>
        <div class="slide">1</div><div class="slide">2</div><div class="slide">3</div>
      </div>
      <button type="button" class="prev" data-carousel-prev></button>
      <button type="button" class="next" data-carousel-next></button>
      <button type="button" class="dot" data-carousel-dot></button>
      <button type="button" class="dot" data-carousel-dot></button>
      <button type="button" class="dot" data-carousel-dot></button>
    </div>
  `;

  it("switches slides, dots and labels by class, and stops at the ends", () => {
    const { paywall, active, one, all } = mount(stacked);
    expect([
      active(".slide"),
      active(".dot"),
      active("[data-carousel-label]"),
    ]).toEqual([0, 0, 0]);
    expect(one(".prev").classList.contains("is-disabled")).toBe(true);
    expect(one(".prev").getAttribute("aria-disabled")).toBe("true");
    expect(one(".next").classList.contains("is-disabled")).toBe(false);

    one(".prev").click();
    expect(active(".slide")).toBe(0);
    one(".next").click();
    expect([
      active(".slide"),
      active(".dot"),
      active("[data-carousel-label]"),
    ]).toEqual([1, 1, 1]);
    expect(all(".dot")[1].getAttribute("aria-current")).toBe("true");
    expect(all(".dot")[0].hasAttribute("aria-current")).toBe(false);

    all(".dot")[2].click();
    expect(active(".slide")).toBe(2);
    expect(one(".next").classList.contains("is-disabled")).toBe(true);
    one(".next").click();
    expect(active(".slide")).toBe(2);
    expect(paywall.state.plan).toBe(0);
    paywall.destroy();
  });

  // aperture / focus: a scroll-snap track, the slides one track width apart
  const scrolling = (slides: number) => {
    const page = mount(
      `
      <div data-carousel>
        <div class="track" data-carousel-track data-list="slides">
          <template><div class="slide" data-item-bind="text"></div></template>
        </div>
        <button type="button" class="next" data-carousel-next></button>
        <div data-list="slides"><template><button type="button" class="dot" data-carousel-dot></button></template></div>
      </div>
    `,
      { slides: Array.from({ length: slides }, (_, i) => ({ text: `${i}` })) },
    );
    const track = page.one(".track");
    Object.defineProperty(track, "clientWidth", {
      value: 300,
      configurable: true,
    });
    Object.defineProperty(track, "scrollWidth", {
      get: () => track.querySelectorAll(".slide").length * 300,
      configurable: true,
    });
    page.all(".slide").forEach((slide, i) => {
      Object.defineProperty(slide, "offsetParent", { value: track });
      Object.defineProperty(slide, "offsetLeft", { value: i * 300 });
    });
    const scrollTo = vi.fn();
    track.scrollTo = scrollTo as never;
    return { ...page, track, scrollTo };
  };

  it("scrolls a scroll-snap track and follows a swipe", async () => {
    const page = scrolling(3);
    page.one(".next").click();
    expect(page.scrollTo).toHaveBeenLastCalledWith({
      left: 300,
      behavior: "smooth",
    });
    expect(page.active(".dot")).toBe(1);

    page.all(".dot")[2].click();
    expect(page.scrollTo).toHaveBeenLastCalledWith({
      left: 600,
      behavior: "smooth",
    });

    // the buyer swipes back to the first slide
    page.track.scrollLeft = 10;
    page.track.dispatchEvent(new Event("scroll"));
    await frame();
    expect(page.active(".slide")).toBe(0);
    expect(page.active(".dot")).toBe(0);
    page.paywall.destroy();
  });

  it("keeps the index within fewer slides after an edit, without scrolling", () => {
    const page = scrolling(3);
    page.all(".dot")[2].click();
    page.scrollTo.mockClear();

    page.paywall.updateData((draft) => {
      (draft.slides as unknown[]).splice(1);
    });
    expect(page.all(".slide")).toHaveLength(1);
    expect(page.active(".slide")).toBe(0);
    expect(page.one(".next").classList.contains("is-disabled")).toBe(true);
    // an edit in the builder repaints and scrolls nothing
    page.paywall.updateData((draft) => {
      draft.slides = [{ text: "a" }, { text: "b" }];
    });
    expect(page.scrollTo).not.toHaveBeenCalled();
    page.paywall.destroy();
  });

  it("stops following the track after destroy", async () => {
    const page = scrolling(3);
    page.paywall.destroy();
    page.track.scrollLeft = 600;
    page.track.dispatchEvent(new Event("scroll"));
    await frame();
    expect(page.active(".slide")).toBe(0);
  });
});
