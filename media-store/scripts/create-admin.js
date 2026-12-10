'use strict';
// Create an admin user, or reset the password of an existing one.
//   npm run create-admin -- <username>          (asks for the password)
//   ADMIN_PASSWORD=... npm run create-admin -- <username>
const readline = require('readline');
const db = require('../src/db');
const { hashPassword } = require('../src/auth');

// Not a real console (e.g. Git Bash/mintty or piped input): read normal visible lines.
let lineReader = null;
const pendingLines = [];
const waiters = [];
function nextLine() {
  if (!lineReader) {
    lineReader = readline.createInterface({ input: process.stdin });
    lineReader.on('line', l => (waiters.length ? waiters.shift()(l) : pendingLines.push(l)));
    lineReader.on('close', () => { while (waiters.length) waiters.shift()(''); });
  }
  return pendingLines.length ? Promise.resolve(pendingLines.shift()) : new Promise(r => waiters.push(r));
}

// Reads a password, showing * for each character typed (Backspace and paste work).
async function askHidden(question) {
  const stdin = process.stdin;
  process.stdout.write(question);
  if (!stdin.isTTY) {
    const line = await nextLine();
    process.stdout.write('\n');
    return line;
  }
  return new Promise(resolve => {
    let pw = '';
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    const onData = s => {
      for (const ch of s) {
        if (ch === '\r' || ch === '\n') {
          stdin.removeListener('data', onData);
          stdin.setRawMode(false);
          stdin.pause();
          process.stdout.write('\n');
          return resolve(pw);
        }
        if (ch === '\u0003') { stdin.setRawMode(false); process.stdout.write('\n'); process.exit(130); } // Ctrl+C
        if (ch === '\u007f' || ch === '\b') {
          if (pw.length) { pw = pw.slice(0, -1); process.stdout.write('\b \b'); }
          continue;
        }
        if (ch >= ' ') { pw += ch; process.stdout.write('*'); }
      }
    };
    stdin.on('data', onData);
  });
}

(async () => {
  const username = (process.argv[2] || '').trim();
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) {
    console.error('Usage: npm run create-admin -- <username>   (3-64 letters, digits, . _ -)');
    process.exit(1);
  }
  let pw = process.env.ADMIN_PASSWORD;
  if (!pw) {
    pw = await askHidden('Password (min 10 characters): ');
    const again = await askHidden('Repeat password: ');
    if (pw !== again) { console.error('Passwords do not match. Run the command again.'); process.exit(1); }
  }
  if (pw.length < 10) { console.error('Password must be at least 10 characters'); process.exit(1); }

  await db.migrate();
  const hash = await hashPassword(pw);
  const existing = await db.one('SELECT id FROM users WHERE username=?', [username]);
  if (existing) {
    await db.query("UPDATE users SET password_hash=?, role='admin', active=1 WHERE id=?", [hash, existing.id]);
    await db.query('DELETE FROM sessions WHERE user_id=?', [existing.id]);
    console.log(`Password reset for "${username}" (role: admin).`);
  } else {
    await db.query("INSERT INTO users(username,password_hash,role) VALUES(?,?,'admin')", [username, hash]);
    console.log(`Admin user "${username}" created.`);
  }
  await db.pool.end();
  if (lineReader) lineReader.close();
})().catch(e => { console.error(e.message); process.exit(1); });
