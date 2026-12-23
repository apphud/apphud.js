// Renderer-only build for the dashboard builder. Must not import checkout code:
// the builder never charges.
export { createWebPaywall } from "../renderer/create-web-paywall";
export {
  createMockCheckout,
  MOCK_DECLINED_CARD,
} from "../renderer/mock-checkout";
export type {
  MockCheckout,
  MockCheckoutOptions,
} from "../renderer/mock-checkout";
export { getPath, translate } from "../renderer/macros";
export { PAYMENT_LAYOUTS, paymentLayout } from "../renderer/payment-layout";
export type { PaymentLayout } from "../renderer/payment-layout";
export { SYSTEM_TEXTS } from "../renderer/system-texts";
export type * from "../renderer/types";
