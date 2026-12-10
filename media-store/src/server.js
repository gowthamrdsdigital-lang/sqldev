'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const express = require('express');
const cfg = require('./config');
const db = require('./db');
const auth = require('./auth');
const uploads = require('./uploads');
const library = require('./library');
const backup = require('./backup');
const transcode = require('./transcode');
const users = require('./users');
const { KINDS, EXT_INFO, diskInfo, fmtBytes, httpErr, ah } = require('./util');

// "--log <file>": also write all console output to a file (used by the auto-start task).
const logArg = process.argv.indexOf('--log');
if (logArg > 0 && process.argv[logArg + 1]) {
  const logFile = path.resolve(cfg.root, process.argv[logArg + 1]);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.createWriteStream(logFile, { flags: 'a' });
  const nodeUtil = require('util');
  for (const level of ['log', 'warn', 'error']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => { out.write(`${nodeUtil.format(...args)}\n`); orig(...args); };
  }
  process.on('uncaughtException', e => {
    fs.appendFileSync(logFile, `[${new Date().toISOString()}] CRASH ${e.stack || e}\n`);
    process.exit(1);
  });
}

const app = express();
const PUBLIC = path.join(cfg.root, 'public');
app.disable('x-powered-by');
if (cfg.trustProxy) app.set('trust proxy', cfg.trustProxy);

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use(auth.attachUser);
app.use('/api', auth.csrfGuard);

// ---------- Auth ----------
app.post('/api/login', express.json(), ah(async (req, res) => {
  const ip = req.ip;
  if (!auth.loginAllowed(ip)) throw httpErr(429, 'Too many failed attempts. Try again in 15 minutes.');
  const { username, password } = req.body || {};
  const u = await db.one('SELECT * FROM users WHERE username=?', [String(username || '')]);
  if (!u || !u.active || !(await auth.verifyPassword(String(password || ''), u.password_hash))) {
    auth.loginFailed(ip);
    throw httpErr(401, 'Wrong username or password');
  }
  auth.loginSucceeded(ip);
  await auth.createSession(res, req, u.id);
  await db.query('UPDATE users SET last_login=UTC_TIMESTAMP() WHERE id=?', [u.id]);
  res.json({ id: u.id, username: u.username, role: u.role });
}));
app.post('/api/logout', ah(async (req, res) => { await auth.destroySession(req, res); res.json({ ok: true }); }));

app.use('/api', auth.requireUser);
app.get('/api/me', (req, res) => res.json(req.user));
// Everything the page needs to start: who am I, which file types are allowed, is FFmpeg available.
app.get('/api/config', (req, res) => res.json({
  me: req.user,
  kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.label])),
  exts: Object.fromEntries(Object.entries(EXT_INFO).map(([e, v]) => [e, v.kind])),
  convert: transcode.status().available,
}));
app.use('/api/users', users);
app.post('/api/password', express.json(), ah(async (req, res) => {
  const { current, next: pw } = req.body || {};
  const u = await db.one('SELECT * FROM users WHERE id=?', [req.user.id]);
  if (!(await auth.verifyPassword(String(current || ''), u.password_hash))) throw httpErr(400, 'Current password is wrong');
  if (typeof pw !== 'string' || pw.length < 10) throw httpErr(400, 'New password must be at least 10 characters');
  await db.query('UPDATE users SET password_hash=? WHERE id=?', [await auth.hashPassword(pw), u.id]);
  res.json({ ok: true });
}));

// ---------- Dashboard stats ----------
app.get('/api/stats', ah(async (req, res) => {
  const disk = diskInfo();
  const lib = await db.one('SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes FROM files WHERE deleted_at IS NULL');
  const byKind = await db.query('SELECT kind, COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files WHERE deleted_at IS NULL GROUP BY kind ORDER BY bytes DESC');
  const queue = await db.one("SELECT COUNT(*) AS n FROM files WHERE web_status IN ('pending','processing') AND deleted_at IS NULL");
  const trash = await db.one('SELECT COUNT(*) AS n, COALESCE(SUM(size),0) AS bytes FROM files WHERE deleted_at IS NOT NULL');
  res.json({
    disk: { ...disk, alertPct: cfg.storageAlertPct, alert: disk.pct >= cfg.storageAlertPct },
    library: { files: Number(lib.files), bytes: Number(lib.bytes), byKind: byKind.map(r => ({ kind: r.kind, files: Number(r.n), bytes: Number(r.bytes) })) },
    convert: { ...transcode.status(), queued: Number(queue.n) },
    trash: { files: Number(trash.n), bytes: Number(trash.bytes), days: cfg.trashDays },
    webBytes: await webDirSize(),
    backup: { configured: !!cfg.backupDir, dir: cfg.backupDir, hour: cfg.backupHour, running: backup.isRunning(), last: await db.getSetting('backup') },
  });
}));

// Disk space used by browser versions of videos (cached for 5 minutes).
let webSizeCache = { at: 0, bytes: 0 };
async function webDirSize() {
  if (Date.now() - webSizeCache.at < 5 * 60 * 1000) return webSizeCache.bytes;
  let bytes = 0;
  for (const f of await fs.promises.readdir(cfg.webDir).catch(() => [])) {
    try { bytes += (await fs.promises.stat(path.join(cfg.webDir, f))).size; } catch { /* removed meanwhile */ }
  }
  webSizeCache = { at: Date.now(), bytes };
  return bytes;
}

