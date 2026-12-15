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
    if (product.image_url) { var image = document.createElement("img"); image.src = product.image_url; image.alt = product.name; image.className = "detail-photo"; layout.appendChild(image); }
    var copy = document.createElement("section"); copy.className = "detail-copy";
    var category = document.createElement("p"); category.className = "eyebrow"; category.textContent = product.category.toUpperCase();
    var title = document.createElement("h1"); title.textContent = product.name;
    var currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
    var price = document.createElement("p"); price.className = "product-prices"; price.textContent = currency.format((product.discounted_price_minor ?? product.price_minor) / 100);
    if (product.discounted_price_minor !== null) price.textContent += " (" + product.offer_label + ": " + product.offer_percent + "% off)";
    var stock = document.createElement("p"); stock.className = "product-stock"; stock.textContent = product.stock ? product.stock + " in stock" : "Sold out";
    var actions = document.createElement("div"); actions.className = "product-actions";
    var sizes = Array.isArray(product.sizes) ? product.sizes : [], sizeSelect = null;
    function available(size) { return size && product.size_stock ? Number(product.size_stock[size]) || 0 : Number(product.stock) || 0; }
    if (sizes.length) {
      sizeSelect = document.createElement("select"); sizeSelect.className = "product-size"; sizeSelect.setAttribute("aria-label", "Choose size for " + product.name);
      sizeSelect.appendChild(new Option("Choose a size", "")); sizes.forEach(function (size) { var count = available(size), option = new Option(size + " (" + count + " available)", size); option.disabled = !count; sizeSelect.appendChild(option); });
    }
    var buy = document.createElement("button"); buy.type = "button"; buy.className = "primary"; buy.textContent = "Buy now"; buy.disabled = !product.stock || (sizes.length > 0);
    buy.addEventListener("click", function () { if (sizes.length && !sizeSelect.value) { message.textContent = "Choose a size for " + product.name + "."; sizeSelect.focus(); return; } if (window.FashionweBuyProduct) window.FashionweBuyProduct(product, buy, undefined, sizeSelect ? sizeSelect.value : ""); });
    var add = document.createElement("button"); add.type = "button"; add.className = "secondary"; add.textContent = "Add to bag"; add.disabled = !product.stock || (sizes.length > 0);
    if (sizeSelect) sizeSelect.addEventListener("change", function () { var count = available(sizeSelect.value); stock.textContent = sizeSelect.value ? (count ? count + " in stock for " + sizeSelect.value : sizeSelect.value + " sold out") : product.stock + " total in stock"; buy.disabled = !count; add.disabled = !count; });
    add.addEventListener("click", function () { if (sizes.length && !sizeSelect.value) { message.textContent = "Choose a size for " + product.name + "."; sizeSelect.focus(); return; } var cart; try { cart = JSON.parse(localStorage.getItem("fashionwe-cart") || "[]"); } catch (_) { cart = []; } var selectedSize = sizeSelect ? sizeSelect.value : "", count = available(selectedSize); var existing = cart.find(function (item) { return item.productId === product.id && (item.size || "") === selectedSize; }); if (existing) existing.quantity = Math.min(count, 10, (Number(existing.quantity) || 0) + 1); else cart.push({ productId: product.id, size: selectedSize, quantity: 1 }); localStorage.setItem("fashionwe-cart", JSON.stringify(cart)); document.dispatchEvent(new CustomEvent("fashionwe:cart-updated")); message.textContent = product.name + " added to your bag."; });
    var wish = document.createElement("button"); wish.type = "button"; wish.className = "secondary";
    function updateWishLabel() { var saved; try { saved = JSON.parse(localStorage.getItem("fashionwe-wishlist") || "[]"); } catch (_) { saved = []; } wish.textContent = saved.includes(product.id) ? "Saved to wishlist" : "Save to wishlist"; wish.setAttribute("aria-pressed", String(saved.includes(product.id))); }
    updateWishLabel();
    wish.addEventListener("click", function () { var saved; try { saved = JSON.parse(localStorage.getItem("fashionwe-wishlist") || "[]"); } catch (_) { saved = []; } var index = saved.indexOf(product.id); if (index >= 0) saved.splice(index, 1); else saved.push(product.id); localStorage.setItem("fashionwe-wishlist", JSON.stringify(saved)); updateWishLabel(); document.dispatchEvent(new CustomEvent("fashionwe:wishlist-updated")); message.textContent = index >= 0 ? product.name + " removed from your wishlist." : product.name + " saved to your wishlist."; });
    actions.append(buy, add, wish); if (sizeSelect) actions.prepend(sizeSelect); copy.append(category, title, price, stock, actions); layout.append(copy); host.appendChild(layout);
  } catch (error) { message.textContent = error.message; message.classList.add("is-error"); }
});


