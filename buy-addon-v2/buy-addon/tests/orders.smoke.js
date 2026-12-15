const express = require('express'), Database = require('better-sqlite3');
const { mountOrders } = require('../server/orders');
(async () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, category TEXT, price_minor INTEGER, stock INTEGER,
    offer_label TEXT, offer_percent INTEGER, offer_ends_at TEXT)`);
  const add = db.prepare('INSERT INTO products (name,category,price_minor,stock,offer_label,offer_percent,offer_ends_at) VALUES (?,?,?,?,?,?,?)');
  add.run('Linen Shirt', 'men', 100000, 10, null, null, null);                              // 1 plain
  add.run('Wool Coat', 'women', 200000, 5, 'Winter sale', 20, '2099-01-01T00:00:00.000Z');  // 2 live offer
  add.run('Old Offer Tee', 'kids', 50000, 5, 'Gone', 50, '2000-01-01T00:00:00.000Z');       // 3 expired offer
  add.run('Last Pieces', 'men', 10000, 3, null, null, null);                                 // 4 race test
  add.run('Bulk Socks', 'kids', 1000, 1000, null, null, null);                               // 5 rate-limit test
  add.run('Address Tests', 'men', 1000, 100, null, null, null);                              // 6 delivery-detail tests
  const auth = {
    requireUser: (req, res, next) => { const m = /(?:^|;\s*)u=(\w+)/.exec(req.headers.cookie || ''); if (!m) return res.status(401).json({ error: 'Not signed in' }); req.user = { id: m[1] }; next(); },
    requireCsrf: (req, res, next) => (req.get('x-csrf-token') === 'tok' ? next() : res.status(403).json({ error: 'Bad CSRF' })),
  };
  const app = express(); mountOrders(app, db, auth);
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const addr = { phone: '98765 43210', country: 'India', state: 'Tamil Nadu', district: 'Test District', area: 'Test Area', door_no: '12/4B', pincode: '600001', landmark: 'Near Test Temple' };
  const ord = (pid, quantity, d = {}, extra = {}) => ({ product_id: pid, quantity, delivery: { ...addr, ...d }, ...extra });
  let n = 0; const key = () => `key-${++n}-abcdefghijklmnop`;
  const buy = async (body, o = {}) => {
    const h = { 'Content-Type': 'application/json', Origin: o.origin ?? base, 'Idempotency-Key': o.key ?? key() };
    if (o.user !== null) h.Cookie = `u=${o.user ?? 'alice'}`; if (!o.nocsrf) h['X-CSRF-Token'] = 'tok'; if (o.nokey) delete h['Idempotency-Key'];
    const r = await fetch(base + '/api/orders', { method: 'POST', headers: h, body: JSON.stringify(body) });
    return { s: r.status, j: await r.json().catch(() => ({})) };
  };
  const stock = (id) => db.prepare('SELECT stock FROM products WHERE id=?').get(id).stock;
  const t = (name, got, want) => console.log(got === want ? 'PASS' : 'FAIL', name, got === want ? '' : `(got ${got}, want ${want})`);
  // --- access rules
  t('not signed in -> 401', (await buy(ord(1, 1), { user: null })).s, 401);
  t('no CSRF -> 403', (await buy(ord(1, 1), { nocsrf: true })).s, 403);
  t('foreign Origin -> 403', (await buy(ord(1, 1), { origin: 'https://evil.example' })).s, 403);
  t('missing Idempotency-Key -> 400', (await buy(ord(1, 1), { nokey: true })).s, 400);
  t('client-sent price rejected -> 400', (await buy(ord(1, 1, {}, { price_minor: 1 }))).s, 400);
  t('quantity 0 -> 400', (await buy(ord(1, 0))).s, 400); t('quantity 11 -> 400', (await buy(ord(1, 11))).s, 400);
  t('unknown product -> 404', (await buy(ord(999, 1))).s, 404);
  // --- delivery details
  const miss = await buy({ product_id: 6, quantity: 1 }); t('no delivery details -> 400', miss.j.field, 'delivery');
  for (const [name, d, field] of [['phone too short', { phone: '98765 4321' }, 'phone'], ['phone starts with 5', { phone: '5876543210' }, 'phone'],
    ['pincode starts with 0', { pincode: '012345' }, 'pincode'], ['pincode 5 digits', { pincode: '60001' }, 'pincode'],
    ['unknown state', { state: 'Atlantis' }, 'state'], ['country not India', { country: 'USA' }, 'country'],
    ['empty door no', { door_no: '  ' }, 'door_no'], ['empty district', { district: '' }, 'district'], ['empty area', { area: '' }, 'area'],
    ['markup in area', { area: '<script>alert(1)</script>' }, 'area'], ['extra field in delivery', { email: 'a@b.c' }, 'delivery']]) {
    const x = await buy(ord(6, 1, d)); t(`${name} -> 400${field ? ' on ' + field : ''}`, x.s === 400 && x.j.field === field, true);
  }
  t('bad details did not touch stock', stock(6), 100);
  const full = await buy(ord(6, 1, { phone: '+91 98765-43210' }));
  t('valid details -> 201', full.s, 201); t('phone normalised', full.j.ship_to.phone, '+919876543210');
  const row = db.prepare('SELECT * FROM orders WHERE id=?').get(full.j.order.id);
  t('address saved with the order', `${row.ship_door_no}|${row.ship_area}|${row.ship_district}|${row.ship_state}|${row.ship_pincode}|${row.ship_country}|${row.ship_landmark}`,
    '12/4B|Test Area|Test District|Tamil Nadu|600001|India|Near Test Temple');
  const nolm = await buy(ord(6, 1, { landmark: undefined })); t('landmark is optional', nolm.s, 201); t('no landmark stored as null', nolm.j.ship_to.landmark, null);
  t('Tamil script accepted', (await buy(ord(6, 1, { area: 'காந்திபுரம்', district: 'கோயம்புத்தூர்' }))).s, 201);
  const opts = await (await fetch(base + '/api/orders/form-options')).json();
  t('form options: 36 states + India', opts.states.length === 36 && opts.countries[0] === 'India', true);
  // --- pricing, stock, safety
  const a = await buy(ord(1, 2)); t('signed-in buy -> 201', a.s, 201); t('total = server price x qty', a.j.order.total_minor, 200000); t('stock reduced', stock(1), 8);
  t('live offer applied (20% off)', (await buy(ord(2, 1))).j.order.unit_price_minor, 160000);
  t('expired offer ignored', (await buy(ord(3, 1))).j.order.unit_price_minor, 50000);
  const k = key(); const first = await buy(ord(1, 1), { key: k }); const again = await buy(ord(1, 1), { key: k });
  t('double-click replay -> 200 same order', again.s === 200 && again.j.order.id === first.j.order.id, true); t('replay did not take stock twice', stock(1), 7);
  const over = await buy(ord(2, 10)); t('oversell -> 409', over.s, 409); t('oversell message', over.j.error, 'Only 4 left');
  const race = await Promise.all([1, 2, 3, 4, 5].map((i) => buy(ord(4, 1), { user: 'u' + i })));
  t('5 buyers, 3 pieces: exactly 3 succeed', race.filter((x) => x.s === 201).length, 3); t('stock never negative', stock(4), 0);
  t('sold out -> 409', (await buy(ord(4, 1))).j.error, 'Sold out');
  let last; for (let i = 0; i < 21; i++) last = await buy(ord(5, 1), { user: 'bob' });
  t('21st order in an hour -> 429', last.s, 429);
  srv.close(); process.exit(0);
})();
