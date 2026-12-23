import {deleteCookie, getCookie, setCookie} from '../cookies';
import {config} from './config/config';
import api from "./api";
import u, {canStringify, log, logError, generateSHA256, getAmplitudeId, buildStripeMetadata, setFacebookExternalId, clearFacebookExternalId} from "../utils";
import {
    VariableDataAttribute,
    DeepLinkURL,
    EventsKey,
    SelectedProductDuration,
    StartAppVersionKey,
    UserCookieDuration,
    ProductionUserIdKey,
    DebugUserIdKey,
    ProductionDeviceIdKey,
    DebugDeviceIdKey,
    SelectedBundleIndex,
    UpsellButtonAttribute,
    PaymentProviderKey
} from './config/constants';
import {
    Apphud, AttributionData,
    Config,
    CustomerData,
    Error,
    EventData,
    Events,
    ApphudFunc,
    ApphudHash,
    LifecycleEventCallback,
    LifecycleEventName,
    LifecycleEvents,
    PaymentProvider,
    PaymentProviderFormOptions,
    Paywall,
    Placement,
    Product,
    User,
    PaymentProviderKind,
    ProductBundle,
    UpsellSubscriptionOptions,
    CustomerSetup,
    Subscription,
} from '../types'
import { configurationErrorMessage, isConfigurationError, isUnprocessableEntityError } from "./api/httpError";

import UserAgent from 'ua-parser-js'
import FormBuilder from "./paymentForms/formBuilder";
import UpsellBuilder from "./upsell/upsellBuilder";

/**
 * The main interface for the Apphud SDK. This should be initialized
 * immediately when your app starts. Ensure that only a single instance
 * of ApphudSDK is created at any given time!
 * @public
 */
export default class ApphudSDK implements Apphud {
    public placements: Placement[] = []
    public user: User | undefined = undefined
    public currentPaymentProviders: Map<PaymentProviderKind, PaymentProvider> = new Map()
    private _currentProducts: Map<PaymentProviderKind, Product> = new Map()
    private _currentPlacement: Placement | undefined = undefined
    private _currentPaywall: Paywall | undefined = undefined
    private _currentBundle: ProductBundle | undefined = undefined
    private _currentCustomer: CustomerSetup | undefined = undefined
    private userID: string | undefined = undefined
    // Stays the same when updateUserID() changes the user ID, so the backend finds
    // the same customer by device_id and renames it. Older SDK versions sent
    // device_id = user_id, so for existing visitors it starts as the user ID.
    private deviceID: string | undefined = undefined
    private hashedUserID: string | undefined = undefined
    private isReady: boolean = false
    private queue: ApphudFunc[] = []
    private events: LifecycleEvents = {}
    private eventQueue: EventData[] = []
    private isInitialized: boolean = false;
    private isPaywallShown: boolean = false;
    private reportedPlacementErrors: Set<string> = new Set();
    private isUpsellPaywallShown: boolean = false;
    // Paywalls that already tracked paywall_checkout_initiated on this page,
    // keyed by placement and paywall. Retries do not track it again.
    private checkoutInitiatedKeys: Set<string> = new Set();
    private formBuilders: Map<string, FormBuilder> = new Map();
    // Payment provider accounts that rejected a subscription in this session.
    // Kept on the SDK so that a new form or a plan change does not send the
    // customer back to an account that is already known to fail.
    private failedProviderIds: Set<string> = new Set();
    private applePayStatus: {
        status: "checking" | "unsupported" | "ready"
        deviceSupported: boolean
    } = {
        status: "checking",
        deviceSupported: false,
    };
    // private params = new URLSearchParams(window.location.search);

    constructor() {}

    private checkInitialization(): void {
        if (!this.isInitialized) {
            logError("Apphud SDK not initialized", true);
        }
    }

    /**
     * Initialized SDK
     * @param options
     */
    public async init(options: Config): Promise<void> {
        log('Starting Apphud SDK', options)

        const placeholderKeys = [
            "your_api_key",
            "your_api_key_here",
            "YOUR-APPHUD-FLOW-KEY"
        ];

        if (placeholderKeys.includes(options.apiKey)) {
            logError("You did not provide API Key for Web SDK. Check script tags inside body tag. Learn more: https://docs.apphud.com/docs/flow-builder", true);
            return;
        }

        for (const key in options) {
            if (Object.prototype.hasOwnProperty.call(options, key)) {
                (config as any)[key] = options[key as keyof Config];
            }
        }
        config.headers = api.baseHeaders()

        const sdkVersion = window.ApphudSDKVersion || "unknown";
        window.console.log(`Successfully started Apphud JS SDK (${sdkVersion})`);

        // push events from queue
        try {
            this.eventQueue = JSON.parse(getCookie(EventsKey) || "[]");

            for (let i = 0; i < this.eventQueue.length; i++) {
                this.trackEvent(this.eventQueue[i])
            }
        } catch (e: any) {
            logError(e as Error);
        }

        this.isInitialized = true;

        const cookieKey = this.userIdCookieKey();
        const userIDFromCookie = getCookie(cookieKey) || undefined;
        this.userID = userIDFromCookie;

        let userIDFromURL: string | undefined = undefined;

        if (!this.userID) {
            // Try to get user ID from URL parameters
            userIDFromURL = u.getUrlParameter('user_id') || u.getUrlParameter('userId') || undefined;
            this.userID = userIDFromURL;
        }

        if (!this.userID) {
            this.userID = u.generateId();

            if (!config.disableCookies) {
                if (!getCookie(StartAppVersionKey)) {
                    setCookie(StartAppVersionKey, config.websiteVersion, UserCookieDuration); // 2 years
                }

                setCookie(cookieKey, this.userID, UserCookieDuration);
            }
        } else if (this.userID && !getCookie(cookieKey) && !config.disableCookies) {
            // If we got userID from URL params, save it to cookie for future use
            setCookie(cookieKey, this.userID, UserCookieDuration);
        }

        // The device ID cookie is used only together with the user ID cookie. Without the
        // user ID cookie the visitor is new, so the device ID is new too. A visitor from an
        // older SDK version has no device ID cookie: device_id = user_id, as before.
        // A user ID from the URL is a known user (e.g. the app opened the page), so the device ID
        // differs from it: updateUserID() then does not rename that user's customer.
        if (userIDFromCookie) {
            this.deviceID = getCookie(this.deviceIdCookieKey()) || this.userID;
        } else if (userIDFromURL) {
            this.deviceID = u.generateId();
        } else {
            this.deviceID = this.userID;
        }
        this.saveDeviceID();

        this.hashedUserID = await generateSHA256(this.userID);

        if (this.shouldSetFacebookExternalId()) {
            setFacebookExternalId(this.hashedUserID);
        }

        // Left by older SDK versions, which sent external_id in a custom event once per 2 years
        if (getCookie('apphud_fb_external_id_sent')) {
            deleteCookie('apphud_fb_external_id_sent');
        }

        u.documentReady(async (): Promise<void> => {
            await this.initializeApp(true, true)
        });
    };

