import {config} from "../core/config/config";
import {ApphudFunc, ApphudHash, Subscription} from "../types";
import api from "../core/api";

export const canStringify: boolean = typeof (JSON) !== "undefined" && typeof (JSON.stringify) !== "undefined";

const sleep = (ms: number): Promise<void> => {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export const log = (...message: any[]): void => {

    config.debug && window.console.log(...message);
    
}

/**
 * Log error to console and optionally report to backend
 * @param args - Error message(s) to log and potentially report, with an optional boolean at the end to control reporting
 */
export const logError = (...args: any[]): void => {
    // Check if the last argument is a boolean indicating whether to report to backend
    let shouldReport = false;
    if (args.length > 0 && typeof args[args.length - 1] === 'boolean') {
        shouldReport = args.pop() as boolean;
    }
    
    config.debug && window.console.error(...args);
    
    if (shouldReport && api.reportError) {
        // Convert messages to a single string for reporting
        const errorMessage = args.map(item => {
            if (typeof item === 'object') {
                try {
                    return JSON.stringify(item);
                } catch (e) {
                    return String(item);
                }
            }
            return String(item);
        }).join(' ');
        
        api.reportError(errorMessage).catch(error => {
            console.error('Failed to report error to backend:', error);
        });
    }
}

const cleanObject = (obj: ApphudHash): ApphudHash => {
    for (const key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
            if (obj[key] === null) {
                delete obj[key];
            }
        }
    }
    return obj;
}

const serialize = (object: ApphudHash): FormData => {
    const data = new FormData();
    for (const key in object) {
        if (Object.prototype.hasOwnProperty.call(object, key)) {
            data.append(key, object[key]);
        }
    }
    return data;
}

// const matchesSelector = (element: Element | EventTarget | null, selector: string): Element | EventTarget | null => {
//   const matches = (element as any).matches ||
//
//       (element as any).matchesSelector ||
//       (element as any).mozMatchesSelector ||
//       (element as any).msMatchesSelector ||
//       (element as any).oMatchesSelector ||
//       (element as any).webkitMatchesSelector;
//
//   if (matches) {
//     if (matches.call(element, selector)) {
//       return element;
//     } else if ((element as any).parentElement) {
//       return matchesSelector((element as any).parentElement, selector);
//     }
//     return null;
//   } else {
//     console.log("Unable to match");
//     return null;
//   }
// }

// http://beeker.io/jquery-document-ready-equivalent-vanilla-javascript
export const documentReady = (callback: ApphudFunc): void => {
    if (document.readyState === "interactive" || document.readyState === "complete") {
        setTimeout(callback, 0);
    } else {
        document.addEventListener("DOMContentLoaded", callback);
    }
}

