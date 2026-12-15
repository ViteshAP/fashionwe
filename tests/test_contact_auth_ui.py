import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class ContactAuthUiTests(unittest.TestCase):
    def test_contact_page_loads_database_values_without_embedded_contact_info(self):
        html = (ROOT / "public" / "contact.html").read_text(encoding="utf-8")
        script = (ROOT / "public" / "js" / "contact.js").read_text(encoding="utf-8")
        self.assertIn('id="contact-email"', html)
        self.assertIn('id="contact-mobile"', html)
        self.assertIn('src="js/contact.js"', html)
        self.assertNotIn("hello@fashionwe.com", html)
        self.assertIn("fetch('/api/contact'", script)
        self.assertIn("emailLink.textContent", script)
        self.assertIn("mobileLink.textContent", script)

    def test_admin_contact_editor_calls_protected_api(self):
        html = (ROOT / "public" / "admin" / "index.html").read_text(encoding="utf-8")
        script = (ROOT / "public" / "admin" / "admin.js").read_text(encoding="utf-8")
        self.assertIn('id="contact-edit"', html)
        self.assertIn('id="contact-save"', html)
        self.assertIn("api('/contact', 'PUT'", script)
        self.assertIn("api('/contact')", script)
        self.assertIn("X-CSRF-Token", script)

    def test_customer_auth_popup_keeps_normal_registration_and_has_no_otp_controls(self):
        html = (ROOT / "public" / "js" / "main.js").read_text(encoding="utf-8")
        self.assertIn('"/api/auth/register"', html)
        self.assertIn('"/api/auth/login"', html)
        self.assertNotIn("verification code", html.lower())
        self.assertNotIn("resend-verification", html)
        self.assertIn('new CustomEvent("fashionwe:login-success")', html)
        self.assertNotIn("innerHTML", html)


if __name__ == "__main__":
    unittest.main()
