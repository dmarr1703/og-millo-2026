# Millo — Marketplace

A **fully working marketplace**, not a mockup. Real accounts with hashed passwords, a persistent database, a real cart → order pipeline, product reviews from verified buyers, seller and admin dashboards, and Stripe payments that fall back to a labelled demo mode when no keys are present.

```
Shop → Product → Cart → Shipping → Payment → Order tracking
Sell → Listing fee (Stripe) → Live product → Sales analytics
Admin → Approve sellers → Moderate listings → Platform metrics
```

## Quick start

```bash
npm install
npm start           # http://localhost:3000
```

On first boot `data/db.json` is created and **seeded** with 2 approved sellers, 12 products, reviews and a few orders — so the store is populated and the demo logins work immediately.

```bash
npm run reset       # delete the database and reseed on next start
```

## Demo accounts

| Role            | Email                | Password     |
| --------------- | -------------------- | ------------ |
| Customer        | `customer@demo.com`  | `password123`|
| Seller (approved) | `seller@demo.com`  | `seller123`  |
| Seller (pending)  | `pending@demo.com` | `pending123` |
| Owner / admin   | `owner@millo.com`    | `owner123`   |

New customer and seller sign-ups work too — sellers land on a "pending approval" screen until an admin approves them in **Admin → Sellers**.

## Payments

Out of the box there are **no Stripe keys**, so the app runs in **demo mode**: orders and listing fees are simulated, but stock decrements, statuses, receipts and dashboards are all real. The UI states clearly when demo mode is active.

Drop in keys to go live:

```bash
cp .env.example .env
# then set STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET
```

With keys present:
- **Listing fee** — sellers pay the configured fee (default $25 CAD) through Stripe Checkout; the product goes live when the webhook confirms payment.
- **Orders** — customers pay through Stripe Checkout; stock is decremented on confirmation.

Point a Stripe webhook at `POST /webhook` (event: `checkout.session.completed`). The webhook route is mounted **before** the JSON body parser so signatures verify correctly.

## How it's built

```
server.js            Express app: middleware, static hosting, SPA fallback
lib/store.js         Atomic JSON persistence (data/db.json) with serialised writes
lib/auth.js          scrypt password hashing + HttpOnly server-side sessions
lib/seed.js          First-run demo data
lib/payments.js      Stripe wrapper + demo fallback
lib/api.js           The whole REST API (auth, catalogue, orders, reviews, owner)
public/index.html    Single-page shell
public/styles.css    Design system
public/app.js        Frontend app — no framework, no build step
```

### API surface

| Method | Path | Purpose |
| ------ | ---- | ------- |
| `GET`  | `/api/products` | List/filter/sort catalogue |
| `GET`  | `/api/products/:idOrSlug` | Product + reviews + related |
| `POST` | `/api/products/:id/reviews` | Review (verified buyers only) |
| `POST` | `/api/auth/register` \| `/login` \| `/logout` | Accounts |
| `POST` | `/api/orders/checkout` | Create order (Stripe or demo) |
| `GET`  | `/api/orders` | Customer's orders |
| `PATCH`| `/api/orders/:id/status` | Seller/admin fulfilment |
| `GET`  | `/api/seller/stats` \| `/products` \| `/orders` | Seller dashboard |
| `POST` | `/api/seller/products` | Create listing (charges fee) |
| `GET`  | `/api/owner/overview` \| `/users` \| `/products` \| `/orders` | Admin |
| `PATCH`| `/api/owner/users/:id` | Approve / reject sellers |
| `PATCH`| `/api/owner/settings` | Fees, commission, branding |

### Security

- Passwords hashed with **scrypt** + per-user salt; never returned to the client.
- Sessions are opaque 256-bit tokens in **HttpOnly** cookies, stored server-side with TTL.
- Every protected route re-checks the session and role server-side (`requireAuth`, `requireRole`).
- Reviews are restricted to **verified buyers**; sellers can only edit/delete their own products.
- Security headers set on every response; atomic DB writes prevent corruption.
- `data/db.json` and `.env` are git-ignored.

## Deployment

This is a Node server, so **GitHub Pages no longer applies** — the included workflow now just validates the code on push. Deploy `npm start` to any Node host (Render, Railway, Fly.io, a VPS). Set the environment variables from `.env.example` (at minimum change `OWNER_EMAIL` / `OWNER_PASSWORD`).

For production traffic, swap `lib/store.js` for Postgres/Redis — the rest of the app only talks to its small `mutate` / `findById` / `nextId` surface.

## Data model

`users`, `products`, `orders`, `reviews`, plus a `meta` block (listing fee, commission rate, currency, platform name — all editable from the admin Settings panel).
