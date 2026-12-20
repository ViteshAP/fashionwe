import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import time
import uuid
import warnings
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from dotenv import load_dotenv
from flask import (
    Flask,
    abort,
    jsonify,
    make_response,
    redirect,
    request,
    send_from_directory,
)
from PIL import Image, ImageOps, UnidentifiedImageError
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix

try:
    from argon2 import PasswordHasher, Type
    from argon2.exceptions import VerificationError
except ImportError:
    PasswordHasher = Type = None
    VerificationError = Exception

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
load_dotenv(ROOT / ".env")
DATABASE = Path(os.environ.get("FASHIONWE_DATABASE", ROOT / "database.db"))
PRODUCTION = os.environ.get("FLASK_ENV") == "production" or os.environ.get("ENVIRONMENT") == "production"
SECRET = os.environ.get("FASHIONWE_SECRET_KEY")
if PRODUCTION and (not SECRET or len(SECRET) < 32):
    raise RuntimeError("FASHIONWE_SECRET_KEY must contain at least 32 characters in production")
SECRET = SECRET or secrets.token_urlsafe(48)
COOKIE = "__Host-sid" if PRODUCTION else "fashionwe-sid"
SESSION_SECONDS, IDLE_SECONDS = 604800, 86400
ADMIN_COOKIE = "__Host-admin_sid" if PRODUCTION else "admin_sid"
ADMIN_IDLE_SECONDS, ADMIN_ABSOLUTE_SECONDS = 1800, 28800
MAX_IMAGE_BYTES, MAX_IMAGE_REQUEST_BYTES, MAX_IMAGE_PIXELS = 5 * 1024 * 1024, 5 * 1024 * 1024 + 64 * 1024, 25_000_000
PRODUCT_IMAGE_DIR = Path(os.environ.get("FASHIONWE_PRODUCT_IMAGE_DIR", PUBLIC / "product-images"))
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
COMMON_PASSWORDS = {line.strip().casefold() for line in (ROOT / "common-passwords.txt").read_text(encoding="utf-8").splitlines() if line.strip()}
LIMITS = {}
ADMIN_LOGIN_LIMITS = {}
app = Flask(__name__, static_folder=str(PUBLIC), static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 10 * 1024
if PRODUCTION:
    # Deployment contract: exactly one trusted HTTPS reverse proxy.
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
if PasswordHasher:
    hasher = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1, hash_len=32, salt_len=16, type=Type.ID)
    DUMMY_HASH = hasher.hash("constant-dummy-user-password")
    ADMIN_DUMMY_HASH = hasher.hash("constant-dummy-admin-password")
else:
    hasher = DUMMY_HASH = ADMIN_DUMMY_HASH = None


