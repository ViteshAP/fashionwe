// Separate admin area: own table, own session cookie, own routes.
// Admins can ONLY: add products, and change price, stock left, and current offer.
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const argon2 = require('argon2');
const { z } = require('zod');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const PROD = process.env.NODE_ENV === 'production';
const COOKIE = PROD ? '__Host-admin_sid' : 'admin_sid';
const IDLE_MS = 30 * 60 * 1000;      // log out after 30 min of inactivity
const ABSOLUTE_MS = 8 * 60 * 60 * 1000; // and after 8 h regardless
const ARGON = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function initAdminSchema(db) {
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS admin_sessions (
      id_hash TEXT PRIMARY KEY, admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      csrf TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('women','men','kids')),
      price_minor INTEGER NOT NULL CHECK (price_minor >= 0),   -- 49900 = 499.00
      stock INTEGER NOT NULL CHECK (stock >= 0),
      offer_label TEXT, offer_percent INTEGER CHECK (offer_percent BETWEEN 1 AND 90), offer_ends_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
    CREATE TABLE IF NOT EXISTS admin_audit (
      id INTEGER PRIMARY KEY, admin_id INTEGER, action TEXT NOT NULL, product_id INTEGER,
      detail TEXT, at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);
  `);
}

const Offer = z.strictObject({
  label: z.string().trim().min(1).max(60),
  percent: z.number().int().min(1).max(90),
  ends_at: z.iso.datetime().nullable(),
}).nullable();
const Money = z.number().int().min(0).max(100_000_000);
const Stock = z.number().int().min(0).max(1_000_000);
const LoginBody = z.strictObject({ email: z.email().max(254), password: z.string().min(1).max(128) });
const NewProduct = z.strictObject({
  name: z.string().trim().min(2).max(120), category: z.enum(['women', 'men', 'kids']),
  price_minor: Money, stock: Stock, offer: Offer.optional(),
});
// The ONLY fields an admin may change on an existing product:
const EditProduct = z.strictObject({ price_minor: Money, stock: Stock, offer: Offer }).partial()
  .refine((o) => Object.keys(o).length > 0, 'Nothing to update');

function mountAdmin(app, db) {
  initAdminSchema(db);
  const dummyHash = argon2.hash('not-a-real-password', ARGON); // equalises timing for unknown emails
  setInterval(() => {
    const n = Date.now();
    db.prepare('DELETE FROM admin_sessions WHERE created_at < ? OR last_seen < ?').run(n - ABSOLUTE_MS, n - IDLE_MS);
  }, 10 * 60 * 1000).unref();

  const r = express.Router();
  r.use((_q, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }); next(); });
  r.use(express.json({ limit: '10kb' }));

  const sameOrigin = (req, res, next) => {
    if (req.method === 'GET') return next();
    try { if (new URL(req.get('origin') || '').host === req.get('host')) return next(); } catch {}
    res.status(403).json({ error: 'Forbidden' });
  };
  r.use(sameOrigin);

  const key = (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.email || '').toLowerCase()}`;
  const limitMsg = { error: 'Too many attempts. Try again later.' };
  const perAccount = rateLimit({ windowMs: 15 * 60e3, limit: 5, keyGenerator: key, skipSuccessfulRequests: true, message: limitMsg });
  const perIp = rateLimit({ windowMs: 15 * 60e3, limit: 20, message: limitMsg });

  const readCookie = (req) => {
    const hit = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
    return hit ? hit.slice(COOKIE.length + 1) : null;
  };
  const requireAdmin = (req, res, next) => {
    const sid = readCookie(req);
    const row = sid && db.prepare('SELECT s.*, a.email FROM admin_sessions s JOIN admins a ON a.id = s.admin_id WHERE s.id_hash = ?').get(sha(sid));
    const n = Date.now();
    if (!row || n - row.created_at > ABSOLUTE_MS || n - row.last_seen > IDLE_MS) {
      if (row) db.prepare('DELETE FROM admin_sessions WHERE id_hash = ?').run(row.id_hash);
      return res.status(401).json({ error: 'Not signed in' });
    }
    if (req.method !== 'GET') {
      const sent = Buffer.from(String(req.get('x-csrf-token') || ''));
      const real = Buffer.from(row.csrf);
      if (sent.length !== real.length || !crypto.timingSafeEqual(sent, real)) return res.status(403).json({ error: 'Invalid CSRF token' });
    }
    db.prepare('UPDATE admin_sessions SET last_seen = ? WHERE id_hash = ?').run(n, row.id_hash);
    req.admin = { id: row.admin_id, email: row.email, csrf: row.csrf, sessionHash: row.id_hash };
    next();
  };

  r.post('/login', perIp, perAccount, async (req, res) => {
    const p = LoginBody.safeParse(req.body ?? {});
    if (!p.success) return res.status(400).json({ error: 'Enter a valid email and password' });
    const admin = db.prepare('SELECT * FROM admins WHERE email = ?').get(p.data.email.trim().toLowerCase());
    const ok = await argon2.verify(admin ? admin.password_hash : await dummyHash, p.data.password).catch(() => false);
    if (!admin || !ok) return res.status(401).json({ error: 'Incorrect email or password' });
    const sid = crypto.randomBytes(32).toString('base64url'); // fresh ID on every login
    const csrf = crypto.randomBytes(32).toString('base64url');
    const n = Date.now();
    db.prepare('INSERT INTO admin_sessions VALUES (?,?,?,?,?)').run(sha(sid), admin.id, csrf, n, n);
    res.cookie(COOKIE, sid, { httpOnly: true, secure: PROD, sameSite: 'strict', path: '/', maxAge: ABSOLUTE_MS });
    res.json({ email: admin.email, csrf });
  });

  r.get('/me', requireAdmin, (req, res) => res.json({ email: req.admin.email, csrf: req.admin.csrf }));
  r.post('/logout', requireAdmin, (req, res) => {
    db.prepare('DELETE FROM admin_sessions WHERE id_hash = ?').run(req.admin.sessionHash);
    res.clearCookie(COOKIE, { path: '/' }).json({ ok: true });
  });

  const audit = (req, action, pid, detail) =>
    db.prepare('INSERT INTO admin_audit (admin_id, action, product_id, detail) VALUES (?,?,?,?)').run(req.admin.id, action, pid, JSON.stringify(detail));
  const offerCols = (o) => ({ offer_label: o?.label ?? null, offer_percent: o?.percent ?? null, offer_ends_at: o?.ends_at ?? null });

  r.get('/products', requireAdmin, (_req, res) => res.json(db.prepare('SELECT * FROM products ORDER BY id DESC').all()));

  r.post('/products', requireAdmin, (req, res) => {
    const p = NewProduct.safeParse(req.body ?? {});
    if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
    const d = p.data, o = offerCols(d.offer);
    const info = db.prepare(`INSERT INTO products (name, category, price_minor, stock, offer_label, offer_percent, offer_ends_at)
      VALUES (?,?,?,?,?,?,?)`).run(d.name, d.category, d.price_minor, d.stock, o.offer_label, o.offer_percent, o.offer_ends_at);
    audit(req, 'product.create', info.lastInsertRowid, d);
    res.status(201).json(db.prepare('SELECT * FROM products WHERE id = ?').get(info.lastInsertRowid));
  });

  r.patch('/products/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const p = EditProduct.safeParse(req.body ?? {});
    if (!Number.isInteger(id) || !p.success) return res.status(400).json({ error: p.success ? 'Bad id' : p.error.issues[0].message });
    const before = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!before) return res.status(404).json({ error: 'Product not found' });
    const d = p.data;
    const next = { price_minor: d.price_minor ?? before.price_minor, stock: d.stock ?? before.stock,
      ...('offer' in d ? offerCols(d.offer) : { offer_label: before.offer_label, offer_percent: before.offer_percent, offer_ends_at: before.offer_ends_at }) };
    db.prepare(`UPDATE products SET price_minor=@price_minor, stock=@stock, offer_label=@offer_label,
      offer_percent=@offer_percent, offer_ends_at=@offer_ends_at, updated_at=CURRENT_TIMESTAMP WHERE id=@id`).run({ ...next, id });
    audit(req, 'product.update', id, { before, after: next });
    res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
  });

  // Public read-only feed for the storefront (expired offers are hidden).
  app.get('/api/products', (_req, res) => {
    const now = new Date().toISOString();
    res.json(db.prepare('SELECT id, name, category, price_minor, stock, offer_label, offer_percent, offer_ends_at FROM products').all()
      .map((p) => (p.offer_ends_at && p.offer_ends_at < now ? { ...p, offer_label: null, offer_percent: null, offer_ends_at: null } : p)));
  });

  app.use('/api/admin', r);
  app.use('/admin', (_q, res, next) => { res.set('X-Robots-Tag', 'noindex'); next(); },
    express.static(path.join(__dirname, '../public/admin')));
}

module.exports = { mountAdmin, initAdminSchema, ARGON };
