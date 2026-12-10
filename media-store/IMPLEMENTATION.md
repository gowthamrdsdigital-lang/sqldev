# How Media Store was built — complete implementation guide

This explains, from zero, how the app was planned and built: the thinking, the decisions, the order of work, what every file does, and how a request travels through the system. Read it top to bottom once; afterwards use it as a reference.

---

## Part 1 — How I started: from problem statement to a plan

### 1.1 Turn the problem statement into a requirements list
I went through the problem statement and wrote every "must" as one line:

| # | Requirement (from the statement) | Feature it needs |
|---|---|---|
| R1 | Only authorised users (admin) | Login, sessions, password hashing |
| R2 | Upload MP4/MKV/MOV + JPG/PNG/WebP | File-type checks |
| R3 | Progress bar, many files at once | Upload queue in the browser |
| R4 | Resume if interrupted | **Chunked, resumable upload** (the hardest part) |
| R5 | Organised folders + details in a database | Folder table, files table, disk layout |
| R6 | Browse, search, filter, thumbnails, previews | List API with filters, thumbnails |
| R7 | Play videos in the browser without downloading | **HTTP Range streaming** |
| R8 | Download, rename, move, delete | File API + Trash |
| R9 | Show used / free space, alert at 80% | Disk stats |
| R10 | Nightly backup to an external drive, restore test | Backup + restore scripts |
| R11 | HTTPS, firewall, login | Security headers, cookies, Cloudflare Tunnel |

Then the **success criteria** became my test list (upload big video, resume, play without download, see disk space, restore from backup).

### 1.2 Check the machine
Before choosing tools I checked what was installed: Node.js 22, npm, Python, and MySQL Workbench — but **no MySQL Server**. Disk C: had ~149 GB free. You then asked for MySQL, so the stack became Node.js + MySQL.

### 1.3 Key design decisions (and why)

| Decision | Why |
|---|---|
| **Node.js + Express** for the server | Already installed; streams large files well; one language (JavaScript) for server and browser. |
| **MySQL 8.4 LTS** (Community, free) | You asked for MySQL; LTS = long support; Workbench to view it. |
| **Files on disk, only details in MySQL** (not BLOBs) | Videos are GBs. In the DB they would make it huge, slow to back up and bad at streaming. Disk + path in DB is the standard design. |
| **Files named by UUID** (`<uuid>.mp4`) in `videos/YYYY/MM/` | No name clashes, no illegal characters. Rename/move = only a DB update, never touching big files. |
| **Own chunked upload protocol** (like the "tus" standard) | Browser `<input type=file>` uploads restart from 0 on failure. Sending 8 MB pieces and asking the server "how much do you have?" gives resume. 8 MB is below Cloudflare's 100 MB limit. |
| **Thumbnails made in the browser** | Browsers can already decode images/videos and draw them on a `<canvas>`. Avoids installing ffmpeg on the server. |
| **Delete = Trash (soft delete)** | Problem statement worried about accidental deletes. `deleted_at` column, auto-purge after 30 days. |
| **Plain HTML/CSS/JS front end, no framework** | No build step, nothing to compile, easy to read and edit. |
| **Settings in `.env`** | Change disk, ports, backup folder without touching code. |
| **MySQL listens on 127.0.0.1 only** | Database not reachable from the network — only the app talks to it. |

### 1.4 Architecture picture
```
Browser (PC / phone)
   │  HTTP(S)
   ▼
Node.js + Express  (src/server.js, port 8080)
   ├── auth.js      login, sessions, CSRF
   ├── uploads.js   chunked upload ──────────► data/partial/<id>.part ──► data/media/...
   ├── library.js   list/rename/move/trash, streaming ◄──── data/media, data/thumbs
   ├── backup.js    nightly: mysqldump + copy files ──► BACKUP_DIR
   └── db.js ─────► MySQL 8.4 (database media_store: users, sessions, folders, files, uploads, settings)
```

---

## Part 2 — Build order (what I did, in sequence)

