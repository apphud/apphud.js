import { systemText } from "../renderer/system-texts";
import type { CheckoutContext } from "../renderer/types";

// A text the page's checkout draws itself: the screen's by the data path, else
// the system text (`_system` fragment) in the page's language.
export function checkoutText(ctx: CheckoutContext, path: string): string {
  return ctx.text(path) || systemText(path, ctx.locale(), ctx.defaultLocale());
}
