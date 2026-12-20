document.addEventListener("DOMContentLoaded", async function () {
  var hero = document.querySelector(".hero");
  if (!hero) return;
  try {
    var responses = await Promise.all([fetch("/api/homepage", { credentials: "same-origin" }), fetch("/api/products", { credentials: "same-origin" })]);
    if (!responses[0].ok || !responses[1].ok) throw new Error("Homepage content unavailable");
    var settings = await responses[0].json(), products = await responses[1].json();
    var eyebrow = document.getElementById("hero-eyebrow"), headline = document.getElementById("hero-headline");
    var description = document.getElementById("hero-description"), primary = document.getElementById("hero-primary"), secondary = document.getElementById("hero-secondary");
    eyebrow.textContent = settings.eyebrow;
    description.textContent = settings.description;
    primary.href = settings.primary_href; primary.replaceChildren(document.createTextNode(settings.primary_label + " "));
    var arrow = document.createElement("span"); arrow.setAttribute("aria-hidden", "true"); arrow.textContent = "→"; primary.appendChild(arrow);
    secondary.textContent = settings.secondary_label; secondary.href = settings.secondary_href;
    headline.replaceChildren();
    var title = settings.headline, accent = settings.accent_word, at = title.toLocaleLowerCase().indexOf(accent.toLocaleLowerCase());
    if (at < 0) headline.textContent = title;
    else { headline.append(document.createTextNode(title.slice(0, at))); var em = document.createElement("em"); em.textContent = title.slice(at, at + accent.length); headline.append(em, document.createTextNode(title.slice(at + accent.length))); }
    document.getElementById("hero-product-count").textContent = String(products.length);
    var featured = products.find(function (product) { return product.id === settings.featured_product_id; });
    var imageUrl = settings.hero_image_url || (featured && featured.image_url) || "";
    var artwork = document.getElementById("hero-art");
    if (typeof imageUrl === "string" && /^\/product-images\/[a-f0-9]{32}\.jpg$/.test(imageUrl)) {
      var image = document.createElement("img"); image.className = "hero-photo"; image.src = imageUrl; image.alt = featured ? featured.name : "Fashionwe seasonal collection"; image.fetchPriority = "high";
      artwork.prepend(image); artwork.classList.add("has-photo"); artwork.setAttribute("role", "group"); artwork.setAttribute("aria-label", "Featured Fashionwe collection");
    }
    if (featured) {
      var card = document.getElementById("featured-piece"); card.href = "/product-details.html?id=" + encodeURIComponent(featured.id); card.hidden = false;
      if (featured.image_url) { var thumb = document.createElement("img"); thumb.src = featured.image_url; thumb.alt = ""; thumb.loading = "lazy"; card.appendChild(thumb); }
      var copy = document.createElement("span"); copy.className = "featured-piece-copy";
      var label = document.createElement("small"); label.textContent = "FEATURED PIECE";
      var name = document.createElement("strong"); name.textContent = featured.name;
      var formatter = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
      var price = document.createElement("small"); price.textContent = formatter.format((featured.discounted_price_minor ?? featured.price_minor) / 100);
      copy.append(label, name, price); card.appendChild(copy);
    }
  } catch (_) { /* Keep the built-in homepage copy if dynamic content is unavailable. */ }
});
