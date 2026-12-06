/**
 * Millo — HTTP API
 * ─────────────────────────────────────────────────────────────
 * All business logic lives here: auth, catalogue, cart→orders,
 * reviews, seller tools and owner controls. Routes are mounted in
 * server.js via `registerApi(app, deps)`.
 */

'use strict';

const express = require('express');
const crypto = require('crypto');

const store = require('./store');
const auth = require('./auth');
const payments = require('./payments');
const { slugify } = require('./seed');

const CATEGORIES = [
  'Electronics',
  'Fashion',
  'Home & Garden',
  'Sports & Outdoors',
  'Accessories',
];

// sessionId → { kind: 'listing'|'order', refId }
const pendingCheckouts = new Map();

// ── helpers ────────────────────────────────────────────────────────────────

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function clean(value, max = 400) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function money(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function currentUser(req) {
  const session = auth.getSession(req);
  if (!session) return null;
  const user = store.findById('users', session.userId);
  if (!user) return null;
  return user;
}

function requireAuth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
  req.user = user;
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in to continue.' });
    if (!roles.includes(user.type)) {
      return res.status(403).json({ error: 'You do not have access to this area.' });
    }
    req.user = user;
    next();
  };
}

function ratingFor(productId) {
  const reviews = store.getState().reviews.filter(r => r.productId === productId);
  if (!reviews.length) return { rating: 0, reviewCount: 0 };
  const total = reviews.reduce((sum, r) => sum + r.rating, 0);
  return {
    rating: Math.round((total / reviews.length) * 10) / 10,
    reviewCount: reviews.length,
  };
}

/** Public shape of a product (adds rating + seller display data). */
function shapeProduct(product) {
  const state = store.getState();
  const seller = state.users.find(u => u.id === product.sellerId);
  const { rating, reviewCount } = ratingFor(product.id);
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    category: product.category,
    price: product.price,
    stock: product.stock,
    image: product.image,
    description: product.description,
    status: product.status,
    featured: !!product.featured,
    sellerId: product.sellerId,
    sellerName: product.sellerName || (seller ? seller.businessName : 'Millo Seller'),
    rating,
    reviewCount,
    createdAt: product.createdAt,
  };
}

function shapeOrder(order, viewer) {
  const isPrivileged = viewer && (viewer.type === 'owner' || viewer.id === order.userId);
  return {
    id: order.id,
    code: order.code,
    items: order.items,
    subtotal: order.subtotal,
    total: order.total,
    currency: order.currency,
    status: order.status,
    paymentStatus: order.paymentStatus,
    demo: !!order.demo,
    createdAt: order.createdAt,
    paidAt: order.paidAt,
    shipping: isPrivileged ? order.shipping : undefined,
    customerName: order.customerName,
    userId: order.userId,
  };
}

function cartLinesFromRequest(items) {
  const state = store.getState();
  if (!Array.isArray(items) || !items.length) throw httpError(400, 'Your cart is empty.');

  const lines = [];
  for (const raw of items) {
    const product = state.products.find(p => p.id === Number(raw.productId));
    if (!product) throw httpError(400, 'One of the items is no longer available.');
    if (product.status !== 'active') throw httpError(400, `"${product.name}" is not currently for sale.`);
    const qty = Math.max(1, Math.min(99, parseInt(raw.qty, 10) || 1));
    if (product.stock < qty) {
      throw httpError(400, `Only ${product.stock} of "${product.name}" left in stock.`);
    }
    lines.push({
      productId: product.id,
      name: product.name,
      price: product.price,
      qty,
      image: product.image,
      sellerId: product.sellerId,
      sellerName: product.sellerName,
    });
  }
  return lines;
}

