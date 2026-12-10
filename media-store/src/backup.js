'use strict';
// Nightly backup to an external drive:
//   <BACKUP_DIR>/db/media_store-YYYY-MM-DD_HHMM.sql.gz     full mysqldump (last BACKUP_KEEP kept)
//   <BACKUP_DIR>/db/files-YYYY-MM-DD_HHMM.json.gz          files table as JSON (for single-file restore)
//   <BACKUP_DIR>/media/...  <BACKUP_DIR>/thumbs/...        mirror of the stored files (additive)
// Stored media files are immutable (named by UUID), so copying only missing files is a correct mirror.
// Files purged from the app stay in the backup, which protects against accidental deletes.
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const cfg = require('./config');
const db = require('./db');

function findMysqlTool(name, configured) {
  if (configured && configured !== name) return configured;
  const base = 'C:\\Program Files\\MySQL';
  try {
    for (const d of fs.readdirSync(base).filter(n => n.startsWith('MySQL Server')).sort().reverse()) {
      const p = path.join(base, d, 'bin', `${name}.exe`);
      if (fs.existsSync(p)) return p;
    }
  } catch { /* not installed in the default location */ }
  return name; // rely on PATH
}

// Credentials go in a temporary option file, never on the command line.
async function withOptionFile(fn) {
  const file = path.join(os.tmpdir(), `media-store-${crypto.randomUUID()}.cnf`);
  const esc = s => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  await fsp.writeFile(file, `[client]\nhost="${esc(cfg.db.host)}"\nport=${cfg.db.port}\nuser="${esc(cfg.db.user)}"\npassword="${esc(cfg.db.password)}"\n`, { mode: 0o600 });
  try { return await fn(file); } finally { await fsp.rm(file, { force: true }); }
}

function stamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

async function dumpDatabase(outFile) {
  const exe = findMysqlTool('mysqldump', cfg.mysqldump);
  await withOptionFile(async opt => {
    const child = spawn(exe, [`--defaults-extra-file=${opt}`, '--single-transaction', '--no-tablespaces',
      '--routines', '--default-character-set=utf8mb4', cfg.db.database], { windowsHide: true });
    let stderr = '';
    child.stderr.on('data', d => { stderr += d; });
    const exited = new Promise((resolve, reject) => {
      child.on('error', e => reject(new Error(`Cannot run mysqldump (${exe}): ${e.message}`)));
      child.on('close', code => (code === 0 ? resolve() : reject(new Error(`mysqldump failed: ${stderr.trim()}`))));
    });
    await Promise.all([pipeline(child.stdout, zlib.createGzip(), fs.createWriteStream(outFile)), exited]);
  });
}

async function* walk(dir) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}

async function mirror(src, dest) {
  let copied = 0, bytes = 0, total = 0;
  for await (const file of walk(src)) {
    total++;
    const target = path.join(dest, path.relative(src, file));
    const s = await fsp.stat(file);
    const t = await fsp.stat(target).catch(() => null);
    if (t && t.size === s.size) continue;
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    await fsp.copyFile(file, tmp);
    await fsp.rename(tmp, target);
    copied++; bytes += s.size;
  }
  return { copied, bytes, total };
}

let running = false;
async function runBackup(log = () => {}) {
  if (!cfg.backupDir) throw new Error('Backup is not configured. Set BACKUP_DIR in .env');
  if (running) throw new Error('A backup is already running');
  running = true;
  const started = new Date();
  const lock = path.join(cfg.backupDir, '.backup.lock');
  let status;
  try {
    const drive = path.parse(cfg.backupDir).root;
    if (!fs.existsSync(drive)) throw new Error(`Backup drive ${drive} is not connected`);
    await fsp.mkdir(path.join(cfg.backupDir, 'db'), { recursive: true });
    try {
      const st = await fsp.stat(lock);
      if (Date.now() - st.mtimeMs < 6 * 3600 * 1000) throw new Error('Another backup process is running (lock file present)');
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await fsp.writeFile(lock, String(process.pid));

    const s = stamp(started);
    log('Dumping MySQL database...');
    await dumpDatabase(path.join(cfg.backupDir, 'db', `${cfg.db.database}-${s}.sql.gz`));
    const rows = await db.query('SELECT * FROM files');
    await fsp.writeFile(path.join(cfg.backupDir, 'db', `files-${s}.json.gz`), zlib.gzipSync(JSON.stringify(rows)));

    log('Copying media files...');
    const m = await mirror(cfg.mediaDir, path.join(cfg.backupDir, 'media'));
    log('Copying thumbnails...');
    const t = await mirror(cfg.thumbDir, path.join(cfg.backupDir, 'thumbs'));

    // Keep only the newest N database snapshots.
    for (const prefix of [`${cfg.db.database}-`, 'files-']) {
      const all = (await fsp.readdir(path.join(cfg.backupDir, 'db'))).filter(f => f.startsWith(prefix)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - cfg.backupKeep))) await fsp.rm(path.join(cfg.backupDir, 'db', old), { force: true });
    }

    status = { ok: true, at: started.toISOString(), finishedAt: new Date().toISOString(), files: m.total,
      copied: m.copied + t.copied, bytes: m.bytes + t.bytes, snapshot: s };
    await fsp.writeFile(path.join(cfg.backupDir, 'LAST_BACKUP.json'), JSON.stringify(status, null, 2));
    return status;
  } catch (e) {
    status = { ok: false, at: started.toISOString(), error: e.message };
    throw e;
  } finally {
    running = false;
    await fsp.rm(lock, { force: true }).catch(() => {});
    if (status) await db.setSetting('backup', status).catch(() => {});
  }
}

module.exports = { runBackup, isRunning: () => running, findMysqlTool, withOptionFile, stamp };
