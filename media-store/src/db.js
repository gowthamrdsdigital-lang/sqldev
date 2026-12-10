'use strict';
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const cfg = require('./config');

for (const d of [cfg.dataDir, cfg.mediaDir, cfg.thumbDir, cfg.partialDir, cfg.webDir]) fs.mkdirSync(d, { recursive: true });

const pool = mysql.createPool({
  ...cfg.db,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  timezone: 'Z', // store and read DATETIME as UTC
  supportBigNumbers: true,
});

async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}
async function one(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

async function migrate() {
  await pool.query("SET time_zone = '+00:00'");
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')
    .split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  for (const stmt of sql.split(';').map(s => s.trim()).filter(Boolean)) await pool.query(stmt);
  await upgrade();
}

// Upgrades for databases created by an older version of the app (adds missing columns once).
async function column(table, col) {
  return one(`SELECT DATA_TYPE AS type FROM information_schema.COLUMNS
              WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`, [table, col]);
}
async function upgrade() {
  if (!(await column('users', 'role'))) {
    await query("ALTER TABLE users ADD role ENUM('admin','editor','viewer') NOT NULL DEFAULT 'editor' AFTER password_hash");
    await query("UPDATE users SET role='admin'"); // users that existed before roles were all admins
  }
  if (!(await column('users', 'display_name'))) await query('ALTER TABLE users ADD display_name VARCHAR(100) NULL AFTER role');
  if (!(await column('users', 'active'))) await query('ALTER TABLE users ADD active TINYINT(1) NOT NULL DEFAULT 1 AFTER display_name');
  if (!(await column('users', 'last_login'))) await query('ALTER TABLE users ADD last_login DATETIME NULL AFTER active');

  const kind = await column('files', 'kind');
  if (kind && kind.type === 'enum') await query('ALTER TABLE files MODIFY kind VARCHAR(12) NOT NULL');
  await query('ALTER TABLE uploads MODIFY kind VARCHAR(12) NOT NULL');
  if (!(await column('files', 'web_status'))) {
    await query('ALTER TABLE files ADD web_status VARCHAR(12) NULL, ADD web_heights VARCHAR(50) NULL, ADD web_error VARCHAR(500) NULL, ADD INDEX ix_files_web (web_status), ADD INDEX ix_files_uploader (uploaded_by)');
    await query("UPDATE files SET web_status='pending' WHERE kind IN ('video','image')"); // convert / thumbnail existing files
  }
}

// Make every pooled connection use UTC so CURRENT_TIMESTAMP matches JS dates.
pool.pool.on('connection', conn => conn.query("SET time_zone = '+00:00'"));

async function getSetting(name) {
  const r = await one('SELECT value FROM settings WHERE name=?', [name]);
  return r ? JSON.parse(r.value) : null;
}
async function setSetting(name, value) {
  await query('INSERT INTO settings(name,value) VALUES(?,?) ON DUPLICATE KEY UPDATE value=VALUES(value)', [name, JSON.stringify(value)]);
}

module.exports = { pool, query, one, migrate, getSetting, setSetting };
