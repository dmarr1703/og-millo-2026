/**
 * Millo — payments
 * ─────────────────────────────────────────────────────────────
 * Wraps Stripe when keys are configured and falls back to a
 * clearly-labelled demo flow when they are not, so the marketplace
 * is fully usable out of the box and becomes real the moment you
 * drop in live/test keys.
 */

'use strict';

let stripe = null;
const secretKey = process.env.STRIPE_SECRET_KEY || '';

if (secretKey && /^sk_(test|live)_/.test(secretKey)) {
  try {
    stripe = require('stripe')(secretKey);
  } catch (err) {
    console.error('⚠️  Stripe SDK failed to initialise:', err.message);
    stripe = null;
  }
}

const isLive = () => !!stripe;

function publishableKey() {
  const key = process.env.STRIPE_PUBLISHABLE_KEY || '';
  return isLive() && key ? key : '';
}

function publicOrigin(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  return `${proto}://${req.get('host')}`;
}

/**
 * Listing fee checkout for a seller's pending product.
 * Returns { url, sessionId, demo } — when demo, url is null and the
 * caller should activate the listing locally.
 */
async function createListingCheckout({ req, listing, seller }) {
  if (!isLive()) return { url: null, sessionId: null, demo: true };

  const origin = publicOrigin(req);
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    customer_email: seller.email || undefined,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: (process.env.MILLO_CURRENCY || 'cad').toLowerCase(),
        unit_amount: listing.feeCents,
        product_data: {
          name: 'Millo Product Listing Fee',
          description: `One-time listing fee for "${listing.name}"`,
          images: listing.image ? [listing.image] : [],
        },
      },
    }],
    success_url: `${origin}/listing-success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/?listing=cancelled`,
    metadata: { kind: 'listing', listingId: String(listing.id) },
  });

  return { url: session.url, sessionId: session.id, demo: false };
}

/** Customer order checkout for the current cart. */
async function createOrderCheckout({ req, order, cartLines }) {
  if (!isLive()) return { url: null, sessionId: null, demo: true };

  const origin = publicOrigin(req);
  const currency = (order.currency || 'CAD').toLowerCase();

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    customer_email: order.shipping?.email || order.userEmail || undefined,
    line_items: cartLines.map(line => ({
      quantity: line.qty,
      price_data: {
        currency,
        unit_amount: Math.round(line.price * 100),
        product_data: {
          name: line.name,
          images: line.image ? [line.image] : [],
        },
      },
    })),
    success_url: `${origin}/order-success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/?order=cancelled`,
    metadata: { kind: 'order', orderId: String(order.id), code: order.code },
  });

  return { url: session.url, sessionId: session.id, demo: false };
}

function constructEvent(rawBody, signature) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!isLive()) return null;
  if (!secret) {
    // No signing secret: parse directly. Only safe for local manual testing.
    console.warn('⚠️  STRIPE_WEBHOOK_SECRET not set — webhook signature not verified.');
    return JSON.parse(rawBody.toString());
  }
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}

module.exports = {
  isLive,
  publishableKey,
  publicOrigin,
  createListingCheckout,
  createOrderCheckout,
  constructEvent,
  get stripe() { return stripe; },
};
