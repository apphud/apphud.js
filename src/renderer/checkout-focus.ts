// Whether the buyer is in a checkout's payment form, for the paywall's
// `is-checkout-focused` (a template's sticky parts turn static under it). The
// form is in use while one of its sources is on:
// - `email`, `card`: a field of the form has the focus (a card field inside a
//   provider's iframe reports it through the provider's events: the parent page
//   sees that focus neither as `:focus` nor as `:focus-within`);
// - `pressed`: a press opened or revealed the form. A programmatic focus may
//   never land (Stripe's `element.focus()` does nothing on iOS 13+ and before
//   the element is ready), so the press itself counts until the buyer leaves:
//   a field's blur, or a pointer pressed outside the form.
// Turning off waits a frame and for no pointer to be down, then asks the
// document where the focus is: moving from the email to the card, or pressing
// the pay button under the form, does not switch it off and on again.

export type CheckoutFocusSource = "email" | "card" | "pressed";

export interface CheckoutFocus {
  set: (source: CheckoutFocusSource, on: boolean) => void;
  // The form is gone or hidden: off at once.
  reset: () => void;
  destroy: () => void;
}

export function createCheckoutFocus(
  doc: Document,
  // The form's element: where its fields and their frames live.
  form: () => HTMLElement | null,
  report: (focused: boolean) => void,
): CheckoutFocus {
  const view = doc.defaultView;
  const sources = new Set<CheckoutFocusSource>();
  const listeners = new AbortController();
  const { signal } = listeners;
  let reported = false;
  let pending: (() => void) | null = null;
  let pointerDown = false;
  let waitingForPointer = false;

  const show = (focused: boolean) => {
    if (focused === reported) return;
    reported = focused;
    report(focused);
  };

  const later = (run: () => void) => {
    cancel();
    if (view?.requestAnimationFrame) {
      const id = view.requestAnimationFrame(run);
      pending = () => view.cancelAnimationFrame(id);
    } else {
      const id = setTimeout(run, 16);
      pending = () => clearTimeout(id);
    }
  };

  function cancel() {
    pending?.();
    pending = null;
    waitingForPointer = false;
  }

  // The focus is still on one of the form's fields (or its frames).
  const focusInForm = () => {
    const element = form();
    if (!element) return false;
    const root = element.getRootNode() as Document | ShadowRoot;
    const active = root.activeElement;
    return !!active && element.contains(active);
  };

  const settle = () => {
    pending = null;
    if (sources.size) return;
    if (pointerDown) {
      waitingForPointer = true;
      return;
    }
    if (!focusInForm()) show(false);
  };

  const scheduleOff = () => {
    if (!sources.size && reported && !pending && !waitingForPointer) {
      later(settle);
    }
  };

  doc.addEventListener(
    "pointerdown",
    (event) => {
      pointerDown = true;
      const element = form();
      if (
        sources.has("pressed") &&
        element &&
        !event.composedPath().includes(element)
      ) {
        sources.delete("pressed");
        scheduleOff();
      }
    },
    { capture: true, passive: true, signal },
  );
  const release = () => {
    pointerDown = false;
    if (waitingForPointer) {
      waitingForPointer = false;
      later(settle);
    }
  };
  doc.addEventListener("pointerup", release, { capture: true, signal });
  doc.addEventListener("pointercancel", release, { capture: true, signal });

  return {
    set(source, on) {
      if (on) {
        sources.add(source);
        cancel();
        show(true);
        return;
      }
      sources.delete(source);
      // leaving a field ends the press that opened the form
      if (source !== "pressed") sources.delete("pressed");
      scheduleOff();
    },
    reset() {
      sources.clear();
      cancel();
      show(false);
    },
    destroy() {
      listeners.abort();
      cancel();
      sources.clear();
      reported = false;
    },
  };
}