@contextmanager
def connect_db():
    db = sqlite3.connect(DATABASE, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def bootstrap_admin(db):
    """Create the first admin from deployment secrets when the DB has none."""
    email = os.environ.get("FASHIONWE_ADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("FASHIONWE_ADMIN_PASSWORD", "")
    if not email and not password:
        return
    if not email or not password:
        raise RuntimeError("Set both FASHIONWE_ADMIN_EMAIL and FASHIONWE_ADMIN_PASSWORD")
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        raise RuntimeError("FASHIONWE_ADMIN_EMAIL must be a valid email address")
    if len(password) < 14 or len(password) > 128 or password.casefold() in COMMON_PASSWORDS:
        raise RuntimeError("FASHIONWE_ADMIN_PASSWORD must be 14-128 characters and not a common password")
    if not hasher:
        raise RuntimeError("Install the server dependencies before bootstrapping an admin")
    if db.execute("SELECT 1 FROM admins LIMIT 1").fetchone():
        return
    db.execute("INSERT INTO admins(email,password_hash) VALUES(?,?)", (email, hasher.hash(password)))


def init_db():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with connect_db() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
        CREATE TABLE IF NOT EXISTS sessions(id_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,created_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,ip TEXT,user_agent TEXT);
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
        CREATE TABLE IF NOT EXISTS admins(id INTEGER PRIMARY KEY,email TEXT NOT NULL UNIQUE,password_hash TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS admin_sessions(id_hash TEXT PRIMARY KEY,admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,csrf TEXT NOT NULL,created_at INTEGER NOT NULL,last_seen_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,ip TEXT,user_agent TEXT);
        CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);
        CREATE INDEX IF NOT EXISTS idx_admin_sessions_expiry ON admin_sessions(expires_at);
        CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',category TEXT NOT NULL CHECK(category IN ('women','men','kids')),price_minor INTEGER NOT NULL CHECK(price_minor>=0),stock INTEGER NOT NULL CHECK(stock>=0),offer_label TEXT,offer_percent INTEGER CHECK(offer_percent BETWEEN 1 AND 90),offer_ends_at TEXT,image_url TEXT,is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),sizes TEXT NOT NULL DEFAULT '[]',colors TEXT NOT NULL DEFAULT '[]',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT);
        CREATE TABLE IF NOT EXISTS product_images(id INTEGER PRIMARY KEY,product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,image_url TEXT NOT NULL UNIQUE,position INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE INDEX IF NOT EXISTS idx_product_images_product ON product_images(product_id,position);
        CREATE TABLE IF NOT EXISTS admin_audit(id INTEGER PRIMARY KEY,admin_id INTEGER REFERENCES admins(id) ON DELETE SET NULL,action TEXT NOT NULL,product_id INTEGER,detail TEXT NOT NULL,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,product_id INTEGER NOT NULL REFERENCES products(id),product_name TEXT NOT NULL,product_size TEXT NOT NULL DEFAULT '',product_color TEXT NOT NULL DEFAULT '',quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 10),unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor>=0),offer_label TEXT,total_minor INTEGER NOT NULL CHECK(total_minor>=0),status TEXT NOT NULL DEFAULT 'placed',idem_key TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,idem_key));
        CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
        CREATE TABLE IF NOT EXISTS store_contact(id INTEGER PRIMARY KEY CHECK(id=1),mobile TEXT NOT NULL DEFAULT '',email TEXT NOT NULL,updated_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS homepage_content(id INTEGER PRIMARY KEY CHECK(id=1),eyebrow TEXT NOT NULL,headline TEXT NOT NULL,accent_word TEXT NOT NULL,description TEXT NOT NULL,primary_label TEXT NOT NULL,primary_href TEXT NOT NULL,secondary_label TEXT NOT NULL,secondary_href TEXT NOT NULL,hero_image_url TEXT NOT NULL DEFAULT '',featured_product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS style_enquiries(id INTEGER PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL,phone TEXT NOT NULL DEFAULT '',preferred_contact TEXT NOT NULL,product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,product_name TEXT NOT NULL,product_size TEXT NOT NULL DEFAULT '',product_color TEXT NOT NULL DEFAULT '',quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 10),message TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
        """)
        bootstrap_admin(db)
        db.execute("INSERT OR IGNORE INTO store_contact(id,mobile,email,updated_at) VALUES(1,'','hello@fashionwe.com',?)", (int(time.time()),))
        db.execute("INSERT OR IGNORE INTO homepage_content(id,eyebrow,headline,accent_word,description,primary_label,primary_href,secondary_label,secondary_href) VALUES(1,?,?,?,?,?,?,?,?)", ("NEW SEASON · 2026", "Everyday elegance, woven for every story.", "elegance", "Thoughtful silhouettes across everyday essentials and occasion wear for the whole family.", "Shop the collection", "/products.html", "Explore categories", "/women.html"))
        order_columns = {row["name"] for row in db.execute("PRAGMA table_info(orders)")}
        for column in ("ship_phone", "ship_country", "ship_state", "ship_district", "ship_area", "ship_door_no", "ship_pincode"):
            if column not in order_columns:
                db.execute(f"ALTER TABLE orders ADD COLUMN {column} TEXT NOT NULL DEFAULT ''")
        if "ship_landmark" not in order_columns:
            db.execute("ALTER TABLE orders ADD COLUMN ship_landmark TEXT")
        # Keep checkout/fulfillment independent from payment. No payment provider is
        # configured, so historical and new orders remain unpaid until one exists.
        if "payment_status" not in order_columns:
            db.execute("ALTER TABLE orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'unpaid'")
        product_columns = {row["name"] for row in db.execute("PRAGMA table_info(products)")}
        if "description" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN description TEXT NOT NULL DEFAULT ''")
        if "colors" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN colors TEXT NOT NULL DEFAULT '[]'")
        if "image_url" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN image_url TEXT")
        if "is_active" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1))")
        if "sizes" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN sizes TEXT NOT NULL DEFAULT '[]'")
        if "size_stock" not in product_columns:
            db.execute("ALTER TABLE products ADD COLUMN size_stock TEXT NOT NULL DEFAULT '{}'")
        # Preserve the existing total stock when converting a sized product to
        # per-size inventory: carry it into the first configured size.
        for product in db.execute("SELECT id,stock,sizes,size_stock FROM products").fetchall():
            try:
                configured = json.loads(product["sizes"] or "[]")
                inventory = json.loads(product["size_stock"] or "{}")
            except (TypeError, json.JSONDecodeError):
                configured, inventory = [], {}
            if configured and not inventory:
                base, extra = divmod(product["stock"], len(configured))
                inventory = {size: base + (1 if index < extra else 0) for index, size in enumerate(configured)}
                db.execute("UPDATE products SET size_stock=? WHERE id=?", (json.dumps(inventory, ensure_ascii=False), product["id"]))
        for product in db.execute("SELECT id,image_url FROM products WHERE image_url IS NOT NULL AND image_url<>''").fetchall():
            db.execute(
                "INSERT OR IGNORE INTO product_images(product_id,image_url,position) VALUES(?,?,0)",
                (product["id"], product["image_url"]),
            )
        if "product_size" not in order_columns:
            db.execute("ALTER TABLE orders ADD COLUMN product_size TEXT NOT NULL DEFAULT ''")
        if "product_color" not in order_columns:
            db.execute("ALTER TABLE orders ADD COLUMN product_color TEXT NOT NULL DEFAULT ''")


init_db()
_last_cleanup = 0


@app.before_request
def periodic_session_cleanup():
    global _last_cleanup
    stamp = now()
    if stamp - _last_cleanup >= 3600:
        clean_expired()
        for key, values in list(LIMITS.items()):
            live = [value for value in values if value > stamp - 3600]
            if live:
                LIMITS[key] = live
            else:
                LIMITS.pop(key, None)
        for key, values in list(ADMIN_LOGIN_LIMITS.items()):
            live = [value for value in values if value > stamp - 900]
            if live:
                ADMIN_LOGIN_LIMITS[key] = live
            else:
                ADMIN_LOGIN_LIMITS.pop(key, None)
        clean_admin_expired()
        _last_cleanup = stamp
    if PRODUCTION and request.scheme != "https":
        return ("", 308, {"Location": request.url.replace("http://", "https://", 1)})
    if (request.path.startswith("/api/admin/products/") and request.path.endswith("/image")) or request.path == "/api/admin/homepage/image":
        request.max_content_length = MAX_IMAGE_REQUEST_BYTES


def now():
    return int(time.time())


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def clean_expired():
    with connect_db() as db:
        db.execute("DELETE FROM sessions WHERE expires_at<=? OR last_seen_at<=?", (now(), now() - IDLE_SECONDS))


def clean_admin_expired():
    stamp = now()
    with connect_db() as db:
        db.execute("DELETE FROM admin_sessions WHERE expires_at<=? OR created_at<=? OR last_seen_at<=?", (stamp, stamp - ADMIN_ABSOLUTE_SECONDS, stamp - ADMIN_IDLE_SECONDS))


def csrf_value():
    random = secrets.token_urlsafe(32)
    mac = hmac.new(SECRET.encode(), random.encode(), hashlib.sha256).hexdigest()
    return random + "." + mac


def valid_csrf(value):
    try:
        random, mac = value.split(".", 1)
    except (AttributeError, ValueError):
        return False
    expected = hmac.new(SECRET.encode(), random.encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, mac)


def origin_ok():
    origin = request.headers.get("Origin")
    host = request.headers.get("X-Forwarded-Host", request.host) if PRODUCTION else request.host
    scheme = "https" if PRODUCTION else request.scheme
    return bool(origin and origin.rstrip("/").lower() == f"{scheme}://{host}".lower())


def require_csrf():
    if not origin_ok() or not valid_csrf(request.headers.get("X-CSRF-Token")):
        return jsonify(error="Request could not be verified. Refresh the page and try again."), 403
    return None


def body_for(fields):
    if request.mimetype != "application/json":
        return None, (jsonify(error="Content-Type must be application/json"), 415)
    body = request.get_json(silent=True)
    if not isinstance(body, dict) or set(body) != set(fields) or any(not isinstance(body.get(k), str) for k in fields):
        return None, (jsonify(error="Invalid request"), 400)
    return body, None


def hit_limit(key, maximum, period):
    stamp = now()
    values = [v for v in LIMITS.get(key, []) if v > stamp - period]
    if len(values) >= maximum:
        LIMITS[key] = values
        return max(1, values[0] + period - stamp)
    values.append(stamp)
    LIMITS[key] = values
    return 0


def rate_error(wait):
    response = jsonify(error="Too many attempts. Please try again later.")
    response.status_code = 429
    response.headers["Retry-After"] = str(wait)
    return response


def issue_session(user_id):
    raw = secrets.token_bytes(32).hex()
    stamp = now()
    with connect_db() as db:
        db.execute("INSERT INTO sessions(id_hash,user_id,created_at,last_seen_at,expires_at,ip,user_agent) VALUES(?,?,?,?,?,?,?)", (digest(raw), user_id, stamp, stamp, stamp + SESSION_SECONDS, request.remote_addr, request.user_agent.string[:300]))
    return raw


def current_user():
    raw = request.cookies.get(COOKIE)
    if not raw or len(raw) != 64:
        return None
    stamp = now()
    with connect_db() as db:
        row = db.execute("SELECT u.id,u.name,u.email,s.id_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id_hash=? AND s.expires_at>? AND s.last_seen_at>?", (digest(raw), stamp, stamp - IDLE_SECONDS)).fetchone()
        if row:
            db.execute("UPDATE sessions SET last_seen_at=? WHERE id_hash=?", (stamp, row["id_hash"]))
    return row


def public_user(row):
    return {"id": row["id"], "name": row["name"], "email": row["email"]}


def admin_json_body(required, optional=()):
    if request.mimetype != "application/json":
        return None, (jsonify(error="Content-Type must be application/json"), 415)
    body = request.get_json(silent=True)
    keys = set(body) if isinstance(body, dict) else set()
    if not isinstance(body, dict) or not set(required).issubset(keys) or not keys.issubset(set(required) | set(optional)):
        return None, (jsonify(error="Invalid request"), 400)
    return body, None


def admin_origin_ok():
    origin = request.headers.get("Origin")
    scheme = "https" if PRODUCTION else request.scheme
    host = request.host.lower()
    return bool(origin and origin.rstrip("/").lower() == f"{scheme}://{host}")


def admin_limit_wait(email):
    stamp = now()
    ip = request.remote_addr or "unknown"
    per_email = ("admin-email", ip, digest(email))
    per_ip = ("admin-ip", ip)
    waits = []
    for key, max_tries in ((per_email, 5), (per_ip, 20)):
        recent = [attempt for attempt in ADMIN_LOGIN_LIMITS.get(key, []) if attempt > stamp - 900]
        ADMIN_LOGIN_LIMITS[key] = recent
        if len(recent) >= max_tries:
            waits.append(max(1, recent[0] + 900 - stamp))
    return max(waits, default=0)


def admin_record_failure(email):
    stamp = now()
    ip = request.remote_addr or "unknown"
    for key in (("admin-email", ip, digest(email)), ("admin-ip", ip)):
        ADMIN_LOGIN_LIMITS.setdefault(key, []).append(stamp)


def current_admin():
    raw = request.cookies.get(ADMIN_COOKIE)
    if not raw or len(raw) != 64:
        return None
    stamp = now()
    with connect_db() as db:
        row = db.execute("SELECT a.id,a.email,s.id_hash,s.csrf,s.created_at,s.last_seen_at,s.expires_at FROM admin_sessions s JOIN admins a ON a.id=s.admin_id WHERE s.id_hash=?", (digest(raw),)).fetchone()
        if not row:
            return None
        if row["expires_at"] <= stamp or row["created_at"] <= stamp - ADMIN_ABSOLUTE_SECONDS or row["last_seen_at"] <= stamp - ADMIN_IDLE_SECONDS:
            db.execute("DELETE FROM admin_sessions WHERE id_hash=?", (row["id_hash"],))
            return None
        db.execute("UPDATE admin_sessions SET last_seen_at=? WHERE id_hash=?", (stamp, row["id_hash"]))
    return row


def admin_guard(mutating=False):
    admin = current_admin()
    if not admin:
        return None, (jsonify(error="Not signed in"), 401)
    if mutating:
        if not admin_origin_ok():
            return None, (jsonify(error="Forbidden"), 403)
        token = request.headers.get("X-CSRF-Token", "")
        if not hmac.compare_digest(token.encode(), admin["csrf"].encode()):
            return None, (jsonify(error="Invalid CSRF token"), 403)
    return admin, None


def valid_money_stock(value, maximum):
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= maximum


def normalize_offer(value):
    if value is None:
        return {"offer_label": None, "offer_percent": None, "offer_ends_at": None}
    if not isinstance(value, dict) or set(value) != {"label", "percent", "ends_at"}:
        raise ValueError("Invalid offer")
    label, percent, ends_at = value["label"], value["percent"], value["ends_at"]
    if not isinstance(label, str) or not 1 <= len(label.strip()) <= 60:
        raise ValueError("Offer name must be 1-60 characters")
    if not valid_money_stock(percent, 90) or percent < 1:
        raise ValueError("Discount must be between 1 and 90")
    normalized_end = None
    if ends_at is not None:
        if not isinstance(ends_at, str) or len(ends_at) > 40:
            raise ValueError("Invalid offer end date")
        try:
            parsed = datetime.fromisoformat(ends_at)
        except ValueError as exc:
            raise ValueError("Invalid offer end date") from exc
        if parsed.tzinfo is None:
            raise ValueError("Offer end date must include a timezone")
        normalized_end = parsed.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    return {"offer_label": label.strip(), "offer_percent": percent, "offer_ends_at": normalized_end}


def product_row(row, db=None):
    result = dict(row)
    if db is not None:
        image_rows = db.execute(
            "SELECT image_url FROM product_images WHERE product_id=? ORDER BY position ASC,id ASC",
            (result["id"],),
        ).fetchall()
        images = [item["image_url"] for item in image_rows]
        if not images and result.get("image_url"):
            images = [result["image_url"]]
        result["image_urls"] = images
        result["image_url"] = images[0] if images else None
    if "sizes" in result:
        try:
            result["sizes"] = json.loads(result["sizes"] or "[]")
        except (TypeError, json.JSONDecodeError):
            result["sizes"] = []
    if "colors" in result:
        try:
            result["colors"] = json.loads(result["colors"] or "[]")
        except (TypeError, json.JSONDecodeError):
            result["colors"] = []
        result["colors"] = normalize_colors(result["colors"])
    if "size_stock" in result:
        try:
            result["size_stock"] = json.loads(result["size_stock"] or "{}")
        except (TypeError, json.JSONDecodeError):
            result["size_stock"] = {}
        if result.get("sizes"):
            inventory = result["size_stock"]
            if not inventory:
                base, extra = divmod(result["stock"], len(result["sizes"]))
                inventory = {size: base + (1 if index < extra else 0) for index, size in enumerate(result["sizes"])}
            result["size_stock"] = {size: int(inventory.get(size, 0)) for size in result["sizes"]}
            result["stock"] = sum(result["size_stock"].values())
    return result


def normalize_sizes(value):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 20:
        raise ValueError("Provide up to 20 size names")
    result, seen = [], set()
    for size in value:
        if not isinstance(size, str):
            raise ValueError("Each size must be text")
        size = size.strip()
        if not 1 <= len(size) <= 20 or re.search(r"[<>\x00-\x1f\x7f]", size):
            raise ValueError("Size names must be 1-20 safe characters")
        key = size.casefold()
        if key in seen:
            raise ValueError("Size names must be unique")
        seen.add(key)
        result.append(size)
    return result


def normalize_colors(value):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > 20:
        raise ValueError("Provide up to 20 colour options")
    result, seen = [], set()
    swatches = {
        "sand": "#D7C2A3", "olive": "#82845D", "slate": "#737B87",
        "black": "#24211E", "jet": "#24211E", "white": "#F7F5EF", "ivory": "#F2EBDD",
        "cream": "#E9DFC9", "beige": "#D8C5A8", "taupe": "#9A8878", "brown": "#795548",
        "camel": "#B88A5A", "tan": "#C19A6B", "red": "#B33B32", "maroon": "#6E2638",
        "burgundy": "#702F3D", "pink": "#E6A6B2", "blush": "#D9A49B", "rose": "#C77B83",
        "coral": "#E88470", "orange": "#D9823B", "rust": "#A9573B", "yellow": "#E5C45B",
        "mustard": "#C89B32", "green": "#66806A", "sage": "#A4AD91", "forest": "#365744",
        "teal": "#3F8580", "turquoise": "#55AFA8", "blue": "#53799B", "navy": "#293C59",
        "sky": "#83B6D2", "lavender": "#B8A7C9", "purple": "#765A8E", "lilac": "#C3A6CA",
        "gray": "#929397", "grey": "#929397", "charcoal": "#45464A", "silver": "#B8B9BC", "gold": "#C6A04B",
    }
    for color in value:
        if isinstance(color, dict) and set(color) == {"name", "hex"}:
            name, swatch = color["name"], color["hex"]
        elif isinstance(color, str):
            name = color
            key = name.strip().casefold()
            swatch = swatches.get(key)
            if not swatch:
                swatch = next((shade for word, shade in swatches.items() if re.search(r"\b" + re.escape(word) + r"\b", key)), "#A99C8B")
        else:
            raise ValueError("Each colour must be a name")
        if not isinstance(name, str) or not isinstance(swatch, str):
            raise ValueError("Colour names must be text")
        name, swatch = name.strip(), swatch.strip().upper()
        if not 1 <= len(name) <= 30 or re.search(r"[<>,:\x00-\x1f\x7f]", name) or not re.fullmatch(r"#[0-9A-F]{6}", swatch):
            raise ValueError("Colour names must be 1-30 safe characters")
        key = name.casefold()
        if key in seen:
            raise ValueError("Colour names must be unique")
        seen.add(key)
        result.append({"name": name, "hex": swatch})
    return result


def normalize_description(value):
    if not isinstance(value, str):
        raise ValueError("Product description must be text")
    description = value.strip()
    if len(description) > 2000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", description):
        raise ValueError("Product description must be 2,000 characters or fewer")
    return description


def normalize_size_stock(value, sizes, fallback_stock=0, previous=None):
    if not sizes:
        if value not in (None, {}):
            raise ValueError("Size stock requires configured sizes")
        return {}
    if value is None:
        old = previous or {}
        if old:
            return {size: int(old.get(size, 0)) for size in sizes}
        base, extra = divmod(fallback_stock, len(sizes))
        return {size: base + (1 if index < extra else 0) for index, size in enumerate(sizes)}
    if not isinstance(value, dict) or set(value) != set(sizes):
        raise ValueError("Enter an availability count for every size")
    inventory = {}
    for size in sizes:
        count = value[size]
        if not valid_money_stock(count, 1_000_000):
            raise ValueError("Each size availability must be a non-negative whole number")
        inventory[size] = count
    if sum(inventory.values()) > 1_000_000:
        raise ValueError("Total product stock cannot exceed 1,000,000")
    return inventory


def remove_product_image(image_url):
    if not isinstance(image_url, str) or not image_url.startswith("/product-images/"):
        return
    filename = image_url.removeprefix("/product-images/")
    if not re.fullmatch(r"[a-f0-9]{32}\.jpg", filename):
        return
    target = (PRODUCT_IMAGE_DIR / filename).resolve()
    if target.parent == PRODUCT_IMAGE_DIR.resolve():
        target.unlink(missing_ok=True)


@app.after_request
def secure_response(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    if PRODUCTION:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    if request.path.startswith(("/api/auth/", "/api/admin/", "/api/orders", "/admin")):
        response.headers["Cache-Control"] = "no-store"
    if request.path.startswith(("/api/admin/", "/admin")):
        response.headers["X-Robots-Tag"] = "noindex, nofollow"
    return response


@app.get("/api/auth/csrf")
def auth_csrf():
    return jsonify(csrfToken=csrf_value())


@app.get("/api/auth/me")
def auth_me():
    user = current_user()
    return (jsonify(user=public_user(user)), 200) if user else (jsonify(error="Not signed in"), 401)


@app.post("/api/auth/register")
def auth_register():
    rejected = require_csrf()
    if rejected:
        return rejected
    body, error = body_for(("name", "email", "password"))
    if error:
        return error
    wait = hit_limit(("register", request.remote_addr), 10, 3600)
    if wait:
        return rate_error(wait)
    name, email, password = body["name"].strip(), body["email"].strip().lower(), body["password"]
    if not name or len(name) > 100 or len(email) > 254 or not EMAIL_RE.fullmatch(email):
        return jsonify(error="Enter a valid name and email address."), 400
    if len(password) < 10 or len(password) > 128:
        return jsonify(error="Password must be between 10 and 128 characters."), 400
    if password.casefold() in COMMON_PASSWORDS:
        return jsonify(error="Choose a less common password."), 400
    if not hasher:
        return jsonify(error="Authentication dependencies are not installed."), 503
    stamp, user_id = now(), str(uuid.uuid4())
    password_hash = hasher.hash(password)
    try:
        with connect_db() as db:
            db.execute("INSERT INTO users(id,name,email,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)", (user_id, name, email, password_hash, stamp, stamp))
    except sqlite3.IntegrityError:
        return jsonify(message="If the address can be registered, your account is ready."), 202
    raw = issue_session(user_id)
    response = make_response(jsonify(user={"id": user_id, "name": name, "email": email}), 201)
    response.set_cookie(COOKIE, raw, max_age=SESSION_SECONDS, httponly=True, secure=PRODUCTION, samesite="Lax", path="/")
    return response


@app.post("/api/auth/login")
def auth_login():
    rejected = require_csrf()
    if rejected:
        return rejected
    body, error = body_for(("email", "password"))
    if error:
        return error
    email = body["email"].strip().lower()
    wait = max(hit_limit(("login-email-ip", request.remote_addr, digest(email)[:24]), 5, 900), hit_limit(("login-ip", request.remote_addr), 20, 900))
    if wait:
        return rate_error(wait)
    with connect_db() as db:
        row = db.execute("SELECT id,name,email,password_hash FROM users WHERE email=?", (email,)).fetchone()
    valid = False
    if hasher:
        try:
            candidate = body["password"] if len(body["password"]) <= 128 else ""
            hasher.verify(row["password_hash"] if row else DUMMY_HASH, candidate)
            valid = row is not None and 10 <= len(body["password"]) <= 128
        except (VerificationError, ValueError):
            valid = False
    if not valid:
        return jsonify(error="Incorrect email or password"), 401
    raw = issue_session(row["id"])
    response = make_response(jsonify(user=public_user(row)))
    response.set_cookie(COOKIE, raw, max_age=SESSION_SECONDS, httponly=True, secure=PRODUCTION, samesite="Lax", path="/")
    return response


@app.post("/api/auth/logout")
def auth_logout():
    rejected = require_csrf()
    if rejected:
        return rejected
    raw = request.cookies.get(COOKIE)
    if raw:
        with connect_db() as db:
            db.execute("DELETE FROM sessions WHERE id_hash=?", (digest(raw),))
    response = make_response(jsonify(ok=True))
    response.delete_cookie(COOKIE, path="/", secure=PRODUCTION, httponly=True, samesite="Lax")
    return response


@app.post("/api/admin/login")
def admin_login():
    if not admin_origin_ok():
        return jsonify(error="Forbidden"), 403
    body, error = admin_json_body(("email", "password"))
    if error:
        return error
    email, password = body["email"].strip().lower(), body["password"]
    if len(email) > 254 or not EMAIL_RE.fullmatch(email) or not password or len(password) > 128:
        return jsonify(error="Enter a valid email and password"), 400
    wait = admin_limit_wait(email)
    if wait:
        response = jsonify(error="Too many attempts. Try again later.")
        response.status_code = 429
        response.headers["Retry-After"] = str(wait)
        return response
    if not hasher:
        return jsonify(error="Authentication dependencies are not installed."), 503
    with connect_db() as db:
        admin_user = db.execute("SELECT id,email,password_hash FROM admins WHERE email=?", (email,)).fetchone()
    try:
        hasher.verify(admin_user["password_hash"] if admin_user else ADMIN_DUMMY_HASH, password)
        valid = admin_user is not None
    except (VerificationError, ValueError):
        valid = False
    if not valid:
        admin_record_failure(email)
        return jsonify(error="Incorrect email or password"), 401
    ADMIN_LOGIN_LIMITS.pop(("admin-email", request.remote_addr or "unknown", digest(email)), None)
    session_id = secrets.token_bytes(32).hex()
    csrf_token = secrets.token_urlsafe(32)
    stamp = now()
    with connect_db() as db:
        db.execute("INSERT INTO admin_sessions(id_hash,admin_id,csrf,created_at,last_seen_at,expires_at,ip,user_agent) VALUES(?,?,?,?,?,?,?,?)", (digest(session_id), admin_user["id"], csrf_token, stamp, stamp, stamp + ADMIN_ABSOLUTE_SECONDS, request.remote_addr, request.user_agent.string[:300]))
    response = make_response(jsonify(email=admin_user["email"], csrf=csrf_token))
    response.set_cookie(ADMIN_COOKIE, session_id, max_age=ADMIN_ABSOLUTE_SECONDS, httponly=True, secure=PRODUCTION, samesite="Strict", path="/")
    return response


@app.get("/api/admin/me")
def admin_me():
    admin_user, error = admin_guard()
    return (jsonify(email=admin_user["email"], csrf=admin_user["csrf"]), 200) if not error else error


@app.post("/api/admin/logout")
def admin_logout():
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    with connect_db() as db:
        db.execute("DELETE FROM admin_sessions WHERE id_hash=?", (admin_user["id_hash"],))
    response = make_response(jsonify(ok=True))
    response.delete_cookie(ADMIN_COOKIE, path="/", secure=PRODUCTION, httponly=True, samesite="Strict")
    return response


@app.get("/api/admin/products")
def admin_products():
    _, error = admin_guard()
    if error:
        return error
    with connect_db() as db:
        rows = db.execute("SELECT * FROM products ORDER BY id DESC").fetchall()
        return jsonify([product_row(row, db) for row in rows])


def contact_data(row):
    return {"mobile": row["mobile"], "email": row["email"]}


@app.get("/api/contact")
def public_contact():
    with connect_db() as db:
        row = db.execute("SELECT mobile,email FROM store_contact WHERE id=1").fetchone()
    response = jsonify(contact_data(row))
    response.headers["Cache-Control"] = "no-store"
    return response


@app.post("/api/style-enquiries")
def submit_style_enquiry():
    rejected = require_csrf()
    if rejected:
        return rejected
    fields = ("name", "email", "phone", "preferred_contact", "product_id", "size", "color", "quantity", "message")
    body, error = admin_json_body(fields, ())
    if error:
        return error
    name, email, phone = body["name"], body["email"], body["phone"]
    preferred, size, color, message = body["preferred_contact"], body["size"], body["color"], body["message"]
    if not all(isinstance(value, str) for value in (name, email, phone, preferred, size, color, message)):
        return jsonify(error="Please complete the enquiry form"), 400
    name, email, phone, size, color, message = name.strip(), email.strip().lower(), phone.strip(), size.strip(), color.strip(), message.strip()
    if not 2 <= len(name) <= 100 or re.search(r"[<>\x00-\x1f\x7f]", name):
        return jsonify(error="Enter a valid full name"), 400
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        return jsonify(error="Enter a valid email address"), 400
    if phone and (len(phone) > 30 or not re.fullmatch(r"[+()0-9\s-]{7,30}", phone)):
        return jsonify(error="Enter a valid phone or WhatsApp number"), 400
    if preferred not in ("email", "phone", "whatsapp"):
        return jsonify(error="Choose a valid preferred contact method"), 400
    if preferred != "email" and not phone:
        return jsonify(error="Add a phone number for your preferred contact method"), 400
    if not 5 <= len(message) <= 2000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", message):
        return jsonify(error="Message must be between 5 and 2,000 characters"), 400
    product_id, quantity = body["product_id"], body["quantity"]
    if type(product_id) is not int or product_id < 1 or type(quantity) is not int or not 1 <= quantity <= 10:
        return jsonify(error="Choose a garment and a quantity from 1 to 10"), 400
    with connect_db() as db:
        product = db.execute("SELECT id,name,sizes,colors FROM products WHERE id=? AND is_active=1", (product_id,)).fetchone()
        if not product:
            return jsonify(error="Choose an available garment"), 400
        sizes = json.loads(product["sizes"] or "[]")
        colors = json.loads(product["colors"] or "[]")
        if sizes and size not in sizes:
            return jsonify(error="Choose a size for this garment"), 400
        if not sizes and size:
            return jsonify(error="This garment has no size options"), 400
        if colors and color not in {item["name"] for item in colors}:
            return jsonify(error="Choose a colour for this garment"), 400
        if not colors and color:
            return jsonify(error="This garment has no colour options"), 400
        wait = hit_limit(("style-enquiries", request.remote_addr or "unknown"), 5, 3600)
        if wait:
            return rate_error(wait)
        cursor = db.execute("INSERT INTO style_enquiries(name,email,phone,preferred_contact,product_id,product_name,product_size,product_color,quantity,message) VALUES(?,?,?,?,?,?,?,?,?,?)", (name, email, phone, preferred, product_id, product["name"], size, color, quantity, message))
    return jsonify(ok=True, enquiry_id=cursor.lastrowid), 201


@app.get("/api/admin/style-enquiries")
def admin_style_enquiries():
    _, error = admin_guard()
    if error:
        return error
    with connect_db() as db:
        rows = db.execute("SELECT id,name,email,phone,preferred_contact,product_name,product_size,product_color,quantity,message,created_at FROM style_enquiries ORDER BY id DESC").fetchall()
    response = jsonify([dict(row) for row in rows])
    response.headers["Cache-Control"] = "no-store"
    return response


def homepage_data(row):
    return {key: row[key] for key in ("eyebrow", "headline", "accent_word", "description", "primary_label", "primary_href", "secondary_label", "secondary_href", "hero_image_url", "featured_product_id")}


def normalize_homepage(body):
    text_limits = {"eyebrow": 80, "headline": 120, "accent_word": 30, "description": 350, "primary_label": 40, "secondary_label": 40}
    clean = {}
    for field, maximum in text_limits.items():
        value = body.get(field)
        if not isinstance(value, str):
            raise ValueError(f"{field.replace('_', ' ').capitalize()} must be text")
        value = value.strip()
        if not value or len(value) > maximum or re.search(r"[<>\x00-\x1f\x7f]", value):
            raise ValueError(f"{field.replace('_', ' ').capitalize()} must be 1-{maximum} safe characters")
        clean[field] = value
    for field in ("primary_href", "secondary_href"):
        value = body.get(field)
        if not isinstance(value, str) or not value.startswith("/") or value.startswith("//") or len(value) > 300 or not re.fullmatch(r"/[A-Za-z0-9._~/?#=&%-]*", value):
            raise ValueError("Hero button links must point to a page on this store")
        clean[field] = value
    if clean["accent_word"].casefold() not in clean["headline"].casefold():
        raise ValueError("The highlighted word must appear in the headline")
    featured = body.get("featured_product_id")
    if featured is not None and (type(featured) is not int or featured < 1):
        raise ValueError("Choose a valid featured product")
    clean["featured_product_id"] = featured
    return clean


@app.get("/api/homepage")
def public_homepage():
    with connect_db() as db:
        row = db.execute("SELECT * FROM homepage_content WHERE id=1").fetchone()
    response = jsonify(homepage_data(row))
    response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/admin/homepage")
def admin_homepage():
    _, error = admin_guard()
    if error:
        return error
    with connect_db() as db:
        row = db.execute("SELECT * FROM homepage_content WHERE id=1").fetchone()
    return jsonify(homepage_data(row))


@app.put("/api/admin/homepage")
def admin_update_homepage():
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    required = ("eyebrow", "headline", "accent_word", "description", "primary_label", "primary_href", "secondary_label", "secondary_href", "featured_product_id")
    body, error = admin_json_body(required, ())
    if error:
        return error
    try:
        clean = normalize_homepage(body)
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    with connect_db() as db:
        if clean["featured_product_id"] is not None and not db.execute("SELECT 1 FROM products WHERE id=? AND is_active=1", (clean["featured_product_id"],)).fetchone():
            return jsonify(error="Choose an active featured product"), 400
        before = db.execute("SELECT * FROM homepage_content WHERE id=1").fetchone()
        db.execute("UPDATE homepage_content SET eyebrow=?,headline=?,accent_word=?,description=?,primary_label=?,primary_href=?,secondary_label=?,secondary_href=?,featured_product_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=1", (clean["eyebrow"], clean["headline"], clean["accent_word"], clean["description"], clean["primary_label"], clean["primary_href"], clean["secondary_label"], clean["secondary_href"], clean["featured_product_id"]))
        updated = db.execute("SELECT * FROM homepage_content WHERE id=1").fetchone()
        db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,NULL,?)", (admin_user["id"], "homepage.update", json.dumps({"before": homepage_data(before), "after": homepage_data(updated)}, separators=(",", ":"))))
    return jsonify(homepage_data(updated))


@app.post("/api/admin/homepage/image")
def admin_upload_homepage_image():
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    if request.mimetype != "multipart/form-data" or request.form or set(request.files) != {"image"}:
        return jsonify(error="Upload exactly one image file"), 400
    upload = request.files["image"]
    data = upload.stream.read(MAX_IMAGE_BYTES + 1)
    if not upload.filename or not data or len(data) > MAX_IMAGE_BYTES:
        return jsonify(error="Choose an image smaller than 5 MB"), 400
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(data)) as probe:
                if probe.format not in {"JPEG", "PNG", "WEBP"} or probe.width * probe.height > MAX_IMAGE_PIXELS:
                    raise ValueError("Unsupported image")
                probe.verify()
            with Image.open(io.BytesIO(data)) as source:
                image = ImageOps.exif_transpose(source)
                if image.width * image.height > MAX_IMAGE_PIXELS or getattr(image, "is_animated", False):
                    raise ValueError("Unsupported image")
                rgba = image.convert("RGBA")
                flattened = Image.new("RGB", rgba.size, "white")
                flattened.paste(rgba, mask=rgba.getchannel("A"))
                flattened.thumbnail((1800, 1800), Image.Resampling.LANCZOS)
                output = io.BytesIO()
                flattened.save(output, format="JPEG", quality=88, optimize=True)
                image_bytes = output.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        return jsonify(error="Use a valid JPEG, PNG, or WebP image under 25 megapixels"), 400
    PRODUCT_IMAGE_DIR.mkdir(parents=True, exist_ok=True)
    filename = uuid.uuid4().hex + ".jpg"
    destination = PRODUCT_IMAGE_DIR / filename
    image_url = "/product-images/" + filename
    destination.write_bytes(image_bytes)
    try:
        with connect_db() as db:
            before = db.execute("SELECT hero_image_url FROM homepage_content WHERE id=1").fetchone()["hero_image_url"]
            db.execute("UPDATE homepage_content SET hero_image_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=1", (image_url,))
            updated = db.execute("SELECT * FROM homepage_content WHERE id=1").fetchone()
            db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,NULL,?)", (admin_user["id"], "homepage.image", json.dumps({"before": {"hero_image_url": before}, "after": {"hero_image_url": image_url}}, separators=(",", ":"))))
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return jsonify(homepage_data(updated))


@app.get("/api/admin/contact")
def admin_contact():
    _, error = admin_guard()
    if error:
        return error
    with connect_db() as db:
        row = db.execute("SELECT mobile,email FROM store_contact WHERE id=1").fetchone()
    return jsonify(contact_data(row))


@app.put("/api/admin/contact")
def admin_update_contact():
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    body, error = admin_json_body(("mobile", "email"))
    if error:
        return error
    mobile, email = body["mobile"], body["email"]
    if not isinstance(mobile, str) or len(mobile) > 30:
        return jsonify(error="Enter a valid Indian mobile number", field="mobile"), 400
    digits = re.sub(r"[\s-]", "", mobile)
    if not re.fullmatch(r"(?:\+91|91|0)?[6-9]\d{9}", digits):
        return jsonify(error="Enter a valid Indian mobile number", field="mobile"), 400
    if not isinstance(email, str):
        return jsonify(error="Enter a valid email address", field="email"), 400
    email = email.strip().lower()
    if len(email) > 254 or not EMAIL_RE.fullmatch(email):
        return jsonify(error="Enter a valid email address", field="email"), 400
    with connect_db() as db:
        db.execute("UPDATE store_contact SET mobile=?,email=?,updated_at=? WHERE id=1", ("+91" + digits[-10:], email, now()))
        db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?, 'contact.update', NULL, '{}')", (admin_user["id"],))
        row = db.execute("SELECT mobile,email FROM store_contact WHERE id=1").fetchone()
    return jsonify(contact_data(row))


@app.post("/api/admin/products")
def admin_add_product():
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    body, error = admin_json_body(("name", "category", "price_minor", "stock"), ("offer", "sizes", "size_stock", "colors", "description"))
    if error:
        return error
    name, category, price, stock = body["name"], body["category"], body["price_minor"], body["stock"]
    if not isinstance(name, str) or not 2 <= len(name.strip()) <= 120:
        return jsonify(error="Name must be 2-120 characters"), 400
    if category not in ("women", "men", "kids"):
        return jsonify(error="Invalid category"), 400
    if not valid_money_stock(price, 100_000_000) or not valid_money_stock(stock, 1_000_000):
        return jsonify(error="Price or stock is out of range"), 400
    try:
        offer = normalize_offer(body.get("offer"))
        sizes = normalize_sizes(body.get("sizes"))
        size_stock = normalize_size_stock(body.get("size_stock"), sizes, stock)
        colors = normalize_colors(body.get("colors"))
        description = normalize_description(body.get("description", ""))
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    name = name.strip()
    with connect_db() as db:
        stock = sum(size_stock.values()) if sizes else stock
        cursor = db.execute("INSERT INTO products(name,description,category,price_minor,stock,offer_label,offer_percent,offer_ends_at,sizes,size_stock,colors) VALUES(?,?,?,?,?,?,?,?,?,?,?)", (name, description, category, price, stock, offer["offer_label"], offer["offer_percent"], offer["offer_ends_at"], json.dumps(sizes, ensure_ascii=False), json.dumps(size_stock, ensure_ascii=False), json.dumps(colors, ensure_ascii=False)))
        product_id = cursor.lastrowid
        created = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
        db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,?,?)", (admin_user["id"], "product.create", product_id, json.dumps({"after": product_row(created, db)}, separators=(",", ":"))))
        result = product_row(created, db)
    return jsonify(result), 201


@app.patch("/api/admin/products/<int:product_id>")
def admin_edit_product(product_id):
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    body, error = admin_json_body((), ("name", "description", "category", "price_minor", "stock", "offer", "is_active", "sizes", "size_stock", "colors"))
    if error:
        return error
    if not body:
        return jsonify(error="Nothing to update"), 400
    if "name" in body and (not isinstance(body["name"], str) or not 2 <= len(body["name"].strip()) <= 120):
        return jsonify(error="Name must be 2-120 characters"), 400
    if "category" in body and body["category"] not in ("women", "men", "kids"):
        return jsonify(error="Invalid category"), 400
    if "is_active" in body and type(body["is_active"]) is not bool:
        return jsonify(error="Availability must be true or false"), 400
    if "price_minor" in body and not valid_money_stock(body["price_minor"], 100_000_000):
        return jsonify(error="Price must be a non-negative integer minor-unit amount"), 400
    if "stock" in body and not valid_money_stock(body["stock"], 1_000_000):
        return jsonify(error="Stock must be a non-negative integer"), 400
    try:
        offer = normalize_offer(body["offer"]) if "offer" in body else None
        sizes = normalize_sizes(body["sizes"]) if "sizes" in body else None
        colors = normalize_colors(body["colors"]) if "colors" in body else None
        description = normalize_description(body["description"]) if "description" in body else None
        size_stock = body.get("size_stock")
    except ValueError as exc:
        return jsonify(error=str(exc)), 400
    with connect_db() as db:
        before = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
        if not before:
            return jsonify(error="Product not found"), 404
        before_data = product_row(before, db)
        previous_data = product_row(before, db)
        next_sizes = sizes if sizes is not None else previous_data["sizes"]
        try:
            next_size_stock = normalize_size_stock(size_stock, next_sizes, body.get("stock", before["stock"]), previous_data["size_stock"])
        except ValueError as exc:
            return jsonify(error=str(exc)), 400
        next_stock = sum(next_size_stock.values()) if next_sizes else body.get("stock", before["stock"])
        next_colors = colors if colors is not None else previous_data.get("colors", [])
        next_data = {"name": body.get("name", before["name"]).strip(), "description": description if description is not None else before["description"], "category": body.get("category", before["category"]), "price_minor": body.get("price_minor", before["price_minor"]), "stock": next_stock, "size_stock": next_size_stock, "is_active": int(body.get("is_active", bool(before["is_active"]))), "sizes": next_sizes, "colors": next_colors, "offer_label": before["offer_label"], "offer_percent": before["offer_percent"], "offer_ends_at": before["offer_ends_at"]}
        if "offer" in body:
            next_data.update(offer)
        db.execute("UPDATE products SET name=?,description=?,category=?,price_minor=?,stock=?,is_active=?,sizes=?,size_stock=?,colors=?,offer_label=?,offer_percent=?,offer_ends_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (next_data["name"], next_data["description"], next_data["category"], next_data["price_minor"], next_data["stock"], next_data["is_active"], json.dumps(next_data["sizes"], ensure_ascii=False), json.dumps(next_data["size_stock"], ensure_ascii=False), json.dumps(next_data["colors"], ensure_ascii=False), next_data["offer_label"], next_data["offer_percent"], next_data["offer_ends_at"], product_id))
        updated = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
        db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,?,?)", (admin_user["id"], "product.update", product_id, json.dumps({"before": before_data, "after": product_row(updated, db)}, separators=(",", ":"))))
        result = product_row(updated, db)
    return jsonify(result)


@app.delete("/api/admin/products/<int:product_id>")
def admin_delete_product(product_id):
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    with connect_db() as db:
        product = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
        if not product:
            return jsonify(error="Product not found"), 404
        if db.execute("SELECT 1 FROM orders WHERE product_id=? LIMIT 1", (product_id,)).fetchone():
            return jsonify(error="This product has order history and cannot be deleted. Set its stock to zero instead."), 409
        image_urls = [row["image_url"] for row in db.execute("SELECT image_url FROM product_images WHERE product_id=?", (product_id,)).fetchall()]
        db.execute("DELETE FROM products WHERE id=?", (product_id,))
        db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,?,?)", (admin_user["id"], "product.delete", product_id, json.dumps({"before": product_row(product, db)}, separators=(",", ":"))))
    for image_url in image_urls:
        remove_product_image(image_url)
    if product["image_url"] not in image_urls:
        remove_product_image(product["image_url"])
    return jsonify(ok=True)


ORDER_STATUSES = ("placed", "processing", "shipped", "delivered", "cancelled")


@app.get("/api/admin/orders")
def admin_orders():
    _, error = admin_guard()
    if error:
        return error
    with connect_db() as db:
        rows = db.execute("""SELECT o.id,o.user_id,o.product_id,o.product_name,o.product_size,o.product_color,o.quantity,o.unit_price_minor,
            o.offer_label,o.total_minor,o.status,o.payment_status,o.created_at,o.ship_phone,o.ship_country,
            o.ship_state,o.ship_district,o.ship_area,o.ship_door_no,o.ship_pincode,o.ship_landmark,
            u.name AS customer_name,u.email AS customer_email
            FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC""").fetchall()
    return jsonify([dict(row) for row in rows])


@app.patch("/api/admin/orders/<int:order_id>")
def admin_update_order(order_id):
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    body, error = admin_json_body((), ("status", "payment_status"))
    if error:
        return error
    if not body:
        return jsonify(error="Nothing to update"), 400
    status = body.get("status")
    payment_status = body.get("payment_status")
    if status is not None and status not in ORDER_STATUSES:
        return jsonify(error="Choose a valid order status"), 400
    if payment_status is not None and payment_status not in ("paid", "unpaid"):
        return jsonify(error="Payment status must be paid or unpaid"), 400
    with connect_db() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM orders WHERE id=?", (order_id,)).fetchone()
        if not row:
            return jsonify(error="Order not found"), 404
        old_status = row["status"]
        old_payment_status = row["payment_status"]
        allowed = {
            "placed": {"placed", "processing", "cancelled"},
            "processing": {"processing", "shipped", "cancelled"},
            "shipped": {"shipped", "delivered"},
            "delivered": {"delivered"},
            "cancelled": {"cancelled"},
        }
        if status is not None and status not in allowed.get(old_status, {old_status}):
            return jsonify(error="That status change is not allowed"), 409
        if status == "cancelled" and old_status != "cancelled":
            product_record = db.execute("SELECT * FROM products WHERE id=?", (row["product_id"],)).fetchone()
            product_data = product_row(product_record)
            if product_data["sizes"]:
                inventory = product_data["size_stock"]
                restore_size = row["product_size"] if row["product_size"] in inventory else product_data["sizes"][0]
                inventory[restore_size] += row["quantity"]
                new_total = sum(inventory.values())
                if new_total > 1_000_000:
                    return jsonify(error="Stock cannot be restored because it would exceed the inventory limit"), 409
                db.execute("UPDATE products SET stock=?,size_stock=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (new_total, json.dumps(inventory, ensure_ascii=False), row["product_id"]))
            elif product_data["stock"] + row["quantity"] > 1_000_000:
                return jsonify(error="Stock cannot be restored because it would exceed the inventory limit"), 409
            else:
                db.execute("UPDATE products SET stock=stock+?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (row["quantity"], row["product_id"]))
        if status is not None:
            db.execute("UPDATE orders SET status=? WHERE id=?", (status, order_id))
            db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,?,?)", (admin_user["id"], "order.status", row["product_id"], json.dumps({"order_id": order_id, "before": old_status, "after": status}, separators=(",", ":"))))
        if payment_status is not None and payment_status != old_payment_status:
            db.execute("UPDATE orders SET payment_status=? WHERE id=?", (payment_status, order_id))
            db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,?,?)", (admin_user["id"], "order.payment_status", row["product_id"], json.dumps({"order_id": order_id, "before": old_payment_status, "after": payment_status, "manual": True}, separators=(",", ":"))))
        updated = db.execute("SELECT id,status,payment_status FROM orders WHERE id=?", (order_id,)).fetchone()
    return jsonify(dict(updated))


@app.get("/api/admin/stats")
def admin_stats():
    _, error = admin_guard()
    if error:
        return error
    with connect_db() as db:
        result = db.execute("""SELECT COUNT(*) AS order_count,
            COALESCE(SUM(CASE WHEN status!='cancelled' AND payment_status!='paid' THEN total_minor ELSE 0 END),0) AS pending_value_minor,
            COALESCE(SUM(CASE WHEN payment_status='paid' THEN total_minor ELSE 0 END),0) AS paid_value_minor,
            SUM(CASE WHEN status='placed' THEN 1 ELSE 0 END) AS placed_count
            FROM orders""").fetchone()
        products = db.execute("SELECT COUNT(*) FROM products WHERE is_active=1").fetchone()[0]
    return jsonify({**dict(result), "product_count": products})


@app.post("/api/admin/products/<int:product_id>/image")
def admin_upload_product_image(product_id):
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    if request.mimetype != "multipart/form-data" or request.form:
        return jsonify(error="Upload image files only"), 400
    uploads = request.files.getlist("images")
    if not uploads:
        uploads = request.files.getlist("image")
    if not uploads:
        return jsonify(error="Choose at least one image file"), 400
    if len(uploads) > 10:
        return jsonify(error="Upload up to 10 images at a time"), 400
    with connect_db() as db:
        before = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
    if not before:
        return jsonify(error="Product not found"), 404
    saved = []
    destinations = []
    try:
        with connect_db() as db:
            count = db.execute("SELECT COUNT(*) FROM product_images WHERE product_id=?", (product_id,)).fetchone()[0]
            if count + len(uploads) > 20:
                return jsonify(error="A product can have up to 20 images"), 400
            for upload in uploads:
                if not upload.filename:
                    raise ValueError("Choose an image file")
                data = upload.stream.read(MAX_IMAGE_BYTES + 1)
                if not data or len(data) > MAX_IMAGE_BYTES:
                    raise ValueError("Image must be smaller than 5 MB")
                try:
                    with warnings.catch_warnings():
                        warnings.simplefilter("error", Image.DecompressionBombWarning)
                        with Image.open(io.BytesIO(data)) as probe:
                            if probe.format not in {"JPEG", "PNG", "WEBP"} or probe.width * probe.height > MAX_IMAGE_PIXELS:
                                raise ValueError("Unsupported image")
                            probe.verify()
                        with Image.open(io.BytesIO(data)) as source:
                            image = ImageOps.exif_transpose(source)
                            if image.width * image.height > MAX_IMAGE_PIXELS or getattr(image, "is_animated", False):
                                raise ValueError("Unsupported image")
                            rgba = image.convert("RGBA")
                            flattened = Image.new("RGB", rgba.size, "white")
                            flattened.paste(rgba, mask=rgba.getchannel("A"))
                            flattened.thumbnail((1800, 1800), Image.Resampling.LANCZOS)
                            output = io.BytesIO()
                            flattened.save(output, format="JPEG", quality=88, optimize=True)
                except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
                    raise ValueError("Use a valid JPEG, PNG, or WebP image under 25 megapixels")
                PRODUCT_IMAGE_DIR.mkdir(parents=True, exist_ok=True)
                filename = uuid.uuid4().hex + ".jpg"
                destination = PRODUCT_IMAGE_DIR / filename
                destination.write_bytes(output.getvalue())
                destinations.append(destination)
                image_url = "/product-images/" + filename
                position = db.execute("SELECT COALESCE(MAX(position),-1)+1 FROM product_images WHERE product_id=?", (product_id,)).fetchone()[0]
                db.execute("INSERT INTO product_images(product_id,image_url,position) VALUES(?,?,?)", (product_id, image_url, position))
                saved.append(image_url)
            cover = db.execute("SELECT image_url FROM product_images WHERE product_id=? ORDER BY position ASC,id ASC LIMIT 1", (product_id,)).fetchone()
            db.execute("UPDATE products SET image_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (cover["image_url"] if cover else None, product_id))
            updated = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
            db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,?,?)", (admin_user["id"], "product.images.add", product_id, json.dumps({"added": saved}, separators=(",", ":"))))
            result_data = product_row(updated, db)
    except ValueError as error:
        for destination in destinations:
            destination.unlink(missing_ok=True)
        return jsonify(error=str(error)), 400
    except Exception:
        for destination in destinations:
            destination.unlink(missing_ok=True)
        raise
    return jsonify(result_data)


@app.delete("/api/admin/products/<int:product_id>/image")
def admin_delete_product_image(product_id):
    admin_user, error = admin_guard(mutating=True)
    if error:
        return error
    body, error = admin_json_body(("image_url",), ())
    if error:
        return error
    image_url = body["image_url"]
    with connect_db() as db:
        row = db.execute("SELECT 1 FROM product_images WHERE product_id=? AND image_url=?", (product_id, image_url)).fetchone()
        if not row:
            return jsonify(error="Image not found"), 404
        db.execute("DELETE FROM product_images WHERE product_id=? AND image_url=?", (product_id, image_url))
        cover = db.execute("SELECT image_url FROM product_images WHERE product_id=? ORDER BY position ASC,id ASC LIMIT 1", (product_id,)).fetchone()
        db.execute("UPDATE products SET image_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (cover["image_url"] if cover else None, product_id))
        updated = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
        db.execute("INSERT INTO admin_audit(admin_id,action,product_id,detail) VALUES(?,?,?,?)", (admin_user["id"], "product.image.remove", product_id, json.dumps({"removed": image_url}, separators=(",", ":"))))
        result_data = product_row(updated, db)
    remove_product_image(image_url)
    return jsonify(result_data)


@app.get("/api/products")
def public_products():
    stamp = datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    result = []
    with connect_db() as db:
        rows = db.execute("SELECT id,name,description,category,price_minor,stock,offer_label,offer_percent,offer_ends_at,image_url,is_active,sizes,size_stock,colors FROM products WHERE is_active=1 ORDER BY id DESC").fetchall()
        for row in rows:
            item = product_row(row, db)
            if item["offer_ends_at"] and item["offer_ends_at"] <= stamp:
                item["offer_label"] = item["offer_percent"] = item["offer_ends_at"] = None
            item["discounted_price_minor"] = (item["price_minor"] * (100 - item["offer_percent"]) + 50) // 100 if item["offer_percent"] else None
            result.append(item)
    return jsonify(result)


DELIVERY_COUNTRIES = ["India"]
DELIVERY_DISTRICTS = json.loads((PUBLIC / "delivery-districts.json").read_text(encoding="utf-8"))
DELIVERY_STATES = list(DELIVERY_DISTRICTS)


@app.get("/api/orders/form-options")
def order_form_options():
    response = jsonify(countries=DELIVERY_COUNTRIES, states=DELIVERY_STATES, districts=DELIVERY_DISTRICTS)
    response.headers["Cache-Control"] = "no-store"
    return response


def validate_delivery(value):
    if not isinstance(value, dict) or set(value) != {"phone", "country", "state", "district", "area", "door_no", "pincode", "landmark"}:
        return None, ("Invalid delivery details", "delivery")
    phone = value["phone"]
    if not isinstance(phone, str) or len(phone) > 30:
        return None, ("Enter a valid 10-digit mobile number", "phone")
    normalized = re.sub(r"[\s-]", "", phone)
    if not re.fullmatch(r"(?:\+91|91|0)?[6-9]\d{9}", normalized):
        return None, ("Enter a valid 10-digit mobile number", "phone")
    phone = "+91" + normalized[-10:]
    if value["country"] not in DELIVERY_COUNTRIES:
        return None, ("We deliver only within India for now", "country")
    if value["state"] not in DELIVERY_STATES:
        return None, ("Select a valid state", "state")
    limits = {"district": (2, 60), "area": (2, 100), "door_no": (1, 30), "pincode": (6, 6), "landmark": (0, 100)}
    cleaned = {}
    for field, (minimum, maximum) in limits.items():
        item = value[field]
        if not isinstance(item, str):
            return None, (f"Enter a valid {field.replace('_', ' ')}", field)
        item = item.strip()
        if len(item) < minimum or len(item) > maximum or re.search(r"[<>\x00-\x1f\x7f]", item):
            return None, (f"Enter a valid {field.replace('_', ' ')}", field)
        if field == "door_no" and ("_" in item or not re.fullmatch(r"[\w\s/.,#()-]+", item, re.UNICODE)):
            return None, ("Enter a valid door or flat number", field)
        if field == "pincode" and not re.fullmatch(r"[1-9]\d{5}", item):
            return None, ("Enter a valid 6-digit pincode", field)
        cleaned[field] = item
    if cleaned["district"] not in DELIVERY_DISTRICTS[value["state"]]:
        return None, ("Select a district in the chosen state", "district")
    cleaned["phone"] = phone
    cleaned["country"] = value["country"]
    cleaned["state"] = value["state"]
    return cleaned, None


@app.post("/api/orders")
def place_order():
    user = current_user()
    if not user:
        return jsonify(error="Not signed in"), 401
    rejected = require_csrf()
    if rejected:
        return rejected
    body, error = admin_json_body(("product_id", "quantity", "delivery"), ("size", "color"))
    if error:
        return error
    product_id, quantity = body["product_id"], body["quantity"]
    if type(product_id) is not int or product_id < 1 or type(quantity) is not int or not 1 <= quantity <= 10:
        return jsonify(error="Choose a quantity between 1 and 10"), 400
    product_size = body.get("size", "")
    if not isinstance(product_size, str) or len(product_size) > 20:
        return jsonify(error="Choose a valid product size", field="size"), 400
    product_color = body.get("color", "")
    if not isinstance(product_color, str) or len(product_color) > 30:
        return jsonify(error="Choose a valid product colour", field="color"), 400
    delivery, delivery_error = validate_delivery(body["delivery"])
    if delivery_error:
        message, field = delivery_error
        return jsonify(error=message, field=field), 400
    idem_key = request.headers.get("Idempotency-Key", "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", idem_key):
        return jsonify(error="Missing or invalid Idempotency-Key"), 400

    result = None
    with connect_db() as db:
        db.execute("BEGIN IMMEDIATE")
        existing = db.execute("SELECT * FROM orders WHERE user_id=? AND idem_key=?", (user["id"], idem_key)).fetchone()
        if existing:
            if existing["product_id"] != product_id or existing["quantity"] != quantity or existing["product_size"] != product_size or existing["product_color"] != product_color:
                result = (jsonify(error="Idempotency key was already used for another purchase"), 409)
            else:
                stock = product_row(db.execute("SELECT * FROM products WHERE id=?", (existing["product_id"],)).fetchone())
                order = {key: existing[key] for key in ("id", "product_name", "product_size", "product_color", "quantity", "unit_price_minor", "offer_label", "total_minor", "status", "payment_status")}
                ship_to = {key.removeprefix("ship_"): existing["ship_" + key] for key in ("phone", "country", "state", "district", "area", "door_no", "pincode", "landmark")}
                result = (jsonify(order=order, ship_to=ship_to, stock_left=stock["size_stock"].get(product_size, stock["stock"]) if stock else 0), 200)
        else:
            product = db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone()
            if not product or not product["is_active"]:
                result = (jsonify(error="Product not found"), 404)
            elif (product_sizes := json.loads(product["sizes"] or "[]")) and product_size not in product_sizes:
                result = (jsonify(error="Choose one of this product's available sizes", field="size"), 400)
            elif not product_sizes and product_size:
                result = (jsonify(error="This product does not have size options", field="size"), 400)
            elif (product_colors := json.loads(product["colors"] or "[]")) and product_color not in {color["name"] for color in product_colors}:
                result = (jsonify(error="Choose one of this product's available colours", field="color"), 400)
            elif not json.loads(product["colors"] or "[]") and product_color:
                result = (jsonify(error="This product does not have colour options", field="color"), 400)
            elif (available := product_row(product)["size_stock"].get(product_size, product["stock"])) < quantity:
                result = (jsonify(error=f"Only {available} left" if available else "Sold out"), 409)
            else:
                wait = hit_limit(("orders", user["id"]), 20, 3600)
                if wait:
                    response = jsonify(error="Too many orders. Try again later.")
                    response.status_code = 429
                    response.headers["Retry-After"] = str(wait)
                    result = (response, 429)
                else:
                    percent = product["offer_percent"] or 0
                    offer_end = product["offer_ends_at"]
                    live_offer = bool(percent) and (not offer_end or datetime.fromisoformat(offer_end) > datetime.now(UTC))
                    unit_price = (product["price_minor"] * (100 - percent) + 50) // 100 if live_offer else product["price_minor"]
                    if product_sizes:
                        inventory = product_row(product)["size_stock"]
                        inventory[product_size] -= quantity
                        remaining_total = sum(inventory.values())
                        db.execute("UPDATE products SET stock=?,size_stock=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (remaining_total, json.dumps(inventory, ensure_ascii=False), product_id))
                        update_succeeded = True
                    else:
                        update = db.execute("UPDATE products SET stock=stock-?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND stock>=?", (quantity, product_id, quantity))
                        update_succeeded = update.rowcount == 1
                    if not update_succeeded:
                        current_product = product_row(db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone())
                        remaining = current_product["size_stock"].get(product_size, current_product["stock"])
                        result = (jsonify(error=f"Only {remaining} left" if remaining else "Sold out"), 409)
                    else:
                        cursor = db.execute("INSERT INTO orders(user_id,product_id,product_name,product_size,product_color,quantity,unit_price_minor,offer_label,total_minor,idem_key,ship_phone,ship_country,ship_state,ship_district,ship_area,ship_door_no,ship_pincode,ship_landmark) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (user["id"], product_id, product["name"], product_size, product_color, quantity, unit_price, product["offer_label"] if live_offer else None, unit_price * quantity, idem_key, delivery["phone"], delivery["country"], delivery["state"], delivery["district"], delivery["area"], delivery["door_no"], delivery["pincode"], delivery["landmark"] or None))
                        order_row = db.execute("SELECT id,product_name,product_size,product_color,quantity,unit_price_minor,offer_label,total_minor,status,payment_status,ship_phone,ship_country,ship_state,ship_district,ship_area,ship_door_no,ship_pincode,ship_landmark FROM orders WHERE id=?", (cursor.lastrowid,)).fetchone()
                        current_product = product_row(db.execute("SELECT * FROM products WHERE id=?", (product_id,)).fetchone())
                        stock_left = current_product["size_stock"].get(product_size, current_product["stock"])
                        ship_to = {key.removeprefix("ship_"): order_row["ship_" + key] for key in ("phone", "country", "state", "district", "area", "door_no", "pincode", "landmark")}
                        order_data = {key: order_row[key] for key in ("id", "product_name", "product_size", "product_color", "quantity", "unit_price_minor", "offer_label", "total_minor", "status", "payment_status")}
                        result = (jsonify(order=order_data, ship_to=ship_to, stock_left=stock_left), 201)
    return result


@app.get("/product-images/<path:filename>")
def product_image(filename):
    return send_from_directory(PRODUCT_IMAGE_DIR, filename, conditional=True, max_age=31536000)


@app.get("/")
def home():
    return send_from_directory(PUBLIC, "index.html")


@app.get("/admin")
def admin_redirect():
    return redirect("/admin/", code=308)


@app.get("/admin/")
def admin():
    return send_from_directory(PUBLIC / "admin", "index.html")


@app.get("/admin/<path:asset>")
def admin_asset(asset):
    return send_from_directory(PUBLIC / "admin", asset)


@app.get("/<path:page>")
def public_page(page):
    requested = (PUBLIC / page).resolve()
    if not requested.is_relative_to(PUBLIC.resolve()) or not requested.is_file():
        abort(404)
    return send_from_directory(PUBLIC, page)


@app.errorhandler(Exception)
def handle_error(error):
    if isinstance(error, HTTPException):
        return jsonify(error="Request could not be completed."), error.code
    app.logger.error("Unhandled request error: %s", type(error).__name__)
    return jsonify(error="Request could not be completed."), 500


if __name__ == "__main__":
    app.run(debug=False, host="127.0.0.1")