    /**
     * Track event
     * @param eventName - event name
     * @param callback - callback function
     * @returns Function to unsubscribe from the event
     */
    public on(eventName: LifecycleEventName, callback: LifecycleEventCallback): () => void {
        this.checkInitialization();

        if (!this.events[eventName]) {
            this.events[eventName] = [];
        }

        this.events[eventName].push(callback);

        // Return unsubscribe function
        return () => {
            if (this.events[eventName]) {
                this.events[eventName] = this.events[eventName].filter(cb => cb !== callback);

                // Clean up empty event arrays
                if (this.events[eventName].length === 0) {
                    delete this.events[eventName];
                }
            }
        };
    }

    private emit(eventName: LifecycleEventName, event: any): void {
        if (this.events[eventName]) {
            this.events[eventName].forEach(callback => callback(event));
        }
    }

    /**
     * Get saved deeplink after subscription created
     */
    public getDeepLink(): string | null {
        this.checkInitialization();

        return getCookie(DeepLinkURL)
    }

    /**
     * Get current User ID. Prefers the in-memory value set during init,
     * then falls back to the environment cookie.
     */
    public getUserID(): string | undefined {
        this.checkInitialization();

        if (this.userID) {
            return this.userID;
        }

        return getCookie(this.userIdCookieKey()) || undefined;
    }

    /**
     * Change the user ID of the current visitor, e.g. after login. Same as updateUserID in the mobile SDKs.
     *
     * The SDK keeps the device ID and registers the customer with the new user ID. If no customer has
     * that user ID yet, the backend renames the current one, so attribution, email and purchases stay on it.
     * If the visitor already has a user ID from an earlier updateUserID() call (another account logs in
     * in the same browser), the SDK starts a new device ID instead, so the other account's customer is
     * not renamed.
     *
     * Runs after the SDK registered the visitor. Await it before other SDK calls (paymentForm, setEmail,
     * track): calls made while the request is in flight are not guaranteed to wait for it. The promise
     * does not reject: if the request fails, the new user ID is saved anyway and the SDK sends it with
     * the next registration.
     * @param userId - new user ID, e.g. your own user ID from login
     */
    public updateUserID(userId: string): Promise<void> {
        this.checkInitialization();

        const newUserID = typeof userId === "string" ? userId.trim() : "";

        if (!newUserID) {
            logError("updateUserID: user ID must be a non-empty string", true);
            return Promise.resolve();
        }

        return new Promise<void>((resolve) => {
            this.ready(async (): Promise<void> => {
                if (newUserID === this.userID) {
                    resolve();
                    return;
                }

                // stay not ready until the customer is saved, so calls queued behind this one wait for it
                this.isReady = false;

                try {
                    await this.applyUserID(newUserID);
                } catch (e: any) {
                    logError(e as Error);
                } finally {
                    this.setReady();
                    resolve();
                }
            });
        });
    }

    private async applyUserID(newUserID: string): Promise<void> {
        const previousUserID = this.userID;
        const previousCustomerID = this.user?.id;
        const anotherAccount = this.isIdentified();

        log("updateUserID", previousUserID, "->", newUserID, anotherAccount ? "(new device)" : "(rename)");

        if (anotherAccount) {
            this.deviceID = u.generateId();
            this.saveDeviceID();
        }

        this.userID = newUserID;

        if (!config.disableCookies) {
            setCookie(this.userIdCookieKey(), newUserID, UserCookieDuration);
        }

        if (!anotherAccount) {
            // Queued events of the previous user ID would reach the backend after the rename,
            // when no customer has that user ID any more
            this.retagQueuedEvents(previousUserID);
        }

        this.hashedUserID = await generateSHA256(newUserID);

        // The Meta pixel takes external_id once per page load: if it already has one, this does nothing,
        // and the next page load sets sha256(new user ID) from the cookie
        if (this.shouldSetFacebookExternalId()) {
            setFacebookExternalId(this.hashedUserID);
        }

        const user = await this.createUser(null, false);

        if (user) {
            this.user = user;

            if (previousCustomerID && user.id !== previousCustomerID) {
                // Forms keep the customer they were created for; the next paymentForm() call creates new ones
                this.resetCheckoutState();
            }

            this.setPlacementsAndProducts();
            this.setPaymentProvider();
        }
    }

    /**
     * The user ID was set by updateUserID(): it differs from the device ID.
     * @private
     */
    private isIdentified(): boolean {
        return !!this.userID && !!this.deviceID && this.userID !== this.deviceID;
    }

    private shouldSetFacebookExternalId(): boolean {
        if (config.disableFacebookExternalId) return false;
        if (config.facebookExternalIdAfterUpdateUserID) return this.isIdentified();
        return true;
    }

    private userIdCookieKey(): string {
        return config.debug ? DebugUserIdKey : ProductionUserIdKey;
    }

    private deviceIdCookieKey(): string {
        return config.debug ? DebugDeviceIdKey : ProductionDeviceIdKey;
    }

    private saveDeviceID(): void {
        if (!config.disableCookies && this.deviceID) {
            setCookie(this.deviceIdCookieKey(), this.deviceID, UserCookieDuration);
        }
    }

    /**
     * Move queued events of the previous user ID to the current one
     * @private
     */
    private retagQueuedEvents(previousUserID: string | undefined): void {
        if (!previousUserID) return;

        let changed = false;

        this.eventQueue.forEach((event) => {
            if (event.user_id === previousUserID) {
                event.user_id = this.userID;
                event.device_id = this.deviceID;
                changed = true;
            }
        });

        if (changed) {
            this.saveEventQueue();
        }
    }

    /**
     * Forget payment forms and the Stripe customer of the previous Apphud customer
     * @private
     */
    private resetCheckoutState(): void {
        // Mounted forms keep the previous customer: stop them before dropping
        this.formBuilders.forEach((builder) => builder.cleanupAll());
        this.formBuilders.clear();
        this._currentCustomer = undefined;
    }

    /**
     * Last Apple Pay wallet status reported by the payment form.
     */
    public getApplePayStatus(): {
        status: "checking" | "unsupported" | "ready"
        deviceSupported: boolean
    } {
        return { ...this.applePayStatus };
    }

