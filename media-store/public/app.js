'use strict';
/* Media Store front end: library, folders, team, resumable uploader, viewer. No framework, no build step. */

// ================================================================ helpers
const $ = s => document.querySelector(s);
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') { for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val); } // CSP-safe
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
// replaceChildren() that skips null/false (optional rows)
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));

// Small line-icon set (24x24, stroke). "c:" circle, "r:" rect, "p:" polyline, "g:" polygon, "e:" ellipse, else path.
const ICONS = {
  search: ['c:11,11,8', 'm21 21-4.3-4.3'],
  upload: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'p:17 8 12 3 7 8', 'M12 3v12'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'p:7 10 12 15 17 10', 'M12 15V3'],
  folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
  'folder-plus': ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z', 'M12 10v6', 'M9 13h6'],
  move: ['M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1', 'M2 13h10', 'm9 16 3-3-3-3'],
  grid: ['r:3,3,7,7,1', 'r:14,3,7,7,1', 'r:14,14,7,7,1', 'r:3,14,7,7,1'],
  list: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
  trash: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2'],
  files: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4'],
  file: ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4'],
  inbox: ['p:22 12 16 12 14 15 10 15 8 12 2 12', 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'],
  user: ['c:12,8,4', 'M20 21a8 8 0 0 0-16 0'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'c:9,7,4', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  check: ['M20 6 9 17l-5-5'],
  pencil: ['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'],
  restore: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  play: ['g:6 3 20 12 6 21 6 3'],
  image: ['r:3,3,18,18,2', 'c:9,9,2', 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'],
  film: ['r:2,2,20,20,2.5', 'M7 2v20', 'M17 2v20', 'M2 12h20', 'M2 7h5', 'M2 17h5', 'M17 17h5', 'M17 7h5'],
  music: ['M9 18V5l12-2v13', 'c:6,18,3', 'c:18,16,3'],
  pen: ['m12 19 7-7 3 3-7 7-3-3z', 'm18 13-1.5-7.5L2 2l3.5 14.5L13 18l5-5z', 'm2 2 7.586 7.586', 'c:11,11,2'],
  'file-text': ['M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z', 'M14 2v4a2 2 0 0 0 2 2h4', 'M10 9H8', 'M16 13H8', 'M16 17H8'],
  archive: ['r:2,3,20,5,1', 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8', 'M10 12h4'],
  type: ['p:4 7 4 4 20 4 20 7', 'M9 20h6', 'M12 4v16'],
  database: ['e:12,5,9,3', 'M3 5v14a9 3 0 0 0 18 0V5', 'M3 12a9 3 0 0 0 18 0'],
  shield: ['M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'],
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  'chevron-left': ['m15 18-6-6 6-6'],
  'chevron-right': ['m9 18 6-6-6-6'],
  'chevron-down': ['m6 9 6 6 6-6'],
  logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'm16 17 5-5-5-5', 'M21 12H9'],
  key: ['c:7.5,15.5,5.5', 'm21 2-9.6 9.6', 'm15.5 7.5 3 3L22 7l-3-3'],
  plus: ['M5 12h14', 'M12 5v14'],
  alert: ['c:12,12,10', 'M12 8v4', 'M12 16h.01'],
  loader: ['M21 12a9 9 0 1 1-6.219-8.56'],
  eye: ['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', 'c:12,12,3'],
  'user-x': ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'c:9,7,4', 'm17 8 5 5', 'm22 8-5 5'],
  pause: ['r:6,4,4,16,1', 'r:14,4,4,16,1'],
};
const SVGNS = 'http://www.w3.org/2000/svg';
function icon(name, cls = '') {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `ic ${cls}`.trim());
  for (const d of ICONS[name] || ICONS.file) {
    let el;
    const [t, v] = d.length > 2 && d[1] === ':' ? [d[0], d.slice(2)] : ['d', d];
    const n = v.split(',').map(Number);
    if (t === 'c') { el = document.createElementNS(SVGNS, 'circle'); el.setAttribute('cx', n[0]); el.setAttribute('cy', n[1]); el.setAttribute('r', n[2]); }
    else if (t === 'e') { el = document.createElementNS(SVGNS, 'ellipse'); el.setAttribute('cx', n[0]); el.setAttribute('cy', n[1]); el.setAttribute('rx', n[2]); el.setAttribute('ry', n[3]); }
    else if (t === 'r') { el = document.createElementNS(SVGNS, 'rect'); ['x', 'y', 'width', 'height', 'rx'].forEach((a, i) => el.setAttribute(a, n[i] || 0)); }
    else if (t === 'p') { el = document.createElementNS(SVGNS, 'polyline'); el.setAttribute('points', v); }
    else if (t === 'g') { el = document.createElementNS(SVGNS, 'polygon'); el.setAttribute('points', v); }
    else { el = document.createElementNS(SVGNS, 'path'); el.setAttribute('d', v); }
    svg.append(el);
  }
  return svg;
}
// <button data-icon="x">Text</button> -> icon + text
function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) { el.prepend(icon(el.dataset.icon)); el.removeAttribute('data-icon'); }
}
const btn = (label, ic, onclick, cls = 'btn ghost', extra = {}) => {
  const b = h('button', { class: cls, type: 'button', onclick, ...extra });
  if (ic) b.append(icon(ic));
  if (label) b.append(h('span', { text: label }));
  return b;
};

