# Codex prompt: Buy button + sign-in popup + delivery details

Unzip this folder into the repo root (you get ./buy-addon/), then paste everything below the line into Codex.

---

You are a senior full-stack engineer with a security focus. Work inside this existing repository for "fashionwe", an online fashion store.

GOAL
Show products with a "Buy" button. When a visitor clicks Buy:
- If they are NOT signed in: open the existing sign-in popup (the one anchored at the top-right of the header) with the message "Sign in to buy {product name}." After they sign in or sign up, continue the same purchase automatically. If they close the popup without signing in, do nothing: stay on the page, no order.
- If they ARE signed in: do NOT show the popup. Go straight to the checkout form.
- A sign-in popup must never appear for a signed-in visitor.
- The checkout form (a modal dialog) asks for, in this order: quantity, mobile number, country, state, district, area or locality, door or flat number, pincode, nearby landmark (optional). The order is placed only when the details are valid.

PREREQUISITES (check first, do not rebuild if present)
- Customer auth already exists: GET /api/auth/me (200 = signed in, 401 = not), GET /api/auth/csrf, login/register/logout, cookie sessions, and the top-right sign-in popup. If the popup does not exist yet, stop and tell me.
- A products table with price_minor, stock, offer_label, offer_percent, offer_ends_at, and GET /api/products (from the admin add-on). If missing, create them in the same shape (price in integer minor units: 49900 = 499.00).

REFERENCE IMPLEMENTATION (already written and tested; read it first)
./buy-addon:
- server/orders.js        POST /api/orders, GET /api/orders/form-options (atomic stock decrement, server-side pricing, delivery validation, idempotency, rate limit)
- public/shop/buy.js      product cards, Buy button, checkout form, sign-in check
- public/shop/buy.css     styles matching the site (off-white, Playfair Display + DM Sans, square corners)
- tests/orders.smoke.js   41 server checks
- tests/buy-ui.smoke.js   23 front-end flow checks (jsdom)

STEP 0 - INSPECT FIRST
Read the repo (framework, how the server is started, how auth middleware and CSRF work). Post a short plan before writing code. Do not touch unrelated pages or styles.

DELIVERY DETAILS (validated on the server; the browser checks are only for friendly messages)
- Mobile: Indian mobile, 10 digits starting 6-9; accept an optional +91 / 91 / 0 prefix and spaces or dashes; store normalised as +91XXXXXXXXXX.
- Country: dropdown. Only "India" for now. Add another country only together with its own phone and postcode rules.
- State: dropdown of all 28 states and 8 union territories, validated against the same list (served by GET /api/orders/form-options so the list lives in one place).
- District: text, 2-60 characters. Area or locality: text, 2-100. Door or flat number: 1-30 characters (letters, digits, space and / - , . # ( ) only).
- Pincode: exactly 6 digits, first digit 1-9.
- Nearby landmark: optional, up to 100 characters.
- Text fields accept any language (including Tamil and other Indian scripts) but reject < > and control characters. Reject unknown fields.
- Errors return { error, field } so the form can focus the broken field. The form stays open with everything the customer typed; it closes only on success, or when stock ran out or the session ended (then show the message on the page).
- The form uses proper autocomplete attributes (tel, country-name, address-level1, address-level2, address-line1, address-line2, postal-code), visible labels, aria-live errors, aria-invalid on the broken field, and is one column on phones.
- Save the details on the order as a snapshot (ship_* columns). Upgrade an existing orders table without losing rows.

WIRING TASKS
1. Server: call mountOrders(app, db, { requireUser, requireCsrf }) using the REPO'S EXISTING auth middleware. requireUser must set req.user = { id } or return 401; requireCsrf must reject a missing/invalid CSRF token. Do NOT create a second session system. Adapt user_id column type to the real users.id type.
2. Storefront: replace the "New pieces are on their way." placeholder with <div id="product-grid"></div> (add data-category="women|men|kids" on the Women/Men/Kids pages; Home and Shop all show everything). Load buy.css and buy.js (no inline scripts). buy.js already shows the same empty-state message when there are no products.
3. Sign-in popup: make it work with these three DOM events, without changing how it looks otherwise.
   - Listen for `fashionwe:login-required` on document. Set `event.detail.handled = true` synchronously, open the popup, and show `event.detail.message` above the form (render with textContent).
   - After a successful login OR sign-up: close the popup, update the header ("Hi, {name}"), and dispatch `document.dispatchEvent(new CustomEvent('fashionwe:login-success'))`.
   - If the popup is closed (Esc, outside click, close button) without signing in: dispatch `fashionwe:login-cancelled`. Never dispatch both for one opening.
   - Match the real response shapes: /api/auth/csrf must return { token } (or { csrfToken }) and the header name must be what the CSRF middleware expects; adjust buy.js if different.
4. Currency: buy.js formats with INR / en-IN. Keep unless the site uses something else.

SECURITY AND PRIVACY (all mandatory)
- The client sends only { product_id, quantity, delivery }. Price, offer and totals are ALWAYS computed on the server from the database. Strict zod schemas.
- Stock is decremented in the same transaction as the order insert, with `stock >= quantity` in the WHERE clause, so two buyers can never oversell the last item. With Postgres use a transaction + atomic UPDATE (or SELECT ... FOR UPDATE).
- Idempotency-Key header required (16-64 chars) and unique per user, so a double-click or retry never creates two orders.
- Order route requires: signed-in user, CSRF token, same-origin check, JSON body under 10kb, Cache-Control: no-store. Rate limit 20 orders per hour per user, counting only orders that went through (typos in the form must not use up the limit).
- Phone and address are personal data. Collect only what is listed, never log them, never put them in URLs, error messages or analytics, never return another customer's details. No public route and no admin route may read the orders table. Say in the README that backups of this data must be protected.
- Render all text with textContent, never innerHTML. Parameterized SQL only. No hardcoded secrets, no third-party scripts or trackers.

TESTS
Port tests/orders.smoke.js and tests/buy-ui.smoke.js to the repo's test runner (or keep them). They must still cover: not signed in = 401; no CSRF = 403; foreign Origin = 403; client-sent price rejected; quantity bounds; unknown product 404; every delivery rule above (bad phone, bad pincode, unknown state, wrong country, empty door number, markup in area, extra fields); invalid details never change stock; phone normalised; landmark optional; live offer applied and expired offer ignored; same Idempotency-Key replay does not take stock twice; oversell = 409; 5 buyers for 3 pieces = exactly 3 orders and stock never negative; rate limit 429; popup requested only when signed out; popup closed = no order; purchase continues after sign-in; form stays open on a field error and keeps typed values.
Run tests and linter, run `npm audit`, and report the results.

DELIVERABLES
Working code, passing tests, a short README section "Buying", and a summary of files changed and decisions made.

RULES
If anything is ambiguous, choose the safest option and say so in the summary.

NOT IN THIS STEP (say so in the summary; do not half-build)
- Payment: this records the order as "placed" and takes stock; nothing is charged.
- A way for staff to SEE orders and addresses. The admin add-on deliberately cannot view orders.
- Multi-item Bag, "My orders" page, order emails.

PHASE 2 (only after I ask)
1. Payment gateway for India (e.g. Razorpay with UPI/cards): create the order as "pending_payment", hold stock for 15 minutes, confirm only after a verified server-side webhook (verify the signature), release stock when the hold expires.
2. A separate, locked-down "fulfilment" role that can view orders and mark them shipped, without being able to change prices or stock.
3. Saved addresses that pre-fill the form, pincode-to-state check, Bag with several items, "My orders" page, confirmation email or SMS.
