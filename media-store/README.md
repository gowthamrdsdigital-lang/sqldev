# Media Store — Guide

A web app to upload videos (MP4, MKV, MOV) and images (JPG, PNG, WebP) to the disk of this PC, organise them in folders, play/view them in the browser, track disk space, and back up nightly to an external drive.

---

## 1. What we did (summary)

| Step | What | How |
|---|---|---|
| 1 | Installed **MySQL Server 8.4 LTS** (Community, free) | `winget install Oracle.MySQL` |
| 2 | Set MySQL up as a Windows service **MySQL84** (starts with Windows, port 3306, only reachable from this PC) | Config file `C:\ProgramData\MySQL\MySQL Server 8.4\my.ini`, data in `...\Data` |
| 3 | Set the **root password** and created database **`media_store`** + user **`media_app`** (rights on that database only) | Root password is in `MYSQL_ROOT_PASSWORD.txt`, app password in `.env` |
| 4 | Built the app with **Node.js 22 + Express**, MySQL driver **mysql2** | Code in `src/` (server) and `public/` (web pages) |
| 5 | The app creates its tables automatically on start | `src/schema.sql` |
| 6 | Tested start-up: server runs, MySQL connects, 6 tables created, login required | `npm start` |

**Workbench:** open MySQL Workbench → new connection → `localhost`, port `3306`, user `root`, password from `MYSQL_ROOT_PASSWORD.txt` → schema `media_store`.

---

## 2. How it works

```
Browser ──► Node.js app (port 8080) ──► MySQL (file details: name, size, folder, path…)
                    │
                    └──► Disk: DATA_DIR\media\...   (the actual video/image files)
```

- **MySQL stores only the details** of each file (~1 KB per file). Videos and images are normal files on disk, so capacity = your disk size.
- Files on disk are named by a unique id (`videos/2026/11/<uuid>.mp4`). Renaming or moving a file only changes MySQL — the file on disk is never touched, so it is fast and safe.

### Folder layout on disk (`DATA_DIR`)
```
data\
  media\videos\2026\11\<uuid>.mp4
  media\images\2026\11\<uuid>.jpg
  thumbs\<uuid>.jpg          small preview images
  partial\<uuid>.part        uploads in progress
```

### Database tables
| Table | Purpose |
|---|---|
| `users` | admin logins (passwords hashed with scrypt, never stored in plain text) |
| `sessions` | who is logged in (cookie, 7 days) |
| `folders` | folder tree (`parent_id` for sub-folders) |
| `files` | every video/image: name, type, size, folder, disk path, thumbnail, width/height, duration, upload date, `deleted_at` (Trash) |
| `uploads` | uploads not finished yet (for resume) |
| `settings` | last backup status |

### Upload (chunked + resumable) — `src/uploads.js`, `public/app.js`
1. Browser sends name + size → server creates a row in `uploads` and returns an id + **offset** (bytes it already has).
2. Browser sends the file in **8 MB pieces**; server appends each piece to `partial\<id>.part`. Progress bar = bytes sent.
3. Connection drops → browser retries automatically (1 s, 2 s, 4 s … up to 30 s), asks for the offset, continues from there.
4. Page closed / PC restarted → select the **same file again into the same folder** → it continues where it stopped (the page also lists unfinished uploads).
5. Last piece → server checks the file content really is a video/image (not just the extension), moves it to `media\...`, adds a row in `files`.
6. Browser makes a thumbnail (video frame at ~1.5 s or a small copy of the image) and uploads it.

### Playing videos — `src/library.js`
The server supports HTTP **Range** requests, so the browser's video player streams and seeks without downloading the whole file.
Note: MP4 (H.264) plays everywhere. MKV/MOV with HEVC (H.265) may not play in some browsers — the app shows a message and you can still download.

### Other features
- **Search / filter / sort**: name search, Videos/Images, newest/oldest/name/size.
- **Rename, Move, Download, Delete** in the viewer. Delete → **Trash** (restore possible), auto-removed after 30 days.
- **Storage meter** (left side): used/free disk; red warning at **80%** full. Uploads are refused if they would leave less than 2 GB free.
- **Backup** (`src/backup.js`): every night at 2:00 (or the first time the PC is on after that), it saves
  - a full **mysqldump** of the database (`BACKUP_DIR\db\media_store-DATE.sql.gz`, last 14 kept),
  - a JSON list of files (for restoring single files),
  - a copy of all new media + thumbnails (`BACKUP_DIR\media`, `BACKUP_DIR\thumbs`).
- **Security**: login required for everything, hashed passwords, HttpOnly + SameSite cookies, CSRF protection, 5 wrong logins → 15 min block, security headers, MySQL only listens on 127.0.0.1.

---

## 3. Code map (where to make changes)

| File | What it does |
|---|---|
| `.env` | All settings (DB, storage folder, backup, port) |
| `src/server.js` | Starts the app, login/logout, stats, backup button, nightly scheduler |
| `src/config.js` | Reads `.env`, default values |
| `src/db.js` | MySQL connection pool, runs `schema.sql` |
| `src/schema.sql` | Table definitions (open in Workbench) |
| `src/auth.js` | Passwords, sessions, CSRF, login throttle |
| `src/uploads.js` | Chunked/resumable upload |
| `src/library.js` | Files, folders, trash, streaming, thumbnails |
| `src/backup.js` | Nightly backup |
| `src/util.js` | Allowed file types, file-content check, disk space |
| `scripts/create-admin.js` | Create admin / reset password |
| `scripts/backup.js`, `scripts/restore.js` | Run backup / restore from the command line |
| `public/index.html`, `app.js`, `style.css` | Main page (library, uploader, viewer) |
| `public/login.html`, `login.js` | Login page |

