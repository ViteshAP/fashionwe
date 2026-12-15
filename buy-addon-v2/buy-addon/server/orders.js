// Buy flow: only signed-in customers can place an order, and every order carries delivery details.
// Plug in the REPO'S EXISTING customer auth: requireUser sets req.user = { id, ... } or sends 401,
// requireCsrf rejects requests without a valid CSRF token. Do not build a second session system.
const express = require('express');
const { z } = require('zod');
const { rateLimit } = require('express-rate-limit');

// Delivery rules. Add a country only together with its own phone + postcode rules below.
const COUNTRIES = ['India'];
const STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'];
const SAFE = /^[^<>\u0000-\u001f\u007f]+$/u; // any language, but no markup or control characters
const text = (label, min, max) => z.string({ error: `Enter your ${label}` }).trim()
  .min(min, `Enter your ${label}`).max(max, `Your ${label} is too long`)
  .regex(SAFE, `Remove special characters from your ${label}`);
const PHONE_MSG = 'Enter a valid 10-digit mobile number';

const Delivery = z.strictObject({
  phone: z.string({ error: PHONE_MSG }).trim().max(20, PHONE_MSG).transform((s) => s.replace(/[\s\-()]/g, ''))
    .refine((s) => /^(\+91|91|0)?[6-9]\d{9}$/.test(s), PHONE_MSG).transform((s) => '+91' + s.slice(-10)),
  country: z.enum(COUNTRIES, { error: 'We deliver only within India for now' }),
  state: z.enum(STATES, { error: 'Select your state' }),
  district: text('district', 2, 60),
  area: text('area or locality', 2, 100),
  door_no: z.string({ error: 'Enter your door or flat number' }).trim().min(1, 'Enter your door or flat number')
    .max(30, 'Your door or flat number is too long').regex(/^[\p{L}\p{N}\s\/\-,.#()]+$/u, 'Remove special characters from your door or flat number'),
  pincode: z.string({ error: 'Enter a 6-digit pincode' }).trim().regex(/^[1-9]\d{5}$/, 'Enter a 6-digit pincode'),
  landmark: z.string().trim().max(100, 'Your nearby landmark is too long')
    .refine((s) => s === '' || SAFE.test(s), 'Remove special characters from your nearby landmark').optional(), // optional
}, { error: 'Enter your delivery details' });

const QTY = 'Choose a quantity between 1 and 10';
// The client sends the product, quantity and delivery details. Price and offer always come from the database.
const Body = z.strictObject({
  product_id: z.number().int().positive(),
  quantity: z.number({ error: QTY }).int(QTY).min(1, QTY).max(10, QTY),
  delivery: Delivery,
});

const SHIP_COLUMNS = { ship_phone: "TEXT NOT NULL DEFAULT ''", ship_country: "TEXT NOT NULL DEFAULT ''", ship_state: "TEXT NOT NULL DEFAULT ''",
  ship_district: "TEXT NOT NULL DEFAULT ''", ship_area: "TEXT NOT NULL DEFAULT ''", ship_door_no: "TEXT NOT NULL DEFAULT ''",
  ship_pincode: "TEXT NOT NULL DEFAULT ''", ship_landmark: 'TEXT' };

function mountOrders(app, db, { requireUser, requireCsrf }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
      unit_price_minor INTEGER NOT NULL, offer_label TEXT, total_minor INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'placed', idem_key TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (user_id, idem_key));
    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
  `);
  const have = new Set(db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name)); // also upgrades an older orders table
  for (const [col, ddl] of Object.entries(SHIP_COLUMNS)) if (!have.has(col)) db.exec(`ALTER TABLE orders ADD COLUMN ${col} ${ddl}`);

  const find = db.prepare('SELECT * FROM products WHERE id = ?');
  const dup = db.prepare('SELECT * FROM orders WHERE user_id = ? AND idem_key = ?');
  const take = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?');
  const insert = db.prepare(`INSERT INTO orders (user_id, product_id, product_name, quantity, unit_price_minor, offer_label, total_minor, idem_key,
    ship_phone, ship_country, ship_state, ship_district, ship_area, ship_door_no, ship_pincode, ship_landmark)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

  const place = db.transaction((userId, d, key) => {          // one atomic step: no overselling
    const again = dup.get(userId, key);
    if (again) return { order: again, replay: true };
    const p = find.get(d.product_id);
    if (!p) return { status: 404, error: 'Product not found' };
    const live = p.offer_percent && (!p.offer_ends_at || p.offer_ends_at > new Date().toISOString());
    const unit = live ? Math.round((p.price_minor * (100 - p.offer_percent)) / 100) : p.price_minor;
    if (!take.run(d.quantity, p.id, d.quantity).changes) return { status: 409, error: p.stock > 0 ? `Only ${p.stock} left` : 'Sold out' };
    const a = d.delivery;
    const id = insert.run(userId, p.id, p.name, d.quantity, unit, live ? p.offer_label : null, unit * d.quantity, key,
      a.phone, a.country, a.state, a.district, a.area, a.door_no, a.pincode, a.landmark || null).lastInsertRowid;
    return { order: db.prepare('SELECT * FROM orders WHERE id = ?').get(id), stock_left: p.stock - d.quantity };
  });

  const sameOrigin = (req, res, next) => {
    try { if (new URL(req.get('origin') || '').host === req.get('host')) return next(); } catch {}
    res.status(403).json({ error: 'Forbidden' });
  };
  const perUser = rateLimit({ windowMs: 3600e3, limit: 20, skipFailedRequests: true, keyGenerator: (req) => `user:${req.user.id}`, // counts real orders only, typos are free
    message: { error: 'Too many orders. Try again later.' } });

  const r = express.Router();
  r.use((_q, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  r.use(express.json({ limit: '10kb' }));
  r.get('/form-options', (_req, res) => res.json({ countries: COUNTRIES, states: STATES }));
  r.post('/', requireUser, sameOrigin, requireCsrf, perUser, (req, res) => {
    const key = req.get('idempotency-key') || '';
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return res.status(400).json({ error: 'Missing Idempotency-Key' });
    const p = Body.safeParse(req.body ?? {});
    if (!p.success) {
      const i = p.error.issues[0];
      return res.status(400).json({ error: i.code === 'unrecognized_keys' ? 'Invalid request' : i.message, field: i.path.at(-1) });
    }
    const out = place(String(req.user.id), p.data, key);
    if (out.error) return res.status(out.status).json({ error: out.error });
    const o = out.order;
    res.status(out.replay ? 200 : 201).json({
      order: { id: o.id, product_name: o.product_name, quantity: o.quantity, unit_price_minor: o.unit_price_minor,
        offer_label: o.offer_label, total_minor: o.total_minor, status: o.status },
      ship_to: { phone: o.ship_phone, country: o.ship_country, state: o.ship_state, district: o.ship_district, area: o.ship_area,
        door_no: o.ship_door_no, pincode: o.ship_pincode, landmark: o.ship_landmark },
      stock_left: out.stock_left ?? find.get(o.product_id).stock });
  });
  app.use('/api/orders', r);
}

module.exports = { mountOrders, STATES, COUNTRIES };
