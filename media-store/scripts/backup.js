'use strict';
// Run a backup now (use this from Windows Task Scheduler, or just let the server do it nightly).
const db = require('../src/db');
const { runBackup } = require('../src/backup');
const { fmtBytes } = require('../src/util');

runBackup(m => console.log(m))
  .then(async s => {
    console.log(`Backup OK: snapshot ${s.snapshot}, ${s.files} media files, ${s.copied} new files copied (${fmtBytes(s.bytes)}).`);
    await db.pool.end();
  })
  .catch(async e => {
    console.error(`Backup FAILED: ${e.message}`);
    await db.pool.end().catch(() => {});
    process.exit(1);
  });