    /**
     * Reset everything. Remove User ID and Device ID from cookies and memory and flush events queue.
     * The next init() starts a new anonymous visitor. A Meta pixel external_id that is already set
     * stays until the page reloads.
     */
    public reset(): boolean {
        this.checkInitialization();

        deleteCookie(ProductionUserIdKey);
        deleteCookie(DebugUserIdKey);
        deleteCookie(ProductionDeviceIdKey);
        deleteCookie(DebugDeviceIdKey);
        deleteCookie(EventsKey);
        // the deep link belongs to the previous visitor's purchase
        deleteCookie(DeepLinkURL);

        this.userID = undefined;
        this.deviceID = undefined;
        this.hashedUserID = undefined;
        this.user = undefined;
        this.eventQueue = [];
        this.resetCheckoutState();
        clearFacebookExternalId();

        // Calls made after reset() wait for the next init() to register the new visitor
        this.isReady = false;
        this.isPaywallShown = false;
        this.isUpsellPaywallShown = false;
        this.checkoutInitiatedKeys.clear();

        return true;
    }

    /**
     * Track event
     * @param name - event name
     * @param properties - event properties
     * @param userProperties - user properties
     * @param refreshPlacements - whether to refresh placements after tracking (default: false)
     */
    public track(
        name: string,
        properties: ApphudHash,
        userProperties: ApphudHash,
        refreshPlacements: boolean = false
    ): boolean {
        this.checkInitialization();

        // generate unique id
        const event: EventData = {
            name: name,
            properties: properties || {},
            user_properties: userProperties || {},
            timestamp: u.timestamp(),
            insert_id: u.generateId()
        };

        log('event', event);

        this.ready((): void => {
            const userId = this.getUserID();
            event.user_id = userId;
            event.device_id = this.deviceID || userId;

            this.eventQueue.push(event);
            this.saveEventQueue();

            // wait in case navigating to reduce duplicate events
            setTimeout((): void => {
                this.trackEvent(event, refreshPlacements);
            }, 1000);
        });

        return true;
    };

    /**
     * Set email to current user
     * @param email - user email
     */
    public async setEmail(email: string): Promise<void> {
        this.checkInitialization();

        // stay not ready until the user is saved: calls made meanwhile (e.g. paymentForm)
        // wait in the queue instead of racing this request; the queue runs on failure too
        try {
            const user = await this.createUser({email: email}, false)

            if (user)
                this.user = user
        } finally {
            this.setReady()
        }
    }

    /**
     * Start SDK. Create user, set placements, paywalls and products to current state. Trigger ready. Operate variables and prices.
     */
    private async initializeApp(initial: boolean = true, refreshPlacements: boolean = false): Promise<void> {
        if (refreshPlacements) {
            try {
                const user = await this.createUser(null, false);

                if (user)
                    this.user = user
            } catch (e: any) {
                // Still become ready below: otherwise queued calls (and awaited updateUserID) wait forever
                logError(e as Error);
            }

            this.setPlacementsAndProducts()
            this.setPaymentProvider()
        }

        this.operateVariables()
        this.operateAttribution()

        this.setReady(initial)
    }

    /**
     * Show payment form with saved product to cookies
     * @param options - form options (optional)
     * @param product - product id - optional
     */
    public paymentForm(options?: PaymentProviderFormOptions, product?: string): void {
        this.checkInitialization();

        this.ready(async (): Promise<void> => {

            const formOptions = options || {};

            // Get the appropriate payment provider
            let targetProvider: PaymentProvider | undefined;
            if (formOptions.paymentProvider) {
                // If specific provider requested, use it
                log("Looking for specified payment provider:", formOptions.paymentProvider);
                targetProvider = this.currentPaymentProviders.get(formOptions.paymentProvider) || this.user?.payment_providers?.find(p => p.kind === formOptions.paymentProvider);
                if (!targetProvider) {
                    const errorMessage = `Payment provider ${formOptions.paymentProvider} requested, but only these found: ${Array.from(this.currentPaymentProviders.keys()).join(', ')}. User has following payment providers: ${this.user?.payment_providers}`;
                    logError(errorMessage, true);
                    // Emit provider not found event
                    this.emit(`${formOptions.paymentProvider}_not_found` as LifecycleEventName, {
                        requestedProvider: formOptions.paymentProvider,
                        availableProviders: Array.from(this.currentPaymentProviders.keys())
                    });
                    return;
                }
            } else {
                // If no provider specified, use first available
                targetProvider = Array.from(this.currentPaymentProviders.values())[0];
                log("Using first available payment provider:", targetProvider?.kind);
            }

            if (!targetProvider) {
                logError("No payment provider available", true);
                return;
            }

            // Get the product for this provider.
            // Kit can call paymentForm before selectPlacementProduct has run;
            // restore a previously saved placement if one exists.
            let targetProduct = this.currentProductForProvider(targetProvider.kind);

            if (!targetProduct) {
                this.ensureCurrentItemsSelected();
                targetProduct = this.currentProductForProvider(targetProvider.kind);
            }

            if (!targetProduct) {
                // Kit can call paymentForm before selectPlacementProduct; a later
                // call initializes the form. Do not report this race to the backend.
                log("Payment form: product is required");
                return;
            }

            if (!this._currentPaywall) {
                logError("Payment form: paywall is required", true);
                return;
            }

            if (!this._currentPlacement) {
                logError("Payment form: placement is required", true);
                return;
            }

            log("Initializing payment form with payment provider:", targetProvider);

            const productId = product || targetProduct.base_plan_id;

            if (!productId) {
                logError("Unable to initialize the payment form because the product is absent.", true);
                return;
            }

            if (!this.user) {
                logError("Payment form: no user", true);
                return;
            }

            // Initialize FormBuilder if it doesn't exist or if provider has changed
            let builder = this.formBuilders.get(targetProvider.id);
            if (!builder) {
                const createdBuilder = new FormBuilder(targetProvider, this.user, {
                    resolveFallbackProvider: (failedProvider) => {
                        const nextProvider = this.switchToFallbackProvider(failedProvider);

                        if (!nextProvider) {
                            return undefined;
                        }

                        for (const [key, value] of this.formBuilders.entries()) {
                            if (value === createdBuilder) {
                                this.formBuilders.delete(key);
                            }
                        }
                        this.formBuilders.set(nextProvider.id, createdBuilder);

                        return nextProvider;
                    },
                    onCheckoutInitiated: (paywallId, placementId) => {
                        this.trackCheckoutInitiated(paywallId, placementId);
                    },
                });
                builder = createdBuilder;
                this.formBuilders.set(targetProvider.id, builder);
            }

            const formEvents: LifecycleEventName[] = [
                "payment_form_initialized",
                "payment_form_ready",
                "payment_initiated",
                "payment_failure",
                "payment_success",
                "apple_pay_available",
                "apple_pay_status",
                "pay_sheet_failed",
            ];

            formEvents.forEach((formEvent) => {
                builder.on(formEvent, (e) => {
                    if (formEvent === "apple_pay_status" && e?.event) {
                        this.applePayStatus = {
                            status: e.event.status,
                            deviceSupported: !!e.event.deviceSupported,
                        };
                    }
                    this.emit(formEvent, e);
                });
            });

            log("Show payment form for product:", productId);
            await builder.show(productId, this._currentPaywall!.id, this._currentPlacement!.id, formOptions, this._currentBundle);
        });
    }

