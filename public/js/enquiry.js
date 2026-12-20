document.addEventListener("DOMContentLoaded", function () {
  var form = document.getElementById("styling-enquiry-form");
  if (!form) return;

  var productSelect = document.getElementById("enquiry-product");
  var sizeSelect = document.getElementById("enquiry-size");
  var colorSelect = document.getElementById("enquiry-color");
  var message = document.getElementById("enquiry-message");
  var selectedProduct = null;
  var csrfToken = "";
  var formatter = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

  function status(text, isError) {
    message.textContent = text;
    message.classList.toggle("is-error", Boolean(isError));
  }

  async function getJson(url) {
    var response = await fetch(url, { credentials: "same-origin", headers: { Accept: "application/json" } });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok) throw new Error(data.error || "Could not load the styling enquiry form.");
    return data;
  }

  function updateSelection() {
    var image = document.getElementById("selection-image");
    image.replaceChildren();
    if (!selectedProduct) {
      image.appendChild(document.createElement("span")).textContent = "Choose a garment to see it here.";
      document.getElementById("selection-name").textContent = "Your garment";
      document.getElementById("selection-category").textContent = "Fashionwe collection";
      document.getElementById("selection-price").textContent = "—";
      document.getElementById("selection-size").textContent = "Choose a size";
      document.getElementById("selection-color").textContent = "As shown";
      document.getElementById("selection-description").textContent = "Your product details will appear here.";
      return;
    }

    if (selectedProduct.image_url) {
      var photo = document.createElement("img");
      photo.src = selectedProduct.image_url;
      photo.alt = selectedProduct.name;
      image.appendChild(photo);
    } else {
      image.appendChild(document.createElement("span")).textContent = selectedProduct.name;
    }
    document.getElementById("selection-name").textContent = selectedProduct.name;
    document.getElementById("selection-category").textContent = selectedProduct.category;
    var price = selectedProduct.discounted_price_minor ?? selectedProduct.price_minor;
    document.getElementById("selection-price").textContent = formatter.format(price / 100);
    document.getElementById("selection-size").textContent = sizeSelect.value || (selectedProduct.sizes.length ? "Choose a size" : "No size options");
    document.getElementById("selection-color").textContent = colorSelect.value || "As shown";
    document.getElementById("selection-description").textContent = selectedProduct.description || "";
  }

  function chooseProduct() {
    selectedProduct = null;
    var id = Number(productSelect.value);
    if (id) selectedProduct = products.find(function (product) { return product.id === id; }) || null;
    sizeSelect.replaceChildren(new Option(selectedProduct ? "Choose a size" : "Choose a garment first", ""));
    colorSelect.replaceChildren(new Option(selectedProduct ? "As shown" : "Choose a garment first", ""));
    sizeSelect.disabled = !selectedProduct || !selectedProduct.sizes.length;
    colorSelect.disabled = !selectedProduct || !selectedProduct.colors.length;
    sizeSelect.required = Boolean(selectedProduct && selectedProduct.sizes.length);
    colorSelect.required = Boolean(selectedProduct && selectedProduct.colors.length);
    if (selectedProduct) {
      selectedProduct.sizes.forEach(function (size) {
        var available = selectedProduct.size_stock ? Number(selectedProduct.size_stock[size]) || 0 : selectedProduct.stock;
        sizeSelect.appendChild(new Option(size + " (" + available + " available)", size));
      });
      selectedProduct.colors.forEach(function (color) { colorSelect.appendChild(new Option(color.name, color.name)); });
    }
    updateSelection();
  }

  var products = [];
  productSelect.addEventListener("change", chooseProduct);
  sizeSelect.addEventListener("change", updateSelection);
  colorSelect.addEventListener("change", updateSelection);

  form.elements.preferred_contact.addEventListener("change", function () {
    form.elements.phone.required = form.elements.preferred_contact.value !== "email";
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (!form.reportValidity()) return;
    var submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    status("Sending your enquiry…");
    try {
      var response = await fetch("/api/style-enquiries", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken, Accept: "application/json" },
        body: JSON.stringify({
          name: form.elements.name.value,
          email: form.elements.email.value,
          phone: form.elements.phone.value,
          preferred_contact: form.elements.preferred_contact.value,
          product_id: Number(productSelect.value),
          size: sizeSelect.value,
          color: colorSelect.value,
          quantity: Number(form.elements.quantity.value),
          message: form.elements.message.value,
        }),
      });
      var data = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(data.error || "Your enquiry could not be sent. Please try again.");
      form.reset();
      productSelect.value = "";
      chooseProduct();
      form.elements.phone.required = false;
      status("Thank you — your styling enquiry has been sent. We’ll be in touch soon.");
    } catch (error) {
      status(error.message, true);
    } finally {
      submit.disabled = false;
    }
  });

  Promise.all([getJson("/api/auth/csrf"), getJson("/api/products")]).then(function (results) {
    csrfToken = results[0].csrfToken;
    products = results[1];
    products.forEach(function (product) { productSelect.appendChild(new Option(product.name, String(product.id))); });
    chooseProduct();
  }).catch(function (error) {
    status(error.message, true);
  });
});
