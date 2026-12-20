import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class BuyUiWiringTests(unittest.TestCase):
    def test_home_shop_and_category_pages_mount_the_product_grid(self):
        expected = {"index.html": None, "products.html": None, "women.html": "women", "men.html": "men", "kids.html": "kids"}
        for filename, category in expected.items():
            with self.subTest(page=filename):
                html = (ROOT / "public" / filename).read_text(encoding="utf-8")
                self.assertIn('id="product-grid"', html)
                self.assertIn('src="js/products.js?v=sizes-archive"', html)
                if category:
                    self.assertIn('data-category="' + category + '"', html)

    def test_buy_flow_checks_session_then_waits_for_login_and_confirmation(self):
        source = (ROOT / "public" / "js" / "products.js").read_text(encoding="utf-8")
        self.assertIn('fetch("/api/auth/me"', source)
        self.assertIn("if (!await signedIn() && !await requireLogin(product.name)) return;", source)
        self.assertIn("await confirmDialog(product, initialQuantity, initialSize, initialColor)", source)
        self.assertIn('"/api/orders"', source)
        self.assertIn('"Idempotency-Key": key', source)
        self.assertIn('delivery: {', source)
        self.assertIn('var orderBody = { product_id: product.id, quantity: Number(values.quantity), delivery:', source)
        self.assertIn('if (values.size) orderBody.size = values.size', source)
        self.assertIn('"/api/orders/form-options"', source)
        self.assertIn('input("pincode", "text", "postal-code", 6)', source)
        self.assertIn("if (error.status === 400 && error.field)", source)
        self.assertIn('target.setAttribute("aria-invalid", "true")', source)
        self.assertIn('body: JSON.stringify(orderBody)', source)
        self.assertNotIn("innerHTML", source)

    def test_existing_popup_handles_buy_events_and_uses_text_content(self):
        source = (ROOT / "public" / "js" / "main.js").read_text(encoding="utf-8")
        self.assertIn('addEventListener("fashionwe:login-required"', source)
        self.assertIn("event.detail.handled = true", source)
        self.assertIn("authContext.textContent", source)
        self.assertIn('CustomEvent("fashionwe:login-success")', source)
        self.assertIn('CustomEvent("fashionwe:login-cancelled")', source)
        self.assertNotIn("innerHTML", source)

    def test_responsive_bag_wishlist_and_details_are_wired(self):
        for page in (ROOT / "public").glob("*.html"):
            with self.subTest(page=page.name):
                html = page.read_text(encoding="utf-8-sig")
                self.assertIn('class="menu-toggle"', html)
                self.assertIn('href="css/responsive.css"', html)
        cart = (ROOT / "public" / "cart.html").read_text(encoding="utf-8-sig")
        wishlist = (ROOT / "public" / "wishlist.html").read_text(encoding="utf-8-sig")
        details = (ROOT / "public" / "product-details.html").read_text(encoding="utf-8-sig")
        self.assertIn('id="cart-items"', cart)
        self.assertIn('src="js/products.js?v=sizes-archive"', cart)
        self.assertIn('id="wishlist-items"', wishlist)
        self.assertIn('src="js/product-details.js"', details)
        self.assertIn('id="detail-content"', details)
        self.assertIn('src="js/order-confirmation.js"', (ROOT / "public" / "order-confirmation.html").read_text(encoding="utf-8-sig"))

    def test_product_actions_and_admin_order_section_use_safe_dom_methods(self):
        products = (ROOT / "public" / "js" / "products.js").read_text(encoding="utf-8-sig")
        cart = (ROOT / "public" / "js" / "cart.js").read_text(encoding="utf-8-sig")
        wishlist = (ROOT / "public" / "js" / "wishlist.js").read_text(encoding="utf-8-sig")
        admin = (ROOT / "public" / "admin" / "admin.js").read_text(encoding="utf-8-sig")
        admin_html = (ROOT / "public" / "admin" / "index.html").read_text(encoding="utf-8-sig")
        self.assertIn('"fashionwe-cart"', products)
        self.assertIn('"fashionwe-wishlist"', products)
        self.assertIn('fashionwe:order-placed', products)
        self.assertIn('options.districts[state.value]', products)
        self.assertIn('state.addEventListener("change", updateDistricts)', products)
        self.assertIn('delivery-districts.json', products)
        self.assertIn('Array.isArray(product.sizes)', products)
        self.assertIn('field("Size", sizeSelect)', products)
        self.assertIn('qty.addEventListener("change"', cart)
        self.assertIn('stockFor(product, entry.size)', cart)
        self.assertIn('window.FashionweBuyProduct(product, checkout, quantity, entry.size || "", entry.color || "")', cart)
        self.assertIn('item.size || "") === (entry.size || "")', cart)
        self.assertIn('item.productId !== product.id', cart)
        self.assertIn('ids.filter(function (id) { return id !== product.id; })', wishlist)
        self.assertIn("replaceChildren", wishlist)
        self.assertIn("/orders", admin)
        self.assertIn("/stats", admin)
        self.assertIn('id="order-rows"', admin_html)
        self.assertIn('name="sizes"', admin_html)
        self.assertIn('is_active: !Boolean(p.is_active)', admin)
        self.assertIn('size_stock: sizeStock', admin)
        self.assertIn('name="size_stock"', admin_html)
        self.assertNotIn("innerHTML", products + wishlist + admin)

    def test_environment_secrets_file_is_ignored(self):
        ignored = (ROOT / ".gitignore").read_text(encoding="utf-8-sig").splitlines()
        self.assertIn(".env", ignored)
        self.assertTrue((ROOT / ".env.example").is_file())


if __name__ == "__main__":
    unittest.main()
