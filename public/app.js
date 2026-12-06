/* ==========================================================================
   Millo Marketplace — frontend application
   Talks to the JSON API in /lib/api.js. No framework, no build step.
   ========================================================================== */
'use strict';

const App = (() => {

  // ── state ────────────────────────────────────────────────────────────────
  const state = {
    user: null,
    config: null,
    products: [],
    filters: { search: '', category: 'all', sort: 'default' },
    cart: [],
    currentProduct: null,
    authTab: 'login',
    accountType: 'customer',
    ratingDraft: 0,
    sellerPanel: 'overview',
    ownerPanel: 'overview',
    checkout: { step: 1, shipping: {}, paid: false },
    confirmAction: null,
    sellerData: null,
    ownerData: null,
    pendingPage: null,
    filterTimer: null,
  };

  const CART_KEY = 'millo.cart.v2';

  const DEMO_ACCOUNTS = [
    { label: 'Customer', detail: 'customer@demo.com · password123', email: 'customer@demo.com', password: 'password123', icon: 'fa-shopping-bag' },
    { label: 'Seller (approved)', detail: 'seller@demo.com · seller123', email: 'seller@demo.com', password: 'seller123', icon: 'fa-tags' },
    { label: 'Seller (pending)', detail: 'pending@demo.com · pending123', email: 'pending@demo.com', password: 'pending123', icon: 'fa-hourglass-half' },
    { label: 'Owner', detail: 'owner@millo.com · owner123', email: 'owner@millo.com', password: 'owner123', icon: 'fa-crown' },
  ];

  // ── tiny utilities ───────────────────────────────────────────────────────
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function money(amount, currency) {
    const cur = currency || (state.config && state.config.currency) || 'CAD';
    const n = Number(amount) || 0;
    try {
      return new Intl.NumberFormat('en-CA', { style: 'currency', currency: cur }).format(n);
    } catch (_) {
      return `$${n.toFixed(2)}`;
    }
  }

  function starsHtml(rating, count) {
    const full = Math.floor(rating || 0);
    const half = (rating || 0) - full >= 0.5 ? 1 : 0;
    let out = '';
    for (let i = 0; i < 5; i += 1) {
      if (i < full) out += '<i class="fas fa-star"></i>';
      else if (i === full && half) out += '<i class="fas fa-star-half-stroke"></i>';
      else out += '<i class="far fa-star"></i>';
    }
    const n = count != null ? `<span class="n">(${count})</span>` : '';
    return `<span class="stars">${out}${n}</span>`;
  }

  function timeAgo(iso) {
    const then = new Date(iso).getTime();
    if (!then) return '';
    const secs = Math.floor((Date.now() - then) / 1000);
    if (secs < 60) return 'just now';
    if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
    if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
    if (secs < 604800) return `${Math.floor(secs / 86400)}d ago`;
    return new Date(iso).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2)
      .map(p => p.charAt(0).toUpperCase()).join('') || '?';
  }

  const STATUS_LABEL = {
    paid: 'Paid', unpaid: 'Unpaid', processing: 'Processing', shipped: 'Shipped',
    delivered: 'Delivered', cancelled: 'Cancelled', pending: 'Pending',
    pending_payment: 'Awaiting payment', approved: 'Approved', rejected: 'Rejected',
    suspended: 'Suspended', active: 'Active', hidden: 'Hidden', removed: 'Removed',
    sold_out: 'Sold out', active_user: 'Active',
  };

  function statusBadge(status) {
    const key = String(status || '').toLowerCase();
    const label = STATUS_LABEL[key] || status;
    return `<span class="status-dot st-${esc(key)}">${esc(label)}</span>`;
  }

  // ── API client ───────────────────────────────────────────────────────────
  async function api(path, options = {}) {
    const opts = { credentials: 'same-origin', headers: { Accept: 'application/json' }, ...options };
    if (opts.body && typeof opts.body !== 'string') {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch('/api' + path, opts);
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (_) { data = { raw: text }; } }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // ── toast ────────────────────────────────────────────────────────────────
  const TOAST_ICONS = {
    success: 'fa-circle-check', error: 'fa-circle-exclamation',
    warning: 'fa-triangle-exclamation', info: 'fa-circle-info',
  };

  function toast(message, type = 'success', ms = 4200) {
    const host = $('#toasts');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<i class="fas ${TOAST_ICONS[type] || TOAST_ICONS.info}"></i><div>${esc(message)}</div>`;
    host.appendChild(el);
    setTimeout(() => { el.classList.add('leaving'); setTimeout(() => el.remove(), 260); }, ms);
  }

  // ── modal helpers ────────────────────────────────────────────────────────
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('show');
    document.body.classList.add('modal-open');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('show');
    if (!$$('.modal.show').length) document.body.classList.remove('modal-open');
  }

  function closeAllModals() {
    $$('.modal.show').forEach(m => m.classList.remove('show'));
    document.body.classList.remove('modal-open');
  }

  function confirmDialog({ title, message, icon = '⚠️', confirmLabel = 'Confirm', danger = true, onConfirm }) {
    $('#confirm-title').textContent = title || 'Are you sure?';
    $('#confirm-message').textContent = message || '';
    $('#confirm-icon').textContent = icon;
    const ok = $('#confirm-ok');
    ok.textContent = confirmLabel;
    ok.className = `btn btn-block ${danger ? 'btn-danger' : 'btn-success'}`;
    state.confirmAction = onConfirm || null;
    openModal('modal-confirm');
  }

  function confirmOk() {
    const action = state.confirmAction;
    state.confirmAction = null;
    closeModal('modal-confirm');
    if (action) action();
  }

  // ── form/button helpers ──────────────────────────────────────────────────
  function setAlert(id, message, type = 'error') {
    const el = document.getElementById(id);
    if (!el) return;
    if (!message) { el.className = 'form-alert'; el.textContent = ''; return; }
    el.className = `form-alert show ${type}`;
    el.textContent = message;
  }

  function buttonBusy(btn, busy, label) {
    if (!btn) return;
    if (busy) {
      if (!btn.dataset.original) btn.dataset.original = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `<span class="spin"></span>${esc(label || 'Working…')}`;
    } else {
      btn.disabled = false;
      if (btn.dataset.original) { btn.innerHTML = btn.dataset.original; delete btn.dataset.original; }
    }
  }

  // ── cart ─────────────────────────────────────────────────────────────────
  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      state.cart = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(state.cart)) state.cart = [];
    } catch (_) { state.cart = []; }
  }

  function saveCart() {
    try { localStorage.setItem(CART_KEY, JSON.stringify(state.cart)); } catch (_) {}
    renderCartCount();
  }

  const cartCount = () => state.cart.reduce((s, i) => s + i.qty, 0);
  const cartSubtotal = () => state.cart.reduce((s, i) => s + i.price * i.qty, 0);

  function addToCart(product, qty = 1) {
    if (!state.user) {
      toast('Please sign in to start a cart.', 'info');
      openAuth('login', 'customer');
      return;
    }
    if (state.user.type !== 'customer') {
      toast('Only customer accounts can place orders.', 'warning');
      return;
    }
    const existing = state.cart.find(i => i.productId === product.id);
    const maxQty = Math.max(1, Math.min(99, product.stock || 99));
    if (existing) {
      existing.qty = Math.min(maxQty, existing.qty + qty);
      Object.assign(existing, { price: product.price, name: product.name, image: product.image, stock: product.stock });
    } else {
      state.cart.push({
        productId: product.id, name: product.name, price: product.price,
        image: product.image, sellerName: product.sellerName, stock: product.stock,
        qty: Math.min(maxQty, qty),
      });
    }
    saveCart();
    toast(`Added “${product.name}” to your cart.`, 'success', 2600);
  }

  function updateCartItem(productId, qty) {
    const item = state.cart.find(i => i.productId === productId);
    if (!item) return;
    if (qty <= 0) state.cart = state.cart.filter(i => i.productId !== productId);
    else item.qty = Math.min(Math.max(1, qty), Math.min(99, item.stock || 99));
    saveCart();
    renderCart();
  }

  function clearCart() { state.cart = []; saveCart(); }

  function renderCartCount() {
    const el = $('#cart-count');
    if (!el) return;
    const n = cartCount();
    el.textContent = n;
    el.classList.toggle('zero', n === 0);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // NAVIGATION
  // ══════════════════════════════════════════════════════════════════════════
  function go(page) {
    $$('.page').forEach(p => p.classList.remove('active'));
    const el = document.getElementById('page-' + page);
    if (el) el.classList.add('active');

    $$('#header-nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === page));
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });

    if (page === 'shop') loadProducts();
    if (page === 'orders') renderOrders();
    if (page === 'seller') renderSellerArea();
    if (page === 'owner') renderOwnerArea();
  }

  function toggleMobileNav() {
    $('#mobile-nav').classList.toggle('open');
  }

  function scrollToProducts() {
    document.getElementById('products-anchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // AUTH
  // ══════════════════════════════════════════════════════════════════════════
  function renderAuthArea() {
    const host = $('#auth-area');
    if (!host) return;
    const user = state.user;

    if (!user) {
      host.innerHTML = `<button class="btn btn-sm" onclick="App.openAuth('login')"><i class="fas fa-user"></i>Sign in</button>`;
      return;
    }

    const roleLabel = user.type === 'owner' ? 'Administrator'
      : user.type === 'seller' ? 'Seller' : 'Customer';

    host.innerHTML = `
      <div class="row" style="gap:8px;">
        ${user.type === 'owner'
          ? `<button class="icon-btn" title="Admin dashboard" onclick="App.go('owner')"><i class="fas fa-crown" style="color:var(--gold)"></i></button>`
          : ''}
        <div class="user-chip" onclick="App.go('${user.type === 'customer' ? 'orders' : 'seller'}')" title="Open my dashboard">
          <div class="who"><b>${esc(user.name.split(' ')[0])}</b><small>${roleLabel}</small></div>
          <div class="avatar" style="background:${esc(user.avatarColor || '#d4af37')}">${esc(initials(user.name))}</div>
        </div>
        <button class="icon-btn" title="Sign out" onclick="App.logout()"><i class="fas fa-right-from-bracket"></i></button>
      </div>`;
  }

  function renderDemoLogins() {
    const list = $('#demo-logins-list');
    if (!list) return;
    list.innerHTML = DEMO_ACCOUNTS.map(acc => `
      <div class="demo-row">
        <div class="info">
          <b><i class="fas ${acc.icon} gold" style="margin-right:6px;"></i>${esc(acc.label)}</b>
          <span>${esc(acc.detail)}</span>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="App.quickLogin('${acc.email}','${acc.password}')">Use</button>
      </div>`).join('');
  }

  function openAuth(tab = 'login', type) {
    setAuthTab(tab);
    if (type) selectAccountType(type);
    setAlert('auth-alert', '');
    openModal('modal-auth');
    setTimeout(() => {
      const target = tab === 'register' ? $('#reg-name') : $('#login-email');
      if (target) target.focus();
    }, 60);
  }

  function setAuthTab(tab) {
    state.authTab = tab === 'register' ? 'register' : 'login';
    $('#tab-login')?.classList.toggle('active', state.authTab === 'login');
    $('#tab-register')?.classList.toggle('active', state.authTab === 'register');
    $('#form-login')?.classList.toggle('hidden', state.authTab !== 'login');
    $('#form-register')?.classList.toggle('hidden', state.authTab !== 'register');
    $('#auth-title').textContent = state.authTab === 'login' ? 'Welcome back' : 'Join Millo';
    setAlert('auth-alert', '');
  }

  function selectAccountType(type) {
    state.accountType = type === 'seller' ? 'seller' : 'customer';
    $$('#type-select .type-option').forEach(el => {
      el.classList.toggle('selected', el.dataset.type === state.accountType);
    });
    $('#reg-business-field')?.classList.toggle('hidden', state.accountType !== 'seller');
  }

  async function submitLogin(e) {
    e.preventDefault();
    const btn = $('#login-btn');
    const email = $('#login-email').value.trim();
    const password = $('#login-password').value;
    setAlert('auth-alert', '');
    buttonBusy(btn, true, 'Signing in…');
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: { email, password } });
      await afterAuth(user, `Welcome back, ${user.name.split(' ')[0]}!`);
    } catch (err) {
      setAlert('auth-alert', err.message, 'error');
    } finally {
      buttonBusy(btn, false);
    }
  }

  async function submitRegister(e) {
    e.preventDefault();
    const btn = $('#register-btn');
    const payload = {
      name: $('#reg-name').value.trim(),
      email: $('#reg-email').value.trim(),
      password: $('#reg-password').value,
      type: state.accountType,
      businessName: state.accountType === 'seller' ? $('#reg-business').value.trim() : '',
    };
    setAlert('auth-alert', '');
    if (payload.password.length < 8) {
      setAlert('auth-alert', 'Password must be at least 8 characters.', 'error');
      return;
    }
    buttonBusy(btn, true, 'Creating account…');
    try {
      const { user } = await api('/auth/register', { method: 'POST', body: payload });
      $('#form-register').reset();
      await afterAuth(user, 'Account created — welcome to Millo!');
    } catch (err) {
      setAlert('auth-alert', err.message, 'error');
    } finally {
      buttonBusy(btn, false);
    }
  }

  async function afterAuth(user, greeting) {
    state.user = user;
    renderAuthArea();
    closeModal('modal-auth');
    if (greeting) toast(greeting, 'success');

    if (user.type === 'seller') {
      go('seller');
      renderSellerArea();
    } else if (user.type === 'owner') {
      go('owner');
      renderOwnerArea();
    } else {
      loadProducts();
      if (state.cart.length) openCart();
    }
  }

  async function quickLogin(email, password) {
    setAlert('auth-alert', '');
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: { email, password } });
      await afterAuth(user, `Signed in as ${user.name}.`);
    } catch (err) {
      setAlert('auth-alert', err.message, 'error');
    }
  }

  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }); } catch (_) { /* ignore */ }
    state.user = null;
    state.sellerData = null;
    state.ownerData = null;
    renderAuthArea();
    toast('Signed out.', 'info', 2400);
    go('shop');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // STOREFRONT
  // ══════════════════════════════════════════════════════════════════════════
  function renderCategories() {
    const host = $('#category-pills');
    if (!host) return;
    const cats = (state.config && state.config.categories) || [];
    const options = [{ value: 'all', label: 'All products' }]
      .concat(cats.map(c => ({ value: c, label: c })));
    host.innerHTML = options.map(opt => `
      <button class="pill ${state.filters.category === opt.value ? 'active' : ''}"
        onclick="App.setCategory('${esc(opt.value)}')">${esc(opt.label)}</button>`).join('');
  }

  function setCategory(category) {
    state.filters.category = category;
    renderCategories();
    loadProducts();
  }

  function debouncedFilter() {
    clearTimeout(state.filterTimer);
    state.filterTimer = setTimeout(() => {
      state.filters.search = $('#shop-search').value.trim();
      loadProducts();
    }, 260);
  }

  function resetFilters() {
    state.filters = { search: '', category: 'all', sort: 'default' };
    const search = $('#shop-search');
    const sort = $('#shop-sort');
    if (search) search.value = '';
    if (sort) sort.value = 'default';
    renderCategories();
    loadProducts();
  }

  async function loadProducts() {
    state.filters.sort = ($('#shop-sort') && $('#shop-sort').value) || state.filters.sort;
    const params = new URLSearchParams();
    if (state.filters.search) params.set('search', state.filters.search);
    if (state.filters.category && state.filters.category !== 'all') params.set('category', state.filters.category);
    if (state.filters.sort) params.set('sort', state.filters.sort);

    const grid = $('#product-grid');
    if (grid && !state.products.length) {
      grid.innerHTML = Array.from({ length: 6 }).map(() => `
        <div class="product-card" style="pointer-events:none;">
          <div class="product-media" style="background:var(--bg-3);"></div>
          <div class="product-body">
            <div style="height:10px;width:40%;background:var(--bg-4);border-radius:4px;"></div>
            <div style="height:14px;width:80%;background:var(--bg-4);border-radius:4px;margin-top:8px;"></div>
            <div style="height:12px;width:55%;background:var(--bg-4);border-radius:4px;margin-top:8px;"></div>
          </div>
        </div>`).join('');
    }

    try {
      const data = await api('/products?' + params.toString());
      state.products = data.products || [];
      if (data.categories && state.config) state.config.categories = data.categories;
      renderProducts();
      renderCategories();
      renderHero();
    } catch (err) {
      if (grid) {
        grid.innerHTML = `<div class="empty-state"><i class="fas fa-triangle-exclamation"></i>
          <h3>Could not load products</h3><p>${esc(err.message)}</p></div>`;
      }
      $('#result-count').textContent = '—';
    }
  }

  function productCard(p) {
    const low = p.stock > 0 && p.stock < 20;
    const soldOut = p.stock <= 0;
    return `
      <article class="product-card" onclick="App.openProduct(${p.id})">
        <div class="product-media">
          <img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy"/>
          <div class="top-left">
            ${p.featured ? '<span class="tag tag-gold">Featured</span>' : ''}
            ${soldOut ? '<span class="tag tag-red">Sold out</span>' : low ? '<span class="tag tag-amber">Low stock</span>' : ''}
          </div>
          <div class="top-right"><span class="tag tag-ghost">${esc(p.category)}</span></div>
          ${soldOut ? '' : `<button class="quick-add" title="Add to cart"
            onclick="event.stopPropagation();App.quickAdd(${p.id})"><i class="fas fa-plus"></i></button>`}
        </div>
        <div class="product-body">
          <h3>${esc(p.name)}</h3>
          <span class="seller">by ${esc(p.sellerName)}</span>
          <div class="product-foot">
            <span class="product-price">${money(p.price)}</span>
            ${p.reviewCount ? starsHtml(p.rating, p.reviewCount) : '<span class="mini-muted">New</span>'}
          </div>
        </div>
      </article>`;
  }

  function renderProducts() {
    const grid = $('#product-grid');
    const count = $('#result-count');
    if (!grid) return;

    if (!state.products.length) {
      const filtered = state.filters.search || state.filters.category !== 'all';
      grid.innerHTML = `<div class="empty-state">
        <i class="fas fa-box-open"></i>
        <h3>${filtered ? 'No products match those filters' : 'The shelves are being stocked'}</h3>
        <p>${filtered ? 'Try a different search or category.' : 'Sellers are adding new pieces right now — check back shortly.'}</p>
        ${filtered ? '<button class="btn btn-ghost btn-sm mt-16" onclick="App.resetFilters()">Clear filters</button>' : ''}
      </div>`;
      if (count) count.textContent = '0 products';
      return;
    }

    grid.innerHTML = state.products.map(productCard).join('');
    if (count) {
      count.textContent = `${state.products.length} product${state.products.length === 1 ? '' : 's'}${state.filters.category !== 'all' ? ` in ${state.filters.category}` : ''}`;
    }
  }

  function renderHero() {
    const main = $('#hero-main');
    const side = $('#hero-side');
    const trust = $('#hero-trust');
    if (!main) return;

    const featured = state.products.filter(p => p.featured);
    const picks = (featured.length ? featured : state.products).slice(0, 2);

    if (picks[0]) {
      main.innerHTML = `<img src="${esc(picks[0].image)}" alt="${esc(picks[0].name)}"/>
        <span class="price-tag">${money(picks[0].price)}</span>`;
    }
    if (picks[1] && side) {
      side.innerHTML = `<img src="${esc(picks[1].image)}" alt="${esc(picks[1].name)}"/>`;
    } else if (side) {
      side.style.display = 'none';
    }

    if (trust && state.products.length) {
      const sellers = new Set(state.products.map(p => p.sellerId)).size;
      const rated = state.products.filter(p => p.reviewCount);
      const avg = rated.length
        ? (rated.reduce((s, p) => s + p.rating, 0) / rated.length).toFixed(1)
        : '—';
      trust.innerHTML = `
        <div><strong>${state.products.length}</strong>curated products</div>
        <div><strong>${sellers}</strong>verified sellers</div>
        <div><strong>${avg}</strong>average rating</div>`;
    }
  }

  function quickAdd(productId) {
    const product = state.products.find(p => p.id === productId);
    if (product) addToCart(product, 1);
  }

  // ── product detail ───────────────────────────────────────────────────────
  async function openProduct(key) {
    go('product');
    const host = $('#product-detail');
    host.innerHTML = `<div class="empty-state"><i class="fas fa-circle-notch fa-spin"></i><p>Loading…</p></div>`;
    try {
      const data = await api('/products/' + encodeURIComponent(key));
      state.currentProduct = data.product;
      host.innerHTML = productDetailHtml(data);
    } catch (err) {
      host.innerHTML = `<div class="empty-state"><i class="fas fa-triangle-exclamation"></i>
        <h3>Product unavailable</h3><p>${esc(err.message)}</p>
        <button class="btn btn-ghost btn-sm mt-16" onclick="App.go('shop')">Back to shop</button></div>`;
    }
  }

  function productDetailHtml({ product: p, reviews, related }) {
    const soldOut = p.stock <= 0;
    const low = !soldOut && p.stock < 20;

    const reviewItems = reviews.length
      ? reviews.map(r => `
        <div class="review">
          <div class="avatar" style="background:var(--bg-4);color:var(--text)">${esc(initials(r.userName))}</div>
          <div style="flex:1;min-width:0;">
            <div class="row between">
              <div>
                <div class="who">${esc(r.userName)}</div>
                <div class="when">${timeAgo(r.createdAt)}</div>
              </div>
              ${starsHtml(r.rating)}
            </div>
            <p>${esc(r.comment)}</p>
          </div>
        </div>`).join('')
      : `<p class="mini-muted">No reviews yet — be the first once you have received your order.</p>`;

    const relatedHtml = related.length
      ? `<div class="panel"><h2>You may also like</h2>
          <div class="product-grid">${related.map(productCard).join('')}</div></div>`
      : '';

    return `
      <div class="product-detail">
        <div>
          <div class="detail-gallery"><img src="${esc(p.image)}" alt="${esc(p.name)}"/></div>
        </div>
        <div class="detail-info">
          <div class="row" style="gap:10px;margin-bottom:12px;">
            <span class="tag tag-gold">${esc(p.category)}</span>
            ${p.featured ? '<span class="tag tag-ghost">Featured</span>' : ''}
            ${soldOut ? '<span class="tag tag-red">Sold out</span>' : low ? `<span class="tag tag-amber">Only ${p.stock} left</span>` : '<span class="tag tag-green">In stock</span>'}
          </div>
          <h1>${esc(p.name)}</h1>
          <div class="detail-meta">
            ${p.reviewCount ? `${starsHtml(p.rating)} <span class="mini-muted">${p.reviewCount} review${p.reviewCount === 1 ? '' : 's'}</span>` : '<span class="mini-muted">No reviews yet</span>'}
            <span class="mini-muted">·</span>
            <span class="mini-muted">Sold by <b style="color:var(--text)">${esc(p.sellerName)}</b></span>
          </div>
          <div class="detail-price">${money(p.price)}</div>
          <p class="detail-desc" style="margin-top:14px;">${esc(p.description)}</p>

          ${soldOut ? `
            <div class="pay-note"><i class="fas fa-circle-exclamation"></i>
              <div>This product is currently sold out. Check back soon.</div></div>
          ` : `
            <div class="qty-row">
              <div class="qty-stepper">
                <button onclick="App.detailQty(-1)">−</button>
                <span id="detail-qty">1</span>
                <button onclick="App.detailQty(1)">+</button>
              </div>
              <span class="mini-muted">${p.stock} available</span>
            </div>
            <div class="detail-actions">
              <button class="btn" onclick="App.detailAddToCart()"><i class="fas fa-shopping-bag"></i>Add to cart</button>
              <button class="btn btn-outline" onclick="App.detailBuyNow()"><i class="fas fa-bolt"></i>Buy it now</button>
            </div>
          `}

          <div class="detail-facts">
            <div class="fact"><span>Category</span><strong>${esc(p.category)}</strong></div>
            <div class="fact"><span>Seller</span><strong>${esc(p.sellerName)}</strong></div>
            <div class="fact"><span>Availability</span><strong>${soldOut ? 'Sold out' : `${p.stock} in stock`}</strong></div>
            <div class="fact"><span>Listed</span><strong>${new Date(p.createdAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</strong></div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="row between mb-16" style="flex-wrap:wrap;gap:12px;">
          <h2 style="margin:0;">Reviews ${p.reviewCount ? `<span class="mini-muted">(${p.reviewCount})</span>` : ''}</h2>
          <button class="btn btn-ghost btn-sm" onclick="App.openReview(${p.id})"><i class="fas fa-pen"></i>Write a review</button>
        </div>
        ${reviewItems}
      </div>

      ${relatedHtml}
    `;
  }

  function detailQty(delta) {
    const el = $('#detail-qty');
    if (!el || !state.currentProduct) return;
    const max = Math.max(1, Math.min(99, state.currentProduct.stock));
    const next = Math.min(max, Math.max(1, parseInt(el.textContent, 10) + delta));
    el.textContent = next;
  }

  function detailAddToCart() {
    if (!state.currentProduct) return;
    const qty = parseInt($('#detail-qty')?.textContent || '1', 10);
    addToCart(state.currentProduct, qty);
  }

  function detailBuyNow() {
    if (!state.currentProduct) return;
    const qty = parseInt($('#detail-qty')?.textContent || '1', 10);
    addToCart(state.currentProduct, qty);
    if (state.cart.length) openCart();
  }

  // ── reviews ──────────────────────────────────────────────────────────────
  function openReview(productId) {
    if (!state.user) {
      toast('Sign in to write a review.', 'info');
      openAuth('login');
      return;
    }
    state.ratingDraft = 0;
    setRating(0);
    $('#review-comment').value = '';
    setAlert('review-alert', '');
    $('#modal-review').dataset.productId = String(productId);
    openModal('modal-review');
  }

  function setRating(value) {
    state.ratingDraft = value;
    $$('#rating-input i').forEach(star => {
      const n = Number(star.dataset.star);
      star.className = n <= value ? 'fas fa-star on' : 'far fa-star';
    });
  }

  async function submitReview() {
    const productId = $('#modal-review').dataset.productId;
    const comment = $('#review-comment').value.trim();
    if (!state.ratingDraft) { setAlert('review-alert', 'Please pick a star rating.', 'error'); return; }
    if (comment.length < 4) { setAlert('review-alert', 'Please add a short comment.', 'error'); return; }

    try {
      await api(`/products/${productId}/reviews`, {
        method: 'POST',
        body: { rating: state.ratingDraft, comment },
      });
      closeModal('modal-review');
      toast('Thanks! Your review is live.', 'success');
      openProduct(productId);
    } catch (err) {
      setAlert('review-alert', err.message, 'error');
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // INIT
  // ══════════════════════════════════════════════════════════════════════════
  async function init() {
    loadCart();
    renderCartCount();
    renderDemoLogins();

    const yearEl = $('#footer-year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    // Deep links: /product/<id> is handled by the SPA fallback.
    const pathMatch = window.location.pathname.match(/^\/product\/([^/]+)/);

    try {
      const [config, me] = await Promise.all([
        api('/config'),
        api('/auth/me').catch(() => ({ user: null })),
      ]);
      state.config = config;
      state.user = me.user;
    } catch (err) {
      toast('Could not reach the server: ' + err.message, 'error', 6000);
    }

    renderAuthArea();
    renderCategories();
    if (state.config) {
      const fee = state.config.listingFeeCents != null
        ? money(state.config.listingFeeCents / 100)
        : '';
      const note = $('#listing-fee-note');
      if (note) note.dataset.fee = fee;
    }

    await loadProducts();

    // Returning from Stripe Checkout.
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    if (sessionId) {
      handleReturnFromStripe(sessionId);
      window.history.replaceState({}, '', '/');
    } else if (params.get('order') === 'cancelled') {
      toast('Checkout cancelled — nothing was charged.', 'info');
      window.history.replaceState({}, '', '/');
    } else if (params.get('listing') === 'cancelled') {
      toast('Listing payment cancelled — your draft was not published.', 'info');
      window.history.replaceState({}, '', '/');
    }

    if (pathMatch) openProduct(decodeURIComponent(pathMatch[1]));

    // Close modals on backdrop click and Escape.
    document.addEventListener('click', e => {
      if (e.target.classList && e.target.classList.contains('modal')) closeModal(e.target.id);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeAllModals();
    });
  }

  async function handleReturnFromStripe(sessionId) {
    toast('Confirming your payment…', 'info', 3000);
    for (let attempt = 0; attempt < 15; attempt += 1) {
      try {
        const status = await api('/payment-status/' + encodeURIComponent(sessionId));
        if (status.status === 'confirmed') {
          if (status.kind === 'order') {
            clearCart();
            toast('Payment received — your order is confirmed!', 'success', 5000);
            go('orders');
          } else {
            toast('Listing fee paid — your product is live!', 'success', 5000);
            state.user && state.user.type === 'seller' ? go('seller') : null;
            renderSellerArea();
          }
          return;
        }
      } catch (_) { /* keep polling */ }
      await new Promise(r => setTimeout(r, 2000));
    }
    toast('Payment is still processing. Check your orders in a moment.', 'warning', 5000);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CART
  // ══════════════════════════════════════════════════════════════════════════
  function openCart() {
    renderCart();
    openModal('modal-cart');
  }

  function renderCart() {
    const body = $('#cart-body');
    const subtitle = $('#cart-subtitle');
    if (!body) return;

    if (!state.cart.length) {
      if (subtitle) subtitle.textContent = 'Your cart is empty.';
      body.innerHTML = `<div class="empty-state" style="padding:40px 10px;">
        <i class="fas fa-shopping-bag"></i>
        <h3>Nothing here yet</h3>
        <p>Browse the shop and add something you love.</p>
        <button class="btn btn-ghost btn-sm mt-16" onclick="App.closeModal('modal-cart');App.go('shop')">Start shopping</button>
      </div>`;
      return;
    }

    const subtotal = cartSubtotal();
    if (subtitle) subtitle.textContent = `${cartCount()} item${cartCount() === 1 ? '' : 's'} ready for checkout.`;

    body.innerHTML = `
      <div>
        ${state.cart.map(item => `
          <div class="cart-item">
            <img src="${esc(item.image)}" alt="${esc(item.name)}"/>
            <div>
              <h4>${esc(item.name)}</h4>
              <div class="sub">by ${esc(item.sellerName || 'Millo Seller')}</div>
              <div class="price">${money(item.price)}</div>
            </div>
            <div class="cart-controls" style="display:flex;align-items:center;gap:14px;">
              <div class="qty-stepper">
                <button onclick="App.updateCartItem(${item.productId}, ${item.qty - 1})">−</button>
                <span>${item.qty}</span>
                <button onclick="App.updateCartItem(${item.productId}, ${item.qty + 1})">+</button>
              </div>
              <button class="icon-btn" style="width:36px;height:36px;" title="Remove"
                onclick="App.updateCartItem(${item.productId}, 0)"><i class="fas fa-trash"></i></button>
            </div>
          </div>`).join('')}
      </div>
      <div class="summary-card" style="position:static;margin-top:18px;">
        <div class="summary-row"><span>Subtotal</span><span>${money(subtotal)}</span></div>
        <div class="summary-row"><span>Shipping</span><span>Free</span></div>
        <div class="summary-row total"><span>Total</span><span>${money(subtotal)}</span></div>
        <button class="btn btn-block mt-16" onclick="App.startCheckout()">
          <i class="fas fa-lock"></i>Proceed to checkout
        </button>
        <button class="btn btn-ghost btn-block" style="margin-top:9px;" onclick="App.closeModal('modal-cart');App.go('shop')">
          Continue shopping
        </button>
      </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CHECKOUT
  // ══════════════════════════════════════════════════════════════════════════
  function startCheckout() {
    if (!state.user) {
      toast('Please sign in to check out.', 'info');
      openAuth('login', 'customer');
      return;
    }
    if (state.user.type !== 'customer') {
      toast('Only customer accounts can place orders.', 'warning');
      return;
    }
    if (!state.cart.length) { toast('Your cart is empty.', 'warning'); return; }

    state.checkout = { step: 1, shipping: state.checkout.shipping || {}, paid: false };
    closeModal('modal-cart');
    openModal('modal-checkout');
    renderCheckout();
  }

  function checkoutStepMarkers(step) {
    [1, 2, 3].forEach(n => {
      const el = $('#co-step-' + n);
      if (!el) return;
      el.className = 'step' + (n < step ? ' done' : n === step ? ' active' : '');
    });
  }

  function renderCheckout() {
    const body = $('#checkout-body');
    const subtitle = $('#checkout-subtitle');
    if (!body) return;
    const { step } = state.checkout;
    checkoutStepMarkers(step);
    const subtotal = cartSubtotal();

    if (state.checkout.paid) return; // success screen already rendered

    if (subtitle) subtitle.textContent = step === 1 ? 'Review your order.'
      : step === 2 ? 'Where should we ship it?' : 'Confirm and pay.';

    if (step === 1) {
      body.innerHTML = `
        <div class="data-card">
          <div style="padding:6px 20px;">
            ${state.cart.map(item => `
              <div class="cart-item" style="grid-template-columns:64px 1fr auto;">
                <img src="${esc(item.image)}" alt="${esc(item.name)}" style="width:64px;height:64px;"/>
                <div>
                  <h4>${esc(item.name)}</h4>
                  <div class="sub">Qty ${item.qty} · ${money(item.price)} each</div>
                </div>
                <div class="price">${money(item.price * item.qty)}</div>
              </div>`).join('')}
          </div>
        </div>
        <div class="summary-card" style="position:static;">
          <div class="summary-row"><span>Subtotal</span><span>${money(subtotal)}</span></div>
          <div class="summary-row"><span>Shipping</span><span>Free</span></div>
          <div class="summary-row total"><span>Total</span><span>${money(subtotal)}</span></div>
        </div>
        <div class="row" style="gap:10px;margin-top:18px;">
          <button class="btn btn-ghost btn-block" onclick="App.closeModal('modal-checkout')">Cancel</button>
          <button class="btn btn-block" onclick="App.checkoutNext(2)">Continue to shipping <i class="fas fa-arrow-right"></i></button>
        </div>`;
      return;
    }

    if (step === 2) {
      const s = state.checkout.shipping || {};
      body.innerHTML = `
        <div class="form-grid">
          <div class="field"><label>First name</label><input id="ship-first" value="${esc(s.firstName || '')}" placeholder="Jane"/></div>
          <div class="field"><label>Last name</label><input id="ship-last" value="${esc(s.lastName || '')}" placeholder="Doe"/></div>
          <div class="field span-2"><label>Street address</label><input id="ship-address" value="${esc(s.address || '')}" placeholder="123 Main Street"/></div>
          <div class="field"><label>City</label><input id="ship-city" value="${esc(s.city || '')}" placeholder="Toronto"/></div>
          <div class="field"><label>Province / State</label><input id="ship-region" value="${esc(s.region || '')}" placeholder="ON"/></div>
          <div class="field"><label>Postal code</label><input id="ship-postal" value="${esc(s.postal || '')}" placeholder="M5V 1A1"/></div>
          <div class="field"><label>Country</label>
            <select id="ship-country">
              ${['Canada', 'United States', 'United Kingdom', 'Australia'].map(c =>
                `<option ${s.country === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="row" style="gap:10px;margin-top:6px;">
          <button class="btn btn-ghost btn-block" onclick="App.checkoutNext(1)"><i class="fas fa-arrow-left"></i>Back</button>
          <button class="btn btn-block" onclick="App.checkoutNext(3)">Continue to payment <i class="fas fa-arrow-right"></i></button>
        </div>`;
      return;
    }

    // step 3
    const live = state.config && state.config.paymentsLive;
    body.innerHTML = `
      <div class="summary-card" style="position:static;margin-bottom:16px;">
        <div class="summary-row"><span>Items</span><span>${cartCount()}</span></div>
        <div class="summary-row"><span>Shipping to</span><span>${esc(state.checkout.shipping.city || '—')}, ${esc(state.checkout.shipping.country || '—')}</span></div>
        <div class="summary-row total"><span>Total</span><span>${money(subtotal)}</span></div>
      </div>
      <div class="pay-note">
        <i class="fas fa-${live ? 'lock' : 'flask'}"></i>
        <div>${live
          ? 'You will be redirected to Stripe’s secure checkout to pay by card.'
          : 'Payments run in demo mode on this server: no card is charged, but the full order flow (stock, status, receipts) is real.'}</div>
      </div>
      <div class="row" style="gap:10px;">
        <button class="btn btn-ghost btn-block" onclick="App.checkoutNext(2)"><i class="fas fa-arrow-left"></i>Back</button>
        <button class="btn btn-block" id="place-order-btn" onclick="App.submitCheckout()">
          <i class="fas fa-${live ? 'arrow-up-right-from-square' : 'check'}"></i>${live ? 'Pay with Stripe' : 'Place order'} · ${money(subtotal)}
        </button>
      </div>`;
  }

  function checkoutNext(step) {
    if (step === 3) {
      state.checkout.shipping = {
        firstName: $('#ship-first').value.trim(),
        lastName: $('#ship-last').value.trim(),
        address: $('#ship-address').value.trim(),
        city: $('#ship-city').value.trim(),
        region: $('#ship-region').value.trim(),
        postal: $('#ship-postal').value.trim(),
        country: $('#ship-country').value,
      };
      const missing = ['firstName', 'lastName', 'address', 'city', 'postal']
        .filter(k => !state.checkout.shipping[k]);
      if (missing.length) { toast('Please complete the shipping address.', 'warning'); return; }
    }
    state.checkout.step = step;
    renderCheckout();
  }

  async function submitCheckout() {
    const btn = $('#place-order-btn');
    buttonBusy(btn, true, 'Placing order…');
    try {
      const payload = {
        items: state.cart.map(i => ({ productId: i.productId, qty: i.qty })),
        shipping: state.checkout.shipping,
      };
      const result = await api('/orders/checkout', { method: 'POST', body: payload });

      if (result.checkoutUrl) {
        window.location.href = result.checkoutUrl;
        return;
      }

      // Demo mode: order is already paid server-side.
      showOrderSuccess(result.order);
      state.checkout.paid = true;
      clearCart();
    } catch (err) {
      toast(err.message, 'error', 5000);
      buttonBusy(btn, false);
    }
  }

  function showOrderSuccess(order) {
    const body = $('#checkout-body');
    const subtitle = $('#checkout-subtitle');
    [1, 2, 3].forEach(n => { const el = $('#co-step-' + n); if (el) el.className = 'step done'; });
    if (subtitle) subtitle.textContent = 'Order complete.';
    body.innerHTML = `
      <div class="success-screen">
        <div class="tick"><i class="fas fa-check"></i></div>
        <h3>Thank you — order confirmed!</h3>
        <p>We’ve emailed a receipt and notified the seller${order.items.length > 1 ? 's' : ''}.</p>
        <div class="order-code">${esc(order.code)}</div>
        <p class="mini-muted" style="margin-bottom:20px;">Total paid ${money(order.total, order.currency)}${order.demo ? ' · demo payment' : ''}</p>
        <div class="row" style="gap:10px;">
          <button class="btn btn-ghost btn-block" onclick="App.closeModal('modal-checkout');App.go('shop')">Keep shopping</button>
          <button class="btn btn-block" onclick="App.closeModal('modal-checkout');App.go('orders')">View my orders</button>
        </div>
      </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ORDERS (customer)
  // ══════════════════════════════════════════════════════════════════════════
  async function renderOrders() {
    const host = $('#orders-list');
    if (!host) return;
    if (!state.user) {
      host.innerHTML = `<div class="empty-state"><i class="fas fa-user-lock"></i>
        <h3>Sign in to see your orders</h3><p>Your purchase history lives here.</p>
        <button class="btn btn-sm mt-16" onclick="App.openAuth('login')">Sign in</button></div>`;
      return;
    }
    host.innerHTML = `<div class="mini-muted">Loading your orders…</div>`;
    try {
      const { orders } = await api('/orders');
      if (!orders.length) {
        host.innerHTML = `<div class="empty-state"><i class="fas fa-receipt"></i>
          <h3>No orders yet</h3><p>When you buy something it will show up here.</p>
          <button class="btn btn-sm mt-16" onclick="App.go('shop')">Browse the shop</button></div>`;
        return;
      }
      host.innerHTML = orders.map(order => orderCard(order)).join('');
    } catch (err) {
      host.innerHTML = `<div class="empty-state"><i class="fas fa-triangle-exclamation"></i>
        <h3>Could not load orders</h3><p>${esc(err.message)}</p></div>`;
    }
  }

  function orderCard(order) {
    return `
      <div class="data-card">
        <div class="data-head">
          <div>
            <h3>Order ${esc(order.code)}</h3>
            <span class="mini-muted">${new Date(order.createdAt).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' })} · ${order.items.length} item${order.items.length === 1 ? '' : 's'}</span>
          </div>
          <div class="row" style="gap:14px;">
            ${statusBadge(order.status)}
            <b class="gold">${money(order.total, order.currency)}</b>
          </div>
        </div>
        <div style="padding:8px 20px 14px;">
          ${order.items.map(item => `
            <div class="cart-item" style="grid-template-columns:56px 1fr auto;padding:10px 0;">
              <img src="${esc(item.image)}" alt="${esc(item.name)}" style="width:56px;height:56px;"/>
              <div>
                <h4 style="cursor:pointer;" onclick="App.openProduct(${item.productId})">${esc(item.name)}</h4>
                <div class="sub">${esc(item.sellerName || '')} · Qty ${item.qty}</div>
              </div>
              <div class="price">${money(item.price * item.qty, order.currency)}</div>
            </div>`).join('')}
        </div>
      </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SELLER AREA
  // ══════════════════════════════════════════════════════════════════════════
  function renderSellerArea() {
    const host = $('#seller-root');
    if (!host) return;
    const user = state.user;

    if (!user) return host.innerHTML = sellerLanding({
      title: 'Turn your craft into a storefront',
      cta: 'Sign in to start selling',
      onCta: "App.openAuth('login','seller')",
    });

    if (user.type === 'customer') {
      return host.innerHTML = sellerLanding({
        title: 'Start selling on Millo',
        cta: 'Create a seller account',
        onCta: "App.openAuth('register','seller')",
        note: `You're signed in as a customer. Seller accounts are separate and reviewed before going live.`,
      });
    }

    if (user.type === 'owner') return host.innerHTML = sellerShellForOwner();
    if (user.type !== 'seller') return host.innerHTML = '';

    if (user.status === 'pending') return host.innerHTML = sellerPendingView(user);
    if (user.status === 'rejected' || user.status === 'suspended') return host.innerHTML = sellerBlockedView(user);

    host.innerHTML = sellerShell();
    showSellerPanel(state.sellerPanel || 'overview');
  }

  function sellerLanding({ title, cta, onCta, note }) {
    const fee = state.config ? money(state.config.listingFeeCents / 100) : '$25.00';
    return `
      <div class="container" style="padding:60px 22px 70px;max-width:900px;">
        <div style="text-align:center;margin-bottom:40px;">
          <span class="pill active" style="display:inline-flex;cursor:default;"><i class="fas fa-tags" style="margin-right:6px;"></i>For sellers</span>
          <h1 class="font-display" style="font-size:2.4rem;margin:18px 0 12px;">${esc(title)}</h1>
          <p class="muted" style="max-width:560px;margin:0 auto;">Reach customers who care about quality. Keep ${100 - (state.config?.commissionRate || 5)}% of every sale — just ${fee} to list a product.</p>
          ${note ? `<p class="mini-muted" style="margin-top:12px;">${esc(note)}</p>` : ''}
          <div style="margin-top:24px;"><button class="btn" onclick="${onCta}"><i class="fas fa-arrow-right"></i>${esc(cta)}</button></div>
        </div>
        <div class="stat-grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));">
          ${[
            ['fa-bolt', 'Fast setup', 'List your first product in minutes.'],
            ['fa-shield-halved', 'Secure payouts', 'Payments handled by Stripe.'],
            ['fa-chart-line', 'Real analytics', 'Track sales, stock and revenue.'],
            ['fa-users', 'Curated audience', 'Shoppers looking for quality.'],
          ].map(([icon, head, body]) => `
            <div class="stat"><div class="icon"><i class="fas ${icon}"></i></div>
              <div class="label">${esc(head)}</div>
              <p class="mini-muted" style="margin-top:8px;">${esc(body)}</p>
            </div>`).join('')}
        </div>
      </div>`;
  }

  function sellerPendingView(user) {
    return `
      <div class="container" style="padding:70px 22px;max-width:560px;text-align:center;">
        <div class="stat" style="padding:36px 28px;">
          <div style="width:74px;height:74px;margin:0 auto 18px;border-radius:50%;background:rgba(245,158,11,.14);border:2px solid var(--amber);display:flex;align-items:center;justify-content:center;">
            <i class="fas fa-hourglass-half" style="font-size:1.7rem;color:var(--amber);"></i>
          </div>
          <h2 class="font-display" style="font-size:1.7rem;margin-bottom:8px;">Application under review</h2>
          <p class="muted" style="font-size:0.9rem;">Hi ${esc(user.name.split(' ')[0])}, we're reviewing <b>${esc(user.businessName || 'your store')}</b>. Approvals usually happen within a day.</p>
          <div class="row" style="gap:10px;justify-content:center;margin-top:22px;">
            <button class="btn btn-ghost" onclick="App.renderSellerArea()"><i class="fas fa-rotate"></i>Check status</button>
            <button class="btn btn-outline" onclick="App.logout()">Sign out</button>
          </div>
        </div>
      </div>`;
  }

  function sellerBlockedView(user) {
    return `
      <div class="container" style="padding:70px 22px;max-width:560px;text-align:center;">
        <div class="stat" style="padding:36px 28px;">
          <div style="width:74px;height:74px;margin:0 auto 18px;border-radius:50%;background:rgba(239,68,68,.14);border:2px solid var(--red);display:flex;align-items:center;justify-content:center;">
            <i class="fas fa-lock" style="font-size:1.6rem;color:var(--red);"></i>
          </div>
          <h2 class="font-display" style="font-size:1.7rem;margin-bottom:8px;">Seller access paused</h2>
          <p class="muted" style="font-size:0.9rem;">Your account status is <b>${esc(user.status)}</b>. Contact support@millo.com if you believe this is a mistake.</p>
          <div style="margin-top:22px;"><button class="btn btn-ghost" onclick="App.go('shop')">Back to shop</button></div>
        </div>
      </div>`;
  }

  function dashSidebar({ avatarName, avatarColor, title, subtitle, badge, items, active, onSelect }) {
    return `
      <aside class="dash-side">
        <div class="side-user">
          <div class="avatar lg" style="background:${esc(avatarColor || '#d4af37')}">${esc(initials(avatarName))}</div>
          <b>${esc(title)}</b>
          <span>${esc(subtitle)}</span>
          ${badge || ''}
        </div>
        <nav class="side-nav">
          ${items.map(item => `
            <a class="${item.key === active ? 'active' : ''}" onclick="App.${onSelect}('${item.key}')">
              <i class="fas ${item.icon}"></i>${esc(item.label)}
              ${item.badge ? `<span class="nav-badge">${esc(item.badge)}</span>` : ''}
            </a>`).join('')}
        </nav>
      </aside>`;
  }

  const SELLER_NAV = [
    { key: 'overview', label: 'Overview', icon: 'fa-gauge-high' },
    { key: 'products', label: 'Products', icon: 'fa-box' },
    { key: 'orders', label: 'Orders', icon: 'fa-receipt' },
    { key: 'settings', label: 'Settings', icon: 'fa-gear' },
  ];

  function sellerShell() {
    const u = state.user;
    return `
      <div class="dash">
        ${dashSidebar({
          avatarName: u.businessName || u.name,
          avatarColor: u.avatarColor,
          title: u.businessName || u.name,
          subtitle: 'Seller dashboard',
          badge: '<span class="tag tag-green" style="margin-top:8px;">Verified</span>',
          items: SELLER_NAV,
          active: state.sellerPanel,
          onSelect: 'showSellerPanel',
        })}
        <div class="dash-main">
          <div class="dash-panel" id="seller-panel-overview"></div>
          <div class="dash-panel" id="seller-panel-products"></div>
          <div class="dash-panel" id="seller-panel-orders"></div>
          <div class="dash-panel" id="seller-panel-settings"></div>
        </div>
      </div>`;
  }

  function sellerShellForOwner() {
    return `
      <div class="container" style="padding:50px 22px;max-width:640px;text-align:center;">
        <div class="stat" style="padding:34px;">
          <h2 class="font-display" style="font-size:1.5rem;margin-bottom:8px;">Owner account</h2>
          <p class="muted" style="font-size:0.9rem;">You're signed in as the platform owner. Use the admin dashboard to manage sellers and products.</p>
          <button class="btn mt-16" onclick="App.go('owner')"><i class="fas fa-crown"></i>Open admin dashboard</button>
        </div>
      </div>`;
  }

  function showSellerPanel(panel) {
    state.sellerPanel = panel;
    $$('#seller-root .side-nav a').forEach(a => {
      const key = a.getAttribute('onclick') || '';
      a.classList.toggle('active', key.includes(`'${panel}'`));
    });
    $$('#seller-root .dash-panel').forEach(p => p.classList.remove('active'));
    const target = $('#seller-panel-' + panel);
    if (target) target.classList.add('active');

    if (panel === 'overview') loadSellerOverview();
    if (panel === 'products') loadSellerProducts();
    if (panel === 'orders') loadSellerOrders();
    if (panel === 'settings') renderSellerSettings();
  }

  async function loadSellerOverview() {
    const host = $('#seller-panel-overview');
    if (!host) return;
    host.innerHTML = skeletonPanels();
    try {
      const [stats, orders] = await Promise.all([api('/seller/stats'), api('/seller/orders')]);
      const s = stats;
      const maxRev = Math.max(1, ...s.series.map(d => d.revenue));
      const recent = orders.orders.slice(0, 6);

      host.innerHTML = `
        <div class="section-head">
          <div><h1>Overview</h1><p>How your store is performing.</p></div>
          <button class="btn btn-sm" onclick="App.openProductModal()"><i class="fas fa-plus"></i>List product</button>
        </div>

        <div class="stat-grid">
          ${statCard('Revenue', money(s.revenue), `${s.orderCount} orders`, 'fa-dollar-sign')}
          ${statCard('Your payout', money(s.payout), `after ${s.commissionRate}% commission`, 'fa-wallet')}
          ${statCard('Units sold', s.unitsSold, `${s.productCount} products`, 'fa-box')}
          ${statCard('Avg rating', s.rating ? s.rating.toFixed(1) : '—', s.lowStock ? `${s.lowStock} low stock` : 'stock healthy', 'fa-star')}
        </div>

        <div class="split-2">
          <div class="data-card">
            <div class="data-head"><h3>Revenue — last 14 days</h3><span class="mini-muted">${money(s.series.reduce((a, b) => a + b.revenue, 0))}</span></div>
            <div class="chart-box" style="padding:14px 18px 6px;">
              <div class="bars">
                ${s.series.map(d => `<div class="bar" data-tip="${d.date} · ${money(d.revenue)}" style="height:${Math.max(3, (d.revenue / maxRev) * 100)}%"></div>`).join('')}
              </div>
            </div>
          </div>
          <div class="data-card">
            <div class="data-head"><h3>Top products</h3></div>
            <table class="data">
              <thead><tr><th>Product</th><th>Units</th><th>Revenue</th></tr></thead>
              <tbody>
                ${s.topProducts.length ? s.topProducts.map(p => `
                  <tr>
                    <td><div class="cell-product"><img src="${esc(p.image)}" alt=""/><b>${esc(p.name)}</b></div></td>
                    <td>${p.units}</td>
                    <td class="gold" style="font-weight:700;">${money(p.revenue)}</td>
                  </tr>`).join('') : `<tr><td colspan="3" class="mini-muted" style="padding:22px;">No sales yet — your first order is coming.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>

        <div class="data-card">
          <div class="data-head"><h3>Recent orders</h3>
            <button class="btn btn-ghost btn-sm" onclick="App.showSellerPanel('orders')">View all</button></div>
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>Order</th><th>Items</th><th>Total</th><th>Status</th><th>Placed</th></tr></thead>
              <tbody>
                ${recent.length ? recent.map(o => `
                  <tr>
                    <td><b>${esc(o.code)}</b></td>
                    <td>${o.items.reduce((n, i) => n + i.qty, 0)}</td>
                    <td class="gold" style="font-weight:700;">${money(o.total, o.currency)}</td>
                    <td>${statusBadge(o.status)}</td>
                    <td class="mini-muted">${timeAgo(o.createdAt)}</td>
                  </tr>`).join('') : `<tr><td colspan="5" class="mini-muted" style="padding:22px;">No orders yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } catch (err) {
      host.innerHTML = errorPanel(err.message);
    }
  }

  async function loadSellerProducts() {
    const host = $('#seller-panel-products');
    if (!host) return;
    host.innerHTML = skeletonPanels();
    try {
      const { products } = await api('/seller/products');
      host.innerHTML = `
        <div class="section-head">
          <div><h1>Products</h1><p>${products.length} listing${products.length === 1 ? '' : 's'} in your store.</p></div>
          <button class="btn btn-sm" onclick="App.openProductModal()"><i class="fas fa-plus"></i>List product</button>
        </div>
        <div class="data-card">
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>Product</th><th>Price</th><th>Stock</th><th>Status</th><th>Rating</th><th></th></tr></thead>
              <tbody>
                ${products.length ? products.map(p => `
                  <tr>
                    <td><div class="cell-product"><img src="${esc(p.image)}" alt=""/><div><b>${esc(p.name)}</b><small>${esc(p.category)}</small></div></div></td>
                    <td class="gold" style="font-weight:700;">${money(p.price)}</td>
                    <td>${p.stock <= 0 ? '<span class="status-dot st-sold_out">0</span>' : p.stock < 20 ? `<span class="status-dot st-pending">${p.stock}</span>` : p.stock}</td>
                    <td>${statusBadge(p.status)}</td>
                    <td>${p.reviewCount ? `${starsHtml(p.rating)} <span class="mini-muted">${p.reviewCount}</span>` : '<span class="mini-muted">—</span>'}</td>
                    <td>
                      <div class="row" style="gap:6px;justify-content:flex-end;">
                        <button class="icon-btn" style="width:34px;height:34px;" title="Edit" onclick="App.openProductModal(${p.id})"><i class="fas fa-pen"></i></button>
                        <button class="icon-btn" style="width:34px;height:34px;" title="View" onclick="App.openProduct(${p.id})"><i class="fas fa-eye"></i></button>
                        <button class="icon-btn" style="width:34px;height:34px;color:var(--red);" title="Delete" onclick="App.deleteProduct(${p.id}, '${esc(p.name).replace(/'/g, "\\'")}')"><i class="fas fa-trash"></i></button>
                      </div>
                    </td>
                  </tr>`).join('') : `<tr><td colspan="6" style="padding:34px;text-align:center;" class="mini-muted">No products yet. <button class="btn btn-sm mt-16" onclick="App.openProductModal()">List your first product</button></td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } catch (err) {
      host.innerHTML = errorPanel(err.message);
    }
  }

  async function loadSellerOrders() {
    const host = $('#seller-panel-orders');
    if (!host) return;
    host.innerHTML = skeletonPanels();
    try {
      const { orders } = await api('/seller/orders');
      host.innerHTML = `
        <div class="section-head">
          <div><h1>Orders</h1><p>Fulfil your customers' orders.</p></div>
        </div>
        <div class="data-card">
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th><th>Update</th></tr></thead>
              <tbody>
                ${orders.length ? orders.map(o => `
                  <tr>
                    <td><b>${esc(o.code)}</b><br/><span class="mini-muted">${timeAgo(o.createdAt)}</span></td>
                    <td>${esc(o.customerName || '—')}</td>
                    <td>${o.items.reduce((n, i) => n + i.qty, 0)}</td>
                    <td class="gold" style="font-weight:700;">${money(o.total, o.currency)}</td>
                    <td>${statusBadge(o.status)}</td>
                    <td>
                      <select style="padding:7px 30px 7px 10px;font-size:0.8rem;width:auto;" onchange="App.updateOrderStatus(${o.id}, this.value, 'seller')">
                        ${['processing', 'shipped', 'delivered', 'cancelled'].map(s =>
                          `<option value="${s}" ${o.status === s ? 'selected' : ''}>${STATUS_LABEL[s] || s}</option>`).join('')}
                      </select>
                    </td>
                  </tr>`).join('') : `<tr><td colspan="6" style="padding:34px;text-align:center;" class="mini-muted">No orders yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } catch (err) {
      host.innerHTML = errorPanel(err.message);
    }
  }

  function renderSellerSettings() {
    const host = $('#seller-panel-settings');
    if (!host) return;
    const u = state.user;
    host.innerHTML = `
      <div class="section-head"><div><h1>Settings</h1><p>Manage your seller profile and security.</p></div></div>
      <div class="data-card" style="padding:24px;">
        <h3 style="margin-bottom:18px;font-size:1rem;">Your store</h3>
        <div class="form-grid">
          <div class="field"><label>Contact name</label><input id="set-name" value="${esc(u.name)}"/></div>
          <div class="field"><label>Business name</label><input id="set-business" value="${esc(u.businessName || '')}"/></div>
          <div class="field span-2"><label>Email</label><input value="${esc(u.email)}" disabled/></div>
        </div>
        <button class="btn" onclick="App.saveSellerProfile()"><i class="fas fa-check"></i>Save changes</button>
      </div>
      <div class="data-card" style="padding:24px;margin-top:18px;">
        <h3 style="margin-bottom:18px;font-size:1rem;">Change password</h3>
        <div class="form-grid">
          <div class="field span-2"><label>Current password</label><input type="password" id="pw-current"/></div>
          <div class="field"><label>New password</label><input type="password" id="pw-new" placeholder="At least 8 characters"/></div>
          <div class="field"><label>Confirm new password</label><input type="password" id="pw-confirm"/></div>
        </div>
        <div class="form-alert" id="pw-alert"></div>
        <button class="btn btn-ghost" onclick="App.changePassword()"><i class="fas fa-key"></i>Update password</button>
      </div>`;
  }

  async function saveSellerProfile() {
    try {
      const { user } = await api('/auth/profile', {
        method: 'PATCH',
        body: { name: $('#set-name').value.trim(), businessName: $('#set-business').value.trim() },
      });
      state.user = user;
      renderAuthArea();
      renderSellerArea();
      toast('Profile saved.', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function changePassword() {
    const current = $('#pw-current').value;
    const next = $('#pw-new').value;
    const confirm = $('#pw-confirm').value;
    setAlert('pw-alert', '');
    if (next.length < 8) return setAlert('pw-alert', 'New password must be at least 8 characters.');
    if (next !== confirm) return setAlert('pw-alert', 'New passwords do not match.');
    try {
      await api('/auth/password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      $('#pw-current').value = $('#pw-new').value = $('#pw-confirm').value = '';
      toast('Password updated.', 'success');
    } catch (err) {
      setAlert('pw-alert', err.message, 'error');
    }
  }

  // ── product create / edit ────────────────────────────────────────────────
  function openProductModal(productId) {
    const form = $('#form-product');
    form.reset();
    setAlert('product-alert', '');
    $('#product-id').value = productId || '';

    const cats = (state.config && state.config.categories) || [];
    $('#p-category').innerHTML = cats.map(c => `<option>${esc(c)}</option>`).join('');
    const cur = (state.config && state.config.currency) || 'CAD';
    $('#p-currency').textContent = cur;

    const live = state.config && state.config.paymentsLive;
    const fee = state.config ? money(state.config.listingFeeCents / 100) : '$25.00';
    $('#product-modal-title').textContent = productId ? 'Edit product' : 'List a new product';
    $('#product-submit-btn').innerHTML = `<i class="fas fa-check"></i>${productId ? 'Save changes' : 'Publish listing'}`;

    const note = $('#listing-fee-note');
    if (productId) {
      note.innerHTML = `<i class="fas fa-pen"></i><div>Editing an existing listing — no listing fee applies.</div>`;
    } else if (live) {
      note.innerHTML = `<i class="fas fa-lock"></i><div>A one-time <b>${fee}</b> listing fee applies. You'll pay securely via Stripe and the product goes live on confirmation.</div>`;
    } else {
      note.innerHTML = `<i class="fas fa-flask"></i><div>Demo mode: the <b>${fee}</b> listing fee is simulated and your product goes live immediately.</div>`;
    }

    if (productId) {
      api('/seller/products').then(({ products }) => {
        const p = products.find(x => x.id === Number(productId));
        if (!p) return;
        $('#p-name').value = p.name;
        $('#p-category').value = p.category;
        $('#p-price').value = p.price;
        $('#p-stock').value = p.stock;
        $('#p-image').value = p.image;
        $('#p-description').value = p.description;
      }).catch(() => {});
    }

    openModal('modal-product');
  }

  async function submitProduct(e) {
    e.preventDefault();
    const id = $('#product-id').value;
    const btn = $('#product-submit-btn');
    const body = {
      name: $('#p-name').value.trim(),
      category: $('#p-category').value,
      price: Number($('#p-price').value),
      stock: parseInt($('#p-stock').value, 10),
      image: $('#p-image').value.trim(),
      description: $('#p-description').value.trim(),
    };
    setAlert('product-alert', '');
    buttonBusy(btn, true, id ? 'Saving…' : 'Publishing…');

    try {
      if (id) {
        await api('/seller/products/' + id, { method: 'PATCH', body });
        closeModal('modal-product');
        toast('Product updated.', 'success');
        loadSellerProducts();
      } else {
        const result = await api('/seller/products', { method: 'POST', body });
        if (result.checkoutUrl) {
          window.location.href = result.checkoutUrl;
          return;
        }
        closeModal('modal-product');
        toast(result.demo
          ? 'Listing published in demo mode — it’s live now!'
          : 'Listing published!', 'success');
        loadSellerProducts();
        loadProducts();
      }
    } catch (err) {
      setAlert('product-alert', err.message, 'error');
      buttonBusy(btn, false);
    }
  }

  function deleteProduct(id, name) {
    confirmDialog({
      title: `Delete “${name}”?`,
      message: 'This removes the listing from your store and the marketplace. This cannot be undone.',
      icon: '🗑️',
      confirmLabel: 'Delete product',
      onConfirm: async () => {
        try {
          await api('/seller/products/' + id, { method: 'DELETE' });
          toast('Product deleted.', 'success');
          loadSellerProducts();
          loadProducts();
        } catch (err) {
          toast(err.message, 'error');
        }
      },
    });
  }

  async function updateOrderStatus(orderId, status, source) {
    try {
      await api(`/orders/${orderId}/status`, { method: 'PATCH', body: { status } });
      toast('Order status updated.', 'success', 2400);
      if (source === 'seller') loadSellerOrders();
      else if (source === 'owner') loadOwnerOrders();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // OWNER AREA
  // ══════════════════════════════════════════════════════════════════════════
  const OWNER_NAV = [
    { key: 'overview', label: 'Overview', icon: 'fa-gauge-high' },
    { key: 'sellers', label: 'Sellers', icon: 'fa-store' },
    { key: 'products', label: 'Products', icon: 'fa-box' },
    { key: 'orders', label: 'Orders', icon: 'fa-receipt' },
    { key: 'settings', label: 'Settings', icon: 'fa-gear' },
  ];

  function renderOwnerArea() {
    const host = $('#owner-root');
    if (!host) return;
    if (!state.user || state.user.type !== 'owner') {
      host.innerHTML = `<div style="grid-column:1/-1;"><div class="empty-state"><i class="fas fa-crown"></i>
        <h3>Admin access required</h3><p>Sign in with the owner account to manage Millo.</p>
        <button class="btn btn-sm mt-16" onclick="App.openAuth('login')">Sign in</button></div></div>`;
      return;
    }
    const u = state.user;
    host.innerHTML = `
      ${dashSidebar({
        avatarName: u.name, avatarColor: u.avatarColor,
        title: u.name, subtitle: 'Platform owner',
        badge: '<span class="tag tag-gold" style="margin-top:8px;">Admin</span>',
        items: OWNER_NAV, active: state.ownerPanel, onSelect: 'showOwnerPanel',
      })}
      <div class="dash-main">
        <div class="dash-panel" id="owner-panel-overview"></div>
        <div class="dash-panel" id="owner-panel-sellers"></div>
        <div class="dash-panel" id="owner-panel-products"></div>
        <div class="dash-panel" id="owner-panel-orders"></div>
        <div class="dash-panel" id="owner-panel-settings"></div>
      </div>`;
    showOwnerPanel(state.ownerPanel || 'overview');
  }

  function showOwnerPanel(panel) {
    state.ownerPanel = panel;
    $$('#owner-root .side-nav a').forEach(a => {
      const key = a.getAttribute('onclick') || '';
      a.classList.toggle('active', key.includes(`'${panel}'`));
    });
    $$('#owner-root .dash-panel').forEach(p => p.classList.remove('active'));
    const target = $('#owner-panel-' + panel);
    if (target) target.classList.add('active');

    if (panel === 'overview') loadOwnerOverview();
    if (panel === 'sellers') loadOwnerSellers();
    if (panel === 'products') loadOwnerProducts();
    if (panel === 'orders') loadOwnerOrders();
    if (panel === 'settings') loadOwnerSettings();
  }

  async function loadOwnerOverview() {
    const host = $('#owner-panel-overview');
    if (!host) return;
    host.innerHTML = skeletonPanels();
    try {
      const data = await api('/owner/overview');
      state.ownerData = data;
      const t = data.totals;
      const maxRev = Math.max(1, ...data.series.map(d => d.revenue));
      const cats = Object.entries(data.categoryCounts).sort((a, b) => b[1] - a[1]);
      const catTotal = cats.reduce((s, [, n]) => s + n, 0) || 1;

      host.innerHTML = `
        <div class="section-head">
          <div><h1>Platform overview</h1><p>Everything happening across Millo.</p></div>
          <button class="btn btn-ghost btn-sm" onclick="App.go('shop')"><i class="fas fa-arrow-up-right-from-square"></i>View storefront</button>
        </div>

        <div class="stat-grid">
          ${statCard('Gross sales', money(t.gmv), `${t.paidOrders} paid orders`, 'fa-sack-dollar')}
          ${statCard('Commission earned', money(t.commission), `${(data.settings.commissionRate)}% rate`, 'fa-percent')}
          ${statCard('Listing fees', money(t.listingRevenue), `${t.activeProducts} active products`, 'fa-tags')}
          ${statCard('Users', t.users, `${t.customers} customers · ${t.sellers} sellers`, 'fa-users')}
        </div>

        ${t.pendingSellers ? `
          <div class="data-card" style="padding:16px 20px;border-color:rgba(245,158,11,.4);background:rgba(245,158,11,.06);">
            <div class="row between" style="flex-wrap:wrap;gap:10px;">
              <span><i class="fas fa-hourglass-half" style="color:var(--amber);margin-right:8px;"></i>
                <b>${t.pendingSellers}</b> seller application${t.pendingSellers === 1 ? '' : 's'} awaiting review.</span>
              <button class="btn btn-sm" onclick="App.showOwnerPanel('sellers')">Review now</button>
            </div>
          </div>` : ''}

        <div class="split-2">
          <div class="data-card">
            <div class="data-head"><h3>Revenue — last 14 days</h3></div>
            <div class="chart-box" style="padding:14px 18px 6px;">
              <div class="bars">
                ${data.series.map(d => `<div class="bar" data-tip="${d.date} · ${money(d.revenue)}" style="height:${Math.max(3, (d.revenue / maxRev) * 100)}%"></div>`).join('')}
              </div>
            </div>
          </div>
          <div class="data-card">
            <div class="data-head"><h3>Catalogue by category</h3></div>
            <div style="padding:18px 20px;">
              ${cats.map(([cat, n]) => `
                <div style="margin-bottom:13px;">
                  <div class="row between" style="font-size:0.82rem;margin-bottom:5px;">
                    <span class="muted">${esc(cat)}</span><b>${n}</b>
                  </div>
                  <div style="height:6px;background:var(--bg-4);border-radius:4px;overflow:hidden;">
                    <div style="height:100%;width:${(n / catTotal) * 100}%;background:var(--gold);"></div>
                  </div>
                </div>`).join('') || '<p class="mini-muted">No products yet.</p>'}
            </div>
          </div>
        </div>

        <div class="data-card">
          <div class="data-head"><h3>Latest orders</h3>
            <button class="btn btn-ghost btn-sm" onclick="App.showOwnerPanel('orders')">View all</button></div>
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Status</th><th>Placed</th></tr></thead>
              <tbody>
                ${data.recentOrders.length ? data.recentOrders.map(o => `
                  <tr>
                    <td><b>${esc(o.code)}</b></td>
                    <td>${esc(o.customerName || '—')}</td>
                    <td class="gold" style="font-weight:700;">${money(o.total, o.currency)}</td>
                    <td>${statusBadge(o.status)}</td>
                    <td class="mini-muted">${timeAgo(o.createdAt)}</td>
                  </tr>`).join('') : `<tr><td colspan="5" class="mini-muted" style="padding:22px;">No orders yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } catch (err) {
      host.innerHTML = errorPanel(err.message);
    }
  }

  async function loadOwnerSellers() {
    const host = $('#owner-panel-sellers');
    if (!host) return;
    host.innerHTML = skeletonPanels();
    try {
      const { users } = await api('/owner/users?type=seller');
      const pending = users.filter(u => u.status === 'pending');
      host.innerHTML = `
        <div class="section-head">
          <div><h1>Sellers</h1><p>${users.length} seller account${users.length === 1 ? '' : 's'}${pending.length ? ` · ${pending.length} pending` : ''}.</p></div>
        </div>
        <div class="data-card">
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>Seller</th><th>Business</th><th>Status</th><th>Joined</th><th>Actions</th></tr></thead>
              <tbody>
                ${users.length ? users.map(u => `
                  <tr>
                    <td><div class="cell-product">
                      <div class="avatar" style="background:${esc(u.avatarColor || '#d4af37')}">${esc(initials(u.name))}</div>
                      <div><b>${esc(u.name)}</b><small>${esc(u.email)}</small></div>
                    </div></td>
                    <td>${esc(u.businessName || '—')}</td>
                    <td>${statusBadge(u.status)}</td>
                    <td class="mini-muted">${new Date(u.createdAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}</td>
                    <td>
                      <div class="row" style="gap:6px;justify-content:flex-end;">
                        ${u.status !== 'approved' ? `<button class="btn btn-success btn-sm" onclick="App.setUserStatus(${u.id}, 'approved')"><i class="fas fa-check"></i>Approve</button>` : ''}
                        ${u.status !== 'rejected' ? `<button class="btn btn-ghost btn-sm" onclick="App.setUserStatus(${u.id}, 'rejected')"><i class="fas fa-ban"></i>Reject</button>` : ''}
                      </div>
                    </td>
                  </tr>`).join('') : `<tr><td colspan="5" style="padding:34px;text-align:center;" class="mini-muted">No sellers yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } catch (err) {
      host.innerHTML = errorPanel(err.message);
    }
  }

  async function setUserStatus(userId, status) {
    try {
      await api('/owner/users/' + userId, { method: 'PATCH', body: { status } });
      toast(`Seller ${status}.`, 'success', 2600);
      loadOwnerSellers();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function loadOwnerProducts() {
    const host = $('#owner-panel-products');
    if (!host) return;
    host.innerHTML = skeletonPanels();
    try {
      const { products } = await api('/owner/products');
      host.innerHTML = `
        <div class="section-head"><div><h1>Products</h1><p>${products.length} listing${products.length === 1 ? '' : 's'} across all sellers.</p></div></div>
        <div class="data-card">
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>Product</th><th>Seller</th><th>Price</th><th>Stock</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${products.length ? products.map(p => `
                  <tr>
                    <td><div class="cell-product"><img src="${esc(p.image)}" alt=""/><div><b>${esc(p.name)}</b><small>${esc(p.category)}</small></div></div></td>
                    <td class="mini-muted">${esc(p.sellerName)}</td>
                    <td class="gold" style="font-weight:700;">${money(p.price)}</td>
                    <td>${p.stock}</td>
                    <td>${statusBadge(p.status)}</td>
                    <td>
                      <div class="row" style="gap:6px;justify-content:flex-end;">
                        <button class="btn btn-ghost btn-sm" onclick="App.openProduct(${p.id})"><i class="fas fa-eye"></i></button>
                        ${p.status === 'active'
                          ? `<button class="btn btn-ghost btn-sm" onclick="App.ownerProductStatus(${p.id}, 'hidden')"><i class="fas fa-eye-slash"></i>Hide</button>`
                          : `<button class="btn btn-success btn-sm" onclick="App.ownerProductStatus(${p.id}, 'active')"><i class="fas fa-check"></i>Publish</button>`}
                      </div>
                    </td>
                  </tr>`).join('') : `<tr><td colspan="6" style="padding:34px;text-align:center;" class="mini-muted">No products yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } catch (err) {
      host.innerHTML = errorPanel(err.message);
    }
  }

  async function ownerProductStatus(id, status) {
    try {
      await api('/owner/products/' + id, { method: 'PATCH', body: { status } });
      toast('Product updated.', 'success', 2400);
      loadOwnerProducts();
      loadProducts();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function loadOwnerOrders() {
    const host = $('#owner-panel-orders');
    if (!host) return;
    host.innerHTML = skeletonPanels();
    try {
      const { orders } = await api('/owner/orders');
      host.innerHTML = `
        <div class="section-head"><div><h1>Orders</h1><p>${orders.length} order${orders.length === 1 ? '' : 's'} on the platform.</p></div></div>
        <div class="data-card">
          <div class="table-wrap">
            <table class="data">
              <thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Payment</th><th>Status</th><th>Update</th></tr></thead>
              <tbody>
                ${orders.length ? orders.map(o => `
                  <tr>
                    <td><b>${esc(o.code)}</b><br/><span class="mini-muted">${timeAgo(o.createdAt)}</span></td>
                    <td>${esc(o.customerName || '—')}</td>
                    <td class="gold" style="font-weight:700;">${money(o.total, o.currency)}</td>
                    <td>${statusBadge(o.paymentStatus)}</td>
                    <td>${statusBadge(o.status)}</td>
                    <td>
                      <select style="padding:7px 30px 7px 10px;font-size:0.8rem;width:auto;" onchange="App.updateOrderStatus(${o.id}, this.value, 'owner')">
                        ${['processing', 'shipped', 'delivered', 'cancelled'].map(s =>
                          `<option value="${s}" ${o.status === s ? 'selected' : ''}>${STATUS_LABEL[s] || s}</option>`).join('')}
                      </select>
                    </td>
                  </tr>`).join('') : `<tr><td colspan="6" style="padding:34px;text-align:center;" class="mini-muted">No orders yet.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } catch (err) {
      host.innerHTML = errorPanel(err.message);
    }
  }

  function loadOwnerSettings() {
    const host = $('#owner-panel-settings');
    if (!host) return;
    const s = state.config || {};
    host.innerHTML = `
      <div class="section-head"><div><h1>Platform settings</h1><p>Fees, commission and branding.</p></div></div>
      <div class="data-card" style="padding:24px;">
        <div class="form-grid">
          <div class="field span-2"><label>Platform name</label><input id="set-platform" value="${esc(s.platformName || 'Millo Marketplace')}"/></div>
          <div class="field"><label>Listing fee (${esc(s.currency || 'CAD')})</label>
            <input type="number" id="set-fee" step="0.01" min="0" value="${((s.listingFeeCents || 0) / 100).toFixed(2)}"/></div>
          <div class="field"><label>Commission rate (%)</label>
            <input type="number" id="set-commission" step="0.1" min="0" max="50" value="${s.commissionRate != null ? s.commissionRate : 5}"/></div>
        </div>
        <div class="form-alert" id="settings-alert"></div>
        <button class="btn" onclick="App.saveOwnerSettings()"><i class="fas fa-check"></i>Save settings</button>
      </div>
      <div class="data-card" style="padding:24px;margin-top:18px;">
        <h3 style="font-size:1rem;margin-bottom:10px;">Payment mode</h3>
        <p class="mini-muted">${s.paymentsLive
          ? 'Stripe is connected — customers are charged for real, and listing fees go to your Stripe account.'
          : 'Demo mode: orders and listing fees are simulated. Add STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY to switch to real payments.'}</p>
        <p class="mini-muted" style="margin-top:10px;">${s.paymentsLive ? '<span class="status-dot st-active">Stripe connected</span>' : '<span class="status-dot st-pending">Demo mode</span>'}</p>
      </div>`;
  }

  async function saveOwnerSettings() {
    setAlert('settings-alert', '');
    const btn = $('#owner-panel-settings .btn');
    buttonBusy(btn, true, 'Saving…');
    try {
      const { settings } = await api('/owner/settings', {
        method: 'PATCH',
        body: {
          platformName: $('#set-platform').value.trim(),
          listingFeeCents: Math.round(Number($('#set-fee').value) * 100),
          commissionRate: Number($('#set-commission').value),
        },
      });
      state.config = { ...state.config, ...settings };
      toast('Platform settings saved.', 'success');
    } catch (err) {
      setAlert('settings-alert', err.message, 'error');
    } finally {
      buttonBusy(btn, false);
    }
  }

  // ── shared render helpers ────────────────────────────────────────────────
  function statCard(label, value, delta, icon) {
    return `
      <div class="stat">
        <div class="icon"><i class="fas ${icon}"></i></div>
        <div class="label">${esc(label)}</div>
        <div class="value">${typeof value === 'number' ? value.toLocaleString('en-CA') : esc(value)}</div>
        ${delta ? `<div class="delta">${esc(delta)}</div>` : ''}
      </div>`;
  }

  function skeletonPanels() {
    return `<div class="stat-grid">${Array.from({ length: 4 }).map(() =>
      `<div class="stat"><div class="label" style="width:40%;height:10px;background:var(--bg-4);border-radius:4px;"></div>
        <div style="width:60%;height:24px;background:var(--bg-4);border-radius:5px;margin-top:12px;"></div></div>`).join('')}</div>
      <div class="data-card" style="height:180px;"></div>`;
  }

  function errorPanel(message) {
    return `<div class="empty-state"><i class="fas fa-triangle-exclamation"></i>
      <h3>Something went wrong</h3><p>${esc(message)}</p></div>`;
  }

  return {
    state, api, $, $$, esc, money, starsHtml, timeAgo, initials, statusBadge,
    toast, openModal, closeModal, closeAllModals, confirmDialog, confirmOk,
    setAlert, buttonBusy, loadCart, saveCart, cartCount, cartSubtotal,
    addToCart, updateCartItem, clearCart, renderCartCount,
    go, toggleMobileNav, scrollToProducts, DEMO_ACCOUNTS,
    init, renderAuthArea, openAuth, setAuthTab, selectAccountType,
    submitLogin, submitRegister, quickLogin, logout,
    loadProducts, renderCategories, setCategory, debouncedFilter, resetFilters,
    quickAdd, openProduct, detailQty, detailAddToCart, detailBuyNow,
    openReview, setRating, submitReview,
    openCart, renderCart, startCheckout, checkoutNext, submitCheckout, renderOrders,
    renderSellerArea, showSellerPanel, saveSellerProfile, changePassword,
    openProductModal, submitProduct, deleteProduct, updateOrderStatus,
    renderOwnerArea, showOwnerPanel, setUserStatus, ownerProductStatus, saveOwnerSettings,
  };
})();

document.addEventListener('DOMContentLoaded', () => App.init());

document.addEventListener('DOMContentLoaded', () => App.init());
