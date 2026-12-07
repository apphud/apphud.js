import { BackendResponse } from "../../types";

export class HttpError extends globalThis.Error {
    status: number
    body: BackendResponse | null

    constructor(status: number, body: BackendResponse | null, message?: string) {
        super(message || `HTTP ${status}`)
        // TS target es5: `Error.call(this)` returns a native Error, so `this`
        // would otherwise not be an HttpError instance.
        Object.setPrototypeOf(this, HttpError.prototype)
        this.name = "HttpError"
        this.status = status
        this.body = body
    }
}

const isHttpError = (error: unknown): error is HttpError =>
    typeof error === "object"
    && error !== null
    && (error as HttpError).name === "HttpError"
    && typeof (error as HttpError).status === "number"

export const isUnprocessableEntityError = (error: unknown): error is HttpError =>
    isHttpError(error) && error.status === 422

export const INVALID_METADATA_CODE = "invalid_metadata"
export const INVALID_TRIAL_OFFER_CODE = "invalid_trial_offer"
// the request's own configuration, refused whatever the Stripe account
const CONFIGURATION_CODES = [INVALID_METADATA_CODE, INVALID_TRIAL_OFFER_CODE]

const findConfigurationError = (error: HttpError) =>
    Array.isArray(error.body?.errors)
        ? error.body.errors.find(e => CONFIGURATION_CODES.indexOf(String(e?.code)) !== -1)
        : undefined

/**
 * The backend rejected the request's own configuration (422 with code invalid_metadata
 * or invalid_trial_offer). Another Stripe account would reject it the same way,
 * so this must not trigger the fallback account switch.
 */
export const isConfigurationError = (error: unknown): error is HttpError =>
    isUnprocessableEntityError(error) && findConfigurationError(error) !== undefined

/**
 * The code of a configuration error: invalid_metadata or invalid_trial_offer.
 */
export const configurationErrorCode = (error: HttpError): string =>
    String(findConfigurationError(error)?.code ?? INVALID_METADATA_CODE)

/**
 * Human-readable reason of a configuration error, e.g. "metadata: must have at most 40 keys".
 */
export const configurationErrorMessage = (error: HttpError): string => {
    const backendError = findConfigurationError(error)
    if (!backendError?.title) {
        return error.message
    }
    return backendError.id ? `${backendError.id}: ${backendError.title}` : backendError.title
}
