import { createCarousels } from "./carousel";
import { imageSrc } from "./icons";
import { createPlanRows } from "./plan-row";
import { getPath, hasLiquid, translate } from "./macros";
import { safeHref } from "./safe-url";
import { neutralizeWebPaywallHtml } from "./sanitize-html";
import { DEVICE_INSETS_CSS, STAGE_CSS } from "./stage-css";
import { createSuccessPage, SUCCESS_CSS } from "./success-page";
import { systemText } from "./system-texts";
import { colorModeOf } from "./theme";
import { scopeViewportUnits, viewportUnitsCss } from "./viewport-units";
import type {
  CheckoutContext,
  CreateWebPaywallOptions,
  JsonObject,
  PayResult,
  PlanProduct,
  PreviewStatus,
  PaywallStatus,
  WebPaywall,
  WebPaywallData,
  WebPaywallEventName,
  WebPaywallEventPayload,
  WebPaywallState,
} from "./types";

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const errorMessage = (e: unknown) =>
  e instanceof Error ? e.message : String(e);

// Plan cards: the template's `plans` collection, one node per item.
const PLAN_NODES = '[data-list="plans"] > [data-index]';
// Where the checkout mounts its payment form; the renderer draws nothing inside.
const CHECKOUT_SLOT = "[data-checkout]";
// Nodes that already turn Enter and Space into a click.
const NATIVELY_ACTIVATED = "button, a[href], input, label, summary";
const PLAN_INDEX = /^\d+$/;

/**
 * Renders one screen (its template's html and css, its data) into `container`
 * (a ShadowRoot in the builder and on the hosted page), which it fully owns.
 * Everything it attaches outside of it is released by `destroy()`.
 */
