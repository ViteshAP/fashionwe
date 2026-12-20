import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

import app as auth
from scripts import create_admin


class AdminTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.original_database = auth.DATABASE
        self.original_image_dir = auth.PRODUCT_IMAGE_DIR
        auth.DATABASE = Path(self.temp.name) / "admin-test.db"
        auth.PRODUCT_IMAGE_DIR = Path(self.temp.name) / "product-images"
        auth.init_db()
        auth.ADMIN_LOGIN_LIMITS.clear()
        with auth.connect_db() as db:
            db.execute("INSERT INTO admins(email,password_hash) VALUES(?,?)", ("boss@fashionwe.test", auth.hasher.hash("a long secure admin password")))
        self.client = auth.app.test_client()
        self.base = "http://localhost"
        self.csrf = ""

    def tearDown(self):
        auth.DATABASE = self.original_database
        auth.PRODUCT_IMAGE_DIR = self.original_image_dir
        self.temp.cleanup()

    def headers(self, token=True, origin=True):
        result = {"Content-Type": "application/json"}
        if origin:
            result["Origin"] = self.base
        if token and self.csrf:
            result["X-CSRF-Token"] = self.csrf
        return result

    def login(self, email="boss@fashionwe.test", password="a long secure admin password", origin=True):
        return self.client.post("/api/admin/login", base_url=self.base, headers=self.headers(token=False, origin=origin), json={"email": email, "password": password})

    def sign_in(self):
        response = self.login()
        self.assertEqual(response.status_code, 200)
        self.csrf = response.json["csrf"]
        return response

    def add_product(self, **overrides):
        payload = {"name": "Linen Shirt", "category": "men", "price_minor": 149900, "stock": 20}
        payload.update(overrides)
        return self.client.post("/api/admin/products", base_url=self.base, headers=self.headers(), json=payload)

    def upload_image(self, product_id, image_bytes, filename="photo.png"):
        return self.client.post(
            f"/api/admin/products/{product_id}/image",
            base_url=self.base,
            headers={"Origin": self.base, "X-CSRF-Token": self.csrf},
            data={"image": (io.BytesIO(image_bytes), filename)},
            content_type="multipart/form-data",
        )

    def test_auth_separation_origin_and_csrf(self):
        self.assertEqual(self.client.get("/api/admin/products").status_code, 401)
        self.assertEqual(self.login(password="wrong password").json["error"], "Incorrect email or password")
        self.assertEqual(self.login(email="unknown@fashionwe.test", password="wrong password").json["error"], "Incorrect email or password")
        self.assertEqual(self.login(origin=False).status_code, 403)
        self.sign_in()
        no_csrf = self.client.post("/api/admin/products", base_url=self.base, headers=self.headers(token=False), json={"name": "Linen Shirt", "category": "men", "price_minor": 149900, "stock": 20})
        self.assertEqual(no_csrf.status_code, 403)
        self.assertIn(self.client.post("/api/admin/register", base_url=self.base, headers=self.headers(), json={}).status_code, (404, 405))

    def test_contact_information_is_admin_only_validated_and_persistent(self):
        self.assertEqual(self.client.get("/api/admin/contact", base_url=self.base).status_code, 401)
        self.assertEqual(self.client.put("/api/admin/contact", base_url=self.base, json={"mobile": "9876543210", "email": "new@example.com"}).status_code, 401)
        customer = auth.app.test_client()
        csrf = customer.get("/api/auth/csrf", base_url=self.base).json["csrfToken"]
        registered = customer.post("/api/auth/register", base_url=self.base, headers={"Origin": self.base, "X-CSRF-Token": csrf}, json={"name": "Customer", "email": "customer@example.test", "password": "customer secure phrase"})
        self.assertEqual(registered.status_code, 201)
        self.assertEqual(customer.get("/api/admin/contact", base_url=self.base).status_code, 401)
        self.assertEqual(customer.put("/api/admin/contact", base_url=self.base, headers={"Origin": self.base, "X-CSRF-Token": csrf}, json={"mobile": "9876543210", "email": "new@example.com"}).status_code, 401)
        public = self.client.get("/api/contact", base_url=self.base)
        self.assertEqual(public.status_code, 200)
        self.assertEqual(public.json["email"], "hello@fashionwe.com")
        self.sign_in()
        no_csrf = self.client.put("/api/admin/contact", base_url=self.base, headers=self.headers(token=False), json={"mobile": "9876543210", "email": "new@example.com"})
        self.assertEqual(no_csrf.status_code, 403)
        foreign = self.client.put("/api/admin/contact", base_url=self.base, headers={**self.headers(), "Origin": "https://attacker.example"}, json={"mobile": "9876543210", "email": "new@example.com"})
        self.assertEqual(foreign.status_code, 403)
        bad_phone = self.client.put("/api/admin/contact", base_url=self.base, headers=self.headers(), json={"mobile": "123", "email": "new@example.com"})
        self.assertEqual(bad_phone.status_code, 400)
        bad_email = self.client.put("/api/admin/contact", base_url=self.base, headers=self.headers(), json={"mobile": "9876543210", "email": "bad"})
        self.assertEqual(bad_email.status_code, 400)
        saved = self.client.put("/api/admin/contact", base_url=self.base, headers=self.headers(), json={"mobile": "098 765-43210", "email": "Support@Example.com"})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json, {"mobile": "+919876543210", "email": "support@example.com"})
        auth.init_db()
        self.assertEqual(self.client.get("/api/contact", base_url=self.base).json, saved.json)

    def test_add_edit_offers_audit_and_public_feed(self):
        self.sign_in()
        first_session_id = self.client.get_cookie(auth.ADMIN_COOKIE).value
        self.sign_in()
        self.assertNotEqual(self.client.get_cookie(auth.ADMIN_COOKIE).value, first_session_id)
        created = self.add_product(sizes=["XS", "M"], size_stock={"XS": 7, "M": 13})
        self.assertEqual(created.status_code, 201)
        product_id = created.json["id"]
        self.assertEqual(created.json["sizes"], ["XS", "M"])
        self.assertEqual(created.json["size_stock"], {"XS": 7, "M": 13})
        self.assertEqual(self.client.get("/api/products").json[0]["sizes"], ["XS", "M"])
        updated = self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json={"price_minor": 129900, "stock": 12, "sizes": ["S", "M", "L"], "size_stock": {"S": 2, "M": 3, "L": 7}})
        self.assertEqual(updated.json["price_minor"], 129900)
        self.assertEqual(updated.json["sizes"], ["S", "M", "L"])
        self.assertEqual(updated.json["size_stock"], {"S": 2, "M": 3, "L": 7})
        set_offer = self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json={"offer": {"label": "Winter sale", "percent": 20, "ends_at": "2099-01-01T00:00:00.000Z"}})
        self.assertEqual(set_offer.json["offer_percent"], 20)
        public = self.client.get("/api/products").json[0]
        self.assertEqual(public["discounted_price_minor"], 103920)
        self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json={"offer": {"label": "Old sale", "percent": 20, "ends_at": "2000-01-01T00:00:00.000Z"}})
        expired = self.client.get("/api/products").json[0]
        self.assertIsNone(expired["offer_label"])
        self.assertIsNone(expired["discounted_price_minor"])
        clear_offer = self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json={"offer": None})
        self.assertIsNone(clear_offer.json["offer_label"])
        injection = self.add_product(name="x'); DROP TABLE products;--")
        self.assertEqual(injection.status_code, 201)
        with auth.connect_db() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM products").fetchone()[0], 2)
            self.assertGreaterEqual(db.execute("SELECT COUNT(*) FROM admin_audit").fetchone()[0], 4)
        raw_session = self.client.get_cookie(auth.ADMIN_COOKIE).value
        with auth.connect_db() as db:
            stored = db.execute("SELECT id_hash FROM admin_sessions WHERE id_hash=?", (auth.digest(raw_session),)).fetchone()[0]
        self.assertEqual(stored, auth.digest(raw_session))
        self.assertNotEqual(stored, raw_session)

    def test_product_edit_limits_and_safe_delete(self):
        self.sign_in()
        self.assertEqual(self.add_product(color="red").status_code, 400)
        product_id = self.add_product().json["id"]
        edited = self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json={"name": "Renamed Shirt", "category": "kids"})
        self.assertEqual((edited.json["name"], edited.json["category"]), ("Renamed Shirt", "kids"))
        for forbidden in ({"name": "x"}, {"category": "other"}, {"price_minor": -1}, {"stock": -1}, {"sizes": ["M", "m"]}, {"sizes": ["<script>"]}, {"offer": {"label": "Sale", "percent": 91, "ends_at": None}}):
            response = self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json=forbidden)
            self.assertEqual(response.status_code, 400, forbidden)
        removed = self.client.delete(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers())
        self.assertEqual(removed.status_code, 200)

    def test_product_accepts_multiple_images_and_can_remove_one(self):
        self.sign_in()
        product_id = self.add_product().json["id"]
        files = []
        for name, color in (("front.png", "red"), ("back.png", "blue")):
            output = io.BytesIO()
            Image.new("RGB", (20, 20), color).save(output, format="PNG")
            files.append((io.BytesIO(output.getvalue()), name, "image/png"))
        response = self.client.post(
            f"/api/admin/products/{product_id}/image",
            base_url=self.base,
            headers={"Origin": self.base, "X-CSRF-Token": self.csrf},
            data={"images": files},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200, response.json)
        image_urls = response.json["image_urls"]
        self.assertEqual(len(image_urls), 2)
        public = next(item for item in self.client.get("/api/products").json if item["id"] == product_id)
        self.assertEqual(public["image_urls"], image_urls)
        removed = self.client.delete(
            f"/api/admin/products/{product_id}/image",
            base_url=self.base,
            headers=self.headers(),
            json={"image_url": image_urls[0]},
        )
        self.assertEqual(removed.status_code, 200)
        self.assertEqual(removed.json["image_urls"], image_urls[1:])

    def test_order_dashboard_statuses_payment_and_safe_product_deletion(self):
        self.sign_in()
        product_id = self.add_product(stock=4).json["id"]
        stamp = auth.now()
        with auth.connect_db() as db:
            db.execute("INSERT INTO users(id,name,email,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)", ("order-customer", "Store Customer", "buyer@example.test", "test-hash", stamp, stamp))
            db.execute("INSERT INTO orders(user_id,product_id,product_name,quantity,unit_price_minor,total_minor,idem_key) VALUES(?,?,?,?,?,?,?)", ("order-customer", product_id, "Linen Shirt", 1, 149900, 149900, "admin-order-key-0001"))
        orders = self.client.get("/api/admin/orders", base_url=self.base)
        self.assertEqual(orders.status_code, 200)
        self.assertEqual(orders.json[0]["customer_email"], "buyer@example.test")
        self.assertEqual(orders.json[0]["payment_status"], "unpaid")
        self.assertEqual(auth.app.test_client().patch("/api/admin/orders/1", base_url=self.base, headers=self.headers(), json={"payment_status": "paid"}).status_code, 401)
        stats = self.client.get("/api/admin/stats", base_url=self.base).json
        self.assertEqual(stats["paid_value_minor"], 0)
        order_id = orders.json[0]["id"]
        archived = self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json={"is_active": False})
        self.assertEqual(archived.status_code, 200)
        self.assertEqual(archived.json["is_active"], 0)
        self.assertNotIn(product_id, [item["id"] for item in self.client.get("/api/products").json])
        admin_product = next(item for item in self.client.get("/api/admin/products").json if item["id"] == product_id)
        self.assertEqual(admin_product["is_active"], 0)
        with auth.connect_db() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM orders WHERE id=?", (order_id,)).fetchone()[0], 1)
        restored = self.client.patch(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers(), json={"is_active": True})
        self.assertEqual(restored.json["is_active"], 1)
        paid = self.client.patch(f"/api/admin/orders/{order_id}", base_url=self.base, headers=self.headers(), json={"payment_status": "paid"})
        self.assertEqual(paid.status_code, 200)
        self.assertEqual(paid.json["payment_status"], "paid")
        self.assertEqual(self.client.get("/api/admin/stats", base_url=self.base).json["paid_value_minor"], 149900)
        unpaid = self.client.patch(f"/api/admin/orders/{order_id}", base_url=self.base, headers=self.headers(), json={"payment_status": "unpaid"})
        self.assertEqual(unpaid.json["payment_status"], "unpaid")
        cancelled = self.client.patch(f"/api/admin/orders/{order_id}", base_url=self.base, headers=self.headers(), json={"status": "cancelled"})
        self.assertEqual(cancelled.status_code, 200)
        self.assertEqual(self.client.delete(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers()).status_code, 409)
        with auth.connect_db() as db:
            self.assertEqual(db.execute("SELECT stock FROM products WHERE id=?", (product_id,)).fetchone()[0], 5)
        self.client.patch(f"/api/admin/orders/{order_id}", base_url=self.base, headers=self.headers(), json={"status": "cancelled"})
        with auth.connect_db() as db:
            self.assertEqual(db.execute("SELECT stock FROM products WHERE id=?", (product_id,)).fetchone()[0], 5)

    def test_image_upload_reencodes_images_and_rejects_fake_files(self):
        self.sign_in()
        product_id = self.add_product().json["id"]
        original = io.BytesIO()
        Image.new("RGBA", (8, 8), (200, 60, 30, 128)).save(original, format="PNG")
        first = self.upload_image(product_id, original.getvalue())
        self.assertEqual(first.status_code, 200)
        first_path = auth.PRODUCT_IMAGE_DIR / first.json["image_url"].rsplit("/", 1)[-1]
        self.assertTrue(first_path.is_file())
        with Image.open(first_path) as stored:
            self.assertEqual(stored.format, "JPEG")
        image_response = self.client.get(first.json["image_url"])
        self.assertEqual(image_response.status_code, 200)
        image_response.close()
        replaced = self.upload_image(product_id, original.getvalue(), "replacement.png")
        self.assertEqual(replaced.status_code, 200)
        self.assertTrue(first_path.exists())
        self.assertEqual(len(replaced.json["image_urls"]), 2)
        self.assertIn("image_url", self.client.get("/api/products").json[0])
        fake = self.upload_image(product_id, b"<svg onload='alert(1)'></svg>", "fake.svg")
        self.assertEqual(fake.status_code, 400)
        oversized = self.upload_image(product_id, b"x" * (auth.MAX_IMAGE_BYTES + 1), "large.png")
        self.assertEqual(oversized.status_code, 400)
        replacement_path = auth.PRODUCT_IMAGE_DIR / replaced.json["image_url"].rsplit("/", 1)[-1]
        self.assertTrue(replacement_path.is_file())
        deleted = self.client.delete(f"/api/admin/products/{product_id}", base_url=self.base, headers=self.headers())
        self.assertEqual(deleted.status_code, 200)
        self.assertFalse(replacement_path.exists())
        self.assertEqual(self.client.get(replaced.json["image_url"]).status_code, 404)

    def test_customer_and_admin_sessions_do_not_cross_authenticate(self):
        self.sign_in()
        customer_client = auth.app.test_client()
        token = customer_client.get("/api/auth/csrf").json["csrfToken"]
        customer_client.post("/api/auth/register", base_url=self.base, headers={"Origin": self.base, "X-CSRF-Token": token}, json={"name": "Store Customer", "email": "customer@fashionwe.test", "password": "a normal customer password"})
        self.assertEqual(customer_client.get("/api/admin/products").status_code, 401)
        self.assertEqual(customer_client.get("/api/admin/orders").status_code, 401)
        self.assertEqual(customer_client.get("/api/admin/stats").status_code, 401)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)

    def test_logout_expiry_headers_and_login_rate_limit(self):
        self.sign_in()
        raw = self.client.get_cookie(auth.ADMIN_COOKIE).value
        self.assertEqual(self.client.get("/api/admin/me").headers["Cache-Control"], "no-store")
        self.assertEqual(self.client.get("/api/admin/me").headers["X-Robots-Tag"], "noindex, nofollow")
        with auth.connect_db() as db:
            db.execute("UPDATE admin_sessions SET expires_at=0 WHERE id_hash=?", (auth.digest(raw),))
        self.assertEqual(self.client.get("/api/admin/me").status_code, 401)
        self.sign_in()
        self.assertEqual(self.client.post("/api/admin/logout", base_url=self.base, headers=self.headers()).status_code, 200)
        self.assertEqual(self.client.get("/api/admin/products").status_code, 401)
        auth.ADMIN_LOGIN_LIMITS.clear()
        for attempt in range(6):
            result = self.login(password=f"incorrect password {attempt}")
        self.assertEqual(result.status_code, 429)
        self.assertIn("Retry-After", result.headers)

    def test_production_cookie_flags_and_admin_page(self):
        self.base = "https://localhost"
        with patch.object(auth, "PRODUCTION", True), patch.object(auth, "ADMIN_COOKIE", "__Host-admin_sid"):
            response = self.login()
            self.assertEqual(response.status_code, 200)
            cookie = next(value for value in response.headers.getlist("Set-Cookie") if "__Host-admin_sid" in value)
            self.assertIn("HttpOnly", cookie)
            self.assertIn("Secure", cookie)
            self.assertIn("SameSite=Strict", cookie)
            self.assertIn("Path=/", cookie)
            page = self.client.get("/admin/", base_url=self.base)
            self.assertEqual(page.status_code, 200)
            self.assertEqual(page.headers["X-Robots-Tag"], "noindex, nofollow")
            self.assertIn("/admin/admin.js", page.get_data(as_text=True))
            page.close()

    def test_admin_is_created_only_by_cli_with_strong_password(self):
        with patch.object(sys, "argv", ["create_admin.py", "created@fashionwe.test"]), patch("scripts.create_admin.getpass.getpass", side_effect=["a very strong admin passphrase", "a very strong admin passphrase"]):
            create_admin.main()
        with auth.connect_db() as db:
            row = db.execute("SELECT email,password_hash FROM admins WHERE email=?", ("created@fashionwe.test",)).fetchone()
        self.assertTrue(row["password_hash"].startswith("$argon2id$"))
        self.assertNotIn("a very strong admin passphrase", row["password_hash"])


if __name__ == "__main__":
    unittest.main()
