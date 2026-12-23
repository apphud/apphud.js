import {documentReady, log, logError, getAmplitudeId, getValueByPath, trackFacebookPurchaseEvent, buildStripeMetadata} from "../../utils"
import { extractCurrencyFromPrice } from "../../utils/currencies"
import api from '../api'
import {
    DeepLinkURL,
    SelectedProductDuration,
    PaymentProviderKey
} from "../config/constants"
import {CustomerSetup, PaymentForm, PaymentProviderFormOptions, Subscription, User, StripeSubscriptionOptions, ProductBundle, PaymentProvider} from "../../types"
import { HttpError, INVALID_TRIAL_OFFER_CODE, configurationErrorCode, configurationErrorMessage, isConfigurationError, isUnprocessableEntityError } from "../api/httpError"
import {
    loadStripe,
    Stripe,
    StripeElements,
    StripeElementsOptions,
    StripePaymentElement,
    StripePaymentElementChangeEvent,
    StripePaymentElementOptions,
    PaymentRequest as StripePaymentRequest
} from "@stripe/stripe-js";
import {setCookie} from "../../cookies";
import {config} from "../config/config";
import FormBuilder from "./formBuilder";
import {
    ApplePayStatus,
    beginPresentApplePay,
    completePresentApplePay,
    isApplePayDeviceSupported,
    resolveApplePayStatus,
} from "./wallet"

// Stripe.js loaded with the Apphud platform key and no apiVersion takes the platform account's default API
// version. Pinned, so a change of that default does not move every payment form with it.
const STRIPE_API_VERSION = "2019-11-05"
// Shown to the buyer when the server rejects stripeMetadata or the trial offer; the reason goes to the console.
const INVALID_METADATA_BUYER_MESSAGE = "Payment could not be processed. Please contact support."

const ELEMENT_IDS = {
    new: {
        form: "apphud-stripe-payment-form",
        payment: "stripe-payment-element",
        submit: "stripe-submit",
        error: "stripe-error-message",
        applePayButton: "apphud-apple-pay-button"
    },
    old: {
        form: "apphud-payment-form",
        payment: "payment-element",
        submit: "submit",
        error: "error-message"
    }
}

class StripeForm implements PaymentForm {
    private stripe: Stripe | null = null
    private elements: StripeElements | undefined = undefined
    private paymentElement: StripePaymentElement | null = null
    private subscription: Subscription | null = null
    private submit: HTMLButtonElement | null = null
    private submitReadyText = "Subscribe"
    private submitProcessingText = "Please wait..."
    private submitErrorText = "Error occurred"
    private customer: CustomerSetup | null = null;
    private productBundle: ProductBundle | null = null;
    private currentProductId: string | null = null;
    private currentPaywallId: string | undefined;
    private currentPlacementId: string | undefined;
    private subscriptionOptions?: StripeSubscriptionOptions;
    private elementIDs: { [key: string]: string } = ELEMENT_IDS.old;
    private buttonStateSetter?: (state: "loading" | "ready" | "processing" | "error") => void | undefined;
    private formElement: HTMLElement | null = null;
    private submitHandler: ((event: Event) => Promise<void>) | null = null;
    private paymentRequest: StripePaymentRequest | null = null;
    private applePayButtonHandler: ((event: Event) => void) | null = null;
    private applePayButton: HTMLElement | null = null;
    private applePayStatus: ApplePayStatus = "checking";
    private stripeCanMakePayment: boolean | null = null;
    private canMakePaymentPromise: Promise<boolean> | null = null;
    private isActive: boolean = true;
    // Set when the server rejected stripeMetadata: the pay buttons stay bound
    // (removing the submit handler would let the form submit natively), so they
    // check this flag and do nothing.
    private checkoutStopped: boolean = false;
    private formOptions: PaymentProviderFormOptions = {};
    private static readonly STRIPE_SUBMIT_TIMEOUT_MS = 15000;

    constructor(
        private user: User, 
        private provider: PaymentProvider, 
        private formBuilder: FormBuilder,
        sharedCustomer: CustomerSetup | null = null
    ) {
        // Initialize with shared customer if provided
        this.customer = sharedCustomer;
        
        documentReady(async () => {
            this.injectStyles();
            
            if (!this.provider.token) {
                logError("Missing Stripe provider token", true);
                return;
            }
            
            this.stripe = await loadStripe(this.provider.token, {stripeAccount: this.provider.identifier, apiVersion: STRIPE_API_VERSION});
        })
    }

    /**
     * Wait for Stripe to be initialized
     * Prevents race conditions during form re-initialization
     * @private
     */
    private async waitForStripe(): Promise<boolean> {
        const maxWaitTime = 5000; // 5 seconds max
        const checkInterval = 50; // Check every 50ms
        let elapsed = 0;

        while (!this.stripe && elapsed < maxWaitTime) {
            await new Promise(resolve => setTimeout(resolve, checkInterval));
            elapsed += checkInterval;
        }

        return this.stripe !== null;
    }

    /**
     * Cancel this form instance and prevent any pending async operations from completing.
     * This is called when a new product is selected while the current form is still initializing.
     * Prevents race conditions where an old form might attach event listeners after being replaced.
     */
    public cancel(): void {
        this.isActive = false;
    }

    /**
     * Report that the user started a payment on this form.
     * Call only from a user action: right before Stripe confirms the payment,
     * or right after the Apple Pay sheet was shown.
     * @private
     */
    private reportCheckoutInitiated(): void {
        if (!this.isActive) {
            return
        }

        this.formBuilder.checkoutInitiated(this.currentPaywallId, this.currentPlacementId)
    }

