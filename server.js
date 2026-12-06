/**
 * Millo — Marketplace server
 * ─────────────────────────────────────────────────────────────
 * Express app that serves the storefront and mounts the JSON API.
 *
 *   GET  /                  → the marketplace SPA
 *   /api/*                  → accounts, catalogue, orders, owner tools
 *   POST /webhook           → Stripe webhook
 *
 * Data lives in data/db.json and is seeded on first boot, so the
 * marketplace is populated and demo accounts work immediately.
 */

'use strict';

require('dotenv').config();

const express = require('express');
const path = require('path');
const compression = require('compression');

const store = require('./lib/store');
const { seed } = require('./lib/seed');
const payments = require('./lib/payments');
const { registerApi } = require('./lib/api');

const app = express();
const PORT = process.env.PORT || 3000;
app.set('trust proxy', 1);
app.disable('x-powered-by');

// ── Initialise the database (seeds on first run) ───────────────────────────
store.load(seed);

// ── Middleware ─────────────────────────────────────────────────────────────
app.use(compression());

// Basic security headers (no extra deps).
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Stripe webhook MUST be mounted before express.json() so it gets the raw
// body needed for signature verification. registerApi() mounts it with its
// own express.raw() parser; we register the route here, ahead of JSON parsing.
require('./lib/api').registerWebhook(app);

app.use(express.json({ limit: '1mb' }));

// ── API routes ─────────────────────────────────────────────────────────────
registerApi(app, { skipWebhook: true });

// ── Static assets ──────────────────────────────────────────────────────────
const PUBLIC_DIR = path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR, { maxAge: '1h', extensions: ['html'] }));

// ── SPA fallback for client-side routes ────────────────────────────────────
app.get('/{*splat}', (req, res, next) => {
  // Let unmatched API calls fall through to a JSON 404.
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ── Error handling ─────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('Request failed:', err);
  res.status(status).json({ error: err.message || 'Something went wrong.' });
});

// ── Start ──────────────────────────────────────────────────────────────────
if (require.main === module) {
  const server = app.listen(PORT, '0.0.0.0', () => {
    const st = store.getState();
    console.log('\n✨  Millo marketplace is running');
    console.log(`    URL     : http://localhost:${PORT}`);
    console.log(`    Products: ${st.products.length}   Users: ${st.users.length}   Orders: ${st.orders.length}`);
    console.log(`    Stripe  : ${payments.isLive() ? 'live ✅' : 'demo mode (no keys set)'}`);
    console.log(`    Data    : ${store.DB_FILE}\n`);
  });

  const shutdown = async (signal) => {
    console.log(`\n${signal} received — flushing data…`);
    await store.flush();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = app;
