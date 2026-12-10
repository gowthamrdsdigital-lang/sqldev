'use strict';
// Restore from the backup drive.
//   npm run restore -- list                       list database snapshots
//   npm run restore -- file <name or id>          restore one file (media + its database row)
//   npm run restore -- full [snapshot]            restore the whole database + all media (stop the server first!)
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const cfg = require('../src/config');
const db = require('../src/db');
const { findMysqlTool, withOptionFile } = require('../src/backup');

const dbDir = () => path.join(cfg.backupDir, 'db');

async function snapshots() {
  const files = await fsp.readdir(dbDir()).catch(() => []);
  return files.filter(f => f.startsWith(`${cfg.db.database}-`) && f.endsWith('.sql.gz')).sort()
    .map(f => f.slice(cfg.db.database.length + 1, -'.sql.gz'.length));
}

async function copyBack(rel, fromDir, toDir) {
  const src = path.join(cfg.backupDir, fromDir, rel);
  const dest = path.join(toDir, rel);
  if (!fs.existsSync(src)) return false;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(src, dest);
  return true;
}

async function restoreFile(term) {
  const snaps = await snapshots();
  if (!snaps.length) throw new Error('No snapshots found in the backup');
  // Search newest snapshot first.
  for (const s of snaps.reverse()) {
    const p = path.join(dbDir(), `files-${s}.json.gz`);
    if (!fs.existsSync(p)) continue;
    const rows = JSON.parse(zlib.gunzipSync(await fsp.readFile(p)));
    const matches = rows.filter(r => r.id === term || r.name.toLowerCase() === term.toLowerCase());
    if (!matches.length) continue;
    if (matches.length > 1) {
      console.log(`Several files are called "${term}". Run again with one of these ids:`);
      for (const m of matches) console.log(`  ${m.id}  ${m.name}  uploaded ${m.uploaded_at}`);
      return;
    }
    const r = matches[0];
    if (!(await copyBack(r.storage_path, 'media', cfg.mediaDir))) throw new Error(`Media file ${r.storage_path} is not on the backup drive`);
    if (r.thumb_path) await copyBack(r.thumb_path, 'thumbs', cfg.thumbDir);

    const live = await db.one('SELECT id FROM files WHERE id=?', [r.id]);
    if (live) {
      await db.query('UPDATE files SET deleted_at=NULL WHERE id=?', [r.id]);
    } else {
      const folder = r.folder_id ? await db.one('SELECT id FROM folders WHERE id=?', [r.folder_id]) : null;
      await db.query(
        `INSERT INTO files(id,name,kind,ext,mime,size,folder_id,storage_path,thumb_path,width,height,duration,fingerprint,uploaded_by,uploaded_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?)`,
        [r.id, r.name, r.kind, r.ext, r.mime, r.size, folder ? folder.id : null, r.storage_path, r.thumb_path,
          r.width, r.height, r.duration, r.fingerprint, new Date(r.uploaded_at)]);
    }
    console.log(`Restored "${r.name}" (${r.id}) from snapshot ${s}.`);
    return;
  }
  throw new Error(`No file named or with id "${term}" found in any snapshot`);
}

async function restoreFull(which) {
  const snaps = await snapshots();
  const s = which || snaps[snaps.length - 1];
  if (!s || !snaps.includes(s)) throw new Error(`Snapshot not found. Available: ${snaps.join(', ') || 'none'}`);
  const exe = findMysqlTool('mysql', cfg.mysqlClient);
  console.log(`Restoring database ${cfg.db.database} from snapshot ${s} ...`);
  await withOptionFile(opt => new Promise((resolve, reject) => {
    const child = spawn(exe, [`--defaults-extra-file=${opt}`, '--default-character-set=utf8mb4', cfg.db.database], { windowsHide: true });
    let err = '';
    child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve() : reject(new Error(`mysql failed: ${err.trim()}`))));
    fs.createReadStream(path.join(dbDir(), `${cfg.db.database}-${s}.sql.gz`)).pipe(zlib.createGunzip()).pipe(child.stdin);
  }));
  console.log('Copying media files back ...');
  let n = 0;
  for (const r of await db.query('SELECT storage_path, thumb_path FROM files')) {
    if (!fs.existsSync(path.join(cfg.mediaDir, r.storage_path)) && (await copyBack(r.storage_path, 'media', cfg.mediaDir))) n++;
    if (r.thumb_path && !fs.existsSync(path.join(cfg.thumbDir, r.thumb_path))) await copyBack(r.thumb_path, 'thumbs', cfg.thumbDir);
  }
  console.log(`Full restore done. ${n} media file(s) copied back.`);
}

(async () => {
  if (!cfg.backupDir) throw new Error('BACKUP_DIR is not set in .env');
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'list') {
    const snaps = await snapshots();
    console.log(snaps.length ? snaps.join('\n') : 'No snapshots yet');
  } else if (cmd === 'file' && arg) await restoreFile(arg);
  else if (cmd === 'full') await restoreFull(arg);
  else console.log('Usage: npm run restore -- list | file <name or id> | full [snapshot]');
  await db.pool.end();
})().catch(async e => { console.error(`Restore failed: ${e.message}`); await db.pool.end().catch(() => {}); process.exit(1); });