    private injectStyles(): void {
        const styleId = 'apphud-stripe-styles';
        if (document.getElementById(styleId)) {
            return;
        }

        const styles = `
            .stripe-element-container {
                padding: 10px 0;
            }

            #${ELEMENT_IDS.new.payment},
            #${ELEMENT_IDS.old.payment} {
                width: 100%;
            }
            
            #${ELEMENT_IDS.new.applePayButton} {
                background-color: black;
                color: white;
                border-radius: 5px;
                padding: 10px;
                height: 40px;
                margin-bottom: 15px;
                display: none;
                width: 100%;
                cursor: pointer;
                border: none;
            }
        `;

        const styleElement = document.createElement('style');
        styleElement.id = styleId;
        styleElement.textContent = styles;
        document.head.appendChild(styleElement);
    }

    private displayError(message: string): void {
        // Keep the invalid-metadata message: late callbacks (Apple Pay sheet, timeouts)
        // must not replace it once checkout is stopped.
        if (this.checkoutStopped) {
            return
        }

        const ids: string[] = []
        if (this.elementIDs.error) {
            ids.push(this.elementIDs.error)
        }
        // Apple Pay button in the kit uses `${id}-error-message`, not stripe-error-message.
        if (this.formOptions.id) {
            const kitErrorId = `${this.formOptions.id}-error-message`
            if (ids.indexOf(kitErrorId) === -1) {
                ids.push(kitErrorId)
            }
        }

        for (let i = 0; i < ids.length; i++) {
            const id = ids[i]
            const errorElement = document.getElementById(id)
            if (!errorElement) {
                continue
            }

            errorElement.textContent = message

            const isKitApplePayError =
                id.endsWith("-error-message") && !id.endsWith("-stripe-error-message")
            if (isKitApplePayError) {
                errorElement.style.visibility = message ? "visible" : "hidden"
            }
        }
    }

    private emitApplePayStatus(status: ApplePayStatus, deviceSupported?: boolean): void {
        const payload = {
            status,
            deviceSupported: deviceSupported ?? isApplePayDeviceSupported(),
            buttonId: this.elementIDs.applePayButton,
        }

        this.formBuilder.emit("apple_pay_status", {
            paymentProvider: "stripe",
            event: payload,
        })
    }

    private resetApplePayButtonState(delayMs = 0): void {
        const apply = () => {
            // After invalid metadata the button stays in the error state: taps are ignored.
            if (this.checkoutStopped) {
                return
            }
            if (this.buttonStateSetter) {
                this.buttonStateSetter("ready")
            }
        }

        if (delayMs > 0) {
            setTimeout(apply, delayMs)
            return
        }

        apply()
    }

    private applyApplePayAvailability(stripeCanMakePayment: boolean): void {
        this.stripeCanMakePayment = stripeCanMakePayment

        // canMakePayment can resolve after checkout was stopped on invalid metadata:
        // do not report Apple Pay as available, the button must stay in the error state.
        if (this.checkoutStopped) {
            return
        }

        const resolved = resolveApplePayStatus(stripeCanMakePayment)
        this.applePayStatus = resolved.status
        this.emitApplePayStatus(resolved.status, resolved.deviceSupported)

        const applePayConfig = this.formOptions.applePayConfig
        if (resolved.status === "ready") {
            applePayConfig?.onApplePayAvailable?.(true)
            this.formBuilder.emit("apple_pay_available", {
                paymentProvider: "stripe",
                event: {
                    available: true,
                    buttonId: this.elementIDs.applePayButton,
                },
            })
        } else if (resolved.status === "unsupported") {
            applePayConfig?.onApplePayUnavailable?.()
            log("Apple Pay is not available for checkout")
        }
    }

    private bindApplePayButton(options: PaymentProviderFormOptions): void {
        const applePayButton = document.getElementById(this.elementIDs.applePayButton)

        if (!applePayButton) {
            return
        }

        if (this.applePayButton && this.applePayButtonHandler) {
            this.applePayButton.removeEventListener("click", this.applePayButtonHandler)
        }

        this.applePayButton = applePayButton
        applePayButton.style.display = "block"

        this.applePayButtonHandler = () => {
            if (!this.isActive) {
                return
            }

            // Keep the invalid-metadata message on screen and do not open the sheet.
            if (this.checkoutStopped) {
                return
            }

            this.displayError("")

            if (this.applePayStatus === "unsupported") {
                this.displayError("Apple Pay isn’t available on this device. Use card checkout.")
                return
            }

            if (!this.paymentRequest) {
                this.resetApplePayButtonState()
                return
            }

            if (this.buttonStateSetter) {
                this.buttonStateSetter("processing")
            }

            this.presentApplePayFromTap(options)
        }

        this.applePayButton.addEventListener("click", this.applePayButtonHandler)
    }

    private presentApplePayFromTap(options: PaymentProviderFormOptions): void {
        const openSheet = () => {
            if (!this.isActive || !this.paymentRequest) {
                this.resetApplePayButtonState()
                return
            }

            const beginResult = beginPresentApplePay({
                paymentRequest: this.paymentRequest,
                merchantIdentifier: options.applePayConfig?.merchantIdentifier,
                status: this.applePayStatus,
                stripeCanMakePayment: true,
            })

            // show() runs synchronously above. Count the tap only when the sheet
            // opened, not when it threw or fell back to Wallet setup.
            if (beginResult.shown) {
                this.reportCheckoutInitiated()
            }

            void completePresentApplePay(
                beginResult,
                this.paymentRequest,
                () => this.isActive
            ).then((result) => {
                if (!this.isActive) {
                    return
                }

                if (result === "shown") {
                    return
                }

                if (result === "setup") {
                    this.displayError("Add a card in Wallet, then tap Apple Pay again.")
                    this.resetApplePayButtonState()
                    return
                }

                this.formBuilder.emit("pay_sheet_failed", {
                    paymentProvider: "stripe",
                    event: {
                        status: this.applePayStatus,
                        buttonId: this.elementIDs.applePayButton,
                    },
                })
                this.displayError("Tap Apple Pay again.")
                this.resetApplePayButtonState()
            })
        }

        if (this.stripeCanMakePayment === true) {
            openSheet()
            return
        }

        if (this.stripeCanMakePayment === false) {
            this.resetApplePayButtonState()
            return
        }

        // Still checking. Do not show() after this await — Safari drops the
        // user gesture and the sheet fails with "Tap Apple Pay again."
        const pending = this.canMakePaymentPromise
        if (!pending) {
            this.resetApplePayButtonState()
            return
        }

        void pending.then((canPay) => {
            if (!this.isActive) {
                return
            }

            if (this.applePayStatus === "checking") {
                this.applyApplePayAvailability(canPay)
            }

            this.resetApplePayButtonState()
        })
    }

