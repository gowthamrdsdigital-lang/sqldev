'use strict';
// Chunked, resumable uploads.
//   POST   /api/uploads          {name,size,lastModified,folderId} -> {id, offset, size} | {done, file}
//   PATCH  /api/uploads/:id      raw bytes, header Upload-Offset   -> {offset} | {offset, done, file}
//   GET    /api/uploads          unfinished uploads of this user
//   DELETE /api/uploads/:id      discard an unfinished upload
// The server's offset is always the real size of the .part file on disk, so a chunk that was
// cut off half-way is simply continued from the last byte that arrived.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Transform, pipeline } = require('stream');
const express = require('express');
const db = require('./db');
const cfg = require('./config');
const { KINDS, typeFor, sniff, safeName, diskInfo, sha256, fmtBytes, httpErr, fileDto, ah } = require('./util');
const transcode = require('./transcode');

const router = express.Router();
const busy = new Set(); // upload ids currently receiving a chunk

const partialPath = id => path.join(cfg.partialDir, `${id}.part`);
const sizeOf = p => { try { return fs.statSync(p).size; } catch { return 0; } };

router.get('/', ah(async (req, res) => {
  const rows = await db.query('SELECT * FROM uploads WHERE user_id=? ORDER BY updated_at DESC', [req.user.id]);
  res.json(rows.map(u => ({ id: u.id, name: u.name, size: Number(u.size), offset: sizeOf(partialPath(u.id)), folderId: u.folder_id, updatedAt: u.updated_at })));
}));

router.post('/', express.json(), ah(async (req, res) => {
  const { name, size, lastModified, folderId } = req.body || {};
  const clean = safeName(name);
  if (!clean) throw httpErr(400, 'Invalid file name');
  if (!Number.isSafeInteger(size) || size <= 0) throw httpErr(400, 'Invalid file size');
  const t = typeFor(clean);
  if (!t) throw httpErr(415, `.${clean.split('.').pop()} files are not allowed. Allowed: videos, images, audio, design files (PSD, AI…), documents, ZIP, fonts.`);

  const fid = folderId === null || folderId === undefined || folderId === '' ? null : Number(folderId);
  if (fid !== null && !(await db.one('SELECT id FROM folders WHERE id=?', [fid]))) throw httpErr(400, 'Folder not found');

  const fp = sha256([req.user.id, clean, size, Number(lastModified) || 0, fid ?? ''].join('|'));

  // Same file already finished (e.g. the response to the last chunk was lost)
  const done = await db.one('SELECT f.*, COALESCE(u.display_name,u.username) AS uploader_name FROM files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.fingerprint=? AND f.deleted_at IS NULL', [fp]);
  if (done) return res.json({ done: true, existed: true, file: fileDto(done) });

  const existing = await db.one('SELECT * FROM uploads WHERE fingerprint=?', [fp]);
  if (existing) return res.json({ id: existing.id, offset: sizeOf(partialPath(existing.id)), size });

  const d = diskInfo();
  if (d.free - size < cfg.minFreeBytes) {
    throw httpErr(507, `Not enough disk space: ${fmtBytes(size)} needed, ${fmtBytes(Math.max(0, d.free - cfg.minFreeBytes))} available`);
  }

  const id = crypto.randomUUID();
  fs.writeFileSync(partialPath(id), '');
  await db.query('INSERT INTO uploads(id,fingerprint,name,ext,kind,mime,size,folder_id,user_id) VALUES(?,?,?,?,?,?,?,?,?)',
    [id, fp, clean, t.ext, t.kind, t.mime, size, fid, req.user.id]);
  res.status(201).json({ id, offset: 0, size });
}));

