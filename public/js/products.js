document.addEventListener("DOMContentLoaded", function () {
  var grid = document.getElementById("product-grid");
  var message = document.getElementById("products-message");

  var category = grid?.dataset.category || document.querySelector("main[data-category]")?.dataset.category || null;
  if (!["women", "men", "kids"].includes(category)) category = null;
  var pendingLogin = null;
  var formatter = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
  var money = function (minor) { return formatter.format(minor / 100); };

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function say(text, isError) {
    if (!message) return;
    message.textContent = text || "";
    message.classList.toggle("is-error", Boolean(isError));
  }

  async function json(url, options) {
    var response = await fetch(url, Object.assign({ credentials: "same-origin" }, options || {}));
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) {
      var error = new Error(data.error || "Something went wrong. Please try again.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function signedIn() {
    var response = await fetch("/api/auth/me", { credentials: "same-origin" });
    if (response.status === 401) return false;
    if (!response.ok) throw new Error("We couldn't check your sign-in. Please try again.");
    return true;
  }

  function requireLogin(productName) {
    if (pendingLogin) return pendingLogin;
    pendingLogin = new Promise(function (resolve) {
      var finished = false;
      function finish(success) {
        if (finished) return;
        finished = true;
        document.removeEventListener("fashionwe:login-success", onSuccess);
        document.removeEventListener("fashionwe:login-cancelled", onCancelled);
        resolve(success);
      }
      function onSuccess() { finish(true); }
      function onCancelled() { finish(false); }
      document.addEventListener("fashionwe:login-success", onSuccess);
      document.addEventListener("fashionwe:login-cancelled", onCancelled);
      var detail = { message: "Sign in to buy " + productName + ".", handled: false };
      document.dispatchEvent(new CustomEvent("fashionwe:login-required", { detail: detail }));
      if (!detail.handled) {
        say("Sign-in is not available right now. Please try again later.", true);
        finish(false);
      }
    }).finally(function () { pendingLogin = null; });
    return pendingLogin;
  }

  function idempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
    if (!window.crypto || typeof window.crypto.getRandomValues !== "function") throw new Error("Secure order submission is unavailable in this browser.");
    var bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, function (value) { return value.toString(16).padStart(2, "0"); }).join("");
  }

  function discountedUnit(product) {
    if (Number.isInteger(product.discounted_price_minor)) return product.discounted_price_minor;
    if (product.offer_percent) return Math.round(product.price_minor * (100 - product.offer_percent) / 100);
    return product.price_minor;
  }

  function stockFor(product, size) {
    return size && product.size_stock ? Number(product.size_stock[size]) || 0 : Number(product.stock) || 0;
  }

  async function confirmDialog(product, initialQuantity, initialSize) {
    var options = await json("/api/orders/form-options");
    if (!options.districts) options.districts = await json("/delivery-districts.json");
    return new Promise(function (resolve, reject) {
      var dialog = element("dialog", "buy-dialog");
      dialog.setAttribute("aria-labelledby", "buy-title");
      var form = element("form");
      form.noValidate = true;
      var title = element("h2", null, "Buy " + product.name);
      title.id = "buy-title";
      var quantity = element("select");
      quantity.setAttribute("aria-label", "Quantity");
      for (var count = 1; count <= Math.min(10, stockFor(product, initialSize)); count += 1) {
        var option = document.createElement("option");
        option.value = String(count);
        option.textContent = String(count);
        quantity.appendChild(option);
      }
      if (initialQuantity) quantity.value = String(Math.max(1, Math.min(initialQuantity, stockFor(product, initialSize), 10)));
      var errorBox = element("p", "buy-error");
      errorBox.setAttribute("role", "alert");
      var fields = element("div", "buy-fields");
      function field(label, control, optional) {
        var wrapper = element("label", null);
        wrapper.append(element("span", null, label + (optional ? " (optional)" : "")), control);
        fields.appendChild(wrapper);
      }
      function input(name, type, autocomplete, max) {
        var control = element("input"); control.name = name; control.id = "buy-" + name;
        control.type = type; control.autocomplete = autocomplete; control.maxLength = max;
        control.setAttribute("aria-label", name);
        return control;
      }
      var sizes = Array.isArray(product.sizes) ? product.sizes : [];
      var sizeSelect = null;
      if (sizes.length) {
        sizeSelect = element("select"); sizeSelect.name = "size"; sizeSelect.id = "buy-size";
        sizeSelect.setAttribute("aria-label", "Size");
        sizeSelect.appendChild(new Option("Choose a size", ""));
        sizes.forEach(function (value) { var available = stockFor(product, value); var option = new Option(value + " (" + available + " available)", value); option.disabled = !available; sizeSelect.appendChild(option); });
        if (initialSize) sizeSelect.value = initialSize;
      }
      quantity.name = "quantity"; quantity.id = "buy-quantity";
      field("Quantity", quantity);
      if (sizeSelect) field("Size", sizeSelect);
      if (sizeSelect) sizeSelect.addEventListener("change", function () {
        var selected = stockFor(product, sizeSelect.value), prior = Number(quantity.value) || 1;
        quantity.replaceChildren();
        for (var count = 1; count <= Math.min(10, selected); count += 1) quantity.appendChild(new Option(String(count), String(count)));
        if (selected) quantity.value = String(Math.min(prior, selected, 10));
        updateTotal();
      });
      var phone = input("phone", "tel", "tel", 30); phone.inputMode = "tel";
      phone.placeholder = "98765 43210"; field("Mobile number", phone);
      var country = element("select"); country.name = "country"; country.id = "buy-country"; country.autocomplete = "country-name";
      options.countries.forEach(function (value) { country.appendChild(new Option(value, value)); }); field("Country", country);
      var state = element("select"); state.name = "state"; state.id = "buy-state"; state.autocomplete = "address-level1";
      state.appendChild(new Option("Select state", ""));
      options.states.forEach(function (value) { state.appendChild(new Option(value, value)); }); field("State", state);
      var district = element("select"); district.name = "district"; district.id = "buy-district"; district.disabled = true;
      district.appendChild(new Option("Select state first", ""));
      function updateDistricts() {
        district.replaceChildren(new Option(state.value ? "Select district" : "Select state first", ""));
        (options.districts[state.value] || []).forEach(function (value) { district.appendChild(new Option(value, value)); });
        district.disabled = !state.value;
      }
      state.addEventListener("change", updateDistricts);
      field("District", district);
      var area = input("area", "text", "address-line2", 100); field("Area or locality", area);
      var door = input("door_no", "text", "address-line1", 30); field("Door or flat number", door);
      var pin = input("pincode", "text", "postal-code", 6); pin.inputMode = "numeric"; field("Pincode", pin);
      var landmark = input("landmark", "text", "off", 100); field("Nearby landmark", landmark, true);
      var unit = discountedUnit(product);
      var priceLine = element("p", null, product.offer_percent
        ? money(unit) + " each (" + product.offer_label + ": " + product.offer_percent + "% off)"
        : money(unit) + " each");
      var total = element("p", "buy-total");
      function updateTotal() { total.textContent = "Total " + money(unit * Number(quantity.value)); }
      quantity.addEventListener("change", updateTotal);
      updateTotal();
      var actions = element("div", "buy-actions");
      var cancel = element("button", "ghost", "Cancel");
      cancel.type = "button";
      cancel.addEventListener("click", function () { dialog.close("cancel"); });
      var submit = element("button", "primary", "Place order");
      submit.value = "place-order";
      actions.append(cancel, submit);
      form.append(title, priceLine, errorBox, fields, total, actions);
      dialog.appendChild(form);
      document.body.appendChild(dialog);
      var key = idempotencyKey(), result = null, failure = null;
      form.addEventListener("submit", async function (event) {
        event.preventDefault(); errorBox.textContent = "";
        fields.querySelectorAll("[aria-invalid]").forEach(function (node) { node.removeAttribute("aria-invalid"); });
        var values = Object.fromEntries(new FormData(form));
        var cleanPhone = values.phone.replace(/[\s-]/g, "");
        var invalid = sizeSelect && !values.size ? "size"
          : !/^(\+91|91|0)?[6-9]\d{9}$/.test(cleanPhone) ? "phone"
          : !values.state ? "state" : values.district.trim().length < 2 ? "district"
          : values.area.trim().length < 2 ? "area" : !values.door_no.trim() ? "door_no"
          : !/^[1-9]\d{5}$/.test(values.pincode.trim()) ? "pincode" : null;
        if (invalid) { errorBox.textContent = "Please check the highlighted field."; form.elements[invalid]?.focus(); form.elements[invalid]?.setAttribute("aria-invalid", "true"); return; }
        submit.disabled = true;
        try {
          var csrf = await json("/api/auth/csrf");
          var orderBody = { product_id: product.id, quantity: Number(values.quantity), delivery: {
            phone: values.phone, country: values.country, state: values.state, district: values.district,
            area: values.area, door_no: values.door_no, pincode: values.pincode, landmark: values.landmark } };
          if (values.size) orderBody.size = values.size;
          result = await json("/api/orders", { method: "POST", headers: { "Content-Type": "application/json",
            "X-CSRF-Token": csrf.token || csrf.csrfToken, "Idempotency-Key": key },
            body: JSON.stringify(orderBody) });
          dialog.close("success");
        } catch (error) {
          if (error.status === 400 && error.field) {
            errorBox.textContent = error.message;
            var target = form.elements[error.field];
            if (target) { target.setAttribute("aria-invalid", "true"); target.focus(); }
          } else if (error.status === 401 || (error.status === 409 && /sold out|only \d+ left/i.test(error.message))) {
            failure = error; dialog.close("error");
          } else { errorBox.textContent = error.message; }
        } finally { submit.disabled = false; }
      });
      dialog.addEventListener("close", function () {
        dialog.remove(); if (failure) reject(failure); else resolve(result);
      }, { once: true });
      dialog.showModal();
    });
  }

  async function buy(product, button, initialQuantity, initialSize) {
    button.disabled = true;
    say("");
    try {
      if (!await signedIn() && !await requireLogin(product.name)) return;
      var result = await confirmDialog(product, initialQuantity, initialSize);
      if (!result) return;
      document.dispatchEvent(new CustomEvent("fashionwe:order-placed", { detail: { product: product, result: result } }));
      try { sessionStorage.setItem("fashionwe-last-order", JSON.stringify(result)); }
      catch (_) { say("Your order was placed, but this browser could not save the confirmation details.", true); return; }
      window.location.assign("/order-confirmation.html");
    } catch (error) {
      say(error.status === 401 ? "Your session ended. Press Buy to sign in again." : error.message, true);
      if (error.status === 409) await load().catch(function () {});
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  }

  function card(product) {
    var article = element("article", "product-card");
    var visual = element("div", "product-visual product-visual-" + product.category);
    if (typeof product.image_url === "string" && /^\/product-images\/[a-f0-9]{32}\.jpg$/.test(product.image_url)) {
      var photo = element("img", "product-photo");
      photo.src = product.image_url;
      photo.alt = product.name;
      photo.loading = "lazy";
      visual.appendChild(photo);
    } else visual.setAttribute("aria-hidden", "true");

    var copy = element("div", "product-copy");
    var categoryLabel = element("p", "eyebrow", product.category.toUpperCase());
    var name = element("h2", null, product.name);
    var detailLink = element("a", "product-detail-link", "View details");
    detailLink.href = "/product-details.html?id=" + encodeURIComponent(product.id);
    var sizes = Array.isArray(product.sizes) ? product.sizes : [];
    function selectedStock() { return stockFor(product, sizeSelect ? sizeSelect.value : ""); }
    var sizeSelect = null;
    if (sizes.length) {
      sizeSelect = element("select", "product-size");
      sizeSelect.setAttribute("aria-label", "Choose size for " + product.name);
      sizeSelect.appendChild(new Option("Choose a size", ""));
      sizes.forEach(function (value) { var available = stockFor(product, value); var option = new Option(value + " (" + available + " available)", value); option.disabled = !available; sizeSelect.appendChild(option); });
      copy.appendChild(sizeSelect);
    }
    var priceLine = element("p", "product-prices");
    if (product.offer_percent) {
      priceLine.append(element("del", null, money(product.price_minor)), " ", element("strong", null, money(discountedUnit(product))));
      copy.append(categoryLabel, name, element("p", "product-offer", product.offer_label + " · " + product.offer_percent + "% off"), priceLine);
    } else {
      priceLine.appendChild(element("strong", null, money(product.price_minor)));
      copy.append(categoryLabel, name, priceLine);
    }
    var stock = element("p", product.stock === 0 ? "product-stock is-sold-out" : "product-stock",
      product.stock === 0 ? "Sold out" : product.stock + " total left");
    var button = element("button", "primary product-buy", "Buy");
    button.type = "button";
    button.disabled = sizes.length > 0 || product.stock === 0;
    button.setAttribute("aria-label", "Buy " + product.name);
    button.addEventListener("click", function () {
      if (sizes.length && !sizeSelect.value) { say("Choose a size for " + product.name + ".", true); sizeSelect.focus(); return; }
      buy(product, button, undefined, sizeSelect ? sizeSelect.value : "");
    });
    if (sizeSelect) sizeSelect.addEventListener("change", function () {
      button.disabled = !sizeSelect.value || !selectedStock();
      addToBag.disabled = !sizeSelect.value || !selectedStock();
      stock.textContent = sizeSelect.value ? (selectedStock() ? selectedStock() + " left in " + sizeSelect.value : sizeSelect.value + " sold out") : product.stock + " total left";
    });
    var actions = element("div", "product-actions");
    var addToBag = element("button", "secondary product-add", "Add to bag");
    addToBag.type = "button";
    addToBag.disabled = product.stock === 0 || (sizes.length > 0 && !sizeSelect.value);
    addToBag.setAttribute("aria-label", "Add " + product.name + " to bag");
    addToBag.addEventListener("click", function () {
      if (sizes.length && !sizeSelect.value) { say("Choose a size for " + product.name + ".", true); sizeSelect.focus(); return; }
      var cart = readList("fashionwe-cart");
      var selectedSize = sizeSelect ? sizeSelect.value : "";
      var entry = cart.find(function (item) { return item.productId === product.id && (item.size || "") === selectedSize; });
      var available = stockFor(product, selectedSize);
      if (entry) entry.quantity = Math.min(available, 10, (Number(entry.quantity) || 0) + 1);
      else cart.push({ productId: product.id, size: selectedSize, quantity: 1 });
      saveList("fashionwe-cart", cart);
      document.dispatchEvent(new CustomEvent("fashionwe:cart-updated"));
      say(entry && entry.quantity >= Math.min(available, 10) ? "Bag quantity updated to current stock limit." : product.name + " added to your bag.");
    });
    var favorite = element("button", "secondary product-favorite", "♡ Save");
    favorite.type = "button";
    favorite.setAttribute("aria-pressed", String(readList("fashionwe-wishlist").includes(product.id)));
    favorite.addEventListener("click", function () {
      var saved = readList("fashionwe-wishlist"), index = saved.indexOf(product.id);
      if (index >= 0) { saved.splice(index, 1); favorite.textContent = "♡ Save"; favorite.setAttribute("aria-pressed", "false"); say(product.name + " removed from your wishlist."); }
      else { saved.push(product.id); favorite.textContent = "♥ Saved"; favorite.setAttribute("aria-pressed", "true"); say(product.name + " saved to your wishlist."); }
      saveList("fashionwe-wishlist", saved);
      document.dispatchEvent(new CustomEvent("fashionwe:wishlist-updated"));
    });
    var aux = element("div", "product-aux"); aux.append(addToBag, favorite);
    copy.append(stock, button, detailLink, aux);
    article.append(visual, copy);
    return article;
  }

  async function load() {
    if (!grid) return;
    var products = await json("/api/products");
    if (category) products = products.filter(function (product) { return product.category === category; });
    grid.replaceChildren.apply(grid, products.length
      ? products.map(card)
      : [element("p", "empty-state", "New pieces are on their way.")]);
  }

  window.FashionweBuyProduct = buy;
  if (grid && message) load().catch(function () { say("Could not load products. Refresh to try again.", true); });

  function readList(key) {
    try { var list = JSON.parse(localStorage.getItem(key) || "[]"); return Array.isArray(list) ? list : []; }
    catch (_) { return []; }
  }
  function saveList(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch (_) { say("Your browser could not save this change. Check storage settings.", true); }
  }
});
