import { afterEach, describe, expect, it, vi } from "vitest";
import { createCheckoutFocus } from "./checkout-focus";

// rAF in jsdom runs on its own clock: wait for one real frame and a bit
const frame = () => new Promise((resolve) => setTimeout(resolve, 40));

const pointer = (type: string, target: Element) =>
  target.dispatchEvent(new Event(type, { bubbles: true, composed: true }));

const setup = () => {
  const form = document.createElement("div");
  const email = document.createElement("input");
  const card = document.createElement("iframe");
  form.append(email, card);
  const outside = document.createElement("button");
  document.body.append(form, outside);
  const report = vi.fn();
  const focus = createCheckoutFocus(document, () => form, report);
  const last = () => report.mock.calls.at(-1)?.[0];
  return { form, email, card, outside, report, focus, last };
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("createCheckoutFocus", () => {
  it("is on with any source and off a frame after the last one", async () => {
    const { focus, report, last } = setup();
    focus.set("email", true);
    expect(last()).toBe(true);
    focus.set("card", true);
    focus.set("email", false);
    await frame();
    expect(last()).toBe(true);

    focus.set("card", false);
    expect(last()).toBe(true);
    await frame();
    expect(last()).toBe(false);
    expect(report).toHaveBeenCalledTimes(2);
    focus.destroy();
  });

  it("stays on from the email to the card, and when a late blur follows a focus", async () => {
    const { focus, report, email, card } = setup();
    email.focus();
    focus.set("email", true);
    // the email's blur comes first, the card's focus later, by postMessage
    focus.set("email", false);
    card.focus();
    await frame();
    focus.set("card", true);
    expect(report.mock.calls.map(([on]) => on)).toEqual([true]);

    // a late blur of the card while the email has the focus again
    email.focus();
    focus.set("email", true);
    focus.set("card", false);
    await frame();
    expect(report.mock.calls.map(([on]) => on)).toEqual([true]);
    focus.destroy();
  });

  it("waits for the pointer before switching off", async () => {
    const { focus, last, outside } = setup();
    focus.set("card", true);
    pointer("pointerdown", outside);
    focus.set("card", false);
    await frame();
    expect(last()).toBe(true);

    pointer("pointerup", outside);
    await frame();
    expect(last()).toBe(false);
    focus.destroy();
  });

  it("keeps a press on until a field's blur or a press outside the form", async () => {
    const { focus, last, outside, email } = setup();
    focus.set("pressed", true);
    expect(last()).toBe(true);
    // the focus never landed: nothing switches it off by itself
    await frame();
    expect(last()).toBe(true);

    // a press inside the form keeps it
    pointer("pointerdown", email);
    pointer("pointerup", email);
    await frame();
    expect(last()).toBe(true);

    pointer("pointerdown", outside);
    pointer("pointerup", outside);
    await frame();
    expect(last()).toBe(false);

    focus.set("pressed", true);
    focus.set("email", true);
    focus.set("email", false);
    await frame();
    expect(last()).toBe(false);
    focus.destroy();
  });

  it("switches off at once on a reset, and a reset cancels a pending check", async () => {
    const { focus, report, last } = setup();
    focus.set("card", true);
    focus.set("card", false);
    focus.reset();
    expect(last()).toBe(false);
    await frame();
    expect(report).toHaveBeenCalledTimes(2);
    focus.destroy();
  });

  it("listens to nothing after destroy", async () => {
    const { focus, report, outside } = setup();
    focus.set("pressed", true);
    focus.destroy();
    pointer("pointerdown", outside);
    pointer("pointerup", outside);
    await frame();
    expect(report).toHaveBeenCalledTimes(1);
  });
});
