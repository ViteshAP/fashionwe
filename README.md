# Fashionwe

Fashionwe is a Flask and SQLite storefront for women, men, and kids. It keeps the existing visual identity and uses product, order, customer, and admin data from the same SQLite database.

## Run locally on Windows

1. Create and activate a Python virtual environment.
2. Install dependencies with `python -m pip install -r requirements.txt`.
3. Copy `.env.example` to `.env` and set a random `FASHIONWE_SECRET_KEY` (generate one with `python -c "import secrets; print(secrets.token_urlsafe(48))"`).
4. Run `python app.py` and open `http://127.0.0.1:5000`.
5. Create an administrator with `python scripts/create_admin.py admin@example.com`. The command prompts for a strong password; there is no public admin registration route.

The app binds to localhost and runs with Flask debug mode disabled. For production, set `ENVIRONMENT=production`, use a persistent database path, set a secret of at least 32 characters, serve behind one trusted HTTPS reverse proxy, and ensure the proxy overwrites forwarded headers. The app uses secure host-only cookies and HTTPS redirects in production.

## Deploy on Render

The included `render.yaml` configures a free demo web service. Connect the GitHub repository to Render and create the service from the Blueprint. Render generates `FASHIONWE_SECRET_KEY` during service creation. The demo stores its SQLite database and uploaded product images in temporary storage; customer accounts, orders, and uploaded images can disappear when Render restarts, redeploys, or spins the service down. Do not use this free setup for real customers or orders. A persistent disk requires a paid web service.

## Storefront

All product pages load current products, categories, image paths, stock, prices, and active offers from `GET /api/products`. Product detail pages use the `?id=` product identifier. Mobile pages use the shared accessible menu. Product cards support direct checkout, a persistent local browser bag, and a persistent local browser wishlist. Cart quantities are capped by current stock and ten units. Checkout is per item, matching the existing one-product-per-order SQLite model.

A signed-in customer can place an order through the delivery form. State selection populates only that state's districts from `public/delivery-districts.json`; the server independently validates the state/district pair, delivery fields, price and offer, then decrements stock transactionally. Orders require an idempotency key and are tied to the customer session. The confirmation page shows an order reference. No payment provider is configured: new orders start with a separate `payment_status` of `unpaid`, no payment is collected, and card details are never requested or stored.

The cart and wishlist are browser-local and do not sync across devices. The bag checks out one item per order rather than creating a multi-item order. A multi-item order model, customer order history, email/SMS notifications, and payment processing need additional product/service configuration.

## Admin dashboard

The private dashboard is at `/admin/`, separate from customer authentication, and is not linked in the storefront. Admin writes require an authenticated admin session, same-origin `Origin`, and CSRF token. Admin sessions use a separate HttpOnly cookie, a 30-minute idle timeout, and an 8-hour absolute lifetime.

For deployments without shell access, set `FASHIONWE_ADMIN_EMAIL` and `FASHIONWE_ADMIN_PASSWORD` as private environment variables before the first database initialization. The app creates this admin only when the admins table is empty. Use a strong password of 14-128 characters and keep both values private. On Render's free demo, the database is temporary; keep these variables set so the admin is recreated if the instance's database resets.

Admins can create and edit products, set up to 20 custom size names and a separate stock count for each size, upload JPEG/PNG/WebP images (re-encoded to JPEG after validation), update price/offers, archive and restore products, and delete products that have no order history. Customers see each size's current availability, and checkout reserves and validates stock only for the selected size. The selected size is saved in the order. Archived products are hidden from the storefront while their order history is preserved. The dashboard also manages store contact details, lists orders with customer and delivery information, updates fulfillment and payment status, and shows basic order/payment totals. An administrator may manually mark an order paid or unpaid after external verification; the change is audited and does not process a payment. No gateway is connected. Cancelling a placed or processing order restores stock to the ordered size once. Do not mark an order paid until the payment has been independently verified.

The admin order list includes delivery information, so protect administrator accounts, database backups, and access to the dashboard. The admin API is private and no-store. Product images are stored in `public/product-images`; back up that directory together with the database.

## Security and operations

Passwords use Argon2id; customer/admin sessions are opaque random tokens stored as hashes. Authentication and admin writes use CSRF and same-origin checks, and login/order endpoints have rate limits. SQL reads and writes use bound parameters. Product uploads are decoded and re-encoded with file size and pixel limits. Security response headers and a restrictive content security policy are enabled.

Rate limits are process-local, and SQLite plus local image storage are intended for a single app instance. Use a shared rate-limit store and shared database/object storage before horizontal scaling. Keep secrets in `.env` or deployment environment variables; do not commit `.env`.

## Checks

Run the automated suite with `python -m unittest discover -s tests`. Python syntax can be checked with `python -m py_compile app.py scripts/create_admin.py`. There is no npm manifest in this Flask project.
