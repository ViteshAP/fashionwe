document.addEventListener("DOMContentLoaded", function () {
  var toggle = document.querySelector(".menu-toggle");
  var nav = document.querySelector(".main-nav");
  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      var isOpen = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(isOpen));
      toggle.setAttribute("aria-label", isOpen ? "Close navigation" : "Open navigation");
    });
  }
  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
  var count = document.getElementById("cart-count");
  enhanceHeaderActions();
  function updateCartCount() {
    var current = readStore("fashionwe-cart");
    if (count) {
      var total = current.reduce(function (sum, item) { return sum + (Number(item.quantity) || 1); }, 0);
      count.textContent = String(total);
      var bag = count.closest('a[href$="cart.html"]');
      if (bag) bag.setAttribute("aria-label", "Bag, " + total + (total === 1 ? " item" : " items"));
    }
  }
  updateCartCount();
  document.addEventListener("fashionwe:cart-updated", updateCartCount);
  initAuth();
});

function makeHeaderIcon(kind) {
  var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  var shapes = kind === "heart"
    ? [["path", { d: "M20.8 4.7a5.5 5.5 0 0 0-7.8 0L12 5.8l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.4 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" }]]
    : kind === "bag"
      ? [["path", { d: "M5.5 8h13l1 13h-15z" }], ["path", { d: "M9 8V6a3 3 0 0 1 6 0v2" }]]
      : [["circle", { cx: "12", cy: "8", r: "3.5" }], ["path", { d: "M5 21a7 7 0 0 1 14 0" }]];
  shapes.forEach(function (shape) {
    var node = document.createElementNS("http://www.w3.org/2000/svg", shape[0]);
    Object.keys(shape[1]).forEach(function (attribute) { node.setAttribute(attribute, shape[1][attribute]); });
    svg.appendChild(node);
  });
  return svg;
}

function enhanceHeaderActions() {
  var links = document.querySelector(".header-links");
  if (!links) return;
  var wishlist = links.querySelector('a[href$="wishlist.html"]');
  var bag = links.querySelector('a[href$="cart.html"]');
  [[wishlist, "heart", "Wishlist", "header-action-wishlist"], [bag, "bag", "Bag", "header-action-bag"]].forEach(function (item) {
    var link = item[0];
    if (!link) return;
    link.classList.add("header-action", item[3]);
    link.setAttribute("aria-label", item[2]);
    var labelNode = Array.from(link.childNodes).find(function (node) { return node.nodeType === Node.TEXT_NODE && node.textContent.trim(); });
    if (labelNode) {
      var label = document.createElement("span");
      label.className = "header-action-label";
      label.textContent = labelNode.textContent.trim();
      link.replaceChild(label, labelNode);
    }
    link.insertBefore(makeHeaderIcon(item[1]), link.firstChild);
  });
}