    /**
     * Show Stripe form
     * @param productId - stripe price_id
     * @param paywallId - paywall user purchased from
     * @param placementId - placement id user purchased from
     * @param options - Form options. Success URL / Failure URL
     * @param subscriptionOptions - Optional subscription options
     */
    public async show(
        productId: string, 
        paywallId: string | undefined, 
        placementId: string | undefined, 
        options: PaymentProviderFormOptions = {},
        subscriptionOptions?: StripeSubscriptionOptions,
        productBundle?: ProductBundle
    ): Promise<void> {
        this.productBundle = productBundle || null;
        this.currentProductId = productId;
        this.currentPaywallId = paywallId;
        this.currentPlacementId = placementId;
        this.subscriptionOptions = subscriptionOptions;
        this.formOptions = options;
        this.formBuilder.emit("payment_form_initialized", { paymentProvider: "stripe", event: { selector: "#apphud-stripe-payment-form" } })
        this.buttonStateSetter = options.buttonStateSetter

        // Detect which form type is present
        if (options.id) {
            this.elementIDs = {}

            for (const key in ELEMENT_IDS.new) {
                this.elementIDs[key] = `${options.id}-${ELEMENT_IDS.new[key as keyof typeof ELEMENT_IDS.new]}`
            }
        } else if (document.getElementById(ELEMENT_IDS.new.form)) {
            this.elementIDs = ELEMENT_IDS.new
        }
        
        // Only setup submit button if not using Apple Pay exclusively
        if (!options.applePay) {
            const submitButton = document.querySelector(`#${this.elementIDs.submit}`)

            if (!submitButton) {
                logError(`Submit button is required. Add <button id="${this.elementIDs.submit}">Pay</button>`)
                return
            }

            this.submit = submitButton as HTMLButtonElement
            this.setButtonState("loading")

            if (this.submit.innerText !== "") {
                this.submitReadyText = this.submit.innerText
            }
        }

        // Wait for Stripe to be fully loaded before proceeding
        const stripeReady = await this.waitForStripe();
        
        if (!stripeReady) {
            logError("Stripe failed to load within timeout period", true);
            this.displayError('Failed to load payment system. Please refresh the page.');
            if (this.submit) {
                this.setButtonState("error");
            }
            return;
        }

        // Bind Apple Pay before customer creation so canMakePayment finishes
        // sooner and the first tap is more likely to be a ready, sync show().
        if (options.applePay) {
            this.initializeApplePay(options);
        }
        
        // Create customer
        try {
            await this.createCustomer(options);
        } catch (error) {
            if (isConfigurationError(error)) {
                if (this.isActive) {
                    this.stopCheckoutOnConfigurationError(error, "customer");
                    // Bind the submit handler anyway: it ignores clicks once checkout is
                    // stopped, and without it the <form> would submit natively.
                    if (!options.applePay) {
                        this.setupForm(options);
                    }
                }
                return;
            }
            throw error;
        }
        
        if (!this.isActive) return;
        
        if (!options.applePay) {
            this.initStripe(options);
            this.setupForm(options);
        }
        
    }

    private setButtonState(state: "loading" | "ready" | "processing" | "error"): void {
        if (!this.submit) {
            logError("Submit button not found. Failed to set state:", state, true)
            return
        }

        if (this.buttonStateSetter && state !== "error") {
            this.buttonStateSetter(state)
            return
        }

        switch (state) {
            case "loading":
                this.submit.setAttribute("disabled", "disabled")
                break
            case "ready":
                this.submit.removeAttribute("disabled")
                this.submit.innerText = this.submitReadyText
                break
            case "processing":
                this.submit.setAttribute("disabled", "disabled")
                this.submit.innerText = this.submitProcessingText
                break
            case "error":
                this.submit.setAttribute("disabled", "disabled")
                this.submit.innerText = this.submitErrorText
                break
        }
    }

    /**
     * Create subscription
     * @param productId - stripe price_id
     * @param paywallId - paywall user purchased from
     * @param placementId - placement id user purchased from
     * @param customerId - customer id
     * @param paymentMethodId - payment method id
     * @private
     */
    private async createSubscription(
        productId: string, 
        paywallId: string | undefined, 
        placementId: string | undefined, 
        customerId: string, 
        paymentMethodId: string
    ): Promise<void> {
        const amplitudeId = getAmplitudeId();
        
        const payload = {
            product_id: productId,
            paywall_id: paywallId,
            placement_id: placementId,
            user_id: this.user.id,
            customer_id: customerId,
            payment_method_id: paymentMethodId,
            ...this.introOfferParams(),
            metadata: buildStripeMetadata(this.formOptions.stripeMetadata?.subscription, amplitudeId),
        };

        try {
            log('Creating subscription for product:', productId);
            this.subscription = await api.createSubscription(this.provider.id, payload);
    
            if (!this.subscription) {
                logError('Failed to create subscription for product:', productId);
                return;
            }
    
            log('Subscription created', this.subscription);
        } catch (error) {
            if (isUnprocessableEntityError(error)) {
                throw error;
            }
            logError('Network error creating subscription:', error);
            throw new Error('Failed to create subscription due to network error');
        }
    }    