1. **Project folder + packages** — `npm install express mysql2`.
2. **Install and configure MySQL** — winget install, create data dir, Windows service `MySQL84`, root password, database + app user.
3. **`.env` + `src/config.js`** — all settings in one place.
4. **`src/schema.sql`** — design the tables.
5. **`src/db.js`** — connection pool + auto-create tables.
6. **`src/util.js`** — small shared helpers (file types, disk space…).
7. **`src/auth.js`** — passwords, sessions, protection.
8. **`src/uploads.js`** — chunked resumable upload.
9. **`src/library.js`** — files, folders, streaming, trash.
10. **`src/backup.js`** — nightly backup.
11. **`src/server.js`** — wire everything together + scheduler.
12. **`scripts/`** — create-admin, backup, restore.
13. **`public/`** — login page, main page, app.js, style.css.
14. **Test** — API test with a temporary user, then a real browser test; fixed 3 bugs; cleaned up.

Rule I followed: **build from the bottom up** — database → helpers → features → server → UI. Each layer only uses the layers below it.

---

## Part 3 — Installing and configuring MySQL (step 2 in detail)

```powershell
winget install --id Oracle.MySQL --version 8.4.9        # copies program files only
```
winget does not configure MySQL, so I ran a script **as administrator**:
```powershell
# 1. config file  C:\ProgramData\MySQL\MySQL Server 8.4\my.ini
[mysqld]
basedir="C:/Program Files/MySQL/MySQL Server 8.4"
datadir="C:/ProgramData/MySQL/MySQL Server 8.4/Data"
port=3306
bind-address=127.0.0.1          # only this PC can connect
character-set-server=utf8mb4    # all languages + emoji in names

# 2. create the system tables / data folder
mysqld --defaults-file=my.ini --initialize-insecure     # root with empty password (fixed next)

# 3. register + start the Windows service
mysqld --install MySQL84 --defaults-file=my.ini
Set-Service MySQL84 -StartupType Automatic
Start-Service MySQL84
```
Then, immediately, secured it and created the app's own database and user:
```sql
ALTER USER 'root'@'localhost' IDENTIFIED BY '<random>';           -- saved in MYSQL_ROOT_PASSWORD.txt
CREATE DATABASE media_store CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'media_app'@'localhost' IDENTIFIED BY '<random>';     -- saved in .env
GRANT ALL PRIVILEGES ON media_store.* TO 'media_app'@'localhost';
```
**Why a separate `media_app` user?** Least privilege: the app can only touch `media_store`. Root is only for you (Workbench, exports).

Passwords were generated randomly with Node: `crypto.randomBytes(18).toString('base64url')`.

---

## Part 4 — Every file explained

### 4.1 `.env` and `src/config.js` — settings
`.env` holds values that differ per machine (DB password, storage drive, backup drive, port). Node 22 loads it with `node --env-file-if-exists=.env` (see `package.json` scripts). `config.js` reads `process.env`, applies defaults, and builds paths:
```js
dataDir:   DATA_DIR or ./data
mediaDir:  dataDir/media      // final files
thumbDir:  dataDir/thumbs     // preview JPEGs
partialDir:dataDir/partial    // uploads in progress
```
Every other file imports `config.js` — nothing else reads `process.env`.

### 4.2 `src/schema.sql` — the tables
| Table | Key columns | Notes |
|---|---|---|
| `users` | `username` UNIQUE, `password_hash` | Hash format `scrypt$<salt>$<hash>` |
| `sessions` | `token_hash` PK, `user_id`, `expires_at` | Only the **hash** of the cookie token is stored |
| `folders` | `name`, `parent_id`, `parent_key` | `parent_key = IFNULL(parent_id,0)` (generated column) so the UNIQUE(parent_key,name) rule also works for top-level folders (MySQL treats NULLs as distinct in UNIQUE) |
| `files` | `id` (UUID), `name`, `kind`, `ext`, `mime`, `size` BIGINT, `folder_id`, `storage_path`, `thumb_path`, `width`, `height`, `duration`, `fingerprint`, `uploaded_at`, `deleted_at` | `size` is BIGINT (files > 2 GB). Indexes on folder, date, fingerprint, deleted_at for fast filtering |
| `uploads` | `id`, `fingerprint` UNIQUE, `size`, `folder_id`, `user_id`, `updated_at` | One row per unfinished upload |
| `settings` | `name`, `value` (JSON text) | e.g. last backup result |

Foreign keys: deleting a folder sets `files.folder_id` to NULL; deleting a user removes their sessions.