export function createWebPaywall(
  container: HTMLElement | ShadowRoot,
  options: CreateWebPaywallOptions,
): WebPaywall {
  const { checkout, onEvent, onChange } = options;
  const doc = container.ownerDocument ?? document;
  const defaultLocale = options.defaultLocale || "en";

  container.textContent = "";
  const stageStyle = doc.createElement("style");
  stageStyle.textContent =
    STAGE_CSS + (options.hosted ? "" : DEVICE_INSETS_CSS) + SUCCESS_CSS;
  const templateStyle = doc.createElement("style");
  templateStyle.setAttribute("data-wp-template", "");
  templateStyle.textContent = options.hosted
    ? options.css
    : scopeViewportUnits(options.css);
  const root = doc.createElement("div");
  root.className = "wp";
  root.id = "wp-root";
  container.append(stageStyle, templateStyle, root);

  // Outside the hosted page the template's viewport units are the box the
  // paywall is mounted in (viewport-units.ts), kept in step with its size.
  const viewportStyle = doc.createElement("style");
  let viewportObserver: ResizeObserver | null = null;
  if (!options.hosted) {
    const box = "host" in container ? container.host : container;
    const measure = () => {
      viewportStyle.textContent = viewportUnitsCss(
        box.clientWidth,
        box.clientHeight,
      );
    };
    container.insertBefore(viewportStyle, templateStyle);
    measure();
    if (typeof ResizeObserver !== "undefined") {
      viewportObserver = new ResizeObserver(measure);
      viewportObserver.observe(box);
    }
  }
  const successPage = createSuccessPage(doc, options.returnUrl);
  // API html shares this page's origin. Strip script, iframe, object, embed,
  // on* handlers and javascript: URLs before the nodes are inserted.
  root.replaceChildren(
    neutralizeWebPaywallHtml(options.html, doc),
    successPage.node,
  );

  const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
    root.querySelector<T>(`#${id}`);
  // the template's carousels: their nodes stay, list redraws repaint them
  const carousels = createCarousels(root, doc);
  // plan rows that scroll sideways keep the selected plan centred
  const planRows = createPlanRows(root, doc, () => state.plan);

  const state: WebPaywallState = {
    locale: options.locale ?? "en",
    plan: null,
    status: "idle",
    error: null,
  };
  let data: WebPaywallData = clone(options.data);
  let destroyed = false;
  // Texts rendered from Liquid, by key: `$title.text`, `$plans.0.price`.
  let texts: Record<string, string> | null = options.texts
    ? { ...options.texts }
    : null;

  // ------------------------------------------------------- lifecycle helpers
  const listeners = new AbortController();
  const { signal } = listeners;

  let changeQueued = false;
  const scheduleChange = () => {
    if (changeQueued || !onChange) return;
    changeQueued = true;
    queueMicrotask(() => {
      changeQueued = false;
      if (!destroyed) onChange();
    });
  };

  const emit = (
    event: WebPaywallEventName,
    payload: WebPaywallEventPayload = {},
  ) => {
    if (!destroyed) onEvent?.(event, payload);
  };

  // ------------------------------------------------------------------ texts
  const plans = (): JsonObject[] =>
    Array.isArray(data.plans) ? data.plans.filter(isObject) : [];

  // The rendered text of the data path `key`; else `value` in the current
  // language, where Liquid nobody rendered shows empty; else, for a path the
  // data lacks, the system text (`_system` fragment).
  const keyed = (key: string, value: unknown) => {
    const rendered = texts?.["$" + key];
    if (typeof rendered === "string") return rendered;
    if (value === undefined)
      return systemText(key, state.locale, defaultLocale);
    const text = translate(value, state.locale, defaultLocale);
    return hasLiquid(text) ? "" : text;
  };
  const text = (path: string) => keyed(path, getPath(data, path));
  // A text the runtime draws itself: an empty one takes the system text.
  const ownText = (path: string) =>
    text(path) || systemText(path, state.locale, defaultLocale);
  // A field of the selected plan: `plans.<index>.<field>`.
  const planText = (field: string) =>
    state.plan == null
      ? ""
      : keyed(`plans.${state.plan}.${field}`, currentPlan()?.[field]);

  const currentPlan = () =>
    state.plan == null ? undefined : plans()[state.plan];
  const currentProduct = (): PlanProduct | null => {
    const product = currentPlan()?.product;
    if (!isObject(product)) return null;
    const id = product.bundle_id;
    return { bundle_id: typeof id === "string" ? id.trim() : "" };
  };
  const productRef = () => ({ bundle_id: currentProduct()?.bundle_id });

  // ----------------------------------------------------------------- render
  // The tokens set from data, dropped before the next data writes its own.
  let tokens: string[] = [];
  function applyTheme() {
    tokens.forEach((name) => root.style.removeProperty(name));
    tokens = [];
    const token = (name: string, value: string) => {
      root.style.setProperty(name, value);
      tokens.push(name);
    };
    // colors: one key per CSS token, `text_secondary` → --wp-text-secondary
    const colors = isObject(data.colors) ? data.colors : {};
    Object.entries(colors).forEach(([key, value]) => {
      if (typeof value === "string" && value.trim()) {
        token("--wp-" + key.replace(/_/g, "-"), value.trim());
      }
    });
    const theme = isObject(data.theme) ? data.theme : {};
    if (typeof theme.font === "string" && theme.font) {
      token("--wp-font-family", JSON.stringify(theme.font));
    }
    if (typeof theme.heading_font === "string" && theme.heading_font) {
      token("--wp-heading-font-family", JSON.stringify(theme.heading_font));
    }
    if (typeof theme.radius === "number") {
      token("--wp-radius", theme.radius + "px");
    }
    // light or dark by the background: the data's, else the template's own
    // CSS value
    const background =
      (typeof colors.background === "string" && colors.background.trim()) ||
      doc.defaultView
        ?.getComputedStyle(root)
        .getPropertyValue("--wp-background")
        .trim();
    root.dataset.theme = colorModeOf(background);
  }

  // data-bind[-src|-href] = data paths; data-item-bind|-src|-href = relative
  // to a list item at `base` (`plans.0`), the key of its rendered texts.
  // `textsOnly`: a texts redraw, which leaves images and links alone.
  function bind(
    scope: HTMLElement,
    source: unknown,
    prefix = "",
    base = "",
    textsOnly = false,
  ) {
    const attr = (suffix: string) =>
      prefix
        ? `data-${prefix}${suffix.slice(1) || "bind"}`
        : `data-bind${suffix}`;
    const each = (
      suffix: string,
      fn: (node: HTMLElement, path: string) => void,
    ) =>
      scope
        .querySelectorAll<HTMLElement>(`[${attr(suffix)}]`)
        .forEach((node) => fn(node, node.getAttribute(attr(suffix)) ?? ""));
    each("", (node, path) => {
      const value = keyed(
        base ? `${base}.${path}` : path,
        getPath(source, path),
      );
      node.textContent = value;
      node.classList.toggle("is-empty", !value);
    });
    if (textsOnly) return;
    // An empty image hides, so the template can show its own fallback. Inline
    // style: template CSS that sets `display` beats [hidden].
    each("-src", (node, path) => {
      const src = imageSrc(getPath(source, path));
      if (src) node.setAttribute("src", src);
      else node.removeAttribute("src");
      node.hidden = !src;
      node.style.display = src ? "" : "none";
    });
    each("-href", (node, path) =>
      node.setAttribute("href", safeHref(getPath(source, path))),
    );
  }

  // Items already drawn are bound again in place: new nodes would replay the
  // template's entry animations (and drop hover and focus) on every builder
  // edit. Only items beyond them are cloned, and nodes past the end go.
  function renderLists() {
    root.querySelectorAll<HTMLElement>("[data-list]").forEach((list) => {
      const children = Array.from(list.children);
      const tpl = children.find(
        (node): node is HTMLTemplateElement =>
          node instanceof HTMLTemplateElement,
      );
      const proto = tpl?.content.firstElementChild;
      if (!proto) return;
      const path = list.dataset.list ?? "";
      const value = getPath(data, path);
      const items = Array.isArray(value) ? value : [];
      const drawn: HTMLElement[] = [];
      children.forEach((node) => {
        if (node === tpl) return;
        const i = node instanceof HTMLElement ? Number(node.dataset.index) : -1;
        if (Number.isInteger(i) && i >= 0 && i < items.length && !drawn[i]) {
          drawn[i] = node as HTMLElement;
        } else {
          node.remove();
        }
      });
      items.forEach((item, i) => {
        let node = drawn[i];
        if (!node) {
          node = proto.cloneNode(true) as HTMLElement;
          node.dataset.index = String(i);
          list.insertBefore(node, drawn.slice(i + 1).find(Boolean) ?? null);
        }
        node.style.setProperty("--i", String(i));
        bind(node, item, "item-", `${path}.${i}`);
      });
      const hidden =
        !items.length ||
        (list.hasAttribute("data-hide-single") && items.length < 2);
      list.classList.toggle("is-empty", hidden);
    });
  }

  const planNodes = () => root.querySelectorAll<HTMLElement>(PLAN_NODES);
  const selectPlanNodes = () =>
    root.querySelectorAll<HTMLElement>('[data-action="select-plan"]');

  // `data-plan` of a select-plan node: one plan index, or two for a toggle
  // (the first is its "on" plan). Anything else: null, the node does nothing.
  function planIndices(node: HTMLElement): number[] | null {
    const tokens = (node.dataset.plan ?? "").trim().split(/\s+/);
    if (tokens.length > 2) return null;
    const count = plans().length;
    const indices = tokens.map((token) =>
      PLAN_INDEX.test(token) ? Number(token) : -1,
    );
    return indices.every((index) => index >= 0 && index < count)
      ? indices
      : null;
  }

  function renderPlans() {
    const count = plans().length;
    if (state.plan == null || state.plan >= count || state.plan < 0) {
      const preferred =
        Number(getPath(data, "plans_settings.default_plan")) || 1;
      state.plan = Math.max(0, Math.min(count - 1, preferred - 1));
    }
    selectPlan(state.plan, true);
  }

  // The selected plan's card and its texts, without telling the checkout.
  function paintPlan() {
    planNodes().forEach((node) => {
      const on = Number(node.dataset.index) === state.plan;
      node.classList.toggle("is-selected", on);
      node.setAttribute("aria-checked", String(on));
    });
    root.querySelectorAll<HTMLElement>("[data-plan-bind]").forEach((node) => {
      const value = planText(node.dataset.planBind ?? "");
      node.textContent = value;
      node.classList.toggle("is-empty", !value);
    });
    // a toggle (two indices) is on while its first plan is selected
    selectPlanNodes().forEach((node) => {
      const indices = planIndices(node);
      if (indices?.length === 2) {
        node.setAttribute("aria-checked", String(state.plan === indices[0]));
      }
    });
    renderCtaLabel();
  }

  function selectPlan(index: number, silent = false) {
    state.plan = index;
    paintPlan();
    planRows.centre(index, silent ? "instant" : "smooth");
    options.onPlan?.(currentProduct(), { setTexts });
    if (checkoutMounted) checkout.setPlan(currentProduct());
    if (!silent) {
      clearError();
      emit("plan_selected", { index, ...productRef() });
    }
    scheduleChange();
  }

  function renderCtaLabel() {
    const label = $("wp-cta-label");
    if (!label) return;
    if (state.status === "processing") {
      label.textContent = ownText("payment.processing");
    } else if (label.dataset.planBind) {
      label.textContent = planText(label.dataset.planBind);
    } else {
      label.textContent = text(label.dataset.bind ?? "");
    }
  }

  function renderSuccessPage() {
    const page = isObject(data.success_page) ? data.success_page : {};
    successPage.render(
      (field) =>
        keyed(`success_page.${field}`, page[field]) ||
        systemText(`success_page.${field}`, state.locale, defaultLocale),
    );
  }

  function setStatus(status: PaywallStatus) {
    state.status = status;
    root.classList.toggle("is-processing", status === "processing");
    root.classList.toggle("is-success", status === "success");
    const cta = $<HTMLButtonElement>("wp-cta");
    if (cta) cta.disabled = status === "processing";
    renderCtaLabel();
    scheduleChange();
  }

  function showError(key: string, message?: string) {
    state.error = key;
    const errorText = $("wp-error-text");
    if (errorText) {
      errorText.textContent =
        message || ownText("errors." + key) || ownText("errors.generic");
    }
    root.classList.add("has-error");
    scheduleChange();
  }

  function clearError() {
    state.error = null;
    root.classList.remove("has-error");
    scheduleChange();
  }

  let submitVisible = !!checkout.submit;
  function renderSubmit() {
    // Inline style: template CSS sets `display` on .wp__cta and beats [hidden].
    const cta = $("wp-cta");
    if (cta) cta.style.display = submitVisible ? "" : "none";
    // a template's sticky footer drops into the flow without its button
    root.classList.toggle("is-cta-hidden", !submitVisible);
  }

  // The part of the page the buyer sees: the window on the hosted page, the
  // box the paywall is mounted in elsewhere (the builder's device frame).
  function visibleArea() {
    const view = doc.defaultView;
    if (options.hosted || !view) {
      return { top: 0, bottom: view?.innerHeight ?? 0 };
    }
    const box = (
      "host" in container ? container.host : container
    ).getBoundingClientRect();
    return { top: box.top, bottom: box.bottom };
  }

  function reveal(element: HTMLElement, block: "start" | "nearest" = "start") {
    if (destroyed) return;
    const rect = element.getBoundingClientRect();
    const area = visibleArea();
    if (rect.top >= area.top && rect.bottom <= area.bottom) return;
    try {
      element.scrollIntoView?.({ block, behavior: "instant" });
    } catch {
      // an engine that does not know `instant`
      element.scrollIntoView?.({ block });
    }
  }

  // countdown for any [data-countdown] node: `timer.minutes` from the start
  let countdownTimer: ReturnType<typeof setInterval> | undefined;
  const countdownEnd =
    Date.now() + (Number(getPath(data, "timer.minutes")) || 0) * 60000;
  function renderCountdown() {
    const nodes = root.querySelectorAll<HTMLElement>("[data-countdown]");
    clearInterval(countdownTimer);
    countdownTimer = undefined;
    if (!nodes.length) return;
    const tick = () => {
      const left = Math.max(0, Math.round((countdownEnd - Date.now()) / 1000));
      const value = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
      nodes.forEach((node) => {
        node.textContent = value;
      });
    };
    tick();
    countdownTimer = setInterval(tick, 1000);
  }

  function renderAll() {
    root.lang = state.locale;
    applyTheme();
    renderLists();
    bind(root, data);
    renderPlans();
    renderSubmit();
    renderSuccessPage();
    setStatus(state.status);
    renderCountdown();
    carousels.paint();
    if (checkoutMounted) void checkout.refresh?.();
  }

  // Only what texts change, in the nodes already there: no theme, countdown or
  // checkout calls, so the checkout itself may set texts while it handles a
  // plan, and the focused plan card and running animations stay.
  function renderTexts() {
    root.querySelectorAll<HTMLElement>("[data-list]").forEach((list) => {
      const path = list.dataset.list ?? "";
      const value = getPath(data, path);
      const items = Array.isArray(value) ? value : [];
      Array.from(list.children).forEach((node) => {
        if (!(node instanceof HTMLElement) || node.dataset.index == null)
          return;
        const i = Number(node.dataset.index);
        bind(node, items[i], "item-", `${path}.${i}`, true);
      });
    });
    bind(root, data, "", "", true);
    paintPlan();
    renderSuccessPage();
  }

  function setTexts(next: Record<string, string> | null) {
    texts = next ? { ...next } : null;
    renderTexts();
    // The form draws its own texts (ctx.text). Later, not now: the checkout
    // may be setting these texts from inside its own plan handling.
    if (checkoutMounted) {
      queueMicrotask(() => {
        if (checkoutMounted && !destroyed) void checkout.refresh?.();
      });
    }
  }

  // --------------------------------------------------------------- checkout
  const checkoutContext: CheckoutContext = {
    doc,
    locale: () => state.locale,
    defaultLocale: () => defaultLocale,
    text,
    pay,
    fail: (result) => {
      if (!destroyed) showError(result.error || "generic", result.message);
    },
    clearError,
    wait: async (task) => {
      setStatus("processing");
      try {
        return await task();
      } finally {
        if (!destroyed && state.status === "processing") setStatus("idle");
      }
    },
    setSubmit: (visible) => {
      submitVisible = visible;
      renderSubmit();
    },
    setFocused: (focused) => {
      if (!destroyed) root.classList.toggle("is-checkout-focused", focused);
    },
    reveal,
    busy: () => state.status !== "idle",
  };

  // setPlan and refresh reach the checkout only between mount and unmount.
  let checkoutMounted = false;

  async function mountCheckout() {
    const slot = root.querySelector<HTMLElement>(CHECKOUT_SLOT);
    if (!slot) return;
    slot.textContent = "";
    await checkout.mount(slot, checkoutContext);
    if (destroyed) return;
    checkoutMounted = true;
    checkout.setPlan(currentProduct());
  }

  // ------------------------------------------------------------------ flows
  async function pay(method: string, run: () => Promise<PayResult>) {
    if (destroyed || state.status !== "idle") return;
    clearError();
    setStatus("processing");
    emit("checkout_initiated", { method, ...productRef() });
    const result = await run().catch((e): PayResult => ({
      error: "generic",
      message: errorMessage(e),
    }));
    if (!destroyed) finish(result);
  }

  function finish(result: PayResult) {
    if (result.ok) {
      setStatus("success");
      return;
    }
    setStatus("idle");
    if (result.cancelled) return;
    showError(result.error || "generic", result.message);
    emit("payment_error", {
      provider: result.provider,
      code: result.code ?? result.error,
      message: result.message ?? result.detail,
      ...productRef(),
    });
  }

  function scrollToCheckout() {
    root
      .querySelector(CHECKOUT_SLOT)
      ?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }

  // select-plan: one index selects it; a toggle selects its second plan
  // while its first is selected, else its first.
  function pressPlanAction(node: HTMLElement) {
    if (state.status === "processing") return;
    const indices = planIndices(node);
    if (!indices) return;
    const [on, off = on] = indices;
    selectPlan(state.plan === on ? off : on);
  }

  function runAction(node: HTMLElement) {
    if (node.dataset.action === "scroll-to-pay") scrollToCheckout();
    else if (node.dataset.action === "select-plan") pressPlanAction(node);
  }

  const eventElement = (e: Event) =>
    e.target instanceof Element ? e.target : null;

  root.addEventListener(
    "click",
    (e) => {
      const target = eventElement(e);
      if (!target) return;
      if (target.closest(CHECKOUT_SLOT)) return;
      if (target.closest("#wp-cta")) {
        if (state.status === "idle") checkout.submit?.();
        return;
      }
      if (carousels.click(target)) return;
      const action = target.closest<HTMLElement>("[data-action]");
      if (action && root.contains(action)) {
        runAction(action);
        return;
      }
      const plan = target.closest<HTMLElement>(PLAN_NODES);
      if (plan && state.status !== "processing") {
        selectPlan(Number(plan.dataset.index));
      }
    },
    { signal },
  );
  root.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const target = eventElement(e);
      // a native control turns the key into a click itself
      const action = target?.closest<HTMLElement>("[data-action]");
      if (action && root.contains(action)) {
        if (action.matches(NATIVELY_ACTIVATED)) return;
        e.preventDefault();
        if (!e.repeat) runAction(action);
        return;
      }
      const plan = target?.closest<HTMLElement>(PLAN_NODES);
      if (!plan) return;
      e.preventDefault();
      selectPlan(Number(plan.dataset.index));
    },
    { signal },
  );
  // Press feedback is the template's `:active`; iOS Safari applies it only
  // with a touch listener on the way.
  root.addEventListener("touchstart", () => {}, { passive: true, signal });

  // ------------------------------------------------------------------ mount
  renderAll();
  const ready = mountCheckout().then(() => emit("shown"));

  return {
    state,
    ready,
    get data() {
      return data;
    },
    updateData(recipe: (draft: WebPaywallData) => void) {
      const next = clone(data);
      recipe(next);
      data = next;
      renderAll();
    },
    setPlan(index: number) {
      state.plan = index;
      renderPlans();
    },
    setLocale(locale: string) {
      state.locale = locale;
      renderAll();
    },
    setTexts,
    preview(status: PreviewStatus) {
      clearError();
      if (status === "error") {
        setStatus("idle");
        showError("declined");
      } else {
        setStatus(status);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      listeners.abort();
      viewportObserver?.disconnect();
      carousels.destroy();
      planRows.destroy();
      clearInterval(countdownTimer);
      checkoutMounted = false;
      try {
        checkout.unmount();
      } catch {
        /* already gone */
      }
      container.textContent = "";
    },
  };
}