    /**
     * A trial offer carries its own prices: Stripe takes neither trial days nor a coupon next to it
     */
    private introOfferParams(): { trial_offer_id?: string, trial_period_days?: number, discount_id?: string } {
        const options = this.subscriptionOptions;
        if (options?.trialOfferId) {
            return { trial_offer_id: options.trialOfferId };
        }
        return {
            ...(options?.trialDays && { trial_period_days: options.trialDays }),
            ...(options?.couponId && { discount_id: options.couponId }),
        };
    }

    private syncStripeClientSecretToBundle(): void {
        if (!this.productBundle || !this.customer?.client_secret) {
            return;
        }

        const stripeProduct = this.productBundle.products.find(product => product.kind === "stripe");
        if (stripeProduct) {
            stripeProduct.client_secret = this.customer.client_secret;
        }
    }

    private async createCustomer(options: PaymentProviderFormOptions): Promise<void> {
        if (options.applePay) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        
        // Check if we already have a customer (from constructor or previous call)
        if (this.customer) {
            log("Reusing existing customer", this.customer.id);
            this.syncStripeClientSecretToBundle();
            return;
        }

        // Check if FormBuilder has a shared customer we can use
        const sharedCustomer = this.formBuilder.getSharedCustomer();
        if (sharedCustomer) {
            log("Using shared customer from FormBuilder", sharedCustomer.id);
            this.customer = sharedCustomer;
            this.syncStripeClientSecretToBundle();
            return;
        }

        // Check if another form is already creating a customer
        const pendingCreation = this.formBuilder.getPendingCustomer();
        if (pendingCreation) {
            log("Waiting for pending customer creation to complete...");
            this.customer = await pendingCreation;
            if (this.customer) {
                log("Using customer from pending creation", this.customer.id);
                this.syncStripeClientSecretToBundle();
                return;
            }
        }

        // No existing customer and no ongoing creation, create a new one
        
        const paymentMethods = options.stripePaymentMethods?.length 
            ? options.stripePaymentMethods 
            : [];

        log("Creating new customer for user", this.user.id);
        const amplitudeId = getAmplitudeId();
        
        const customerData: any = {
            user_id: this.user.id,
            metadata: buildStripeMetadata(options.stripeMetadata?.customer, amplitudeId),
        };
        
        // Only include payment_methods if Apple Pay is not enabled
        if (!options.applePay) {
            customerData.payment_methods = paymentMethods;
        }
        
        // Create the promise and store it in FormBuilder before starting the API call
        const creationPromise = api.createCustomer(this.provider.id, customerData);
        this.formBuilder.setPendingCustomer(creationPromise);

        try {
            this.customer = await creationPromise;
        } catch (error) {
            // Do not leave a rejected promise behind: the next form would reuse it.
            if (this.formBuilder.getPendingCustomer() === creationPromise) {
                this.formBuilder.setPendingCustomer(null);
            }
            throw error;
        }

        if (!this.customer) {
            logError('Failed to create customer for user', this.user.id);
            return;
        }

        log('Customer created', this.customer);
        
        // Save the customer to FormBuilder so other forms can reuse it
        // This also clears the pending promise
        this.formBuilder.setSharedCustomer(this.customer);
        this.syncStripeClientSecretToBundle();
    }

    private forgetStripeCustomer(): void {
        this.customer = null;
        this.subscription = null;
        this.formBuilder.clearSharedCustomer();
        log("Forgot Stripe customer for provider", this.provider.id);
    }

    private async reloadStripe(): Promise<boolean> {
        if (!this.provider.token) {
            logError("Missing Stripe provider token after account switch", true);
            return false;
        }

        this.stripe = await loadStripe(this.provider.token, {stripeAccount: this.provider.identifier, apiVersion: STRIPE_API_VERSION});
        return this.stripe !== null;
    }

    /**
     * After POST /subscriptions returns 422, drop the customer created on the
     * wrong Stripe account and re-initialize checkout on a different account.
     * Does not replay the failed subscription request: the payment method is
     * bound to the original account, so the customer must authorize again.
     * @returns "recovered" when checkout is ready on the fallback account,
     *   "stopped" when checkout was stopped and the error is already shown,
     *   "failed" when the caller should show its own error
     */
    private async recoverFromUnprocessableSubscription(): Promise<"recovered" | "stopped" | "failed"> {
        try {
            const nextProvider = this.formBuilder.switchToFallbackProvider();
            if (!nextProvider) {
                logError("Subscription 422: no alternative Stripe account to switch to", true);
                return "failed";
            }

            log("Subscription 422: switching Stripe account", this.provider.id, "->", nextProvider.id, nextProvider.identifier);

            this.forgetStripeCustomer();
            this.provider = nextProvider;

            const loaded = await this.reloadStripe();
            if (!loaded) {
                return "failed";
            }

            await this.createCustomer(this.formOptions);
            if (!this.customer) {
                logError("Failed to create customer on fallback Stripe account", true);
                return "failed";
            }

            this.cleanupFormListeners();

            if (this.formOptions.applePay) {
                this.initializeApplePay(this.formOptions);
            } else {
                this.initStripe(this.formOptions);
                await this.setupForm(this.formOptions);
            }

            if (this.buttonStateSetter) {
                this.buttonStateSetter("ready");
            } else if (this.submit) {
                this.setButtonState("ready");
            }

            return "recovered";
        } catch (error) {
            if (isConfigurationError(error)) {
                this.stopCheckoutOnConfigurationError(error, "customer");
                return "stopped";
            }
            logError("Failed to recover from unprocessable subscription:", error, true);
            return "failed";
        }
    }