Common changes:
- **Allow another file type** → `TYPES` and `sniff()` in `src/util.js`, `ALLOWED` in `public/app.js`, `accept=` in `public/index.html`.
- **Chunk size** → `CHUNK` in `public/app.js` (keep under 100 MB for Cloudflare).
- **Alert %, trash days, backup time** → `.env`.

---

## 4. Run it

Open a terminal in `media-store`:

```powershell
npm install                          # only once (already done)
npm run create-admin -- admin        # create the admin login (asks for a password, min 10 chars)
npm start                            # start the app
```
Open **http://localhost:8080** (other PCs on the network: `http://<this-PC-IP>:8080` — run `ipconfig` to find the IP).

**Move storage to a bigger drive:** set `DATA_DIR=D:\MediaStore` in `.env` before uploading (or stop the app, move the `data` folder, then change `DATA_DIR`).

**Enable backup:** plug in the external drive and set `BACKUP_DIR=E:\MediaBackup` in `.env`, restart the app.

---

## 5. Test checklist (matches the success criteria)

| # | Test | Expected |
|---|---|---|
| 1 | Log in with wrong password, then right one | Error, then library opens |
| 2 | Upload a large video (1 GB+) and an image together | Two progress bars; both appear in the library with thumbnails |
| 3 | **Resume:** start a big upload, at ~30% turn Wi-Fi off for 20 s, turn it on | Shows "Connection problem, retrying…", continues from ~30%, not 0% |
| 4 | **Resume after closing:** start a big upload, close the tab at ~40%, reopen, select the same file | "1 unfinished upload" note; continues from ~40% |
| 5 | Click a video | Plays immediately; you can jump to the middle (no full download) |
| 6 | Create folder, Move a file into it, Rename it, Search for it | All work |
| 7 | Delete → open Trash → Restore | File comes back |
| 8 | Look at "Storage" on the left | Used / free disk shown |
| 9 | Upload a `.txt` renamed to `.mp4` | Rejected: "not a valid .mp4 file" |
| 10 | **Backup + restore:** set `BACKUP_DIR`, click **Back up now**; delete a file and "Delete forever" in Trash; then run `npm run restore -- file "<file name>"` | File is back in the library and plays |

Restore commands:
```powershell
npm run restore -- list                 # list database snapshots
npm run restore -- file "holiday.mp4"   # restore one file (by name or id)
npm run restore -- full                 # restore everything (stop the app first!)
```

---

## 6. Keep it running

- **Start automatically with Windows:** Task Scheduler → Create Task → "At startup" → Action: `cmd /c cd /d C:\Users\Gowtham\Desktop\SQLDEV\media-store && npm start` → tick "Run whether user is logged on or not".
- MySQL already starts automatically (service `MySQL84`).
- Use a UPS so power cuts don't corrupt uploads or the database.
- Windows Firewall: allow port 8080 on the **Private** network only (for LAN access). Not needed when using Cloudflare Tunnel.

---

## 7. Put it online with your domain (Cloudflare Tunnel, free)

1. Add your domain to Cloudflare (change nameservers at your registrar).
2. Cloudflare dashboard → **Zero Trust → Networks → Tunnels → Create tunnel** (Cloudflared) → copy the token.
3. On this PC (Admin PowerShell):
   ```powershell
   winget install --id Cloudflare.cloudflared
   cloudflared.exe service install <TOKEN>
   ```
4. In the tunnel → **Public Hostname** → `media.yourdomain.com` → Service `HTTP` → `localhost:8080`.
5. In `.env`: `HOST=127.0.0.1` and `TRUST_PROXY=1`, restart the app.
6. Recommended: **Zero Trust → Access → Applications** → protect `media.yourdomain.com`, allow only your team's emails.

Limits: 100 MB per request (fine, we upload in 8 MB pieces), ~100 s per request, and remote viewing speed = your internet upload speed.

---

## New in version 2 (team edition)

| Feature | How to use |
|---|---|
| **Team users + roles** | Top-right menu → **Team members** (admins only). Add people with a username + password and a role: **Admin** (everything, team, delete forever, backup), **Editor** (upload, rename, move, delete to Trash), **Viewer** (view + download only). Deactivate people who leave; delete users who never uploaded. |
| **All creative file types** | Videos (MP4, MOV, MKV, WebM, AVI…), images (JPG, PNG, WebP, GIF, HEIC, TIFF, SVG…), audio (MP3, WAV…), design (PSD, AI, EPS, INDD, XD, Figma, AEP, PRPROJ…), documents (PDF, Word, Excel, PowerPoint, TXT, SRT…), ZIP/RAR/7z, fonts. |
| **Video browser versions** | FFmpeg converts every video in the background to MP4 (H.264) at 1080p + 720p (short side, so vertical reels stay sharp). Plays in every browser incl. iPhone HEVC. Original is never changed; **Download** always gives the original. Settings in `.env`: `VIDEO_VARIANTS`, `CONVERT_HOURS` (e.g. `19-8` = only at night). |
| **View / Download / Delete on every file** | Hover a card (or see the Actions column in list view). |
| **Multi-select** | Tick the box on cards (Shift = range, Ctrl+A = all, Esc = clear) → Download as ZIP, Move, Delete. |
| **Download a folder as ZIP** | Open a folder → **Download folder** (includes sub-folders, real file names). |
| **Size details** | Folder / view totals in the header, folder size on hover in the sidebar, selected size in the selection bar, per-person totals in Team, storage breakdown by type, original vs browser-version sizes in the viewer. |
| **Uploaded by** | Every file shows who uploaded it; filter with **Everyone ▾** or **My uploads**. |
| **Grid / list view** | Buttons next to the filters. |
