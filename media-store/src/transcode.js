'use strict';
// Background worker (one file at a time, low CPU priority):
//  - images + videos: read width/height/duration, make a thumbnail if the browser didn't
//  - videos: make browser-friendly MP4 versions (H.264 + AAC, "fast start") at 1080p / 720p,
//    named data/web/<id>_<size>.mp4. Size = the SHORT side, so vertical reels keep their quality.
// The original file is never changed.
// web_status: pending -> processing -> ready | failed   ('skipped' = nothing to do for this type)
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const cfg = require('./config');
const db = require('./db');

let available = null; // null = not checked yet
let busy = false;
let current = null;

function run(cmd, args, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { windowsHide: true });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not critical */ }
    let out = '';
    let err = '';
    if (capture) child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err = (err + d).slice(-8000); });
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve(out)
      : reject(new Error(err.trim().split('\n').slice(-2).join(' | ') || `${path.basename(cmd)} exited with ${code}`))));
  });
}

async function checkAvailable() {
  try {
    await run(cfg.ffmpeg, ['-hide_banner', '-version']);
    await run(cfg.ffprobe, ['-hide_banner', '-version']);
    available = true;
  } catch (e) {
    available = false;
    console.warn(`[convert] FFmpeg not found (${e.message}). Set FFMPEG_PATH / FFPROBE_PATH in .env. Videos will play as uploaded.`);
  }
  return available;
}

async function probe(file) {
  const json = JSON.parse(await run(cfg.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { capture: true }));
  const v = (json.streams || []).find(st => st.codec_type === 'video' && st.disposition?.attached_pic !== 1);
  const a = (json.streams || []).find(st => st.codec_type === 'audio');
  let rotation = 0;
  if (v) {
    const sd = (v.side_data_list || []).find(x => x.rotation !== undefined);
    rotation = Math.abs(Number(sd ? sd.rotation : v.tags?.rotate || 0)) % 180;
  }
  const w = v ? (rotation === 90 ? v.height : v.width) : null;
  const h = v ? (rotation === 90 ? v.width : v.height) : null;
  const duration = Number(json.format?.duration || v?.duration || 0) || null;
  return { w, h, duration, vcodec: v?.codec_name, pixfmt: v?.pix_fmt, acodec: a?.codec_name || null, format: json.format?.format_name || '' };
}

const webPath = (id, label) => path.join(cfg.webDir, `${id}_${label}.mp4`);

async function makeThumb(src, id, isVideo, duration) {
  const out = path.join(cfg.thumbDir, `${id}.jpg`);
  const args = ['-y', '-v', 'error'];
  if (isVideo) args.push('-ss', String(duration ? Math.min(1.5, duration / 10) : 0));
  args.push('-i', src, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '4', out);
  await run(cfg.ffmpeg, args);
  return `${id}.jpg`;
}

async function convertVideo(f, src, info) {
  const shortSide = Math.min(info.w, info.h);
  const targets = cfg.videoVariants.filter(t => t <= shortSide + 16);
  if (!targets.length) targets.push(Math.floor(shortSide / 2) * 2); // small video: one version at its own size

  // Already browser-friendly (H.264 8-bit in MP4/MOV, AAC/MP3 audio)? Then the first version is a fast copy.
  const copyOk = info.vcodec === 'h264' && ['yuv420p', 'yuvj420p'].includes(info.pixfmt)
    && /mp4|mov/.test(info.format) && (!info.acodec || ['aac', 'mp3'].includes(info.acodec));

  const done = [];
  for (const [i, t] of targets.entries()) {
    const out = webPath(f.id, t);
    const tmp = `${out}.tmp`;
    const label = t;
    let args;
    if (i === 0 && copyOk && shortSide <= t + 16) {
      args = ['-y', '-v', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', '-f', 'mp4', tmp];
    } else {
      // Scale so the SHORT side is t pixels (works for landscape and vertical videos).
      const scale = `scale='if(gt(iw,ih),-2,min(${t},iw))':'if(gt(iw,ih),min(${t},ih),-2)'`;
      args = ['-y', '-v', 'error', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-vf', scale,
        '-c:v', 'libx264', '-preset', cfg.ffPreset, '-crf', '23', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
        '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4', tmp];
    }
    current = { id: f.id, name: f.name, step: `${label}p` };
    await run(cfg.ffmpeg, args);
    await fsp.rename(tmp, out);
    done.push(label);
    await db.query('UPDATE files SET web_heights=? WHERE id=?', [done.join(','), f.id]); // first version usable right away
  }
  return done;
}

async function processFile(f) {
  const src = path.join(cfg.mediaDir, f.storage_path);
  if (!fs.existsSync(src)) throw new Error('Original file is missing on disk');
  const isVideo = f.kind === 'video';
  current = { id: f.id, name: f.name, step: 'reading' };

  let info = null;
  try { info = await probe(src); } catch (e) { if (isVideo) throw e; }
  if (info && info.w) {
    await db.query('UPDATE files SET width=?, height=?, duration=COALESCE(?, duration) WHERE id=?',
      [info.w, info.h, isVideo ? info.duration : null, f.id]);
  }
  if (!f.thumb_path) {
    try {
      const thumb = await makeThumb(src, f.id, isVideo, info?.duration);
      await db.query('UPDATE files SET thumb_path=? WHERE id=?', [thumb, f.id]);
    } catch (e) { if (!isVideo) throw e; }
  }
  if (isVideo) {
    if (!info || !info.w) throw new Error('No video stream found');
    await convertVideo(f, src, info);
  }
}

function inConvertHours() {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(cfg.convertHours.trim());
  if (!m) return true;
  const [from, to, h] = [Number(m[1]), Number(m[2]), new Date().getHours()];
  return from <= to ? h >= from && h < to : h >= from || h < to;
}

async function kick() {
  if (busy) return;
  if (available === null) await checkAvailable();
  if (!available || !inConvertHours()) return;
  busy = true;
  try {
    for (;;) {
      const f = await db.one("SELECT * FROM files WHERE web_status='pending' AND deleted_at IS NULL ORDER BY uploaded_at LIMIT 1");
      if (!f) break;
      await db.query("UPDATE files SET web_status='processing', web_error=NULL WHERE id=?", [f.id]);
      const t0 = Date.now();
      try {
        await processFile(f);
        await db.query("UPDATE files SET web_status='ready' WHERE id=?", [f.id]);
        console.log(`[convert] ${f.name}: done in ${Math.round((Date.now() - t0) / 1000)} s`);
      } catch (e) {
        await db.query("UPDATE files SET web_status='failed', web_error=? WHERE id=?", [String(e.message).slice(0, 490), f.id]);
        console.warn(`[convert] ${f.name}: failed - ${e.message}`);
      }
      if (!inConvertHours()) break;
    }
  } catch (e) {
    console.error('[convert]', e.message);
  } finally {
    busy = false;
    current = null;
  }
}

// On start-up: anything left "processing" by a crash or restart goes back in the queue.
async function init() {
  await db.query("UPDATE files SET web_status='pending' WHERE web_status='processing'");
  for (const f of await fsp.readdir(cfg.webDir).catch(() => [])) {
    if (f.endsWith('.tmp')) await fsp.rm(path.join(cfg.webDir, f), { force: true }).catch(() => {});
  }
  await checkAvailable();
}

async function removeVersions(f) {
  for (const label of String(f.web_heights || '').split(',').filter(Boolean)) {
    await fsp.rm(webPath(f.id, label), { force: true }).catch(() => {});
  }
}

const status = () => ({ available, busy, current, hours: cfg.convertHours || 'any time' });

module.exports = { init, kick, status, webPath, removeVersions };
