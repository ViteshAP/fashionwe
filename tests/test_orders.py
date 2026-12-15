import concurrent.futures
import secrets
import sqlite3
import tempfile
import unittest
import uuid
from pathlib import Path

import app as auth


class OrderTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.original_database = auth.DATABASE
        auth.DATABASE = Path(self.temp.name) / "orders.db"
        auth.init_db()
        auth.LIMITS.clear()
        with auth.connect_db() as db:
            db.executemany(
                "INSERT INTO products(name,category,price_minor,stock,offer_label,offer_percent,offer_ends_at) VALUES(?,?,?,?,?,?,?)",
                [
                    ("Linen Shirt", "men", 100000, 10, None, None, None),
                    ("Wool Coat", "women", 200000, 5, "Winter sale", 20, "2099-01-01T00:00:00.000Z"),
                    ("Old Offer Tee", "kids", 50000, 5, "Gone", 50, "2000-01-01T00:00:00.000Z"),
                    ("Last Pieces", "men", 10000, 3, None, None, None),
                    ("Bulk Socks", "kids", 1000, 1000, None, None, None),
                    ("Address Tests", "men", 1000, 100, None, None, None),
                ],
            )
            db.execute("INSERT INTO products(name,category,price_minor,stock,sizes) VALUES(?,?,?,?,?)", ("Sized Dress", "women", 250000, 6, '["XS","M","XL"]'))
        self.base = "http://localhost"
        self.client, self.user_id = self.create_buyer("alice")

    def tearDown(self):
        auth.DATABASE = self.original_database
        self.temp.cleanup()

    def create_buyer(self, label):
        user_id = str(uuid.uuid4())
        raw_sid = secrets.token_bytes(32).hex()
        stamp = auth.now()
        with auth.connect_db() as db:
            db.execute("INSERT INTO users(id,name,email,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)", (user_id, label, label + "@example.test", "test-hash", stamp, stamp))
            db.execute("INSERT INTO sessions(id_hash,user_id,created_at,last_seen_at,expires_at,ip,user_agent) VALUES(?,?,?,?,?,?,?)", (auth.digest(raw_sid), user_id, stamp, stamp, stamp + auth.SESSION_SECONDS, "127.0.0.1", "test"))
        client = auth.app.test_client()
        client.set_cookie(auth.COOKIE, raw_sid)
        return client, user_id

    def headers(self, key=None, csrf=True, origin=None):
        result = {"Origin": origin if origin is not None else self.base}
        if csrf:
            result["X-CSRF-Token"] = auth.csrf_value()
        if key is not None:
            result["Idempotency-Key"] = key
        return result

    def buy(self, client=None, product_id=1, quantity=1, key=None, csrf=True, origin=None, extra=None):
        body = {"product_id": product_id, "quantity": quantity, "delivery": {
            "phone": "98765 43210", "country": "India", "state": "Tamil Nadu", "district": "Chennai",
            "area": "Adyar", "door_no": "12/3", "pincode": "600020", "landmark": "Near park",
        }}
        if extra:
            body.update(extra)
        return (client or self.client).post(
            "/api/orders", base_url=self.base, headers=self.headers(key, csrf, origin), json=body
        )

    def stock(self, product_id):
        with auth.connect_db() as db:
            return db.execute("SELECT stock FROM products WHERE id=?", (product_id,)).fetchone()["stock"]

    def test_auth_csrf_idempotency_and_strict_client_body(self):
        guest = auth.app.test_client()
        self.assertEqual(self.buy(guest, key="guest-order-key-0001").status_code, 401)
        self.assertEqual(self.buy(csrf=False, key="no-csrf-order-key-0001").status_code, 403)
        self.assertEqual(self.buy(origin="https://attacker.example", key="foreign-order-key-001").status_code, 403)
        self.assertEqual(self.buy(key=None).status_code, 400)
        self.assertEqual(self.buy(extra={"price_minor": 1}, key="client-price-key-0001").status_code, 400)
        self.assertEqual(self.buy(quantity=0, key="quantity-zero-key-0001").status_code, 400)
        self.assertEqual(self.buy(quantity=11, key="quantity-eleven-key-01").status_code, 400)
        self.assertEqual(self.buy(product_id=999, key="unknown-product-key-01").status_code, 404)
        first = self.buy(product_id=1, quantity=2, key="same-purchase-key-0001")
        replay = self.buy(product_id=1, quantity=2, key="same-purchase-key-0001")
        self.assertEqual(first.status_code, 201)
        self.assertEqual(first.json["order"]["payment_status"], "unpaid")
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(replay.json["order"]["id"], first.json["order"]["id"])
        self.assertEqual(self.stock(1), 8)
        conflict = self.buy(product_id=2, quantity=2, key="same-purchase-key-0001")
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(first.headers["Cache-Control"], "no-store")

    def test_server_prices_live_and_expired_offers(self):
        live = self.buy(product_id=2, quantity=1, key="live-offer-order-00001")
        expired = self.buy(product_id=3, quantity=1, key="expired-offer-key-001")
        self.assertEqual(live.json["order"]["unit_price_minor"], 160000)
        self.assertEqual(live.json["order"]["total_minor"], 160000)
        self.assertEqual(live.json["order"]["offer_label"], "Winter sale")
        self.assertEqual(expired.json["order"]["unit_price_minor"], 50000)
        self.assertIsNone(expired.json["order"]["offer_label"])
        self.assertEqual(live.json["ship_to"]["phone"], "+919876543210")
        self.assertEqual(live.json["ship_to"]["landmark"], "Near park")
        with auth.connect_db() as db:
            columns = {row["name"] for row in db.execute("PRAGMA table_info(orders)")}
            self.assertIn("user_id", columns)
            self.assertIn("idem_key", columns)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM orders WHERE user_id=?", (self.user_id,)).fetchone()[0], 2)

    def test_product_size_is_required_validated_and_saved_with_order(self):
        missing = self.buy(product_id=7, key="missing-size-order-0001")
        invalid = self.buy(product_id=7, key="invalid-size-order-0001", extra={"size": "XXL"})
        self.assertEqual((missing.status_code, missing.json["field"]), (400, "size"))
        self.assertEqual((invalid.status_code, invalid.json["field"]), (400, "size"))
        self.assertEqual(self.stock(7), 6)
        placed = self.buy(product_id=7, key="selected-size-order-001", extra={"size": "M"})
        self.assertEqual(placed.status_code, 201, placed.json)
        self.assertEqual(placed.json["order"]["product_size"], "M")
        replay = self.buy(product_id=7, key="selected-size-order-001", extra={"size": "M"})
        conflict = self.buy(product_id=7, key="selected-size-order-001", extra={"size": "XL"})
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(conflict.status_code, 409)
        with auth.connect_db() as db:
            saved = db.execute("SELECT product_size FROM orders WHERE id=?", (placed.json["order"]["id"],)).fetchone()[0]
            inventory = auth.product_row(db.execute("SELECT * FROM products WHERE id=7").fetchone())["size_stock"]
        self.assertEqual(saved, "M")
        self.assertEqual(inventory, {"XS": 2, "M": 1, "XL": 2})

    def test_archived_product_cannot_be_ordered(self):
        with auth.connect_db() as db:
            db.execute("UPDATE products SET is_active=0 WHERE id=6")
        response = self.buy(product_id=6, key="archived-product-order-01")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.stock(6), 100)

    def test_delivery_validation_and_form_options(self):
        options = auth.app.test_client().get("/api/orders/form-options").json
        self.assertEqual(len(options["states"]), 36)
        self.assertEqual(len(options["districts"]), 36)
        self.assertIn("Chennai", options["districts"]["Tamil Nadu"])
        self.assertNotIn("Mumbai City", options["districts"]["Tamil Nadu"])
        invalid_cases = [
            ({"phone": "1234567890"}, "phone"), ({"pincode": "012345"}, "pincode"),
            ({"state": "Atlantis"}, "state"), ({"country": "Canada"}, "country"),
            ({"district": "Mumbai City"}, "district"),
            ({"door_no": ""}, "door_no"), ({"area": "<b>Bad</b>"}, "area"),
            ({"extra": "no"}, "delivery"),
        ]
        for index, (change, field) in enumerate(invalid_cases):
            body = {"product_id": 6, "quantity": 1, "delivery": {
                "phone": "98765 43210", "country": "India", "state": "Tamil Nadu", "district": "Chennai",
                "area": "Adyar", "door_no": "12/3", "pincode": "600020", "landmark": "",
            }}
            body["delivery"].update(change)
            response = self.client.post("/api/orders", base_url=self.base,
                headers=self.headers("invalid-address-key-" + str(index).zfill(4)), json=body)
            self.assertEqual(response.status_code, 400, response.json)
            self.assertEqual(response.json["field"], field)
            self.assertEqual(self.stock(6), 100)
        valid = self.buy(product_id=6, key="normalized-phone-key-0001", extra={"delivery": {
            "phone": "+91 98765-43210", "country": "India", "state": "Tamil Nadu", "district": "Chennai",
            "area": "அடையார்", "door_no": "12/3", "pincode": "600020", "landmark": "",
        }})
        self.assertEqual(valid.status_code, 201, valid.json)
        self.assertEqual(valid.json["ship_to"]["phone"], "+919876543210")
        self.assertIsNone(valid.json["ship_to"]["landmark"])
        self.assertEqual(valid.json["ship_to"]["area"], "அடையார்")

    def test_existing_orders_migrate_without_losing_rows(self):
        old_database = auth.DATABASE
        auth.DATABASE = Path(self.temp.name) / "legacy.db"
        try:
            db = sqlite3.connect(auth.DATABASE)
            db.execute("CREATE TABLE orders(id INTEGER PRIMARY KEY,user_id TEXT,product_id INTEGER,product_name TEXT,quantity INTEGER,unit_price_minor INTEGER,offer_label TEXT,total_minor INTEGER,status TEXT,idem_key TEXT,created_at TEXT)")
            db.execute("INSERT INTO orders VALUES(7,'legacy-user',1,'Old coat',1,2500,NULL,2500,'placed','legacy-order-key','2025-01-01')")
            db.commit(); db.close()
            auth.init_db()
            with auth.connect_db() as migrated:
                row = migrated.execute("SELECT id,product_name,ship_phone FROM orders WHERE id=7").fetchone()
                columns = {item["name"] for item in migrated.execute("PRAGMA table_info(orders)")}
                product_columns = {item["name"] for item in migrated.execute("PRAGMA table_info(products)")}
            self.assertEqual(row["product_name"], "Old coat")
            self.assertEqual(row["ship_phone"], "")
            self.assertTrue({"ship_phone", "ship_country", "ship_state", "ship_district", "ship_area", "ship_door_no", "ship_pincode", "ship_landmark", "product_size", "payment_status"}.issubset(columns))
            self.assertTrue({"is_active", "sizes"}.issubset(product_columns))
        finally:
            auth.DATABASE = old_database

    def test_oversell_and_concurrent_buyers_cannot_take_last_stock(self):
        oversell = self.buy(product_id=4, quantity=10, key="oversell-attempt-key-01")
        self.assertEqual(oversell.status_code, 409)
        self.assertEqual(oversell.json["error"], "Only 3 left")
        buyers = [self.create_buyer("buyer" + str(index))[0] for index in range(5)]
        def submit(index):
            return self.buy(buyers[index], product_id=4, key="race-order-key-0000" + str(index)).status_code
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            statuses = list(pool.map(submit, range(5)))
        self.assertEqual(statuses.count(201), 3)
        self.assertEqual(statuses.count(409), 2)
        self.assertEqual(self.stock(4), 0)
        with auth.connect_db() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM orders WHERE product_id=4").fetchone()[0], 3)

    def test_per_user_order_limit_returns_retry_after(self):
        for number in range(20):
            response = self.buy(product_id=5, key="bulk-order-key-" + str(number).zfill(12))
            self.assertEqual(response.status_code, 201)
        blocked = self.buy(product_id=5, key="bulk-order-key-000000000020")
        self.assertEqual(blocked.status_code, 429)
        self.assertIn("Retry-After", blocked.headers)
        self.assertEqual(self.stock(5), 980)


if __name__ == "__main__":
    unittest.main()
