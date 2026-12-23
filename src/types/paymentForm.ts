import { PaymentProviderKind, ProductBundle } from "./apphud";
import { Appearance, Layout } from "@stripe/stripe-js";

export interface PaymentForm {
    show: (
        productId: string, 
        paywallId: string | undefined, 
        placementId: string | undefined, 
        options: PaymentProviderFormOptions,
        subscriptionOptions?: SubscriptionOptions,
        productBundle?: ProductBundle
    ) => Promise<void>
    cancel?: () => void
}

export type LifecycleEvents = { [eventName: string]: LifecycleEventCallback[] }

export interface PaymentFormBuilder {
    show: (
        productId: string, 
        paywallId: string | undefined, 
        placementId: string | undefined, 
        options: PaymentProviderFormOptions,
        bundle?: ProductBundle
    ) => Promise<void>
}

export interface PaymentProviderFormOptions {
    paymentProvider?: PaymentProviderKind;
    successUrl?: string
    failureUrl?: string
    onSuccess?: () => void
    stripeAppearance?: StripeAppearanceOptions
    stripePaymentMethods?: string[]
    stripePaymentFields?: {
        name?: "auto" | "never";
        email?: "auto" | "never";
        phone?: "auto" | "never";
        address?:"auto" | "never" | {
            line1?: "auto" | "never";
            line2?: "auto" | "never";
            city?: "auto" | "never";
            state?: "auto" | "never";
            country?: "auto" | "never";
            postalCode?: "auto" | "never";
        };
        

    }
    stripePaymentWallets?: string[]
    paddleSettings?: PaddleSettingsOptions
    id?: string
    buttonStateSetter?: (state: "loading" | "ready" | "processing" | "error") => void
    applePay?: boolean;
    applePayConfig?: {
        /**
         * The bundle macro with the regular price for the Apple Pay sheet. Defaults to the first one the bundle has:
         * "new-price", then "full-price"; with a free trial "full-price", then "new-price"; with a Stripe trial offer
         * "full-price" ("new-price" is what the offer charges today).
         */
        priceMacro?: string;
        productMacro?: string;
        productLabel?: string;
        staticPrice?: {
            currency: string;
            amount: number;
        };
        /**
         * With a Stripe trial offer (`introductory_offer.stripe_trial_offer_id`): what the offer charges today, in
         * minor units like `staticPrice` (99 for $0.99; 0 for a free offer). Defaults to the "new-price" macro of the
         * product bundle. The sheet shows it as due today and the regular price ("full-price" macro by default, or
         * `priceMacro` / `staticPrice`) after the offer; without a regular price that line is left out. With no offer
         * price at all, Apple Pay reports itself unavailable (`apple_pay_status` "unsupported").
         */
        trialOfferPrice?: {
            amount: number;
        };
        requestPayerName?: boolean;
        requestPayerEmail?: boolean;
        requestPayerPhone?: boolean;
        onApplePayAvailable?: (isAvailable: boolean) => void;
        onApplePayUnavailable?: () => void;
        merchantIdentifier?: string;
        showApplePayInPaymentElement?: boolean;
    };
    hideTerms?: boolean;
    /**
     * Custom metadata for Stripe objects. Use it to find the user from your own Stripe webhooks.
     *
     * - `customer` is sent to the Stripe Customer.
     * - `subscription` is sent to the Stripe Subscription for a recurring price, or to the Invoice for a one-time price.
     *
     * Each object must be flat. Numbers and booleans are converted to strings.
     * `null`, `undefined`, `NaN`, `Infinity`, empty strings, nested objects and arrays are dropped silently.
     * Keys that start with `apphud_` are reserved: they are dropped with a console warning.
     * When Amplitude is on the page, the SDK adds `amplitude_id`, replacing a key of your own.
     *
     * Limits, checked by the server: at most 40 keys per object (`amplitude_id` included);
     * keys 1 to 40 characters, without `[` or `]`, and not a reserved name (such as `hash`,
     * `to_hash`, `send`); values up to 500 characters (`amplitude_id` up to 100).
     *
     * If the metadata breaks a limit, the server rejects it (422, code `invalid_metadata`) and checkout stops: the SDK
     * does not switch to a fallback Stripe account, writes the reason to the console and emits
     * `payment_failure` with `{ error, code: "invalid_metadata", message }`. The pay buttons
     * of that form then ignore clicks.
     *
     * The Stripe Customer is requested by the first form shown and is reused by all forms
     * on the page. Pass the same `customer` to every `paymentForm()` call and set it before
     * the first one: later changes on the same page are not sent. On a later page load the server merges `customer` into
     * the existing Stripe Customer; keys that are no longer passed stay on it, so use the
     * same key names in every session (Stripe allows at most 50 keys per object).
     *
     * @example
     * apphud.paymentForm({
     *   stripeMetadata: {
     *     customer: { userId: "42" },
     *     subscription: { user: "42", type: "self" },
     *   },
     * })
     */
    stripeMetadata?: {
        customer?: StripeMetadataValues;
        subscription?: StripeMetadataValues;
    };
}

/**
 * Flat metadata object. Numbers and booleans are converted to strings, empty values are dropped.
 */
export type StripeMetadataValues = Record<string, string | number | boolean | null | undefined>;

export interface Country {
    name: string
    code: string
}

export interface LifecycleEvent {
    paymentProvider: PaymentProviderKind
    event: any
}

export type LifecycleEventCallback = (event: LifecycleEvent) => void

export interface StripeAppearanceOptions {
    theme?: Appearance['theme'];
    variables?: Appearance['variables'];
    layout?: Layout
    rules?: Appearance['rules']
    disableAnimations?: boolean
    labels?: Appearance['labels']
}

export interface PaddleSettingsOptions {
    variant?: string;
    frameInitialHeight?: number;
    frameStyle?: string;
    displayMode?: string;
    allowedPaymentMethods?: string[];
    theme?: 'light' | 'dark';
    /** Set to false to hide the tax ID option in Paddle Checkout. Ignored for express checkout. */
    showAddTaxId?: boolean;
    errorCallback?: (error: string) => void;
}

export interface SubscriptionOptions {
    trialDays?: number;
    discountId?: string;
    couponId?: string;
}

export interface StripeSubscriptionOptions {
    trialDays?: number;
    couponId?: string;
    /** Stripe trial offer (`to_...`): a paid or free introductory period, sent instead of trial days and coupon */
    trialOfferId?: string;
}

export interface PaddleSubscriptionOptions {
    discountId?: string;
}

export interface UpsellSubscriptionOptions {
    successUrl?: string;
    onSuccess?: () => void;
    paddleSettings?: PaddleSettingsOptions;
}

export interface IntroductoryOffer {
    stripe_free_trial_days?: string;
    stripe_coupon_id?: string;
    stripe_trial_offer_id?: string;
    paddle_discount_id?: string;
}
