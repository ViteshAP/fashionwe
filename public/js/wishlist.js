document.addEventListener("DOMContentLoaded", function () {
  var list = document.getElementById("wishlist-items"), message = document.getElementById("wishlist-message");
  if (!list) return;
  function read(key) { try { var value = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(value) ? value : []; } catch (_) { return []; } }
  function save(key, value) { localStorage.setItem(key, JSON.stringify(value)); }
  function stockFor(product, size) { return size && product.size_stock ? Number(product.size_stock[size]) || 0 : Number(product.stock) || 0; }
  function render(products) {
    var ids = [...new Set(read("fashionwe-wishlist").filter(Number.isInteger))];
    var cards = products.filter(function (product) { return ids.includes(product.id); }).map(function (product) {
      var article = document.createElement("article"); article.className = "saved-item";
      if (product.image_url) { var image = document.createElement("img"); image.src = product.image_url; image.alt = product.name; image.loading = "lazy"; article.appendChild(image); }
      var info = document.createElement("div"), title = document.createElement("h2"), price = document.createElement("p"), link = document.createElement("a");
      title.textContent = product.name;
      var money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
      price.textContent = money.format((product.discounted_price_minor ?? product.price_minor) / 100);
      if (product.discounted_price_minor !== null) price.textContent += " (" + product.offer_label + ")";
      link.textContent = "View details"; link.href = "/product-details.html?id=" + encodeURIComponent(product.id); info.append(title, price, link);
      var actions = document.createElement("div"); actions.className = "saved-actions";
      var sizes = Array.isArray(product.sizes) ? product.sizes : [], colors = Array.isArray(product.colors) ? product.colors : [], sizeSelect = null, colorSelect = null;
      if (sizes.length) { sizeSelect = document.createElement("select"); sizeSelect.setAttribute("aria-label", "Choose size for " + product.name); sizeSelect.appendChild(new Option("Choose a size", "")); sizes.forEach(function (size) { var count = stockFor(product, size), option = new Option(size + " (" + count + " available)", size); option.disabled = !count; sizeSelect.appendChild(option); }); actions.appendChild(sizeSelect); }
      if (colors.length) { colorSelect = document.createElement("select"); colorSelect.setAttribute("aria-label", "Choose colour for " + product.name); colorSelect.appendChild(new Option("Choose a colour", "")); colors.forEach(function (color) { colorSelect.appendChild(new Option(color.name, color.name)); }); actions.appendChild(colorSelect); }
      var add = document.createElement("button"); add.type = "button"; add.className = "secondary"; add.textContent = "Add to bag"; add.disabled = product.stock === 0 || sizes.length > 0 || colors.length > 0;
      function updateAdd() { add.disabled = !stockFor(product, sizeSelect ? sizeSelect.value : "") || (sizes.length > 0 && !sizeSelect.value) || (colors.length > 0 && !colorSelect.value); }
      if (sizeSelect) sizeSelect.addEventListener("change", updateAdd);
      if (colorSelect) colorSelect.addEventListener("change", updateAdd);
      add.addEventListener("click", function () { if (sizes.length && !sizeSelect.value) { message.textContent = "Choose a size for " + product.name + "."; sizeSelect.focus(); return; } if (colors.length && !colorSelect.value) { message.textContent = "Choose a colour for " + product.name + "."; colorSelect.focus(); return; } var selectedSize = sizeSelect ? sizeSelect.value : "", selectedColor = colorSelect ? colorSelect.value : "", available = stockFor(product, selectedSize); var cart = read("fashionwe-cart"), entry = cart.find(function (item) { return item.productId === product.id && (item.size || "") === selectedSize && (item.color || "") === selectedColor; }); if (entry) entry.quantity = Math.min(available, 10, (Number(entry.quantity) || 0) + 1); else cart.push({ productId: product.id, size: selectedSize, color: selectedColor, quantity: 1 }); save("fashionwe-cart", cart); document.dispatchEvent(new CustomEvent("fashionwe:cart-updated")); message.textContent = product.name + " added to your bag."; });
      var remove = document.createElement("button"); remove.type = "button"; remove.className = "secondary"; remove.textContent = "Remove";
      remove.addEventListener("click", function () { save("fashionwe-wishlist", ids.filter(function (id) { return id !== product.id; })); document.dispatchEvent(new CustomEvent("fashionwe:wishlist-updated")); render(products); });
      actions.append(add, remove); article.append(info, actions); return article;
    });
    list.replaceChildren.apply(list, cards);
    message.textContent = cards.length ? cards.length + (cards.length === 1 ? " saved favourite." : " saved favourites.") : "Your wishlist is waiting for its first favourite.";
  }
  async function load() {
    try { var response = await fetch("/api/products", { credentials: "same-origin" }); if (!response.ok) throw new Error("Could not load your wishlist."); render(await response.json()); }
    catch (error) { message.textContent = error.message; message.classList.add("is-error"); }
  }
  document.addEventListener("fashionwe:wishlist-updated", load);
  load();
});


