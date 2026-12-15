# buy-addon
1. Unzip into your repo root (you get ./buy-addon/).
2. Server: `require('./buy-addon/server/orders').mountOrders(app, db, { requireUser, requireCsrf })`
3. Page: add `<div id="product-grid"></div>`, `<link rel="stylesheet" href="/shop/buy.css">`, `<script src="/shop/buy.js" defer></script>`
4. Sign-in popup must handle the 3 events listed at the top of public/shop/buy.js.
5. Give BUY_PROMPT.md to Codex to wire it into your real stack.
