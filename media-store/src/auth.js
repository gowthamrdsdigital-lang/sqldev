'use strict';
const crypto = require('crypto');
const { promisify } = require('util');
const db = require('./db');
const cfg = require('./config');
const { sha256 } = require('./util');

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'sid';

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
async function verifyPassword(pw, stored) {
  try {
    const [algo, s, h] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const calc = await scrypt(pw, Buffer.from(s, 'hex'), 64);
    return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
  } catch { return false; }
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
  }
  return out;
}

async function createSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const maxAge = cfg.sessionDays * 86400;
  await db.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)',
    [sha256(token), userId, new Date(Date.now() + maxAge * 1000)]);
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`);
}

async function destroySession(req, res) {
  const t = parseCookies(req.headers.cookie)[COOKIE];
  if (t) await db.query('DELETE FROM sessions WHERE token_hash=?', [sha256(t)]);
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}

// Attaches req.user if the session cookie is valid.
async function attachUser(req, res, next) {
  try {
    const t = parseCookies(req.headers.cookie)[COOKIE];
    if (t) {
      const row = await db.one(
        `SELECT u.id, u.username, u.role, COALESCE(u.display_name, u.username) AS name
         FROM sessions s JOIN users u ON u.id=s.user_id
         WHERE s.token_hash=? AND s.expires_at > UTC_TIMESTAMP() AND u.active=1`,
        [sha256(t)]);
      if (row) req.user = row;
    }
    next();
  } catch (e) { next(e); }
}

function requireUser(req, res, next) {
  if (req.user) return next();
  res.status(401).json({ error: 'Please log in' });
}

// Roles: viewer (view + download) < editor (+ upload, rename, move, trash) < admin (+ users, delete forever, backup)
const RANK = { viewer: 1, editor: 2, admin: 3 };
const ROLES = Object.keys(RANK);
const can = (user, role) => !!user && (RANK[user.role] || 0) >= RANK[role];
const requireRole = role => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  if (can(req.user, role)) return next();
  res.status(403).json({ error: `Your role (${req.user.role}) cannot do this. Ask an admin.` });
};

// Browsers cannot send this header cross-site without a CORS pre-flight we never allow,
// so together with SameSite=Strict cookies it blocks CSRF.
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') === 'fetch') return next();
  res.status(403).json({ error: 'Missing X-Requested-With header' });
}

// Simple in-memory login throttle: 5 failures per IP per 15 minutes.
const attempts = new Map();
function loginAllowed(ip) {
  const a = attempts.get(ip);
  if (!a || a.until < Date.now()) return true;
  return a.count < 5;
}
function loginFailed(ip) {
  const a = attempts.get(ip);
  if (!a || a.until < Date.now()) attempts.set(ip, { count: 1, until: Date.now() + 15 * 60 * 1000 });
  else a.count++;
}
function loginSucceeded(ip) { attempts.delete(ip); }

module.exports = {
  hashPassword, verifyPassword, createSession, destroySession, attachUser, requireUser, requireRole, can, ROLES, csrfGuard,
  loginAllowed, loginFailed, loginSucceeded,
};