### 4.3 `src/db.js` — talking to MySQL
- Creates a **connection pool** (`mysql2/promise`, 10 connections) — reusing connections is much faster than connecting per request.
- Sets every connection to **UTC** (`SET time_zone='+00:00'`) so times in the DB and in JavaScript agree.
- `migrate()` reads `schema.sql`, splits on `;`, runs each `CREATE TABLE IF NOT EXISTS` → tables are created automatically on first start, and nothing happens if they already exist.
- Helpers: `query(sql, params)`, `one(sql, params)`, `getSetting/setSetting`.
- **Always parameters (`?`), never string concatenation** → no SQL injection:
  ```js
  db.one('SELECT * FROM users WHERE username=?', [username])
  ```

### 4.4 `src/util.js` — shared helpers
- `TYPES` — allowed extensions → kind + MIME type.
- `sniff(bytes, ext)` — checks the **first bytes** of the file ("magic numbers"), so a `.txt` renamed to `.mp4` is rejected:
  - JPEG starts `FF D8 FF`, PNG `89 50 4E 47…`, WebP `RIFF….WEBP`, MP4/MOV has `ftyp` at byte 4, MKV starts `1A 45 DF A3`.
- `safeName()` — removes characters Windows doesn't allow (`<>:"/\|?*`), limits to 200 chars.
- `diskInfo()` — `fs.statfsSync()` gives total/free bytes of the drive → storage meter.
- `fileDto()` — converts a DB row into the JSON the browser gets (camelCase, no internal paths).
- `ah()` — wraps async route handlers so any error goes to the central error handler.

### 4.5 `src/auth.js` — login and security
- **Password hashing:** `crypto.scrypt(password, randomSalt, 64)` — slow on purpose, so stolen hashes are hard to crack. Compare with `timingSafeEqual`.
- **Sessions:** on login, 32 random bytes → cookie `sid`. DB stores `sha256(token)`, so a leaked DB can't be used to log in. Cookie flags: `HttpOnly` (JS can't read it), `SameSite=Strict` (not sent from other sites), `Secure` when on HTTPS.
- `attachUser` middleware: reads cookie → looks up session → sets `req.user`.
- `requireUser`: returns 401 if not logged in.
- **CSRF guard:** every POST/PATCH/DELETE must carry header `X-Requested-With: fetch`. Other websites can't add custom headers without permission, so they can't trigger actions with your cookie.
- **Login throttle:** 5 wrong passwords per IP → blocked 15 minutes.

### 4.6 `src/uploads.js` — chunked, resumable upload (the core)

**The protocol (4 endpoints):**
```
POST   /api/uploads        {name,size,lastModified,folderId}  → {id, offset}
PATCH  /api/uploads/:id    body = raw bytes, header Upload-Offset → {offset}  or {done, file}
GET    /api/uploads        list my unfinished uploads
DELETE /api/uploads/:id    discard one
```

**Step by step:**
1. **Start (POST).** Server validates name/size/type, then makes a **fingerprint** = `sha256(userId | name | size | lastModified | folderId)`.
   - Fingerprint already in `files` → "already uploaded" (handles a lost final response).
   - Fingerprint in `uploads` → return that upload's id and **offset = current size of the .part file** → this is how resume works, even after closing the browser.
   - Otherwise: check free disk space (refuse if it would leave < 2 GB), create empty `partial/<id>.part`, insert row.
2. **Send pieces (PATCH).** Browser sends 8 MB with header `Upload-Offset`. Server checks:
   - offset == real size of the .part file (else `409` + correct offset, browser jumps there),
   - not already receiving another piece for this upload (`busy` set),
   - piece doesn't exceed the file size or 64 MB.
   Then **streams** the request body straight into the file (`fs.createWriteStream(p, {flags:'a'})` = append) — the 8 MB is never fully held in memory.
3. **Interrupted?** Whatever bytes arrived are already on disk and in order. Next attempt asks/gets the new offset and continues. The server always trusts **the file size on disk**, never a number in the DB — so a crash can't make them disagree.
4. **Last piece → `finalize()`:** read first 64 bytes → `sniff()`; rename `.part` → `media/videos|images/YYYY/MM/<uuid>.<ext>` (rename = instant, same drive); insert into `files`; delete the `uploads` row.
5. **Cleanup** (daily): unfinished uploads untouched for 7 days and orphan `.part` files are removed.

**Windows detail I handled:** wait for the write stream's `close` event before stat/rename — Windows can't rename a file that is still open.

