'use strict';
// Files, folders, trash, bulk actions, ZIP downloads, streaming, thumbnails.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const archiver = require('archiver');
const db = require('./db');
const cfg = require('./config');
const { requireRole } = require('./auth');
const transcode = require('./transcode');
const { KINDS, INLINE_EXTS, safeName, httpErr, fileDto, ah } = require('./util');

const api = express.Router();
const media = express.Router();
const editor = requireRole('editor');
const admin = requireRole('admin');

const absMedia = f => path.join(cfg.mediaDir, f.storage_path);
const absThumb = id => path.join(cfg.thumbDir, `${id}.jpg`);
const FILE_SELECT = `SELECT f.*, COALESCE(u.display_name, u.username) AS uploader_name
                     FROM files f LEFT JOIN users u ON u.id = f.uploaded_by`;

async function getFile(id) {
  const f = await db.one(`${FILE_SELECT} WHERE f.id=?`, [String(id)]);
  if (!f) throw httpErr(404, 'File not found');
  return f;
}
const toId = v => (v === null || v === undefined || v === '' ? null : Number(v));

// ---------------------------------------------------------------- folders
api.get('/folders', ah(async (req, res) => {
  const folders = await db.query(
    `SELECT f.id, f.name, f.parent_id AS parentId,
            (SELECT COUNT(*) FROM files x WHERE x.folder_id=f.id AND x.deleted_at IS NULL) AS count,
            (SELECT COALESCE(SUM(size),0) FROM files x WHERE x.folder_id=f.id AND x.deleted_at IS NULL) AS bytes
     FROM folders f ORDER BY f.name`);
  const c = await db.one(
    `SELECT SUM(deleted_at IS NULL) AS allCount, SUM(deleted_at IS NULL AND folder_id IS NULL) AS rootCount,
            SUM(deleted_at IS NOT NULL) AS trashCount,
            COALESCE(SUM(CASE WHEN deleted_at IS NULL THEN size END),0) AS allBytes,
            COALESCE(SUM(CASE WHEN deleted_at IS NULL AND folder_id IS NULL THEN size END),0) AS rootBytes,
            COALESCE(SUM(CASE WHEN deleted_at IS NOT NULL THEN size END),0) AS trashBytes FROM files`);
  res.json({
    folders: folders.map(f => ({ ...f, count: Number(f.count), bytes: Number(f.bytes) })),
    allCount: Number(c.allCount || 0), rootCount: Number(c.rootCount || 0), trashCount: Number(c.trashCount || 0),
    allBytes: Number(c.allBytes), rootBytes: Number(c.rootBytes), trashBytes: Number(c.trashBytes),
  });
}));

async function checkParent(parentId, selfId) {
  let cur = parentId;
  for (let i = 0; i < 100 && cur !== null; i++) {
    if (selfId !== undefined && cur === selfId) throw httpErr(400, 'A folder cannot be moved inside itself');
    const row = await db.one('SELECT parent_id FROM folders WHERE id=?', [cur]);
    if (!row) throw httpErr(400, 'Parent folder not found');
    cur = row.parent_id;
  }
}
const dupe = e => { if (e.code === 'ER_DUP_ENTRY') throw httpErr(409, 'A folder with that name already exists here'); throw e; };

api.post('/folders', editor, express.json(), ah(async (req, res) => {
  const name = safeName(req.body?.name);
  if (!name) throw httpErr(400, 'Invalid folder name');
  const parentId = toId(req.body?.parentId);
  await checkParent(parentId);
  const r = await db.query('INSERT INTO folders(name,parent_id) VALUES(?,?)', [name, parentId]).catch(dupe);
  res.status(201).json({ id: r.insertId, name, parentId });
}));

api.patch('/folders/:id', editor, express.json(), ah(async (req, res) => {
  const id = Number(req.params.id);
  const f = await db.one('SELECT * FROM folders WHERE id=?', [id]);
  if (!f) throw httpErr(404, 'Folder not found');
  let { name, parent_id: parentId } = f;
  if (req.body?.name !== undefined) { name = safeName(req.body.name); if (!name) throw httpErr(400, 'Invalid folder name'); }
  if (req.body?.parentId !== undefined) { parentId = toId(req.body.parentId); await checkParent(parentId, id); }
  await db.query('UPDATE folders SET name=?, parent_id=? WHERE id=?', [name, parentId, id]).catch(dupe);
  res.json({ id, name, parentId });
}));

