// Product cards + Buy button + checkout form. Sign-in is requested ONLY when the visitor is not signed in.
// Talks to the existing sign-in popup through 3 DOM events (see BUY_PROMPT.md):
//   fashionwe:login-required  (sent by this file, detail: { message, handled })
//   fashionwe:login-success   (sent by the sign-in popup after a successful login/sign-up)
//   fashionwe:login-cancelled (sent by the sign-in popup when it is closed without signing in)
(() => {
  const grid = document.querySelector('#product-grid');
  if (!grid) return;
  const fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }); // change currency here
  const money = (minor) => fmt.format(minor / 100);
  const live = (p) => p.offer_percent && (!p.offer_ends_at || new Date(p.offer_ends_at) > new Date());
  const unit = (p) => (live(p) ? Math.round((p.price_minor * (100 - p.offer_percent)) / 100) : p.price_minor);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  let status = document.querySelector('#shop-status');
  if (!status) {
    status = el('p', 'shop-status'); status.id = 'shop-status';
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); grid.before(status);
  }
  const say = (text, bad) => { status.textContent = text; status.classList.toggle('bad', !!bad); };

  async function json(url, opts) {
    const res = await fetch(url, { credentials: 'same-origin', ...opts });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Something went wrong. Try again.'); e.status = res.status; e.field = data.field; throw e; }
    return data;
  }
  async function signedIn() { try { await json('/api/auth/me'); return true; } catch { return false; } }
  let formOptionsCache; const formOptions = async () => (formOptionsCache ??= await json('/api/orders/form-options'));

  // Ask the sign-in popup to open and wait until the person signs in (true) or closes it (false).
  function requireLogin(message) {
    return new Promise((resolve) => {
      const finish = (ok) => {
        document.removeEventListener('fashionwe:login-success', onYes);
        document.removeEventListener('fashionwe:login-cancelled', onNo);
        resolve(ok);
      };
      const onYes = () => finish(true), onNo = () => finish(false);
      document.addEventListener('fashionwe:login-success', onYes);
      document.addEventListener('fashionwe:login-cancelled', onNo);
      const detail = { message, handled: false };
      document.dispatchEvent(new CustomEvent('fashionwe:login-required', { detail }));
      if (!detail.handled) { say('Sign-in is not available right now. Please try again later.', true); finish(false); }
    });
  }

  // Quick checks for a friendly message; the server repeats every rule and is the one that decides.
  function validate(v) {
    if (!/^(\+91|91|0)?[6-9]\d{9}$/.test(v.phone.replace(/[\s\-()]/g, ''))) return ['phone', 'Enter a valid 10-digit mobile number'];
    if (!v.state) return ['state', 'Select your state'];
    if (v.district.trim().length < 2) return ['district', 'Enter your district'];
    if (v.area.trim().length < 2) return ['area', 'Enter your area or locality'];
    if (!v.door_no.trim()) return ['door_no', 'Enter your door or flat number'];
    if (!/^[1-9]\d{5}$/.test(v.pincode.trim())) return ['pincode', 'Enter a 6-digit pincode'];
    return null;
  }

  const control = (tag, name, attrs = {}) => {
    const c = el(tag); c.name = name; c.id = `co-${name}`;
    for (const [k, v] of Object.entries(attrs)) c.setAttribute(k, v);
    return c;
  };
  const labelled = (text, c, optional) => { const l = el('label'); l.append(el('span', null, optional ? `${text} (optional)` : text), c); return l; };

  // Checkout form. Stays open while errors are fixed. Resolves with the order response, or null if cancelled.
  async function checkout(p) {
    const opts = await formOptions();
    return new Promise((resolve, reject) => {
      const dlg = el('dialog', 'buy-dialog'); dlg.setAttribute('aria-labelledby', 'buy-title');
      const form = el('form', 'buy-form'); form.noValidate = true;
      const title = el('h2', null, `Buy ${p.name}`); title.id = 'buy-title';
      const each = el('p', 'buy-each', live(p) ? `${money(unit(p))} each (${p.offer_label}: ${p.offer_percent}% off)` : `${money(unit(p))} each`);
      const error = el('p', 'buy-error'); error.setAttribute('role', 'alert');

      const qty = control('select', 'quantity');
      for (let i = 1; i <= Math.min(10, p.stock); i++) qty.append(new Option(String(i), String(i)));
      const phone = control('input', 'phone', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxlength: '20', placeholder: '98765 43210' });
      const country = control('select', 'country', { autocomplete: 'country-name' });
      opts.countries.forEach((c) => country.append(new Option(c, c)));
      const state = control('select', 'state', { autocomplete: 'address-level1' });
      state.append(new Option('Select state', '')); opts.states.forEach((s) => state.append(new Option(s, s)));
      const district = control('input', 'district', { type: 'text', maxlength: '60', autocomplete: 'address-level2' });
      const area = control('input', 'area', { type: 'text', maxlength: '100', autocomplete: 'address-line2' });
      const door = control('input', 'door_no', { type: 'text', maxlength: '30', autocomplete: 'address-line1' });
      const pin = control('input', 'pincode', { type: 'text', inputmode: 'numeric', maxlength: '6', autocomplete: 'postal-code' });
      const mark = control('input', 'landmark', { type: 'text', maxlength: '100' });

      const fields = el('div', 'buy-fields');
      fields.append(labelled('Quantity', qty), labelled('Mobile number', phone), labelled('Country', country), labelled('State', state),
        labelled('District', district), labelled('Area or locality', area), labelled('Door or flat number', door),
        labelled('Pincode', pin), labelled('Nearby landmark', mark, true));
      const total = el('p', 'buy-total');
      const refresh = () => { total.textContent = `Total ${money(unit(p) * Number(qty.value))}`; };
      qty.addEventListener('change', refresh); refresh();

      const submit = el('button', 'primary', 'Place order'); submit.type = 'submit';
      const cancel = el('button', 'ghost', 'Cancel'); cancel.type = 'button'; cancel.addEventListener('click', () => dlg.close('cancel'));
      const actions = el('div', 'buy-actions'); actions.append(cancel, submit);
      form.append(title, each, error, fields, total, actions); dlg.append(form); document.body.append(dlg);

      const key = crypto.randomUUID(); // same key for retries inside this form, so one click never means two orders
      let result = null, failure = null;
      const fail = (field, message) => {
        error.textContent = message;
        form.querySelectorAll('[aria-invalid]').forEach((n) => n.removeAttribute('aria-invalid'));
        const c = field && form.elements[field];
        if (c && c.focus) { c.setAttribute('aria-invalid', 'true'); c.focus(); }
      };
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); error.textContent = '';
        const v = Object.fromEntries(new FormData(form));
        const bad = validate(v); if (bad) return fail(...bad);
        submit.disabled = true;
        try {
          const csrf = await json('/api/auth/csrf');
          result = await json('/api/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf.token ?? csrf.csrfToken, 'Idempotency-Key': key },
            body: JSON.stringify({ product_id: p.id, quantity: Number(v.quantity), delivery: {
              phone: v.phone, country: v.country, state: v.state, district: v.district, area: v.area,
              door_no: v.door_no, pincode: v.pincode, landmark: v.landmark } }),
          });
          dlg.close('ok');
        } catch (err) {
          if (err.status === 400) fail(err.field, err.message);   // fixable: keep the form open with what they typed
          else { failure = err; dlg.close('error'); }              // sold out, session ended, etc.
        } finally { submit.disabled = false; }
      });
      dlg.addEventListener('close', () => { dlg.remove(); if (failure) reject(failure); else resolve(result); });
      dlg.showModal();
    });
  }

  async function buy(p, btn) {
    btn.disabled = true; say('');
    try {
      if (!(await signedIn()) && !(await requireLogin(`Sign in to buy ${p.name}.`))) return; // closed the popup: stay here
      const out = await checkout(p);
      if (!out) return;
      const o = out.order, a = out.ship_to;
      say(`Order #${o.id} placed: ${o.quantity} x ${o.product_name}, ${money(o.total_minor)}. Delivering to ${a.door_no}, ${a.area}, ${a.district}, ${a.state} - ${a.pincode}.`);
      await load();
    } catch (e) {
      say(e.status === 401 ? 'Your session ended. Press Buy to sign in again.' : e.message, true);
      if (e.status === 409) await load().catch(() => {});
    } finally { if (btn.isConnected) btn.disabled = false; }
  }

  function card(p) {
    const c = el('article', 'card');
    const price = el('p', 'price');
    if (live(p)) price.append(el('s', null, money(p.price_minor)), ' ', el('strong', null, money(unit(p))), ' ', el('span', 'badge', `${p.offer_label}: ${p.offer_percent}% off`));
    else price.append(el('strong', null, money(p.price_minor)));
    const left = el('p', 'stock', p.stock === 0 ? 'Sold out' : p.stock <= 5 ? `Only ${p.stock} left` : 'In stock');
    const btn = el('button', 'primary', p.stock === 0 ? 'Sold out' : 'Buy');
    btn.disabled = p.stock === 0; btn.setAttribute('aria-label', `Buy ${p.name}`);
    btn.addEventListener('click', () => buy(p, btn));
    c.append(el('h3', null, p.name), el('p', 'cat', p.category), price, left, btn);
    return c;
  }

  async function load() {
    let list = await json('/api/products');
    if (grid.dataset.category) list = list.filter((p) => p.category === grid.dataset.category);
    grid.replaceChildren(...(list.length ? list.map(card) : [el('p', 'empty', 'New pieces are on their way.')]));
  }
  load().catch(() => say('Could not load products. Refresh to try again.', true));
})();