function fmtBytes(n) {
  if (n == null) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${i ? n.toFixed(n < 10 ? 1 : 0) : n} ${u[i]}`;
}
function fmtDur(s) {
  if (s == null) return '';
  s = Math.round(s);
  const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${hh ? `${hh}:${String(m).padStart(2, '0')}` : m}:${String(sec).padStart(2, '0')}`;
}
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date(Date.now() - 864e5);
  const t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today, ${t}`;
  if (d.toDateString() === yest.toDateString()) return `Yesterday, ${t}`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}
function dateGroup(iso) {
  const d = new Date(iso);
  const start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 864e5);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Earlier this week';
  if (days < 31) return 'Earlier this month';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
const fmtFull = iso => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const extOf = n => (n.includes('.') ? n.split('.').pop().toLowerCase() : '');
// Coloured initials: each person always gets the same colour.
function avatar(name, cls = 'avatar') {
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return h('span', { class: cls, style: { '--av-h': String(hash % 360) }, text: initials(name), title: name });
}
const initials = n => String(n || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join('') || '?';

const KIND_ICON = { video: 'film', image: 'image', audio: 'music', design: 'pen', document: 'file-text', archive: 'archive', font: 'type', other: 'file' };
const BROWSER_IMG = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'svg']);
const BROWSER_VIDEO = new Set(['mp4', 'm4v', 'webm', 'mov']);
const AUDIO_INLINE = new Set(['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg']);
const FRAME_INLINE = new Set(['pdf', 'txt', 'csv', 'md', 'srt', 'vtt']);

function toast(msg, bad) {
  const t = $('#toast');
  t.replaceChildren(icon(bad ? 'alert' : 'check'), h('span', { text: msg }));
  t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.className = 'toast'; }, 3800);
}

async function api(method, url, body) {
  const headers = { 'X-Requested-With': 'fetch' };
  let payload = body;
  if (body !== undefined && !(body instanceof Blob)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  if (body instanceof Blob) headers['Content-Type'] = body.type || 'application/octet-stream';
  const r = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  if (r.status === 401) { location.href = '/login.html'; throw Object.assign(new Error('Logged out'), { status: 401 }); }
  const data = (r.headers.get('content-type') || '').includes('json') ? await r.json() : null;
  if (!r.ok) throw Object.assign(new Error((data && data.error) || r.statusText), { status: r.status, data });
  return data;
}

// ================================================================ state
const state = {
  me: null, kinds: {}, exts: {}, convert: false,
  view: 'all', // 'all' | 'mine' | 'root' | 'trash' | folder id (number)
  q: '', kind: '', uploader: '', sort: 'newest', layout: 'grid',
  page: 0, total: 0, items: [], folders: [], counts: {}, people: [],
  selected: new Set(), lastClicked: null, viewIndex: -1,
};
const RANK = { viewer: 1, editor: 2, admin: 3 };
const can = role => (RANK[state.me?.role] || 0) >= RANK[role];
const folderById = id => state.folders.find(f => f.id === id);
function folderPath(id, sep = ' / ') {
  const parts = [];
  let f = folderById(id);
  for (let i = 0; f && i < 50; i++) { parts.unshift(f.name); f = f.parentId ? folderById(f.parentId) : null; }
  return parts.join(sep);
}
const currentFolderId = () => (typeof state.view === 'number' ? state.view : null);
// Files + bytes in a folder including all its sub-folders.
function folderTotal(id) {
  let files = 0, bytes = 0;
  const walk = fid => {
    const f = folderById(fid);
    if (!f) return;
    files += f.count; bytes += f.bytes || 0;
    for (const c of state.folders) if (c.parentId === fid) walk(c.id);
  };
  walk(id);
  return { files, bytes };
}
try { state.layout = localStorage.getItem('ms-layout') || 'grid'; } catch { /* private mode */ }

// ================================================================ modal helper
function ask({ title, message, fields = [], okText = 'OK', danger = false }) {
  return new Promise(resolve => {
    const d = $('#modal');
    const inputs = {};
    const form = h('form', { method: 'dialog', class: 'modal-body' },
      h('h2', { text: title }),
      message ? h('p', { class: 'muted', text: message }) : null,
      fields.map(f => {
        let input;
        if (f.type === 'select') {
          input = h('select', { name: f.name }, f.options.map(o => h('option', { value: o.value, text: o.label })));
          input.value = f.value ?? '';
        } else {
          input = h('input', { name: f.name, type: f.type || 'text', required: f.required !== false, autocomplete: f.autocomplete || 'off', minlength: f.minlength, placeholder: f.placeholder });
          input.value = f.value ?? '';
        }
        inputs[f.name] = input;
        return h('label', { class: 'field' }, h('span', { text: f.label }), input);
      }),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => d.close('cancel'), text: 'Cancel' }),
        h('button', { type: 'submit', value: 'ok', class: danger ? 'btn danger' : 'btn primary', text: okText })));
    d.replaceChildren(form);
    d.returnValue = '';
    d.onclose = () => {
      if (d.returnValue !== 'ok') return resolve(null);
      const out = {};
      for (const [k, el] of Object.entries(inputs)) out[k] = el.value;
      resolve(fields.length ? out : true);
    };
    d.showModal();
    const first = fields[0] && inputs[fields[0].name];
    if (first) { first.focus(); if (fields[0].selectTo != null && first.setSelectionRange) first.setSelectionRange(0, fields[0].selectTo); }
  });
}
const confirmBox = (title, message, okText = 'Delete') => ask({ title, message, okText, danger: true });
const folderOptions = () => [{ value: '', label: 'Not in a folder' },
  ...state.folders.map(x => ({ value: String(x.id), label: folderPath(x.id) })).sort((a, b) => a.label.localeCompare(b.label))];

// ================================================================ sidebar
async function loadFolders() {
  const d = await api('GET', '/api/folders');
  state.folders = d.folders;
  state.counts = d;
  renderNav();
}

function navItem(view, label, ic, count, { depth = 0, folder = null, bytes = null } = {}) {
  const active = state.view === view;
  const row = h('div', { class: `nav-item${active ? ' active' : ''}`, style: { '--depth': String(depth) },
    title: bytes != null ? `${label} · ${count ?? 0} files · ${fmtBytes(bytes)}` : null });
  const link = h('button', { class: 'nav-link', type: 'button', onclick: () => setView(view) },
    icon(ic), h('span', { class: 'nav-label', text: label }), count != null ? h('span', { class: 'nav-count', text: count }) : null);
  row.append(link);
  if (folder && can('editor')) {
    row.append(h('span', { class: 'nav-actions' },
      btn('', 'plus', () => newFolder(folder.id), 'icon-btn small', { title: 'New sub-folder', 'aria-label': `New folder inside ${folder.name}` }),
      btn('', 'pencil', () => renameFolder(folder), 'icon-btn small', { title: 'Rename', 'aria-label': `Rename ${folder.name}` }),
      btn('', 'trash', () => deleteFolder(folder), 'icon-btn small', { title: 'Delete folder', 'aria-label': `Delete ${folder.name}` })));
  }
  // Drop selected files onto a folder? Keep simple: use Move.
  return row;
}

function renderNav() {
  const c = state.counts;
  const mine = state.people.find(p => p.id === state.me.id);
  fill($('#nav'), 
    navItem('all', 'All files', 'files', c.allCount, { bytes: c.allBytes }),
    can('editor') ? navItem('mine', 'My uploads', 'user', mine?.files, { bytes: mine?.bytes }) : null,
    navItem('root', 'Not in a folder', 'inbox', c.rootCount, { bytes: c.rootBytes }),
    navItem('trash', 'Trash', 'trash', c.trashCount || null, { bytes: c.trashBytes }));
  const children = new Map();
  for (const f of state.folders) {
    const k = f.parentId ?? 0;
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(f);
  }
  const rows = [];
  const walk = (pid, depth) => { for (const f of children.get(pid) || []) { rows.push(navItem(f.id, f.name, 'folder', f.count, { depth, folder: f, bytes: folderTotal(f.id).bytes })); walk(f.id, depth + 1); } };
  walk(0, 0);
  $('#folders').replaceChildren(...(rows.length ? rows : [h('div', { class: 'nav-empty', text: can('editor') ? 'No folders yet — click + to create one' : 'No folders yet' })]));
  $('#newFolderBtn').hidden = !can('editor');
}

async function newFolder(parentId = currentFolderId()) {
  const r = await ask({
    title: 'New folder', message: parentId ? `Inside “${folderPath(parentId)}”` : 'Tip: organise by Client → Campaign → Month',
    fields: [{ name: 'name', label: 'Folder name', placeholder: 'e.g. Client name' }], okText: 'Create',
  });
  if (!r) return;
  try { const f = await api('POST', '/api/folders', { name: r.name, parentId }); await loadFolders(); setView(f.id); toast('Folder created'); } catch (e) { toast(e.message, true); }
}
async function renameFolder(f) {
  const r = await ask({ title: 'Rename folder', fields: [{ name: 'name', label: 'Folder name', value: f.name }], okText: 'Rename' });
  if (!r) return;
  try { await api('PATCH', `/api/folders/${f.id}`, { name: r.name }); await loadFolders(); renderHead(); } catch (e) { toast(e.message, true); }
}
async function deleteFolder(f) {
  if (!(await confirmBox('Delete folder?', `“${f.name}” will be removed. It must be empty.`))) return;
  try {
    await api('DELETE', `/api/folders/${f.id}`);
    if (state.view === f.id) state.view = 'all';
    await loadFolders();
    reload();
  } catch (e) { toast(e.message, true); }
}

async function loadPeople() {
  state.people = await api('GET', '/api/people');
  const sel = $('#uploader');
  const v = sel.value;
  sel.replaceChildren(h('option', { value: '', text: 'Everyone' }), ...state.people.map(p => h('option', { value: String(p.id), text: p.id === state.me.id ? `${p.name} (me)` : p.name })));
  sel.value = v;
}

async function loadStats() {
  try {
    const s = await api('GET', '/api/stats');
    const pct = Math.min(100, s.disk.pct);
    const meterFill = $('#meterFill');
    meterFill.style.width = `${pct.toFixed(1)}%`;
    meterFill.className = pct >= s.disk.alertPct ? 'warn' : '';
    $('#storageText').replaceChildren(h('strong', { text: `${fmtBytes(s.disk.free)} free` }), ` of ${fmtBytes(s.disk.total)} · ${pct.toFixed(0)}% used`);
    const row = (cls, label, bytes, title) => h('div', { class: 'bk', title }, h('span', { class: `dot ${cls}` }), h('span', { text: label }), h('span', { class: 'muted', text: fmtBytes(bytes) }));
    const lib = Math.max(1, s.library.bytes);
    fill($('#kindBar'), s.library.byKind.map(k => h('span', { class: `kseg k-${k.kind}`, style: { width: `${Math.max(1.5, (k.bytes / lib) * 100)}%` }, title: `${state.kinds[k.kind] || k.kind}: ${fmtBytes(k.bytes)}` })));
    fill($('#kindBreakdown'), 
      h('div', { class: 'bk total' }, h('span'), h('strong', { text: `Library · ${s.library.files} files` }), h('strong', { text: fmtBytes(s.library.bytes) })),
      ...s.library.byKind.map(k => row(`k-${k.kind}`, `${state.kinds[k.kind] || k.kind} (${k.files})`, k.bytes)),
      s.webBytes ? row('k-other', 'Video previews', s.webBytes, 'Browser-friendly copies of videos. They can be re-created, so they are not backed up.') : null,
      s.trash.bytes ? row('k-trash', `Trash (${s.trash.files})`, s.trash.bytes, `Freed after ${s.trash.days} days or when an admin empties Trash`) : null);
    const alert = $('#storageAlert');
    alert.hidden = !s.disk.alert;
    alert.textContent = `Disk is ${pct.toFixed(0)}% full. Free up space or add a bigger disk.`;

    const b = s.backup;
    const bt = $('#backupText');
    $('#backupNow').hidden = !(b.configured && can('admin'));
    if (!b.configured) { bt.textContent = 'Not set up yet (BACKUP_DIR)'; bt.className = 'small warn-text'; }
    else if (b.running) { bt.textContent = 'Backup running…'; bt.className = 'small'; }
    else if (!b.last) { bt.textContent = `No backup yet · nightly at ${b.hour}:00`; bt.className = 'small'; }
    else if (b.last.ok) { bt.textContent = `Last backup ${fmtDate(b.last.at)} ✓`; bt.className = 'small ok-text'; }
    else { bt.textContent = `Last backup failed: ${b.last.error}`; bt.className = 'small bad-text'; }

    const cv = s.convert;
    $('#convertText').textContent = !cv.available ? 'Video conversion off (FFmpeg not found)'
      : cv.queued ? `Preparing ${cv.queued} file${cv.queued === 1 ? '' : 's'} for preview…` : '';
    return s;
  } catch (e) { if (e.status !== 401) console.warn(e); return null; }
}

// ================================================================ main view
function setView(view) {
  state.view = view;
  clearSelection();
  closeSidebar();
  renderNav();
  reload();
}

function renderHead() {
  let title = 'All files';
  const crumbs = [];
  if (state.view === 'mine') title = 'My uploads';
  else if (state.view === 'root') title = 'Not in a folder';
  else if (state.view === 'trash') title = 'Trash';
  else if (typeof state.view === 'number') {
    const parts = folderPath(state.view, '\u0000').split('\u0000');
    title = parts.pop() || 'Folder';
    crumbs.push(...parts);
  }
  fill($('#crumbs'), ...crumbs.flatMap((c, i) => [i ? icon('chevron-right') : null, h('span', { text: c })]));
  $('#viewTitle').textContent = state.q ? `${title} — “${state.q}”` : title;
  const fidHead = currentFolderId();
  const deep = fidHead !== null && !state.q && !state.kind && !state.uploader ? folderTotal(fidHead) : null;
  $('#count').textContent = [
    `${state.total} file${state.total === 1 ? '' : 's'} · ${fmtBytes(state.totalBytes || 0)}`,
    deep && deep.bytes !== (state.totalBytes || 0) ? `${fmtBytes(deep.bytes)} including sub-folders` : null,
    state.view === 'trash' ? 'deleted files are kept for 30 days' : null,
  ].filter(Boolean).join(' · ');

  const acts = [];
  const fid = currentFolderId();
  if (fid !== null) {
    acts.push(btn('Download folder', 'download', () => downloadZip({ folderId: fid })));
    if (can('editor')) acts.push(btn('New sub-folder', 'folder-plus', () => newFolder(fid)));
  } else if (state.view !== 'trash' && can('editor')) {
    acts.push(btn('New folder', 'folder-plus', () => newFolder(null)));
  }
  if (state.view === 'trash' && can('admin') && state.total > 0) acts.push(btn('Empty trash', 'trash', emptyTrash, 'btn danger'));
  fill($('#headActions'), acts);
  $('#viewGrid').classList.toggle('on', state.layout === 'grid');
  $('#viewList').classList.toggle('on', state.layout === 'list');
}

let loadSeq = 0;
async function reload() {
  state.page = 0;
  state.items = [];
  state.lastGroup = null;
  $('#grid').replaceChildren();
  await loadPage();
}
async function loadPage() {
  const seq = ++loadSeq;
  const p = new URLSearchParams({ sort: state.sort, page: state.page, limit: 60 });
  if (state.q) p.set('q', state.q);
  if (state.kind) p.set('kind', state.kind);
  const uploader = state.view === 'mine' ? String(state.me.id) : state.uploader;
  if (uploader) p.set('uploader', uploader);
  if (state.view === 'trash') p.set('trash', '1');
  else if (!['all', 'mine'].includes(state.view)) p.set('folder', state.view);
  const d = await api('GET', `/api/files?${p}`);
  if (seq !== loadSeq) return;
  state.total = d.total;
  state.totalBytes = d.totalBytes;
  state.items.push(...d.items);
  const grid = $('#grid');
  grid.className = `grid ${state.layout}`;
  if (state.layout === 'list' && !grid.firstChild && d.items.length) {
    grid.append(h('div', { class: 'list-head' }, h('span'), h('span', { text: 'Name' }), h('span', { text: 'Type' }), h('span', { text: 'Size' }), h('span', { text: 'Uploaded by' }), h('span', { text: 'Date' }), h('span', { text: 'Actions' })));
  }
  // Group by day when sorted by date ("Today", "Yesterday", "Earlier this week", month names…)
  const byDate = ['newest', 'oldest'].includes(state.sort);
  for (const f of d.items) {
    if (byDate) {
      const g = dateGroup(f.deletedAt || f.uploadedAt);
      if (g !== state.lastGroup) { grid.append(h('div', { class: 'group-head' }, h('span', { text: g }))); state.lastGroup = g; }
    }
    grid.append(card(f));
  }
  $('#more').hidden = state.items.length >= d.total;
  const empty = $('#empty');
  empty.hidden = d.total > 0;
  if (!d.total) {
    const [ic, msg, sub] = state.view === 'trash' ? ['trash', 'Trash is empty', 'Deleted files stay here for 30 days before they are removed.']
      : state.q || state.kind || state.uploader ? ['search', 'No files match', 'Try another search or filter.']
        : ['upload', 'No files here yet', can('editor') ? 'Click “Upload files” or drag files anywhere on this page.' : 'Files your team uploads will appear here.'];
    empty.replaceChildren(h('div', { class: 'empty-icon' }, icon(ic)), h('h3', { text: msg }), h('p', { class: 'muted', text: sub }));
  }
  renderHead();
  schedulePoll();
}

function thumbFor(f, big = false) {
  const wrap = h('div', { class: `thumb k-${f.kind}` });
  if (f.hasThumb) {
    wrap.append(h('img', { src: `/thumbs/${f.id}?v=${f.webStatus || ''}`, loading: 'lazy', alt: '' }));
  } else if (f.kind === 'image' && BROWSER_IMG.has(f.ext) && f.size < 15e6 && !big) {
    wrap.append(h('img', { src: `/media/${f.id}`, loading: 'lazy', alt: '' }));
  } else {
    wrap.append(h('div', { class: 'ph' }, icon(KIND_ICON[f.kind] || 'file'), h('span', { class: 'ph-ext', text: f.ext.toUpperCase() })));
  }
  return wrap;
}

function card(f) {
  const selected = state.selected.has(f.id);
  const busy = ['pending', 'processing'].includes(f.webStatus) && f.kind === 'video';
  const thumb = thumbFor(f);
  if (f.kind === 'video') thumb.append(h('span', { class: 'badge dur' }, f.duration ? fmtDur(f.duration) : icon('play')));
  if (busy) thumb.append(h('span', { class: 'badge busy' }, icon('loader', 'spin'), 'Preparing'));
  if (f.hasThumb || f.kind === 'video') thumb.append(h('span', { class: 'badge ext', text: f.ext.toUpperCase() }));

  const check = h('button', { class: `check${selected ? ' on' : ''}`, type: 'button', 'aria-label': selected ? `Deselect ${f.name}` : `Select ${f.name}`, 'aria-pressed': String(selected) }, icon('check'));
  check.addEventListener('click', e => { e.stopPropagation(); toggleSelect(f.id, e.shiftKey); });

  const el = h('article', { class: `card${selected ? ' selected' : ''}`, 'data-id': f.id, tabindex: '0', title: `${f.name} · ${fmtBytes(f.size)}` });
  const quick = quickActions(f);
  if (state.layout === 'list') {
    el.append(check, h('div', { class: 'l-name' }, thumb, h('span', { class: 'name', text: f.name })),
      h('span', { class: 'l-kind' }, h('span', { class: `dot k-${f.kind}` }), f.ext.toUpperCase()),
      h('span', { class: 'l-size', text: fmtBytes(f.size) }),
      h('span', { class: 'l-by', text: f.uploaderName || '—' }),
      h('span', { class: 'l-date', text: fmtDate(f.deletedAt || f.uploadedAt) }),
      quick);
  } else {
    thumb.append(quick);
    const tech = [f.ext.toUpperCase(), fmtBytes(f.size), f.duration && f.kind !== 'image' ? fmtDur(f.duration) : null,
      f.width && f.height ? `${f.width}×${f.height}` : null].filter(Boolean).join('  ·  ');
    el.append(check, thumb, h('div', { class: 'meta' },
      h('div', { class: 'name', text: f.name }),
      h('div', { class: 'tech', text: tech }),
      h('div', { class: 'sub' },
        f.uploaderName ? h('span', { class: 'by' }, avatar(f.uploaderName, 'mini-avatar'), h('span', { text: f.uploaderName })) : h('span', { class: 'by' }),
        h('span', { class: 'when', text: fmtDate(f.deletedAt || f.uploadedAt) }))));
  }
  el.addEventListener('click', e => {
    if (state.selected.size || e.ctrlKey || e.metaKey || e.shiftKey) toggleSelect(f.id, e.shiftKey);
    else openViewer(f.id);
  });
  el.addEventListener('keydown', e => { if (e.key === 'Enter') openViewer(f.id); if (e.key === ' ') { e.preventDefault(); toggleSelect(f.id); } });
  if (f.kind === 'video' && state.layout === 'grid') addHoverPreview(el, f);
  return el;
}
// View / Download / Delete buttons right on the card (Restore / Delete forever in Trash).
function quickActions(f) {
  const stop = fn => e => { e.stopPropagation(); fn(); };
  const qb = (label, ic, fn, cls = '') => h('button', { class: `qa ${cls}`, type: 'button', title: label, 'aria-label': `${label}: ${f.name}`, onclick: stop(fn) }, icon(ic));
  const box = h('div', { class: 'quick' });
  if (f.deletedAt) {
    if (can('editor')) box.append(qb('Restore', 'restore', () => restoreFile(f)));
    if (can('admin')) box.append(qb('Delete forever', 'trash', () => purgeFile(f), 'qa-danger'));
  } else {
    box.append(qb('View', 'eye', () => openViewer(f.id)));
    const dl = h('a', { class: 'qa', href: `/media/${f.id}?download=1`, title: `Download (${fmtBytes(f.size)})`, 'aria-label': `Download ${f.name}` }, icon('download'));
    dl.addEventListener('click', e => e.stopPropagation());
    box.append(dl);
    if (can('editor')) box.append(qb('Delete', 'trash', () => trashFile(f), 'qa-danger'));
  }
  return box;
}
function updateCard(f) {
  const i = state.items.findIndex(x => x.id === f.id);
  if (i >= 0) state.items[i] = f;
  const old = document.querySelector(`.card[data-id="${f.id}"]`);
  if (old) old.replaceWith(card(f));
}

function addHoverPreview(el, f) {
  let timer = null;
  el.addEventListener('mouseenter', () => {
    timer = setTimeout(() => {
      const src = f.webVariants.length ? `/media/${f.id}?q=${Math.min(...f.webVariants)}` : (BROWSER_VIDEO.has(f.ext) ? `/media/${f.id}` : null);
      if (!src) return;
      const v = h('video', { class: 'preview', muted: true, autoplay: true, loop: true, playsinline: true, preload: 'auto' });
      v.muted = true;
      v.src = `${src}#t=${Math.min(5, (f.duration || 10) / 10)}`;
      v.onerror = () => v.remove();
      el.querySelector('.thumb').append(v);
    }, 500);
  });
  el.addEventListener('mouseleave', () => {
    clearTimeout(timer);
    const v = el.querySelector('video.preview');
    if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); }
  });
}