function initAuth() {
  var links = document.querySelector(".header-links");
  var header = document.querySelector(".site-header");
  if (!links || !header) return;
  var trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "auth-trigger header-action";
  var triggerLabel = document.createElement("span");
  triggerLabel.className = "header-action-label";
  triggerLabel.textContent = "Login";
  trigger.append(makeHeaderIcon("user"), triggerLabel);
  trigger.setAttribute("aria-label", "Login");
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  links.appendChild(trigger);

  var backdrop = document.createElement("div");
  backdrop.className = "auth-backdrop";
  backdrop.hidden = true;
  var panel = document.createElement("section");
  panel.className = "auth-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "auth-title");
  panel.setAttribute("aria-describedby", "auth-message");
  panel.hidden = true;
  var eyebrow = document.createElement("p");
  eyebrow.className = "eyebrow";
  eyebrow.textContent = "YOUR FASHIONWE ACCOUNT";
  var title = document.createElement("h2");
  title.id = "auth-title";
  title.textContent = "Welcome back.";
  var tabs = document.createElement("div");
  tabs.className = "auth-tabs";
  var signTab = makeButton("Sign in", "auth-tab is-active");
  var createTab = makeButton("Create account", "auth-tab");
  signTab.setAttribute("aria-selected", "true");
  signTab.setAttribute("role", "tab");
  signTab.id = "auth-tab-login";
  signTab.setAttribute("aria-controls", "auth-form");
  createTab.setAttribute("aria-selected", "false");
  createTab.setAttribute("role", "tab");
  createTab.id = "auth-tab-register";
  createTab.setAttribute("aria-controls", "auth-form");
  tabs.setAttribute("role", "tablist");
  tabs.append(signTab, createTab);
  var form = document.createElement("form");
  form.className = "auth-form";
  form.id = "auth-form";
  form.noValidate = true;
  var message = document.createElement("p");
  message.id = "auth-message";
  message.className = "auth-message";
  message.setAttribute("aria-live", "polite");
  var authContext = document.createElement("p");
  authContext.className = "auth-context";
  authContext.setAttribute("role", "status");
  authContext.setAttribute("aria-live", "polite");
  var close = makeButton("Close", "auth-close");
  close.setAttribute("aria-label", "Close sign in panel");
  panel.append(eyebrow, title, tabs, authContext, form, message, close);
  header.append(backdrop, panel);

  var mode = "login", csrfToken = "", user = null, returnFocus = trigger, authDialogOpen = false, loginRequestGeneration = 0;
  var menu = document.createElement("div");
  menu.className = "auth-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  var logout = makeButton("Log out", "auth-logout");
  logout.setAttribute("role", "menuitem");
  menu.appendChild(logout);
  header.appendChild(menu);

  function makeButton(label, className) {
    var button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    return button;
  }
  function field(label, name, type, autocomplete, required) {
    var wrap = document.createElement("label");
    wrap.className = "auth-field";
    wrap.textContent = label;
    var input = document.createElement("input");
    input.name = name;
    input.type = type;
    input.autocomplete = autocomplete;
    input.required = true;
    input.maxLength = name === "password" ? 128 : 254;
    if (name === "password") input.minLength = 10;
    wrap.appendChild(input);
    if (name === "password") {
      var reveal = makeButton("Show", "auth-show");
      reveal.addEventListener("click", function () {
        input.type = input.type === "password" ? "text" : "password";
        reveal.textContent = input.type === "password" ? "Show" : "Hide";
      });
      wrap.appendChild(reveal);
    }
    if (name === "password" && mode === "register") {
      var hint = document.createElement("small");
      hint.className = "auth-hint";
      hint.textContent = "Use 10–128 characters. A longer, unique phrase is stronger.";
      wrap.appendChild(hint);
    }
    return wrap;
  }
  function renderForm() {
    form.replaceChildren();
    if (mode === "register") form.appendChild(field("Name", "name", "text", "name", true));
    form.append(field("Email", "email", "email", "email", true), field("Password", "password", "password", mode === "login" ? "current-password" : "new-password", true));
    var submit = document.createElement("button");
    submit.className = "button button-dark auth-submit";
    submit.type = "submit";
    submit.textContent = mode === "login" ? "Sign in" : "Create account";
    form.appendChild(submit);
    title.textContent = mode === "login" ? "Welcome back." : "Make it yours.";
    signTab.classList.toggle("is-active", mode === "login");
    createTab.classList.toggle("is-active", mode === "register");
    signTab.setAttribute("aria-selected", String(mode === "login"));
    createTab.setAttribute("aria-selected", String(mode === "register"));
    signTab.tabIndex = mode === "login" ? 0 : -1;
    createTab.tabIndex = mode === "register" ? 0 : -1;
  }
  function open() {
    returnFocus = trigger;
    menu.hidden = true;
    authDialogOpen = true;
    trigger.setAttribute("aria-expanded", "false");
    backdrop.hidden = false;
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    document.body.classList.add("auth-open");
    form.querySelector("input")?.focus();
  }
  function closePanel(succeeded) {
    if (panel.hidden) return;
    var cancelled = authDialogOpen && !succeeded;
    authDialogOpen = false;
    if (cancelled) loginRequestGeneration += 1;
    backdrop.hidden = true;
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    document.body.classList.remove("auth-open");
    returnFocus.focus();
    if (cancelled) document.dispatchEvent(new CustomEvent("fashionwe:login-cancelled"));
  }
  function setUser(value) {
    user = value;
    triggerLabel.textContent = value ? "Hi, " + value.name.trim().split(/\s+/)[0] : "Login";
    trigger.setAttribute("aria-label", value ? "Account for " + value.name.trim().split(/\s+/)[0] : "Login");
    trigger.setAttribute("aria-haspopup", value ? "menu" : "dialog");
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }
  function request(path, body) {
    return fetch(path, { method: body ? "POST" : "GET", credentials: "same-origin", headers: body ? { "Content-Type": "application/json", "X-CSRF-Token": csrfToken } : {}, body: body ? JSON.stringify(body) : undefined });
  }
  function refreshCsrf() {
    return request("/api/auth/csrf").then(function (response) { return response.json(); }).then(function (data) { csrfToken = data.csrfToken || ""; });
  }
  signTab.addEventListener("click", function () { mode = "login"; message.textContent = ""; renderForm(); form.querySelector("input")?.focus(); });
  createTab.addEventListener("click", function () { mode = "register"; message.textContent = ""; renderForm(); form.querySelector("input")?.focus(); });
  tabs.addEventListener("keydown", function (event) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    mode = event.key === "Home" ? "login" : event.key === "End" ? "register" : mode === "login" ? "register" : "login";
    message.textContent = "";
    renderForm();
    (mode === "login" ? signTab : createTab).focus();
  });
  trigger.addEventListener("click", function () {
    if (user) {
      menu.hidden = !menu.hidden;
      trigger.setAttribute("aria-expanded", String(!menu.hidden));
      if (!menu.hidden) logout.focus();
    }
    else { mode = "login"; message.textContent = ""; authContext.textContent = ""; renderForm(); open(); }
  });
  close.addEventListener("click", closePanel);
  backdrop.addEventListener("click", closePanel);
  document.addEventListener("keydown", function (event) {
    if (user && !menu.hidden && event.key === "Escape") { menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); trigger.focus(); return; }
    if (panel.hidden) return;
    if (event.key === "Escape") { closePanel(); return; }
    if (event.key === "Tab") {
      var focusables = Array.from(panel.querySelectorAll("button:not(:disabled),input:not(:disabled)"));
      var first = focusables[0], last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  document.addEventListener("click", function (event) {
    if (user && !menu.hidden && !menu.contains(event.target) && event.target !== trigger) {
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
    }
  });
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    message.textContent = "";
    if (!form.checkValidity()) {
      var invalid = form.querySelector(":invalid");
      message.textContent = invalid ? invalid.validationMessage : "Please check the information entered.";
      invalid?.focus();
      return;
    }
    var data = Object.fromEntries(new FormData(form).entries());
    var password = data.password;
    if (password.length < 10 || password.length > 128) { message.textContent = "Password must be between 10 and 128 characters."; return; }
    var submit = form.querySelector("[type=submit]");
    submit.disabled = true;
    submit.textContent = "Please wait…";
    request(mode === "login" ? "/api/auth/login" : "/api/auth/register", data).then(function (response) {
      return response.json().then(function (result) { if (!response.ok) throw new Error(result.error || result.message || "Could not sign in."); return result; });
    }).then(function (result) {
      if (result.user) {
        setUser(result.user);
        closePanel(true);
        document.dispatchEvent(new CustomEvent("fashionwe:login-success"));
      } else message.textContent = result.message || "If the address can be registered, your account is ready.";
    }).catch(function (error) { message.textContent = error.message || "A network error occurred. Please try again."; }).finally(function () {
      if (submit.isConnected) { submit.disabled = false; submit.textContent = mode === "login" ? "Sign in" : "Create account"; }
    });
  });
  logout.addEventListener("click", function () {
    refreshCsrf().then(function () { return request("/api/auth/logout", {}); }).then(function () { setUser(null); }).catch(function () { message.textContent = "Could not log out. Please try again."; });
  });
  document.addEventListener("fashionwe:login-required", function (event) {
    if (!event.detail || typeof event.detail !== "object") return;
    event.detail.handled = true;
    var generation = ++loginRequestGeneration;
    request("/api/auth/me").then(function (response) {
      if (generation !== loginRequestGeneration) return;
      if (response.ok) return response.json().then(function (data) {
        setUser(data.user);
        closePanel(true);
        document.dispatchEvent(new CustomEvent("fashionwe:login-success"));
      });
      if (response.status !== 401) throw new Error("We couldn't check your sign-in. Please try again.");
      mode = "login";
      message.textContent = "";
      authContext.textContent = typeof event.detail.message === "string" ? event.detail.message : "Sign in to continue.";
      renderForm();
      open();
    }).catch(function () {
      if (generation !== loginRequestGeneration) return;
      authContext.textContent = "";
      message.textContent = "We couldn't check your sign-in. Please try again.";
      document.dispatchEvent(new CustomEvent("fashionwe:login-cancelled"));
    });
  });
  renderForm();
  refreshCsrf().then(function () { return request("/api/auth/me"); }).then(function (response) { if (response.ok) return response.json(); return null; }).then(function (data) { if (data && data.user) setUser(data.user); }).catch(function () {});
}

function readStore(key) {
  try {
    var value = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(value) ? value : [];
  } catch (_) { return []; }
}
