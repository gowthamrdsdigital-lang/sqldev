'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('./config');

const BIN = 'application/octet-stream';

// Every allowed extension, grouped by kind. kind -> { folder on disk, label, ext -> MIME type }
const KINDS = {
  video: { folder: 'videos', label: 'Videos', exts: {
    mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
    avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', mts: 'video/mp2t', m2ts: 'video/mp2t', '3gp': 'video/3gpp' } },
  image: { folder: 'images', label: 'Images', exts: {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
    avif: 'image/avif', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff', heic: 'image/heic', heif: 'image/heif' } },
  audio: { folder: 'audio', label: 'Audio', exts: {
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg' } },
  design: { folder: 'design', label: 'Design files', exts: {
    psd: BIN, psb: BIN, ai: BIN, eps: BIN, indd: BIN, idml: BIN, xd: BIN, fig: BIN, sketch: BIN, cdr: BIN,
    aep: BIN, prproj: BIN, drp: BIN, blend: BIN, c4d: BIN } },
  document: { folder: 'documents', label: 'Documents', exts: {
    pdf: 'application/pdf', doc: BIN, docx: BIN, xls: BIN, xlsx: BIN, ppt: BIN, pptx: BIN, odt: BIN, ods: BIN, odp: BIN,
    rtf: BIN, txt: 'text/plain', csv: 'text/plain', md: 'text/plain', srt: 'text/plain', vtt: 'text/plain' } },
  archive: { folder: 'archives', label: 'Archives', exts: { zip: 'application/zip', rar: BIN, '7z': BIN } },
  font: { folder: 'fonts', label: 'Fonts', exts: { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' } },
  other: { folder: 'other', label: 'Other', exts: { cube: 'text/plain', xmp: 'text/plain', lut: 'text/plain' } },
};

const EXT_INFO = {};
for (const [kind, k] of Object.entries(KINDS)) for (const [ext, mime] of Object.entries(k.exts)) EXT_INFO[ext] = { kind, mime };

function typeFor(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  const t = EXT_INFO[ext];
  return t ? { ext, kind: t.kind, mime: t.mime } : null;
}

// Types the browser can show inline safely. Everything else is always sent as a download.
const INLINE_EXTS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'svg',
  'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'pdf', 'txt', 'csv', 'md', 'srt', 'vtt']);

// Check the first bytes ("magic number") so e.g. a renamed .exe cannot pass as .mp4.
const s = (b, from, to) => b.toString('latin1', from, to);
const isFtyp = b => ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(s(b, 4, 8));
const isEbml = b => b.length >= 4 && b.readUInt32BE(0) === 0x1a45dfa3;
const isZip = b => b[0] === 0x50 && b[1] === 0x4b;
const SIGNATURES = {
  jpg: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  png: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  webp: b => s(b, 0, 4) === 'RIFF' && s(b, 8, 12) === 'WEBP',
  gif: b => s(b, 0, 4) === 'GIF8',
  bmp: b => s(b, 0, 2) === 'BM',
  mp4: isFtyp, m4v: isFtyp, mov: isFtyp, '3gp': isFtyp, m4a: isFtyp, heic: isFtyp, heif: isFtyp, avif: isFtyp,
  mkv: isEbml, webm: isEbml,
  avi: b => s(b, 0, 4) === 'RIFF' && s(b, 8, 12) === 'AVI ',
  wav: b => s(b, 0, 4) === 'RIFF' && s(b, 8, 12) === 'WAVE',
  mp3: b => s(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
  flac: b => s(b, 0, 4) === 'fLaC',
  ogg: b => s(b, 0, 4) === 'OggS',
  pdf: b => s(b, 0, 1024).includes('%PDF'),
  psd: b => s(b, 0, 4) === '8BPS', psb: b => s(b, 0, 4) === '8BPS',
  zip: isZip, docx: isZip, xlsx: isZip, pptx: isZip, idml: isZip,
  rar: b => s(b, 0, 4) === 'Rar!',
  '7z': b => b.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])),
};
SIGNATURES.jpeg = SIGNATURES.jpg;

function sniff(b, ext) {
  const check = SIGNATURES[ext];
  if (check) return check(b);
  return !(b[0] === 0x4d && b[1] === 0x5a); // no known signature: just refuse Windows programs ("MZ")
}

const BAD_CHARS = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
function safeName(n) {
  if (typeof n !== 'string') return null;
  n = n.normalize('NFC').replace(BAD_CHARS, '_').trim().replace(/[. ]+$/, '');
  if (!n || n.length > 200) return null;
  return n;
}

function diskInfo(dir = cfg.mediaDir) {
  const st = fs.statfsSync(dir);
  const total = st.blocks * st.bsize;
  const free = st.bavail * st.bsize;
  return { total, free, used: total - free, pct: total ? ((total - free) / total) * 100 : 0 };
}

const sha256 = x => crypto.createHash('sha256').update(x).digest('hex');
function fmtBytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
const httpErr = (status, message, extra) => Object.assign(new Error(message), { status }, extra);
const iso = d => (d ? new Date(d).toISOString() : null);

function fileDto(r) {
  return {
    id: r.id, name: r.name, kind: r.kind, ext: r.ext, mime: r.mime, size: Number(r.size),
    folderId: r.folder_id, hasThumb: !!r.thumb_path, width: r.width, height: r.height, duration: r.duration,
    uploadedAt: iso(r.uploaded_at), deletedAt: iso(r.deleted_at),
    uploadedBy: r.uploaded_by, uploaderName: r.uploader_name || null,
    webStatus: r.web_status || null,
    webVariants: r.web_heights ? String(r.web_heights).split(',').filter(Boolean).map(Number) : [],
  };
}

// Wrap async route handlers so rejections reach the error middleware.
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { KINDS, EXT_INFO, INLINE_EXTS, typeFor, sniff, safeName, diskInfo, sha256, fmtBytes, httpErr, fileDto, ah, iso };
