# Codex prompt: separate admin login for fashionwe

Paste everything below the line into Codex. Before that, unzip this folder into the repo root so the reference files exist at `./admin-addon/`.

---

You are a senior full-stack engineer with a security focus. Work inside this existing repository for "fashionwe", an online fashion store. The customer login/auth system already exists (or is being added); do NOT change it.

GOAL
Add a completely separate admin area. An admin signs in at /admin (not linked anywhere on the public site) and can ONLY:
1. Add a new product (name, category women/men/kids, price, stock).
2. Change an existing product's price.
3. Change an existing product's number of stock left.
4. Set, change or clear an existing product's current offer (offer name, discount percent 1-90, optional end date/time).

Admins must NOT be able to delete products, rename products, change categories, view or edit customers, or manage other admins. Enforce this on the server by validating with strict schemas that reject unknown fields. Hiding buttons in the UI is not enough.

REFERENCE IMPLEMENTATION (already written and smoke-tested)
Read ./admin-addon first:
- server/admin.js  (schema, admin auth, product routes, public read-only feed)
- scripts/create-admin.js  (admins are created only from the command line)
- public/admin/{index.html,admin.css,admin.js}  (dashboard UI)
- tests/admin.smoke.js  (24 end-to-end checks)
It assumes Node + Express 4 + better-sqlite3 + argon2 + zod + express-rate-limit. Dependencies to install: express better-sqlite3 argon2 zod express-rate-limit helmet.

STEP 0 - INSPECT FIRST
- Read the repo: framework, how pages are served, existing DB, existing products table or product data, existing CSS tokens.
- If the stack matches, copy the reference files into place (server/, scripts/, public/admin/, tests/) and call `mountAdmin(app, db)` from the main server file after the existing middleware.
- If the stack differs (Next.js, Fastify, Postgres, etc.), port the same logic and behavior to it. Keep every security property below.
- If a products table already exists, migrate it instead of duplicating it. Keep the money column as integer minor units (49900 = 499.00).
- Post a short plan of files to create/change before writing code. Do not touch unrelated pages or styles.

STOREFRONT WIRING
- The storefront should read products from GET /api/products (public, read-only). Show the price, "N left" (and "Sold out" at 0), and the current offer label with the discounted price calculated from offer_percent. Expired offers are hidden by the server.
- Do not expose any admin data on public routes.

SECURITY REQUIREMENTS (all mandatory)
Separation
- Own table (admins), own session table (admin_sessions), own cookie (__Host-admin_sid in production), own routes (/api/admin/*). Customer sessions must never grant admin access, and the reverse.
- No admin registration endpoint. Admins are created only with scripts/create-admin.js.
Passwords and login
- Argon2id (m=19456 KiB, t=2, p=1). Admin password min 14, max 128 characters.
- Identical error ("Incorrect email or password") and a dummy hash check for unknown emails, so timing does not reveal valid admin emails.
- Rate limit: 5 failed attempts per 15 min per email+IP, 20 per 15 min per IP, 429 with Retry-After. Temporary backoff only.
Sessions
- 32 random bytes; store only the SHA-256 hash. Fresh ID on every login. Cookie: HttpOnly, Secure (production), SameSite=Strict, Path=/.
- Idle timeout 30 min, absolute lifetime 8 h. Logout deletes the server-side session. Periodic cleanup of expired sessions.
CSRF and requests
- Every state-changing request needs the X-CSRF-Token header (token bound to the session, compared in constant time) AND an Origin header whose host matches the site.
- JSON only, body limit 10kb, strict zod schemas, parameterized SQL only, Cache-Control: no-store and X-Robots-Tag: noindex on admin routes.
- Strict CSP via helmet: no inline scripts or styles; allow Google Fonts only if the site already uses them. Render all data with textContent, never innerHTML.
Audit
- Log every admin change (who, what, before/after, when) to admin_audit. Never log passwords, session IDs or CSRF tokens.
Production
- Run behind HTTPS with `trust proxy` configured correctly. Add `/admin` to robots.txt Disallow only if you also keep it unlinked (robots.txt is not security).
- Secrets come from environment variables. Update .env.example. Never commit .env.

UI REQUIREMENTS
- Match the existing site design: warm off-white background, near-black text, Playfair Display headings, DM Sans body, square corners, 1px borders, no heavy shadows.
- Sign-in form; then a table of products with editable price, stock left, offer name, discount % and end date, plus a per-row "Save changes" button; an "Add a product" form; a "Sign out" button.
- Inline error and success messages in aria-live regions, disabled buttons while saving, visible focus, keyboard accessible, works on mobile (table scrolls horizontally).

TESTS (extend tests/admin.smoke.js or port to vitest/jest + supertest)
Must cover: unauthenticated access is 401; wrong password gives the generic error; login without Origin is 403; write without CSRF token is 403; add product; edit price and stock; set and clear offer; editing name or category is rejected; negative stock and price are rejected; there is no DELETE route; SQL injection text is stored safely; a customer session cannot call /api/admin/*; session ID is not stored raw; logout invalidates the session; rate limit returns 429.

DELIVERABLES
- Working code, tests passing, README section "Admin area" (create the first admin, env vars, HTTPS deployment, known limitations).
- Run tests and linter, run `npm audit`, and report the results.
- Final summary of files changed and security decisions.

RULES
- Do not hardcode secrets or add third-party scripts/trackers.
- If anything is ambiguous, choose the safest reasonable option and note it in the summary.

OPTIONAL PHASE 2 (only after everything above works)
- TOTP two-factor sign-in for admins (otplib), with 10 single-use recovery codes stored hashed.
- Admin "change password" that invalidates all of that admin's other sessions.