    /**
     * Track paywall_checkout_initiated when the user starts a payment.
     * Tracked at most once per paywall and placement on this page, so retries
     * and several payment buttons on one paywall do not inflate the count.
     * @param paywallId - paywall the payment form was shown for
     * @param placementId - placement the payment form was shown for
     * @private
     */
    private trackCheckoutInitiated(paywallId: string | undefined, placementId: string | undefined): void {
        if (!paywallId || !placementId) {
            logError('Unable to track the "paywall_checkout_initiated" event: either paywall_id or placement_id is empty.', true);
            return;
        }

        const key = `${placementId}:${paywallId}`;
        if (this.checkoutInitiatedKeys.has(key)) {
            log("paywall_checkout_initiated already tracked for", key);
            return;
        }

        this.checkoutInitiatedKeys.add(key);
        this.track("paywall_checkout_initiated", { paywall_id: paywallId, placement_id: placementId }, {});
    }

    /**
     * Save selected placement and bundle
     * @param placementID - identifier of placement
     * @param bundleIndex - index of product bundle in placement paywall
     */
    public selectPlacementProduct(placementID: string, bundleIndex: number): void {
        this.checkInitialization();

        log("Save placement and bundle", placementID, bundleIndex);

        this.ready((): void => {
            const placement = this.findPlacementByID(placementID);
            if (!placement || placement.paywalls.length === 0) {
                const errorMessage = "No placement or paywall found for ID: " + placementID;
                logError(errorMessage, true);
                return;
            }

            const paywall = placement.paywalls[0];
            const selectedBundle = paywall.items_v2[bundleIndex];
            if (!selectedBundle) {
                const errorMessage = "No product bundle found at index: " + bundleIndex;
                logError(errorMessage, true);
                return;
            }

            const success = this.updateProductsAndProviders(selectedBundle, this.user?.payment_providers || []);

            if (!success) {
                const errorMessage = "Failed to set up payment providers for selected bundle";
                logError(errorMessage, true);
                return;
            }

            this.setCurrentItems(placementID, bundleIndex);
            setCookie(SelectedBundleIndex, `${placementID},${bundleIndex}`, SelectedProductDuration);

            this.emit("product_changed", this.currentProduct());
        });
    }

    /**
     * Set current placement, paywall, product bundle and compatible product
     * @param placementID - placement identifier
     * @param bundleIndex - index of product bundle
     * @private
     */
    private setCurrentItems(placementID: string, bundleIndex: number) {
        this._currentPlacement = this.findPlacementByID(placementID);
        if (this._currentPlacement && this._currentPlacement.paywalls.length > 0) {
            this._currentPaywall = this._currentPlacement.paywalls[0];
            const bundle = this._currentPaywall.items_v2[bundleIndex];

            if (bundle) {
                this._currentBundle = bundle;

                // Check for required price macros
                if (bundle.properties) {
                    const macrosToCheck = [
                        'new-price',
                        'old-price',
                        'full-price',
                        'discount',
                        'duration',
                        'custom-1',
                        'custom-2',
                        'custom-3'
                    ];

                    const hasPriceMacros = Object.values(bundle.properties).some((langProps: Record<string, string>) =>
                        macrosToCheck.some(macro => langProps[macro])
                    );

                    if (!hasPriceMacros) {
                        const errorMessage = `Placement with identifier "${placementID}" was requested and found, but price macros are missing. Learn how to set up macros here: https://docs.apphud.com/docs/configure-web-placements#setting-up-product-macros`;
                        logError(errorMessage, true);
                    }
                }

                if (bundle.products.length > 0) {
                    const success = this.updateProductsAndProviders(bundle, this.user?.payment_providers || []);

                    if (success) {
                        log("Current placement", this._currentPlacement);
                        log("Current paywall", this._currentPaywall);
                        log("Current bundle", this._currentBundle);
                        log("Current products", this._currentProducts);
                        log("Current payment providers", this.currentPaymentProviders);
                    }
                } else {
                    logError("Bundle contains no products", true);
                }
            }
        }
    }

    private isSandboxCustomer(): boolean {
        return Boolean(this.user?.is_sandbox || config.debug);
    }

    /**
     * Pick a payment provider of the given kind.
     * When several accounts of the same kind exist, sandbox customers prefer
     * mode "sandbox" and live customers prefer mode "live".
     */
    private selectCompatibleProvider(
        kind: PaymentProviderKind,
        paymentProviders: PaymentProvider[]
    ): PaymentProvider | undefined {
        const ofKind = paymentProviders.filter(provider => provider.kind === kind);

        // Accounts that already rejected a subscription are skipped, but only
        // while a healthy one is left: a known-bad account still beats a
        // checkout with no provider at all.
        const healthy = ofKind.filter(provider => !this.failedProviderIds.has(provider.id));
        const candidates = healthy.length > 0 ? healthy : ofKind;

        if (candidates.length === 0) {
            return undefined;
        }

        if (candidates.length > 1) {
            const preferredMode = this.isSandboxCustomer() ? "sandbox" : "live";
            const preferredProvider = candidates.find(provider => provider.mode === preferredMode);
            if (preferredProvider) {
                log(
                    `Preferring ${preferredMode} payment provider`,
                    preferredProvider.id,
                    preferredProvider.identifier
                );
                return preferredProvider;
            }
        }

        return candidates[0];
    }

