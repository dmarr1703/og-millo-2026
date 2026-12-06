/**
 * Millo — password hashing and session handling
 * ─────────────────────────────────────────────────────────────
 * Passwords: scrypt with a per-user random salt.
 * Sessions: opaque random tokens kept server-side, delivered as
 *           HttpOnly cookies so JS on the page can never read them.
 */

'use strict';

const crypto = require('crypto');

const SESSION_COOKIE = 'millo_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const KEY_LEN = 64;

// token → { userId, expiresAt }
const sessions = new Map();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, KEY_LEN).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  let actual;
  try {
    actual = crypto.scryptSync(String(password), salt, KEY_LEN);
  } catch (_) {
    return false;
  }
  const expected = Buffer.from(expectedHex, 'hex');
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { userId, expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function getSession(req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return { token, ...session };
}

function destroySession(req) {
  const token = readCookie(req, SESSION_COOKIE);
  if (token) sessions.delete(token);
}

function destroyUserSessions(userId) {
  for (const [token, session] of sessions) {
    if (session.userId === userId) sessions.delete(token);
  }
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  const item = header
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(name + '='));
  return item ? decodeURIComponent(item.slice(name.length + 1)) : '';
}

function cookieOptions(req) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_MS,
  };
}

function setSessionCookie(req, res, token) {
  res.cookie(SESSION_COOKIE, token, cookieOptions(req));
}

function clearSessionCookie(req, res) {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    sameSite: 'lax',
    path: '/',
  });
}

/** Strip secrets before sending a user object to the client. */
function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    type: user.type,
    status: user.status,
    businessName: user.businessName || '',
    createdAt: user.createdAt,
    avatarColor: user.avatarColor || '#d4af37',
  };
}

module.exports = {
  SESSION_COOKIE,
  hashPassword,
  verifyPassword,
  createSession,
  getSession,
  destroySession,
  destroyUserSessions,
  setSessionCookie,
  clearSessionCookie,
  publicUser,
  readCookie,
};
