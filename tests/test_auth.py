import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app as auth


class AuthTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.original_database = auth.DATABASE
        auth.DATABASE = Path(self.temp.name) / "auth.db"
        auth.init_db()
        auth.LIMITS.clear()
        self.client = auth.app.test_client()
        self.base = "https://fashionwe.test" if auth.PRODUCTION else "http://localhost"

    def tearDown(self):
        auth.DATABASE = self.original_database
        self.temp.cleanup()

    def headers(self):
        token = self.client.get("/api/auth/csrf", base_url=self.base).json["csrfToken"]
        return {"Origin": self.base, "X-CSRF-Token": token}

    def register(self, email="test@example.com", password="correct horse battery", name="Taylor Sample"):
        return self.client.post("/api/auth/register", base_url=self.base, headers=self.headers(), json={"name": name, "email": email, "password": password})

    def login(self, email="test@example.com", password="correct horse battery"):
        return self.client.post("/api/auth/login", base_url=self.base, headers=self.headers(), json={"email": email, "password": password})

    def test_registration_duplicate_and_password_hash(self):
        created = self.register(email=" TEST@Example.com ")
        self.assertEqual(created.status_code, 201)
        self.assertIn("user", created.json)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)
        self.assertEqual(self.register(email="test@example.com").status_code, 202)
        with auth.connect_db() as db:
            stored = db.execute("SELECT email,password_hash FROM users").fetchone()
            columns = {row["name"] for row in db.execute("PRAGMA table_info(users)")}
            tables = {row["name"] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        self.assertEqual(stored["email"], "test@example.com")
        self.assertNotIn("correct horse battery", stored["password_hash"])
        self.assertTrue(stored["password_hash"].startswith("$argon2id$"))
        self.assertNotIn("email_verified", columns)
        self.assertNotIn("email_verifications", tables)

    def test_weak_and_common_password_rejected(self):
        self.assertEqual(self.register(email="a@example.com", password="short").status_code, 400)
        self.assertEqual(self.register(email="b@example.com", password="1234567890").status_code, 400)

    def test_login_success_and_generic_failure(self):
        self.register()
        self.client.post("/api/auth/logout", base_url=self.base, headers=self.headers())
        good = self.login()
        self.assertEqual(good.status_code, 200)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 200)
        cookie = next(value for value in good.headers.getlist("Set-Cookie") if auth.COOKIE in value)
        self.assertIn("HttpOnly", cookie)
        self.assertIn("SameSite=Lax", cookie)
        if auth.PRODUCTION:
            self.assertIn("Secure", cookie)
        wrong_password = self.login(password="incorrect password")
        unknown_email = self.login(email="missing@example.com", password="incorrect password")
        self.assertEqual(wrong_password.status_code, 401)
        self.assertEqual(unknown_email.status_code, 401)
        self.assertEqual(wrong_password.json["error"], "Incorrect email or password")
        self.assertEqual(unknown_email.json["error"], wrong_password.json["error"])

    def test_production_cookie_is_secure(self):
        self.base = "https://localhost"
        with patch.object(auth, "PRODUCTION", True), patch.object(auth, "COOKIE", "__Host-sid"):
            result = self.register()
        self.assertEqual(result.status_code, 201)
        cookie = next(value for value in result.headers.getlist("Set-Cookie") if "__Host-sid" in value)
        self.assertIn("HttpOnly", cookie)
        self.assertIn("Secure", cookie)
        self.assertIn("SameSite=Lax", cookie)
        self.assertIn("Path=/", cookie)

    def test_csrf_rate_limit_logout_expiry_and_me(self):
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        no_csrf = self.client.post("/api/auth/login", base_url=self.base, json={"email": "x@example.com", "password": "bad"})
        self.assertEqual(no_csrf.status_code, 403)
        for _ in range(5):
            self.login(email="nobody@example.com", password="wrong password")
        self.assertEqual(self.login(email="nobody@example.com", password="wrong password").status_code, 429)
        auth.LIMITS.clear()
        self.register()
        raw = self.client.get_cookie(auth.COOKIE).value
        with auth.connect_db() as db:
            db.execute("UPDATE sessions SET expires_at=0")
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.client.set_cookie(auth.COOKIE, raw)
        self.login()
        session = self.client.get_cookie(auth.COOKIE).value
        self.assertEqual(self.client.post("/api/auth/logout", base_url=self.base, headers=self.headers()).status_code, 200)
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        with auth.connect_db() as db:
            self.assertIsNone(db.execute("SELECT id_hash FROM sessions WHERE id_hash=?", (auth.digest(session),)).fetchone())

    def test_input_injection_is_treated_as_data(self):
        result = self.login(email="' OR 1=1 --", password="' OR 1=1 --")
        self.assertEqual(result.status_code, 401)
        with auth.connect_db() as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM users").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
