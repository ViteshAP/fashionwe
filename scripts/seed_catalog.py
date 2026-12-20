import hashlib
import json
import sys
from importlib import import_module
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
app = import_module("app")


PRODUCTS = [
    {
        "slug": "sienna-cotton-wrap-dress",
        "name": "Sienna Cotton Wrap Dress",
        "description": "A light, easy-moving wrap silhouette with a softly defined waist and relaxed sleeves. A polished daytime favourite that can be dressed up after hours.",
        "category": "women",
        "price_minor": 249900,
        "sizes": ["XS", "S", "M", "L", "XL"],
        "size_stock": {"XS": 8, "S": 12, "M": 16, "L": 12, "XL": 8},
        "colors": [{"name": "Sienna", "hex": "#B95F47"}, {"name": "Ivory", "hex": "#F2EBDD"}],
    },
    {
        "slug": "sage-tailored-co-ord",
        "name": "Sage Tailored Co-ord",
        "description": "A clean, relaxed two-piece look with a softly structured jacket and a versatile straight-leg fit. Pair together or wear each piece on its own.",
        "category": "women",
        "price_minor": 329900,
        "sizes": ["XS", "S", "M", "L", "XL"],
        "size_stock": {"XS": 6, "S": 10, "M": 14, "L": 10, "XL": 6},
        "colors": [{"name": "Sage", "hex": "#A4AD91"}, {"name": "Black", "hex": "#24211E"}],
    },
    {
        "slug": "ivory-occasion-dress",
        "name": "Ivory Occasion Dress",
        "description": "A minimal occasion-ready dress with an airy, graceful silhouette and a refined finish. Made for celebrations, dinners, and thoughtful gifting.",
        "category": "women",
        "price_minor": 299900,
        "sizes": ["XS", "S", "M", "L", "XL"],
        "size_stock": {"XS": 5, "S": 8, "M": 12, "L": 8, "XL": 5},
        "colors": [{"name": "Ivory", "hex": "#F2EBDD"}, {"name": "Rose", "hex": "#C77B83"}],
    },
    {
        "slug": "navy-everyday-suit",
        "name": "Navy Everyday Suit",
        "description": "A smart, modern two-piece look with a clean jacket and tapered profile. A versatile choice for celebrations and dressier days.",
        "category": "men",
        "price_minor": 499900,
        "sizes": ["S", "M", "L", "XL", "XXL"],
        "size_stock": {"S": 3, "M": 6, "L": 8, "XL": 6, "XXL": 3},
        "colors": [{"name": "Navy", "hex": "#293C59"}, {"name": "Slate", "hex": "#737B87"}],
    },
    {
        "slug": "sandstone-casual-jacket",
        "name": "Sandstone Casual Jacket",
        "description": "A warm neutral layer with a relaxed shape and everyday pockets. Easy over a tee for off-duty outfits and cooler evenings.",
        "category": "men",
        "price_minor": 289900,
        "sizes": ["S", "M", "L", "XL", "XXL"],
        "size_stock": {"S": 5, "M": 8, "L": 12, "XL": 8, "XXL": 5},
        "colors": [{"name": "Camel", "hex": "#B88A5A"}, {"name": "Olive", "hex": "#82845D"}],
    },
    {
        "slug": "classic-white-shirt",
        "name": "Classic White Shirt",
        "description": "A crisp, easy-to-style button-up with a clean collar and comfortable everyday fit. Wear it open over a tee or tucked in for a smarter look.",
        "category": "men",
        "price_minor": 179900,
        "sizes": ["S", "M", "L", "XL", "XXL"],
        "size_stock": {"S": 8, "M": 12, "L": 16, "XL": 12, "XXL": 8},
        "colors": [{"name": "White", "hex": "#F7F5EF"}, {"name": "Sky", "hex": "#83B6D2"}],
    },
    {
        "slug": "mini-explorer-outfit",
        "name": "Mini Explorer Outfit",
        "description": "A comfortable, mix-and-match look for busy little days, with an easy top and play-ready bottoms.",
        "category": "kids",
        "price_minor": 169900,
        "sizes": ["2Y", "4Y", "6Y", "8Y", "10Y"],
        "size_stock": {"2Y": 5, "4Y": 8, "6Y": 10, "8Y": 8, "10Y": 5},
        "colors": [{"name": "Navy", "hex": "#293C59"}, {"name": "Sand", "hex": "#D7C2A3"}],
    },
    {
        "slug": "playday-cotton-dress",
        "name": "Playday Cotton Dress",
        "description": "A cheerful, easy-care dress with a comfortable fit for playdates, family outings, and everyday adventures.",
        "category": "kids",
        "price_minor": 149900,
        "sizes": ["2Y", "4Y", "6Y", "8Y", "10Y"],
        "size_stock": {"2Y": 4, "4Y": 7, "6Y": 10, "8Y": 7, "10Y": 4},
        "colors": [{"name": "Rose", "hex": "#C77B83"}, {"name": "Gray", "hex": "#929397"}],
    },
    {
        "slug": "everyday-stripe-tee",
        "name": "Everyday Stripe Tee",
        "description": "A soft, lightweight tee with timeless stripes and an easy fit made for all-day comfort and quick outfit changes.",
        "category": "kids",
        "price_minor": 89900,
        "sizes": ["2Y", "4Y", "6Y", "8Y", "10Y"],
        "size_stock": {"2Y": 6, "4Y": 10, "6Y": 14, "8Y": 10, "10Y": 6},
        "colors": [{"name": "Sky", "hex": "#83B6D2"}, {"name": "Navy", "hex": "#293C59"}],
    },
]