// Refresh cards that are still being prepared by the server.
let pollTimer = null;
function schedulePoll() {
  clearTimeout(pollTimer);
  const ids = state.items.filter(f => ['pending', 'processing'].includes(f.webStatus) && !f.deletedAt).map(f => f.id);
  if (!ids.length) return;
  pollTimer = setTimeout(async () => {
    try {
      const rows = await api('GET', `/api/files/status?ids=${ids.slice(0, 100).join(',')}`);
      for (const f of rows) {
        const old = state.items.find(x => x.id === f.id);
        if (old && (old.webStatus !== f.webStatus || old.hasThumb !== f.hasThumb || old.webVariants.length !== f.webVariants.length)) {
          updateCard(f);
          if ($('#viewer').open && state.items[state.viewIndex]?.id === f.id) renderViewerInfo();
        }
      }
    } catch { /* try again later */ }
    schedulePoll();
  }, 6000);
}

// ================================================================ selection
function toggleSelect(id, range = false) {
  if (range && state.lastClicked) {
    const a = state.items.findIndex(x => x.id === state.lastClicked);
    const b = state.items.findIndex(x => x.id === id);
    if (a >= 0 && b >= 0) for (let i = Math.min(a, b); i <= Math.max(a, b); i++) state.selected.add(state.items[i].id);
  } else if (state.selected.has(id)) state.selected.delete(id);
  else state.selected.add(id);
  state.lastClicked = id;
  for (const el of document.querySelectorAll('article.card')) {
    const on = state.selected.has(el.dataset.id);
    el.classList.toggle('selected', on);
    el.querySelector('.check')?.classList.toggle('on', on);
  }
  renderSelBar();
}
function clearSelection() {
  state.selected.clear();
  document.querySelectorAll('article.card.selected').forEach(el => { el.classList.remove('selected'); el.querySelector('.check')?.classList.remove('on'); });
  renderSelBar();
}
function renderSelBar() {
  const bar = $('#selBar');
  const n = state.selected.size;
  document.body.classList.toggle('selecting', n > 0);
  if (!n) { bar.hidden = true; return; }
  const ids = [...state.selected];
  const trash = state.view === 'trash';
  const selBytes = state.items.filter(f => state.selected.has(f.id)).reduce((a, f) => a + f.size, 0);
  const acts = [h('span', { class: 'sel-count' }, `${n} selected`, h('small', { text: fmtBytes(selBytes) }))];
  if (!trash) {
    acts.push(btn('Download', 'download', () => downloadZip({ ids }), 'btn sbtn'));
    if (can('editor')) {
      acts.push(btn('Move', 'move', () => bulkMove(ids), 'btn sbtn'));
      acts.push(btn('Delete', 'trash', () => bulk('trash', ids, `${n} file${n === 1 ? '' : 's'} moved to Trash`), 'btn sbtn'));
    }
  } else {
    if (can('editor')) acts.push(btn('Restore', 'restore', () => bulk('restore', ids, `${n} restored`), 'btn sbtn'));
    if (can('admin')) acts.push(btn('Delete forever', 'trash', async () => {
      if (await confirmBox('Delete forever?', `${n} file${n === 1 ? '' : 's'} will be removed from the disk. Only a backup can bring them back.`)) bulk('purge', ids, `${n} deleted permanently`);
    }, 'btn sbtn danger-text'));
  }
  acts.push(btn('', 'x', clearSelection, 'icon-btn bar-x', { 'aria-label': 'Clear selection', title: 'Clear selection (Esc)' }));
  fill(bar, acts);
  bar.hidden = false;
}
async function bulk(action, ids, msg, extra = {}) {
  try {
    await api('POST', '/api/files/bulk', { action, ids, ...extra });
    toast(msg);
    clearSelection();
    await Promise.all([reload(), loadFolders(), loadStats(), loadPeople()]);
  } catch (e) { toast(e.message, true); }
}
async function bulkMove(ids) {
  const r = await ask({ title: `Move ${ids.length} file${ids.length === 1 ? '' : 's'}`, fields: [{ name: 'folder', label: 'Move to', type: 'select', options: folderOptions(), value: currentFolderId() ? String(currentFolderId()) : '' }], okText: 'Move' });
  if (r) bulk('move', ids, `Moved to ${r.folder ? folderPath(Number(r.folder)) : '“Not in a folder”'}`, { folderId: r.folder || null });
}
async function downloadZip(what) {
  try {
    toast('Preparing ZIP download…');
    const r = await api('POST', '/api/zip', what);
    location.href = r.url;
  } catch (e) { toast(e.message, true); }
}
async function emptyTrash() {
  if (!(await confirmBox('Empty trash?', `All ${state.total} files in Trash will be removed from the disk. Only a backup can bring them back.`, 'Empty trash'))) return;
  try { const r = await api('POST', '/api/trash/empty'); toast(`${r.purged} files deleted`); reload(); loadFolders(); loadStats(); } catch (e) { toast(e.message, true); }
}