    /**
     * Remember that a provider rejected a subscription and move its kind onto
     * another account. Returns undefined when there is nothing to switch to,
     * in which case the failed provider stays selected.
     */
    private switchToFallbackProvider(failedProvider: PaymentProvider): PaymentProvider | undefined {
        this.failedProviderIds.add(failedProvider.id);
        this._currentCustomer = undefined;

        const nextProvider = this.selectCompatibleProvider(
            failedProvider.kind,
            this.user?.payment_providers || []
        );

        // selectCompatibleProvider falls back to failed accounts when nothing
        // healthy is left, which is fine for keeping a checkout alive but would
        // bounce the customer between the same two accounts here.
        if (!nextProvider || this.failedProviderIds.has(nextProvider.id)) {
            log("No alternative payment provider available after 422:", failedProvider.id);
            return undefined;
        }

        this.currentPaymentProviders.set(failedProvider.kind, nextProvider);

        this.emit("payment_provider_changed", {
            provider: nextProvider,
            reason: "subscription_unprocessable"
        });

        log("Switched payment provider after 422:", nextProvider.id, nextProvider.identifier);

        return nextProvider;
    }

    /**
     * Updates the current products and payment providers maps based on the given bundle
     * @param bundle - The product bundle to process
     * @param paymentProviders - Available payment providers
     * @returns boolean - Whether any compatible providers were found
     * @private
     */
    private updateProductsAndProviders(bundle: ProductBundle, paymentProviders: PaymentProvider[]): boolean {
        // Clear existing maps
        this._currentProducts.clear();
        this.currentPaymentProviders.clear();

        // Process all products in the bundle
        bundle.products.forEach(product => {
            const requiredStore = product.kind;

            const compatibleProvider = this.selectCompatibleProvider(requiredStore, paymentProviders);

            if (compatibleProvider) {
                this._currentProducts.set(requiredStore, product);
                this.currentPaymentProviders.set(requiredStore, compatibleProvider);
            } else {
                const errorMessage = `No compatible payment provider found for store type: ${requiredStore}`;
                logError(errorMessage, true);
            }
        });

        if (this.currentPaymentProviders.size === 0) {
            const errorMessage = "No compatible payment providers found for any products in the bundle";
            logError(errorMessage, true);
            return false;
        }

        return true;
    }

    /**
     * Set attribution data to user
     * @param queryParams - URL query parameters as string
     * @param data - attribution data dictionary
     */
    public setAttribution(queryParams: string, data: AttributionData): void {
        this.checkInitialization();

        log("SetAttribution", queryParams, data);

        api.setAttribution(queryParams, data)
            .then(r => log("Attribution set", r));
    }

    private async operateAttribution() {
        log("Prepare Attribution")
        const attribution: AttributionData = {}
        const queryParams = new URLSearchParams()

        this.ready(async (): Promise<void> => {
            const urlParams = this.getQueryParamsAsJson()
            // gclid is intentionally not here: it goes to apphud_attribution_data
            // together with gbraid/wbraid, where the backend reads Google click IDs
            const attributionIds = ['ttclid', 'fbclid']

            attributionIds.forEach(id => {
                if (urlParams[id]) {
                    queryParams.append(id, urlParams[id] as string)
                }
            })

            // prepare apphud attribution data
            const apphudData = this.prepareApphudAttributionData()

            // Add all other URL parameters to apphud_attribution_data
            const otherParams = Object.entries(urlParams)
                .filter(([key]) => !attributionIds.includes(key))
                .reduce((acc, [key, value]) => {
                    acc[key] = value;
                    return acc;
                }, {} as Record<string, string | string[]>)

            if (apphudData) {
                attribution["apphud_attribution_data"] = {
                    ...apphudData,
                    ...otherParams
                }
            }

            // prepare gtag attribution
            const gtagClientID = await this.retrieveGtagClientIDWithTimeout(5000);
            if (gtagClientID) {
                log("gtag client_id:", gtagClientID)
                queryParams.append('firebase_id', gtagClientID)
            }

            // prepare facebook attribution
            if (typeof(window.fbq) !== 'undefined') {
                const fbp = getCookie('_fbp')
                const fbc = getCookie('_fbc')

                if (fbp) queryParams.append('fbp', fbp)
                if (fbc) queryParams.append('fbc', fbc)
            }

            // read last: updateUserID() may start a new device ID while gtag is awaited
            queryParams.set('device_id', this.deviceID || this.getUserID()!)

            this.setAttribution(queryParams.toString(), attribution);
        })
    }

    private prepareApphudAttributionData(): Record<string, string | string[] | null> {
        return {
            "user_agent": navigator.userAgent,
            "referrer": document.location.origin + document.location.pathname
        }
    }

    private async retrieveGtagClientIDWithTimeout(timeout: number): Promise<string | null> {
        return new Promise((resolve) => {
            let resolved = false;

            const timeoutId = setTimeout(() => {
                if (!resolved) {
                    resolved = true;
                    resolve(null);
                }
            }, timeout);

            this.waitForGtag().then(() => {
                const measurementId = this.getGtagMeasurementId();
                if (!measurementId) {
                    console.warn("No Google Measurement ID found.");
                    resolve(null);
                    return;
                }

                if (typeof window.gtag !== 'undefined') {
                    window.gtag('get', measurementId, 'client_id', (client_id: string) => {
                        if (!resolved) {
                            resolved = true;
                            clearTimeout(timeoutId);
                            resolve(client_id);
                        }
                    });
                } else {
                    resolve(null);
                }
            }).catch(() => {
                console.warn("gtag.js did not load. Skipping attribution.");
                resolve(null);
            });
        });
    }

    private waitForGtag(): Promise<void> {
        return new Promise((resolve, reject) => {
            if (typeof window.gtag !== 'undefined') {
                resolve(); // Already loaded
                return;
            }

            const timeout = 5000; // 5 seconds timeout
            let elapsed = 0;
            const intervalTime = 100; // Check every 100ms

            const interval = setInterval(() => {
                elapsed += intervalTime;

                if (typeof window.gtag !== 'undefined') {
                    clearInterval(interval);
                    resolve();
                } else if (elapsed >= timeout) {
                    clearInterval(interval);
                    console.warn("gtag.js did not load within 5 seconds.");
                    reject(); // Reject if timeout occurs
                }
            }, intervalTime);
        });
    }

    private getGtagMeasurementId(): string | null {
        if (Array.isArray(window.dataLayer)) {
            const configEvent = window.dataLayer.find(event =>
                event[0] === 'config' && typeof event[1] === 'string' && event[1].startsWith('G-')
            );
            if (configEvent) {
                return configEvent[1]; // Measurement ID with G- prefix
            }
        }
        return null;
    }

    private getQueryParamsAsJson(): Record<string, string | string[]> {
        const queryParams = new URLSearchParams(window.location.search);
        const result: Record<string, string | string[]> = {};

        queryParams.forEach((value, key) => {
            // Check if the key already exists
            if (result[key]) {
                // If it exists and is an array, append the new value
                if (Array.isArray(result[key])) {
                    (result[key] as string[]).push(value);
                } else {
                    // Convert to an array if it was a single value
                    result[key] = [result[key] as string, value];
                }
            } else {
                // If it doesn't exist, assign the value directly
                result[key] = value;
            }
        });

        return result;
    }