    /**
     * The backend rejected stripeMetadata (422 invalid_metadata) or the trial offer
     * (422 invalid_trial_offer). Another Stripe account would reject it too, so stop
     * checkout instead of switching accounts: give the reason to the integrator and a
     * neutral message to the buyer.
     */
    private stopCheckoutOnConfigurationError(error: HttpError, request: "customer" | "subscription"): void {
        const message = configurationErrorMessage(error);
        const code = configurationErrorCode(error);
        const source = code === INVALID_TRIAL_OFFER_CODE
            ? "introductory_offer.stripe_trial_offer_id"
            : `stripeMetadata.${request}`;

        console.error(`[Apphud] ${source} was rejected by the server: ${message}`);
        logError(`Invalid ${source}:`, message, true);

        this.displayError(INVALID_METADATA_BUYER_MESSAGE);
        // After the message: displayError and the button reset do nothing from now on.
        this.checkoutStopped = true;

        if (this.buttonStateSetter) {
            this.buttonStateSetter("error");
        } else if (this.submit) {
            this.setButtonState("error");
        }

        this.formBuilder.emit("payment_failure", {
            paymentProvider: "stripe",
            event: { error, code, message }
        });
    }
    
    /**
     * Initialize Apple Pay
     * @private
     * @param options - Payment form options
     */
    private initializeApplePay(options?: PaymentProviderFormOptions): void {
        if (!this.setupApplePayPaymentRequest(options)) {
            // No price for the sheet: Apple Pay is unavailable, so Hide If Unavailable / onApplePayUnavailable
            // can show card checkout. A tap on a button still on the page explains it.
            this.bindApplePayButton(options ?? {})
            this.applyApplePayAvailability(false)
            return
        }

        this.applePayStatus = "checking"
        this.emitApplePayStatus("checking", isApplePayDeviceSupported())
        this.stripeCanMakePayment = null
        this.bindApplePayButton(options ?? {})

        // Stripe rejects show() unless canMakePayment() has already run.
        // False means this page cannot open Apple Pay — emit unsupported so
        // Hide If Unavailable / Unavailable can show card checkout.
        this.canMakePaymentPromise = this.paymentRequest!.canMakePayment()
            .then((result) => {
                const canPay = !!(result && result.applePay)
                if (this.isActive) {
                    this.applyApplePayAvailability(canPay)
                }
                return canPay
            })
            .catch(() => {
                if (this.isActive) {
                    this.applyApplePayAvailability(false)
                }
                return false
            })
    }

    /**
     * The trial offer's price from the bundle's "new-price" macro, in minor units
     */
    private trialOfferPriceFromBundle(): number | undefined {
        const properties = this.productBundle?.properties;
        const priceString = properties ? getValueByPath(properties, "new-price") : null;
        if (!priceString) {
            return undefined;
        }
        const numericValue = parseFloat(priceString.replace(/[^0-9.]/g, ''));
        return isNaN(numericValue) ? undefined : Math.round(numericValue * 100);
    }