// ================================================================ viewer
function openViewer(id) {
  state.viewIndex = state.items.findIndex(x => x.id === id);
  if (state.viewIndex < 0) return;
  renderViewer();
  const d = $('#viewer');
  if (!d.open) d.showModal();
}
function stopViewerMedia() {
  for (const m of document.querySelectorAll('#viewer video, #viewer audio')) { m.pause(); m.removeAttribute('src'); m.load(); }
}
function noPreview(f, msg) {
  return h('div', { class: 'no-preview' },
    f.hasThumb ? h('img', { src: `/thumbs/${f.id}`, alt: '' }) : h('div', { class: `big-icon k-${f.kind}` }, icon(KIND_ICON[f.kind] || 'file'), h('span', { text: f.ext.toUpperCase() })),
    h('p', { text: msg }),
    h('a', { class: 'btn primary', href: `/media/${f.id}?download=1` }, icon('download'), h('span', { text: 'Download' })));
}
function videoStage(f, quality) {
  const ready = f.webVariants;
  const q = quality ?? (ready.length ? Math.max(...ready) : 'orig');
  const v = h('video', { controls: true, autoplay: true, preload: 'metadata', playsinline: true });
  v.src = q === 'orig' ? `/media/${f.id}` : `/media/${f.id}?q=${q}`;
  v.addEventListener('error', () => {
    const preparing = ['pending', 'processing'].includes(f.webStatus);
    v.replaceWith(noPreview(f, preparing ? 'This video is being prepared for browser playback. It will play here in a few minutes. You can download the original now.'
      : 'This browser cannot play this video format. Download it to watch, or ask an admin to retry the conversion.'));
  }, { once: true });
  return v;
}
function renderViewer(quality) {
  const f = state.items[state.viewIndex];
  const d = $('#viewer');
  stopViewerMedia();
  let stage;
  if (f.kind === 'video') stage = videoStage(f, quality);
  else if (f.kind === 'image' && BROWSER_IMG.has(f.ext)) stage = h('img', { src: `/media/${f.id}`, alt: f.name });
  else if (f.kind === 'audio' && AUDIO_INLINE.has(f.ext)) {
    stage = h('div', { class: 'audio-stage' }, h('div', { class: 'big-icon k-audio' }, icon('music')), h('audio', { controls: true, autoplay: true, src: `/media/${f.id}` }));
  } else if (FRAME_INLINE.has(f.ext)) stage = h('iframe', { src: `/media/${f.id}`, title: f.name, class: 'doc-frame' });
  else stage = noPreview(f, `No preview for .${f.ext} files. Download to open it in its app.`);

  d.replaceChildren(
    h('div', { class: 'viewer-stage' },
      btn('', 'chevron-left', () => step(-1), 'nav-arrow prev', { 'aria-label': 'Previous', disabled: state.viewIndex <= 0 }),
      stage,
      btn('', 'chevron-right', () => step(1), 'nav-arrow next', { 'aria-label': 'Next', disabled: state.viewIndex >= state.items.length - 1 })),
    h('aside', { id: 'viewerInfo', class: 'viewer-info' }));
  renderViewerInfo(quality);
}
function renderViewerInfo(quality) {
  const f = state.items[state.viewIndex];
  const box = $('#viewerInfo');
  if (!box) return;
  const trashed = !!f.deletedAt;
  const status = f.kind === 'video' ? ({
    ready: f.webVariants.length ? `Ready for browser (${f.webVariants.map(x => `${x}p`).join(', ')})` : 'Ready',
    pending: 'Waiting to be prepared…', processing: 'Preparing for browser playback…', failed: 'Conversion failed — plays original',
  })[f.webStatus] : null;
  const info = [
    ['Type', `${state.kinds[f.kind] || f.kind} · ${f.ext.toUpperCase()}`],
    ['Size', `${fmtBytes(f.size)}${f.kind === 'video' ? ' (original)' : ''} · ${f.size.toLocaleString()} bytes`],
    f.kind === 'video' && f.webVariants.length ? ['Browser versions', '…', 'webSizesDd'] : null,
    f.width ? ['Dimensions', `${f.width} × ${f.height}${f.width * f.height ? ` · ${(f.width * f.height / 1e6).toFixed(1)} MP` : ''}`] : null,
    f.duration && ['video', 'audio'].includes(f.kind) ? ['Duration', fmtDur(f.duration)] : null,
    ['Folder', f.folderId ? folderPath(f.folderId) : 'Not in a folder'],
    ['Uploaded by', f.uploaderName || '—'],
    ['Uploaded', fmtFull(f.uploadedAt)],
    trashed ? ['Deleted', fmtFull(f.deletedAt)] : null,
    status ? ['Playback', status] : null,
  ].filter(Boolean);

  let qualitySel = null;
  if (f.kind === 'video' && f.webVariants.length) {
    qualitySel = h('select', { 'aria-label': 'Quality', class: 'quality' },
      ...f.webVariants.map(x => h('option', { value: String(x), text: `${x}p` })), h('option', { value: 'orig', text: 'Original' }));
    qualitySel.value = String(quality ?? Math.max(...f.webVariants));
    qualitySel.onchange = () => {
      const v = $('#viewer video');
      const t = v ? v.currentTime : 0;
      renderViewer(qualitySel.value === 'orig' ? 'orig' : Number(qualitySel.value));
      const nv = $('#viewer video');
      if (nv) nv.addEventListener('loadedmetadata', () => { nv.currentTime = t; }, { once: true });
    };
  }

  const acts = [];
  if (trashed) {
    if (can('editor')) acts.push(btn('Restore', 'restore', () => restoreFile(f), 'btn primary'));
    if (can('admin')) acts.push(btn('Delete forever', 'trash', () => purgeFile(f), 'btn danger'));
  } else {
    acts.push(h('a', { class: 'btn primary', href: `/media/${f.id}?download=1` }, icon('download'), h('span', { text: 'Download original' })));
    if (can('editor')) {
      acts.push(btn('Rename', 'pencil', () => renameFile(f)), btn('Move', 'move', () => moveFile(f)), btn('Delete', 'trash', () => trashFile(f), 'btn danger'));
      if (f.webStatus === 'failed') acts.push(btn('Retry conversion', 'refresh', () => reprocess(f)));
    }
  }
  fill(box, 
    h('div', { class: 'viewer-head' },
      h('div', { class: `kind-chip k-${f.kind}` }, icon(KIND_ICON[f.kind] || 'file')),
      h('h2', { text: f.name }),
      btn('', 'x', () => $('#viewer').close(), 'icon-btn', { 'aria-label': 'Close' })),
    qualitySel ? h('label', { class: 'field inline' }, h('span', { text: 'Quality' }), qualitySel) : null,
    h('dl', {}, info.map(([k, v, id]) => [h('dt', { text: k }), h('dd', { text: v, id })])),
    h('div', { class: 'viewer-actions' }, acts),
    h('p', { class: 'muted small counter', text: `${state.viewIndex + 1} of ${state.total} · use ← → keys` }));
  if (f.kind === 'video' && f.webVariants.length) {
    api('GET', `/api/files/${f.id}`).then(d => {
      const el = $('#webSizesDd');
      if (el) el.textContent = Object.entries(d.webSizes || {}).sort((a, b) => b[0] - a[0]).map(([k, v]) => `${k}p · ${fmtBytes(v)}`).join(', ') || '—';
    }).catch(() => {});
  }
}
function step(n) {
  const i = state.viewIndex + n;
  if (i < 0 || i >= state.items.length) return;
  state.viewIndex = i;
  renderViewer();
}

