(() => {
  let csrf = '';
  const $ = (s) => document.querySelector(s);
  const show = (id) => { $('#login').hidden = id !== 'login'; $('#app').hidden = id !== 'app'; };
  const say = (el, text, ok) => { el.textContent = text; el.classList.toggle('ok', !!ok); };

  async function api(path, method = 'GET', body) {
    const res = await fetch('/api/admin' + path, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/login') { show('login'); throw new Error('Your session ended. Sign in again.'); }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  async function uploadImage(path, fileOrFiles) {
    const files = fileOrFiles?.length && typeof fileOrFiles !== 'string' ? Array.from(fileOrFiles) : [fileOrFiles];
    if (!files.length || !files[0]) throw new Error('Choose an image first.');
    const form = new FormData();
    if (path.endsWith('/image')) files.forEach((file) => form.append('images', file));
    else form.append('image', files[0]);
    const res = await fetch('/api/admin' + path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-CSRF-Token': csrf }, body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { show('login'); throw new Error('Your session ended. Sign in again.'); }
    if (!res.ok) throw new Error(data.error || 'Image upload failed.');
    return data;
  }

  const money = (minor) => (minor / 100).toFixed(2);
  const toMinor = (v) => Math.round(parseFloat(v) * 100);
  const localInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16) : '');
  let savedContact = null;
  function showContact(data) {
    savedContact = data;
    $('#contact-current').textContent = `${data.mobile || 'Mobile not set'} · ${data.email}`;
    $('#contact-form').elements.mobile.value = data.mobile || '';
    $('#contact-form').elements.email.value = data.email || '';
  }
  async function loadContact() {
    showContact(await api('/contact'));
  }
  function showHeroImage(url) {
    const preview = $('#homepage-image-preview'); preview.replaceChildren();
    if (!url) { preview.hidden = true; return; }
    const image = document.createElement('img'); image.src = url; image.alt = 'Current homepage hero';
    preview.appendChild(image); preview.hidden = false;
  }
  async function loadHomepage() {
    const [settings, products] = await Promise.all([api('/homepage'), api('/products')]);
    const form = $('#homepage-form');
    for (const name of ['eyebrow', 'headline', 'accent_word', 'description', 'primary_label', 'primary_href', 'secondary_label', 'secondary_href']) form.elements[name].value = settings[name] || '';
    const featured = form.elements.featured_product_id;
    featured.replaceChildren(new Option('No featured product', ''));
    products.filter((product) => product.is_active).forEach((product) => featured.appendChild(new Option(product.name, String(product.id))));
    featured.value = settings.featured_product_id ? String(settings.featured_product_id) : '';
    showHeroImage(settings.hero_image_url);
  }
  $('#homepage-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget, button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const values = Object.fromEntries(new FormData(form).entries());
      values.featured_product_id = values.featured_product_id ? Number(values.featured_product_id) : null;
      await api('/homepage', 'PUT', values);
      say($('#homepage-msg'), 'Homepage hero saved.', true);
    } catch (error) { say($('#homepage-msg'), error.message); }
    finally { button.disabled = false; }
  });
  $('#homepage-image-upload').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const settings = await uploadImage('/homepage/image', $('#homepage-image-file').files[0]);
      showHeroImage(settings.hero_image_url);
      $('#homepage-image-file').value = '';
      say($('#homepage-msg'), 'Homepage image uploaded.', true);
    } catch (error) { say($('#homepage-msg'), error.message); }
    finally { button.disabled = false; }
  });
  $('#contact-edit').addEventListener('click', () => {
    if (!savedContact) return;
    $('#contact-msg').textContent = '';
    $('#contact-form').hidden = false;
    $('#contact-form').elements.mobile.focus();
  });
  $('#contact-cancel').addEventListener('click', () => {
    if (savedContact) showContact(savedContact);
    $('#contact-form').hidden = true;
    $('#contact-msg').textContent = '';
  });
  $('#contact-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget, button = $('#contact-save');
    button.disabled = true;
    try {
      const updated = await api('/contact', 'PUT', { mobile: form.elements.mobile.value, email: form.elements.email.value });
      showContact(updated); $('#contact-form').hidden = true;
      say($('#contact-msg'), 'Contact information saved.', true);
      say($('#app-msg'), 'Contact information saved.', true);
    } catch (error) { say($('#contact-msg'), error.message); }
    finally { button.disabled = false; }
  });

  function cell(...kids) { const td = document.createElement('td'); td.append(...kids); return td; }
  function field(type, value, attrs = {}) {
    const i = document.createElement('input'); i.type = type; i.value = value ?? '';
    Object.entries(attrs).forEach(([k, v]) => i.setAttribute(k, v)); return i;
  }
  function textArea(value, attrs = {}) {
    const control = document.createElement('textarea'); control.value = value ?? '';
    Object.entries(attrs).forEach(([k, v]) => control.setAttribute(k, v)); return control;
  }
  function colorOptionsEditor(colors, productName) {
    const editor = document.createElement('div'); editor.className = 'color-editor';
    const list = document.createElement('div'); list.className = 'color-editor-list';
    function addColor(color = {}) {
      const row = document.createElement('div'); row.className = 'color-editor-row';
      const name = field('text', color.name || (typeof color === 'string' ? color : ''), { maxlength: 30, placeholder: 'Colour name', 'aria-label': `Colour name for ${productName}` });
      const swatch = field('color', /^#[0-9a-f]{6}$/i.test(color.hex || '') ? color.hex : '#A99C8B', { 'aria-label': `Colour swatch for ${productName}` });
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'ghost'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove colour for ${productName}`);
      remove.addEventListener('click', () => row.remove());
      row.append(name, swatch, remove); list.appendChild(row);
    }
    (Array.isArray(colors) ? colors : []).forEach(addColor);
    const add = document.createElement('button'); add.type = 'button'; add.className = 'ghost'; add.textContent = 'Add colour';
    add.addEventListener('click', () => addColor());
    editor.append(list, add);
    return {
      element: editor,
      clear() { list.replaceChildren(); },
      getValues() {
        return Array.from(list.children).map((row) => {
          const [name, swatch] = row.querySelectorAll('input');
          return { name: name.value.trim(), hex: swatch.value.toUpperCase() };
        }).filter((color) => color.name);
      },
    };
  }

  function row(p) {
    const tr = document.createElement('tr');
    const name = field('text', p.name, { maxlength: 120, 'aria-label': `Name for ${p.name}` });
    const description = textArea(p.description, { maxlength: 2000, rows: 4, 'aria-label': `Description for ${p.name}` });
    const category = document.createElement('select');
    category.setAttribute('aria-label', `Category for ${p.name}`);
    for (const [value, label] of [['women', 'Women'], ['men', 'Men'], ['kids', 'Kids']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = label;
      option.selected = p.category === value; category.appendChild(option);
    }
    const imageCell = cell();
    const gallery = document.createElement('div');
    gallery.className = 'admin-product-gallery';
    const imageUrls = Array.isArray(p.image_urls) ? p.image_urls : (p.image_url ? [p.image_url] : []);
    imageUrls.forEach((url, index) => {
      if (!/^\/product-images\/[a-f0-9]{32}\.jpg$/.test(url)) return;
      const item = document.createElement('div');
      item.className = 'admin-product-gallery-item';
      const preview = document.createElement('img');
      preview.src = url;
      preview.alt = `${p.name} photo ${index + 1}`;
      preview.className = 'admin-product-image';
      const removeImage = document.createElement('button');
      removeImage.type = 'button';
      removeImage.className = 'ghost';
      removeImage.textContent = 'Remove';
      removeImage.setAttribute('aria-label', `Remove photo ${index + 1} for ${p.name}`);
      removeImage.onclick = async () => {
        removeImage.disabled = true;
        try { await api(`/products/${p.id}/image`, 'DELETE', { image_url: url }); say($('#app-msg'), `Photo removed from ${p.name}.`, true); await load(); }
        catch (err) { say($('#app-msg'), err.message); removeImage.disabled = false; }
      };
      item.append(preview, removeImage);
      gallery.appendChild(item);
    });
    if (gallery.childElementCount) imageCell.appendChild(gallery);
    const imageFile = field('file', '', { accept: 'image/jpeg,image/png,image/webp', multiple: true, 'aria-label': `Choose images for ${p.name}` });
    const imageButton = document.createElement('button'); imageButton.type = 'button'; imageButton.textContent = 'Upload image';
    imageButton.onclick = async () => {
      imageButton.disabled = true;
      try { await uploadImage(`/products/${p.id}/image`, imageFile.files); say($('#app-msg'), `Images saved for ${p.name}.`, true); await load(); }
      catch (err) { say($('#app-msg'), err.message); }
      finally { imageButton.disabled = false; }
    };
    imageCell.append(imageFile, imageButton);
    const price = field('number', money(p.price_minor), { min: 0, step: '0.01', 'aria-label': `Price for ${p.name}` });
    const stock = field('number', p.stock, { min: 0, step: 1, readonly: Boolean(p.sizes?.length), 'aria-label': `Total stock for ${p.name}` });
    const label = field('text', p.offer_label, { maxlength: 60, 'aria-label': `Offer name for ${p.name}` });
    const pct = field('number', p.offer_percent, { min: 1, max: 90, step: 1, 'aria-label': `Discount percent for ${p.name}` });
    const ends = field('datetime-local', localInput(p.offer_ends_at), { 'aria-label': `Offer end for ${p.name}` });
    const sizes = field('text', Array.isArray(p.sizes) ? p.sizes.join(', ') : '', { maxlength: 420, 'aria-label': `Available sizes for ${p.name}` });
    const sizeCounts = field('text', Array.isArray(p.sizes) ? p.sizes.map((size) => p.size_stock?.[size] ?? 0).join(', ') : '', { maxlength: 420, 'aria-label': `Stock by size for ${p.name}` });
    const colors = colorOptionsEditor(p.colors, p.name);
    const save = document.createElement('button'); save.textContent = 'Save changes';
    save.onclick = async () => {
      save.disabled = true;
      try {
        const hasOffer = label.value.trim() && pct.value;
        const sizeNames = sizes.value.split(',').map((size) => size.trim()).filter(Boolean);
        const counts = sizeCounts.value.split(',').map((count) => count.trim());
        const sizeStock = sizeNames.length ? Object.fromEntries(sizeNames.map((size, index) => [size, Number(counts[index])])) : {};
        if (sizeNames.length && (counts.length !== sizeNames.length || counts.some((count) => !/^\d+$/.test(count)))) throw new Error('Enter one whole stock count for each size, in the same order.');
        await api('/products/' + p.id, 'PATCH', {
          name: name.value.trim(), description: description.value, category: category.value,
          price_minor: toMinor(price.value), stock: parseInt(stock.value, 10),
          sizes: sizeNames, size_stock: sizeStock,
          colors: colors.getValues(),
          offer: hasOffer ? { label: label.value.trim(), percent: parseInt(pct.value, 10), ends_at: ends.value ? new Date(ends.value).toISOString() : null } : null,
        });
        say($('#app-msg'), `Saved ${name.value.trim()}.`, true); await load();
      } catch (e) { say($('#app-msg'), e.message); }
      save.disabled = false;
    };
    const availability = document.createElement('span');
    availability.textContent = p.is_active ? 'Active' : 'Archived';
    const archive = document.createElement('button'); archive.type = 'button'; archive.className = 'ghost';
    archive.textContent = p.is_active ? 'Archive' : 'Restore';
    archive.setAttribute('aria-label', `${p.is_active ? 'Archive' : 'Restore'} ${p.name}`);
    archive.onclick = async () => {
      if (p.is_active && !window.confirm(`Archive ${p.name}? It will be hidden from the storefront; order history will be preserved.`)) return;
      archive.disabled = true;
      try { await api('/products/' + p.id, 'PATCH', { is_active: !Boolean(p.is_active) }); say($('#app-msg'), `${p.name} ${p.is_active ? 'archived' : 'restored'}.`, true); await Promise.all([load(), loadStats()]); }
      catch (error) { say($('#app-msg'), error.message); archive.disabled = false; }
    };
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'ghost'; remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${p.name}`);
    remove.onclick = async () => {
      if (!window.confirm(`Delete ${p.name}? Products with order history cannot be deleted.`)) return;
      remove.disabled = true;
      try { await api('/products/' + p.id, 'DELETE'); say($('#app-msg'), `${p.name} deleted.`, true); await load(); }
      catch (e) { say($('#app-msg'), e.message); remove.disabled = false; }
    };
    const actions = document.createElement('div'); actions.className = 'admin-actions'; actions.append(save, remove);
    tr.append(cell(name), cell(description), cell(category), imageCell, cell(price), cell(stock), cell(availability, archive), cell(sizes), cell(sizeCounts), cell(colors.element), cell(label), cell(pct), cell(ends), cell(actions));
    return tr;
  }

  async function load() {
    const list = await api('/products');
    const body = $('#rows'); body.replaceChildren(...list.map(row));
    if (!list.length) say($('#app-msg'), 'No products yet. Add your first one above.', true);
  }

  const orderStatuses = ['placed', 'processing', 'shipped', 'delivered', 'cancelled'];
  const paymentStatuses = ['unpaid', 'paid'];
  const orderMoney = (minor) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(minor / 100);
  function orderRow(order) {
    const tr = document.createElement('tr');
    tr.append(cell(`FW-${String(order.id).padStart(8, '0')}`), cell(`${order.customer_name}\n${order.customer_email}`), cell(`${order.product_name}${order.product_color ? ` · ${order.product_color}` : ''}${order.product_size ? ` (${order.product_size})` : ''} × ${order.quantity}`), cell(orderMoney(order.total_minor)), cell([order.ship_phone, order.ship_door_no, order.ship_area, order.ship_district, order.ship_state, order.ship_pincode, order.ship_country, order.ship_landmark].filter(Boolean).join(', ')), cell(new Date(order.created_at + (order.created_at.endsWith('Z') ? '' : 'Z')).toLocaleString()));
    const payment = document.createElement('select'); payment.setAttribute('aria-label', `Payment status for order ${order.id}`);
    for (const value of paymentStatuses) { const option = document.createElement('option'); option.value = value; option.textContent = value; option.selected = order.payment_status === value; payment.appendChild(option); }
    const paymentSave = document.createElement('button'); paymentSave.type = 'button'; paymentSave.textContent = 'Save payment';
    paymentSave.setAttribute('aria-label', `Save payment status for order ${order.id}`);
    paymentSave.onclick = async () => {
      paymentSave.disabled = true;
      try { await api(`/orders/${order.id}`, 'PATCH', { payment_status: payment.value }); say($('#orders-msg'), `Order #${order.id} payment recorded as ${payment.value}. Verify externally; no gateway is connected.`, true); await loadOrders(); await loadStats(); }
      catch (error) { say($('#orders-msg'), error.message); }
      finally { paymentSave.disabled = false; }
    };
    tr.append(cell(payment, paymentSave));
    const status = document.createElement('select'); status.setAttribute('aria-label', `Status for order ${order.id}`);
    for (const value of orderStatuses) { const option = document.createElement('option'); option.value = value; option.textContent = value; option.selected = order.status === value; status.appendChild(option); }
    const statusCell = cell(status), update = document.createElement('button'); update.type = 'button'; update.textContent = 'Update';
    update.onclick = async () => {
      if (status.value === 'cancelled' && order.status !== 'cancelled' && !window.confirm(`Cancel order #${order.id}? Its stock will be returned to inventory.`)) return;
      update.disabled = true;
      try { await api(`/orders/${order.id}`, 'PATCH', { status: status.value }); say($('#orders-msg'), `Order #${order.id} updated.`, true); await loadOrders(); await loadStats(); }
      catch (error) { say($('#orders-msg'), error.message); }
      finally { update.disabled = false; }
    };
    tr.append(statusCell, cell(update)); return tr;
  }
  async function loadOrders() {
    const orders = await api('/orders');
    $('#order-rows').replaceChildren(...orders.map(orderRow));
    if (!orders.length) say($('#orders-msg'), 'No customer orders yet.', true);
  }
  function enquiryRow(enquiry) {
    const tr = document.createElement('tr');
    const contact = [enquiry.email, enquiry.phone, `Preferred: ${enquiry.preferred_contact}`].filter(Boolean).join('\n');
    const garment = `${enquiry.product_name}${enquiry.product_color ? ` · ${enquiry.product_color}` : ''}${enquiry.product_size ? ` (${enquiry.product_size})` : ''}`;
    const received = new Date(enquiry.created_at + (enquiry.created_at.endsWith('Z') ? '' : 'Z')).toLocaleString();
    tr.append(cell(enquiry.name), cell(contact), cell(garment), cell(String(enquiry.quantity)), cell(enquiry.message), cell(received));
    return tr;
  }
  async function loadEnquiries() {
    const enquiries = await api('/style-enquiries');
    $('#enquiry-rows').replaceChildren(...enquiries.map(enquiryRow));
    say($('#enquiries-msg'), enquiries.length ? `${enquiries.length} styling ${enquiries.length === 1 ? 'enquiry' : 'enquiries'}.` : 'No styling enquiries yet.', true);
  }
  async function loadStats() {
    const stats = await api('/stats');
    $('#stat-products').textContent = String(stats.product_count);
    $('#stat-orders').textContent = String(stats.order_count);
    $('#stat-placed').textContent = String(stats.placed_count || 0);
    $('#stat-paid').textContent = orderMoney(stats.paid_value_minor);
    $('#stat-pending').textContent = orderMoney(stats.pending_value_minor);
  }

  async function enter(me) {
    csrf = me.csrf; $('#who').textContent = me.email; show('app');
    try { await Promise.all([load(), loadContact(), loadHomepage(), loadOrders(), loadEnquiries(), loadStats()]); } catch (e) { say($('#app-msg'), e.message); }
  }

  $('#orders-refresh').addEventListener('click', async () => {
    try { await Promise.all([loadOrders(), loadStats()]); say($('#orders-msg'), 'Orders refreshed.', true); }
    catch (error) { say($('#orders-msg'), error.message); }
  });
  $('#enquiries-refresh').addEventListener('click', async () => {
    try { await loadEnquiries(); }
    catch (error) { say($('#enquiries-msg'), error.message); }
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button'), msg = f.querySelector('.msg');
    btn.disabled = true; say(msg, '');
    try { const me = await api('/login', 'POST', { email: f.email.value, password: f.password.value }); f.reset(); await enter(me); }
    catch (err) { say(msg, err.message); }
    btn.disabled = false;
  });

  $('#add-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target, btn = f.querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Adding…';
    try {
      const sizeNames = f.sizes.value.split(',').map((size) => size.trim()).filter(Boolean);
      const counts = f.size_stock.value.split(',').map((count) => count.trim());
      if (sizeNames.length && (counts.length !== sizeNames.length || counts.some((count) => !/^\d+$/.test(count)))) throw new Error('Enter one whole stock count for each size, in the same order.');
      const sizeStock = sizeNames.length ? Object.fromEntries(sizeNames.map((size, index) => [size, Number(counts[index])])) : {};
      const stock = sizeNames.length ? counts.reduce((sum, count) => sum + Number(count), 0) : Number(f.stock.value);
      if (!Number.isInteger(stock) || stock < 0 || (!sizeNames.length && !f.stock.value)) throw new Error('Enter stock for an unsized product, or a valid count for every size.');
      const product = await api('/products', 'POST', { name: f.name.value, description: f.description.value, category: f.category.value, price_minor: toMinor(f.price.value), stock, sizes: sizeNames, size_stock: sizeStock, colors: addColorOptions.getValues() });
      const images = f.image.files;
      f.reset();
      addColorOptions.clear();
      if (images.length) {
        try { await uploadImage(`/products/${product.id}/image`, images); say($('#app-msg'), 'Product and images added.', true); }
        catch (err) { say($('#app-msg'), `Product added, but image upload failed: ${err.message}`); }
      } else say($('#app-msg'), 'Product added.', true);
      await load();
    } catch (err) { say($('#app-msg'), err.message); }
    finally { btn.disabled = false; btn.textContent = 'Add product'; }
  });

  const addColorOptions = colorOptionsEditor([], 'new product');
  $('#add-color-options').appendChild(addColorOptions.element);

  $('#logout').onclick = async () => { try { await api('/logout', 'POST'); } catch {} csrf = ''; show('login'); };

  fetch('/api/admin/me', { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null))
    .then((me) => (me ? enter(me) : show('login'))).catch(() => show('login'));
})();