    private setupApplePayPaymentRequest(options?: PaymentProviderFormOptions): boolean {
        if (!this.stripe) {
            logError('Failed to initialize Apple Pay: Stripe not initialized', true);
            return false;
        }

        if (!this.productBundle) {
            logError('Failed to initialize Apple Pay: Product bundle is missing', true);
            return false;
        }
        
        // Get product price info from bundle
        let amount = 0;
        let currency = 'usd';
        let productName = 'Subscription';
        let originalAmount = 0;
        // With a trial offer the regular price is only the "after the offer" line: the sheet can go without it
        let hasRegularPrice = !!options?.applePayConfig?.staticPrice;
        
        // Check if static price is provided in options
        if (options?.applePayConfig?.staticPrice) {
            const staticPrice = options.applePayConfig.staticPrice;
            
            currency = staticPrice.currency || 'usd';
            amount = staticPrice.amount || 0;
        }
        
        // A trial offer charges its own price today, then the price it moves to
        const trialOfferId = this.subscriptionOptions?.trialOfferId;

        // Get price from bundle if not using static price
        if (!options?.applePayConfig?.staticPrice && this.productBundle.properties) {
            // The regular price: the developer's macro, else the first price macro the bundle has.
            // "full-price" is always the regular price; "new-price" is the regular price without an introductory
            // offer and what the offer charges with one ("old-price", a struck price, is never used).
            const freeTrial = !trialOfferId && (this.subscriptionOptions?.trialDays ?? 0) > 0;
            const priceMacros = options?.applePayConfig?.priceMacro
                ? [options.applePayConfig.priceMacro]
                : trialOfferId
                    ? ["full-price"]
                    : freeTrial
                        ? ["full-price", "new-price"]
                        : ["new-price", "full-price"];
            const properties = this.productBundle.properties;
            const priceMacro = priceMacros.find(macro => getValueByPath(properties, macro));
            const priceString = priceMacro ? getValueByPath(properties, priceMacro) : null;
            
            if (priceMacro && priceString) {
                // Extract numeric value from price string
                const numericValue = parseFloat(priceString.replace(/[^0-9.]/g, ''));
                if (!isNaN(numericValue)) {
                    // Convert to cents for Stripe
                    amount = Math.round(numericValue * 100);
                } else {
                    logError(`Failed to parse price from macro ${priceMacro}: ${priceString}`, true);
                    return false;
                }
                
                // Extract currency from price string
                currency = extractCurrencyFromPrice(priceString, 'usd');
                hasRegularPrice = true;
            } else if (trialOfferId) {
                log(`No price found for macro ${priceMacros.join(", ")}: Apple Pay shows the trial offer's price only`);
            } else {
                logError(`No price found for macro ${priceMacros.join(", ")} in bundle properties`, true);
                return false;
            }
        }

        originalAmount = amount;
        
        // Get product name based on product configuration
        if (options?.applePayConfig?.productLabel) {
            // Direct product label has highest priority
            productName = options.applePayConfig.productLabel;
        } else if (options?.applePayConfig?.productMacro && this.productBundle.properties) {
            // Get product name from the specified macro if available
            const productValue = getValueByPath(this.productBundle.properties, options.applePayConfig.productMacro);
            if (productValue) {
                productName = productValue;
            }
        } else if (this.productBundle.name) {
            // Fallback to bundle name if available
            productName = this.productBundle.name;
        }
        
        // The trial offer's own price, due today: the developer's, else the "new-price" macro
        let trialOfferAmount: number | undefined;
        if (trialOfferId) {
            trialOfferAmount = options?.applePayConfig?.trialOfferPrice?.amount ?? this.trialOfferPriceFromBundle();
            if (trialOfferAmount === undefined) {
                logError('Failed to initialize Apple Pay: no trial offer price (applePayConfig.trialOfferPrice or the "new-price" macro)', true);
                return false;
            }
            if (!hasRegularPrice) {
                // Without the regular price the currency comes from the offer's price
                const offerPriceString = this.productBundle.properties
                    ? getValueByPath(this.productBundle.properties, "new-price")
                    : null;
                if (!offerPriceString) {
                    logError('Failed to initialize Apple Pay: no currency for the trial offer price (the "full-price" or "new-price" macro, or applePayConfig.staticPrice)', true);
                    return false;
                }
                currency = extractCurrencyFromPrice(offerPriceString, 'usd');
            }
        }

        // Define payment request for Apple Pay
        const hasFreeTrial = !trialOfferId && (this.subscriptionOptions?.trialDays ?? 0) > 0;
        const hasTrialOffer = trialOfferAmount !== undefined;
        const totalAmount = hasFreeTrial ? 0 : (hasTrialOffer ? trialOfferAmount as number : amount);
        const totalLabel = hasFreeTrial || hasTrialOffer ? "Due today" : productName;
        let displayItems: { label: string, amount: number }[] | undefined;
        if (hasFreeTrial) {
            displayItems = [{ label: `${productName} (after trial)`, amount: originalAmount }];
        } else if (hasTrialOffer && hasRegularPrice) {
            displayItems = [{ label: `${productName} (after the introductory offer)`, amount: originalAmount }];
        }

        this.paymentRequest = this.stripe.paymentRequest({
            country: 'US',
            currency: currency,
            displayItems,
            total: {
                label: totalLabel,
                amount: totalAmount,
            },
            requestPayerName: options?.applePayConfig?.requestPayerName || false,
            requestPayerEmail: options?.applePayConfig?.requestPayerEmail || false,
            requestPayerPhone: options?.applePayConfig?.requestPayerPhone || false,
        });

        log("Setting up Apple Pay payment request");
        
        // Handle payment method selection with Apple Pay
        this.paymentRequest.on('paymentmethod', async (event: any) => {
            try {
                // Defensive: if this form has been cancelled (e.g. product switched
                // between sheet show and authorize), don't create a subscription
                // for the previous product.
                if (!this.isActive) {
                    event.complete('fail');
                    log('Apple Pay paymentmethod ignored: form was cancelled');
                    return;
                }

                // The sheet was opened before stripeMetadata was rejected:
                // the error is already shown and reported.
                if (this.checkoutStopped) {
                    event.complete('fail');
                    log('Apple Pay paymentmethod ignored: checkout stopped on invalid metadata');
                    return;
                }

                if (!this.customer) {
                    const error = new Error('Customer not initialized');
                    logError('Apple Pay - Customer not initialized', error, true);
                    throw error;
                }
                
                // Create subscription with the payment method from Apple Pay
                await this.createSubscription(
                    this.currentProductId!,
                    this.currentPaywallId,
                    this.currentPlacementId,
                    this.customer.id,
                    event.paymentMethod.id
                );
                
                if (!this.subscription) {
                    const error = new Error('Failed to create subscription');
                    logError('🍎 Apple Pay [ERROR] - Failed to create subscription', error);
                    event.complete('fail');
                    this.displayError('Failed to create subscription');
                    
                    // Reset button state on failure
                    if (this.buttonStateSetter) {
                        this.buttonStateSetter("error");
                        // Return to ready state after a short delay (not once checkout is stopped)
                        this.resetApplePayButtonState(1500);
                    }
                    return;
                }
                
                // Handle 3DS if needed
                if (this.subscription.client_secret) {
                    const { error: confirmError } = await this.stripe!.confirmCardPayment(
                        this.subscription.client_secret,
                        { payment_method: event.paymentMethod.id },
                        { handleActions: false }
                    );
                    
                    if (confirmError) {
                        logError('Apple Pay - 3DS verification failed:', confirmError, true);
                        event.complete('fail');
                        this.displayError(confirmError.message || 'Payment confirmation failed');
                        
                        // Reset button state on 3DS verification failure
                        if (this.buttonStateSetter) {
                            this.buttonStateSetter("error");
                            // Return to ready state after a short delay (not once checkout is stopped)
                            this.resetApplePayButtonState(1500);
                        }
                        
                        this.formBuilder.emit("payment_failure", {
                            paymentProvider: "stripe",
                            event: { error: confirmError }
                        });
                        return;
                    }
                }
                
                event.complete('success');
                
                // Handle successful payment
                this.handleSuccessfulPayment(options);
                
            } catch (error) {
                event.complete('fail');

                if (isConfigurationError(error)) {
                    this.stopCheckoutOnConfigurationError(error, "subscription");
                    return;
                }

                if (isUnprocessableEntityError(error)) {
                    logError("Apple Pay - Subscription 422, switching Stripe account:", error.message, true);
                    const recovery = await this.recoverFromUnprocessableSubscription();
                    if (recovery === "recovered") {
                        log("Apple Pay ready on fallback Stripe account. Customer must authorize again.");
                        return;
                    }
                    if (recovery === "stopped") {
                        return;
                    }
                }

                logError("Apple Pay - Payment processing error:", error, true);
                this.displayError((error as Error).message || 'Payment failed');
                
                // Reset button state on error
                if (this.buttonStateSetter) {
                    this.buttonStateSetter("error");
                    // Return to ready state after a short delay (not once checkout is stopped)
                    this.resetApplePayButtonState(1500);
                }
                
                this.formBuilder.emit("payment_failure", {
                    paymentProvider: "stripe",
                    event: { error }
                });
            }
        });

        // Handle cancellation of Apple Pay sheet
        this.paymentRequest.on('cancel', () => {
            this.resetApplePayButtonState()
        });

        return true
    }