async function renameFile(f) {
  const dot = f.name.lastIndexOf('.');
  const r = await ask({ title: 'Rename file', fields: [{ name: 'name', label: 'File name', value: f.name, selectTo: dot > 0 ? dot : f.name.length }], okText: 'Rename' });
  if (!r) return;
  try { const nf = await api('PATCH', `/api/files/${f.id}`, { name: r.name }); afterChange(nf, false); toast('Renamed'); } catch (e) { toast(e.message, true); }
}
async function moveFile(f) {
  const r = await ask({ title: 'Move file', message: f.name, fields: [{ name: 'folder', label: 'Move to', type: 'select', options: folderOptions(), value: f.folderId ? String(f.folderId) : '' }], okText: 'Move' });
  if (!r) return;
  try {
    const nf = await api('PATCH', `/api/files/${f.id}`, { folderId: r.folder || null });
    toast(`Moved to ${nf.folderId ? folderPath(nf.folderId) : '“Not in a folder”'}`);
    afterChange(nf, !(['all', 'mine'].includes(state.view) || state.view === nf.folderId || (state.view === 'root' && !nf.folderId)));
  } catch (e) { toast(e.message, true); }
}
async function trashFile(f) {
  try { await api('DELETE', `/api/files/${f.id}`); toast('Moved to Trash'); afterChange(f, true); } catch (e) { toast(e.message, true); }
}
async function restoreFile(f) {
  try { await api('POST', `/api/files/${f.id}/restore`); toast('Restored'); afterChange(f, true); } catch (e) { toast(e.message, true); }
}
async function purgeFile(f) {
  if (!(await confirmBox('Delete forever?', `“${f.name}” will be removed from the disk. Only a backup can bring it back.`))) return;
  try { await api('DELETE', `/api/files/${f.id}?permanent=1`); toast('Deleted permanently'); afterChange(f, true); } catch (e) { toast(e.message, true); }
}
async function reprocess(f) {
  try { const nf = await api('POST', `/api/files/${f.id}/reprocess`); afterChange(nf, false); toast('Conversion queued'); } catch (e) { toast(e.message, true); }
}
function afterChange(f, removeFromView) {
  if (removeFromView) {
    const i = state.items.findIndex(x => x.id === f.id);
    if (i >= 0) state.items.splice(i, 1);
    document.querySelector(`.card[data-id="${f.id}"]`)?.remove();
    state.selected.delete(f.id);
    state.total = Math.max(0, state.total - 1);
    renderHead();
    $('#empty').hidden = state.total > 0;
    const d = $('#viewer');
    if (d.open) {
      if (!state.items.length) d.close();
      else { state.viewIndex = Math.min(state.viewIndex, state.items.length - 1); renderViewer(); }
    }
  } else {
    updateCard(f);
    if ($('#viewer').open) renderViewerInfo();
  }
  loadFolders();
  loadStats();
  schedulePoll();
}