### 4.7 `src/library.js` — browsing, folders, streaming
- `GET /api/files?q=&kind=&folder=&sort=&page=` builds a `WHERE` from the filters (all parameterised; `LIKE` with escaped `%`/`_`), returns 60 per page + total.
- `PATCH /api/files/:id` — rename (extension is kept so the type never changes) and/or move (`folder_id`).
- `DELETE /api/files/:id` → sets `deleted_at` (Trash). `?permanent=1` on a trashed file deletes the disk file + thumbnail + row.
- `POST /api/files/:id/restore`, `POST /api/trash/empty`.
- Folders: create, rename, move (with a loop check so a folder can't go inside itself), delete only if empty.
- `POST /api/files/:id/thumb` — receives the browser-made JPEG (max 3 MB, checks it starts with `FF D8`), saves `thumbs/<id>.jpg`, stores width/height/duration.
- **Streaming:** `GET /media/:id` → `res.sendFile()`. Express supports **Range requests**: the video player asks `Range: bytes=500000000-`, server answers `206 Partial Content` with just that part → instant start and seeking, no full download. `?download=1` → `res.download()` with the real file name.

### 4.8 `src/backup.js` — nightly backup
1. Check `BACKUP_DIR`'s drive is connected; write a lock file (no two backups at once).
2. **Database:** run `mysqldump --single-transaction media_store` (consistent snapshot without locking the app), gzip it → `db/media_store-YYYY-MM-DD_HHMM.sql.gz`. Credentials passed via a temporary option file, not the command line (so they don't show in the process list).
3. Also save the `files` table as JSON → used to restore a single file.
4. **Files:** walk `media/` and `thumbs/`, copy only files missing (or different size) in the backup. Because media files never change (UUID names), this is a correct and fast incremental mirror. Copy to `.tmp` then rename → no half-copied files.
5. Keep last 14 DB snapshots; save the result in `settings` → shown in the sidebar.
Files deleted from the app **stay** in the backup — protection against mistakes.

### 4.9 `src/server.js` — wiring it together
Order of middleware matters:
```
security headers (CSP, nosniff, no framing)
→ attachUser (read cookie)
→ CSRF guard on /api
→ /api/login, /api/logout          (public)
→ requireUser                       (everything below needs login)
→ /api/me, /api/password, /api/stats, /api/backup/run
→ /api/uploads/*  (uploads.js)
→ /api/*          (library.js)
→ /media, /thumbs (login required)
→ /  → index.html if logged in, else redirect to /login.html
→ static files from public/
→ error handler (JSON error, logs 500s)
```
**Scheduler** (every minute): once a day clean partials, purge 30-day-old Trash, delete expired sessions; warn in the console if disk ≥ 80%; run the backup once per day at/after `BACKUP_HOUR` (so it catches up if the PC was off at 2 AM).
**Startup:** run `migrate()` (clear message if MySQL is down), warn if no admin exists, optional HTTPS if `TLS_CERT`/`TLS_KEY` are set, long request timeout for slow uploads.

### 4.10 `scripts/`
- `create-admin.js` — asks the password (shows `*`), hashes it, inserts the user or resets the password if it exists.
- `backup.js` — runs the same backup as the server, for Task Scheduler or manual use.
- `restore.js` — `list` snapshots · `file <name|id>` copies the media file back from the backup and re-adds/undeletes its row · `full [snapshot]` loads the SQL dump with `mysql` and copies back all missing files.

### 4.11 `public/` — the web pages
- `login.html` + `login.js` — form → `POST /api/login` → go to `/`.
- `index.html` — layout: header (search, filters, Upload), sidebar (storage, folders, backup), grid, upload panel, viewer dialog.
- `app.js` — all browser logic, no framework:
  - `h()` — tiny helper to create elements safely (`textContent`, never `innerHTML` → no script injection through file names).
  - `api()` — `fetch` wrapper adding the CSRF header, JSON, and redirect to login on 401.
  - **Library:** `loadFolders()`, `loadPage()` (paging with "Load more"), `card()` for each file, hover-to-preview for videos.
  - **Uploader** — class `UploadTask` per file:
    - `run()` loop: start → send 8 MB with `XMLHttpRequest` (used instead of `fetch` because it reports **upload progress**) → update bar, speed, time left.
    - Errors: `409` → jump to server's offset; network error → retry after 1, 2, 4… up to 30 s, waits for the network to come back; `404` → start again; not allowed/disk full → stop with message.
    - Pause = abort the current request; Resume = continue from the server's offset.
    - Max 2 files upload at the same time; others wait in the queue.
    - On finish: build thumbnail with `<canvas>` (image: `createImageBitmap`; video: seek to ~1.5 s and draw the frame), upload it.
  - Drag & drop anywhere on the page; warning if you close the tab during an upload.
  - **Viewer:** `<video controls src="/media/id">` or `<img>`; info panel; Download / Rename / Move / Delete or Restore / Delete forever in Trash; ← → keys.
- `style.css` — light + dark mode (follows Windows setting), phone layout under 800 px.

---

## Part 5 — What happens when… (request walkthroughs)

**You log in**
```
login.js → POST /api/login {username,password} + X-Requested-With
server: throttle check → SELECT user → scrypt verify → INSERT session(token hash)
       → Set-Cookie: sid=…; HttpOnly; SameSite=Strict → browser goes to /
```

**You upload a 2 GB video and Wi-Fi drops at 40%**
```
app.js  POST /api/uploads → {id, offset:0}
        PATCH 8 MB × ~100 … (each appended to partial/<id>.part)
        Wi-Fi off → XHR error → "Retrying in 1s/2s/4s…"
        Wi-Fi on  → PATCH with Upload-Offset=800 MB
server  file size is 812 MB (part of the last piece arrived) → 409 {offset: 812 MB}
app.js  jumps to 812 MB → continues → last piece
server  finalize: sniff ✓ → rename to media/videos/2026/11/<uuid>.mp4 → INSERT files
app.js  makes thumbnail from the local file → POST /api/files/<id>/thumb → grid refreshes
```

**You press play and jump to minute 30**
```
<video src="/media/<id>"> → GET with Range: bytes=0-   → 206, first part, playback starts
seek → GET Range: bytes=1200000000- → 206, only from that point
```

**You delete a file**
```
DELETE /api/files/<id> → UPDATE deleted_at=now  (file still on disk, in Trash)
Trash → Delete forever → file + thumbnail removed from disk, row deleted
30 days in Trash → scheduler purges automatically
Backup still has a copy → npm run restore -- file "<name>"
```

---

## Part 6 — How I tested

1. **Start-up test:** `npm start` → connected to MySQL, 6 tables created, login page 200, `/api/me` 401 without login, wrong password 401.
2. **API test** with a temporary user (script with `fetch`): login → stats → create folder → start upload → send 8 MB → ask again (got offset 8 MB = resume works) → send with wrong offset (got 409) → send rest (done) → list → **Range request returned 206** → rename → trash → delete forever → delete folder → logout. All passed.
3. **Browser test** (headless Chromium): logged in, uploaded a generated PNG through the real file input, checked thumbnail + viewer, read the console. Found and fixed:
   - Content-Security-Policy blocked the inline style for folder indentation → set it via `style.setProperty`.
   - Folder list printed as `[object HTMLDivElement]` → missing `...` spread.
   - Missing favicon (404) → added `favicon.svg`.
4. Removed all test users, files and folders.
5. You tested: created admin, uploaded 5 images into folder test20, viewed them in Workbench, exported the DB.

---

## Part 7 — Build it again from scratch (checklist)

1. Install Node.js 22+ and MySQL Server 8.4 (configure service, root password).
2. In Workbench or `mysql`: create database `media_store` + user `media_app` with rights on it.
3. Copy the `media-store` folder (without `node_modules`, `data`), run `npm install`.
4. Create `.env` from `.env.example`; set `DB_PASSWORD`, `DATA_DIR`, `BACKUP_DIR`.
5. `npm run create-admin -- admin`
6. `npm start` → http://localhost:8080
7. Firewall rule for LAN, or Cloudflare Tunnel for the internet (README sections 6–7).

## Part 8 — How to extend it (examples)

| You want | Change |
|---|---|
| New file type (e.g. GIF) | `TYPES` + `sniff()` in `src/util.js`, `ALLOWED` in `public/app.js`, `accept=` in `index.html` |
| New column (e.g. `description`) | `ALTER TABLE files ADD description TEXT` in Workbench + add to `schema.sql`, `fileDto()`, the PATCH route, and the viewer in `app.js` |
| More users with roles | Add `role` column to `users`, check it in a middleware like `requireUser` |
| Download folder as ZIP | New route in `library.js` that streams a ZIP (e.g. `archiver` package) + button in `app.js` |
| Bigger/smaller pieces | `CHUNK` in `public/app.js` (keep < 100 MB for Cloudflare) |
