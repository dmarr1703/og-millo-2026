/**
 * Millo — first-run seed data
 * ─────────────────────────────────────────────────────────────
 * Runs once, the first time data/db.json is created, so the
 * marketplace is immediately populated and demo logins work.
 */

'use strict';

const { hashPassword } = require('./auth');

const IMG = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=80`;

function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'product';
}

const SELLERS = [
  {
    email: 'seller@demo.com',
    password: 'seller123',
    name: 'Demo Seller',
    businessName: 'Aurum Audio Co.',
    type: 'seller',
    status: 'approved',
    avatarColor: '#d4af37',
  },
  {
    email: 'nova@demo.com',
    password: 'nova123',
    name: 'Nova Studio',
    businessName: 'Nova Studio',
    type: 'seller',
    status: 'approved',
    avatarColor: '#8b5cf6',
  },
  {
    email: 'pending@demo.com',
    password: 'pending123',
    name: 'Pending Seller',
    businessName: 'Pending Business Co.',
    type: 'seller',
    status: 'pending',
    avatarColor: '#f59e0b',
  },
];

const CUSTOMERS = [
  {
    email: 'customer@demo.com',
    password: 'password123',
    name: 'Demo Customer',
    type: 'customer',
    status: 'active',
    avatarColor: '#3b82f6',
  },
];

const CATALOG = [
  {
    name: 'Aurum Studio Wireless Headphones',
    category: 'Electronics',
    price: 189.0,
    stock: 42,
    seller: 'seller@demo.com',
    featured: true,
    image: IMG('photo-1505740420928-5e560c06d30e'),
    description:
      'Reference-grade over-ear headphones with hybrid active noise cancellation, 40-hour battery life and a machined aluminium headband. Ships with a hard travel case and USB-C fast charging.',
  },
  {
    name: 'Aurum Air Earbuds',
    category: 'Electronics',
    price: 89.0,
    stock: 120,
    seller: 'seller@demo.com',
    featured: true,
    image: IMG('photo-1590658268037-6bf12165a8df'),
    description:
      'Featherweight true-wireless earbuds with adaptive EQ, IPX5 sweat resistance and a pocketable charging case that delivers 32 hours of total playback.',
  },
  {
    name: 'Nova Chrono Automatic Watch',
    category: 'Accessories',
    price: 349.0,
    stock: 18,
    seller: 'nova@demo.com',
    featured: true,
    image: IMG('photo-1523275335684-37898b6baf30'),
    description:
      'A 39mm automatic chronograph with sapphire crystal, exhibition caseback and a hand-finished Italian leather strap. Water resistant to 100m.',
  },
  {
    name: 'Nova Everyday Backpack',
    category: 'Accessories',
    price: 128.0,
    stock: 64,
    seller: 'nova@demo.com',
    image: IMG('photo-1553062407-98eeb64c6a62'),
    description:
      'Weatherproof 22L commuter backpack with a padded 16" laptop sleeve, quick-access top pocket and hidden anti-theft compartment.',
  },
  {
    name: 'Nova Runner Sneakers',
    category: 'Fashion',
    price: 145.0,
    stock: 77,
    seller: 'nova@demo.com',
    featured: true,
    image: IMG('photo-1542291026-7eec264c27ff'),
    description:
      'Responsive daily trainers built on a nitrogen-infused foam midsole with a recycled knit upper. Light enough for tempo days, cushioned enough for recovery runs.',
  },
  {
    name: 'Millo Ceramic Pour-Over Set',
    category: 'Home & Garden',
    price: 74.0,
    stock: 33,
    seller: 'seller@demo.com',
    image: IMG('photo-1495474472287-4d71bcdd2085'),
    description:
      'Hand-thrown stoneware dripper paired with a 600ml borosilicate carafe. Includes 100 unbleached filters and a brewing guide from our test kitchen.',
  },
  {
    name: 'Aurum Mechanical Keyboard',
    category: 'Electronics',
    price: 159.0,
    stock: 25,
    seller: 'seller@demo.com',
    image: IMG('photo-1587829741301-dc798b83add3'),
    description:
      '75% hot-swappable mechanical keyboard with gasket mounting, PBT keycaps and per-key RGB. Wired and 2.4GHz wireless with 90 hours of battery.',
  },
  {
    name: 'Nova Polarized Sunglasses',
    category: 'Accessories',
    price: 96.0,
    stock: 51,
    seller: 'nova@demo.com',
    image: IMG('photo-1511499767150-a48a237f0083'),
    description:
      'Hand-polished acetate frames with polarized CR-39 lenses and 100% UV400 protection. Comes with a vegan leather case and microfibre cloth.',
  },
  {
    name: 'Millo Linen Throw Blanket',
    category: 'Home & Garden',
    price: 84.0,
    stock: 40,
    seller: 'seller@demo.com',
    image: IMG('photo-1522771739844-6a9f6d5f14af'),
    description:
      'Stonewashed European flax linen throw, generously sized at 130x180cm. Gets softer with every wash and is OEKO-TEX certified.',
  },
  {
    name: 'Nova Studio Desk Lamp',
    category: 'Home & Garden',
    price: 119.0,
    stock: 22,
    seller: 'nova@demo.com',
    image: IMG('photo-1507473885765-e6ed057f782c'),
    description:
      'Dimmable LED task lamp with a weighted cast-iron base, adjustable colour temperature from 2700K to 5000K and a built-in USB-C charging port.',
  },
  {
    name: 'Aurum Trail Water Bottle',
    category: 'Sports & Outdoors',
    price: 39.0,
    stock: 150,
    seller: 'seller@demo.com',
    image: IMG('photo-1602143407151-7111542de6e8'),
    description:
      'Double-wall vacuum insulated 750ml bottle that keeps drinks cold for 24 hours. Powder-coated grip finish with a leak-proof chug cap.',
  },
  {
    name: 'Nova Yoga Mat',
    category: 'Sports & Outdoors',
    price: 68.0,
    stock: 58,
    seller: 'nova@demo.com',
    image: IMG('photo-1592432678016-e910b452f9a2'),
    description:
      '5mm natural rubber mat with a moisture-wicking top layer and alignment guides. Non-slip even during hot yoga, with a carry strap included.',
  },
];

const REVIEW_TEMPLATES = [
  { rating: 5, comment: 'Exactly as described. Shipping was fast and the packaging was beautiful.' },
  { rating: 5, comment: 'Genuinely impressed with the build quality — feels far more expensive than it was.' },
  { rating: 4, comment: 'Great product overall, only wish it came in one more colour.' },
  { rating: 5, comment: 'Second one I have bought. Solid seller, would order again.' },
  { rating: 4, comment: 'Works perfectly. Took a couple of days longer to arrive than expected.' },
];

function seed(state) {
  const now = Date.now();
  let userId = 0;
  let productId = 0;
  let reviewId = 0;

  const addUser = (data, overrides = {}) => {
    userId += 1;
    const user = {
      id: userId,
      email: data.email.toLowerCase(),
      passwordHash: hashPassword(data.password),
      name: data.name,
      type: data.type,
      status: data.status || 'active',
      businessName: data.businessName || '',
      avatarColor: data.avatarColor || '#d4af37',
      createdAt: new Date(now - (30 - userId) * 86400000).toISOString(),
      ...overrides,
    };
    state.users.push(user);
    return user;
  };

  const ownerEmail = (process.env.OWNER_EMAIL || 'owner@millo.com').trim().toLowerCase();
  const ownerPassword = process.env.OWNER_PASSWORD || 'owner123';
  addUser({
    email: ownerEmail,
    password: ownerPassword,
    name: 'Platform Owner',
    type: 'owner',
    status: 'active',
    avatarColor: '#d4af37',
  });

  const sellers = SELLERS.map(s => addUser(s));
  CUSTOMERS.forEach(c => addUser(c));

  const sellerByEmail = new Map(sellers.map(s => [s.email, s]));

  const customer = state.users.find(u => u.email === 'customer@demo.com');

  CATALOG.forEach((item, index) => {
    productId += 1;
    const seller = sellerByEmail.get(item.seller);
    const product = {
      id: productId,
      slug: slugify(item.name),
      name: item.name,
      category: item.category,
      price: item.price,
      stock: item.stock,
      image: item.image,
      description: item.description,
      sellerId: seller.id,
      sellerName: seller.businessName,
      status: 'active',
      listingPaid: true,
      featured: !!item.featured,
      createdAt: new Date(now - (20 - index) * 86400000).toISOString(),
    };
    state.products.push(product);

    const reviewCount = (index % 3) + 2;
    for (let i = 0; i < reviewCount; i += 1) {
      const template = REVIEW_TEMPLATES[(index + i) % REVIEW_TEMPLATES.length];
      reviewId += 1;
      state.reviews.push({
        id: reviewId,
        productId: product.id,
        userId: customer.id,
        userName: customer.name,
        rating: template.rating,
        comment: template.comment,
        createdAt: new Date(now - (index + i + 1) * 43200000).toISOString(),
      });
    }
  });

  // A couple of completed demo orders so dashboards have data on day one.
  const headphones = state.products[0];
  const watch = state.products[2];
  const orderSeed = [
    { product: headphones, qty: 1, daysAgo: 6, status: 'delivered' },
    { product: watch, qty: 1, daysAgo: 3, status: 'shipped' },
    { product: headphones, qty: 2, daysAgo: 1, status: 'processing' },
  ];

  orderSeed.forEach((entry, i) => {
    const subtotal = entry.product.price * entry.qty;
    const commission = Math.round(subtotal * (state.meta.commissionRate / 100) * 100) / 100;
    state.orders.push({
      id: i + 1,
      code: 'ML-' + String(100000 + i * 137).slice(0, 6),
      userId: customer.id,
      userEmail: customer.email,
      customerName: customer.name,
      items: [{
        productId: entry.product.id,
        name: entry.product.name,
        price: entry.product.price,
        qty: entry.qty,
        image: entry.product.image,
        sellerId: entry.product.sellerId,
        sellerName: entry.product.sellerName,
      }],
      subtotal,
      commission,
      total: subtotal,
      currency: 'CAD',
      status: entry.status,
      paymentStatus: 'paid',
      demo: true,
      shipping: {
        firstName: 'Demo',
        lastName: 'Customer',
        address: '123 Demo Street',
        city: 'Toronto',
        region: 'ON',
        postal: 'M5V 1A1',
        country: 'Canada',
        email: customer.email,
      },
      createdAt: new Date(now - entry.daysAgo * 86400000).toISOString(),
      paidAt: new Date(now - entry.daysAgo * 86400000).toISOString(),
    });
  });
}

module.exports = { seed, slugify };