def image_name(slug):
    return hashlib.sha256(("fashionwe:" + slug).encode("utf-8")).hexdigest()[:32] + ".jpg"


def main():
    for product in PRODUCTS:
        image_path = app.PRODUCT_IMAGE_DIR / image_name(product["slug"])
        if not image_path.is_file():
            raise FileNotFoundError(f"Missing product image: {image_path}")

    seeded_ids = {}
    with app.connect_db() as db:
        db.execute("UPDATE products SET is_active=0 WHERE lower(name) IN ('frd', 'chicken')")
        for product in PRODUCTS:
            row = db.execute(
                "SELECT id FROM products WHERE name=? AND category=? ORDER BY id LIMIT 1",
                (product["name"], product["category"]),
            ).fetchone()
            if row:
                seeded_ids[product["slug"]] = row["id"]
                continue
            image_url = "/product-images/" + image_name(product["slug"])
            stock = sum(product["size_stock"].values())
            cursor = db.execute(
                "INSERT INTO products(name,description,category,price_minor,stock,sizes,size_stock,colors,image_url) "
                "VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    product["name"],
                    product["description"],
                    product["category"],
                    product["price_minor"],
                    stock,
                    json.dumps(product["sizes"]),
                    json.dumps(product["size_stock"]),
                    json.dumps(product["colors"]),
                    image_url,
                ),
            )
            seeded_ids[product["slug"]] = cursor.lastrowid

        homepage = db.execute("SELECT featured_product_id FROM homepage_content WHERE id=1").fetchone()
        current_featured = homepage["featured_product_id"] if homepage else None
        if current_featured is None or not db.execute(
            "SELECT 1 FROM products WHERE id=? AND is_active=1", (current_featured,)
        ).fetchone():
            db.execute(
                "UPDATE homepage_content SET featured_product_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=1",
                (seeded_ids["sienna-cotton-wrap-dress"],),
            )

        counts = {
            row["category"]: row["count"]
            for row in db.execute(
                "SELECT category,COUNT(*) AS count FROM products WHERE is_active=1 GROUP BY category"
            )
        }

    print("Active products by category: " + ", ".join(f"{key}={counts.get(key, 0)}" for key in ("women", "men", "kids")))


if __name__ == "__main__":
    main()
