(() => {
  let csrf = '';
  const $ = (s) => document.querySelector(s);
  const show = (id) => { $('#login').hidden = id !== 'login'; $('#app').hidden = id !== 'app'; };
  const say = (el, text, ok) => { el.textContent = text; el.classList.toggle('ok', !!ok); };

  async function api(path, method = 'GET', body) {
    const res = await fetch('/api/admin' + path, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/login') { show('login'); throw new Error('Your session ended. Sign in again.'); }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  const money = (minor) => (minor / 100).toFixed(2);
  const toMinor = (v) => Math.round(parseFloat(v) * 100);
  const localInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16) : '');

  function cell(...kids) { const td = document.createElement('td'); td.append(...kids); return td; }
  function field(type, value, attrs = {}) {
    const i = document.createElement('input'); i.type = type; i.value = value ?? '';
    Object.entries(attrs).forEach(([k, v]) => i.setAttribute(k, v)); return i;
  }

  function row(p) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = `${p.name} (${p.category})`;
    const price = field('number', money(p.price_minor), { min: 0, step: '0.01', 'aria-label': `Price for ${p.name}` });
    const stock = field('number', p.stock, { min: 0, step: 1, 'aria-label': `Stock left for ${p.name}` });
    const label = field('text', p.offer_label, { maxlength: 60, 'aria-label': `Offer name for ${p.name}` });
    const pct = field('number', p.offer_percent, { min: 1, max: 90, step: 1, 'aria-label': `Discount percent for ${p.name}` });
    const ends = field('datetime-local', localInput(p.offer_ends_at), { 'aria-label': `Offer end for ${p.name}` });
    const save = document.createElement('button'); save.textContent = 'Save changes';
    save.onclick = async () => {
      save.disabled = true;
      try {
        const hasOffer = label.value.trim() && pct.value;
        await api('/products/' + p.id, 'PATCH', {
          price_minor: toMinor(price.value), stock: parseInt(stock.value, 10),
          offer: hasOffer ? { label: label.value.trim(), percent: parseInt(pct.value, 10), ends_at: ends.value ? new Date(ends.value).toISOString() : null } : null,
        });
        say($('#app-msg'), `Saved ${p.name}.`, true);
      } catch (e) { say($('#app-msg'), e.message); }
      save.disabled = false;
    };
    tr.append(name, cell(price), cell(stock), cell(label), cell(pct), cell(ends), cell(save));
    return tr;
  }

  async function load() {
    const list = await api('/products');
    const body = $('#rows'); body.replaceChildren(...list.map(row));
    if (!list.length) say($('#app-msg'), 'No products yet. Add your first one above.', true);
  }

  async function enter(me) {
    csrf = me.csrf; $('#who').textContent = me.email; show('app');
    try { await load(); } catch (e) { say($('#app-msg'), e.message); }
  }

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button'), msg = f.querySelector('.msg');
    btn.disabled = true; say(msg, '');
    try { const me = await api('/login', 'POST', { email: f.email.value, password: f.password.value }); f.reset(); await enter(me); }
    catch (err) { say(msg, err.message); }
    btn.disabled = false;
  });

  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try {
      await api('/products', 'POST', { name: f.name.value, category: f.category.value, price_minor: toMinor(f.price.value), stock: parseInt(f.stock.value, 10) });
      f.reset(); say($('#app-msg'), 'Product added.', true); await load();
    } catch (err) { say($('#app-msg'), err.message); }
  });

  $('#logout').onclick = async () => { try { await api('/logout', 'POST'); } catch {} csrf = ''; show('login'); };

  fetch('/api/admin/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null))
    .then((me) => (me ? enter(me) : show('login'))).catch(() => show('login'));
})();
