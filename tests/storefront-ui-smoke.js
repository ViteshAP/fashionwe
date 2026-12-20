const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.listeners = {};
    this.attributes = {};
    this.classList = { toggle() {} };
    this.textContent = '';
    this.value = '';
    this.disabled = false;
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  setAttribute(name, value) { this.attributes[name] = value; }
  fire(type) { (this.listeners[type] || []).forEach((handler) => handler({ type, target: this })); }
}

class CustomEventMock {
  constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
}

const products = [
  { id: 1, name: 'Linen shirt', category: 'men', stock: 6, sizes: ['XS', 'S', 'M'], size_stock: { XS: 1, S: 2, M: 3 }, price_minor: 10000, discounted_price_minor: null },
  { id: 2, name: 'Wool coat', category: 'women', stock: 0, sizes: ['XL'], size_stock: { XL: 0 }, price_minor: 50000, discounted_price_minor: null },
];

function makePage(ids, initialStorage) {
  const handlers = {};
  const nodes = Object.fromEntries(ids.map((id) => [id, new Element('div')]));
  const document = {
    addEventListener(type, handler) { (handlers[type] ||= []).push(handler); },
    dispatchEvent(event) { (handlers[event.type] || []).forEach((handler) => handler(event)); },
    createElement(tagName) { return new Element(tagName); },
    getElementById(id) { return nodes[id] || null; },
    ready() { (handlers.DOMContentLoaded || []).forEach((handler) => handler()); },
  };
  const storage = new Map(Object.entries(initialStorage).map(([key, value]) => [key, JSON.stringify(value)]));
  const localStorage = {
    getItem(key) { return storage.get(key) ?? null; },
    setItem(key, value) { storage.set(key, String(value)); },
  };
  let checkoutArgs;
  const window = { FashionweBuyProduct(...args) { checkoutArgs = args; } };
  const context = vm.createContext({
    document, localStorage, window, CustomEvent: CustomEventMock,
    Option: class extends Element { constructor(text, value) { super('option'); this.textContent = text; this.value = value; } },
    Intl, Map, Set,
    JSON, Math, Number, String, Array, encodeURIComponent,
    fetch: async () => ({ ok: true, json: async () => products }),
  });
  return {
    document, nodes, localStorage, context,
    read(key) { return JSON.parse(localStorage.getItem(key) || '[]'); },
    checkoutArgs() { return checkoutArgs; },
  };
}

function descendants(node) {
  return [node, ...node.children.filter((child) => child && typeof child === 'object').flatMap(descendants)];
}

function loadScript(page, path) {
  vm.runInContext(fs.readFileSync(path, 'utf8'), page.context, { filename: path });
  page.document.ready();
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

async function testCart() {
  const page = makePage(['cart-items', 'cart-message', 'cart-total'], {
    'fashionwe-cart': [{ productId: 1, size: 'M', quantity: 2 }, { productId: 2, size: 'XL', quantity: 1 }],
  });
  loadScript(page, 'public/js/cart.js');
  await pause();

  const quantity = descendants(page.nodes['cart-items']).find((node) => node.tagName === 'input');
  assert.equal(quantity.value, '2');
  quantity.value = '9';
  quantity.fire('change');
  await pause();
  assert.equal(page.read('fashionwe-cart').find((item) => item.productId === 1).quantity, 3, 'quantity is capped to current stock');

  const checkout = descendants(page.nodes['cart-items']).find((node) => node.textContent === 'Checkout this item' && !node.disabled);
  assert.ok(checkout);
  checkout.fire('click');
  assert.equal(page.checkoutArgs()[2], 3, 'checkout receives the selected bag quantity');
  assert.equal(page.checkoutArgs()[3], 'M', 'checkout receives the selected size');

  const remove = descendants(page.nodes['cart-items']).find((node) => node.textContent === 'Remove');
  remove.fire('click');
  assert.equal(page.read('fashionwe-cart').some((item) => item.productId === 1), false, 'remove deletes the item');
  assert.equal(descendants(page.nodes['cart-items']).some((node) => node.textContent === 'Checkout this item' && node.disabled), true, 'sold-out products cannot be checked out');
}

async function testWishlist() {
  const page = makePage(['wishlist-items', 'wishlist-message'], {
    'fashionwe-wishlist': [1, 2], 'fashionwe-cart': [],
  });
  loadScript(page, 'public/js/wishlist.js');
  await pause();
  const cards = page.nodes['wishlist-items'].children;
  assert.equal(cards.length, 2);
  const size = descendants(cards[0]).find((node) => node.tagName === 'select');
  size.value = 'S'; size.fire('change');
  const addToBag = descendants(cards[0]).find((node) => node.textContent === 'Add to bag');
  assert.equal(addToBag.disabled, false);
  addToBag.fire('click');
  assert.deepEqual(page.read('fashionwe-cart'), [{ productId: 1, size: 'S', color: '', quantity: 1 }]);
  const remove = descendants(cards[0]).find((node) => node.textContent === 'Remove');
  remove.fire('click');
  assert.deepEqual(page.read('fashionwe-wishlist'), [2]);
  assert.equal(descendants(page.nodes['wishlist-items']).some((node) => node.textContent === 'Add to bag' && node.disabled), true, 'sold-out wishlist products cannot be added to the bag');
}

(async () => {
  await testCart();
  await testWishlist();
  console.log('Cart quantity, stock cap, checkout, remove, wishlist add/remove smoke checks passed.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
