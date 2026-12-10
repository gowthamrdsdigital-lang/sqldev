'use strict';
const path = require('path');

const root = path.resolve(__dirname, '..');
// Relative DATA_DIR (e.g. ./data) is resolved from the project folder, not from wherever the app was started.
const dataDir = path.resolve(root, process.env.DATA_DIR || 'data');
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

module.exports = {
  root,
  host: process.env.HOST || '0.0.0.0',
  port: num(process.env.PORT, 8080),
  trustProxy: process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : false,
  tlsCert: process.env.TLS_CERT || null, // optional: serve HTTPS directly (not needed behind Cloudflare Tunnel)
  tlsKey: process.env.TLS_KEY || null,

  db: {
    host: process.env.DB_HOST || 'localhost',
    port: num(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || 'media_app',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'media_store',
  },
  mysqldump: process.env.MYSQLDUMP_PATH || 'mysqldump',
  mysqlClient: process.env.MYSQL_PATH || 'mysql',

  dataDir,
  mediaDir: path.join(dataDir, 'media'),
  thumbDir: path.join(dataDir, 'thumbs'),
  partialDir: path.join(dataDir, 'partial'),
  webDir: path.join(dataDir, 'web'), // browser-friendly video versions (re-creatable, not backed up)

  // Video conversion (FFmpeg)
  ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg',
  ffprobe: process.env.FFPROBE_PATH || 'ffprobe',
  ffPreset: process.env.FFMPEG_PRESET || 'veryfast',
  videoVariants: (process.env.VIDEO_VARIANTS || '1080,720').split(',').map(Number).filter(n => n > 0).sort((a, b) => b - a),
  convertHours: process.env.CONVERT_HOURS || '', // e.g. "19-8" = only convert between 7 PM and 8 AM; empty = any time

  backupDir: process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : null,
  backupHour: num(process.env.BACKUP_HOUR, 2), // nightly backup hour, local time
  backupKeep: num(process.env.BACKUP_KEEP, 14), // database dumps to keep

  storageAlertPct: num(process.env.STORAGE_ALERT_PCT, 80),
  minFreeBytes: num(process.env.MIN_FREE_GB, 2) * 1024 ** 3, // refuse uploads that would leave less free space
  maxChunkBytes: 64 * 1024 * 1024,
  sessionDays: num(process.env.SESSION_DAYS, 7),
  trashDays: num(process.env.TRASH_DAYS, 30),
  partialDays: 7,
};