    /**
     * Sets the current payment provider based on availability and preference
     * @param preferredProvider - Optional. The preferred payment provider kind (e.g., "stripe" or "paddle").
     *                           If specified and available, this provider will be used.
     *                           If not specified or not available, falls back to the first available provider.
     * @private
     */
    private setPaymentProvider(preferredProvider?: PaymentProviderKind): void {
        const paymentProviders = this.user?.payment_providers || [];
        if (paymentProviders.length === 0) return;

        const currentBundle = this._currentBundle;

        if (currentBundle) {
            const success = this.updateProductsAndProviders(currentBundle, paymentProviders);

            if (success && preferredProvider) {
                const preferredProviderInstance = this.currentPaymentProviders.get(preferredProvider);
                if (preferredProviderInstance) {
                    this.emit("payment_provider_changed", {
                        provider: preferredProviderInstance,
                        reason: "user_selection"
                    });
                }
            }
        }
    }

    /**
     * Set language
     * @param language
     */
    public setLanguage(language: string): void {
        this.checkInitialization();

        config.language = language
    }

    /**
     * Sets placements, paywalls and products
     * @private
     */
    private setPlacementsAndProducts(): void {
        this.placements = this.user?.placements || []

        log("Placements", this.placements)
        this.ensureCurrentItemsSelected()
    }

    /**
     * Restore current placement/bundle/product if Kit selected them before customers loaded.
     * Does not fall back to the first placement — that would override the
     * customer-provided placement from HiddenField / selectPlacementProduct.
     */
    private ensureCurrentItemsSelected(): void {
        if (this.currentProduct()) {
            return;
        }

        const saved = this.getSavedPlacementBundleIndex();
        if (saved.placementID) {
            this.setCurrentItems(saved.placementID, saved.bundleIndex);
        }
    }

    /**
     * Trigger ready and run functions from queue
     * @private
     */
    private setReady(initial: boolean = false): void {
        log("set ready")
        this.isReady = true;

        // A callback can make the SDK not ready again (setEmail, updateUserID):
        // the rest of the queue then waits for the next setReady()
        let callback;
        while (this.isReady && (callback = this.queue.shift())) {
            callback();
        }

        if (initial) {
            this.emit("ready", this)
        }
    }

    /**
     * Save event queue
     * @private
     */
    private saveEventQueue(): void {
        if (canStringify) {
            setCookie(EventsKey, JSON.stringify(this.eventQueue), 1);
        }
    }

    /**
     * Builds the /v1/events payload. user_id / device_id live on the
     * request, not on each event. Does not mutate the queued event so
     * retries still have identifiers.
     * @param event - event data
     * @private
     */
    private eventData(event: EventData): Events {
        const userId = event.user_id || this.getUserID();
        const eventCopy: EventData = { ...event };
        delete eventCopy.user_id;
        delete eventCopy.device_id;

        return {
            events: [eventCopy],
            device_id: event.device_id || this.deviceID || userId,
            user_id: userId,
        };
    }

    /**
     * Create event or add it to queue if not ready yet
     * @param event - event data
     * @param refreshPlacements - whether to refresh placements after tracking
     * @private
     */
    private trackEvent(event: EventData, refreshPlacements: boolean = false): void {
        this.ready(async (): Promise<void> => {
            if (!event.user_id) {
                event.user_id = this.getUserID();
                event.device_id = event.device_id || this.deviceID || event.user_id;
            }

            const payload = this.eventData(event);

            if (!payload.user_id) {
                logError("Cannot track event: user_id is missing", true);
                return;
            }

            api.createEvent(payload).then(() => {
                // remove from queue
                for (let i = 0; i < this.eventQueue.length; i++) {
                    if (this.eventQueue[i].insert_id === event.insert_id) {
                        this.eventQueue.splice(i, 1)
                        break
                    }
                }
                this.saveEventQueue()

                this.initializeApp(false, refreshPlacements)
            })
        });
    }

    /**
     * Create user
     * @param params - user data
     * @param ready - reset readiness
     * @private
     */
    private async createUser(params: ApphudHash | null, ready: boolean): Promise<User | null> {
        this.isReady = ready;

        if (!this.userID || !this.deviceID) {
            logError("User ID not available. Make sure init() was called first.", true);
            return null;
        }

        let data = this.userParams({})

        // referrer
        if (document.referrer.length > 0) {
            data.referrer = document.referrer;
        }

        log("user", data);

        if (params) {
            data = Object.assign(data, params);
        }

        return await api.createUser(data)
    }

    /**
     * Prepare user params
     * @param params - user data
     * @private
     */
    private userParams(params: ApphudHash): CustomerData {
        const userAgent = new UserAgent(navigator.userAgent);

        return {
            user_id: this.userID!,
            locale: u.getLocale(),
            time_zone: u.getTimeZone(),
            is_sandbox: config.debug,
            is_debug: config.debug,
            currency_code: u.getCurrencyCode(),
            country_iso_code: u.getCountryCode(),
            country_code: u.getCountryCode(),
            device_id: this.deviceID!,
            device_type: userAgent.getDevice().model ?? "unknown",
            device_family: userAgent.getDevice().model ?? "unknown",
            platform: "web2web",
            os_version: userAgent.getOS().version || u.getOSVersion(),
            app_version: config.websiteVersion,
            start_app_version: getCookie(StartAppVersionKey) || config.websiteVersion,
            need_paywalls: true,
            need_placements: true,
            page_url: this.currentPage(),
            user_agent: navigator.userAgent,
            ...params
        }
    }

    /**
     * Current page URL without GET params
     * @private
     */
    private currentPage(): string {
        return window.location.origin + window.location.pathname;
    }

