# ApphudSDK Guide

The `ApphudSDK` provides a powerful and flexible way to manage in-app purchases, paywalls, placements, and user data for your web application. This guide will walk you through setup, initialization, and key usage scenarios using the SDK, with examples based on the provided sample code.

---

## Table of Contents

1. [Installation](#installation)
2. [SDK Initialization](#sdk-initialization)
3. [Event Tracking](#event-tracking)
4. [User Management](#user-management)
5. [Managing Products and Variables](#managing-products-and-variables)
6. [Payment Form Integration](#payment-form-integration)
7. [Handling Placements](#handling-placements)
8. [Apphud Variables](#working-with-data-aph-var)
9. [Listening events](#listening-to-events-with-apphudon)

---

## Installation

To start using the ApphudSDK, include the SDK JavaScript file in your project. You can download the SDK or include it via a `<script>` tag.

```html
<script src="https://js.apphud.com/web/v2/apphud.js"></script>
```

---

## SDK Initialization

The first step is to initialize the SDK with your API key. This must be done as soon as your application starts.

### Example:
```javascript
await apphud.init({
  apiKey: "your_api_key_here",
  debug: true,
});
```

**Parameters:**
- `apiKey`: Your Apphud API key.
- `debug`: Enables logging for debugging purposes.
- `disableFacebookExternalId` (optional, default `false`): Do not pass `external_id` to the Meta pixel. See [Meta Pixel](#meta-pixel).
- `facebookExternalIdAfterUpdateUserID` (optional, default `false`): Pass `external_id` to the Meta pixel only after [`updateUserID`](#update-user-id). See [Meta Pixel](#meta-pixel).

### Meta Pixel

If the page has the Meta pixel, the SDK passes `sha256(userID)` as `external_id` through Advanced Matching: it calls `fbq('init', pixelId, { external_id })` for the pixel that the page already initialized. The Conversions API sends the same value, so browser and server events match the same user.

- The SDK does this only if the pixel has no user data yet. The pixel accepts user data once per page load, so if the page passes its own user data (`em`, `external_id` and so on) in its `fbq('init')`, the SDK does nothing.
- If the page passes its own user data **later**, with a second `fbq('init')` after the SDK has started, set `disableFacebookExternalId: true`. Otherwise the pixel rejects the page's call as "Duplicate Pixel ID".
- Events sent before the SDK starts (such as the `PageView` of the pixel base code) have no `external_id`.
- `Purchase` and `StartTrial` events have `eventID` equal to the transaction ID, the same `event_id` that the Conversions API uses, so Meta deduplicates them.
- The SDK no longer sends the `ApphudInit` custom event.
- After [`updateUserID`](#update-user-id) the SDK passes `sha256(new user ID)`. The pixel keeps the first `external_id` of the page, so if it already has the anonymous one, the new value applies from the next page load.
- If visitors log in before they pay and the funnel continues without a page reload, set `facebookExternalIdAfterUpdateUserID: true`. Anonymous visitors then get no `external_id`, and `updateUserID` sets the first one on the page, so later events, including `Purchase`, have `sha256(user ID)`.

---

## Event Tracking

Use the `track` method to log user events in your application. You can pass event-specific data as a parameter.

### Example:

HTML
```html
<button id="track-event" data-event-name="any-event-name">Track!</button>
```

JS
```javascript
document.getElementById('track-event').addEventListener('click', (e) => {
  apphud.track('button_click', { buttonName: e.target.dataset.eventName }, { age: 29 });
});
```

---

## User Management

The SDK allows you to manage user details such as email. Use the `setEmail` method to save a user's email address.

### Example:
HTML
```html
<input type="email" placeholder="Email" id="email-input" />
<button id="save-email-button">Submit</button>
```

JS
```javascript
const emailInput = document.getElementById('email-input');
const saveEmailButton = document.getElementById('save-email-button');

saveEmailButton.addEventListener('click', async () => {
  await apphud.setEmail(emailInput.value);
});
```

### Update User ID

When a visitor logs in, call `updateUserID` with your own user ID. Then the mobile SDK can call `updateUserID` with the same ID, and the app finds the web purchase.

```javascript
await apphud.updateUserID(myUser.id);
```

- The SDK keeps the device ID and saves the customer with the new user ID. If no customer has this user ID yet, Apphud renames the current customer: attribution, email and purchases stay on it.
- If the visitor already has a user ID from an earlier `updateUserID` call (another account logs in in the same browser), the SDK starts a new device ID, so the other account's customer is not renamed.
- Await `updateUserID` before other SDK calls (`paymentForm`, `setEmail`, `track`) and before you leave the page (`location.href = ...`). Calls made while the request is in flight are not guaranteed to wait for it, and leaving the page cancels it.
- Call `paymentForm()` after `updateUserID`, so the purchase goes to the customer with the new user ID. If the customer changes (a customer with this user ID already existed), forms shown earlier are closed: call `paymentForm()` again.
- A user ID from the URL (`?user_id=`) counts as a known user: a later `updateUserID` with another ID does not rename that user's customer.
- The promise does not reject. If the request fails, the new user ID is saved in the cookie and the SDK sends it on the next start.
- The user ID and device ID are saved in separate cookies for production and for `debug: true`. Start the SDK with the same `debug` value on every page of the funnel, including OAuth callback pages.
- `reset()` deletes the user ID and the device ID: the next `init()` starts a new anonymous visitor. SDK calls made after `reset()` wait for that `init()`.

---

## Managing Products and Variables

You can dynamically load and manage product variables and selections using the SDK. Use `selectPlacementProduct` and `operateVariables` to handle product updates.

### Example:
HTML
```html
<div class="products" id="products">
  <button class="active" data-product-index="0">
    <s><span class="old-price" data-aph-var="main_web,0,old-price"></span></s> <span data-aph-var="main_web,0,new-price">$~</span>
  </button>
  <button data-product-index="1">
    <s><span class="old-price" data-aph-var="main_web,1,old-price"></span></s> <span data-aph-var="main_web,1,new-price">$~</span>
  </button>
  <button data-product-index="2">
    <s><span class="old-price" data-aph-var="main_web,2,old-price"></span></s> <span data-aph-var="main_web,2,new-price">$~</span>
  </button>
</div>
```
JS
```javascript
const productsContainer = document.getElementById('products');
const productButtons = productsContainer.querySelectorAll('button');

productButtons.forEach(button => {
  button.addEventListener('click', () => {
    // Update active product
    productButtons.forEach(btn => btn.classList.remove('active'));
    button.classList.add('active');

    // Update SDK product and reload variables
    apphud.selectPlacementProduct(apphud.currentPlacement().identifier, button.dataset.productIndex);
    apphud.operateVariables();
  });
});
```

---

## Payment Form Integration

`paymentForm()` starts checkout for the selected product.

Call `apphud.paymentForm()` only in response to a user action, such as submitting the payment form or clicking the purchase button. Do not call it during page initialization or paywall rendering.

### Paddle

`id` is required. Pass the DOM id of the payment form. The SDK sends this value to Paddle as `frameTarget`. If `id` is missing, the SDK logs `Paddle form id is required` and does not open checkout.

`paymentForm()` creates the Apphud subscription/transaction first, then opens Paddle Checkout with the returned `transactionId`. Therefore, `POST /subscriptions` before the Paddle modal is expected after a purchase click, but must not happen on page load.

To hide “Add VAT number”, pass `paddleSettings: { showAddTaxId: false }` to `apphud.paymentForm()`. Omit this option to keep your Paddle checkout defaults. [Paddle ignores this setting for express checkout](https://developer.paddle.com/paddle-js/methods/paddle-checkout-open/).

### Example:
HTML
```html
<form id="apphud-payment-form">
    <div id="payment-element">
        <!-- Paddle checkout is opened after the user submits this form -->
    </div>
    <button id="submit" type="submit">Subscribe</button>
    <div id="error-message">
        <!-- here will be printed form validation errors -->
    </div>
</form>
```
JS
```javascript
const form = document.getElementById("apphud-payment-form");

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  await apphud.paymentForm({
    id: "apphud-payment-form",
    paymentProvider: "paddle",
  });
});
```

### Stripe

Use the same form markup (`apphud-payment-form`, `payment-element`, `submit`, `error-message`). `paymentForm()` mounts the Stripe Payment Element and attaches a submit handler. The SDK creates the subscription when the user clicks Subscribe. Call `paymentForm()` again after `selectPlacementProduct()` when the selected product changes, so the mounted form matches the new product.

**Parameters:**
- `id` *(string, required for Paddle)*: DOM id of the payment form. Passed to Paddle as `frameTarget`.
- `paymentProvider`: Payment provider to use (`"stripe"` or `"paddle"`).
- `successUrl`: Redirect URL after successful payment.
- `failureUrl`: Redirect URL after payment failure.
- `stripeMetadata` *(Stripe only)*: Custom metadata for Stripe objects, for example to find the user from your own Stripe webhooks.
  - `customer`: sent to the Stripe Customer.
  - `subscription`: sent to the Stripe Subscription for a recurring price, or to the Invoice for a one-time price.

#### Stripe metadata

```js
apphud.paymentForm({
  paymentProvider: "stripe",
  stripeMetadata: {
    customer: { userId: me.id },
    subscription: { user: me.id, type: "self" },
  },
});
```

Rules:
- Each object must be flat. Numbers and booleans are converted to strings.
- `null`, `undefined`, `NaN`, `Infinity`, empty strings, nested objects and arrays are dropped silently.
- Keys that start with `apphud_` are reserved. The SDK drops them and writes a warning to the console.
- When Amplitude is on the page, the SDK adds `amplitude_id`. It replaces an `amplitude_id` key of your own.

Limits (checked by the server):
- At most 40 keys per object, `amplitude_id` included.
- Keys: 1 to 40 characters, without `[` or `]`. Some key names are reserved (for example `hash`, `to_hash`, `send`).
- Values: up to 500 characters (`amplitude_id`: up to 100).

**Rejected metadata.** If the metadata breaks a limit, the server rejects it (HTTP 422 with code `invalid_metadata`) and checkout stops. The SDK does not switch to another Stripe account, because it would reject the same metadata. Instead it:
- writes the reason to the console, for example `metadata: key is reserved: hash`;
- emits `payment_failure` with `{ error, code: "invalid_metadata", message }`;
- shows the buyer "Payment could not be processed. Please contact support." and keeps this message on the form;
- calls `buttonStateSetter("error")` if you passed one; otherwise disables the pay button of a card form;
- ignores further clicks on the pay button and the Apple Pay button of that form.

```js
apphud.on("payment_failure", ({ event }) => {
  if (event?.code === "invalid_metadata") {
    console.error("Fix stripeMetadata:", event.message);
  }
});
```

**Limitation:** The SDK sends `stripeMetadata.customer` when the form is shown. On one page the Stripe Customer is requested once, by the form that is shown first, and reused by all payment forms. Pass the same `stripeMetadata.customer` to every `paymentForm()` call on the page, and know it before the first call: later changes on the same page are not sent. On a later page load the SDK sends it again, and the server merges it into the existing Stripe Customer: changed values are updated, keys you no longer pass stay on the customer. Use the same key names in every session, because Stripe allows at most 50 keys per object; if a merge fails, the purchase continues and the customer keeps its old keys. `stripeMetadata.subscription` is read when the subscription is created, so the latest value is used.

---

## Handling Placements

Placements are used to group products and paywalls. Use `currentPlacement` and related methods to manage placements.

### Example:
```javascript
const currentPlacement = apphud.currentPlacement();
console.log("Current placement:", currentPlacement.identifier);
```

## Working with `data-aph-var`

The `data-aph-var` attribute in the Apphud SDK allows you to dynamically display variables from selected products or specific placements. This is especially useful for personalizing the user interface with real-time product details such as prices, descriptions, or other properties.

### Syntax

The syntax for `data-aph-var` is:

```
data-aph-var="placement_identifier,productIndex,varName"
```

**Parameters:**
- `placement_identifier` *(string)*: The identifier of the placement where the product resides.
    - Omit this value if you want to work with the currently selected placement.
- `productIndex` *(number)*: The index of the product within the placement.
    - Use `-1` to refer to the currently selected product.
- `varName` *(string)*: The name of the variable to display.

### Displaying Variables from the Selected Product

To display a variable from the currently selected product, set `placement_identifier` to an empty string or omit it, and set `productIndex` to `-1`. For example:

```html
<span data-aph-var=",-1,varName"></span>
```

In this example:
- `varName` will be replaced by the corresponding variable value from the selected product.

### Example Usage

Here's an example of how you might use `data-aph-var` in your HTML:

```html
<div>
  <p>Old Price: <span data-aph-var=",-1,old-price"></span></p>
  <p>New Price: <span data-aph-var=",-1,new-price"></span></p>
</div>
```

### Displaying Variables from a Specific Product

If you want to display a variable from a specific product (rather than the currently selected one), specify the `placement_identifier` and `productIndex`. For example:

```html
<div>
  <p>Old Price: <span data-aph-var="main_web,0,old-price"></span></p>
  <p>New Price: <span data-aph-var="main_web,0,new-price"></span></p>
</div>
```

### Dynamic Updates

The Apphud SDK provides the method `apphud.operateVariables()` to automatically update all elements with `data-aph-var` attributes based on the current state. Call this method after changing the selected product to refresh the displayed variables.

### Example JavaScript

Here's an example of updating variables dynamically when the product is changed:

```javascript
// Update variables after selecting a product
apphud.selectPlacementProduct("main_web", 1); // Select a product
apphud.operateVariables(); // Refresh displayed variables
```

By using `data-aph-var` effectively, you can create a highly dynamic and personalized user experience by displaying product-specific data in real-time.


## Listening to Events with `apphud.on`

The `apphud.on` method allows you to listen for lifecycle events emitted by the Apphud SDK. This is useful for reacting to specific moments in the SDK's lifecycle, such as when it has been initialized or when a payment form is ready.

### Syntax

```javascript
apphud.on(eventName, callback);
```

**Parameters:**
- `eventName` *(string)*: The name of the lifecycle event you want to listen to.
- `callback` *(function)*: The function to execute when the event is emitted. The callback receives an event object as its parameter.

### Available Events

The following lifecycle events can be listened to:

- **`"ready"`**: Triggered when the SDK is fully initialized and ready to use.
- **`"payment_form_initialized"`**: Triggered when the payment form has been successfully initialized.
- **`"payment_form_ready"`**: Triggered when the payment form is fully ready and displayed to the user.
- **`"payment_success"`**: Triggered after a successful payment.
- **`"payment_failure"`**: Triggered when a payment fails.
- **`"product_changed"`**: Triggered when user chooses product.

### Example Usage

Here's an example of how to listen for events and handle them using `apphud.on`:

```javascript
// Listen for when the SDK is initialized
apphud.on("ready", () => {
  console.log("Apphud SDK ready!");
  // You can start using SDK methods now
});

// Listen for when the payment form is ready
apphud.on("payment_form_ready", (event) => {
  console.log("Payment form is ready:", event);
});

// Listen for successful payments
apphud.on("payment_success", (event) => {
  console.log("Payment was successful:", event);
  alert("Thank you for your purchase!");
});

// Listen for failed payments
apphud.on("payment_failure", (event) => {
  console.error("Payment failed:", event);
  alert("Unfortunately, the payment failed. Please try again.");
});
```

By using these event listeners, you can create a seamless user experience by responding dynamically to changes in the Apphud SDK lifecycle.

---

## Debugging

Enable debugging by setting `debug: true` during initialization. Logs will appear in the browser console.

---

This guide provides an overview of how to use the ApphudSDK for common tasks. For advanced features and configurations, refer to the SDK's full API documentation.