// https://stackoverflow.com/a/2117523/1177228
const generateId = (): string => {
    if (window.crypto && window.crypto.randomUUID) {
        return window.crypto.randomUUID();
    }

    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c: string) => {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

const presence = (str: string): string | null => {
    return (str && str.length > 0) ? str : null;
}

const getClosest = (element: Element | EventTarget | null, attribute: string): string | null => {
    while (element && (element as any) !== document.documentElement) {
        if ((element as any).hasAttribute(attribute)) {
            return (element as any).getAttribute(attribute);
        }
        element = (element as any).parentElement;
    }
    return null;
}

const getLocale = (): string => {
    // Get the user's preferred language
    return navigator.language
}

const getTimeZone = (): string => {
    // Get the user's time zone using the Intl.DateTimeFormat object
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

const getCurrencyCode = (): string | undefined => {
    // Get the user's locale
    const locale = navigator.language;

    // Create a number format object for the locale
    const numberFormat = new Intl.NumberFormat(locale, {style: 'currency', currency: 'USD'});

    // Extract the currency code from the number format object
    return numberFormat.resolvedOptions().currency;
}

const getCountryCode = (): string => {
    // Get the user's locale using the Intl.DateTimeFormat object
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;

    // Extract the country code from the locale
    const countryCode = locale.split('-')[1] || locale.split('-')[0];

    return countryCode.toUpperCase();
}

const getOSVersion = (): string => {
    const userAgent = navigator.userAgent;
    let osVersion = "Unknown OS Version";

    // Detect Windows OS
    if (userAgent.indexOf("Windows NT") !== -1) {
        const windowsVersion = userAgent.match(/Windows NT (\d+\.\d+)/);
        if (windowsVersion) {
            osVersion = "Windows " + windowsVersion[1];
        }
    }
    // Detect macOS
    else if (userAgent.indexOf("Mac OS X") !== -1) {
        const macVersion = userAgent.match(/Mac OS X (\d+_\d+(_\d+)?)/);
        if (macVersion) {
            osVersion = "macOS " + macVersion[1].replace(/_/g, ".");
        }
    }
    // Detect iOS
    else if (userAgent.indexOf("iPhone OS") !== -1 || userAgent.indexOf("iPad; CPU OS") !== -1) {
        const iOSVersion = userAgent.match(/OS (\d+_\d+(_\d+)?)/);
        if (iOSVersion) {
            osVersion = "iOS " + iOSVersion[1].replace(/_/g, ".");
        }
    }
    // Detect Android
    else if (userAgent.indexOf("Android") !== -1) {
        const androidVersion = userAgent.match(/Android (\d+\.\d+(\.\d+)?)/);
        if (androidVersion) {
            osVersion = "Android " + androidVersion[1];
        }
    }
    // Detect Linux
    else if (userAgent.indexOf("Linux") !== -1) {
        osVersion = "Linux";
    }

    return osVersion;
}

const timestamp = (): number => {
    return (new Date()).getTime() / 1000.0
}

const getUrlParameter = (name: string): string | null => {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get(name);
}

export const getValueByPath = (obj: ApphudHash, path: string): string | null => {
    // Try requested language first
    let langObj = obj[config.language];
    
    // If not found, try English
    if (!langObj) {
        langObj = obj["en"];
    }
    
    // If still not found, use first available language
    if (!langObj) {
        const availableLanguages = Object.keys(obj);
        if (availableLanguages.length > 0) {
            langObj = obj[availableLanguages[0]];
        }
    }

    // If no language object found at all, return null
    if (!langObj) {
        return null;
    }

    return path.split('.').reduce((acc, part) => acc && acc[part], langObj as any);
}

const roundTo = (value: number, decimals: number): string => {
    const factor = Math.pow(10, decimals);
    const roundedNumber = Math.round(value * factor) / factor;

    return roundedNumber.toFixed(decimals);
}

const formatCurrency = (value: number, currency: string | null): string => {
    return value.toLocaleString('en-US', {style: 'currency', currency: currency || 'USD'});
}

const formatNumber = (value: number): string => {
    return value.toLocaleString();
}

const isStripeAvailable = (): boolean => {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error
    return typeof(Stripe) !== "undefined"
}

const isPaddleAvailable = (): boolean => {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-expect-error
    return typeof(Paddle) !== "undefined"
}

export const generateSHA256 = async (input: any): Promise<string> => {
    // Encode the input as a Uint8Array
    const encoder = new TextEncoder();
    const data = encoder.encode(input);

    // Use the SubtleCrypto API to hash the data
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);

    // Convert the hashBuffer to a hex string
    const hashArray = Array.from(new Uint8Array(hashBuffer));

    return hashArray.map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Get Amplitude device ID if available
 * @returns Amplitude device ID or null if not available
 */
export const getAmplitudeId = (): string | null => {
    try {
        if (typeof window !== 'undefined' && window.amplitude && typeof window.amplitude.getDeviceId === 'function') {
            return window.amplitude.getDeviceId();
        }
    } catch (error) {
        logError('Error getting Amplitude device ID:', error);
    }
    return null;
}

// The server validates stripeMetadata (key count, lengths, reserved names) and answers
// 422 invalid_metadata; the SDK only normalizes it the same way the server does.
const AMPLITUDE_ID_KEY = "amplitude_id";
// The server limit for amplitude_id: the SDK's own value must not stop checkout.
const AMPLITUDE_ID_MAX_LENGTH = 100;
const STRIPE_METADATA_RESERVED_PREFIX = "apphud_";

/**
 * Normalize user-provided Stripe metadata, as the server does.
 * - numbers and booleans become strings; null, undefined, empty strings, nested objects and arrays are dropped
 * - keys with the reserved `apphud_` prefix are dropped with a warning
 * Limits are not checked here: the server rejects the request with 422 invalid_metadata.
 */
const normalizeStripeMetadata = (input: unknown): Record<string, string> => {
    const result: Record<string, string> = {};

    if (!input || typeof input !== "object" || Array.isArray(input)) {
        return result;
    }

    for (const [key, rawValue] of Object.entries(input as Record<string, unknown>)) {
        let value: string;
        if (typeof rawValue === "string") {
            value = rawValue;
        } else if (typeof rawValue === "number") {
            // NaN and Infinity become null in JSON, which the server drops anyway
            if (!Number.isFinite(rawValue)) continue;
            value = String(rawValue);
        } else if (typeof rawValue === "boolean") {
            value = String(rawValue);
        } else {
            continue;
        }

        if (value === "") {
            continue;
        }

        if (key.startsWith(STRIPE_METADATA_RESERVED_PREFIX)) {
            console.warn(`[Apphud] stripeMetadata: key "${key}" is ignored, the "${STRIPE_METADATA_RESERVED_PREFIX}" prefix is reserved.`);
            continue;
        }

        result[key] = value;
    }

    return result;
}

/**
 * Build the `metadata` object for POST /customers and POST /subscriptions.
 * User keys come first, the SDK amplitude_id overrides a user key with the same name.
 * Without user metadata the result is `{}` or `{ amplitude_id }`, as before.
 * @param userMetadata - `stripeMetadata.customer` / `stripeMetadata.subscription`
 * @param amplitudeId - Amplitude device ID, if any
 */
export const buildStripeMetadata = (userMetadata: unknown, amplitudeId: string | null): Record<string, string> => {
    let sdkAmplitudeId: string | null = amplitudeId || null;
    if (sdkAmplitudeId && sdkAmplitudeId.length > AMPLITUDE_ID_MAX_LENGTH) {
        log(`Amplitude device ID is longer than ${AMPLITUDE_ID_MAX_LENGTH} characters, not sending it`);
        sdkAmplitudeId = null;
    }

    return {
        ...normalizeStripeMetadata(userMetadata),
        ...(sdkAmplitudeId && { [AMPLITUDE_ID_KEY]: sdkAmplitudeId }),
    };
}

/**
 * Track Meta Pixel purchase or trial event.
 * Before the event, sets external_id on the pixel if setFacebookExternalId could not do it yet.
 * @param subscription - Subscription object. eventID is transaction_id, the event_id of the same
 * event in the Conversions API; subscription.id is the fallback (for Paddle it is the same transaction id)
 */
export const trackFacebookPurchaseEvent = (
    subscription: Subscription
): void => {
    if (typeof window.fbq === 'undefined') {
        log('Facebook Pixel not available');
        return;
    }

    applyFacebookExternalId();

    const amountValue = subscription?.amount ?? 0;
    const isTrial = amountValue === "0" || amountValue === 0;
    
    const amount = amountValue ? parseFloat(String(amountValue)) / 100 : 0;
    const currencyCode = 'USD';
    
    const eventName = isTrial ? 'StartTrial' : 'Purchase';
    const eventID = subscription?.transaction_id || subscription?.id;

    log(`Tracking Facebook ${eventName} event with ID: ${eventID}, amount: ${amount} ${currencyCode}`);

    window.fbq('track', eventName, {
        value: amount.toString(),
        currency: currencyCode
    }, { eventID });
}

const FACEBOOK_PIXEL_WAIT_TIMEOUT = 5000;
const FACEBOOK_PIXEL_POLL_INTERVAL = 100;

// sha256(userID) that is not yet set on the pixel
let pendingFacebookExternalId: string | null = null;

/**
 * Set the pending external_id on the initialized Meta pixels.
 *
 * The pixel takes user data only from fbq('init', pixelId, userData). fbevents.js accepts a second
 * init of the same pixel only while the pixel has no user data, else it logs "Duplicate Pixel ID".
 * So the call is skipped for a pixel that already has user data. This behavior and fbq.getState()
 * are not documented by Meta; if they change, the function does nothing.
 * @returns false if no pixel is initialized yet (fbevents.js not loaded, or init not done)
 */
const applyFacebookExternalId = (): boolean => {
    const externalId = pendingFacebookExternalId;
    if (!externalId) return true;

    try {
        const pixels = typeof window.fbq !== 'undefined' && typeof window.fbq.getState === 'function'
            ? window.fbq.getState()?.pixels
            : undefined;

        if (!pixels || pixels.length === 0) return false;

        pendingFacebookExternalId = null;

        pixels.forEach(pixel => {
            if (pixel.userData && Object.keys(pixel.userData).length > 0) {
                log(`Facebook Pixel ${pixel.id} already has user data, external_id not set`);
                return;
            }

            log(`Set external_id for Facebook Pixel ${pixel.id}: ${externalId}`);
            window.fbq('init', pixel.id, { external_id: externalId });
        });
    } catch (e) {
        pendingFacebookExternalId = null;
        logError(e as Error);
    }

    return true;
}

/**
 * Pass external_id to the Meta pixel through Advanced Matching.
 *
 * Waits up to 5 seconds for fbevents.js to load and the page to init its pixel. If the pixel is
 * still not there (e.g. it waits for cookie consent), trackFacebookPurchaseEvent tries again.
 * Events sent before external_id is set (e.g. the PageView of the base code) have no external_id.
 * @param externalId - sha256(userID), lowercase hex
 */
export const setFacebookExternalId = (externalId: string): void => {
    pendingFacebookExternalId = externalId;
    const started = Date.now();

    const attempt = (): void => {
        if (applyFacebookExternalId()) return;

        if (Date.now() - started < FACEBOOK_PIXEL_WAIT_TIMEOUT) {
            setTimeout(attempt, FACEBOOK_PIXEL_POLL_INTERVAL);
        } else {
            log('Facebook Pixel not initialized yet, external_id will be set before the purchase event');
        }
    };

    attempt();
}

/**
 * Drop an external_id that is not yet set on the pixel (after reset()).
 * A value the pixel already has stays until the page reloads.
 */
export const clearFacebookExternalId = (): void => {
    pendingFacebookExternalId = null;
}

export default {
    sleep,
    cleanObject,
    serialize,
    documentReady,
    generateId,
    presence,
    getLocale,
    getTimeZone,
    getCurrencyCode,
    getCountryCode,
    getOSVersion,
    getClosest,
    timestamp,
    getUrlParameter,
    getValueByPath,
    roundTo,
    formatCurrency,
    formatNumber,
    isStripeAvailable,
    isPaddleAvailable,
    generateSHA256,
    getAmplitudeId
};
