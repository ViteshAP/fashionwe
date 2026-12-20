document.addEventListener("DOMContentLoaded", async function () {
  var host = document.getElementById("detail-content"), message = document.getElementById("detail-message");
  var id = Number(new URLSearchParams(location.search).get("id"));
  if (!id || !Number.isInteger(id)) { message.textContent = "Choose a product from the collection to see its details."; return; }
  try {
    var response = await fetch("/api/products", { credentials: "same-origin" });
    if (!response.ok) throw new Error("Could not load this product.");
    var products = await response.json(), product = products.find(function (item) { return item.id === id; });
    if (!product) { message.textContent = "This product is no longer available."; return; }
    message.textContent = "";
    var layout = document.createElement("div"); layout.className = "detail-layout";
    var imageUrls = Array.isArray(product.image_urls) ? product.image_urls : (product.image_url ? [product.image_url] : []);
    if (imageUrls.length) {
      var gallery = document.createElement("div"); gallery.className = "detail-gallery";
      var mainImage = document.createElement("img"); mainImage.src = imageUrls[0]; mainImage.alt = product.name; mainImage.className = "detail-photo"; gallery.appendChild(mainImage);
      if (imageUrls.length > 1) {
        var thumbnails = document.createElement("div"); thumbnails.className = "detail-thumbnails";
        imageUrls.forEach(function (url, index) {
          var thumb = document.createElement("button"); thumb.type = "button"; thumb.className = "detail-thumbnail"; thumb.setAttribute("aria-label", "View photo " + (index + 1));
          var thumbImage = document.createElement("img"); thumbImage.src = url; thumbImage.alt = ""; thumb.appendChild(thumbImage);
          thumb.addEventListener("click", function () { mainImage.src = url; thumbnails.querySelectorAll("button").forEach(function (button) { button.classList.toggle("is-selected", button === thumb); }); });
          thumbnails.appendChild(thumb);
        });
        thumbnails.querySelector("button")?.classList.add("is-selected");
        gallery.appendChild(thumbnails);
      }
      layout.appendChild(gallery);
    }
    var copy = document.createElement("section"); copy.className = "detail-copy";
    var category = document.createElement("p"); category.className = "eyebrow"; category.textContent = product.category.toUpperCase();
    var title = document.createElement("h1"); title.textContent = product.name;
    var description = document.createElement("p"); description.className = "detail-description"; description.textContent = product.description || "";
    var currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
    var price = document.createElement("p"); price.className = "product-prices"; price.textContent = currency.format((product.discounted_price_minor ?? product.price_minor) / 100);
    if (product.discounted_price_minor !== null) price.textContent += " (" + product.offer_label + ": " + product.offer_percent + "% off)";
    var stock = document.createElement("p"); stock.className = "product-stock"; stock.textContent = product.stock ? product.stock + " in stock" : "Sold out";
    var actions = document.createElement("div"); actions.className = "product-actions detail-actions";
    var sizes = Array.isArray(product.sizes) ? product.sizes : [], colors = Array.isArray(product.colors) ? product.colors : [];
    var selectedSize = "", selectedColor = "";
    function available(size) { return size && product.size_stock ? Number(product.size_stock[size]) || 0 : Number(product.stock) || 0; }
    function optionGroup(label, className) {
      var group = document.createElement("fieldset"); group.className = "variant-group " + className;
      var legend = document.createElement("legend"); legend.textContent = label;
      var choices = document.createElement("div"); choices.className = "variant-options";
      group.append(legend, choices); actions.appendChild(group); return choices;
    }
    var colorButtons = null, sizeButtons = null;
    if (colors.length) {
      colorButtons = optionGroup("Colour", "colour-group");
      colors.forEach(function (color) {
        var choice = document.createElement("button"); choice.type = "button"; choice.className = "variant-choice colour-choice"; choice.textContent = color.name;
        choice.style.setProperty("--swatch", color.hex); choice.setAttribute("aria-pressed", "false");
        choice.addEventListener("click", function () { selectedColor = color.name; colorButtons.querySelectorAll("button").forEach(function (button) { button.setAttribute("aria-pressed", String(button === choice)); }); updateSelection(); });
        colorButtons.appendChild(choice);
      });
    }
    if (sizes.length) {
      sizeButtons = optionGroup("Size", "size-group");
      sizes.forEach(function (size) {
        var count = available(size), choice = document.createElement("button"); choice.type = "button"; choice.className = "variant-choice size-choice"; choice.textContent = size;
        choice.disabled = !count; choice.setAttribute("aria-pressed", "false"); choice.setAttribute("aria-label", size + ", " + count + " available");
        choice.addEventListener("click", function () { selectedSize = size; sizeButtons.querySelectorAll("button").forEach(function (button) { button.setAttribute("aria-pressed", String(button === choice)); }); updateSelection(); });
        sizeButtons.appendChild(choice);
      });
    }
    var buy = document.createElement("button"); buy.type = "button"; buy.className = "primary"; buy.textContent = "Buy now";
    var add = document.createElement("button"); add.type = "button"; add.className = "secondary"; add.textContent = "Add to bag";
    function updateSelection() {
      var count = available(selectedSize), ready = Boolean(product.stock) && (!sizes.length || Boolean(selectedSize)) && (!colors.length || Boolean(selectedColor));
      stock.textContent = selectedSize ? (count ? count + " in stock for " + selectedSize : selectedSize + " sold out") : product.stock + " total in stock";
      buy.disabled = !ready || !count; add.disabled = !ready || !count;
    }
    updateSelection();
    buy.addEventListener("click", function () { if (colors.length && !selectedColor) { message.textContent = "Choose a colour for " + product.name + "."; colorButtons.querySelector("button")?.focus(); return; } if (sizes.length && !selectedSize) { message.textContent = "Choose a size for " + product.name + "."; sizeButtons.querySelector("button:not(:disabled)")?.focus(); return; } if (window.FashionweBuyProduct) window.FashionweBuyProduct(product, buy, undefined, selectedSize, selectedColor); });
    add.addEventListener("click", function () { var cart; try { cart = JSON.parse(localStorage.getItem("fashionwe-cart") || "[]"); } catch (_) { cart = []; } var count = available(selectedSize); var existing = cart.find(function (item) { return item.productId === product.id && (item.size || "") === selectedSize && (item.color || "") === selectedColor; }); if (existing) existing.quantity = Math.min(count, 10, (Number(existing.quantity) || 0) + 1); else cart.push({ productId: product.id, size: selectedSize, color: selectedColor, quantity: 1 }); localStorage.setItem("fashionwe-cart", JSON.stringify(cart)); document.dispatchEvent(new CustomEvent("fashionwe:cart-updated")); message.textContent = product.name + " added to your bag."; });
    var wish = document.createElement("button"); wish.type = "button"; wish.className = "secondary";
    function updateWishLabel() { var saved; try { saved = JSON.parse(localStorage.getItem("fashionwe-wishlist") || "[]"); } catch (_) { saved = []; } wish.textContent = saved.includes(product.id) ? "Saved to wishlist" : "Save to wishlist"; wish.setAttribute("aria-pressed", String(saved.includes(product.id))); }
    updateWishLabel();
    wish.addEventListener("click", function () { var saved; try { saved = JSON.parse(localStorage.getItem("fashionwe-wishlist") || "[]"); } catch (_) { saved = []; } var index = saved.indexOf(product.id); if (index >= 0) saved.splice(index, 1); else saved.push(product.id); localStorage.setItem("fashionwe-wishlist", JSON.stringify(saved)); updateWishLabel(); document.dispatchEvent(new CustomEvent("fashionwe:wishlist-updated")); message.textContent = index >= 0 ? product.name + " removed from your wishlist." : product.name + " saved to your wishlist."; });
    actions.append(buy, add, wish); copy.append(category, title); if (description.textContent) copy.appendChild(description); copy.append(price, stock, actions); layout.append(copy); host.appendChild(layout);
  } catch (error) { message.textContent = error.message; message.classList.add("is-error"); }
});