app.post('/api/backup/run', auth.requireRole('admin'), (req, res) => {
  if (!cfg.backupDir) return res.status(400).json({ error: 'Backup is not configured. Set BACKUP_DIR in .env' });
  if (backup.isRunning()) return res.status(409).json({ error: 'A backup is already running' });
  backup.runBackup(m => console.log(`[backup] ${m}`))
    .then(s => console.log(`[backup] done: ${s.copied} files copied (${fmtBytes(s.bytes)})`))
    .catch(e => console.error(`[backup] failed: ${e.message}`));
  res.status(202).json({ started: true });
});

app.use('/api/uploads', auth.requireRole('editor'), uploads.router);
app.use('/api', library.api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ---------- Media + pages ----------
app.use(['/media', '/thumbs', '/download'], auth.requireUser);
app.use(library.media);

app.get('/', (req, res) => (req.user ? res.sendFile(path.join(PUBLIC, 'index.html')) : res.redirect('/login.html')));
app.get('/login.html', (req, res, next) => (req.user ? res.redirect('/') : next()));
app.use(express.static(PUBLIC, { index: false }));

app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return res.destroy();
  res.status(status).json({ error: status >= 500 && !err.status ? 'Server error' : err.message, ...(err.body || {}) });
});

// ---------- Scheduled jobs ----------
let lastDaily = null;
async function tick() {
  const now = new Date();
  const today = now.toDateString();
  try {
    if (lastDaily !== today) {
      lastDaily = today;
      await uploads.cleanupPartials();
      const purged = await library.purgeOldTrash();
      if (purged) console.log(`[cleanup] purged ${purged} file(s) older than ${cfg.trashDays} days from Trash`);
      await db.query('DELETE FROM sessions WHERE expires_at < UTC_TIMESTAMP()');
    }
    transcode.kick(); // picks up waiting conversions (also after CONVERT_HOURS starts)
    const d = diskInfo();
    if (d.pct >= cfg.storageAlertPct && now.getMinutes() === 0) {
      console.warn(`[storage] WARNING disk is ${d.pct.toFixed(1)}% full (${fmtBytes(d.free)} free)`);
    }
    // Nightly backup: once per day at/after BACKUP_HOUR (catches up if the PC was off at that hour).
    if (cfg.backupDir && !backup.isRunning() && now.getHours() >= cfg.backupHour) {
      const last = await db.getSetting('backup');
      if (!last || new Date(last.at).toDateString() !== today) {
        console.log('[backup] starting nightly backup');
        await backup.runBackup(m => console.log(`[backup] ${m}`))
          .then(s => console.log(`[backup] done: ${s.copied} files copied (${fmtBytes(s.bytes)})`))
          .catch(e => console.error(`[backup] failed: ${e.message}`));
      }
    }
  } catch (e) { console.error('[scheduler]', e.message); }
}

async function main() {
  // At Windows start-up the app may start before the MySQL service is ready: retry for ~2 minutes.
  for (let attempt = 1; ; attempt++) {
    try {
      await db.migrate();
      break;
    } catch (e) {
      const retryable = ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_SERVER_SHUTDOWN'].includes(e.code);
      if (!retryable || attempt >= 24) {
        console.error(`Cannot connect to MySQL at ${cfg.db.host}:${cfg.db.port} as ${cfg.db.user} (database ${cfg.db.database}).`);
        console.error(`  ${e.code || ''} ${e.message}`);
        console.error('  Check that MySQL Server is running and the DB_* settings in .env are correct.');
        process.exit(1);
      }
      console.warn(`[${new Date().toISOString()}] MySQL not ready (${e.code}), retrying in 5 s...`);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
  console.log(`[${new Date().toISOString()}] Connected to MySQL`);
  await transcode.init();
  const users = await db.one('SELECT COUNT(*) AS n FROM users');
  if (!Number(users.n)) console.warn('No admin user yet. Create one with:  npm run create-admin -- <username>');

  const tls = cfg.tlsCert && cfg.tlsKey;
  const server = tls
    ? https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey) }, app)
    : http.createServer(app);
  server.requestTimeout = 15 * 60 * 1000; // allow slow chunk uploads
  server.on('error', e => {
    if (e.code === 'EADDRINUSE') {
      console.error(`Port ${cfg.port} is already in use: Media Store is probably already running (auto-start task "MediaStore").`);
      console.error(`Just open http://localhost:${cfg.port}. To restart it: Stop-ScheduledTask MediaStore; Start-ScheduledTask MediaStore`);
    } else console.error(e);
    process.exit(1);
  });
  // HOST=0.0.0.0 means "all networks": listen without a host so both IPv4 and IPv6 (localhost = ::1) work.
  const listenArgs = cfg.host === '0.0.0.0' ? [cfg.port] : [cfg.port, cfg.host];
  server.listen(...listenArgs, () => {
    const d = diskInfo();
    console.log(`Media Store running on ${tls ? 'https' : 'http'}://${cfg.host === '0.0.0.0' ? 'localhost' : cfg.host}:${cfg.port}`);
    console.log(`Storage: ${cfg.dataDir}  (${fmtBytes(d.free)} free of ${fmtBytes(d.total)})`);
    console.log(`Backup:  ${cfg.backupDir ? `${cfg.backupDir}, nightly at ${cfg.backupHour}:00` : 'not configured (set BACKUP_DIR)'}`);
  });
  tick();
  setInterval(tick, 60 * 1000).unref();
}

main();