router.patch('/:id', ah(async (req, res) => {
  const up = await db.one('SELECT * FROM uploads WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  if (!up) throw httpErr(404, 'Upload not found');
  const size = Number(up.size);
  const p = partialPath(up.id);
  const cur = sizeOf(p);

  if (busy.has(up.id)) throw httpErr(409, 'Upload busy', { body: { busy: true, offset: cur } });
  const offset = Number(req.get('Upload-Offset'));
  if (offset !== cur) throw httpErr(409, 'Offset mismatch', { body: { offset: cur } });
  const len = Number(req.get('Content-Length'));
  if (!Number.isSafeInteger(len) || len <= 0) throw httpErr(411, 'Content-Length required');
  if (len > cfg.maxChunkBytes) throw httpErr(413, 'Chunk too large');
  if (cur + len > size) throw httpErr(400, 'Chunk goes past the end of the file');

  busy.add(up.id);
  try {
    let seen = 0;
    const limit = new Transform({
      transform(chunk, _enc, cb) {
        seen += chunk.length;
        cb(seen > len ? new Error('Too much data') : null, chunk);
      },
    });
    const ws = fs.createWriteStream(p, { flags: 'a' });
    const err = await new Promise(resolve => pipeline(req, limit, ws, resolve));
    // Wait until the file handle is closed, so no write is still in flight (and Windows allows rename).
    if (!ws.closed) await new Promise(r => ws.once('close', r));

    const now = sizeOf(p);
    await db.query('UPDATE uploads SET updated_at=UTC_TIMESTAMP() WHERE id=?', [up.id]);
    if (err) {
      if (!res.headersSent && !res.destroyed) res.status(400).json({ error: 'Chunk interrupted', offset: now });
      return;
    }
    if (now < size) return res.json({ offset: now });

    const file = await finalize(up, req.user.id);
    res.json({ offset: now, done: true, file: fileDto(file) });
  } finally {
    busy.delete(up.id);
  }
}));

router.delete('/:id', ah(async (req, res) => {
  const up = await db.one('SELECT id FROM uploads WHERE id=? AND user_id=?', [req.params.id, req.user.id]);
  if (!up) throw httpErr(404, 'Upload not found');
  await db.query('DELETE FROM uploads WHERE id=?', [up.id]);
  await fsp.rm(partialPath(up.id), { force: true }).catch(() => {}); // cleaned up later if still locked
  res.json({ ok: true });
}));

async function finalize(up, userId) {
  const p = partialPath(up.id);
  const head = Buffer.alloc(64);
  const fh = await fsp.open(p, 'r');
  await fh.read(head, 0, 64, 0);
  await fh.close();
  if (!sniff(head, up.ext)) {
    await db.query('DELETE FROM uploads WHERE id=?', [up.id]);
    await fsp.rm(p, { force: true });
    throw httpErr(415, `The file content does not match its .${up.ext} extension`);
  }

  const id = crypto.randomUUID();
  const d = new Date();
  const rel = [(KINDS[up.kind] || KINDS.other).folder, String(d.getFullYear()),
    String(d.getMonth() + 1).padStart(2, '0'), `${id}.${up.ext}`].join('/');
  const abs = path.join(cfg.mediaDir, rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.rename(p, abs);

  const folder = up.folder_id ? await db.one('SELECT id FROM folders WHERE id=?', [up.folder_id]) : null;
  await db.query(
    `INSERT INTO files(id,name,kind,ext,mime,size,folder_id,storage_path,fingerprint,uploaded_by,uploaded_at,web_status)
     VALUES(?,?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(),?)`,
    [id, up.name, up.kind, up.ext, up.mime, up.size, folder ? folder.id : null, rel, up.fingerprint, userId,
      ['video', 'image'].includes(up.kind) ? 'pending' : 'skipped']);
  await db.query('DELETE FROM uploads WHERE id=?', [up.id]);
  transcode.kick(); // make thumbnail / browser version in the background
  return db.one('SELECT f.*, COALESCE(u.display_name,u.username) AS uploader_name FROM files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.id=?', [id]);
}

// Remove unfinished uploads not touched for cfg.partialDays, and orphan .part files.
async function cleanupPartials() {
  const old = await db.query('SELECT id FROM uploads WHERE updated_at < UTC_TIMESTAMP() - INTERVAL ? DAY', [cfg.partialDays]);
  for (const u of old) {
    await db.query('DELETE FROM uploads WHERE id=?', [u.id]);
    await fsp.rm(partialPath(u.id), { force: true }).catch(() => {});
  }
  const known = new Set((await db.query('SELECT id FROM uploads')).map(r => `${r.id}.part`));
  for (const f of await fsp.readdir(cfg.partialDir)) {
    if (!known.has(f) && ![...busy].some(id => f.startsWith(id))) await fsp.rm(path.join(cfg.partialDir, f), { force: true }).catch(() => {});
  }
}

module.exports = { router, cleanupPartials };