    /**
     * Replace variables on the page
     */
    public operateVariables() {
        this.checkInitialization();

        this.ready((): void => {
            const vars: NodeListOf<Element> = document.querySelectorAll(`[${VariableDataAttribute}]`);
            const upsellButton = document.querySelector(`[${UpsellButtonAttribute}]`);

            if (upsellButton && !this.isUpsellPaywallShown) {
                const upsellPlacementId = upsellButton.getAttribute(UpsellButtonAttribute);
                if (upsellPlacementId) {
                    const placement = this.findPlacementByID(upsellPlacementId);
                    if (placement && placement.paywalls.length > 0) {
                        const paywall = placement.paywalls[0];
                        this.track("paywall_shown", {
                            paywall_id: paywall.id,
                            placement_id: placement.id,
                            is_upsell: true
                        }, {});
                        this.isUpsellPaywallShown = true;
                        log("Tracked upsell paywall shown event for placement:", upsellPlacementId);
                    }
                }
            }

            vars.forEach(elm => {
                const varName = elm.getAttribute(VariableDataAttribute)

                if (varName) {
                    const newVal = this.readVariableValueByKeyPath(varName)

                    log("Replace variable", varName, newVal)

                    if (newVal) {
                        if (varName.endsWith("price")) {
                            // Handle regular paywall shown tracking
                            if (!this.isPaywallShown) {
                                const keyArr = varName.split(',').map(s => s.trim());
                                let placementID: string | undefined;

                                if (keyArr.length === 3) {
                                    placementID = keyArr[0];
                                } else {
                                    const saved = this.getSavedPlacementBundleIndex();
                                    placementID = saved.placementID;
                                }

                                const placement = this.findPlacementByID(placementID!);
                                if (placement && placement.paywalls.length > 0) {
                                    const paywall = placement.paywalls[0];
                                    this.track("paywall_shown", {
                                        paywall_id: paywall.id,
                                        placement_id: placement.id
                                    }, {});
                                    this.isPaywallShown = true;
                                }
                            }
                        }

                        elm.innerHTML = newVal
                    }
                }
            })
        })
    }

    /**
     * Get saved placement and bundle index from cookies
     * @returns Object containing placementID and bundleIndex from saved selection
     * @private
     */
    public getSavedPlacementBundleIndex(): { placementID: string | undefined, bundleIndex: number } {
        const savedIndices = getCookie(SelectedBundleIndex)

        if (savedIndices !== null) {
            const arr = savedIndices.split(',').map(s => s.trim());

            if (arr.length === 2) {
                return {
                    placementID: arr[0],
                    bundleIndex: parseInt(arr[1]),
                }
            }
        }

        return {
            placementID: undefined,
            bundleIndex: 0,
        }
    }

    /**
     * Get variable value by name
     * @param key - variable name. Example: `product1.description.price`
     */
    public readVariableValueByKeyPath(key: string): string | null {
        const keyArr = key.split(',').map(s => s.trim());

        // default indices
        let placementID: string | undefined = undefined
        let bundleIndex = 0

        // last element of string '0,1,path.to.var'
        // returns path.to.var
        const path = keyArr[keyArr.length - 1]

        if (keyArr.length == 3) {
            placementID = keyArr[0]
            bundleIndex = parseInt(keyArr[1])

            // if some of the parts are negative - get either saved values or default 0,0
            if (placementID === null || bundleIndex < 0) {
                const savedPlacementBundle = this.getSavedPlacementBundleIndex()

                placementID = savedPlacementBundle.placementID
                bundleIndex = savedPlacementBundle.bundleIndex
            }
        } else if (keyArr.length === 1) {
            const savedPlacementBundle = this.getSavedPlacementBundleIndex()

            placementID = savedPlacementBundle.placementID
            bundleIndex = savedPlacementBundle.bundleIndex
        }

        const placement = this.findPlacementByID(placementID!)

        if (!placement) {
            log("placement not found with id: ", placementID)
            return null
        }

        log("Placement", placementID, bundleIndex)
        const paywall = placement.paywalls[0]!
        const bundle = paywall!.items_v2[bundleIndex]

        if (bundle !== null && bundle !== undefined && bundle.properties !== undefined) {
            return u.getValueByPath(bundle.properties, path)
        }

        return null
    }

    /**
     * Find placement by ID
     * @param id - placement ID
     * @private
     */
    private findPlacementByID(id: string): Placement | undefined {
        const placement = this.placements.find(elm => elm.identifier === id);

        if (!placement) {
            if (!this.reportedPlacementErrors.has(id)) {
                const existingIdentifiers = this.placements.map(p => p.identifier);
                const errorMessage = `Requested placement with identifier "${id}" but only these placements were found: [${existingIdentifiers.join(', ')}].`;

                this.reportedPlacementErrors.add(id);

                logError(errorMessage, true);
            }
        }

        return placement;
    }

    public currentBundle(): ProductBundle | null {
        this.checkInitialization();

        if (this._currentBundle)
            return this._currentBundle

        const paywall = this.currentPaywall()

        if (paywall !== null && paywall !== undefined) {
            // Get first bundle
            return paywall.items_v2[0] || null;
        }

        return null
    }

    public currentProduct(): Product | null {
        this.checkInitialization();

        // Return the first available product
        const firstProduct = Array.from(this._currentProducts.values())[0];
        return firstProduct || null;
    }

    /**
     * Get current product for a specific payment provider
     * @param provider - payment provider kind (e.g., "stripe" or "paddle")
     */
    public currentProductForProvider(provider: PaymentProviderKind): Product | null {
        this.checkInitialization();
        return this._currentProducts.get(provider) || null;
    }

    /**
     * Get all current products mapped by their payment provider
     */
    public currentProducts(): Map<PaymentProviderKind, Product> {
        this.checkInitialization();
        return new Map(this._currentProducts);
    }

    /**
     * Get available payment provider kinds for current bundle
     */
    public availableProviders(): PaymentProviderKind[] {
        this.checkInitialization();
        return Array.from(this.currentPaymentProviders.keys());
    }

    public currentPlacement(): Placement | null {
        this.checkInitialization();

        if (this._currentPlacement)
            return this._currentPlacement

        const placement = this.placements[0]

        if (placement !== null && placement !== undefined) {
            return placement!
        }

        return null
    }

    public currentPaywall(): Paywall | null {
        this.checkInitialization();

        if (this._currentPaywall)
            return this._currentPaywall

        const placement = this.currentPlacement()

        if (placement !== null && placement !== undefined) {
            return placement!.paywalls[0]
        }

        return null
    }

    /**
     * Run function or add to queue
     * @param callback - function
     * @private
     */
    private ready(callback: ApphudFunc): void {
        if (this.isReady) {
            callback();
        } else {
            log('not ready push to queue', callback);
            this.queue.push(callback);
        }
    }

    /**
     * Get success URL for completed payments
     * @returns The success URL with deep link if available, or base success URL
     */
    public getSuccessURL(): string {
        this.checkInitialization();

        const deepLink = this.getDeepLink();
        return deepLink ? `${config.baseSuccessURL}/${deepLink}` : config.baseSuccessURL;
    }

    /**
     * CREATE CUSTOMER
     *
     * This function checks for the existence of the current user, product, and matching payment provider.
     * It then builds required metadata and sends a request to the backend to create a customer for the selected provider.
     *
     * @returns {Promise<CustomerSetup>} A promise resolving to the customer setup information.
     */