function finaliseOrderPaid(order) {
  if (order.paymentStatus === 'paid') return order;
  store.mutate(state => {
    const target = state.orders.find(o => o.id === order.id);
    if (!target || target.paymentStatus === 'paid') return;
    target.paymentStatus = 'paid';
    target.status = target.status === 'pending_payment' ? 'processing' : target.status;
    target.paidAt = new Date().toISOString();
    // Decrement stock now that money has actually moved.
    for (const line of target.items) {
      const product = state.products.find(p => p.id === line.productId);
      if (product) product.stock = Math.max(0, product.stock - line.qty);
    }
  });
  return order;
}

function finaliseListingPaid(listingId) {
  store.mutate(state => {
    const product = state.products.find(p => p.id === Number(listingId));
    if (!product) return;
    product.listingPaid = true;
    product.status = 'active';
  });
}

// ══════════════════════════════════════════════════════════════════════════
// Routes
// ══════════════════════════════════════════════════════════════════════════

function registerApi(app, options = {}) {
  const api = express.Router();

  // ── Diagnostics ─────────────────────────────────────────────────────────
  api.get('/health', (_req, res) => {
    res.json({ ok: true, paymentsLive: payments.isLive(), time: new Date().toISOString() });
  });

  api.get('/config', (_req, res) => {
    const meta = store.getState().meta;
    res.json({
      publishableKey: payments.publishableKey(),
      paymentsLive: payments.isLive(),
      listingFeeCents: meta.listingFeeCents,
      commissionRate: meta.commissionRate,
      currency: meta.currency,
      platformName: meta.platformName,
      categories: CATEGORIES,
    });
  });

  // ── Auth ────────────────────────────────────────────────────────────────
  api.post('/auth/register', asyncRoute(async (req, res) => {
    const name = clean(req.body.name, 80);
    const email = clean(req.body.email, 160).toLowerCase();
    const password = String(req.body.password || '');
    const type = req.body.type === 'seller' ? 'seller' : 'customer';
    const businessName = clean(req.body.businessName, 120);

    if (!name) throw httpError(400, 'Please enter your name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, 'Please enter a valid email address.');
    if (password.length < 8) throw httpError(400, 'Password must be at least 8 characters.');
    if (type === 'seller' && !businessName) throw httpError(400, 'Please enter your business name.');

    const existing = store.getState().users.find(u => u.email === email);
    if (existing) throw httpError(409, 'An account with this email already exists.');

    const user = store.mutate(state => {
      const row = {
        id: store.nextId('users'),
        email,
        passwordHash: auth.hashPassword(password),
        name,
        type,
        status: type === 'seller' ? 'pending' : 'active',
        businessName: type === 'seller' ? businessName : '',
        avatarColor: ['#d4af37', '#8b5cf6', '#3b82f6', '#10b981', '#ef4444'][state.users.length % 5],
        createdAt: new Date().toISOString(),
      };
      state.users.push(row);
      return row;
    });

    const token = auth.createSession(user.id);
    auth.setSessionCookie(req, res, token);

    res.status(201).json({ user: auth.publicUser(user) });
  }));

  api.post('/auth/login', asyncRoute(async (req, res) => {
    const email = clean(req.body.email, 160).toLowerCase();
    const password = String(req.body.password || '');
    const user = store.getState().users.find(u => u.email === email);

    // Constant-ish response regardless of which part failed.
    const ok = user && auth.verifyPassword(password, user.passwordHash);
    if (!ok) throw httpError(401, 'Incorrect email or password.');

    const token = auth.createSession(user.id);
    auth.setSessionCookie(req, res, token);
    res.json({ user: auth.publicUser(user) });
  }));

  api.post('/auth/logout', (req, res) => {
    auth.destroySession(req);
    auth.clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  api.get('/auth/me', (req, res) => {
    const user = currentUser(req);
    res.json({ user: auth.publicUser(user) });
  });

  api.patch('/auth/profile', requireAuth, (req, res) => {
    const updates = {};
    if (req.body.name !== undefined) updates.name = clean(req.body.name, 80);
    if (req.body.businessName !== undefined) updates.businessName = clean(req.body.businessName, 120);

    const user = store.mutate(state => {
      const row = state.users.find(u => u.id === req.user.id);
      Object.assign(row, updates);
      return row;
    });
    res.json({ user: auth.publicUser(user) });
  });

  api.post('/auth/password', requireAuth, asyncRoute(async (req, res) => {
    const current = String(req.body.currentPassword || '');
    const next = String(req.body.newPassword || '');
    if (next.length < 8) throw httpError(400, 'New password must be at least 8 characters.');
    if (!auth.verifyPassword(current, req.user.passwordHash)) {
      throw httpError(400, 'Your current password is incorrect.');
    }
    store.mutate(state => {
      const row = state.users.find(u => u.id === req.user.id);
      row.passwordHash = auth.hashPassword(next);
    });
    // Force re-login everywhere else.
    auth.destroyUserSessions(req.user.id);
    const token = auth.createSession(req.user.id);
    auth.setSessionCookie(req, res, token);
    res.json({ ok: true });
  }));

  // ── Products (public) ───────────────────────────────────────────────────
  api.get('/products', (req, res) => {
    const state = store.getState();
    const search = clean(req.query.search, 120).toLowerCase();
    const category = clean(req.query.category, 60);
    const sort = clean(req.query.sort, 30);
    const sellerId = req.query.seller ? Number(req.query.seller) : null;

    let rows = state.products.filter(p => p.status === 'active');

    if (search) {
      rows = rows.filter(p =>
        p.name.toLowerCase().includes(search) ||
        p.description.toLowerCase().includes(search) ||
        (p.sellerName || '').toLowerCase().includes(search)
      );
    }
    if (category && category !== 'all') rows = rows.filter(p => p.category === category);
    if (sellerId) rows = rows.filter(p => p.sellerId === sellerId);

    let shaped = rows.map(shapeProduct);

    switch (sort) {
      case 'price-low': shaped.sort((a, b) => a.price - b.price); break;
      case 'price-high': shaped.sort((a, b) => b.price - a.price); break;
      case 'rating': shaped.sort((a, b) => b.rating - a.rating); break;
      case 'newest': shaped.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)); break;
      default:
        shaped.sort((a, b) => (b.featured === a.featured ? new Date(b.createdAt) - new Date(a.createdAt) : b.featured ? 1 : -1));
    }

    res.json({ products: shaped, count: shaped.length, categories: CATEGORIES });
  });

  api.get('/products/:key', (req, res) => {
    const key = clean(req.params.key, 120);
    const state = store.getState();
    const product = state.products.find(p =>
      String(p.id) === key || p.slug === key
    );
    if (!product || (product.status !== 'active' && product.status !== 'sold_out')) {
      return res.status(404).json({ error: 'Product not found.' });
    }
    const reviews = state.reviews
      .filter(r => r.productId === product.id)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map(r => ({ id: r.id, rating: r.rating, comment: r.comment, userName: r.userName, createdAt: r.createdAt }));

    const related = state.products
      .filter(p => p.status === 'active' && p.category === product.category && p.id !== product.id)
      .slice(0, 4)
      .map(shapeProduct);

    res.json({ product: shapeProduct(product), reviews, related });
  });

  api.post('/products/:id/reviews', requireAuth, (req, res) => {
    const product = store.findById('products', req.params.id);
    if (!product) throw httpError(404, 'Product not found.');
    const rating = Math.round(toNumber(req.body.rating));
    const comment = clean(req.body.comment, 600);
    if (!(rating >= 1 && rating <= 5)) throw httpError(400, 'Please choose a rating between 1 and 5 stars.');
    if (!comment) throw httpError(400, 'Please write a short review.');

    const hasBought = store.getState().orders.some(o =>
      o.userId === req.user.id && o.paymentStatus === 'paid' &&
      o.items.some(i => i.productId === product.id)
    );
    if (!hasBought) throw httpError(403, 'Only verified buyers can review this product.');

    const already = store.getState().reviews.find(r => r.productId === product.id && r.userId === req.user.id);
    if (already) throw httpError(409, 'You have already reviewed this product.');

    const review = store.mutate(state => {
      const row = {
        id: store.nextId('reviews'),
        productId: product.id,
        userId: req.user.id,
        userName: req.user.name,
        rating,
        comment,
        createdAt: new Date().toISOString(),
      };
      state.reviews.push(row);
      return row;
    });

    res.status(201).json({ review });
  });

  // ── Seller: listings ────────────────────────────────────────────────────
  api.get('/seller/products', requireRole('seller', 'owner'), (req, res) => {
    let rows = store.getState().products;
    if (req.user.type === 'seller') rows = rows.filter(p => p.sellerId === req.user.id);
    res.json({ products: rows.map(p => ({ ...shapeProduct(p), listingPaid: !!p.listingPaid })) });
  });

  api.get('/seller/stats', requireRole('seller', 'owner'), (req, res) => {
    const state = store.getState();
    const sellerId = req.user.id;
    const products = req.user.type === 'owner'
      ? state.products
      : state.products.filter(p => p.sellerId === sellerId);

    const productIds = new Set(products.map(p => p.id));
    const orders = state.orders.filter(o =>
      o.paymentStatus === 'paid' && o.items.some(i => productIds.has(i.productId))
    );

    let revenue = 0;
    let units = 0;
    const perProduct = new Map();
    for (const order of orders) {
      for (const line of order.items) {
        if (!productIds.has(line.productId)) continue;
        revenue += line.price * line.qty;
        units += line.qty;
        const current = perProduct.get(line.productId) || { units: 0, revenue: 0 };
        current.units += line.qty;
        current.revenue += line.price * line.qty;
        perProduct.set(line.productId, current);
      }
    }

    const commissionRate = state.meta.commissionRate;
    const commission = money(revenue * (commissionRate / 100));

    const topProducts = [...perProduct.entries()]
      .map(([productId, stats]) => {
        const product = state.products.find(p => p.id === productId);
        return {
          productId,
          name: product ? product.name : 'Removed product',
          image: product ? product.image : '',
          units: stats.units,
          revenue: money(stats.revenue),
        };
      })
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    // 14-day revenue sparkline
    const series = [];
    for (let i = 13; i >= 0; i -= 1) {
      const day = new Date();
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() - i);
      const nextDay = new Date(day.getTime() + 86400000);
      let dayTotal = 0;
      for (const order of orders) {
        const paid = new Date(order.paidAt || order.createdAt);
        if (paid >= day && paid < nextDay) {
          for (const line of order.items) {
            if (productIds.has(line.productId)) dayTotal += line.price * line.qty;
          }
        }
      }
      series.push({ date: day.toISOString().slice(0, 10), revenue: money(dayTotal) });
    }

    res.json({
      productCount: products.length,
      activeCount: products.filter(p => p.status === 'active').length,
      pendingCount: products.filter(p => p.status === 'pending_payment').length,
      lowStock: products.filter(p => p.status === 'active' && p.stock < 20).length,
      orderCount: orders.length,
      unitsSold: units,
      revenue: money(revenue),
      payout: money(revenue - commission),
      commission,
      commissionRate,
      rating: (() => {
        const ids = products.map(p => p.id);
        const reviews = state.reviews.filter(r => ids.includes(r.productId));
        if (!reviews.length) return 0;
        return Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10;
      })(),
      topProducts,
      series,
    });
  });

  api.get('/seller/orders', requireRole('seller', 'owner'), (req, res) => {
    const state = store.getState();
    let orders = state.orders.filter(o => o.paymentStatus === 'paid');
    if (req.user.type === 'seller') {
      orders = orders.filter(o => o.items.some(i => i.sellerId === req.user.id));
    }
    orders = [...orders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ orders: orders.map(o => shapeOrder(o, req.user)) });
  });

  api.post('/seller/products', requireRole('seller'), asyncRoute(async (req, res) => {
    if (req.user.status !== 'approved') {
      throw httpError(403, 'Your seller account is still awaiting approval.');
    }
    const meta = store.getState().meta;
    const name = clean(req.body.name, 120);
    const category = clean(req.body.category, 60);
    const description = clean(req.body.description, 2000);
    const image = clean(req.body.image, 500);
    const price = money(toNumber(req.body.price));
    const stock = parseInt(req.body.stock, 10);

    if (!name) throw httpError(400, 'Please enter a product name.');
    if (!CATEGORIES.includes(category)) throw httpError(400, 'Please choose a valid category.');
    if (!(price > 0)) throw httpError(400, 'Please enter a price greater than zero.');
    if (!(stock > 0)) throw httpError(400, 'Please enter an initial stock quantity.');
    if (!description) throw httpError(400, 'Please add a product description.');

    const listing = store.mutate(state => {
      let slug = slugify(name);
      if (state.products.some(p => p.slug === slug)) slug = `${slug}-${state.products.length + 1}`;
      const row = {
        id: store.nextId('products'),
        slug,
        name,
        category,
        price,
        stock,
        image: image || 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=900&q=80',
        description,
        sellerId: req.user.id,
        sellerName: req.user.businessName || req.user.name,
        status: payments.isLive() ? 'pending_payment' : 'active',
        listingPaid: !payments.isLive(),
        featured: false,
        createdAt: new Date().toISOString(),
      };
      state.products.push(row);
      return row;
    });

    let checkout = null;
    if (payments.isLive()) {
      try {
        checkout = await payments.createListingCheckout({
          req,
          listing: { ...listing, feeCents: meta.listingFeeCents },
          seller: req.user,
        });
        if (checkout.sessionId) {
          pendingCheckouts.set(checkout.sessionId, { kind: 'listing', refId: listing.id });
        }
      } catch (err) {
        // Roll the listing back so the seller is not stuck with an unpaid row.
        store.mutate(state => {
          state.products = state.products.filter(p => p.id !== listing.id);
        });
        throw httpError(502, 'Could not reach Stripe: ' + err.message);
      }
    }

    res.status(201).json({
      product: shapeProduct(listing),
      checkoutUrl: checkout ? checkout.url : null,
      demo: !payments.isLive(),
      listingFeeCents: meta.listingFeeCents,
    });
  }));

  api.patch('/seller/products/:id', requireRole('seller', 'owner'), (req, res) => {
    const product = store.findById('products', req.params.id);
    if (!product) throw httpError(404, 'Product not found.');
    if (req.user.type === 'seller' && product.sellerId !== req.user.id) {
      throw httpError(403, 'You can only edit your own products.');
    }

    const updates = {};
    if (req.body.name !== undefined) updates.name = clean(req.body.name, 120);
    if (req.body.description !== undefined) updates.description = clean(req.body.description, 2000);
    if (req.body.image !== undefined) updates.image = clean(req.body.image, 500);
    if (req.body.price !== undefined) {
      const price = money(toNumber(req.body.price));
      if (!(price > 0)) throw httpError(400, 'Price must be greater than zero.');
      updates.price = price;
    }
    if (req.body.stock !== undefined) {
      const stock = parseInt(req.body.stock, 10);
      if (!(stock >= 0)) throw httpError(400, 'Stock must be zero or more.');
      updates.stock = stock;
    }
    if (req.body.status !== undefined && req.user.type === 'owner') updates.status = clean(req.body.status, 20);

    const updated = store.mutate(state => {
      const row = state.products.find(p => p.id === product.id);
      Object.assign(row, updates);
      return row;
    });
    res.json({ product: shapeProduct(updated) });
  });

  api.delete('/seller/products/:id', requireRole('seller', 'owner'), (req, res) => {
    const product = store.findById('products', req.params.id);
    if (!product) throw httpError(404, 'Product not found.');
    if (req.user.type === 'seller' && product.sellerId !== req.user.id) {
      throw httpError(403, 'You can only delete your own products.');
    }
    store.mutate(state => {
      state.products = state.products.filter(p => p.id !== product.id);
      state.reviews = state.reviews.filter(r => r.productId !== product.id);
    });
    res.json({ ok: true });
  });

  // ── Orders ──────────────────────────────────────────────────────────────
  api.post('/orders/checkout', requireAuth, asyncRoute(async (req, res) => {
    if (req.user.type === 'owner') throw httpError(403, 'Owner accounts cannot place orders.');
    const lines = cartLinesFromRequest(req.body.items);

    const shipping = req.body.shipping || {};
    const required = ['firstName', 'lastName', 'address', 'city', 'postal', 'country'];
    for (const field of required) {
      if (!clean(shipping[field], 120)) throw httpError(400, 'Please complete your shipping address.');
    }

    const subtotal = money(lines.reduce((sum, l) => sum + l.price * l.qty, 0));
    const commission = money(subtotal * (store.getState().meta.commissionRate / 100));

    const order = store.mutate(state => {
      const row = {
        id: store.nextId('orders'),
        code: 'ML-' + crypto.randomInt(100000, 999999),
        userId: req.user.id,
        userEmail: req.user.email,
        customerName: req.user.name,
        items: lines,
        subtotal,
        commission,
        total: subtotal,
        currency: state.meta.currency,
        status: 'pending_payment',
        paymentStatus: 'unpaid',
        demo: !payments.isLive(),
        shipping: {
          firstName: clean(shipping.firstName, 60),
          lastName: clean(shipping.lastName, 60),
          address: clean(shipping.address, 200),
          city: clean(shipping.city, 80),
          region: clean(shipping.region, 80),
          postal: clean(shipping.postal, 30),
          country: clean(shipping.country, 80),
          email: req.user.email,
        },
        createdAt: new Date().toISOString(),
        paidAt: null,
      };
      state.orders.push(row);
      return row;
    });

    if (!payments.isLive()) {
      finaliseOrderPaid(order);
      return res.status(201).json({
        order: shapeOrder(store.findById('orders', order.id), req.user),
        checkoutUrl: null,
        demo: true,
      });
    }

    try {
      const checkout = await payments.createOrderCheckout({ req, order, cartLines: lines });
      if (checkout.sessionId) {
        pendingCheckouts.set(checkout.sessionId, { kind: 'order', refId: order.id });
      }
      res.status(201).json({
        order: shapeOrder(order, req.user),
        checkoutUrl: checkout.url,
        demo: false,
      });
    } catch (err) {
      store.mutate(state => {
        state.orders = state.orders.filter(o => o.id !== order.id);
      });
      throw httpError(502, 'Could not start the payment: ' + err.message);
    }
  }));

  api.get('/orders', requireAuth, (req, res) => {
    const state = store.getState();
    let orders = state.orders;
    if (req.user.type !== 'owner') {
      orders = orders.filter(o => o.userId === req.user.id);
    }
    orders = [...orders].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ orders: orders.map(o => shapeOrder(o, req.user)) });
  });

  api.get('/orders/:id', requireAuth, (req, res) => {
    const order = store.findById('orders', req.params.id);
    if (!order) throw httpError(404, 'Order not found.');
    const privileged = req.user.type === 'owner' ||
      order.userId === req.user.id ||
      order.items.some(i => i.sellerId === req.user.id);
    if (!privileged) throw httpError(403, 'You cannot view this order.');
    res.json({ order: shapeOrder(order, req.user) });
  });

  api.patch('/orders/:id/status', requireAuth, (req, res) => {
    const order = store.findById('orders', req.params.id);
    if (!order) throw httpError(404, 'Order not found.');
    const allowed = ['processing', 'shipped', 'delivered', 'cancelled'];
    const status = clean(req.body.status, 20);
    if (!allowed.includes(status)) throw httpError(400, 'Unknown order status.');

    const owns = req.user.type === 'owner' || order.items.some(i => i.sellerId === req.user.id);
    if (!owns) throw httpError(403, 'You cannot update this order.');

    const updated = store.mutate(state => {
      const row = state.orders.find(o => o.id === order.id);
      row.status = status;
      return row;
    });
    res.json({ order: shapeOrder(updated, req.user) });
  });

  // ── Owner ───────────────────────────────────────────────────────────────
  api.get('/owner/overview', requireRole('owner'), (_req, res) => {
    const state = store.getState();
    const paidOrders = state.orders.filter(o => o.paymentStatus === 'paid');
    const gmv = money(paidOrders.reduce((sum, o) => sum + o.total, 0));
    const commission = money(paidOrders.reduce((sum, o) => sum + (o.commission || 0), 0));
    const sellers = state.users.filter(u => u.type === 'seller');
    const listingsPaid = state.products.filter(p => p.listingPaid).length;

    const series = [];
    for (let i = 13; i >= 0; i -= 1) {
      const day = new Date();
      day.setHours(0, 0, 0, 0);
      day.setDate(day.getDate() - i);
      const nextDay = new Date(day.getTime() + 86400000);
      const dayOrders = paidOrders.filter(o => {
        const paid = new Date(o.paidAt || o.createdAt);
        return paid >= day && paid < nextDay;
      });
      series.push({
        date: day.toISOString().slice(0, 10),
        revenue: money(dayOrders.reduce((sum, o) => sum + o.total, 0)),
        orders: dayOrders.length,
      });
    }

    const categoryCounts = {};
    for (const product of state.products) {
      categoryCounts[product.category] = (categoryCounts[product.category] || 0) + 1;
    }

    const recent = [...state.orders]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 8)
      .map(o => shapeOrder(o, { type: 'owner' }));

    res.json({
      totals: {
        users: state.users.length,
        customers: state.users.filter(u => u.type === 'customer').length,
        sellers: sellers.length,
        pendingSellers: sellers.filter(u => u.status === 'pending').length,
        products: state.products.length,
        activeProducts: state.products.filter(p => p.status === 'active').length,
        orders: state.orders.length,
        paidOrders: paidOrders.length,
        gmv,
        commission,
        listingRevenue: money(listingsPaid * state.meta.listingFeeCents / 100),
        reviews: state.reviews.length,
      },
      series,
      categoryCounts,
      recentOrders: recent,
      settings: state.meta,
    });
  });

  api.get('/owner/users', requireRole('owner'), (req, res) => {
    const type = clean(req.query.type, 20);
    let users = store.getState().users;
    if (type && type !== 'all') users = users.filter(u => u.type === type);
    res.json({
      users: users.map(u => ({ ...auth.publicUser(u), passwordHash: undefined })),
    });
  });

  api.patch('/owner/users/:id', requireRole('owner'), (req, res) => {
    const user = store.findById('users', req.params.id);
    if (!user) throw httpError(404, 'User not found.');
    if (user.type === 'owner') throw httpError(400, 'Owner accounts cannot be modified here.');

    const allowed = ['pending', 'approved', 'rejected', 'suspended', 'active'];
    const status = clean(req.body.status, 20);
    if (!allowed.includes(status)) throw httpError(400, 'Unknown user status.');

    const updated = store.mutate(state => {
      const row = state.users.find(u => u.id === user.id);
      row.status = status;
      return row;
    });
    res.json({ user: auth.publicUser(updated) });
  });

  api.get('/owner/products', requireRole('owner'), (_req, res) => {
    const rows = [...store.getState().products]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({
      products: rows.map(p => ({ ...shapeProduct(p), listingPaid: !!p.listingPaid })),
    });
  });

  api.patch('/owner/products/:id', requireRole('owner'), (req, res) => {
    const product = store.findById('products', req.params.id);
    if (!product) throw httpError(404, 'Product not found.');
    const allowed = ['active', 'hidden', 'removed', 'pending_payment'];
    const status = clean(req.body.status, 20);
    if (!allowed.includes(status)) throw httpError(400, 'Unknown product status.');
    const updated = store.mutate(state => {
      const row = state.products.find(p => p.id === product.id);
      row.status = status;
      return row;
    });
    res.json({ product: shapeProduct(updated) });
  });

  api.patch('/owner/settings', requireRole('owner'), (req, res) => {
    const updates = {};
    if (req.body.platformName !== undefined) updates.platformName = clean(req.body.platformName, 80);
    if (req.body.listingFeeCents !== undefined) {
      const cents = Math.round(toNumber(req.body.listingFeeCents));
      if (!(cents >= 0)) throw httpError(400, 'Listing fee must be zero or more.');
      updates.listingFeeCents = cents;
    }
    if (req.body.commissionRate !== undefined) {
      const rate = toNumber(req.body.commissionRate);
      if (!(rate >= 0 && rate <= 50)) throw httpError(400, 'Commission must be between 0 and 50%.');
      updates.commissionRate = money(rate);
    }
    if (req.body.currency !== undefined) updates.currency = clean(req.body.currency, 6).toUpperCase();

    const settings = store.mutate(state => {
      Object.assign(state.meta, updates);
      return state.meta;
    });
    res.json({ settings });
  });

  api.get('/owner/orders', requireRole('owner'), (_req, res) => {
    const orders = [...store.getState().orders]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ orders: orders.map(o => shapeOrder(o, { type: 'owner' })) });
  });

  // ── Payment polling ─────────────────────────────────────────────────────
  api.get('/payment-status/:sessionId', (req, res) => {
    const sessionId = clean(req.params.sessionId, 200);
    const pending = pendingCheckouts.get(sessionId);

    if (pending) {
      if (pending.kind === 'order') {
        const order = store.findById('orders', pending.refId);
        if (order && order.paymentStatus === 'paid') {
          return res.json({ status: 'confirmed', kind: 'order', orderId: order.id });
        }
      } else if (pending.kind === 'listing') {
        const product = store.findById('products', pending.refId);
        if (product && product.listingPaid) {
          return res.json({ status: 'confirmed', kind: 'listing', productId: product.id });
        }
      }
      return res.json({ status: 'pending', kind: pending.kind });
    }

    res.json({ status: 'unknown' });
  });

  // Small utility the frontend uses to render money consistently.
  api.get('/currencies', (_req, res) => res.json({ currencies: ['CAD', 'USD'] }));

  app.use('/api', api);

  if (!options.skipWebhook) registerWebhook(app);
}

