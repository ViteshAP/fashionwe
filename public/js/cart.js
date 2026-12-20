document.addEventListener("DOMContentLoaded", function () {
  var list = document.getElementById("cart-items"), message = document.getElementById("cart-message"), totalLine = document.getElementById("cart-total");
  if (!list) return;
  var money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
  function readCart() {
    try { var value = JSON.parse(localStorage.getItem("fashionwe-cart") || "[]"); return Array.isArray(value) ? value : []; }
    catch (_) { return []; }
  }
  function saveCart(cart, notify) {
    localStorage.setItem("fashionwe-cart", JSON.stringify(cart));
    if (notify) document.dispatchEvent(new CustomEvent("fashionwe:cart-updated"));
  }
  function say(text, error) { message.textContent = text; message.classList.toggle("is-error", !!error); }
  function unit(product) { return Number.isInteger(product.discounted_price_minor) ? product.discounted_price_minor : product.price_minor; }
  function stockFor(product, size) { return size && product.size_stock ? Number(product.size_stock[size]) || 0 : Number(product.stock) || 0; }
  function render(products) {
    var cart = readCart();
    var byId = new Map(products.map(function (product) { return [product.id, product]; }));
    cart = cart.filter(function (entry) {
      if (!byId.has(entry.productId) || !Number.isInteger(entry.quantity) || entry.quantity <= 0) return false;
      var sizes = Array.isArray(byId.get(entry.productId).sizes) ? byId.get(entry.productId).sizes : [];
      var colors = Array.isArray(byId.get(entry.productId).colors) ? byId.get(entry.productId).colors.map(function (color) { return color.name; }) : [];
      return (sizes.length ? sizes.includes(entry.size) : !entry.size) && (colors.length ? colors.includes(entry.color) : !entry.color);
    });
    saveCart(cart, false);
    var total = 0;
    var cards = cart.map(function (entry) {
      var product = byId.get(entry.productId), available = stockFor(product, entry.size), quantity = Math.min(entry.quantity, available, 10);
      if (quantity) entry.quantity = quantity;
      total += unit(product) * quantity;
      var article = document.createElement("article"); article.className = "saved-item";
      if (product.image_url) { var image = document.createElement("img"); image.src = product.image_url; image.alt = product.name; image.loading = "lazy"; article.appendChild(image); }
      var info = document.createElement("div"), title = document.createElement("h2"), price = document.createElement("p"), stock = document.createElement("p");
      title.textContent = product.name + (entry.color ? " - " + entry.color : "") + (entry.size ? " / " + entry.size : ""); price.textContent = money.format(unit(product) / 100) + " each"; stock.textContent = available ? available + (entry.size ? " available in this size" : " available") : "Sold out"; info.append(title, price, stock);
      var controls = document.createElement("div"); controls.className = "saved-actions";
      var qty = document.createElement("input"); qty.type = "number"; qty.min = "1"; qty.max = String(Math.min(10, available)); qty.value = String(quantity || 1); qty.setAttribute("aria-label", "Quantity for " + product.name); qty.disabled = available === 0;
      qty.addEventListener("change", function () { var current = readCart(), target = current.find(function (item) { return item.productId === product.id && (item.size || "") === (entry.size || "") && (item.color || "") === (entry.color || ""); }); if (target) target.quantity = Math.max(1, Math.min(Number(qty.value) || 1, available, 10)); saveCart(current, true); render(products); });
      var remove = document.createElement("button"); remove.type = "button"; remove.className = "secondary"; remove.textContent = "Remove";
      remove.addEventListener("click", function () { saveCart(readCart().filter(function (item) { return item.productId !== product.id || (item.size || "") !== (entry.size || "") || (item.color || "") !== (entry.color || ""); }), true); render(products); });
      var checkout = document.createElement("button"); checkout.type = "button"; checkout.className = "primary"; checkout.textContent = "Checkout this item"; checkout.disabled = !available;
      checkout.addEventListener("click", function () { if (window.FashionweBuyProduct) window.FashionweBuyProduct(product, checkout, quantity, entry.size || "", entry.color || ""); });
      controls.append(qty, remove, checkout); article.append(info, controls); return article;
    }).filter(Boolean);
    list.replaceChildren.apply(list, cards);
    if (!cards.length) { say("Your bag is empty. Add something you love from the collection."); totalLine.textContent = ""; return; }
    saveCart(cart, false); totalLine.textContent = "Bag total: " + money.format(total / 100);
    say("Each item is checked out as its own order so stock and order references stay accurate.");
  }
  async function load() {
    try {
      var response = await fetch("/api/products", { credentials: "same-origin" });
      if (!response.ok) throw new Error("Could not load current product availability.");
      render(await response.json());
    } catch (error) { say(error.message, true); }
  }
  document.addEventListener("fashionwe:order-placed", function (event) {
    var product = event.detail.product;
    var remaining = readCart().map(function (item) {
      if (item.productId === product.id && (item.size || "") === (event.detail.result.order.product_size || "") && (item.color || "") === (event.detail.result.order.product_color || "")) item.quantity -= event.detail.result.order.quantity;
      return item;
    }).filter(function (item) { return item.quantity > 0; });
    saveCart(remaining, true);
    load();
  });
  document.addEventListener("fashionwe:cart-updated", load);
  load();
});
