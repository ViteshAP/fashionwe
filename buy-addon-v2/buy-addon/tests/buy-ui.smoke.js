// Checks the front-end flow in a fake browser: popup only when signed out, checkout form fields, errors keep the form open.
const { JSDOM } = require('jsdom'); const fs = require('fs'); const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../public/shop/buy.js'), 'utf8');
const products = [{ id: 1, name: 'Linen Shirt', category: 'men', price_minor: 100000, stock: 4, offer_label: null, offer_percent: null, offer_ends_at: null },
  { id: 2, name: 'Sold Tee', category: 'kids', price_minor: 5000, stock: 0, offer_label: null, offer_percent: null, offer_ends_at: null }];
const good = { quantity: '2', phone: '98765 43210', country: 'India', state: 'Tamil Nadu', district: 'Test District', area: 'Test Area', door_no: '12/4B', pincode: '600001', landmark: '' };
const t = (name, got, want) => console.log(got === want ? 'PASS' : 'FAIL', name, got === want ? '' : `(got ${got}, want ${want})`);
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

async function scenario({ signedIn, loginResult, ordersReply }) {
  const dom = new JSDOM('<main><div id="product-grid"></div></main>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window; const calls = []; let loginAsked = 0, loginMessage = '', posted = null;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function (v) { this.open = false; if (v !== undefined) this.returnValue = v; this.dispatchEvent(new w.Event('close')); };
  w.fetch = async (url, opts = {}) => {
    calls.push(url); const ok = (d) => ({ ok: true, status: 200, json: async () => d }); const no = (s, d = {}) => ({ ok: false, status: s, json: async () => d });
    if (url === '/api/products') return ok(products);
    if (url === '/api/orders/form-options') return ok({ countries: ['India'], states: ['Kerala', 'Tamil Nadu'] });
    if (url === '/api/auth/me') return signedIn.v ? ok({ user: { name: 'A' } }) : no(401);
    if (url === '/api/auth/csrf') return ok({ token: 'tok' });
    if (url === '/api/orders') {
      posted = JSON.parse(opts.body); const r = ordersReply?.();
      if (r) return no(r.status, r.body);
      return ok({ order: { id: 7, quantity: posted.quantity, product_name: 'Linen Shirt', total_minor: 200000 }, ship_to: { ...posted.delivery, landmark: null } });
    }
  };
  w.document.addEventListener('fashionwe:login-required', (e) => { e.detail.handled = true; loginAsked++; loginMessage = e.detail.message;
    setTimeout(() => { if (loginResult === 'success') { signedIn.v = true; w.document.dispatchEvent(new w.CustomEvent('fashionwe:login-success')); } else w.document.dispatchEvent(new w.CustomEvent('fashionwe:login-cancelled')); }, 5); });
  w.eval(src); await tick();
  const buttons = [...w.document.querySelectorAll('.card button')];
  const api = {
    w, calls, buttons, get loginAsked() { return loginAsked; }, get loginMessage() { return loginMessage; }, get posted() { return posted; },
    dlg: () => w.document.querySelector('dialog'),
    submit: async (vals) => { const f = w.document.querySelector('dialog form'); for (const [k, v] of Object.entries(vals)) f.elements[k].value = v;
      f.dispatchEvent(new w.Event('submit', { cancelable: true, bubbles: true })); await tick(40); },
    status: () => w.document.querySelector('#shop-status').textContent,
  };
  w.document.querySelector('.card button').click(); await tick(40);
  return api;
}
(async () => {
  let s = await scenario({ signedIn: { v: true } });
  t('renders 2 cards', s.buttons.length, 2); t('sold-out button disabled', s.buttons[1].disabled, true);
  t('signed in: NO sign-in popup', s.loginAsked, 0); t('signed in: checkout form opens', !!s.dlg(), true);
  t('form asks for every field, in order', [...s.dlg().querySelectorAll('[name]')].map((n) => n.name).join(','), 'quantity,phone,country,state,district,area,door_no,pincode,landmark');
  t('quantity limited to stock (4)', s.dlg().querySelector('[name=quantity]').options.length, 4);
  await s.submit({ ...good, phone: '12345' });
  t('bad phone: no order sent', s.calls.includes('/api/orders'), false); t('bad phone: message shown', /mobile number/.test(s.dlg().querySelector('.buy-error').textContent), true);
  await s.submit({ ...good, pincode: '60001' }); t('bad pincode: form stays open', !!s.dlg(), true);
  await s.submit({ ...good, state: '' }); t('no state chosen: no order sent', s.calls.includes('/api/orders'), false);
  await s.submit(good);
  t('good details: order sent with delivery', s.posted && s.posted.delivery.pincode === '600001' && s.posted.delivery.door_no === '12/4B' && s.posted.quantity === 2, true);
  t('form closes after order', !!s.dlg(), false); t('message says where it is delivered', /Order #7 placed.*Delivering to 12\/4B, Test Area, Test District, Tamil Nadu - 600001/.test(s.status()), true);

  s = await scenario({ signedIn: { v: false }, loginResult: 'success' });
  t('signed out: popup requested once', s.loginAsked, 1); t('popup message names the product', s.loginMessage, 'Sign in to buy Linen Shirt.');
  t('after sign-in the checkout form opens', !!s.dlg(), true); await s.submit(good); t('...and the order goes through', /Order #7 placed/.test(s.status()), true);

  s = await scenario({ signedIn: { v: false }, loginResult: 'cancel' });
  t('closed popup: no form, no order', !s.dlg() && !s.calls.includes('/api/orders'), true); t('closed popup: Buy re-enabled', s.buttons[0].disabled, false);

  s = await scenario({ signedIn: { v: true }, ordersReply: () => ({ status: 400, body: { error: 'Enter a 6-digit pincode', field: 'pincode' } }) });
  await s.submit(good); t('server rejects a field: form stays open', !!s.dlg(), true);
  t('server message shown next to the form', s.dlg().querySelector('.buy-error').textContent, 'Enter a 6-digit pincode'); t('typed values are kept', s.dlg().querySelector('[name=area]').value, 'Test Area');

  s = await scenario({ signedIn: { v: true }, ordersReply: () => ({ status: 409, body: { error: 'Only 1 left' } }) });
  await s.submit(good); t('sold out meanwhile: form closes, message shown', !s.dlg() && s.status() === 'Only 1 left', true);
  process.exit(0);
})();