// ================================================================ team (admin)
async function openTeam() {
  const d = $('#team');
  const render = async () => {
    let users;
    try { users = await api('GET', '/api/users'); } catch (e) { toast(e.message, true); return; }
    const roleSel = u => {
      const s = h('select', { 'aria-label': `Role of ${u.username}` }, ['admin', 'editor', 'viewer'].map(r => h('option', { value: r, text: r[0].toUpperCase() + r.slice(1) })));
      s.value = u.role;
      s.onchange = async () => { try { await api('PATCH', `/api/users/${u.id}`, { role: s.value }); toast(`${u.username} is now ${s.value}`); } catch (e) { toast(e.message, true); s.value = u.role; } };
      return s;
    };
    const rows = users.map(u => h('div', { class: `team-row${u.active ? '' : ' inactive'}` },
      avatar(u.displayName || u.username),
      h('div', { class: 'team-name' }, h('strong', { text: u.displayName || u.username }),
        h('span', { class: 'muted small', text: `@${u.username} · ${u.files} files · ${fmtBytes(u.bytes)} · ${u.lastLogin ? `last login ${fmtDate(u.lastLogin)}` : 'never logged in'}` })),
      roleSel(u),
      btn('', 'key', async () => {
        const r = await ask({ title: `New password for ${u.username}`, message: 'They will be logged out everywhere and must use the new password.', fields: [{ name: 'pw', label: 'New password (min 10 characters)', type: 'text', minlength: 10 }], okText: 'Set password' });
        if (r) try { await api('PATCH', `/api/users/${u.id}`, { password: r.pw }); toast('Password changed'); } catch (e) { toast(e.message, true); }
      }, 'icon-btn', { title: 'Reset password', 'aria-label': `Reset password of ${u.username}` }),
      h('button', { class: `btn small ${u.active ? 'ghost' : 'primary'}`, type: 'button', text: u.active ? 'Deactivate' : 'Activate',
        onclick: async () => { try { await api('PATCH', `/api/users/${u.id}`, { active: !u.active }); render(); } catch (e) { toast(e.message, true); } } }),
      btn('', 'user-x', async () => {
        if (u.files) { toast(`${u.username} has uploaded ${u.files} files — deactivate instead, so their files keep the "uploaded by" name.`, true); return; }
        if (!(await confirmBox('Delete user?', `${u.displayName || u.username} (@${u.username}) will be removed and can no longer log in.`, 'Delete user'))) return;
        try { await api('DELETE', `/api/users/${u.id}`); toast('User deleted'); render(); loadPeople(); } catch (e) { toast(e.message, true); }
      }, 'icon-btn danger-icon', { title: u.files ? 'Has uploads — deactivate instead' : 'Delete user', 'aria-label': `Delete ${u.username}`, disabled: u.id === state.me.id })));

    const f = { username: h('input', { placeholder: 'username', required: true, autocomplete: 'off', pattern: '[A-Za-z0-9._\\-]{3,64}' }),
      displayName: h('input', { placeholder: 'Full name (optional)', autocomplete: 'off' }),
      role: h('select', {}, h('option', { value: 'editor', text: 'Editor' }), h('option', { value: 'viewer', text: 'Viewer' }), h('option', { value: 'admin', text: 'Admin' })),
      password: h('input', { placeholder: 'Password (min 10)', type: 'text', required: true, minlength: '10', autocomplete: 'off' }) };
    const addForm = h('form', { class: 'team-add' }, f.username, f.displayName, f.role, f.password, h('button', { class: 'btn primary', type: 'submit' }, icon('plus'), h('span', { text: 'Add' })));
    addForm.onsubmit = async e => {
      e.preventDefault();
      try {
        await api('POST', '/api/users', { username: f.username.value.trim(), displayName: f.displayName.value, role: f.role.value, password: f.password.value });
        toast(`${f.username.value} added — share the username and password with them`);
        render(); loadPeople();
      } catch (ex) { toast(ex.message, true); }
    };
    fill(d, h('div', { class: 'modal-body' },
      h('div', { class: 'viewer-head' }, h('h2', { text: 'Team members' }), btn('', 'x', () => d.close(), 'icon-btn', { 'aria-label': 'Close' })),
      h('div', { class: 'roles-help small muted' },
        h('span', {}, h('strong', { text: 'Admin' }), ' everything + team + delete forever'),
        h('span', {}, h('strong', { text: 'Editor' }), ' upload, rename, move, delete to Trash'),
        h('span', {}, h('strong', { text: 'Viewer' }), ' view and download only')),
      h('div', { class: 'team-list' }, rows),
      h('h3', { text: 'Add a team member' }), addForm));
  };
  await render();
  if (!d.open) d.showModal();
}

// ================================================================ thumbnails made in the browser (right after upload)
async function makeThumb(file, kind, ext) {
  if (!((kind === 'image' && BROWSER_IMG.has(ext) && ext !== 'svg') || (kind === 'video' && BROWSER_VIDEO.has(ext)))) return null;
  const MAX = 480;
  let w, hh, draw, duration = null, cleanup = () => {};
  if (kind === 'image') {
    const bmp = await createImageBitmap(file);
    w = bmp.width; hh = bmp.height; draw = (ctx, cw, ch) => ctx.drawImage(bmp, 0, 0, cw, ch);
    cleanup = () => bmp.close();
  } else {
    const v = document.createElement('video');
    v.muted = true; v.preload = 'metadata'; v.playsInline = true;
    const url = URL.createObjectURL(file);
    const once = (ev, ms = 15000) => new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), ms);
      v.addEventListener(ev, () => { clearTimeout(t); res(); }, { once: true });
      v.addEventListener('error', () => { clearTimeout(t); rej(new Error('cannot decode')); }, { once: true });
    });
    cleanup = () => { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); };
    v.src = url;
    try {
      await once('loadeddata');
      duration = Number.isFinite(v.duration) ? v.duration : null;
      v.currentTime = duration ? Math.min(1.5, duration / 10) : 0;
      await once('seeked');
    } catch (e) { cleanup(); throw e; }
    w = v.videoWidth; hh = v.videoHeight; draw = (ctx, cw, ch) => ctx.drawImage(v, 0, 0, cw, ch);
  }
  try {
    if (!w || !hh) return null;
    const scale = Math.min(1, MAX / Math.max(w, hh));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale); c.height = Math.round(hh * scale);
    draw(c.getContext('2d'), c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
    return { blob, width: w, height: hh, duration };
  } finally { cleanup(); }
}
async function uploadThumb(fileId, t) {
  const p = new URLSearchParams({ w: t.width, h: t.height });
  if (t.duration) p.set('d', t.duration);
  return api('POST', `/api/files/${fileId}/thumb?${p}`, new Blob([t.blob], { type: 'image/jpeg' }));
}