api.delete('/folders/:id', editor, ah(async (req, res) => {
  const id = Number(req.params.id);
  const sub = await db.one('SELECT COUNT(*) AS n FROM folders WHERE parent_id=?', [id]);
  const files = await db.one('SELECT COUNT(*) AS n FROM files WHERE folder_id=? AND deleted_at IS NULL', [id]);
  if (Number(sub.n) || Number(files.n)) throw httpErr(409, 'Folder is not empty. Move or delete its files and sub-folders first.');
  await db.query('DELETE FROM folders WHERE id=?', [id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- people + files
api.get('/people', ah(async (req, res) => {
  const rows = await db.query(
    `SELECT u.id, COALESCE(u.display_name, u.username) AS name,
            (SELECT COUNT(*) FROM files f WHERE f.uploaded_by=u.id AND f.deleted_at IS NULL) AS files,
            (SELECT COALESCE(SUM(size),0) FROM files f WHERE f.uploaded_by=u.id AND f.deleted_at IS NULL) AS bytes
     FROM users u ORDER BY name`);
  res.json(rows.map(r => ({ ...r, files: Number(r.files), bytes: Number(r.bytes) })));
}));

const SORTS = {
  newest: 'f.uploaded_at DESC, f.name', oldest: 'f.uploaded_at ASC, f.name', name: 'f.name ASC',
  largest: 'f.size DESC', smallest: 'f.size ASC',
};

api.get('/files', ah(async (req, res) => {
  const where = [];
  const params = [];
  const trash = req.query.trash === '1';
  where.push(trash ? 'f.deleted_at IS NOT NULL' : 'f.deleted_at IS NULL');
  if (KINDS[req.query.kind]) { where.push('f.kind=?'); params.push(req.query.kind); }
  if (/^\d+$/.test(req.query.uploader || '')) { where.push('f.uploaded_by=?'); params.push(Number(req.query.uploader)); }
  if (!trash) {
    if (req.query.folder === 'root') where.push('f.folder_id IS NULL');
    else if (/^\d+$/.test(req.query.folder || '')) { where.push('f.folder_id=?'); params.push(Number(req.query.folder)); }
  }
  const q = String(req.query.q || '').trim();
  if (q) { where.push("f.name LIKE ? ESCAPE '!'"); params.push(`%${q.replace(/[!%_]/g, '!$&')}%`); }

  const pageSize = Math.min(200, Math.max(1, Number(req.query.limit) || 60));
  const page = Math.max(0, Number(req.query.page) || 0);
  const order = SORTS[req.query.sort] || SORTS.newest;
  const w = where.join(' AND ');
  const total = await db.one(`SELECT COUNT(*) AS n, COALESCE(SUM(f.size),0) AS bytes FROM files f WHERE ${w}`, params);
  const rows = await db.query(`${FILE_SELECT} WHERE ${w} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, pageSize, page * pageSize]);
  res.json({ total: Number(total.n), totalBytes: Number(total.bytes), page, pageSize, items: rows.map(fileDto) });
}));

// Small status check used by the page to refresh cards that are still being converted.
api.get('/files/status', ah(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter(Boolean).slice(0, 200);
  if (!ids.length) return res.json([]);
  const rows = await db.query(`${FILE_SELECT} WHERE f.id IN (?)`, [ids]);
  res.json(rows.map(fileDto));
}));

api.get('/files/:id', ah(async (req, res) => {
  const f = await getFile(req.params.id);
  // Size of each browser version next to the original, e.g. { 1080: 52_000_000, 720: 24_000_000 }
  const webSizes = {};
  for (const label of String(f.web_heights || '').split(',').filter(Boolean)) {
    try { webSizes[label] = fs.statSync(transcode.webPath(f.id, label)).size; } catch { /* not there */ }
  }
  res.json({ ...fileDto(f), webError: f.web_error || null, webSizes });
}));

api.patch('/files/:id', editor, express.json(), ah(async (req, res) => {
  const f = await getFile(req.params.id);
  let { name, folder_id: folderId } = f;
  if (req.body?.name !== undefined) {
    name = safeName(req.body.name);
    if (!name) throw httpErr(400, 'Invalid file name');
    if (!name.toLowerCase().endsWith(`.${f.ext}`)) name = `${name}.${f.ext}`; // keep the real extension
  }
  if (req.body?.folderId !== undefined) {
    folderId = toId(req.body.folderId);
    if (folderId !== null && !(await db.one('SELECT id FROM folders WHERE id=?', [folderId]))) throw httpErr(400, 'Folder not found');
  }
  await db.query('UPDATE files SET name=?, folder_id=? WHERE id=?', [name, folderId, f.id]);
  res.json(fileDto(await getFile(f.id)));
}));

// Delete = move to Trash. ?permanent=1 on a trashed file removes it from disk (admin only).
api.delete('/files/:id', editor, ah(async (req, res) => {
  const f = await getFile(req.params.id);
  if (req.query.permanent === '1') {
    if (req.user.role !== 'admin') throw httpErr(403, 'Only an admin can delete files forever');
    if (!f.deleted_at) throw httpErr(400, 'Move the file to Trash first');
    await purge(f);
    return res.json({ ok: true, purged: true });
  }
  await db.query('UPDATE files SET deleted_at=UTC_TIMESTAMP() WHERE id=?', [f.id]);
  res.json({ ok: true });
}));

api.post('/files/:id/restore', editor, ah(async (req, res) => {
  const f = await getFile(req.params.id);
  await db.query('UPDATE files SET deleted_at=NULL WHERE id=?', [f.id]);
  res.json(fileDto(await getFile(f.id)));
}));

api.post('/files/:id/reprocess', editor, ah(async (req, res) => {
  const f = await getFile(req.params.id);
  if (!['video', 'image'].includes(f.kind)) throw httpErr(400, 'Nothing to convert for this file type');
  await db.query("UPDATE files SET web_status='pending', web_error=NULL WHERE id=?", [f.id]);
  transcode.kick();
  res.json(fileDto(await getFile(f.id)));
}));

// Bulk: { ids: [...], action: 'move' | 'trash' | 'restore' | 'purge', folderId }
api.post('/files/bulk', editor, express.json({ limit: '1mb' }), ah(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 5000) : [];
  const { action } = req.body || {};
  if (!ids.length) throw httpErr(400, 'No files selected');
  let n = 0;
  if (action === 'move') {
    const folderId = toId(req.body.folderId);
    if (folderId !== null && !(await db.one('SELECT id FROM folders WHERE id=?', [folderId]))) throw httpErr(400, 'Folder not found');
    n = (await db.query('UPDATE files SET folder_id=? WHERE id IN (?)', [folderId, ids])).affectedRows;
  } else if (action === 'trash') {
    n = (await db.query('UPDATE files SET deleted_at=UTC_TIMESTAMP() WHERE id IN (?) AND deleted_at IS NULL', [ids])).affectedRows;
  } else if (action === 'restore') {
    n = (await db.query('UPDATE files SET deleted_at=NULL WHERE id IN (?)', [ids])).affectedRows;
  } else if (action === 'purge') {
    if (req.user.role !== 'admin') throw httpErr(403, 'Only an admin can delete files forever');
    const rows = await db.query('SELECT * FROM files WHERE id IN (?) AND deleted_at IS NOT NULL', [ids]);
    for (const f of rows) await purge(f);
    n = rows.length;
  } else throw httpErr(400, 'Unknown action');
  res.json({ ok: true, count: n });
}));

api.post('/trash/empty', admin, ah(async (req, res) => {
  const rows = await db.query('SELECT * FROM files WHERE deleted_at IS NOT NULL');
  for (const f of rows) await purge(f);
  res.json({ ok: true, purged: rows.length });
}));

// Browser-generated thumbnail (JPEG) plus width/height/duration (used right after upload).
api.post('/files/:id/thumb', editor, express.raw({ type: 'image/jpeg', limit: '3mb' }), ah(async (req, res) => {
  const f = await getFile(req.params.id);
  const b = req.body;
  if (!Buffer.isBuffer(b) || b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw httpErr(400, 'Thumbnail must be a JPEG');
  await fsp.writeFile(absThumb(f.id), b);
  const n = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  await db.query('UPDATE files SET thumb_path=?, width=COALESCE(width,?), height=COALESCE(height,?), duration=COALESCE(duration,?) WHERE id=?',
    [`${f.id}.jpg`, n(req.query.w), n(req.query.h), n(req.query.d), f.id]);
  res.json(fileDto(await getFile(f.id)));
}));

async function purge(f) {
  await fsp.rm(absMedia(f), { force: true });
  await fsp.rm(absThumb(f.id), { force: true });
  await transcode.removeVersions(f);
  await db.query('DELETE FROM files WHERE id=?', [f.id]);
}

async function purgeOldTrash() {
  const rows = await db.query('SELECT * FROM files WHERE deleted_at < UTC_TIMESTAMP() - INTERVAL ? DAY', [cfg.trashDays]);
  for (const f of rows) await purge(f);
  return rows.length;
}

// ---------------------------------------------------------------- ZIP downloads
// Step 1: POST /api/zip {ids:[...]} or {folderId} -> short-lived token. Step 2: browser opens /download/zip/<token>.
const zipTokens = new Map();
api.post('/zip', express.json({ limit: '1mb' }), ah(async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 5000) : null;
  const folderId = toId(req.body?.folderId);
  if (!ids?.length && folderId === null) throw httpErr(400, 'Choose files or a folder');
  const token = crypto.randomBytes(18).toString('base64url');
  zipTokens.set(token, { userId: req.user.id, ids, folderId, expires: Date.now() + 5 * 60 * 1000 });
  for (const [k, v] of zipTokens) if (v.expires < Date.now()) zipTokens.delete(k);
  res.json({ url: `/download/zip/${token}` });
}));

async function zipEntries(job) {
  const entries = [];
  let zipName = 'files';
  if (job.folderId !== null) {
    const root = await db.one('SELECT id, name FROM folders WHERE id=?', [job.folderId]);
    if (!root) throw httpErr(404, 'Folder not found');
    zipName = root.name;
    const all = await db.query('SELECT id, name, parent_id FROM folders');
    const paths = new Map([[root.id, '']]);
    let added = true;
    while (added) { // collect all sub-folders with their relative path
      added = false;
      for (const f of all) {
        if (!paths.has(f.id) && paths.has(f.parent_id)) { paths.set(f.id, `${paths.get(f.parent_id)}${f.name}/`); added = true; }
      }
    }
    const rows = await db.query('SELECT * FROM files WHERE folder_id IN (?) AND deleted_at IS NULL', [[...paths.keys()]]);
    for (const r of rows) entries.push({ f: r, dir: paths.get(r.folder_id) });
  } else {
    const rows = await db.query('SELECT * FROM files WHERE id IN (?) AND deleted_at IS NULL', [job.ids]);
    for (const r of rows) entries.push({ f: r, dir: '' });
    zipName = `media-${new Date().toISOString().slice(0, 10)}`;
  }
  // Same name twice in one folder -> "name (2).ext"
  const used = new Set();
  for (const e of entries) {
    let name = e.dir + e.f.name;
    const dot = e.f.name.lastIndexOf('.');
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${e.dir}${e.f.name.slice(0, dot)} (${i})${e.f.name.slice(dot)}`;
    used.add(name.toLowerCase());
    e.name = name;
  }
  return { entries, zipName };
}

media.get('/download/zip/:token', ah(async (req, res) => {
  const job = zipTokens.get(req.params.token);
  if (!job || job.expires < Date.now() || job.userId !== req.user.id) throw httpErr(404, 'Download link expired. Please try again.');
  const { entries, zipName } = await zipEntries(job);
  if (!entries.length) throw httpErr(404, 'No files to download');
  res.attachment(`${zipName}.zip`);
  res.set('Cache-Control', 'no-store');
  const archive = archiver('zip', { store: true }); // videos/images are already compressed: just pack, much faster
  archive.on('warning', e => console.warn('[zip]', e.message));
  archive.on('error', e => { console.error('[zip]', e.message); res.destroy(e); });
  res.on('close', () => { if (!res.writableFinished) archive.abort(); });
  archive.pipe(res);
  for (const e of entries) {
    const abs = absMedia(e.f);
    if (fs.existsSync(abs)) archive.file(abs, { name: e.name, date: e.f.uploaded_at });
  }
  await archive.finalize();
}));

// ---------------------------------------------------------------- streaming / download
// sendFile supports HTTP Range requests: videos start instantly and can be seeked.
media.get('/media/:id', ah(async (req, res) => {
  const f = await getFile(req.params.id);

  // ?q=1080 / 720 -> browser-friendly version made by FFmpeg
  const q = Number(req.query.q);
  if (q && String(f.web_heights || '').split(',').includes(String(q))) {
    return res.sendFile(transcode.webPath(f.id, q), { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, max-age=86400' } });
  }

  const abs = absMedia(f);
  if (!fs.existsSync(abs)) throw httpErr(404, 'File is missing on disk');
  if (req.query.download === '1' || !INLINE_EXTS.has(f.ext)) {
    return res.download(abs, f.name, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const headers = { 'Content-Type': f.mime.startsWith('text/') ? `${f.mime}; charset=utf-8` : f.mime, 'Cache-Control': 'private, max-age=86400' };
  if (f.ext === 'svg') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"; // no scripts in SVG
  if (f.ext === 'pdf') { headers['X-Frame-Options'] = 'SAMEORIGIN'; headers['Content-Security-Policy'] = "frame-ancestors 'self'"; }
  res.sendFile(abs, { headers });
}));

media.get('/thumbs/:id', ah(async (req, res) => {
  const f = await getFile(req.params.id);
  if (!f.thumb_path) throw httpErr(404, 'No thumbnail');
  res.sendFile(absThumb(f.id), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' } });
}));

module.exports = { api, media, purgeOldTrash };
