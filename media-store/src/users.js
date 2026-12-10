'use strict';
// Team management (admin only): list, add, change role/name, reset password, deactivate.
// Users are never deleted, only deactivated, so "uploaded by" stays correct on old files.
const express = require('express');
const db = require('./db');
const { hashPassword, requireRole, ROLES } = require('./auth');
const { httpErr, ah, iso } = require('./util');

const router = express.Router();
router.use(requireRole('admin'));

const USERNAME = /^[A-Za-z0-9._-]{3,64}$/;
const dto = u => ({
  id: u.id, username: u.username, displayName: u.display_name || '', role: u.role, active: !!u.active,
  lastLogin: iso(u.last_login), createdAt: iso(u.created_at), files: Number(u.files || 0), bytes: Number(u.bytes || 0),
});
const LIST = `SELECT u.*, (SELECT COUNT(*) FROM files f WHERE f.uploaded_by=u.id AND f.deleted_at IS NULL) AS files,
  (SELECT COALESCE(SUM(size),0) FROM files f WHERE f.uploaded_by=u.id AND f.deleted_at IS NULL) AS bytes FROM users u`;

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10) throw httpErr(400, 'Password must be at least 10 characters');
}
async function activeAdmins(exceptId) {
  const r = await db.one("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND id<>?", [exceptId]);
  return Number(r.n);
}

router.get('/', ah(async (req, res) => {
  res.json((await db.query(`${LIST} ORDER BY u.active DESC, u.role, u.username`)).map(dto));
}));

router.post('/', express.json(), ah(async (req, res) => {
  const { username, displayName, role, password } = req.body || {};
  if (!USERNAME.test(String(username || ''))) throw httpErr(400, 'Username: 3-64 letters, digits, dot, dash or underscore');
  if (!ROLES.includes(role)) throw httpErr(400, 'Choose a role: admin, editor or viewer');
  checkPassword(password);
  const r = await db.query('INSERT INTO users(username, display_name, role, password_hash) VALUES(?,?,?,?)',
    [username, String(displayName || '').trim().slice(0, 100) || null, role, await hashPassword(password)])
    .catch(e => { if (e.code === 'ER_DUP_ENTRY') throw httpErr(409, 'That username is already taken'); throw e; });
  res.status(201).json(dto(await db.one(`${LIST} WHERE u.id=?`, [r.insertId])));
}));

router.patch('/:id', express.json(), ah(async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.one('SELECT * FROM users WHERE id=?', [id]);
  if (!u) throw httpErr(404, 'User not found');
  const b = req.body || {};
  const sets = [];
  const params = [];
  if (b.displayName !== undefined) { sets.push('display_name=?'); params.push(String(b.displayName).trim().slice(0, 100) || null); }
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) throw httpErr(400, 'Invalid role');
    if (u.role === 'admin' && b.role !== 'admin' && !(await activeAdmins(id))) throw httpErr(400, 'There must always be at least one admin');
    sets.push('role=?'); params.push(b.role);
  }
  if (b.active !== undefined) {
    if (!b.active && id === req.user.id) throw httpErr(400, 'You cannot deactivate yourself');
    if (!b.active && u.role === 'admin' && !(await activeAdmins(id))) throw httpErr(400, 'There must always be at least one admin');
    sets.push('active=?'); params.push(b.active ? 1 : 0);
  }
  if (b.password !== undefined) { checkPassword(b.password); sets.push('password_hash=?'); params.push(await hashPassword(b.password)); }
  if (!sets.length) throw httpErr(400, 'Nothing to change');
  await db.query(`UPDATE users SET ${sets.join(', ')} WHERE id=?`, [...params, id]);
  // Role change, deactivation or new password: log that person out everywhere (except yourself).
  if ((b.active === false || b.password !== undefined || b.role !== undefined) && id !== req.user.id) {
    await db.query('DELETE FROM sessions WHERE user_id=?', [id]);
  }
  res.json(dto(await db.one(`${LIST} WHERE u.id=?`, [id])));
}));

// Delete a user. Only allowed when they never uploaded anything (so "uploaded by" history stays correct);
// otherwise deactivate them instead.
router.delete('/:id', ah(async (req, res) => {
  const id = Number(req.params.id);
  const u = await db.one('SELECT * FROM users WHERE id=?', [id]);
  if (!u) throw httpErr(404, 'User not found');
  if (id === req.user.id) throw httpErr(400, 'You cannot delete yourself');
  if (u.role === 'admin' && !(await activeAdmins(id))) throw httpErr(400, 'There must always be at least one admin');
  const n = await db.one('SELECT COUNT(*) AS n FROM files WHERE uploaded_by=?', [id]);
  if (Number(n.n)) throw httpErr(409, `${u.username} has uploaded ${n.n} file(s). Deactivate them instead, so the files keep their "uploaded by" name.`);
  await db.query('DELETE FROM uploads WHERE user_id=?', [id]);
  await db.query('DELETE FROM users WHERE id=?', [id]); // sessions are removed automatically
  res.json({ ok: true });
}));

module.exports = router;