/**
 * Stripe webhook. MUST be mounted before express.json() so the raw body is
 * available for signature verification — see server.js.
 */
function registerWebhook(app) {
  app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
    let event;
    try {
      event = payments.constructEvent(req.body, req.headers['stripe-signature']);
    } catch (err) {
      return res.status(400).send(`Webhook Error: ${err.message}`);
    }
    if (!event) return res.status(200).json({ received: true, ignored: 'payments not configured' });

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const meta = session.metadata || {};
      const pending = pendingCheckouts.get(session.id);

      if (meta.kind === 'listing' || pending?.kind === 'listing') {
        finaliseListingPaid(meta.listingId || pending?.refId);
      } else if (meta.kind === 'order' || pending?.kind === 'order') {
        const orderId = meta.orderId || pending?.refId;
        const order = store.findById('orders', orderId);
        if (order) finaliseOrderPaid(order);
      }
      pendingCheckouts.delete(session.id);
    }

    if (event.type === 'checkout.session.expired') {
      const session = event.data.object;
      const pending = pendingCheckouts.get(session.id);
      if (pending?.kind === 'order') {
        store.mutate(state => {
          state.orders = state.orders.filter(o => !(o.id === pending.refId && o.paymentStatus === 'unpaid'));
        });
      }
      pendingCheckouts.delete(session.id);
    }

    res.json({ received: true });
  });
}

module.exports = { registerApi, registerWebhook, pendingCheckouts, CATEGORIES };