    /**
     * Initialize Stripe elements
     * @private
     * @param options - Payment form options including Stripe UI customization
     */
    private initStripe(options?: PaymentProviderFormOptions): void {
        if (!this.stripe) {
            logError('Failed to initialize Stripe', true)
            this.displayError('Failed to initialize payment form. Please try again.')
            this.setButtonState("error")
            return
        }

        if (!this.customer) {
            logError('Failed to initialize Stripe, customer not initialized', true)
            this.displayError('Failed to initialize payment form. Please try again.')
            this.setButtonState("error")
            return
        }

        const stripeAppearance = options?.stripeAppearance && {
            theme: options.stripeAppearance.theme,
            variables: options.stripeAppearance.variables,
            rules: options.stripeAppearance.rules,
            disableAnimations: options.stripeAppearance.disableAnimations,
            labels: options.stripeAppearance.labels,
        }

        // Define elements options
        const elementsOptions: StripeElementsOptions = {
            clientSecret: this.customer.client_secret,
            appearance: stripeAppearance,
            loader: "always"
        }

        this.elements = this.stripe.elements(elementsOptions)

        // On the Kit 2.0, Apple Pay was enabled through showApplePayInPaymentElement option.
        const isLegacyApplePayEnabled = options?.applePayConfig?.showApplePayInPaymentElement
        // On the Kit 3.0, Apple Pay is enabled through stripePaymentWallets
        const isLinkEnabled = options?.stripePaymentWallets?.includes("link");
        const isGooglePayEnabled = options?.stripePaymentWallets?.includes("google_pay");
        const isApplePayEnabled = options?.stripePaymentWallets?.includes("apple_pay") || isLegacyApplePayEnabled;

    

        // Create payment element options
        const paymentElementOptions: StripePaymentElementOptions = {
            layout: options?.stripeAppearance?.layout,
            fields: {
                billingDetails: options?.stripePaymentFields,
            },
            wallets: {
                applePay: isApplePayEnabled ? "auto" : "never",
                googlePay: isGooglePayEnabled ? "auto" : "never",
                link: isLinkEnabled ? "auto" : "never",
            }
        };
        
        // Set terms to 'never' if hideTerms is true
        if (options?.hideTerms) {
            paymentElementOptions.terms = {
                applePay: 'never',
                auBecsDebit: 'never',
                bancontact: 'never',
                card: 'never',
                cashapp: 'never',
                googlePay: 'never',
                ideal: 'never',
                paypal: 'never',
                sepaDebit: 'never',
                sofort: 'never',
                usBankAccount: 'never'
            };
        }

        // Create and mount the Payment Element
        const paymentElement = this.elements.create('payment', paymentElementOptions);
        
        const paymentElementContainer = document.getElementById(this.elementIDs.payment);
        if (paymentElementContainer) {
            paymentElementContainer.innerHTML = '<div class="stripe-element-container"></div>';
            paymentElement.mount(`#${this.elementIDs.payment} .stripe-element-container`);
        }

        this.paymentElement = paymentElement;

        // Event listener for ready state
        paymentElement.on('ready', (e) => {
            this.setButtonState("ready")
            this.formBuilder.emit("payment_form_ready", { paymentProvider: "stripe", event: e })
        });

        // Event listener for change events
        paymentElement.on('change', (event: StripePaymentElementChangeEvent) => {
            const displayError = document.querySelector(`#${this.elementIDs.error}`)
            // Keep the invalid-metadata message while the buyer edits the card.
            if (displayError && !this.checkoutStopped) {
                // Clear any previous error messages when the form is valid
                if (event.complete) {
                    displayError.textContent = "";
                }
            }
        });

        // Add a separate error event listener for loader errors
        paymentElement.on('loaderror', (event) => {
            if (event.error) {
                logError("Failed to load payment form", event.error, true)
                this.displayError("Failed to load payment form");
                this.setButtonState("error")
            }
        });
    }