// ================================================================ resumable uploader
const CHUNK = 8 * 1024 * 1024; // 8 MB pieces: resumable, and well under Cloudflare's 100 MB request limit
const MAX_PARALLEL = 2;
const tasks = [];
let running = 0;

class UploadTask {
  constructor(file, folderId) {
    this.file = file;
    this.folderId = folderId;
    this.key = `${file.name}|${file.size}|${file.lastModified}|${folderId ?? ''}`;
    this.id = null;
    this.offset = 0;
    this.sent = 0;
    this.state = 'queued';
    this.msg = 'Waiting…';
    this.paused = false;
    this.resumedFrom = 0;
    this.speed = 0;
    this.el = this.render();
  }
  render() {
    const ext = extOf(this.file.name);
    this.bar = h('div', { class: 'bar-fill' });
    this.status = h('div', { class: 'u-status' });
    this.btns = h('div', { class: 'u-btns' });
    return h('div', { class: 'u-row' },
      h('div', { class: `u-icon k-${state.exts[ext] || 'other'}` }, icon(KIND_ICON[state.exts[ext]] || 'file')),
      h('div', { class: 'u-main' },
        h('div', { class: 'u-top' }, h('span', { class: 'u-name', title: this.file.name, text: this.file.name }), this.btns),
        h('div', { class: 'bar' }, this.bar), this.status));
  }
  update() {
    const pct = this.file.size ? (Math.max(this.offset, this.sent) / this.file.size) * 100 : 0;
    this.bar.style.width = `${this.state === 'done' ? 100 : pct.toFixed(1)}%`;
    this.el.dataset.state = this.state;
    let text = this.msg;
    if (this.state === 'uploading') {
      text = `${pct.toFixed(0)}% of ${fmtBytes(this.file.size)}`;
      if (this.speed > 0) {
        const left = (this.file.size - this.sent) / this.speed;
        text += ` · ${fmtBytes(this.speed)}/s · ${left > 90 ? `${Math.round(left / 60)} min` : `${Math.max(1, Math.round(left))} s`} left`;
      }
      if (this.resumedFrom) text += ` · resumed at ${((this.resumedFrom / this.file.size) * 100).toFixed(0)}%`;
    }
    this.status.textContent = text;
    const b = [];
    if (['uploading', 'queued', 'retrying'].includes(this.state)) b.push(btn('', 'pause', () => this.pause(), 'icon-btn small', { title: 'Pause', 'aria-label': 'Pause' }));
    if (['paused', 'error'].includes(this.state) && this.retryable !== false) b.push(btn('', 'refresh', () => this.resume(), 'icon-btn small', { title: this.state === 'error' ? 'Retry' : 'Resume', 'aria-label': 'Resume' }));
    if (this.state !== 'done') b.push(btn('', 'x', () => this.cancel(), 'icon-btn small', { title: 'Cancel', 'aria-label': 'Cancel' }));
    if (this.state === 'done') b.push(h('span', { class: 'u-done' }, icon('check')));
    this.btns.replaceChildren(...b);
    renderUploadsTitle();
  }
  set(stateName, msg) { this.state = stateName; if (msg !== undefined) this.msg = msg; this.update(); }

  pause() {
    this.paused = true;
    if (this.xhr) this.xhr.abort();
    if (this.state === 'queued') this.set('paused', 'Paused');
  }
  resume() { this.paused = false; this.retryable = undefined; this.set('queued', 'Waiting…'); pumpUploads(); }
  async cancel() {
    this.pause();
    const i = tasks.indexOf(this);
    if (i >= 0) tasks.splice(i, 1);
    this.el.remove();
    if (this.id) await api('DELETE', `/api/uploads/${this.id}`).catch(() => {});
    renderUploadsTitle();
    refreshResumeHint();
  }

  async run() {
    this.set('uploading', 'Starting…');
    let retries = 0;
    for (;;) {
      if (this.paused) return this.set('paused', 'Paused');
      try {
        if (!this.id) {
          const r = await api('POST', '/api/uploads', { name: this.file.name, size: this.file.size, lastModified: this.file.lastModified, folderId: this.folderId });
          if (r.done) return this.finish(r.file, true);
          this.id = r.id;
          this.offset = this.sent = r.offset;
          if (r.offset > 0 && !this.resumedFrom) this.resumedFrom = r.offset;
          this.set('uploading');
          continue;
        }
        const end = Math.min(this.offset + CHUNK, this.file.size);
        const r = await this.sendChunk(this.file.slice(this.offset, end), this.offset);
        retries = 0;
        this.offset = this.sent = r.offset;
        if (r.done) return this.finish(r.file, false);
        this.set('uploading');
      } catch (e) {
        this.xhr = null;
        if (this.paused) return this.set('paused', 'Paused');
        if (e.status === 409 && e.data) {
          if (e.data.busy) await sleep(2000);
          if (typeof e.data.offset === 'number') this.offset = this.sent = e.data.offset;
          continue;
        }
        if (e.status === 404 && this.id) { this.id = null; continue; } // upload expired: start a new one
        if (e.status === 400 && e.data && typeof e.data.offset === 'number') { this.offset = this.sent = e.data.offset; continue; }
        const transient = !e.status || (e.status >= 500 && e.status !== 507) || e.status === 429;
        if (!transient) { this.retryable = e.status !== 415 && e.status !== 403; return this.set('error', e.message); }
        retries++;
        if (retries > 12) return this.set('error', `${e.message}. Click retry to continue from ${((this.offset / this.file.size) * 100).toFixed(0)}%.`);
        const wait = Math.min(30000, 1000 * 2 ** (retries - 1));
        this.set('retrying', `Connection problem — retrying in ${Math.round(wait / 1000)} s (keeps the ${((this.offset / this.file.size) * 100).toFixed(0)}% already sent)`);
        await sleep(wait);
        while (!navigator.onLine && !this.paused) await sleep(1000);
        if (!this.paused) this.set('uploading');
      }
    }
  }

  sendChunk(blob, offset) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      this.xhr = x;
      const t0 = performance.now();
      x.open('PATCH', `/api/uploads/${this.id}`);
      x.setRequestHeader('Upload-Offset', String(offset));
      x.setRequestHeader('Content-Type', 'application/offset+octet-stream');
      x.setRequestHeader('X-Requested-With', 'fetch');
      x.timeout = 10 * 60 * 1000;
      x.upload.onprogress = e => {
        this.sent = offset + e.loaded;
        const secs = (performance.now() - t0) / 1000;
        if (secs > 0.5) { const sp = e.loaded / secs; this.speed = this.speed ? this.speed * 0.7 + sp * 0.3 : sp; }
        this.update();
      };
      x.onload = () => {
        this.xhr = null;
        let d = null;
        try { d = JSON.parse(x.responseText); } catch { /* not JSON */ }
        if (x.status === 401) { location.href = '/login.html'; return; }
        if (x.status >= 200 && x.status < 300) resolve(d);
        else reject(Object.assign(new Error((d && d.error) || `HTTP ${x.status}`), { status: x.status, data: d }));
      };
      x.onerror = () => reject(Object.assign(new Error('Network error'), { status: 0 }));
      x.ontimeout = () => reject(Object.assign(new Error('Timed out'), { status: 0 }));
      x.onabort = () => reject(Object.assign(new Error('Aborted'), { status: 0, aborted: true }));
      x.send(blob);
    });
  }

  async finish(file, existed) {
    this.offset = this.sent = this.file.size;
    this.set('done', existed ? 'Already in the library' : 'Uploaded');
    if (!existed && file && !file.hasThumb) {
      try { const t = await makeThumb(this.file, file.kind, file.ext); if (t) await uploadThumb(file.id, t); } catch { /* the server makes one too */ }
    }
    scheduleRefresh();
  }
}