    public  createCustomer = async ()=>{
         /* Check if  all dependecies are available */
         const user = this.user;
         /* → */ if (!user) return logError('No User Available');
         const product = this.currentProduct();
         /* → */ if (!product) return logError('No Product Available');
         const provider = this.currentPaymentProviders.get(product.kind);
         /* → */ if (!provider) return logError('No Provider Available');

         /* Get Additional IDs */
        const amplitude_id = getAmplitudeId();

        const payload = {
            user_id: user.id,
            metadata: buildStripeMetadata(undefined, amplitude_id),
        };




        /* Call the API */
        let customer: CustomerSetup;
        try {
            customer = await api.createCustomer(provider.id, payload);
        } catch (error) {
            logError('Network error creating customer:', error);
            throw new Error('Failed to create subscription due to network error');
        }
        this._currentCustomer = customer
        return customer;

    }
     /**
     * CREATE SUBSCRIPTIOM FROM CURRENT PRODUCT
     * Get the current product, provider and payment method and create a subscription
     * @param productId - stripe price_id
     * @param paywallId - paywall user purchased from
     * @param placementId - placement id user purchased from
     * @param customerId - customer id
     * @param paymentMethodId - payment method id
     * @private
     */
    public async createSubscription(
        paymentMethodId: string,

        params?:{
            trial_period_days?: number;
            discount_id?: string;
            trial_offer_id?: string;
        }
    ): Promise<Subscription | void> {

        const {trial_period_days, discount_id, trial_offer_id} = params|| {};


        /* Check if  all dependecies are available */
        const user = this.user;
        /* → */ if (!user) return logError('No User Available');
        const product = this.currentProduct();
        /* → */ if (!product) return logError('No Product Available');
        const provider = this.currentPaymentProviders.get(product.kind);
        /* → */ if (!provider) return logError('No Provider Available');

        /* Customer ID */
        // Get the current Customer ID
        // Fetch if not yet available
        const currentCustomerId = this._currentCustomer?.id
        const createdCustomer = !currentCustomerId && await this.createCustomer()
        const customerId = currentCustomerId || (createdCustomer && createdCustomer.id)
        if (!customerId)  return logError('No Customer Available');

        /* Get Additional IDs */
        const priceId = product.base_plan_id;
        const amplitude_id = getAmplitudeId();

        /* Build the payload for API call */
        const payload = {
            // Payment Method
            payment_method_id: paymentMethodId,
            // Product
            product_id: priceId,
            paywall_id: this.currentPaywall()?.id,
            placement_id: this.currentPlacement()?.id,
            // a trial offer carries its own prices: Stripe takes neither trial days nor a coupon next to it
            ...(trial_offer_id
                ? { trial_offer_id }
                : {
                    ...(trial_period_days && { trial_period_days }),
                    ...(discount_id && { discount_id:discount_id }),
                }),
            // User
            user_id: user.id,
            customer_id: customerId,
            metadata: buildStripeMetadata(undefined, amplitude_id),
        };

        /* Call the API */
        try {
            log('Creating subscription for product:', priceId);
            const subscription = await api.createSubscription(provider.id, payload);

            if (!subscription) {
                logError('Failed to create subscription for product:', priceId);
                return;
            }

            log('Subscription created', subscription);
            return subscription;
        } catch (error) {
            // the request's own configuration (metadata, trial offer): another Stripe account would refuse it too
            if (isConfigurationError(error)) {
                logError('Subscription rejected (422):', configurationErrorMessage(error));
                throw error;
            }

            if (isUnprocessableEntityError(error)) {
                logError('Subscription rejected (422), forgetting customer and switching provider:', error.message);
                this.switchToFallbackProvider(provider);

                throw error;
            }

            logError('Network error creating subscription:', error);
            throw new Error('Failed to create subscription due to network error');
        }
    }

    /**
     * Creates an upsell subscription using the current placement and bundle
     * Uses the same payment provider as the original subscription
     * @param options - Optional configuration for handling successful subscription
     * @returns Promise<boolean> indicating success/failure
     */
    public async createUpsellSubscription(options?: UpsellSubscriptionOptions): Promise<boolean> {
        this.checkInitialization();

        const upsellButton = document.querySelector(`[${UpsellButtonAttribute}]`);
        let upsellPlacementId: string | null = null;

        if (upsellButton) {
            upsellPlacementId = upsellButton.getAttribute(UpsellButtonAttribute);
            log("Found upsell button with placement ID:", upsellPlacementId);
        }

        // If upsellPlacementId exists and is different from current placement
        if (upsellPlacementId &&
            (!this._currentPlacement || this._currentPlacement.identifier !== upsellPlacementId)) {

            log("Upsell placement is different from current placement, switching to upsell placement");
            this.selectPlacementProduct(upsellPlacementId, 0);
        }

        const placement = this._currentPlacement;
        const paywall = this._currentPaywall;
        const bundle = this._currentBundle;
        const products = this._currentProducts;

        if (!placement || !paywall || !bundle) {
            logError("No valid placement, paywall or bundle available. Call selectPlacementProduct first.");
            return false;
        }

        // Track the checkout initiated event
        this.track("paywall_checkout_initiated", {
            paywall_id: paywall.id,
            placement_id: placement.id,
            is_upsell: true
        }, {});

        try {
            if (!this.user?.id) {
                logError("No user ID available");
                return false;
            }

            let paymentProviderType = getCookie(PaymentProviderKey);

            if (!paymentProviderType) {
                const availableProviders = Array.from(this.currentPaymentProviders.keys());
                if (availableProviders.length > 0) {
                    paymentProviderType = availableProviders[0];
                    log("No payment provider cookie found, using first available provider:", paymentProviderType);
                } else {
                    logError("No payment providers available");
                    return false;
                }
            }

            const paymentProvider = this.currentPaymentProviders.get(paymentProviderType as PaymentProviderKind);
            const product = products.get(paymentProviderType as PaymentProviderKind);

            if (!paymentProvider || !product) {
                logError("No payment provider or product available");
                return false;
            }

            const upsellBuilder = new UpsellBuilder(
                paymentProvider,
                this.user,
                paywall.id,
                placement.id,
                bundle,
                product.base_plan_id
            );

            const upsellEvents: LifecycleEventName[] = [
                "upsell_initiated",
                "upsell_success",
                "upsell_failure"
            ];

            upsellEvents.forEach(eventName => {
                upsellBuilder.on(eventName, (event) => {
                    this.emit(eventName, event);
                });
            });

            return await upsellBuilder.process(options);

        } catch (error) {
            logError("Failed to create upsell subscription:", error, true);
            return false;
        }
    }
}