    /**
     * Find form element on page and set handler for submit action
     * @param options - success url / failure url
     * @private
     */
    private async setupForm(options?: PaymentProviderFormOptions): Promise<void> {
        if (!this.isActive) return; // Don't attach listeners if form was cancelled
        
        this.cleanupFormListeners();
        
        const form = document.querySelector(`#${this.elementIDs.form}`)

        if (!form) {
            logError("Payment form: no form provided", true)
            return
        }
        
        this.formElement = form as HTMLElement;
        
        this.submitHandler = async (event) => {
            event.preventDefault()

            if (this.checkoutStopped) {
                return
            }

            this.setButtonState("processing")

            const submitTimeout = window.setTimeout(() => {
                if (!this.isActive) {
                    return
                }
                this.setButtonState("ready")
                this.displayError("Payment is taking too long. Please try again.")
            }, StripeForm.STRIPE_SUBMIT_TIMEOUT_MS)

            const clearSubmitTimeout = () => window.clearTimeout(submitTimeout)
            
        
            if (!this.stripe) {
                logError("Stripe not initialized", true)
                this.displayError('Failed to initialize payment form. Please try again.')
                clearSubmitTimeout()
                this.setButtonState("ready")
                return
            }else if (!this.elements) {
                logError("Elements not initialized", true)
                this.displayError('Failed to initialize payment form. Please try again.')
                clearSubmitTimeout()
                this.setButtonState("ready")
                return
            }else{ 
                this.formBuilder.emit("payment_initiated", {
                    paymentProvider: "stripe",
                }) 
            }

            

            // Card and Payment Element wallets (Google Pay, Link, Apple Pay)
            // all start the payment here.
            this.reportCheckoutInitiated()

            // Step 1: Confirm SetupIntent
            const { error: setupError, setupIntent } = await this.stripe.confirmSetup({
                elements: this.elements,
                confirmParams: {
                    return_url: this.ensureHttpsUrl(options?.successUrl || window.location.href),
                },
                redirect: 'if_required'
            });

            if (setupError) {
                logError("Failed to confirm setup", setupError, true)
                clearSubmitTimeout()
                this.setButtonState("ready")
                this.displayError("Failed to process payment. Please try again.")
                
                this.formBuilder.emit("payment_failure", {
                    paymentProvider: "stripe",
                    event: { error: setupError }
                })
                return
            }

            // Step 2: Create subscription using the payment method
            try {
               
    
                const paymentMethodId = setupIntent.payment_method as string;
                await this.createSubscription(
                    this.currentProductId!, 
                    this.currentPaywallId, 
                    this.currentPlacementId, 
                    this.customer!.id, 
                    paymentMethodId
                );
            } catch (error) {
                if (isConfigurationError(error)) {
                    clearSubmitTimeout()
                    this.stopCheckoutOnConfigurationError(error, "subscription")
                    return
                }

                if (isUnprocessableEntityError(error)) {
                    logError("Subscription 422, switching Stripe account:", error.message)
                    const recovery = await this.recoverFromUnprocessableSubscription();
                    if (recovery === "recovered") {
                        clearSubmitTimeout()
                        this.displayError("Please try again.")
                        this.setButtonState("ready")
                        return
                    }
                    if (recovery === "stopped") {
                        clearSubmitTimeout()
                        return
                    }
                }

                logError("Subscription creation failed:", error)
                clearSubmitTimeout()
                this.setButtonState("error")
                this.displayError("Failed to create subscription. Please try again.")

                this.formBuilder.emit("payment_failure", {
                    paymentProvider: "stripe",
                    event: { error }
                })
                return
            }

            if (!this.subscription) {
                logError("Failed to create subscription")
                clearSubmitTimeout()
                this.setButtonState("error")
                this.displayError("Failed to create subscription. Please try again.")
                
                this.formBuilder.emit("payment_failure", {
                    paymentProvider: "stripe",
                    event: { error: new Error("Failed to create subscription") }
                })
                return
            }

            // Step 3: Confirm payment if needed (subscription returned client_secret)
            if (this.subscription.client_secret) {
                const { error: confirmError } = await this.stripe.confirmCardPayment(
                    this.subscription.client_secret
                );
                
                if (confirmError) {
                    logError("Failed to confirm card payment", confirmError, true)
                    clearSubmitTimeout()
                    this.setButtonState("error")
                    this.displayError("Failed to confirm payment. Please try again.")
                    
                    this.formBuilder.emit("payment_failure", {
                        paymentProvider: "stripe",
                        event: { error: confirmError }
                    })
                    return
                }
            }

            clearSubmitTimeout()
            // Handle successful payment
            this.handleSuccessfulPayment(options);
        };
        
        this.formElement.addEventListener('submit', this.submitHandler);
    }
    
    /**
     * Handle successful payment
     * @param options - success url / failure url
     * @private
     */
    private handleSuccessfulPayment(options?: PaymentProviderFormOptions): void {
        // Emit success event
        this.formBuilder.emit("payment_success", {
            paymentProvider: "stripe",
        });

        // Handle successful subscription
        const deepLink = this.subscription?.deep_link;
        if (deepLink) {
            setCookie(DeepLinkURL, deepLink, SelectedProductDuration);
        }
            
        setCookie(PaymentProviderKey, "stripe", SelectedProductDuration);
        
        // Track Facebook Pixel event
        if (this.subscription) {
            trackFacebookPurchaseEvent(this.subscription);
        }
            
        setTimeout(() => {
            if (options?.onSuccess) {
                options.onSuccess()
            } else if (options?.successUrl && options.successUrl !== 'undefined') {
                document.location.href = options.successUrl;
            } else {
                document.location.href = config.baseSuccessURL + '/' + deepLink;
            }
        }, config.redirectDelay);
    }

    /**
     * Clean up form event listeners to prevent duplicates
     */
    public cleanupFormListeners(): void {
        // Clean up form submit handler
        if (this.formElement && this.submitHandler) {
            this.formElement.removeEventListener('submit', this.submitHandler);
            this.submitHandler = null;
        }
        
        // Clean up Apple Pay button handler
        if (this.applePayButton && this.applePayButtonHandler) {
            this.applePayButton.removeEventListener('click', this.applePayButtonHandler);
            this.applePayButtonHandler = null;
            this.applePayButton = null;
        }
    }

    // Add this helper method to ensure the URL has a scheme
    private ensureHttpsUrl(url: string): string {
        if (!/^https?:\/\//i.test(url)) {
            return `https://${url}`;
        }
        return url;
    }
}

export default StripeForm