function addFiles(list) {
  if (!can('editor')) { toast('Your role can view and download only. Ask an admin for upload access.', true); return; }
  const folderId = currentFolderId();
  let added = 0;
  for (const file of list) {
    const t = new UploadTask(file, folderId);
    if (tasks.some(x => x.key === t.key && x.state !== 'done')) continue;
    tasks.push(t);
    $('#uploadList').prepend(t.el);
    if (!state.exts[extOf(file.name)]) { t.retryable = false; t.set('error', `.${extOf(file.name) || '?'} files are not allowed`); continue; }
    if (!file.size) { t.retryable = false; t.set('error', 'File is empty'); continue; }
    t.update();
    added++;
  }
  $('#uploads').hidden = false;
  $('#uploads').classList.remove('collapsed');
  if (added) pumpUploads();
}
function pumpUploads() {
  while (running < MAX_PARALLEL) {
    const t = tasks.find(x => x.state === 'queued' && !x.paused);
    if (!t) break;
    running++;
    t.run().finally(() => { running--; pumpUploads(); });
  }
}
function renderUploadsTitle() {
  const active = tasks.filter(t => ['uploading', 'queued', 'retrying'].includes(t.state)).length;
  const done = tasks.filter(t => t.state === 'done').length;
  $('#uploadsTitle').textContent = active ? `Uploading ${active} file${active === 1 ? '' : 's'}…` : `Uploads · ${done} done`;
}
let refreshTimer = null;
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { reload(); loadFolders(); loadStats(); loadPeople().then(renderNav); refreshResumeHint(); }, 800);
}

async function refreshResumeHint() {
  const box = $('#resumeHint');
  if (!can('editor')) { box.hidden = true; return; }
  try {
    const list = (await api('GET', '/api/uploads')).filter(u => !tasks.some(t => t.id === u.id && t.state !== 'error'));
    if (!list.length) { box.hidden = true; return; }
    fill(box, 
      icon('alert'),
      h('div', {},
        h('strong', { text: `${list.length} unfinished upload${list.length === 1 ? '' : 's'}. ` }),
        h('span', { text: 'Select the same file again (in the same folder) to continue where it stopped.' }),
        h('ul', {}, list.map(u => h('li', {},
          `${u.name} — ${((u.offset / u.size) * 100).toFixed(0)}% of ${fmtBytes(u.size)}${u.folderId ? ` (in ${folderPath(u.folderId)})` : ''} `,
          h('button', { class: 'link-btn', type: 'button', text: 'Discard', onclick: async () => { await api('DELETE', `/api/uploads/${u.id}`).catch(() => {}); refreshResumeHint(); } }))))),
      btn('Select files', 'upload', () => $('#fileInput').click(), 'btn primary small'));
    box.hidden = false;
  } catch { box.hidden = true; }
}

// ================================================================ wiring
function openSidebar() { document.body.classList.add('sidebar-open'); $('#scrim').hidden = false; }
function closeSidebar() { document.body.classList.remove('sidebar-open'); $('#scrim').hidden = true; }

// Theme: dark "studio" look by default; light and system also available. Remembered per browser.
function localTheme() { try { return localStorage.getItem('ms-theme'); } catch { return null; } }
function setTheme(t) {
  try { localStorage.setItem('ms-theme', t); } catch { /* ignore */ }
  applyTheme();
}
function applyTheme() {
  const t = localTheme() || 'dark';
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

function renderUserMenu() {
  const me = state.me;
  $('#userBtn').replaceChildren(avatar(me.name), h('span', { class: 'user-name', text: me.name }), icon('chevron-down'));
  const menu = $('#userMenu');
  fill(menu, 
    h('div', { class: 'menu-head' }, h('strong', { text: me.name }), h('span', { class: `role-badge r-${me.role}`, text: me.role })),
    can('admin') ? btn('Team members', 'users', () => { menu.hidden = true; openTeam(); }, 'menu-item') : null,
    btn('Change password', 'key', async () => {
      menu.hidden = true;
      const r = await ask({ title: 'Change password', okText: 'Change',
        fields: [{ name: 'current', label: 'Current password', type: 'password', autocomplete: 'current-password' },
          { name: 'next', label: 'New password (min 10 characters)', type: 'password', autocomplete: 'new-password', minlength: 10 }] });
      if (r) try { await api('POST', '/api/password', r); toast('Password changed'); } catch (ex) { toast(ex.message, true); }
    }, 'menu-item'),
    h('div', { class: 'menu-theme' }, h('span', { text: 'Theme' }),
      h('div', { class: 'seg mini' }, ['dark', 'light', 'system'].map(t => h('button', {
        type: 'button', class: `seg-btn${(localTheme() || 'dark') === t ? ' on' : ''}`, text: t[0].toUpperCase() + t.slice(1),
        onclick: e => { e.stopPropagation(); setTheme(t); renderUserMenu(); } })))),
    btn('Log out', 'logout', async () => { await api('POST', '/api/logout').catch(() => {}); location.href = '/login.html'; }, 'menu-item'));
}

function wire() {
  hydrateIcons();
  $('#uploadBtn').onclick = () => $('#fileInput').click();
  $('#fileInput').onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
  $('#newFolderBtn').onclick = () => newFolder(null);
  $('#more').onclick = () => { state.page++; loadPage(); };
  $('#backupNow').onclick = async () => {
    try { await api('POST', '/api/backup/run'); toast('Backup started'); } catch (e) { toast(e.message, true); return; }
    for (let i = 0; i < 120; i++) { await sleep(3000); const s = await loadStats(); if (s && !s.backup.running) break; }
  };
  let st;
  $('#search').oninput = e => { clearTimeout(st); st = setTimeout(() => { state.q = e.target.value.trim(); clearSelection(); reload(); }, 300); };
  $('#kind').onchange = e => { state.kind = e.target.value; clearSelection(); reload(); };
  $('#uploader').onchange = e => { state.uploader = e.target.value; if (state.view === 'mine') { state.view = 'all'; renderNav(); } clearSelection(); reload(); };
  $('#sort').onchange = e => { state.sort = e.target.value; reload(); };
  const setLayout = l => { state.layout = l; try { localStorage.setItem('ms-layout', l); } catch { /* ignore */ } reload(); };
  $('#viewGrid').onclick = () => setLayout('grid');
  $('#viewList').onclick = () => setLayout('list');
  $('#menuBtn').onclick = openSidebar;
  $('#closeSidebar').onclick = closeSidebar;
  $('#scrim').onclick = closeSidebar;
  $('#toggleUploads').onclick = () => $('#uploads').classList.toggle('collapsed');
  $('#clearDone').onclick = () => {
    for (const t of tasks.filter(x => x.state === 'done')) { t.el.remove(); tasks.splice(tasks.indexOf(t), 1); }
    if (!tasks.length) $('#uploads').hidden = true;
    renderUploadsTitle();
  };

  const menu = $('#userMenu');
  $('#userBtn').onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; };
  document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.hidden = true; });

  const viewer = $('#viewer');
  viewer.addEventListener('close', stopViewerMedia);
  viewer.addEventListener('click', e => { if (e.target === viewer) viewer.close(); });
  $('#team').addEventListener('click', e => { if (e.target === $('#team')) $('#team').close(); });
  document.addEventListener('keydown', e => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (viewer.open && !$('#modal').open) {
      if (e.key === 'ArrowRight' && e.target.tagName !== 'VIDEO') step(1);
      if (e.key === 'ArrowLeft' && e.target.tagName !== 'VIDEO') step(-1);
      return;
    }
    if (e.key === 'Escape' && state.selected.size) clearSelection();
    if (e.key === '/' && !$('#modal').open && !$('#team').open) { e.preventDefault(); $('#search').focus(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !$('#modal').open && !$('#team').open) {
      e.preventDefault();
      state.items.forEach(f => state.selected.add(f.id));
      toggleSelect(state.items[0]?.id); toggleSelect(state.items[0]?.id); // refresh UI
    }
  });

  // Drag and drop anywhere on the page
  let depth = 0;
  const overlay = $('#dropOverlay');
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', e => {
    if (!hasFiles(e) || !can('editor')) return;
    e.preventDefault(); depth++;
    $('#dropTarget').textContent = currentFolderId() ? `into “${folderPath(currentFolderId())}”` : 'into “Not in a folder”';
    overlay.hidden = false;
  });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; overlay.hidden = true;
    addFiles([...e.dataTransfer.files]);
  });
  window.addEventListener('beforeunload', e => {
    if (tasks.some(t => ['uploading', 'queued', 'retrying'].includes(t.state))) { e.preventDefault(); e.returnValue = ''; }
  });
}

(async function init() {
  wire();
  let cfg;
  try { cfg = await api('GET', '/api/config'); } catch { return; }
  state.me = cfg.me;
  state.kinds = cfg.kinds;
  state.exts = cfg.exts;
  state.convert = cfg.convert;
  document.body.dataset.role = state.me.role;
  $('#uploadBtn').hidden = !can('editor');
  $('#kind').append(...Object.entries(state.kinds).map(([k, label]) => h('option', { value: k, text: label })));
  renderUserMenu();
  await loadPeople();
  await loadFolders();
  await Promise.all([reload(), loadStats(), refreshResumeHint()]);
  setInterval(loadStats, 60000);
})();
