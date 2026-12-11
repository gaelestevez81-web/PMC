/* Poker Masterclass Coach — PWA. All data is imported from one zip (PokerMasterclassCoach_DATA.zip)
   and stored in the device's IndexedDB. Content and interface in English. */
'use strict';

const VERSION = '1.30.0';
const POS = ['utg', 'utg1', 'lj', 'hj', 'co', 'btn', 'sb', 'bb'];
const POS_LABEL = { utg: 'UTG', utg1: 'UTG+1', lj: 'LJ', hj: 'HJ', co: 'CO', btn: 'BU', sb: 'SB', bb: 'BB' };
const TYPE_ORDER = ['rfi', 'vslimp', 'vsrfi', 'vsopenjam', 'vslimp-allin', 'vs3bet', 'vsallin', 'limp-vsraise', 'limp-vsallin'];
const SIT = { // grupos de situación para filtros del trainer
  rfi: 'Open (RFI)', vsrfi: 'vs open', vs3bet: 'vs 3bet', jam: 'vs jam / all-in', limp: 'Limp',
};
const sitOf = (t) => t === 'rfi' ? 'rfi' : t === 'vsrfi' ? 'vsrfi' : t === 'vs3bet' ? 'vs3bet'
  : (t === 'vsopenjam' || t === 'vsallin') ? 'jam' : 'limp';

// ---------- utilidades ----------
const $ = (s, el = document) => el.querySelector(s);
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim();
  if (t.content.children.length <= 1) return t.content.firstElementChild;
  const d = document.createElement('div'); d.append(...t.content.childNodes); return d; };
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const store = {
  get(k, d) { try { const v = localStorage.getItem('pmc_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('pmc_' + k, JSON.stringify(v)); } catch (e) {} },
};

// ---------- IndexedDB ----------
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('pmcoach', 3);   // v2 (1.9.0): + 'hands' (Leak Finder) · v3 (1.11.0): + 'tours' (Bankroll)
    r.onupgradeneeded = () => { const d = r.result;
      if (!d.objectStoreNames.contains('img')) d.createObjectStore('img');
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');
      if (!d.objectStoreNames.contains('hands')) d.createObjectStore('hands', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('tours')) d.createObjectStore('tours', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function idb(storeName, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(storeName, mode);
    const out = fn(tx.objectStore(storeName));
    tx.oncomplete = () => res(out && typeof out === 'object' && 'readyState' in out ? out.result : out);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}
const getMeta = (k) => idb('meta', 'readonly', s => s.get(k));
const setMeta = (k, v) => idb('meta', 'readwrite', s => s.put(v, k));

const urlCache = new Map();
async function imgURL(file) {
  if (urlCache.has(file)) return urlCache.get(file);
  const blob = await idb('img', 'readonly', s => s.get(file));
  if (!blob) return '';
  const u = URL.createObjectURL(blob);
  urlCache.set(file, u);
  if (urlCache.size > 160) { const [k, v] = urlCache.entries().next().value; URL.revokeObjectURL(v); urlCache.delete(k); }
  return u;
}
async function setImg(imgEl, file) { imgEl.src = await imgURL(file); }

// ---------- datos en memoria ----------
let MAN = null;            // manifest
let FICHAS = [];           // index.json
let FBY = {};              // id -> ficha
let FT = {};               // file -> texto md
let PR = null;             // principles.json
let PB = null;             // playbook.json (v1.2)
let MEDIA = {};            // media.json: lesson id -> {images, tables} (v1.3)
let SPOTS = [];            // stack_spots.json (v1.3)
let RULE = {};             // code -> {code,text,src,fichas,master}
let MASTER = {};           // code -> master
let RINDEX = [];           // rangos
let BY = {};               // BY[pos][stack] = [entries]
let RD = null;             // rangedata.json (v1.8): measured frequencies per hand
let RDF = {};
let PJ = null, GLOSS = {}, KEYX = {}, CAPS = {};
let WHY = null, WHYT = null, BD = null, BDT = null;   // v1.20: breakdown.json, range_texts.json (Range breakdown)   // v1.18: why.json, why_texts.json (Trainer 'Why?' panel)
   // v1.13: path.json, glossary.json, keys.json, captions.json              // file -> measured range
const ready = () => !!(PR && FICHAS.length);

function loadData(d) {
  MAN = d.manifest; FT = d.fichas || {}; PR = d.principles; PB = d.playbook || null; MEDIA = d.media || {}; SPOTS = (d.stack_spots && d.stack_spots.spots) || [];
  FICHAS = (d.index || []).map(f => ({
    ...f,
    types: String(f.type || '').split(/[;+]/).map(s => s.trim()).filter(Boolean),
    parsed: null,
  }));
  FBY = {}; FICHAS.forEach(f => FBY[f.id] = f);
  RULE = {}; MASTER = {};
  (PR.masters || []).forEach(m => { MASTER[m.code] = m; m.rules.forEach(r => { r.master = m.code; RULE[r.code] = r; }); });
  buildRanges(d.ranges || []);
  PJ = d.path || null; GLOSS = d.glossary || {}; KEYX = d.keys || {}; CAPS = d.captions || {}; WHY = d.why || null; WHYT = d.why_texts || null; BD = d.breakdown || null; BDT = d.range_texts || null; PATH = null; GLRE = null;
  RD = d.rangedata || null; RDF = {}; if (RD && RD.ranges) RD.ranges.forEach(r => RDF[r.file] = r);
}
function buildRanges(list) {
  RINDEX = list.slice().sort((a, b) => POS.indexOf(a.pos) - POS.indexOf(b.pos) || b.stack - a.stack || a.order - b.order);
  BY = {};
  for (const e of RINDEX) { ((BY[e.pos] ||= {})[e.stack] ||= []).push(e); }
}
const stacksOf = (pos) => Object.keys(BY[pos] || {}).map(Number).sort((a, b) => b - a);
const allStacks = () => [...new Set(RINDEX.map(e => e.stack))].sort((a, b) => b - a);
const famName = (id) => { const f = (PR.families || []).find(x => x.id === id); return f ? f.name : id; };

// ---------- parseo de fichas ----------
function parseFicha(f) {
  if (f.parsed) return f.parsed;
  const txt = FT[f.file] || '';
  const P = { rule: '', why: '', key: [], numbers: '', hooks: [], ex: [], extra: [] };
  let cur = null;
  const lines = txt.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || i < 2 && /^(id:|spot:)/.test(l)) continue;
    let m;
    if ((m = l.match(/^RULE:\s*(.*)$/))) { P.rule = m[1]; cur = 'rule'; continue; }
    if ((m = l.match(/^WHY:\s*(.*)$/))) { P.why = m[1]; cur = 'why'; continue; }
    if (/^KEY POINTS/.test(l)) { cur = 'key'; const r = l.replace(/^KEY POINTS:?\s*/, ''); if (r) P.key.push(r); continue; }
    if ((m = l.match(/^NUMBERS[^:]*:\s*(.*)$/))) { P.numbers = m[1]; cur = 'numbers'; continue; }
    if ((m = l.match(/^STACK hooks:\s*(.*)$/))) { P.hooks = m[1].split(/,\s*(?=\+)|^\+/).map(s => s.replace(/^\+/, '').trim()).filter(Boolean); cur = 'hooks'; continue; }
    if ((m = l.match(/^EXERCISES:\s*(.*)$/))) { P.ex = parseEx(m[1]); cur = 'ex'; continue; }
    if (/^ASSETS:/.test(l)) { cur = 'assets'; continue; }
    if (cur === 'assets') continue;
    const b = l.replace(/^[-•]\s*/, '');
    if (cur === 'key' || l.startsWith('- ')) P.key.push(b);
    else if (cur === 'rule') P.rule += ' ' + l;
    else if (cur === 'why') P.why += ' ' + l;
    else if (cur === 'numbers') P.numbers += ' ' + l;
    else if (cur === 'ex') P.ex.push(...parseEx(l));
    else P.extra.push(b);
  }
  f.parsed = P;
  return P;
}
function parseEx(s) {
  return s.split(/\s+·\s+|\s*;\s*(?=")/).map(x => x.trim()).filter(Boolean).map(x => {
    x = x.replace(/^"|"$/g, '');
    let q = x, a = '';
    if (x.endsWith(')')) {
      let d = 0, k = x.length - 1;
      for (; k >= 0; k--) { if (x[k] === ')') d++; else if (x[k] === '(') { d--; if (d === 0) break; } }
      if (k > 0) { q = x.slice(0, k).trim().replace(/:\s*$/, '').replace(/"\s*$/, ''); a = x.slice(k + 1, -1).trim(); }
    }
    q = q.replace(/^"|"$/g, '').replace(/"/g, '');
    return { q, a };
  }).filter(e => e.q.length > 3);
}

// ---------- importación ----------
async function importZip(file, onProgress) {
  onProgress(0, 'Opening the zip…');
  const zip = await JSZip.loadAsync(file);
  const find = (re) => zip.file(re)[0];
  const man = find(/(^|\/)manifest\.json$/);
  const idx = find(/(^|\/)index\.json$/);
  const pr = find(/(^|\/)principles\.json$/);
  const mm = find(/(^|\/)media_manifest\.json$/);
  if (mm && !man) return importMedia(zip, mm, onProgress);
  if (!man || !idx || !pr) throw new Error('This zip is not PokerMasterclassCoach_DATA.zip (manifest.json, index.json or principles.json is missing).');
  const prefix = man.name.slice(0, man.name.length - 'manifest.json'.length);
  const manifest = JSON.parse(await man.async('string'));
  const index = JSON.parse(await idx.async('string'));
  const principles = JSON.parse(await pr.async('string'));
  const ssf = zip.file(prefix + 'stack_spots.json');
  const stack_spots = ssf ? JSON.parse(await ssf.async('string')) : null;
  const mdf = zip.file(prefix + 'media.json');
  const media = mdf ? JSON.parse(await mdf.async('string')) : {};
  const pbf = zip.file(prefix + 'playbook.json');
  const playbook = pbf ? JSON.parse(await pbf.async('string')) : null;
  const rj = zip.file(prefix + 'ranges/ranges.json');
  const ranges = rj ? JSON.parse(await rj.async('string')) : [];
  const rdf = zip.file(prefix + 'rangedata.json');
  const rangedata = rdf ? JSON.parse(await rdf.async('string')) : null;
  const opt = async (n) => { const z = zip.file(prefix + n); return z ? JSON.parse(await z.async('string')) : null; };
  const path = await opt('path.json'), glossary = await opt('glossary.json'), keys = await opt('keys.json'), captions = await opt('captions.json'), why = await opt('why.json'), why_texts = await opt('why_texts.json'), breakdown = await opt('breakdown.json'), range_texts = await opt('range_texts.json');
  onProgress(0.03, 'Reading lessons…');
  const fichas = {};
  for (const f of index) { const z = zip.file(prefix + f.file); if (z) fichas[f.file] = await z.async('string'); }
  await setMeta('data', { manifest, index, principles, playbook, media, stack_spots, fichas, rangedata, path, glossary, keys, captions, why, why_texts, breakdown, range_texts, ranges: [] });
  // imágenes de rangos
  await idb('img', 'readwrite', s => { const r = s.openCursor(); r.onsuccess = () => { const c = r.result; if (c) { if (!String(c.key).startsWith('media/')) c.delete(); c.continue(); } }; return null; });
  const ok = [];
  const BATCH = 20;
  for (let i = 0; i < ranges.length; i += BATCH) {
    const chunk = ranges.slice(i, i + BATCH);
    const blobs = await Promise.all(chunk.map(async e => {
      const f = zip.file(prefix + e.file);
      if (!f) return null;
      return new Blob([await f.async('arraybuffer')], { type: 'image/webp' });
    }));
    await idb('img', 'readwrite', s => { chunk.forEach((e, j) => { if (blobs[j]) { s.put(blobs[j], e.file); ok.push(e); } }); });
    onProgress(0.05 + 0.95 * Math.min(1, (i + BATCH) / ranges.length), `Saving ranges… ${Math.min(ranges.length, i + BATCH)}/${ranges.length}`);
  }
  const data = { manifest, index, principles, playbook, media, stack_spots, fichas, rangedata, path, glossary, keys, captions, why, why_texts, breakdown, range_texts, ranges: ok };
  await setMeta('data', data);
  await setMeta('importedAt', new Date().toISOString());
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
  return data;
}
async function importMedia(zip, mm, onProgress) {
  const prefix = mm.name.slice(0, mm.name.length - 'media_manifest.json'.length);
  const info = JSON.parse(await mm.async('string'));
  const files = info.files || [];
  const BATCH = 20; let n = 0;
  for (let i = 0; i < files.length; i += BATCH) {
    const chunk = files.slice(i, i + BATCH);
    const blobs = await Promise.all(chunk.map(async f => { const z = zip.file(prefix + f); return z ? new Blob([await z.async('arraybuffer')], { type: 'image/webp' }) : null; }));
    await idb('img', 'readwrite', s => { chunk.forEach((f, j) => { if (blobs[j]) { s.put(blobs[j], f); n++; } }); });
    onProgress(Math.min(1, (i + BATCH) / files.length), `Saving course images… ${Math.min(files.length, i + BATCH)}/${files.length}`);
  }
  const parts = (await getMeta('mediaParts').catch(() => null)) || {};
  parts[info.part || 1] = { n, of: info.parts || 1, at: new Date().toISOString() };
  await setMeta('mediaParts', parts);
  await setMeta('mediaCount', Object.values(parts).reduce((a, p) => a + p.n, 0));
  return { mediaOnly: true, n };
}
function pickZip() {
  return new Promise(res => { const inp = $('#zip-input'); inp.value = ''; inp.onchange = () => res(inp.files[0] || null); inp.click(); });
}
async function runImport() {
  const file = await pickZip();
  if (!file) return;
  const m = $('#main'); m.innerHTML = '';
  const box = h(`<div class="welcome card"><div class="big">📦</div><h2>Importing data…</h2>
    <p class="muted" id="imp-msg">Reading ${esc(file.name)}. Don't close the app.</p>
    <div class="progress"><div id="imp-bar"></div></div></div>`);
  m.append(box);
  try {
    const data = await importZip(file, (p, msg) => { $('#imp-bar').style.width = (p * 100).toFixed(0) + '%'; if (msg) $('#imp-msg').textContent = msg; });
    urlCache.forEach(u => URL.revokeObjectURL(u)); urlCache.clear();
    if (data.mediaOnly) { location.hash = '#/settings'; route(); return; }
    loadData(data);
    location.hash = '#/home'; route();
  } catch (err) {
    box.innerHTML = `<div class="big">⚠️</div><h2>Import failed</h2><p class="muted">${esc(err.message || err)}</p>
      <button class="btn" id="retry">Try again</button>`;
    $('#retry').onclick = runImport;
  }
}
function welcome(m) {
  m.append(h(`<div class="welcome card">
    <div class="big">♠</div>
    <h2>Welcome to Poker Masterclass Coach</h2>
    <p class="muted">To start, import your <b>PokerMasterclassCoach_DATA.zip</b> file from Files.
    Everything (lessons, principles, ranges and images) is stored only on this device and the app works offline.</p>
    <button class="btn" id="imp">Import data</button>
    <p class="muted" style="font-size:13px;margin-top:18px">Tip: add the app to your Home Screen (Share → Add to Home Screen) so the iPad keeps the data. The import takes a minute or two.</p>
  </div>`));
  $('#imp').onclick = runImport;
}

// ---------- modo oscuro ----------
function setDark(on) { store.set('dark', on); document.body.classList.toggle('dark', on); document.documentElement.classList.toggle('dark', on);
  const tc = document.querySelector('meta[name=theme-color]'); if (tc) tc.content = on ? '#161917' : '#F6F1E7';
  const b = document.getElementById('darkfab'); if (b) { b.textContent = on ? '☀️' : '🌙'; b.title = on ? 'Light mode' : 'Dark mode'; b.setAttribute('aria-label', b.title); } }

// ---------- visor de rangos (v1.4): recorte 'Hands + actions' y ajuste al tamaño de la ventana ----------
// Las capturas de GTO Wizard tienen dos diseños: 2042x955 (antiguo) y ~2548x1123 (nuevo).
// Recortes en fracciones de la imagen: grid = tabla 13x13, act = recuadro de frecuencias (Call/Fold...).
const CROPS = {
  old: { grid: [0, 0.5818, 0, 1], act: [0.583, 1, 0.035, 0.295] },
  neu: { grid: [0, 0.5775, 0.03, 1], act: [0.584, 1, 0.075, 0.27] },
};
const cropsFor = (w, h) => (w / h > 2.2 ? CROPS.neu : CROPS.old);
const FITTERS = new Set();
function fitAll() { FITTERS.forEach(f => { if (!f.el.isConnected) FITTERS.delete(f); else f.fn(); }); }
window.addEventListener('resize', () => { clearTimeout(fitAll.t); fitAll.t = setTimeout(fitAll, 80); });
window.addEventListener('orientationchange', () => setTimeout(fitAll, 250));
const headerH = () => { const t = document.querySelector('header.top'); return t ? t.getBoundingClientRect().height : 0; };
// dentro de un contenedor 'box' con aspect-ratio, coloca la imagen para mostrar solo la región c=[x0,x1,y0,y1]
function cropImg(box, url, c) {
  const im = document.createElement('img'); im.alt = ''; im.src = url; im.draggable = false;
  const cw = c[1] - c[0], ch = c[3] - c[2];
  Object.assign(im.style, { position: 'absolute', width: (100 / cw) + '%', height: (100 / ch) + '%', left: (-100 * c[0] / cw) + '%', top: (-100 * c[2] / ch) + '%', maxWidth: 'none' });
  box.append(im); return im;
}
// e = entrada de rango; opts: {mode:'smart'|'full', avail:()=>px de alto disponible, zoom, onDouble, onSingle}
function rangeView(e, opts = {}) {
  const el = h('<div class="rv"><div class="rv-in"></div></div>');
  const inner = $('.rv-in', el);
  let nat = null, url = '';
  const avail = opts.avail || (() => Math.max(260, window.innerHeight - headerH() - 24));
  const fit = () => {
    if (!nat) return;
    const W = el.clientWidth || el.parentElement.clientWidth; const H = avail() * (opts.zoom ? opts.zoom() : 1);
    inner.innerHTML = '';
    const mode = opts.mode ? opts.mode() : 'smart';
    if (mode === 'full') {
      const ar = nat.w / nat.h; const w = Math.min(opts.zoom ? Infinity : W, H * ar);
      const f = h(`<div class="rv-box" style="width:${w}px;height:${w / ar}px"></div>`); cropImg(f, url, [0, 1, 0, 1]); inner.append(f); el.className = 'rv full'; return;
    }
    const C = cropsFor(nat.w, nat.h);
    const ga = ((C.grid[1] - C.grid[0]) * nat.w) / ((C.grid[3] - C.grid[2]) * nat.h);
    const aa = ((C.act[1] - C.act[0]) * nat.w) / ((C.act[3] - C.act[2]) * nat.h);
    const g = h('<div class="rv-box rv-grid"></div>'), a = h('<div class="rv-box rv-act"></div>');
    cropImg(g, url, C.grid); cropImg(a, url, C.act);
    let gw, aw, side;
    const z = opts.zoom ? opts.zoom() : 1;
    if (z > 1) { side = true; gw = H * ga; aw = Math.min(560, Math.max(260, W - gw - 10)); }
    else if (W - H * ga - 10 >= 200) { side = true; gw = Math.min(H * ga, W - 340); aw = Math.min(560, W - gw - 10); }
    else { side = false; gw = Math.min(W, (H - 8) / (1 / aa + 1 / ga)); gw = Math.max(gw, Math.min(W, 300)); aw = gw; }
    Object.assign(g.style, { width: gw + 'px', height: gw / ga + 'px' }); Object.assign(a.style, { width: aw + 'px', height: aw / aa + 'px' });
    el.className = 'rv ' + (side ? 'side' : 'stacked');
    if (side) inner.append(g, a); else inner.append(a, g);
  };
  imgURL(e.file).then(u => {
    if (!u) { inner.append(h('<p class="muted" style="padding:12px">Image not found.</p>')); return; }
    url = u; const pre = new Image(); pre.onload = () => { nat = { w: pre.naturalWidth, h: pre.naturalHeight }; fit(); }; pre.src = u;
  });
  FITTERS.add({ el, fn: fit });
  el._fit = fit;
  if (opts.onSingle || opts.onDouble) onTaps(el, opts.onSingle, opts.onDouble);
  return el;
}
// toque simple / doble toque (también doble clic). Evita el zoom de Safari con touch-action (CSS).
function onTaps(el, single, dbl) {
  let last = 0;
  el.addEventListener('click', (ev) => {
    const now = Date.now();
    if (dbl && now - last < 380) { last = 0; ev.preventDefault(); dbl(ev); return; }
    last = now; if (single) single(ev);
  });
}
// ================= v1.21.0 (COLA 35): 'Wide layout' — 3 columns on wide screens (Range breakdown | trainer + grid | Why?) =================
const WIDE = { v: !!store.get('wide', false) };
const wideOK = () => window.innerWidth >= 1200;   // below 1200px the CSS falls back to one column even if the button is on
function wideLabel(b) { b.innerHTML = WIDE.v ? '<span class="wic">▥</span> Normal layout' : '<span class="wic">▥</span> Wide layout'; b.title = (WIDE.v ? 'Back to one column' : 'Range breakdown | trainer | Why? side by side') + ' (key W)'; b.setAttribute('aria-pressed', WIDE.v ? 'true' : 'false'); }
function wideBtn(cls) { const b = h(`<button class="widebtn ${cls || ''}" type="button"></button>`); wideLabel(b); b.onclick = () => setWide(!WIDE.v); return b; }
function setWide(v) {
  WIDE.v = !!v; store.set('wide', WIDE.v); document.body.classList.toggle('wide', WIDE.v);
  document.querySelectorAll('.widebtn').forEach(wideLabel);
  if (lbEntry && !$('#lightbox').classList.contains('hidden')) paintLB();
  setTimeout(fitAll, 30);
}
function wideTop() { const t = document.querySelector('header.top'); if (t) document.documentElement.style.setProperty('--wtop', t.offsetHeight + 'px'); }
window.addEventListener('resize', wideTop);
function wide3(cls) { return h(`<div class="lw3 ${cls || ''}"><div class="c3c"></div><div class="c3l"></div><div class="c3r"></div><div class="c3g"></div></div>`); }
document.addEventListener('keydown', ev => {
  if ((ev.key !== 'w' && ev.key !== 'W') || ev.metaKey || ev.ctrlKey || ev.altKey || !wideOK()) return;
  const t = ev.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  const lbOpen = !$('#lightbox').classList.contains('hidden');
  if (lbOpen ? !$('#lb-wide') || $('#lb-wide').style.display === 'none' : !document.querySelector('main .widebtn')) return;
  ev.preventDefault(); setWide(!WIDE.v);
});
// ---------- lightbox ----------
let lbZoom = 1, lbEntry = null, LBHAND = null;
const LBMODE = { v: store.get('lbmode', 'smart') };
function openLightbox(e, hk) {
  lbZoom = 1; lbEntry = e; LBHAND = hk == null ? null : hk; $('#lb-title').textContent = e.title || fullLabel(e);
  $('#lightbox').classList.remove('hidden');
  paintLB();
}
function paintLB() {
  const sc = $('.lb-scroll'); sc.innerHTML = ''; const e = lbEntry; if (!e) return;
  const isRange = !!e.pos;
  $('#lb-mode').style.display = isRange ? '' : 'none';
  $('#lb-wide').style.display = 'none';   // v1.21.0: shown below only when the chart has a breakdown / Why?
  $('#lb-mode').textContent = LBMODE.v === 'smart' ? 'Full screenshot' : 'Hands + actions';
  const avail = () => Math.max(200, sc.clientHeight - 12);
  if (isRange) {
    const rv = rangeView(e, { mode: () => LBMODE.v, avail, zoom: () => lbZoom, onDouble: () => { lbZoom = lbZoom > 1 ? 1 : 2; paintLB(); } });
    rv.classList.add('lb-rv');
    // v1.18.0: Why? panel under the chart (vs RFI / vs 3-bet)
    const rr = rdOf(e), wp = rr && whyPanel(e, LBHAND, { lb: true }), bp = rr && bdPanel(e, LBHAND, { lb: true });   // v1.20.0: + Range breakdown
    sc.classList.toggle('haswhy', !!(wp || bp));
    $('#lb-wide').style.display = (wp || bp) ? '' : 'none';
    if (wp || bp) {
      // v1.21.0: 3 columns in wide layout (breakdown | chart + grid | Why?); one column otherwise (chart, grid, breakdown, Why?)
      const L3 = wide3('lbx whylbwrap'), [cc, cl, cr, cg] = L3.children; sc.append(L3); cc.append(rv);
      cg.append(h(`<p class="lbhint">${wp ? 'Tap a hand to see why the chart plays it that way.' : ''}</p>`));
      const g = miniGrid(rr, -1); cg.append(g); if (bp) cl.append(bp); if (wp) cr.append(wp);
      if (bp) bp.linkGrid(g);
      L3.addEventListener('click', ev => { const a = ev.target.closest('a[href^="#/"]'); if (a) $('#lb-close').click(); });
    } else sc.append(rv);
    if (wp) {
      const g = $('.whylbwrap .c3g .mgrid', sc);
      whyGridLink(g, wp); const prev = wp.onPick; wp.onPick = (k, q) => { LBHAND = k; prev && prev(k, q); };
      wp.show(LBHAND == null ? wp.defHand() : LBHAND);
    }
  } else {
    sc.classList.remove('haswhy');
    const box = h('<div class="lb-plain"><img alt=""></div>'); const im = $('img', box); sc.append(box);
    const fit = () => { if (!im.naturalWidth) return; const r = Math.min(sc.clientWidth / im.naturalWidth, (sc.clientHeight - 8) / im.naturalHeight) * lbZoom; im.style.width = im.naturalWidth * r + 'px'; };
    im.onload = fit; setImg(im, e.file); FITTERS.add({ el: box, fn: fit });
    onTaps(box, null, () => { lbZoom = lbZoom > 1 ? 1 : 2; fit(); });
  }
}
function zoomLB(d) { lbZoom = Math.max(1, Math.min(4, lbZoom + d)); paintLB(); }
// ---------- modal genérico (v1.4): p.ej. 'See ranges' dentro de una lección ----------
function openModal(title, render) {
  const md = $('#modal'); $('#m-title').textContent = title; const body = $('#m-body'); body.innerHTML = '';
  md.classList.remove('hidden'); document.body.classList.add('noscroll');
  render(body);
}
function closeModal() { const md = $('#modal'); if (!md || md.classList.contains('hidden')) return; md.classList.add('hidden'); $('#m-body').innerHTML = ''; document.body.classList.remove('noscroll'); }

// ---------- router (v1.4: Back/Home globales + vuelta al punto exacto) ----------
const NAV = { stack: [], scroll: {} };   // pila de hashes visitados y scroll por hash
try { const o = JSON.parse(sessionStorage.getItem('pmc_nav') || 'null'); if (o) Object.assign(NAV, o); } catch (e) {}
const saveNav = () => { try { sessionStorage.setItem('pmc_nav', JSON.stringify(NAV)); } catch (e) {} };
let navBack = false;
function route() {
  let parts = (location.hash.replace(/^#\/?/, '') || 'home').split('/').map(decodeURIComponent);
  if (parts[0] === 'study' && ready()) { openRule(parts[1], parts[2]); history.replaceState(null, '', '#/fichas'); parts = ['fichas']; }
  const v = parts[0];
  const hash = location.hash || '#/home';
  // pila de navegación
  let isBack = navBack; navBack = false;
  const st = NAV.stack;
  if (!route.keepScroll) {
    if (st.length >= 2 && st[st.length - 2] === hash) { st.pop(); isBack = true; }
    else if (st[st.length - 1] !== hash) st.push(hash);
    if (st.length > 60) st.splice(0, st.length - 60);
    saveNav();
  }
  closeModal(); if (!(v === 'trainer' && parts[1] === 'run')) LIVEKEY = null;
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.v === (['ficha', 'path', 'search', 'glossary'].includes(v) ? 'fichas' : v)));
  const bb = document.getElementById('navback'); if (bb) bb.disabled = st.length < 2 && v === 'home';
  const m = $('#main'); m.innerHTML = '';
  if (v !== 'settings' && v !== 'leaks' && v !== 'bankroll' && !ready()) { welcome(m); return; }
  const views = { home: viewHome, path: viewPath, playbook: viewPlaybook, fichas: viewFichas, ficha: viewFicha, stack: viewStack, ranges: viewRanges, trainer: viewTrainer, settings: viewSettings, search: viewSearch, glossary: viewGlossary, leaks: (mm, a) => viewLeaks(mm, a), bankroll: (mm, a) => viewBankroll(mm, a) };
  (views[v] || viewHome)(m, parts.slice(1));
  if (['home', 'playbook', 'path'].includes(v)) glossify(m);
  if (isBack && NAV.scroll[hash] != null) { const y = NAV.scroll[hash]; const rs = () => window.scrollTo(0, y); rs(); setTimeout(rs, 80); setTimeout(rs, 350); }
  else if (!route.keepScroll) window.scrollTo(0, 0);
  route.keepScroll = false;
  applyZoom();
  fitAll();
}

// ---------- v1.16.0: page zoom (bottom bar), remembered per section (ranges, trainer, lessons...) ----------
const ZOOM = store.get('pzoom', {});
const zoomKey = () => ((location.hash.replace(/^#\/?/, '') || 'home').split('/')[0]) || 'home';
function applyZoom() {
  const k = zoomKey(), z = ZOOM[k] || 1, m = document.getElementById('main');
  if (m) { m.style.zoom = z === 1 ? '' : z; m.style.setProperty('--pz', z); }   // v1.21.0: --pz keeps the wide-layout side columns inside the screen when zoomed
  const b = document.getElementById('zpct'); if (b) b.textContent = Math.round(z * 100) + '%';
}
function setZoom(d) {
  const k = zoomKey(); let z = d === 0 ? 1 : Math.round(((ZOOM[k] || 1) + d) * 100) / 100;
  z = Math.max(0.6, Math.min(2.5, z)); if (z === 1) delete ZOOM[k]; else ZOOM[k] = z;
  store.set('pzoom', ZOOM); applyZoom(); setTimeout(fitAll, 30);
}
function goBack() {
  if (NAV.stack.length >= 2) { navBack = true; location.hash = NAV.stack[NAV.stack.length - 2]; }
  else go('#/home');
}
let scrollT = null;
window.addEventListener('scroll', () => { NAV.scroll[location.hash || '#/home'] = window.scrollY; clearTimeout(scrollT); scrollT = setTimeout(saveNav, 300); }, { passive: true });
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const rerender = () => { route.keepScroll = true; route(); };

function chipRow(values, active, label, onPick, disabledFn) {
  const row = h('<div class="chips"></div>');
  values.forEach(v => {
    const b = h(`<button class="chip">${esc(label(v))}</button>`);
    if (Array.isArray(active) ? active.includes(v) : v === active) b.classList.add('on');
    if (disabledFn && disabledFn(v)) b.disabled = true;
    b.onclick = () => onPick(v);
    row.append(b);
  });
  return row;
}

// ---------- progreso ----------
const KNOWN = new Set(store.get('known', []));
const saveKnown = () => store.set('known', [...KNOWN]);
const DONE = new Set(store.get('done', []));
const saveDone = () => store.set('done', [...DONE]);
const FAV = new Set(store.get('favF', []));
const saveFav = () => store.set('favF', [...FAV]);

// ================= INICIO =================
function ruleOfDay() {
  const all = Object.values(RULE); if (!all.length) return null;
  const d = new Date(); const seed = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
  return all[(seed * 2654435761 >>> 0) % all.length];
}
function viewHome(m) {
  const nRules = Object.keys(RULE).length;
  const hist = store.get('hist', []);
  const lastAcc = hist.length ? Math.round(100 * hist[0].ok / Math.max(1, hist[0].n)) + '%' : '—';
  const hero = h(`<div class="card hero-card">
    <div><h1>Poker Masterclass Coach</h1><div class="muted">Your study coach: principles, lessons, the S.T.A.C.K. method and ranges.</div></div></div>`);
  m.append(hero);
  m.append(h(`<div class="stats">
    <span class="stat"><b>${FICHAS.length}</b> lessons</span>
    <span class="stat"><b>${nRules}</b> rules · mastered <b>${KNOWN.size}</b></span>
    <span class="stat"><b>${RINDEX.length}</b> ranges</span>
    <span class="stat">Last trainer: <b>${lastAcc}</b></span></div>`));
  const r = ruleOfDay();
  if (r) {
    const c = h(`<div class="card rod"><div class="code">RULE OF THE DAY · ${esc(r.code)} · ${esc(famName(MASTER[r.master].family))}</div>
      <p style="font-weight:800">${esc(MASTER[r.master].title)}</p>${explainHTML(r)}
      <div class="row" style="margin-top:10px"><a class="mini" href="#/study/${encodeURIComponent(MASTER[r.master].family)}/${encodeURIComponent(r.master)}">Open rule ›</a></div></div>`);
    m.append(c);
  }
  const tiles = [
    ['#/playbook', '📘', 'Playbook', 'The coach\'s own strategy: game plan, population leaks, player profiles, tournament stages and checklists.'],
    ['#/path', '📖', 'Course', 'All lessons in one path: 7 levels from the language of poker to exploits, each lesson with what you will learn and why it comes now.'],
    ['#/fichas', '🗂️', 'Lessons', 'Library: every lesson and every rule by topic, with filters.'],
    ['#/search', '🔍', 'Search', 'Search lessons, rules, Playbook and the glossary at once.'],
    ['#/stack', '🧠', 'S.T.A.C.K.', 'The method to think through any spot, and practice solving real spots.'],
    ['#/ranges', '♠', 'Ranges', 'Range viewer by position and stack, plus comparisons.'],
    ['#/trainer', '🎯', 'Trainer', 'Play preflop hands at a live table (fold / call / raise / all-in), pick the right range, or name the spot. Stats by position.'],
    ['#/leaks', '🔎', 'Leak Finder', 'Import your hand histories: preflop vs the charts, postflop vs the course, Top 5 leaks and your monthly score.'],
    ['#/bankroll', '💰', 'Bankroll', 'Your bankroll plan, like your Excel: dashboard, STAKES by month, Mtt Selection and Action Selling.'],
    ['#/settings', '⚙︎', 'Settings', 'Import data, storage and progress.'],
  ];
  const g = h('<div class="home-grid"></div>');
  tiles.forEach(([href, ic, t, d]) => g.append(h(`<a class="htile" href="${href}"><div class="ic">${ic}</div><div class="t">${t}</div><div class="d">${d}</div></a>`)));
  m.append(g);
}

// ================= REGLAS (Study fusionado en Lessons, v1.4) =================
function openRule(fam, master) { // '#/study/<fam>/<master>' -> Lessons · Rules
  const M = MASTER[master] || (PR.masters || []).find(x => x.family === fam);
  LS.view = 'rules'; LS.grp = M ? masterGroup(M) : (FAM_SEC[fam] || 'all'); LS.open = M ? M.code : null; saveLS();
}
const ruleHref = (master) => `#/study/${encodeURIComponent(MASTER[master] ? MASTER[master].family : '')}/${encodeURIComponent(master)}`;
// v1.4: explicación 'de profesor' (principles.json rules[].explain = {what, why, example, mistake, apply})
function explainHTML(r) {
  const x = r && r.explain; if (!x) return `<p>${esc(r.text)}</p>`;
  return `<div class="xpl"><p class="xwhat">${cardsHTML(x.what)}</p>
    <div class="xrow"><span class="xl">Why</span><div>${cardsHTML(x.why)}</div></div>
    ${x.example ? `<div class="xrow xex"><span class="xl">Example</span><div>${cardsHTML(x.example)}</div></div>` : ''}
    ${x.mistake ? `<div class="xrow xmis"><span class="xl">Typical mistake</span><div>${cardsHTML(x.mistake)}</div></div>` : ''}
    ${x.apply ? `<div class="xrow xapp"><span class="xl">How to apply it</span><div>${cardsHTML(x.apply)}</div></div>` : ''}
    <details class="xshort"><summary>Short form (original rule)</summary><p>${esc(r.text)}</p></details></div>`;
}
function ruleEl(r, showMaster) {
  const el = h(`<div class="rule${KNOWN.has(r.code) ? ' known' : ''}">
    <div class="rc">${esc(r.code)}${showMaster ? ' · ' + esc(MASTER[r.master].title) : ''}</div>
    ${explainHTML(r)}
    <div class="acts"><button class="mini k">${KNOWN.has(r.code) ? '✓ Mastered' : 'Mark as mastered'}</button>
    ${r.fichas.length ? `<button class="mini f">Lessons (${r.fichas.length})</button>` : ''}</div>
    <div class="flist" style="display:none"></div></div>`);
  $('.k', el).onclick = () => {
    KNOWN.has(r.code) ? KNOWN.delete(r.code) : KNOWN.add(r.code); saveKnown();
    el.classList.toggle('known', KNOWN.has(r.code)); $('.k', el).textContent = KNOWN.has(r.code) ? '✓ Mastered' : 'Mark as mastered';
    $('.k', el).classList.toggle('on', KNOWN.has(r.code));
  };
  $('.k', el).classList.toggle('on', KNOWN.has(r.code));
  const fb = $('.f', el);
  if (fb) fb.onclick = () => {
    const l = $('.flist', el);
    if (l.style.display === 'none') {
      l.innerHTML = '';
      r.fichas.map(id => FBY[id]).filter(Boolean).forEach(f => l.append(fichaCard(f, true)));
      l.style.display = '';
    } else l.style.display = 'none';
  };
  return el;
}
// ================= PLAYBOOK (v1.2) =================
function pbItems() { const out = []; (PB && PB.sections || []).forEach(s => s.chapters.forEach(c => c.items.forEach((it, i) => out.push({ s, c, it, key: c.id + '.' + i })))); return out; }
function codeInfo(code) {
  if (RULE[code]) { const r = RULE[code]; const M = MASTER[r.master]; return { code, text: r.text, title: M.title, fam: M.family, master: M.code, rule: r }; }
  if (MASTER[code]) { const M = MASTER[code]; return { code, text: M.title, title: M.title, fam: M.family, master: M.code }; }
  return null;
}
function pbItemEl(it, ctx) {
  const el = h(`<div class="pb-item">
    ${ctx ? `<div class="rc">${esc(ctx)}</div>` : ''}
    <div class="pb-t">${esc(it.title)}</div>
    ${it.explain ? explainHTML(it) : `<p>${esc(it.text)}</p>
    ${it.example ? `<div class="pb-ex"><b>Example.</b> ${esc(it.example)}</div>` : ''}`}
    <div class="backed">${it.codes && it.codes.length ? '<div class="pb-codes"><span class="lab">Backed by</span></div>' : '<div class="pb-codes"><span class="lab muted">Coach\'s judgement</span></div>'}
    <div class="pb-rules"></div></div></div>`);
  const row = $('.pb-codes', el), box = $('.pb-rules', el);
  (it.codes || []).forEach(code => {
    const info = codeInfo(code); if (!info) return;
    const b = h(`<button class="mini">${esc(code)}</button>`);
    b.onclick = () => {
      const ex = box.querySelector(`[data-c="${code}"]`);
      if (ex) { ex.remove(); b.classList.remove('on'); return; }
      b.classList.add('on');
      const r = h(`<div class="rule" data-c="${esc(code)}"><div class="rc">${esc(code)} · ${esc(info.title)}</div>${info.rule ? explainHTML(info.rule) : `<p>${esc(info.text)}</p>`}
        <div class="acts"><a class="mini" href="#/study/${encodeURIComponent(info.fam)}/${encodeURIComponent(info.master)}">Open rule ›</a></div></div>`);
      box.append(r);
    };
    row.append(b);
  });
  return el;
}
function viewPlaybook(m, args) {
  if (!PB) { m.append(h('<h2>Playbook</h2>')); m.append(h('<div class="empty card">This data zip has no playbook. Re-import the latest PokerMasterclassCoach_DATA.zip from Settings.</div>')); return; }
  const [sid, cid] = args;
  if (sid === 'review') return pbReview(m);
  const sec = PB.sections.find(s => s.id === sid);
  if (sec) {
    m.append(h('<a class="back" href="#/playbook">‹ Playbook</a>'));
    m.append(h(`<h2>${esc(sec.title)}</h2>`));
    m.append(h(`<div class="card"><p style="margin:0">${esc(sec.intro)}</p></div>`));
    sec.chapters.forEach(c => {
      const d = h(`<details class="master"${c.id === cid || sec.chapters.length === 1 ? ' open' : ''}><summary><span class="code">${esc(c.id)}</span><span>${esc(c.title)}</span><span class="cnt2">${c.items.length}</span></summary>
        <p class="muted" style="margin:8px 4px">${esc(c.summary || '')}</p></details>`);
      c.items.forEach(it => d.append(pbItemEl(it)));
      m.append(d);
      if (c.id === cid) setTimeout(() => d.scrollIntoView({ block: 'start' }), 50);
    });
    const i = PB.sections.indexOf(sec), nx = PB.sections[(i + 1) % PB.sections.length];
    m.append(h(`<div class="row" style="margin-top:14px"><a class="btn" href="#/playbook/${encodeURIComponent(nx.id)}">Next: ${esc(nx.title)} ›</a></div>`));
    return;
  }
  m.append(h('<h2>Playbook</h2>'));
  m.append(h(`<p class="muted">The coach's own strategy, built from the ${Object.keys(RULE).length} rules. Every tip links to the rules behind it.</p>`));
  const q = h(`<input class="search" placeholder="Search the playbook: ‘bubble’, ‘station’, ‘turn probe’…" value="${esc(store.get('qPB', ''))}">`);
  m.append(q);
  const out = h('<div style="margin-top:12px"></div>'); m.append(out);
  const paint = () => {
    const s = q.value.trim().toLowerCase(); store.set('qPB', q.value); out.innerHTML = '';
    if (s.length >= 2) {
      const words = s.split(/\s+/);
      const hits = pbItems().filter(x => { const t = (x.it.title + ' ' + x.it.text + ' ' + (x.it.example || '') + ' ' + (x.it.explain ? Object.values(x.it.explain).join(' ') : '') + ' ' + x.c.title + ' ' + x.s.title).toLowerCase(); return words.every(w => t.includes(w)); });
      out.append(h(`<p class="muted">${hits.length} tips</p>`));
      hits.slice(0, 60).forEach(x => out.append(pbItemEl(x.it, x.s.title + ' › ' + x.c.title)));
      return;
    }
    const g = h('<div class="fam-grid"></div>');
    PB.sections.forEach(sx => {
      const n = sx.chapters.reduce((a, c) => a + c.items.length, 0);
      g.append(h(`<a class="fam" href="#/playbook/${encodeURIComponent(sx.id)}"><div class="n">${esc(sx.title)}</div>
        <div class="e">${sx.chapters.length} chapters · ${n} tips</div>
        <div class="e" style="margin-top:6px">${esc(sx.chapters.map(c => c.title).join(' · '))}</div></a>`));
    });
    out.append(g);
    out.append(h(`<div class="row" style="margin-top:14px"><a class="btn" href="#/playbook/review">🎴 Review mode</a></div>`));
  };
  q.oninput = paint; paint();
}
function pbReview(m) {
  m.append(h('<a class="back" href="#/playbook">‹ Playbook</a>'));
  m.append(h('<h2>Playbook review</h2>'));
  const PBS = store.get('pbSec', []);
  const secs = PB.sections;
  const r = chipRow(secs.map(s => s.id), PBS, id => secs.find(s => s.id === id).title, v => { const i = PBS.indexOf(v); i >= 0 ? PBS.splice(i, 1) : PBS.push(v); store.set('pbSec', PBS); rerender(); });
  r.prepend(h('<span class="lab">Sections</span>')); m.append(r);
  const pool = pbItems().filter(x => !PBS.length || PBS.includes(x.s.id));
  const seen = store.get('pbSeen', {});
  const area = h('<div style="margin-top:12px"></div>'); m.append(area);
  const next = () => {
    const w = pool.map(x => ({ x, w: seen[x.key] === 2 ? 0.3 : seen[x.key] === 1 ? 2 : 3 }));
    let t = w.reduce((a, b) => a + b.w, 0) * Math.random(); let cur = w[w.length - 1].x;
    for (const e of w) { t -= e.w; if (t <= 0) { cur = e.x; break; } }
    area.innerHTML = '';
    const c = h(`<div class="card"><div class="rc">${esc(cur.s.title)} › ${esc(cur.c.title)}</div>
      <p style="font-weight:800;font-size:18px">${esc(cur.it.title)}</p>
      <p class="muted">What is the plan? Think it through, then reveal.</p>
      <div class="row"><button class="btn" id="rv">Reveal</button></div><div id="ans"></div></div>`);
    area.append(c);
    $('#rv', c).onclick = () => {
      $('#rv', c).remove();
      const a = $('#ans', c); a.append(pbItemEl(cur.it));
      const row = h('<div class="row" style="margin-top:10px"><button class="btn" id="r0">Didn\'t know</button><button class="btn" id="r1">Knew it</button></div>');
      a.append(row);
      $('#r0', a).onclick = () => { seen[cur.key] = 1; store.set('pbSeen', seen); next(); };
      $('#r1', a).onclick = () => { seen[cur.key] = 2; store.set('pbSeen', seen); next(); };
    };
  };
  const known = pool.filter(x => seen[x.key] === 2).length;
  m.insertBefore(h(`<div class="stats"><span class="stat"><b>${pool.length}</b> tips in pool</span><span class="stat">Known <b>${known}</b></span></div>`), area);
  if (pool.length) next(); else area.append(h('<div class="empty card">No tips for this filter.</div>'));
}

// ================= FICHAS =================
const FF = store.get('ff', { q: '', type: [], street: [], value: [], stack: [], fav: false });
const STACK_BANDS = { '≤15bb': [0, 15], '16-30bb': [16, 30], '31-60bb': [31, 60], '60bb+': [61, 999] };
let lastList = [];
function fichaMatches(f) {
  if (FF.fav && !FAV.has(f.id)) return false;
  if (FF.type.length && !FF.type.some(t => f.types.includes(t))) return false;
  if (FF.street.length && !FF.street.some(t => f.street.includes(t))) return false;
  if (FF.value.length && !FF.value.includes(f.value)) return false;
  if (FF.stack.length) {
    if (f.stack_min == null) return false;
    if (!FF.stack.some(b => { const [a, z] = STACK_BANDS[b]; return f.stack_max >= a && f.stack_min <= z; })) return false;
  }
  const q = FF.q.trim().toLowerCase();
  if (q.length >= 2) {
    const t = (f.title + ' ' + f.spot + ' ' + (FT[f.file] || '')).toLowerCase();
    if (!q.split(/\s+/).every(w => t.includes(w))) return false;
  }
  return true;
}
function fichaCard(f, compact) {
  const P = parseFicha(f);
  return h(`<a class="fcard" href="#/ficha/${encodeURIComponent(f.id)}">
    <div class="t">${DONE.has(f.id) ? '<span class="okmark">✓</span> ' : ''}${FAV.has(f.id) ? '★ ' : ''}${esc(f.title)}</div>
    <div class="s">${esc(f.spot)}</div>
    ${compact ? '' : `<div class="r">${esc(P.rule)}</div>`}
    <div class="badges"><span class="bd ${esc(f.value)}">${f.value === 'A' ? 'Core' : f.value === 'B' ? 'Useful' : 'Intro'}</span>
    ${f.types.map(t => `<span class="bd">${esc(t)}</span>`).join('')}${f.street.map(t => `<span class="bd">${esc(t)}</span>`).join('')}
    ${f.stack_min != null ? `<span class="bd">${f.stack_min === f.stack_max ? f.stack_min : f.stack_min + '-' + f.stack_max}bb</span>` : ''}</div></a>`);
}
// ---- ruta de estudio ordenada (v1.3) ----
const PATH_SECTIONS = [ // v1.4: 8 topic groups (Study merged into Lessons)
  ['fund', 'Fundamentals', 'Bet or check, ranges, stack depth, sizing and study method.'],
  ['pre', 'Preflop & short stacks', 'Opening, blind defence, 3-bets, squeezes, limps, push/fold, heads-up.'],
  ['flop', 'Flop', 'C-bets, 3-bet pots, check-raises, defence, leads.'],
  ['later', 'Turn & river', 'Barrels, probes, sizing, value bets, bluffs, bluff-catching, blockers.'],
  ['mw', 'Multiway', 'Pots with three or more players.'],
  ['exp', 'Exploits & population', 'How the pool plays and how to punish it.'],
  ['tour', 'ICM & PKO', 'Bubble, pay jumps, coverage, final tables, bounties.'],
  ['mental', 'Mental game', 'Focus, tilt, variance, study habits.'],
];
const FAM_SEC = { BET: 'fund', RANGE: 'fund', SPR: 'fund', METHOD: 'fund', SIZE: 'fund', PF: 'pre', PUSH: 'pre', HU: 'pre', CB: 'flop', '3BP': 'flop', XR: 'flop', DEF: 'flop', DONK: 'later', BARREL: 'later', RBLUFF: 'later', RVALUE: 'later', BCATCH: 'later', BLOCK: 'later', MW: 'mw', EXPLOIT: 'exp', ICM: 'tour', PKO: 'tour', MENTAL: 'mental' };
const MASTER_SEC = { 'DONK.1': 'flop', 'DONK.4': 'flop', 'SIZE.5': 'later', 'XR.4': 'later' };
const masterGroup = (M) => MASTER_SEC[M.code] || FAM_SEC[M.family] || 'fund';
const groupName = (id) => (PATH_SECTIONS.find(x => x[0] === id) || [id, id])[1];
const COURSE_ORD = { Pads: 0, BBZ: 1, GTOW: 2, SPS: 3 };
function pathSection(f) {
  if (f.types.includes('Mental')) return 'mental';
  if (f.types.includes('PKO')) return 'tour';
  const cnt = {};
  (f.masters || []).forEach(mc => { const sec = MASTER_SEC[mc] || FAM_SEC[mc.split('.')[0]]; if (sec) cnt[sec] = (cnt[sec] || 0) + 1; });
  (f.codes || []).forEach(c => { const sec = FAM_SEC[c.split('.')[0]]; if (sec) cnt[sec] = (cnt[sec] || 0) + 0.25; });
  let best = null; for (const k in cnt) if (best == null || cnt[k] > cnt[best]) best = k;
  if (best) return best;
  const st = f.street || [];
  if (st.includes('ICM')) return 'tour'; if (st.includes('Multiway')) return 'mw'; if (st.includes('River')) return 'later';
  if (st.includes('Turn')) return 'later'; if (st.includes('Flop')) return 'flop'; if (st.includes('Preflop')) return 'pre'; return 'fund';
}
let PATH = null;
function pathList() {
  if (PATH) return PATH;
  FICHAS.forEach(f => { f.sec = pathSection(f); f.pl = null; });
  PATH = [];
  if (PJ && PJ.modules) {   // v1.13: one hand-made teaching path (fase9/path.json)
    const MODS = {}; PJ.modules.forEach(M => MODS[M.id] = M);
    const order = PJ.levels ? PJ.levels.flatMap(L => L.modules) : PJ.modules.map(M => M.id);
    const seen = new Set();
    order.forEach(mid => { const M = MODS[mid]; if (!M) return; M.lessons.forEach((id, k) => { const f = FBY[id]; if (!f || seen.has(id)) return; seen.add(id);
      f.pl = Object.assign({}, PJ.lessons[id] || {}, { mod: M, k: k + 1, kn: M.lessons.length }); PATH.push(f); }); });
    FICHAS.forEach(f => { if (!seen.has(f.id)) PATH.push(f); });
    return PATH;
  }
  const val = { A: 0, B: 1, C: 2 };
  PATH_SECTIONS.forEach(([id]) => {
    FICHAS.filter(f => f.sec === id)
      .sort((a, b) => (val[a.value] ?? 3) - (val[b.value] ?? 3) || COURSE_ORD[a.course] - COURSE_ORD[b.course] || String(a.module).localeCompare(String(b.module)) || String(a.video).localeCompare(String(b.video)))
      .forEach(f => PATH.push(f));
  });
  return PATH;
}
// ---- Lessons = lessons + rules in 8 topic groups (v1.4: Study merged here) ----
const LS = Object.assign({ grp: 'all', view: 'lessons', open: null }, store.get('ls', {}));
const LEXP = new Set();   // expanded rows (kept in memory so Back returns to the same place)
const saveLS = () => store.set('ls', { grp: LS.grp, view: LS.view });
const lessonGroup = (f) => { pathList(); return f.sec; };
function compactLesson(f, list) {
  const P = parseFicha(f); const key = 'L:' + f.id;
  const el = h(`<div class="lrow${DONE.has(f.id) ? ' done' : ''}">
    <div class="lhead"><span class="ck">${DONE.has(f.id) ? '✓' : ''}</span>
      <div class="lt">${FAV.has(f.id) ? '★ ' : ''}${esc(plShort(f))}<small>${esc(f.course)} · ${esc(f.title)} · ${esc(f.spot).slice(0, 90)}</small></div>
      <span class="bd ${esc(f.value)}">${f.value === 'A' ? 'Core' : f.value === 'B' ? 'Useful' : 'Intro'}</span>
      <div class="lacts"><button class="mini xp">${LEXP.has(key) ? 'Collapse' : 'Expand'}</button><a class="mini on" href="#/ficha/${encodeURIComponent(f.id)}">Study ›</a></div></div>
    <div class="lbody"></div></div>`);
  const body = $('.lbody', el);
  const paint = () => {
    body.innerHTML = '';
    if (!LEXP.has(key)) return;
    if (P.rule) body.append(h(`<div class="rulebox small">${esc(P.rule)}</div>`));
    if (P.why) body.append(h(`<p class="lwhy"><b>Why.</b> ${esc(P.why)}</p>`));
    if (P.key.length) body.append(h(`<ul class="lkey">${P.key.slice(0, 4).map(k => `<li>${esc(k)}</li>`).join('')}</ul>`));
    body.append(h(`<div class="row"><a class="btn" href="#/ficha/${encodeURIComponent(f.id)}">Study the full lesson ›</a></div>`));
    glossify(body);
  };
  $('.xp', el).onclick = () => { LEXP.has(key) ? LEXP.delete(key) : LEXP.add(key); $('.xp', el).textContent = LEXP.has(key) ? 'Collapse' : 'Expand'; paint(); };
  el.querySelectorAll('a[href^="#/ficha/"]').forEach(a => a.addEventListener('click', () => { lastList = list; store.set('fromPath', false); }));
  paint();
  return el;
}
function compactMaster(M) {
  const key = 'M:' + M.code;
  const k = M.rules.filter(r => KNOWN.has(r.code)).length;
  const el = h(`<div class="lrow mrow" id="m-${esc(M.code)}">
    <div class="lhead"><span class="code">${esc(M.code)}</span>
      <div class="lt">${esc(M.title)}<small>${esc(famName(M.family))} · ${M.rules.length} rules · mastered ${k}</small></div>
      <div class="lacts"><button class="mini xp">${LEXP.has(key) ? 'Collapse' : 'Expand / Study'}</button></div></div>
    <div class="lbody"></div></div>`);
  const body = $('.lbody', el);
  const paint = () => { body.innerHTML = ''; if (LEXP.has(key)) { const box = h('<div class="master" style="margin-top:8px"></div>'); M.rules.forEach(r => box.append(ruleEl(r, false))); body.append(box); glossify(box); } };
  $('.xp', el).onclick = () => { LEXP.has(key) ? LEXP.delete(key) : LEXP.add(key); $('.xp', el).textContent = LEXP.has(key) ? 'Collapse' : 'Expand / Study'; paint(); };
  paint();
  return el;
}
function viewFichas(m) {
  const L0 = pathList();
  if (LS.open) { const M = MASTER[LS.open]; if (M) { LS.view = 'rules'; LS.grp = masterGroup(M); LEXP.add('M:' + M.code); } }
  m.append(h('<h2>Lessons</h2><p class="muted" style="margin:-6px 2px 8px">Library: the same lessons by topic, with filters. To study in order, open the course.</p>'));
  const nf = L0.find(f => !DONE.has(f.id));
  const pc = h(`<div class="card pathcard"><div><b>📖 Your course</b> — every lesson in one path, level by level, with your progress saved.<div class="pbar" style="margin-top:6px"><div style="width:${100 * DONE.size / Math.max(1, L0.length)}%"></div></div>
    <small class="muted">${DONE.size} of ${L0.length} studied${nf ? ' · next: ' + esc(plShort(nf)) : ''}</small></div>
    <div class="row"><a class="btn ghost" href="#/path">Open course</a><a class="btn ghost" href="#/search">🔍 Search</a><a class="btn ghost" href="#/glossary">📖 Glossary</a>${nf ? `<a class="btn" id="pcont" href="#/ficha/${encodeURIComponent(nf.id)}">▶ Continue</a>` : ''}</div></div>`);
  m.append(pc); const pco = $('#pcont', pc); if (pco) pco.onclick = () => { lastList = L0; store.set('fromPath', true); };
  // tags (8 groups)
  const masters = PR.masters || [];
  const cntL = (g) => L0.filter(f => g === 'all' || f.sec === g).length;
  const cntR = (g) => masters.filter(M => g === 'all' || masterGroup(M) === g).reduce((a, M) => a + M.rules.length, 0);
  const tags = h('<div class="chips tags"></div>');
  [['all', 'All topics'], ...PATH_SECTIONS.map(x => [x[0], x[1]])].forEach(([id, name]) => {
    const b = h(`<button class="chip small${LS.grp === id ? ' on' : ''}">${esc(name)} <span class="cnt">${LS.view === 'rules' ? cntR(id) : cntL(id)}</span></button>`);
    b.onclick = () => { LS.grp = id; LS.open = null; saveLS(); rerender(); }; tags.append(b);
  });
  m.append(tags);
  const seg = h(`<div class="seg"><button data-v="lessons">🗂️ Lessons</button><button data-v="rules">📐 Rules</button></div>`);
  seg.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b.dataset.v === LS.view); b.onclick = () => { LS.view = b.dataset.v; LS.open = null; saveLS(); rerender(); }; });
  const top = h('<div class="ltools"></div>'); top.append(seg);
  const q = h(`<input class="search" placeholder="${LS.view === 'rules' ? 'Search rules: ‘bubble’, ‘check-raise’, ‘blockers’…' : 'Search lessons: ‘squeeze’, ‘K72’, ‘river overbet’…'}" value="${esc(LS.view === 'rules' ? store.get('qRule', '') : FF.q)}">`);
  top.append(q); m.append(top);
  const grpDesc = PATH_SECTIONS.find(x => x[0] === LS.grp);
  if (grpDesc) m.append(h(`<p class="muted" style="margin:6px 2px 0">${esc(grpDesc[2])}</p>`));
  let filt = null;
  if (LS.view === 'lessons') {
    const nf2 = [FF.type, FF.street, FF.stack, FF.value].reduce((a, x) => a + x.length, 0) + (FF.fav ? 1 : 0);
    const det = h(`<details class="morefilt"${nf2 ? ' open' : ''}><summary>More filters${nf2 ? ` (${nf2} on)` : ''}</summary><div class="filters"></div></details>`);
    filt = $('.filters', det); m.append(det);
  }
  const list = h('<div class="llist"></div>'); m.append(list);
  const types = [...new Set(FICHAS.flatMap(f => f.types))];
  const streets = ['Preflop', 'Flop', 'Turn', 'River', 'Multiway', 'ICM', 'General'].filter(s => FICHAS.some(f => f.street.includes(s)));
  const toggle = (arr, v) => { const i = arr.indexOf(v); i >= 0 ? arr.splice(i, 1) : arr.push(v); store.set('ff', FF); paintF(); paintL(); };
  const paintF = () => {
    if (!filt) return; filt.innerHTML = '';
    const row = (lab, vals, arr, labf = x => x) => { const r = chipRow(vals, arr, labf, v => toggle(arr, v)); r.prepend(h(`<span class="lab">${lab}</span>`)); r.querySelectorAll('.chip').forEach(c => c.classList.add('small')); filt.append(r); };
    row('Type', types, FF.type); row('Street', streets, FF.street); row('Stack', Object.keys(STACK_BANDS), FF.stack);
    row('Value', ['A', 'B', 'C'], FF.value, v => ({ A: 'A · Core', B: 'B · Useful', C: 'C · Intro' }[v]));
    const r = h('<div class="chips"></div>');
    const fb = h(`<button class="chip small${FF.fav ? ' on' : ''}">★ Favourites</button>`); fb.onclick = () => { FF.fav = !FF.fav; store.set('ff', FF); paintF(); paintL(); };
    const cl = h('<button class="chip small">Clear filters</button>'); cl.onclick = () => { FF.type = []; FF.street = []; FF.value = []; FF.stack = []; FF.fav = false; FF.q = ''; q.value = ''; store.set('ff', FF); paintF(); paintL(); };
    r.append(fb, cl); filt.append(r);
  };
  const groupsToShow = LS.grp === 'all' ? PATH_SECTIONS.map(x => x[0]) : [LS.grp];
  const paintL = () => {
    list.innerHTML = '';
    if (LS.view === 'lessons') {
      const shown = L0.filter(f => groupsToShow.includes(f.sec) && fichaMatches(f));
      lastList = shown; store.set('fromPath', false);
      list.append(h(`<p class="muted" style="margin:8px 2px">${shown.length} lessons</p>`));
      groupsToShow.forEach(g => {
        const fs = shown.filter(f => f.sec === g); if (!fs.length) return;
        if (groupsToShow.length > 1) list.append(h(`<div class="ghead">${esc(groupName(g))} <span class="muted">${fs.filter(f => DONE.has(f.id)).length}/${fs.length}</span></div>`));
        fs.forEach(f => list.append(compactLesson(f, shown)));
      });
    } else {
      const s = q.value.trim().toLowerCase();
      const words = s.length >= 2 ? s.split(/\s+/) : [];
      let n = 0;
      groupsToShow.forEach(g => {
        const ms = masters.filter(M => masterGroup(M) === g && (!words.length || M.rules.some(r => { const t = (r.text + ' ' + M.title + ' ' + r.code).toLowerCase(); return words.every(w => t.includes(w)); })));
        if (!ms.length) return; n += ms.length;
        if (groupsToShow.length > 1) list.append(h(`<div class="ghead">${esc(groupName(g))} <span class="muted">${ms.length} master rules</span></div>`));
        ms.forEach(M => { if (words.length) LEXP.add('M:' + M.code); list.append(compactMaster(M)); });
      });
      list.prepend(h(`<p class="muted" style="margin:8px 2px">${n} master rules${words.length ? ' match' : ''} · tap <b>Expand / Study</b> to see the rules, mark them as mastered and open the lessons behind them.</p>`));
    }
  };
  q.oninput = () => { if (LS.view === 'rules') store.set('qRule', q.value); else { FF.q = q.value; store.set('ff', FF); } paintL(); };
  paintF(); paintL();
  if (LS.open) { const t = document.getElementById('m-' + LS.open); LS.open = null; if (t) setTimeout(() => t.scrollIntoView({ block: 'start' }), 60); }
}
function viewFicha(m, [id]) {
  const f = FBY[id]; if (!f) return go('#/fichas');
  pathList();
  const P = parseFicha(f);
  if (!lastList.length) lastList = store.get('fromPath', false) ? pathList() : FICHAS.filter(fichaMatches);
  const fromPath = lastList === PATH;
  const MD = MEDIA[f.id] || { images: [], tables: [] };
  const KX = KEYX[f.id];
  const el = h(`<div class="ficha">
    <a class="back" href="${fromPath ? '#/path' : '#/fichas'}">‹ ${fromPath ? (PJ ? 'Course' : 'Study path') : 'Lessons'}</a>
    ${f.pl && f.pl.mod ? '' : fromPath ? `<div class="muted" style="font-size:13px;margin:4px 0">Study path · ${esc(groupName(f.sec))} · lesson ${PATH.indexOf(f) + 1} of ${PATH.length}</div>` : ''}
    <div class="row" style="justify-content:space-between;align-items:flex-start;flex-wrap:nowrap">
      <h1>${esc(plShort(f))}</h1><button class="icon-btn" id="fv">${FAV.has(f.id) ? '★' : '☆'}</button></div>
    ${f.pl && f.pl.short_title ? `<div class="plvid" title="${esc(f.title)}">Video: ${esc(f.title.length > 110 ? f.title.slice(0, 107).replace(/\s+\S*$/, '') + '…' : f.title)} · ${esc(f.course)}</div>` : ''}
    ${plHead(f, fromPath)}
    <div class="fspot">${esc(f.spot)}</div>
    <div class="badges"><span class="bd ${esc(f.value)}">${f.value === 'A' ? 'Core' : f.value === 'B' ? 'Useful' : 'Intro'}</span>
      ${f.types.map(t => `<span class="bd">${esc(t)}</span>`).join('')}${f.street.map(t => `<span class="bd">${esc(t)}</span>`).join('')}
      ${f.category.map(t => `<span class="bd">${esc(t)}</span>`).join('')}</div>
    ${f.explain ? `<div class="sec"><h3>The lesson, explained</h3>${explainHTML({ explain: f.explain, text: (P.rule ? 'Rule: ' + P.rule : '') + (P.why ? '  Why: ' + P.why : '') })}</div>` : `${P.rule ? `<div class="sec"><h3>Rule</h3><div class="rulebox">${esc(P.rule)}</div></div>` : ''}
    ${P.why ? `<div class="sec"><h3>Why</h3><p style="line-height:1.55;margin:0">${esc(P.why)}</p></div>` : ''}`}
    ${KX && KX.key && KX.key.length ? `<div class="sec card"><h3>Key points</h3><ul class="kx">${KX.key.map(k => `<li>${mdLite(k)}</li>`).join('')}</ul></div>` : P.key.length ? `<div class="sec card"><h3>Key points</h3><ul>${P.key.map(k => `<li>${esc(k)}</li>`).join('')}</ul></div>` : ''}
    ${KX && KX.numbers && KX.numbers.length ? `<div class="sec card"><h3>Numbers</h3><ul class="kx">${KX.numbers.map(k => `<li>${mdLite(k)}</li>`).join('')}</ul></div>` : P.numbers ? `<div class="sec card"><h3>Numbers</h3><p style="line-height:1.55;margin:0">${esc(P.numbers)}</p></div>` : ''}
    ${MD.tables.length ? `<div class="sec" id="tbls"><h3>Tables from the video (${MD.tables.length})</h3></div>` : ''}
    ${MD.images.length ? `<div class="sec" id="gal"><h3>Key visuals from the video (${MD.images.length}) — tap to enlarge</h3><div class="gal"></div></div>` : ''}
    ${(MD.all || []).length ? `<div class="sec"><details class="tblw" id="galall"><summary><b>All screenshots from this video (${MD.all.length})</b><small>Every frame captured from the video, in order. Tap to open.</small></summary><div class="gal" style="margin-top:10px"></div></details></div>` : ''}
    ${P.extra.length ? `<div class="sec"><ul>${P.extra.map(k => `<li>${esc(k)}</li>`).join('')}</ul></div>` : ''}
    ${P.hooks.length ? `<div class="sec"><h3>S.T.A.C.K. hooks</h3><div class="chips">${P.hooks.map(x => `<span class="chip small">${esc(x)}</span>`).join('')}</div></div>` : ''}
    <div class="sec card" id="lhands" hidden></div>
    <div class="sec" id="exs"></div>
    <div class="sec" id="rules"></div>
    <div class="sec card" id="lpract" hidden></div>
    <div class="studied"><button class="btn${DONE.has(f.id) ? ' ghost' : ''}" id="sd">${DONE.has(f.id) ? '✓ Studied (tap to undo)' : '✓ Mark as studied & next'}</button></div>
    <div class="pager"><button class="btn ghost" id="pv">‹ Previous</button><button class="btn ghost" id="nx">Next ›</button></div>
    ${plFoot(f)}
  </div>`);
  m.append(el);
  $('#fv').onclick = () => { FAV.has(f.id) ? FAV.delete(f.id) : FAV.add(f.id); saveFav(); $('#fv').textContent = FAV.has(f.id) ? '★' : '☆'; };
  if (P.ex.length) {
    const ex = $('#exs'); ex.append(h(`<h3>Exercises (${P.ex.length}) — think first, then tap to see the answer</h3>`));
    P.ex.forEach(e => { const c = h(`<div class="ex"><div class="q">${esc(e.q)}</div>${e.a ? `<div class="a">→ ${esc(e.a)}</div><button class="mini">Show answer</button>` : ''}</div>`);
      const b = $('button', c); if (b) b.onclick = () => { c.classList.add('open'); b.remove(); }; ex.append(c);
      const rl = rangeLink(e.q); if (rl && e.a) { const rb = h(`<button class="mini rl">See ${esc(POS_LABEL[rl.pos])} ${rl.stack}bb ranges</button>`); rb.onclick = () => openRangeModal(rl.pos, rl.stack); $('.a', c).append(rb); } });
    if (P.rule) ex.append(h(`<p class="muted" style="font-size:13px;margin-top:10px">The answers follow the lesson's rule: ${esc(P.rule)}</p>`));
  }
  if (f.codes.length) {
    const rb = $('#rules'); rb.append(h('<h3>Related principles</h3>'));
    const box = h('<div class="master" style="margin-top:0"></div>');
    f.codes.map(c => RULE[c]).filter(Boolean).forEach(r => box.append(ruleEl(r, true)));
    rb.append(box);
  }
  // tablas
  const tb = $('#tbls');
  if (tb) MD.tables.forEach(t => {
    const d = h(`<details class="tblw"><summary><b>${esc(t.title)}</b>${t.spot ? `<small>${esc(t.spot)}</small>` : ''}</summary>${CAPS['table:' + f.id + ':' + t.name] ? `<p class="tcx">${esc(CAPS['table:' + f.id + ':' + t.name])}</p>` : ''}<div class="tscroll"><table class="tbl"><thead><tr>${t.header.map(x => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r => `<tr>${r.map(x => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${t.more ? `<p class="muted">+${t.more} more rows</p>` : ''}</details>`);
    tb.append(d);
  });
  if (MD.tables.length === 1) { const d1 = $('#tbls details'); if (d1) d1.open = true; }
  // galería
  const gtile = (gal, im, cap) => {
    const t = h(`<button class="gtile"><div class="gimgw"><img alt="" loading="lazy"></div><div class="gcap">${cap}</div></button>`);
    imgURL(im.file).then(u => { if (u) $('img', t).src = u; else { t.classList.add('missing'); if (!gal.dataset.warn) { gal.dataset.warn = 1; gal.before(h('<p class="muted" style="font-size:13px">Images not imported yet: in Settings, tap <b>Import course images</b> and choose the PokerMasterclassCoach_MEDIA zips.</p>')); } } });
    t.onclick = () => { if (!t.classList.contains('missing')) openLightbox({ file: im.file, title: `${f.title} · ${im.ts} · ${im.label || im.kind || ''}` }); };
    gal.append(t);
  };
  const ga = $('#galall');
  if (ga) ga.addEventListener('toggle', () => { const g = $('.gal', ga); if (ga.open && !g.children.length) MD.all.forEach(im => gtile(g, im, `<b>${esc(im.ts)}</b> ${esc(im.kind)}`)); });
  const gal = $('#gal .gal');
  if (gal) MD.images.forEach(im => gtile(gal, im, `<b>${esc(im.ts)}</b> ${esc(im.label)}${CAPS[im.file] ? `<span class="gcx">${esc(CAPS[im.file])}</span>` : ''}`));
  lessonHands(f, P, MD, KX); lessonPractice(f);
  glossify(el);
  $('#sd').onclick = () => {
    if (DONE.has(f.id)) { DONE.delete(f.id); saveDone(); rerender(); return; }
    DONE.add(f.id); saveDone();
    const L = fromPath ? PATH : lastList; const j = L.indexOf(f);
    const nf = fromPath ? PATH.slice(j + 1).find(x => !DONE.has(x.id)) : L[j + 1];
    if (nf) go('#/ficha/' + encodeURIComponent(nf.id)); else go(fromPath ? '#/path' : '#/fichas');
  };
  const i = lastList.indexOf(f);
  const nav = (d) => { const L = i >= 0 ? lastList : FICHAS; const j = (L.indexOf(f) + d + L.length) % L.length; go('#/ficha/' + encodeURIComponent(L[j].id)); };
  $('#pv').onclick = () => nav(-1); $('#nx').onclick = () => nav(1);
}

// ---- v1.14.0 (COLA punto 8): hands of each lesson lit up on a 13x13 grid + 2-3 S.T.A.C.K. spots per lesson (by codes)
const HR13 = 'AKQJT98765432';
const HANDS169 = (() => { const a = []; for (let i = 0; i < 13; i++) for (let j = 0; j < 13; j++) a.push(i === j ? HR13[i] + HR13[j] : i < j ? HR13[i] + HR13[j] + 's' : HR13[j] + HR13[i] + 'o'); return a; })();
const HAND_RE = /(?<![\w.,$\/:])([AKQJT2-9])([AKQJT2-9])([so])?(\+)?(?![\w%]|[.,:\/-]\d)/g;
const NUM_AFTER = /^\s*(left|players?|paid|places|big|bb|combos|hands|percent|minutes|seconds|k\b|%|x\b|times|starting|entries|bounties)/i;
// v1.15.0: ranges '22-55', 'A2s-A5s', 'K7o-KTo' and '+' ('JJ+', 'A9s+', 'KTo+') are expanded
const RANGE_RE = /(?<![\w.,$\/:])([AKQJT2-9])([AKQJT2-9])([so])?-([AKQJT2-9])([AKQJT2-9])([so])?(?![\w%]|[.,:\/-]\d)/g;
function handsIn(txt) {
  const out = []; let m;
  const ix = (c) => HR13.indexOf(c);
  RANGE_RE.lastIndex = 0;
  txt = String(txt).replace(RANGE_RE, (all, a, b, s1, c, d, s2) => {
    if (a === b && c === d) {   // 22-55
      const lo = Math.max(ix(a), ix(c)), hi = Math.min(ix(a), ix(c));
      for (let i = hi; i <= lo; i++) out.push(HR13[i] + HR13[i]);
      return ' ';
    }
    if (a === c && a !== b && a !== d && (s1 || '') === (s2 || '') && (s1 || !/\d/.test(a + b + d))) {   // A2s-A5s, K7o-KTo
      const lo = Math.max(ix(b), ix(d)), hi = Math.min(ix(b), ix(d));
      for (let i = hi; i <= lo; i++) { if (i <= ix(a)) continue; const k = a + HR13[i]; if (s1) out.push(k + s1); else out.push(k + 's', k + 'o'); }
      return ' ';
    }
    return all;
  });
  HAND_RE.lastIndex = 0;
  while ((m = HAND_RE.exec(txt))) {
    let [, a, b, sfx, plus] = m;
    if (/\d/.test(a) && /\d/.test(b) && a !== b && !sfx) continue;   // '52', '75' = numbers, not hands
    if (/\d/.test(a) && /\d/.test(b) && NUM_AFTER.test(txt.slice(m.index + m[0].length, m.index + m[0].length + 12))) continue;
    if (a === b) {
      if (plus) { for (let i = ix(a); i >= 0; i--) out.push(HR13[i] + HR13[i]); } else out.push(a + b);
      continue;
    }
    if (ix(a) > ix(b)) [a, b] = [b, a];
    const kick = plus ? Array.from({ length: ix(b) - ix(a) }, (_, j) => HR13[ix(a) + 1 + j]) : [b];
    kick.forEach(k => { if (sfx) out.push(a + k + sfx); else out.push(a + k + 's', a + k + 'o'); });
  }
  return out;
}
function lessonHands(f, P, MD, KX) {
  const box = $('#lhands'); if (!box) return;
  const texts = [];
  if (KX) (KX.key || []).concat(KX.numbers || []).forEach(t => texts.push(t));
  if (f.explain) Object.values(f.explain).forEach(t => typeof t === 'string' && texts.push(t));
  [P.rule, P.why].concat(P.key || [], P.extra || []).forEach(t => t && texts.push(t));
  (P.ex || []).forEach(e => texts.push(e.q + (e.a ? ' → ' + e.a : '')));
  (MD.images || []).forEach(im => CAPS[im.file] && texts.push(CAPS[im.file]));
  (MD.tables || []).forEach(t => { const c = CAPS['table:' + f.id + ':' + t.name]; if (c) texts.push(c); });
  const where = {};
  texts.forEach(t => String(t).replace(/\*\*/g, '').split(/(?<=[.!?])\s+/).forEach(sn => {
    const hs = [...new Set(handsIn(sn))]; hs.forEach(x => { (where[x] = where[x] || []); if (where[x].length < 4 && !where[x].includes(sn)) where[x].push(sn); });
  }));
  const on = Object.keys(where).filter(x => HANDS169.includes(x));
  if (on.length < 2) return;
  box.hidden = false;
  const rl = rangeLink(f.spot || '');
  box.append(h(`<h3>Hands in this lesson (${on.length})</h3><p class="muted" style="font-size:13px;margin:0 0 8px">Lit-up squares = hands this lesson talks about. Tap one to read what the lesson says about it.</p>`));
  const g = h('<div class="mgrid lh"></div>'), x = h('<div class="lhx muted" style="font-size:13px;margin-top:8px">Tap a lit-up hand.</div>');
  HANDS169.forEach(hd => {
    const c = h(`<div class="mc${where[hd] ? ' on' : ''}"><span>${hd}</span></div>`);
    if (where[hd]) c.onclick = () => {
      g.querySelectorAll('.mc.sel').forEach(z => z.classList.remove('sel')); c.classList.add('sel');
      x.className = 'lhx'; x.innerHTML = `<b>${hd}</b><ul class="kx">${where[hd].map(sn => `<li>${mdLite(sn.length > 260 ? sn.slice(0, 257) + '…' : sn)}</li>`).join('')}</ul>`;
    };
    g.append(c);
  });
  box.append(g, x);
  if (rl) { const b = h(`<button class="mini rl" style="margin-top:8px">See the ${esc(POS_LABEL[rl.pos])} ${rl.stack}bb chart</button>`); b.onclick = () => openRangeModal(rl.pos, rl.stack); box.append(b); }
}
function lessonSpots(f, n = 3) {
  const codes = f.codes || []; if (!codes.length || !SPOTS.length) return [];
  const sub = c => c.split('.').slice(0, 2).join('.'), fam = c => c.split('.')[0];
  const sc = SPOTS.map(sp => {
    let s = sp.lesson === f.id ? 10 : 0; const sc2 = sp.codes || [];
    codes.forEach(c => { if (sc2.includes(c)) s += 3; else if (sc2.some(d => sub(d) === sub(c))) s += 1.5; else if (sc2.some(d => fam(d) === fam(c))) s += 0.3; });
    const r = SXR[sp.id]; if (r && sxBox(r) >= SX_MASTER) s -= 0.5;
    return [sp, s];
  }).filter(x => x[1] >= 1.5).sort((a, b) => b[1] - a[1] || (a[0].id < b[0].id ? -1 : 1));
  return sc.slice(0, n).map(x => x[0]);
}
function lessonPractice(f) {
  const box = $('#lpract'); if (!box) return;
  const L = lessonSpots(f); if (!L.length) return;
  box.hidden = false;
  box.append(h(`<h3>Practice this lesson (${L.length} S.T.A.C.K. spot${L.length > 1 ? 's' : ''})</h3><p class="muted" style="font-size:13px;margin:0 0 8px">Real spots that use the same principles as this lesson. Solve them step by step.</p>`));
  L.forEach(sp => {
    const r = SXR[sp.id], bx = sxBox(r);
    const a = h(`<a class="pathrow${r ? (r.ok ? ' done' : ' bad') : ''}"><span class="ck">${r ? (bx >= SX_MASTER ? '★' : r.ok ? '✓' : '✗') : '·'}</span><span class="pt">${esc(sp.title)}<small>${esc(sp.street)} · ${esc(sp.type)}</small></span></a>`);
    a.onclick = () => { drill = { list: [sp], i: 0, ok: 0, letters: 0, first: 0, again: {} }; go('#/stack/drill'); };
    box.append(a);
  });
  const b = h(`<button class="btn" style="margin-top:10px">Practice ${L.length > 1 ? 'all ' + L.length : 'it'} now</button>`);
  b.onclick = () => { drill = { list: L.slice(), i: 0, ok: 0, letters: 0, first: 0, again: {} }; go('#/stack/drill'); };
  box.append(b);
}

function rangeLink(q) {
  const m1 = q.match(/\b(\d{1,3})\s?bb\b/i); if (!m1) return null;
  const m2 = q.match(/\b(UTG\+?1?|UTG1|LJ|HJ|CO|BTN|BU|SB|BB)\b/); if (!m2) return null;
  const map = { 'UTG': 'utg', 'UTG+1': 'utg1', 'UTG1': 'utg1', LJ: 'lj', HJ: 'hj', CO: 'co', BTN: 'btn', BU: 'btn', SB: 'sb', BB: 'bb' };
  const pos = map[m2[1].toUpperCase()]; if (!pos || !BY[pos]) return null;
  const st = stacksOf(pos); if (!st.length) return null;
  const want = Number(m1[1]); const stack = st.reduce((a, b) => Math.abs(b - want) < Math.abs(a - want) ? b : a);
  return Math.abs(stack - want) <= 5 ? { pos, stack } : null;
}

// ================= S.T.A.C.K. =================
const LETTERS = [
  { L: 'S', w: 'Situation', es: 'Situación', q: ['Effective stack in bb and SPR?', 'Positions: who is IP / OOP?', 'Format and pressure: chip EV, ICM (who covers whom), PKO (bounties)?', 'Pot type: SRP, 3-bet pot, limped, multiway?'], fam: ['SPR', 'ICM', 'PKO', 'PF', 'PUSH', 'HU'] },
  { L: 'T', w: 'Their range vs mine', es: 'Su rango vs el mío', q: ['What did each action filter? Who is capped?', 'Build his range from the preflop chart + his line.', 'Where is the bottom and the top of each range?'], fam: ['RANGE', 'PF', 'DEF'] },
  { L: 'A', w: 'Advantage', es: 'Ventaja', q: ['Who has the range advantage on this texture?', 'Who has the nut advantage?', 'How does the board change on the next cards?'], fam: ['RANGE', 'CB', 'SIZE', 'MW'] },
  { L: 'C', w: 'Core play', es: 'Jugada base', q: ['Solver default: frequency and size for this spot?', 'Where does my hand sit: value, bluff, or middle (check)?', 'Which size makes his continuing range do what I want?'], fam: ['BET', 'CB', 'BARREL', 'SIZE', 'XR', 'DONK', '3BP', 'RBLUFF', 'RVALUE', 'BCATCH', 'BLOCK'] },
  { L: 'K', w: 'Know the player + Plan', es: 'Conoce al jugador + Plan', q: ['Population or player tendency here? Over-folds, over-calls, under-bluffs?', 'Minimal exploit: what changes vs the core play?', 'Plan the next streets: good and bad cards, how many streets of value?'], fam: ['EXPLOIT', 'BARREL', 'MENTAL'] },
];
const SX = Object.assign({ street: [], type: [], src: [], n: 10, wrong: false, vary: true }, store.get('sx2', {}));
if (!Array.isArray(SX.src)) SX.src = [];
const sxSrc = (x) => x.src || 'course';
const SX_SRC = { course: 'Course spots', exercise: 'Lesson exercises', chart: 'Range charts' };
const SXR = store.get('sxr', {});   // id -> {ok, letters, d, box, due, n, miss}   (v1.10: smart review boxes)
// ---- smart review (Leitner boxes): wrong -> box 0 (back next session + once more in this one); right -> next box, longer gap ----
const SX_DAYS = [0, 1, 3, 7, 16, 35];          // days until the spot is due again, by box
const SX_MASTER = 4;                            // box 4+ = mastered (rarely shown)
const DAY = 864e5;
function sxBox(r) { return !r ? -1 : r.box != null ? r.box : (r.ok ? 1 : 0); }
function sxDue(r) { return !r ? 0 : r.due != null ? r.due : (r.d || 0) + SX_DAYS[sxBox(r)] * DAY; }
function sxRecord(id, ok, letters) {
  const r = SXR[id] || {}; const box = ok ? Math.min(SX_DAYS.length - 1, sxBox(r) + 1) : 0, now = Date.now();
  SXR[id] = { ok, letters, d: now, box, due: now + SX_DAYS[box] * DAY - (box ? 2 * 3600e3 : 0), n: (r.n || 0) + 1, miss: (r.miss || 0) + (ok ? 0 : 1) };
  store.set('sxr', SXR);
}
function sxCounts(pool) {
  const now = Date.now(); let due = 0, fresh = 0, mast = 0;
  pool.forEach(x => { const r = SXR[x.id]; if (!r) fresh++; else { if (sxBox(r) >= SX_MASTER) mast++; if (sxDue(r) <= now) due++; } });
  return { due, fresh, mast };
}
// session: due spots first (lowest box = most recent misses first), then new ones, then the rest by due date; mastered spots only when nothing else is left
function sxSession(pool, n) {
  const now = Date.now(), due = [], fresh = [], later = [];
  shuffle(pool.slice()).forEach(x => { const r = SXR[x.id]; if (!r) fresh.push(x); else if (sxDue(r) <= now) due.push(x); else later.push(x); });
  due.sort((a, b) => sxBox(SXR[a.id]) - sxBox(SXR[b.id]) || sxDue(SXR[a.id]) - sxDue(SXR[b.id]));
  later.sort((a, b) => sxDue(SXR[a.id]) - sxDue(SXR[b.id]));
  const nd = fresh.length ? Math.min(due.length, Math.ceil(n * 0.6)) : due.length;
  const list = [...due.slice(0, nd), ...fresh, ...due.slice(nd), ...later];
  return list.slice(0, n);
}
// ---- variants: relabel the suits (same permutation in hand, board and every text). Flushes, draws and blockers stay identical, so the answer cannot change ----
const SX_SU = ['♠', '♥', '♦', '♣'], SX_SW = ['spade', 'heart', 'diamond', 'club'];
function spotVariant(sp, perm) {
  if (!perm) { do { perm = shuffle([0, 1, 2, 3]); } while (perm.every((v, i) => v === i)); }
  const tx = (s) => s.replace(/[♠♥♦♣]/g, c => SX_SU[perm[SX_SU.indexOf(c)]])
    .replace(/\b(spade|heart|diamond|club)(s?)\b/gi, (m, w, pl) => { const r = SX_SW[perm[SX_SW.indexOf(w.toLowerCase())]]; return (w[0] === w[0].toUpperCase() ? r[0].toUpperCase() + r.slice(1) : r) + pl; });
  const walk = (v, k) => k === 'id' || k === 'codes' || k === 'lesson' ? v : typeof v === 'string' ? tx(v) : Array.isArray(v) ? v.map(x => walk(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, walk(b, a)])) : v;
  const out = walk(sp); out._var = perm.join(''); return out;
}
let drill = null;
const SUITC = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' };
// baraja de 4 colores: ♠ negro · ♥ rojo · ♦ azul · ♣ verde. tiles=true -> cartas como fichas grandes
const cardsHTML = (t, tiles) => esc(t).replace(/(10|[2-9TJQKA])?([♠♥♦♣])/g, (m, r, su) => `<span class="${tiles ? 'pcard' : 'pc'} ${SUITC[su]}">${r || ''}${su}\uFE0E</span>`);
// v1.15.0: chart spots (src 'chart') show the chart's frequencies for the hand + the 13x13 grid + 'See the chart'
function spotChartBox(sp) {
  const r = RDF[sp.chart];
  if (!r) return h('<p class="muted" style="font-size:12px">The chart for this spot comes with the data zip (rangedata).</p>');
  const x = r.h[sp.hk] || [0];
  const box = h(`<div class="sxchart"><div class="muted" style="font-size:12px;margin:8px 0 4px">GTO Wizard chart · ${esc(POS_LABEL[r.pos] || r.pos)} ${r.stack}bb · ${esc(spotLabel(r))} · <b>${esc(RD.hands[sp.hk])}</b></div>${x.length > 1 ? freqBar(r, x, r) : ''}</div>`);
  const g = miniGrid(r, sp.hk); g.classList.add('sxg'); box.append(g);
  const b = h(`<button class="mini" style="margin-top:6px">See the full ${esc(POS_LABEL[r.pos] || r.pos)} ${r.stack}bb charts</button>`);
  b.onclick = () => openRangeModal(r.pos, r.stack); if (BY[r.pos] && BY[r.pos][r.stack]) box.append(b);
  return box;
}
function spotPool() {
  return SPOTS.filter(x => (!SX.street.length || SX.street.includes(x.street)) && (!SX.type.length || SX.type.includes(x.type)) && (!SX.src.length || SX.src.includes(sxSrc(x))) && (!SX.wrong || (SXR[x.id] && !SXR[x.id].ok)));
}
function viewStack(m, args) {
  if (args[0] === 'drill') return stackDrill(m);
  m.append(h(`<div class="card"><h2>The S.T.A.C.K. method</h2>
    <p style="margin:0 0 6px">A way of thinking, not a list to memorize. In every spot you answer the same five questions <b>in this order</b>; each answer feeds the next one, and together they give you the decision.</p>
    <p class="muted" style="margin:0">Tap a family under each letter to study the rules behind it.</p></div>`));
  const L = h('<div class="letters" style="margin-top:12px"></div>');
  LETTERS.forEach(x => {
    L.append(h(`<div class="letter"><div class="L">${x.L}</div><div style="flex:1"><div class="w">${x.w}</div>
      <ul class="q">${x.q.map(q => `<li>${esc(q)}</li>`).join('')}</ul>
      <div class="chips" style="margin-top:8px">${x.fam.filter(f => (PR.families || []).some(y => y.id === f)).map(f => `<a class="chip small" href="#/study/${f}">${esc(famName(f))}</a>`).join('')}</div></div></div>`));
  });
  m.append(L);
  if (!SPOTS.length) { m.append(h('<div class="empty card" style="margin-top:14px">The S.T.A.C.K. spots come with the new data zip. Re-import PokerMasterclassCoach_DATA.zip in Settings.</div>')); return; }
  const done = SPOTS.filter(x => SXR[x.id]).length, good = SPOTS.filter(x => SXR[x.id] && SXR[x.id].ok).length, cnt = sxCounts(SPOTS);
  const card = h(`<div class="card" style="margin-top:14px"><h2>Solve spots with S.T.A.C.K.</h2>
    <ol class="howto"><li><b>Read the spot</b>: format, stacks, positions, the action so far, board and your hand.</li>
    <li><b>Answer each letter</b> (S → T → A → C → K). Pick an option; you see right away whether it was right and why. The next letter opens after.</li>
    <li><b>Decide</b>: with the five answers in hand, choose your play.</li>
    <li><b>Compare</b> with the coach's answer and open the rules that back it.</li></ol>
    <p class="muted"><b>${SPOTS.length}</b> spots (${['course', 'exercise', 'chart'].map(s => SPOTS.filter(y => sxSrc(y) === s).length + ' ' + SX_SRC[s].toLowerCase()).join(' · ')}) · done <b>${done}</b> · right <b>${good}</b></p>
    <div class="sxsrs"><span><b>${cnt.due}</b> due for review</span><span><b>${cnt.fresh}</b> new</span><span><b>${cnt.mast}</b> mastered ★</span></div>
    <p class="muted" style="font-size:12px;margin:6px 0 0">Smart review: a spot you miss comes back later in the same session and again tomorrow; each time you get it right it waits longer (1 → 3 → 7 → 16 → 35 days). Mastered spots rarely come back. Titles only describe the situation — the idea behind the spot is revealed after your decision.</p>
    <div class="filters" id="sxf"></div>
    <div class="row" style="margin-top:12px"><button class="btn" id="start">Start</button><button class="btn ghost" id="demo">See a worked example</button></div>
    <p class="muted" id="sxc" style="font-size:13px"></p></div>`);
  m.append(card);
  const sxf = $('#sxf', card);
  const paint = () => {
    sxf.innerHTML = ''; store.set('sx2', SX);
    const tg = (arr, v) => { const i = arr.indexOf(v); i >= 0 ? arr.splice(i, 1) : arr.push(v); paint(); };
    const streets = ['Preflop', 'Flop', 'Turn', 'River', 'Multiway'].filter(x => SPOTS.some(y => y.street === x));
    const types = ['Vanilla', 'ICM', 'PKO', 'Exploit'].filter(x => SPOTS.some(y => y.type === x));
    const r1 = chipRow(streets, SX.street, x => x, v => tg(SX.street, v)); r1.prepend(h('<span class="lab">Street</span>'));
    const r2 = chipRow(types, SX.type, x => x, v => tg(SX.type, v)); r2.prepend(h('<span class="lab">Format</span>'));
    const r3 = chipRow([5, 10, 20, 999], SX.n, x => x === 999 ? 'All' : x + ' spots', v => { SX.n = v; paint(); }); r3.prepend(h('<span class="lab">Session</span>'));
    const r4 = h('<div class="chips"></div>'); const wb = h(`<button class="chip${SX.wrong ? ' on' : ''}">Only spots I got wrong</button>`); wb.onclick = () => { SX.wrong = !SX.wrong; paint(); }; r4.append(wb);
    const vb = h(`<button class="chip${SX.vary !== false ? ' on' : ''}" title="Each time a spot comes back, its suits are relabelled (same hand, same answer) so you learn the idea, not the picture">Vary the suits</button>`); vb.onclick = () => { SX.vary = SX.vary === false; paint(); }; r4.append(vb);
    const srcs = ['course', 'exercise', 'chart'].filter(s => SPOTS.some(y => sxSrc(y) === s));
    const r5 = chipRow(srcs, SX.src, x => SX_SRC[x] + ' (' + SPOTS.filter(y => sxSrc(y) === x).length + ')', v => tg(SX.src, v)); r5.prepend(h('<span class="lab">Source</span>'));
    [r5, r1, r2, r3, r4].forEach(r => { r.querySelectorAll('.chip').forEach(c => c.classList.add('small')); sxf.append(r); });
    const pc = sxCounts(spotPool()); $('#sxc', card).textContent = `${spotPool().length} spots match this filter · ${pc.due} due · ${pc.fresh} new · ${pc.mast} mastered.`;
  };
  paint();
  $('#start', card).onclick = () => {
    const pool = spotPool(); if (!pool.length) return alert('No spots match this filter.');
    drill = { list: sxSession(pool, SX.n), i: 0, ok: 0, letters: 0, first: 0, again: {} };
    go('#/stack/drill');
  };
  $('#demo', card).onclick = () => { drill = { list: [SPOTS.find(x => x.id === 'FL01') || SPOTS[0]], i: 0, ok: 0, letters: 0, demo: true }; go('#/stack/drill'); };
  // list of all spots
  const lst = h(`<details class="master" style="margin-top:14px"><summary><span class="code">${SPOTS.length}</span><span>All spots</span><span class="cnt2">${done}/${SPOTS.length}</span></summary></details>`);
  SPOTS.forEach(x => { const r = SXR[x.id], bx = sxBox(r); const a = h(`<a class="pathrow${r ? (r.ok ? ' done' : ' bad') : ''}"><span class="ck">${r ? (bx >= SX_MASTER ? '★' : r.ok ? '✓' : '✗') : '·'}</span><span class="pt">${esc(x.title)}<small>${esc(x.street)} · ${esc(x.type)}${r ? ` · box ${bx}/5 · ${sxDue(r) <= Date.now() ? 'due now' : 'next ' + new Date(sxDue(r)).toISOString().slice(5, 10)}` : ''}</small></span></a>`);
    a.onclick = () => { drill = { list: [x], i: 0, ok: 0, letters: 0, first: 0, again: {} }; go('#/stack/drill'); }; lst.append(a); });
  m.append(lst);
}
function rulesBox(codes) {
  const box = h('<div class="backed"><div class="pb-codes"><span class="lab">Backed by</span></div><div class="pb-rules"></div></div>');
  const row = $('.pb-codes', box), rb = $('.pb-rules', box);
  codes.forEach(code => { const info = codeInfo(code); if (!info) return; const b = h(`<button class="mini">${esc(code)}</button>`);
    b.onclick = () => { const ex = rb.querySelector(`[data-c="${code}"]`); if (ex) { ex.remove(); b.classList.remove('on'); return; } b.classList.add('on');
      rb.append(h(`<div class="rule" data-c="${esc(code)}"><div class="rc">${esc(code)} · ${esc(info.title)}</div>${info.rule ? explainHTML(info.rule) : `<p>${esc(info.text)}</p>`}<div class="acts"><a class="mini" href="#/study/${encodeURIComponent(info.fam)}/${encodeURIComponent(info.master)}">Open rule ›</a></div></div>`)); };
    row.append(b); });
  return box;
}
function stackDrill(m) {
  if (!drill) return go('#/stack');
  if (drill.i >= drill.list.length) {
    const n = drill.list.length - Object.keys(drill.again || {}).length; const acc = Math.round(100 * drill.ok / Math.max(1, n));
    if (!drill.demo) saveHist({ mode: 'S.T.A.C.K. spots', n, ok: drill.ok, filt: [...SX.street, ...SX.type].join(', ') || 'All' });
    m.append(h(`<div class="card welcome"><div class="big-num">${acc}%</div><h2>Session complete</h2>
      <p class="muted">Decisions right: ${drill.ok}/${n} · letters right: ${drill.letters}/${n * 5}${Object.keys(drill.again || {}).length ? ` · ${Object.keys(drill.again).length} missed spot(s) came back for a second try` : ''}</p>
      <div class="row" style="justify-content:center"><a class="btn" href="#/stack">Back to S.T.A.C.K.</a></div></div>`));
    drill = null; return;
  }
  if (!drill.vars) drill.vars = {};
  const base = drill.list[drill.i], retry = !!(drill.retry && drill.retry[drill.i]);
  // variant: fixed per position in the session, so a re-render shows the same cards
  if (!(drill.i in drill.vars)) drill.vars[drill.i] = (!drill.demo && SX.vary !== false && (SXR[base.id] || retry)) ? spotVariant(base) : base;
  const sp = drill.vars[drill.i];
  const st = { step: 0, right: 0 };
  m.append(h(`<div class="row" style="justify-content:space-between"><b>${drill.demo ? 'Worked example' : `Spot ${drill.i + 1} / ${drill.list.length}`}</b>
    <span class="score"><span>✅ ${drill.ok}</span></span><a class="mini" href="#/stack">Exit</a></div>`));
  if (!drill.demo) m.append(h(`<div class="qprog"><div style="width:${100 * drill.i / drill.list.length}%"></div></div>`));
  const S = sp.setup || {};
  const rows = Object.entries(S).map(([k, v]) => `<tr><th>${esc(k)}</th><td class="${k === 'Board' || k === 'Hand' ? 'cards' : ''}">${cardsHTML(v, k === 'Board' || k === 'Hand')}</td></tr>`).join('');
  m.append(h(`<div class="card spotc"><div class="rc">${esc(sp.street)} · ${esc(sp.type)}${retry ? ' · <b>second try</b>' : ''}${sp._var ? ' · <span title="Same spot with the suits relabelled: same answer">variant</span>' : ''}</div><h2 style="margin:4px 0 10px">${esc(sp.title)}</h2>
    ${stackTableHTML(sp)}<table class="spottbl">${rows}</table><div class="spotq">❓ ${esc(sp.q)}</div></div>`));
  const area = h('<div id="steps"></div>'); m.append(area);
  const showStep = (k) => {
    if (k >= 5) return showDecision();
    const [q, opts, why] = sp.steps[k]; const Lx = LETTERS[k];
    const order = shuffle(opts.map((o, i) => i));
    const c = h(`<div class="card stepc"><div class="sh"><span class="L">${Lx.L}</span><div><div class="w">${esc(Lx.w)}</div><div class="sq">${cardsHTML(q.replace(/^[A-Z]:\s*/, ''))}</div></div></div><div class="sopts"></div><div class="swhy" style="display:none"></div></div>`);
    order.forEach(i => { const b = h(`<button class="opt">${cardsHTML(opts[i])}</button>`); b.onclick = () => {
      if (c.dataset.done) return; c.dataset.done = 1;
      const ok = i === 0; if (ok) st.right++;
      c.querySelectorAll('.opt').forEach((x, j) => { if (order[j] === 0) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
      const w = $('.swhy', c); w.style.display = ''; w.innerHTML = `<b>${ok ? '✓ Right.' : '✗ Not quite.'}</b> ${cardsHTML(why)}`;
      c.classList.add(ok ? 'okc' : 'koc'); showStep(k + 1); }; $('.sopts', c).append(b); });
    area.append(c);
    if (drill.demo) $('.opt', c) && order.indexOf(0) >= 0 && c.querySelectorAll('.opt')[order.indexOf(0)].click();
    else if (k > 0) setTimeout(() => c.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  const showDecision = () => {
    const order = shuffle(sp.opts.map((o, i) => i));
    const c = h(`<div class="card decc"><div class="sh"><span class="L">✓</span><div><div class="w">Your decision</div><div class="sq">${esc(sp.q)}</div>
      <div class="muted" style="font-size:13px">Your letters: ${st.right}/5 right</div></div></div><div class="sopts"></div><div class="dwhy" style="display:none"></div></div>`);
    order.forEach(i => { const b = h(`<button class="opt big">${cardsHTML(sp.opts[i])}</button>`); b.onclick = () => {
      if (c.dataset.done) return; c.dataset.done = 1; const ok = i === 0;
      c.querySelectorAll('.opt').forEach((x, j) => { if (order[j] === 0) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
      if (!drill.demo) {
        sxRecord(sp.id, ok, st.right);
        if (!retry) { if (ok) drill.ok++; drill.letters += st.right; }
        // missed: the same spot (new suits) comes back 3 spots later, once
        if (!ok && !retry && !drill.again[sp.id] && drill.list.length > 1) {
          drill.again[sp.id] = 1; const at = Math.min(drill.list.length, drill.i + 4);
          drill.list.splice(at, 0, base); drill.retry = drill.retry || {};
          const shift = {}; Object.keys(drill.retry).forEach(k => { shift[+k >= at ? +k + 1 : +k] = 1; }); shift[at] = 1; drill.retry = shift;
          const vs = {}; Object.keys(drill.vars).forEach(k => { vs[+k >= at ? +k + 1 : +k] = drill.vars[k]; }); drill.vars = vs;
        }
      }
      const w = $('.dwhy', c); w.style.display = '';
      w.append(h(`<div class="answer">${ok ? '✓ Correct' : '✗ The coach plays'}: ${cardsHTML(sp.opts[0])}</div>`));
      { const nt = h(`<div class="row" style="margin:8px 0"><button class="btn small">${drill.demo ? 'Done' : 'Next spot →'}</button></div>`); $('button', nt).onclick = () => { if (drill.demo) { drill = null; go('#/stack'); } else { drill.i++; rerender(); } }; w.append(nt); }
      if (sp.idea) w.append(h(`<div class="sxidea">💡 <b>The idea:</b> ${cardsHTML(sp.idea)}</div>`));
      if (!drill.demo) { const r = SXR[sp.id], bx = sxBox(r); w.append(h(`<p class="muted" style="font-size:12px;margin:6px 0 0">${!ok ? (retry ? 'Missed again — it comes back tomorrow.' : 'Missed — this spot comes back in a few spots (new suits) and again tomorrow.') : bx >= SX_MASTER ? `Mastered ★ — next review in ${SX_DAYS[bx]} days.` : `Box ${bx}/5 — next review in ${SX_DAYS[bx]} day${SX_DAYS[bx] === 1 ? '' : 's'}.`}</p>`)); }
      w.append(h(`<p style="line-height:1.5">${cardsHTML(sp.why)}</p>`));
      w.append(rulesBox(sp.codes || []));
      if (sp.chart) w.append(spotChartBox(sp));
      if (sp.lesson && FBY[sp.lesson]) w.append(h(`<div class="row" style="margin-top:8px"><a class="mini" href="#/ficha/${encodeURIComponent(sp.lesson)}">Open the lesson: ${esc(FBY[sp.lesson].title)}</a></div>`));
      const nx = h(`<div class="row" style="margin-top:14px"><button class="btn">${drill.demo ? 'Done' : 'Next spot →'}</button></div>`);
      $('button', nx).onclick = () => { if (drill.demo) { drill = null; go('#/stack'); } else { drill.i++; rerender(); } }; w.append(nx);
    }; $('.sopts', c).append(b); });
    area.append(c);
    if (drill.demo) c.querySelectorAll('.opt')[order.indexOf(0)].click();
    else setTimeout(() => c.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  if (drill.demo) m.insertBefore(h('<p class="muted">Worked example: every answer is already revealed so you can see how the five letters build the decision.</p>'), area);
  showStep(0);
}

// ================= RANGOS =================
function spotLabel(e) {
  const v = (e.vs || '').split('-').map(p => POS_LABEL[p] || p).join(' + ');
  switch (e.type) {
    case 'rfi': return 'RFI — first in';
    case 'vsrfi': return `vs open from ${v}`;
    case 'vsopenjam': return `vs open-jam from ${v}`;
    case 'vslimp': return `vs limp from ${v}`;
    case 'vslimp-allin': { const [a, b] = (e.vs || '').split('-'); return `vs limp from ${POS_LABEL[a]} + POL from ${POS_LABEL[b]}`; }
    case 'vs3bet': return `You open → 3bet from ${v}`;
    case 'vsallin': return `You open → all-in from ${v}`;
    case 'limp-vsraise': return `Limp → ROL from ${v}`;
    case 'limp-vsallin': return `Limp → POL from ${v}`;
    default: return `${e.type} ${v}`;
  }
}
const spotKey = (e) => e.type + ':' + (e.vs || '');
const fullLabel = (e) => `${POS_LABEL[e.pos]} · ${e.stack}bb · ${spotLabel(e)}`;
const CHIP = {
  rfi: { cls: 'me', icon: '▶', txt: 'RFI' }, vslimp: { cls: 'lp', icon: '=', txt: 'limp' }, vsrfi: { cls: 'op', icon: '↗', txt: 'open' },
  vsopenjam: { cls: 'jm', icon: '⚡', txt: 'jam' }, 'vslimp-allin': { cls: 'pol', icon: '⚡', txt: 'POL' },
  vs3bet: { cls: 'tb', icon: '⇈', txt: '3bet', band: 'bR' }, vsallin: { cls: 'jm', icon: '⚡', txt: 'jam', band: 'bR' },
  'limp-vsraise': { cls: 'rol', icon: '↗', txt: 'ROL', band: 'bL' }, 'limp-vsallin': { cls: 'pol', icon: '⚡', txt: 'POL', band: 'bL' },
};
const CHIP_ORDER = ['vslimp', 'vsrfi', 'vsopenjam', 'vslimp-allin', 'limp-vsraise', 'limp-vsallin', 'vs3bet', 'vsallin'];
function seatOf(e) { if (e.type === 'rfi') return null; const p = (e.vs || '').split('-'); return e.type === 'vslimp-allin' ? p[p.length - 1] : p[0]; }
function tableLine(hero, list, cur, onPick, badge) {
  const wrap = h('<div class="tline"></div>'); const hi = POS.indexOf(hero);
  POS.forEach((p, i) => {
    const seat = h(`<div class="seat${p === hero ? ' hero' : ''}"><div class="sn">${p === hero ? POS_LABEL[p] + ' · you' : POS_LABEL[p]}</div></div>`);
    const mine = p === hero ? list.filter(e => e.type === 'rfi') : list.filter(e => seatOf(e) === p).sort((a, b) => CHIP_ORDER.indexOf(a.type) - CHIP_ORDER.indexOf(b.type));
    if (!mine.length) seat.classList.add('empty');
    mine.forEach(e => {
      const c = CHIP[e.type] || { cls: 'op', icon: '•', txt: e.type };
      let txt = c.txt; if (e.type === 'vslimp' && (e.vs || '').includes('-')) txt = 'limp ×2';
      const n = badge ? badge(e) : '';
      const b = h(`<button class="m ${c.cls} ${c.band || ''}" title="${esc(spotLabel(e))}"><span class="ic">${c.icon}</span>${esc(txt)}${n ? `<span class="cnt">${n}</span>` : ''}</button>`);
      if (e === cur) b.classList.add('sel'); b.onclick = () => onPick(e); seat.append(b);
    });
    if (i === hi && i > 0) wrap.append(h('<div class="sep"></div>'));
    wrap.append(seat);
    if (i === hi && i < POS.length - 1) wrap.append(h('<div class="sep"></div>'));
  });
  const box = h('<div class="tbox"></div>'); box.append(wrap); return box;
}
function noRanges(m) { m.append(h('<div class="empty card">This data zip has no range images. Re-import the full zip from Settings.</div>')); }
const RS = store.get('rs', { mode: 'study', pos: 'utg', stack: 100, file: null });
function viewRanges(m) {
  if (!RINDEX.length) return noRanges(m);
  m.append(chipRow(['study', 'evo', 'pos', 'duo', 'multi'], RS.mode, k => ({ study: 'Study', evo: '⇣ By stack', pos: '⇢ By position', duo: '⇄ Face to face', multi: '▦ Multiple' }[k]), k => { RS.mode = k; SEL = []; store.set('rs', RS); rerender(); }));
  m.append(h('<div style="height:10px"></div>'));
  rhfBar(m);   // v1.30.0 (COLA 39)
  if (RS.mode === 'study') rangesStudy(m); else if (RS.mode === 'evo') compareEvo(m); else if (RS.mode === 'pos') comparePos(m); else if (RS.mode === 'multi') compareMulti(m); else compareDuo(m);
}
function rangesStudy(m) {
  rangeStudyPanel(m, RS, () => { store.set('rs', RS); rerender(); }, false);
}
const RVMODE = { v: store.get('rvmode', 'smart') };
// Visor de estudio reutilizable: en la página Ranges (S = RS) o dentro de un modal (S = estado local)
function rangeStudyPanel(m, S, onChange, inModal) {
  if (!BY[S.pos]) S.pos = POS.find(p => BY[p]);
  if (!BY[S.pos][S.stack]) { const st = stacksOf(S.pos); S.stack = st.reduce((a, b) => Math.abs(b - S.stack) < Math.abs(a - S.stack) ? b : a, st[0]); }
  const list = BY[S.pos][S.stack];
  const cur = list.find(e => e.file === S.file) || list[0];
  S.file = cur.file;
  m.append(chipRow(POS, S.pos, p => POS_LABEL[p], p => { S.pos = p; S.file = null; onChange(); }, p => !BY[p]));
  m.append(h('<div style="height:8px"></div>'));
  m.append(chipRow(allStacks(), S.stack, s => s + 'bb', s => { S.stack = s; S.file = null; onChange(); }, s => !BY[S.pos][s]));
  m.append(h('<div style="height:10px"></div>'));
  m.append(tableLine(S.pos, list, cur, e => { S.file = e.file; onChange(); }));
  const viewer = h(`<div class="viewer"><div class="viewer-head"><div class="viewer-title">${esc(fullLabel(cur))}</div>
    <div class="nav-row"><button class="mini" id="rvm">${RVMODE.v === 'smart' ? 'Full screenshot' : 'Hands + actions'}</button><button class="icon-btn" id="prev">‹</button><button class="icon-btn" id="next">›</button></div></div>
    <div class="rvwrap"></div>
    <p class="muted" style="font-size:13px">Double-tap the range to view it large. Swipe or use ‹ › to change range. The view fits your screen; rotate the iPad for an even bigger grid.</p>
    ${inModal ? '' : '<div class="row"><button class="mini" id="toA">Use as A in Face to face</button><button class="mini" id="toB">Use as B</button></div>'}</div>`);
  m.append(viewer);
  { const r0 = RDF[cur.file]; if (r0 && vbSpot(r0)) {   // v1.25.0: the same range as a 13x13 grid painted by role (value / bluff / call / fold)
      const card = h(`<div class="card vbstudy"><b>Value / Bluff map</b> <span class="muted" style="font-size:13px">· ${esc(fullLabel(cur))} · tap a hand</span><p class="vbpick muted" style="font-size:13px;margin:6px 0 0">Tap a square to see how that hand is played and why (value or bluff).</p></div>`);
      const g = miniGrid(r0, -1, { rhf: !inModal }); card.append(g); m.append(card);
      const S0 = vbSpot(r0), pk = $('.vbpick', card);
      [...g.children].forEach((c, k) => { c.style.cursor = 'pointer'; c.onclick = () => { [...g.children].forEach(z => z.classList.remove('sel')); c.classList.add('sel');
        const x = r0.h[k], P = x.length > 1 && x[0] > 0 ? vbParts(r0, S0, k) : null, w = S0.h[RD.hands[k]];
        pk.classList.remove('muted');
        pk.innerHTML = P ? `<b>${esc(RD.hands[k])}</b>: ${P.map(([cc, v]) => `<span class="vbli"><i class="vbsw${cc === 'T' ? ' trapsw' : ''}" style="background:${VBC[cc]}"></i>${esc(vbLab(cc, r0.type))} <b>${v}%</b></span>`).join(' · ')}${w && w[0] != null ? ` · equity vs his range <b>${w[0]}%</b>${w[5] != null && x.length > 1 && r0.acts.includes('allin') ? ` · when your jam is called <b>${w[5]}%</b>` : ''}` : ''}` : `<b>${esc(RD.hands[k])}</b>: not in this range.`; }; });
  } }
  const avail = inModal ? () => Math.max(260, ($('#m-body') ? $('#m-body').clientHeight : window.innerHeight) - 24) : undefined;
  const rv = rangeView(cur, { mode: () => RVMODE.v, avail, onDouble: () => openLightbox(cur) });
  $('.rvwrap', viewer).append(rv);
  $('#rvm', viewer).onclick = () => { RVMODE.v = RVMODE.v === 'smart' ? 'full' : 'smart'; store.set('rvmode', RVMODE.v); $('#rvm', viewer).textContent = RVMODE.v === 'smart' ? 'Full screenshot' : 'Hands + actions'; rv._fit(); };
  if (!inModal) {
    $('#toA', viewer).onclick = () => { RS.a = cur.file; RS.mode = 'duo'; store.set('rs', RS); rerender(); };
    $('#toB', viewer).onclick = () => { RS.b = cur.file; RS.mode = 'duo'; store.set('rs', RS); rerender(); };
  }
  const mv = (d) => { const i = list.indexOf(cur); S.file = list[(i + d + list.length) % list.length].file; onChange(); };
  $('#prev', viewer).onclick = () => mv(-1); $('#next', viewer).onclick = () => mv(1);
  let x0 = null;
  rv.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  rv.addEventListener('touchend', e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 60) mv(dx < 0 ? 1 : -1); x0 = null; }, { passive: true });
}
function openRangeModal(pos, stack) {
  const S = { pos, stack, file: null };
  const paint = () => openModal(`Ranges · ${POS_LABEL[S.pos]} · ${S.stack}bb`, body => rangeStudyPanel(body, S, paint, true));
  paint();
}
let SEL = [];
function tiles(m, entries, labelFn) {
  m.append(h('<p class="muted" style="font-size:13px;margin:0 0 8px"><b>Double-tap</b> a range to view it large. Tap two (A and B) and press <b>A vs B</b> to compare them face to face.</p>'));
  const g = h('<div class="grid"></div>');
  const vtb = vbTileBar(entries); if (vtb) m.append(vtb);   // v1.25.0
  const bar = h('<div class="bar"><button class="btn ghost" id="cmp-big">View large</button><button class="btn" id="cmp-go">⇄ A vs B</button></div>');
  const paintBar = () => { $('#cmp-big', bar).disabled = SEL.length !== 1; $('#cmp-go', bar).disabled = SEL.length !== 2; };
  entries.forEach(e => { const t = h(`<button class="tile"><div class="lbl"><span>${esc(labelFn(e))}</span><span class="badge" style="display:none"></span></div><div class="frame"><img alt=""></div></button>`);
    const vr = RDF[e.file] && ((VB.v && vbSpot(RDF[e.file])) || rhfSet()) ? RDF[e.file] : null;   // v1.30.0: with a hands filter the tile is a grid
    if (vr) { const fr = $('.frame', t); fr.innerHTML = ''; fr.classList.add('vbframe'); fr.append(miniGrid(vr, -1, { nobar: true, rhf: true })); } else setImg($('img', t), e.file);
    t._paint = () => { const i = SEL.indexOf(e.file); t.classList.toggle('sel', i >= 0); const b = $('.badge', t); b.textContent = i === 0 ? 'A' : i === 1 ? 'B' : ''; b.style.display = i >= 0 ? '' : 'none'; };
    let snap = null;
    onTaps(t, () => { snap = SEL.slice(); const i = SEL.indexOf(e.file); if (i >= 0) SEL.splice(i, 1); else { SEL.push(e.file); if (SEL.length > 2) SEL.shift(); } g.querySelectorAll('.tile').forEach(x => x._paint()); paintBar(); },
      () => { if (snap) SEL = snap; g.querySelectorAll('.tile').forEach(x => x._paint()); paintBar(); openLightbox(e); });
    t._paint(); g.append(t); });
  m.append(g); m.append(bar);
  $('#cmp-big', bar).onclick = () => { const e = RINDEX.find(x => x.file === SEL[0]); if (e) openLightbox(e); };
  $('#cmp-go', bar).onclick = () => { RS.a = SEL[0]; RS.b = SEL[1]; RS.mode = 'duo'; SEL = []; store.set('rs', RS); rerender(); };
  paintBar();
}
function entryPicker(slot) {
  let e = RINDEX.find(x => x.file === RS[slot]) || (slot === 'b' ? RINDEX[1] : RINDEX[0]);
  const wrap = h(`<div class="card"><div style="font-weight:800;margin-bottom:8px"><span class="ab">${slot.toUpperCase()}</span>Range ${slot.toUpperCase()}</div><div class="row pick"></div></div>`);
  const row = $('.pick', wrap);
  const pSel = h('<select></select>'), sSel = h('<select></select>'), eSel = h('<select style="flex:1;min-width:180px"></select>');
  POS.filter(p => BY[p]).forEach(p => pSel.append(new Option(POS_LABEL[p], p, false, p === e.pos)));
  stacksOf(e.pos).forEach(st => sSel.append(new Option(st + 'bb', st, false, st === e.stack)));
  BY[e.pos][e.stack].forEach(x => eSel.append(new Option(spotLabel(x), x.file, false, x === e)));
  const choose = (pos, stack, key) => { const st = BY[pos][stack] ? stack : stacksOf(pos)[0]; const l = BY[pos][st]; const n = l.find(x => spotKey(x) === key) || l[0]; RS[slot] = n.file; store.set('rs', RS); rerender(); };
  pSel.onchange = () => choose(pSel.value, e.stack, spotKey(e));
  sSel.onchange = () => choose(e.pos, Number(sSel.value), spotKey(e));
  eSel.onchange = () => { RS[slot] = eSel.value; store.set('rs', RS); rerender(); };
  row.append(pSel, sSel, eSel);
  return [wrap, e];
}
function compareDuo(m) {
  const [pa, ea] = entryPicker('a'); const [pb, eb] = entryPicker('b');
  RS.a = ea.file; RS.b = eb.file; if (!RS.view) RS.view = 'slider'; store.set('rs', RS);
  const duo = h('<div class="duo"></div>'); duo.append(pa, pb); m.append(duo);
  const ctl = h('<div class="row" style="margin-top:10px"></div>');
  ctl.append(chipRow(['slider', 'side', 'stack'], RS.view, v => ({ slider: 'Slider (A over B)', side: 'Side by side', stack: 'One above the other' }[v]), v => { RS.view = v; store.set('rs', RS); rerender(); }));
  const sw = h('<button class="btn ghost">⇄ Swap A and B</button>'); sw.onclick = () => { [RS.a, RS.b] = [RS.b, RS.a]; store.set('rs', RS); rerender(); }; ctl.append(sw);
  m.append(ctl);
  if (RS.view === 'slider') {
    const d = h(`<div style="margin-top:14px">
      <div class="row" style="justify-content:space-between;font-size:14px"><div><span class="ab">A</span>${esc(fullLabel(ea))}</div><div><span class="ab">B</span>${esc(fullLabel(eb))}</div></div>
      <div class="frame slider-wrap" style="margin-top:8px"><img id="ib" alt=""><div class="over" id="over"><img id="ia" alt=""></div><div class="slider-line" id="sline"></div></div>
      <input type="range" min="0" max="100" value="50" id="sl" class="slider">
      <p class="muted" style="font-size:13px">Drag the slider: left shows more of A, right shows more of B — you see exactly which hands enter or leave the range.</p></div>`);
    m.append(d); setImg($('#ia', d), ea.file); setImg($('#ib', d), eb.file);
    const upd = () => { const v = $('#sl', d).value; $('#over', d).style.clipPath = `inset(0 ${100 - v}% 0 0)`; $('#sline', d).style.left = `calc(${v}% - 1px)`; };
    $('#sl', d).oninput = upd; upd();
    onTaps($('.slider-wrap', d), null, () => openLightbox(Number($('#sl', d).value) >= 50 ? ea : eb));
  } else {
    const d = h(`<div class="${RS.view === 'side' ? 'duo' : ''}" style="margin-top:14px">
      <div><div class="viewer-title"><span class="ab">A</span>${esc(fullLabel(ea))}</div><div class="frame"><img id="ia" alt=""></div></div>
      <div style="${RS.view === 'stack' ? 'margin-top:14px' : ''}"><div class="viewer-title"><span class="ab">B</span>${esc(fullLabel(eb))}</div><div class="frame"><img id="ib" alt=""></div></div></div>`);
    m.append(d);
    const hfg = rhfSet();   // v1.30.0: with a hands filter, both ranges as 13x13 grids
    [['#ia', ea], ['#ib', eb]].forEach(([id, e]) => { const im = $(id, d), r = RDF[e.file];
      if (hfg && r) { const mg = miniGrid(r, -1, { rhf: true }); mg.classList.add('duomg'); im.parentNode.replaceWith(mg); onTaps(mg, null, () => openLightbox(e)); }
      else { setImg(im, e.file); onTaps(im, () => openLightbox(e), () => openLightbox(e)); } });
  }
}
function compareEvo(m) {
  m.append(chipRow(POS, RS.pos, p => POS_LABEL[p], p => { RS.pos = p; store.set('rs', RS); rerender(); }, p => !BY[p]));
  const entries = RINDEX.filter(e => e.pos === RS.pos);
  const keys = {}; entries.forEach(e => { (keys[spotKey(e)] ||= []).push(e); });
  if (!keys[RS.key]) RS.key = keys['rfi:'] ? 'rfi:' : Object.keys(keys)[0];
  m.append(h('<div style="height:10px"></div>'));
  m.append(tableLine(RS.pos, Object.values(keys).map(l => l[0]), keys[RS.key][0], e => { RS.key = spotKey(e); store.set('rs', RS); rerender(); }, e => keys[spotKey(e)].length));
  m.append(h('<div style="height:10px"></div>'));
  tiles(m, keys[RS.key].slice().sort((a, b) => b.stack - a.stack), e => e.stack + 'bb');
}
function comparePos(m) {
  const st = allStacks(); if (!st.includes(RS.cstack)) RS.cstack = st[0];
  m.append(chipRow(st, RS.cstack, s => s + 'bb', s => { RS.cstack = s; store.set('rs', RS); rerender(); }));
  const at = RINDEX.filter(e => e.stack === RS.cstack);
  const types = TYPE_ORDER.filter(t => at.some(e => e.type === t));
  if (!types.includes(RS.ctype)) RS.ctype = types[0];
  const tr = h('<div class="chips" style="margin-top:10px"></div>');
  types.forEach(t => { const c = CHIP[t]; const b = h(`<button class="m ${c.cls} ${c.band || ''}" style="width:auto;padding:8px 14px"><span class="ic">${c.icon}</span>${esc(c.txt)}</button>`);
    if (t === RS.ctype) b.classList.add('sel'); b.onclick = () => { RS.ctype = t; RS.cvs = ''; store.set('rs', RS); rerender(); }; tr.append(b); });
  m.append(tr);
  const of = at.filter(e => e.type === RS.ctype);
  const vss = [...new Set(of.map(e => e.vs || ''))].sort((a, b) => POS.indexOf(a.split('-')[0]) - POS.indexOf(b.split('-')[0]));
  if (!vss.includes(RS.cvs)) RS.cvs = vss[0];
  if (vss.length > 1 || vss[0]) {
    const vr = chipRow(vss, RS.cvs, v => 'vs ' + v.split('-').map(p => POS_LABEL[p] || p).join(' + '), v => { RS.cvs = v; store.set('rs', RS); rerender(); });
    vr.style.marginTop = '8px'; vr.querySelectorAll('.chip').forEach(c => c.classList.add('small')); m.append(vr);
  }
  m.append(h('<div style="height:10px"></div>'));
  tiles(m, of.filter(e => (e.vs || '') === RS.cvs).sort((a, b) => POS.indexOf(a.pos) - POS.indexOf(b.pos)), e => POS_LABEL[e.pos]);
}

// ================= v1.28.0 (COLA 37): Ranges > 'Multiple' — one row per position that varies, one column per stack (like the wallpapers) =================
// Position A · Action · Position B. The action says who is 'you' in the chart (e.g. 'All · RFI · BB' = the BB vs the open of every seat).
const MXACT = [
  { k: 'rfi', lab: 'RFI', type: 'rfi', hero: 'A', a: 'Opener', b: 'Defender (optional)', none: true },
  { k: 'limp', lab: 'Limp', type: 'vslimp', hero: 'B', a: 'Limper', b: 'You (vs the limp)' },
  { k: 'vsrfi', lab: 'vs Open', type: 'vsrfi', hero: 'A', a: 'You', b: 'Opener' },
  { k: 'vs3bet', lab: 'vs 3-bet', type: 'vs3bet', hero: 'A', a: 'You (open)', b: '3-bettor' },
  { k: 'vsopenjam', lab: 'vs open-jam', type: 'vsopenjam', hero: 'A', a: 'You', b: 'Jammer' },
  { k: 'vsallin', lab: 'vs all-in', type: 'vsallin', hero: 'A', a: 'You (open)', b: 'Re-jammer' },
  { k: 'vslimp', lab: 'vs limp', type: 'vslimp', hero: 'A', a: 'You', b: 'Limper' },
  { k: 'vslimp-allin', lab: 'vs limp + all-in', type: 'vslimp-allin', hero: 'A', a: 'You', b: 'All-in player' },
  { k: 'limp-vsraise', lab: 'limp vs raise', type: 'limp-vsraise', hero: 'A', a: 'You (limp)', b: 'Raiser' },
  { k: 'limp-vsallin', lab: 'limp vs all-in', type: 'limp-vsallin', hero: 'A', a: 'You (limp)', b: 'All-in player' },
];
const MXPC = { utg: 'ep', utg1: 'ep', lj: 'ep', hj: 'hj', co: 'co', btn: 'btn', sb: 'sb', bb: 'bb' };   // wallpaper colours
const MXEDGE = { ep: '#6E747C', hj: '#8E5AA8', co: '#B87022', btn: '#5E803F', sb: '#4CAEEA', bb: '#3B64B6' };
const MX = { hl: null, tok: 0 };
function mxState() {
  const d = { a: ['utg'], act: 'vs3bet', b: ['all'], z: 1 };
  const s = RS.mx && typeof RS.mx === 'object' ? RS.mx : d;
  if (!MXACT.some(x => x.k === s.act)) s.act = d.act;
  ['a', 'b'].forEach(k => { if (!Array.isArray(s[k]) || !s[k].length) s[k] = d[k].slice(); });
  if (!(s.z > 0)) s.z = 1;
  RS.mx = s; return s;
}
const mxSeats = (v) => (v || '').split('-').filter(Boolean);
const mxVsLab = (v) => mxSeats(v).map(p => POS_LABEL[p] || p).join(' + ');
// A / B seats of a chart for an action (null = not part of this action)
function mxSides(e, A) {
  if (A.k === 'rfi') { if (e.type === 'rfi') return { A: e.pos, B: 'none', key: e.pos }; if (e.type === 'vsrfi' && !(e.vs || '').includes('-')) return { A: e.vs, B: e.pos, key: e.pos + '|' + e.vs }; return null; }
  if (e.type !== A.type) return null;
  if (A.hero === 'B') { if ((e.vs || '').includes('-')) return null; return { A: e.vs, B: e.pos, key: e.pos + '|' + e.vs }; }
  return { A: e.pos, B: seatOf(e), key: e.pos + '|' + (e.vs || '') };
}
function mxTypeOf(S, A) { return A.k === 'rfi' ? (S.b.includes('none') ? 'rfi' : 'vsrfi') : A.type; }
function mxMatch(S, A) {
  const okA = (p) => S.a.includes('all') || S.a.includes(p);
  const okB = (p) => S.b.includes('all') ? p !== 'none' : S.b.includes(p);
  const t = mxTypeOf(S, A);
  return RINDEX.filter(e => e.type === t).map(e => ({ e, s: mxSides(e, A) })).filter(x => x.s && okA(x.s.A) && okB(x.s.B));
}
function mxSideTxt(sel, many) { if (sel.includes('none')) return ''; if (sel.includes('all')) return '…'; return sel.map(p => POS_LABEL[p] || p).join(' / '); }
function mxHead(S, A) {
  const t = mxTypeOf(S, A);
  const heroSel = (A.hero === 'B' || (A.k === 'rfi' && t === 'vsrfi')) ? S.b : S.a, vilSel = heroSel === S.a ? S.b : S.a;
  const hero = heroSel.includes('all') ? 'Every seat' : mxSideTxt(heroSel), v = mxSideTxt(vilSel);
  switch (t) {
    case 'rfi': return `${hero} — open first in (RFI)`;
    case 'vsrfi': return `${hero} vs open from ${v}`;
    case 'vs3bet': return `${hero} opens → 3-bet from ${v}`;
    case 'vsopenjam': return `${hero} vs open-jam from ${v}`;
    case 'vsallin': return `${hero} opens → all-in from ${v}`;
    case 'vslimp': return `${hero} vs limp from ${v}`;
    case 'vslimp-allin': return `${hero} vs limp + all-in from ${v}`;
    case 'limp-vsraise': return `${hero} limps → raise from ${v}`;
    case 'limp-vsallin': return `${hero} limps → all-in from ${v}`;
    default: return `${hero} · ${t} · ${v}`;
  }
}
function mxPick(S, side, v) {
  const o = side === 'a' ? 'b' : 'a', A = MXACT.find(x => x.k === S.act);
  let cur = S[side].filter(x => x !== 'all' && x !== 'none');
  if (v === 'all' || v === 'none') cur = [v];
  else { const i = cur.indexOf(v); if (i >= 0) cur.splice(i, 1); else cur.push(v); if (!cur.length) cur = ['all']; }
  S[side] = cur;
  // one side fixed: if both sides vary (All), the other one goes back to a single seat
  const varies = (x) => x.includes('all') || x.length > 1;
  if (S[side].includes('all') && varies(S[o]) && !S[o].includes('none')) {
    const seats = mxSeatList(S, A, o).filter(p => p !== 'none' && p !== 'all');
    S[o] = [seats[0] || 'utg'];
  }
  MX.hl = null;
}
function mxSeatList(S, A, side) {   // seats that exist for this action on this side (any value of the other side)
  const T = A.k === 'rfi' ? ['rfi', 'vsrfi'] : [A.type];
  const set = new Set();
  RINDEX.forEach(e => { if (!T.includes(e.type)) return; const s = mxSides(e, A); if (s) set.add(s[side.toUpperCase()]); });
  return POS.filter(p => set.has(p));
}
function compareMulti(m) {
  const S = mxState(), A = MXACT.find(x => x.k === S.act);
  if (A.k !== 'rfi' && S.b.includes('none')) S.b = ['all'];
  const save = () => { store.set('rs', RS); rerender(); };
  const box = h('<div class="card mxsel"></div>');
  const row = (lab, el) => { el.prepend(h(`<span class="lab">${lab}</span>`)); el.querySelectorAll('.chip').forEach(x => x.classList.add('small')); el.style.marginTop = '8px'; box.append(el); };
  const seatsA = mxSeatList(S, A, 'a'), seatsB = mxSeatList(S, A, 'b');
  row(`Position A <small>(${esc(A.a)})</small>`, chipRow(['all', ...seatsA], S.a, p => p === 'all' ? 'All' : POS_LABEL[p], p => { mxPick(S, 'a', p); save(); }));
  row('Action', chipRow(MXACT.map(x => x.k), S.act, k => MXACT.find(x => x.k === k).lab, k => { S.act = k; MX.hl = null; const N = MXACT.find(x => x.k === k);
    if (k === 'rfi') { S.b = ['none']; if (!S.a.includes('all') && S.a.length === 1) S.a = ['all']; }
    else { const sa = mxSeatList(S, N, 'a'), sb = mxSeatList(S, N, 'b'); S.a = S.a.filter(p => p === 'all' || sa.includes(p)); S.b = S.b.filter(p => p === 'all' || sb.includes(p)); if (!S.a.length) S.a = [sa[0]]; if (!S.b.length) S.b = ['all'];
      if (S.a.includes('all') && S.b.includes('all')) S.b = [sb[sb.length - 1]]; }
    save(); }));
  row(`Position B <small>(${esc(A.b)})</small>`, chipRow([...(A.none ? ['none'] : []), 'all', ...seatsB], S.b, p => p === 'none' ? '— nobody (first in)' : p === 'all' ? 'All' : POS_LABEL[p], p => { mxPick(S, 'b', p); save(); }));
  box.append(h('<p class="muted mxhint">Fix one side and set the other to <b>All</b> (or tap several seats). Rows = the seat that changes · columns = every stack. <b>Tap a hand</b> to follow it through the whole matrix · <b>double-tap</b> a range (or ⤢) to open it.</p>'));
  m.append(box);
  const list = mxMatch(S, A);
  const t = mxTypeOf(S, A);
  const heroB = A.hero === 'B' || (A.k === 'rfi' && t === 'vsrfi');
  // rows: the side that varies (both vary -> pairs)
  const vA = S.a.includes('all') || S.a.length > 1, vB = !S.b.includes('none') && (S.b.includes('all') || S.b.length > 1);
  const rowsM = new Map();
  list.forEach(({ e, s }) => { const k = s.key; if (!rowsM.has(k)) rowsM.set(k, { s, e, cells: {} }); rowsM.get(k).cells[e.stack] = e; });
  let rows = [...rowsM.values()];
  const stacks = [...new Set(list.map(x => x.e.stack))].sort((a, b) => b - a);
  const title = h(`<div class="mxhead"><h3>${esc(mxHead(S, A))}</h3><span class="muted">${rows.length} row${rows.length === 1 ? '' : 's'} × ${stacks.length} stack${stacks.length === 1 ? '' : 's'} · ${list.length} charts</span></div>`);
  m.append(title);
  if (!list.length) { m.append(h('<div class="empty card">No chart for this combination. Change Position A, the action or Position B.</div>')); return; }
  // toolbar: value/bluff toggle + legend, followed hand, zoom
  const vtb = vbTileBar(list.map(x => x.e)); if (vtb) { vtb.classList.add('mxvb'); m.append(vtb); }
  const tb = h(`<div class="mxbar"><label class="mxhand">Follow a hand <select class="mxhs"><option value="">—</option>${RD.hands.map((x, k) => `<option value="${k}">${x}</option>`).join('')}</select></label>
    <button class="mini mxclr" type="button">✕ Clear</button><span class="mxzoom"><button class="mini mxzo" type="button" title="Smaller">−</button><button class="mini mxzi" type="button" title="Bigger">+</button><button class="mini mxzf" type="button" title="Fit the screen width">Fit</button></span></div>`);
  m.append(tb);
  const wrap = h('<div class="mxwrap"></div>'), grid = h('<div class="mx"></div>'); wrap.append(grid); m.append(wrap);
  // varying label of a row
  const rowLab = (r) => {
    const seatB = r.s.B === 'none' ? null : r.s.B;
    if (vA && vB) return { seat: r.s.A, txt: `${POS_LABEL[r.s.A]} · ${A.k === 'rfi' || A.hero === 'B' ? '' : 'vs '}${seatB ? (r.e.vs && r.e.vs.includes('-') ? mxVsLab(r.e.vs) : POS_LABEL[seatB]) : ''}` };
    if (vB && seatB) return { seat: seatB, txt: heroB ? POS_LABEL[seatB] : (r.e.vs && r.e.vs.includes('-') ? mxVsLab(r.e.vs) : POS_LABEL[seatB]) };
    return { seat: r.s.A, txt: POS_LABEL[r.s.A] };
  };
  rows.forEach(r => { r.L = rowLab(r); });
  rows.sort((x, y) => POS.indexOf(x.L.seat) - POS.indexOf(y.L.seat) || POS.indexOf(x.e.pos) - POS.indexOf(y.e.pos) || (x.e.vs || '').length - (y.e.vs || '').length || String(x.e.vs).localeCompare(String(y.e.vs)));
  const heroOf = (r) => r.e.pos;
  grid.style.gridTemplateColumns = `var(--mxl) repeat(${stacks.length}, var(--mxc))`;
  grid.append(h(`<div class="mxcorner">${esc(vA && vB ? 'A · B' : vB ? A.b.replace(' (optional)', '') : A.a)}</div>`));
  stacks.forEach(st => grid.append(h(`<div class="mxch">${st}bb</div>`)));
  const todo = [];
  rows.forEach(r => {
    const L = r.L, pc = MXPC[L.seat] || 'ep';
    grid.append(h(`<div class="mxrl"><span class="mxp ${pc}">${esc(L.txt)}</span></div>`));
    stacks.forEach(st => {
      const e = r.cells[st];
      if (!e) { grid.append(h('<div class="mxcell mxno"><span>no chart</span></div>')); return; }
      const c = h(`<div class="mxcell" style="--pc:${MXEDGE[MXPC[heroOf(r)]] || '#555'}" title="${esc(fullLabel(e))}"><button class="mxbig" type="button" title="Open this range">⤢</button><div class="mxg"></div><div class="mxcap"></div></div>`);
      c._e = e; grid.append(c); todo.push(c);
    });
  });
  // cell size: fit the width (min size so the hands stay readable), times the zoom
  const size = () => {
    const W = wrap.clientWidth || window.innerWidth, mob = window.innerWidth < 700;
    const lw = mob ? 58 : 92, gap = 6, minC = mob ? 132 : 120;
    const fit = Math.floor((W - lw - gap * (stacks.length + 1)) / stacks.length);
    const c = Math.round(Math.max(minC, Math.min(fit, 260)) * S.z);
    grid.style.setProperty('--mxl', lw + 'px'); grid.style.setProperty('--mxc', c + 'px');
    grid.classList.toggle('mxsm', c < 150); grid.classList.toggle('mxxs', c < 115);
  };
  size();
  // paint in batches (up to ~120 grids) so the page answers at once
  const tok = ++MX.tok;
  const paint1 = (c) => {
    const e = c._e, r = RDF[e.file], g = $('.mxg', c);
    if (r && r.h) { const mg = miniGrid(r, -1, { nobar: true, rhf: true }); mg.classList.add('mxmg'); g.append(mg); c._r = r; }
    else { g.innerHTML = '<div class="frame"><img alt=""></div>'; setImg($('img', g), e.file); }
    if (MX.hl != null) mxHlCell(c);
  };
  const step = () => { if (tok !== MX.tok) return; const t0 = performance.now(); while (todo.length && performance.now() - t0 < 14) paint1(todo.shift()); if (todo.length) requestAnimationFrame(step); else { grid.dataset.done = '1'; } };
  requestAnimationFrame(step);
  // taps: one tap on a hand = follow it everywhere; double tap / ⤢ = See chart
  const sel = $('.mxhs', tb);
  const follow = (k) => { MX.hl = k; sel.value = k == null ? '' : String(k); grid.querySelectorAll('.mxcell').forEach(c => mxHlCell(c)); grid.classList.toggle('mxfollow', k != null); };
  grid.addEventListener('click', (ev) => {
    const cell = ev.target.closest('.mxcell'); if (!cell || !cell._e) return;
    if (ev.target.closest('.mxbig')) { openLightbox(cell._e, MX.hl == null ? undefined : MX.hl); return; }
    const now = Date.now();
    if (cell._last && now - cell._last < 380) { cell._last = 0; openLightbox(cell._e, MX.hl == null ? undefined : MX.hl); return; }
    cell._last = now;
    const mc = ev.target.closest('.mc'); if (!mc) return;
    const k = [...mc.parentNode.children].indexOf(mc);
    follow(MX.hl === k ? null : k);
  });
  sel.onchange = () => follow(sel.value === '' ? null : Number(sel.value));
  $('.mxclr', tb).onclick = () => follow(null);
  const zoom = (z) => { S.z = Math.max(0.6, Math.min(2.2, Math.round(z * 100) / 100)); store.set('rs', RS); size(); };
  $('.mxzo', tb).onclick = () => zoom(S.z / 1.15); $('.mxzi', tb).onclick = () => zoom(S.z * 1.15); $('.mxzf', tb).onclick = () => zoom(1);
  if (MX.hl != null) { sel.value = String(MX.hl); grid.classList.add('mxfollow'); }
  if (MX._ro) MX._ro.disconnect();
  if (window.ResizeObserver) { MX._ro = new ResizeObserver(() => { if (wrap.isConnected) size(); else MX._ro.disconnect(); }); MX._ro.observe(wrap); }
}
function mxHlCell(c) {
  const g = $('.mgrid', c), cap = $('.mxcap', c); if (!g) return;
  g.querySelectorAll('.mc.mxhl').forEach(x => x.classList.remove('mxhl'));
  const k = MX.hl; if (k == null) { cap.textContent = ''; c.classList.remove('mxin'); return; }
  const mc = g.children[k]; if (mc) mc.classList.add('mxhl');
  const r = c._r; if (!r) { cap.textContent = ''; return; }
  const x = r.h[k]; let txt;
  if (!(x && x[0] > 0)) txt = 'Not in range';
  else {
    const S = vbSpot(r), parts = VB.v && S ? vbParts(r, S, k) : null;
    const lab = (a) => ({ fold: 'Fold', call: r.type === 'rfi' ? 'Limp' : 'Call', check: 'Check', raise: r.type === 'rfi' ? 'Open' : 'Raise', allin: 'All-in' }[a] || a);
    txt = parts ? parts.map(([cat, v]) => `${vbLab(cat, r.type)} ${v}%`).join(' · ') : r.acts.map((a, i) => x[i + 1] > 0 ? `${lab(a)} ${x[i + 1]}%` : '').filter(Boolean).join(' · ');
    if (x[0] < 100) txt += ` (${x[0]}% of combos)`;
  }
  cap.textContent = `${RD.hands[k]}: ${txt}`; c.classList.add('mxin');
}

// ================= TRAINER =================
const TR = store.get('tr', { mode: 'live', pos: [], stack: [], sit: [], n: 20 });
if (TR.mode === 'flash' || TR.mode === 'guess') TR.mode = 'live';   // v1.29.0: 'Which spot is it?' removed
const SRS = store.get('srs', {});
let ses = null;
function saveHist(x) { const hst = store.get('hist', []); hst.unshift({ ...x, d: new Date().toISOString() }); store.set('hist', hst.slice(0, 1000)); }
function trPool() {
  return RINDEX.filter(e => (!TR.pos.length || TR.pos.includes(e.pos)) && (!TR.stack.length || TR.stack.includes(e.stack)) && (!TR.sit.length || TR.sit.includes(sitOf(e.type)))
    && (!TR.vs || !TR.vs.length || TR.vs.includes(e.vs)));   // v1.19.0: villain filter (set by 'Drill this leak')
}
const MODES = { live: 'Live trainer (play hands)', pick: 'Which range? (3 options)' };
function viewTrainer(m, args) {
  if (!RINDEX.length) return noRanges(m);
  if (args[0] === 'run' && ses) return trainerRun(m);
  m.append(h('<h2>Range trainer</h2>'));
  const c = h('<div class="card"></div>'); m.append(c);
  const tg = (arr, v) => { const i = arr.indexOf(v); i >= 0 ? arr.splice(i, 1) : arr.push(v); store.set('tr', TR); rerender(); };
  const row = (lab, el) => { el.prepend(h(`<span class="lab">${lab}</span>`)); el.querySelectorAll('.chip').forEach(x => x.classList.add('small')); el.style.marginTop = '10px'; c.append(el); };
  row('Mode', chipRow(Object.keys(MODES), TR.mode, k => MODES[k], k => { TR.mode = k; store.set('tr', TR); rerender(); }));
  row('Position', chipRow(POS.filter(p => BY[p]), TR.pos, p => POS_LABEL[p], p => tg(TR.pos, p)));
  row('Stack', chipRow(allStacks(), TR.stack, s => s + 'bb', s => tg(TR.stack, s)));
  row('Situation', chipRow(Object.keys(SIT), TR.sit, k => SIT[k], k => tg(TR.sit, k)));
  if (TR.vs && TR.vs.length) {   // v1.19.0: villain filter from 'Drill this leak' (tap to remove)
    row('Against', chipRow(TR.vs.slice(), TR.vs, v => 'vs ' + String(v).split('-').map(p => POS_LABEL[p] || p).join('+') + ' ✕', v => tg(TR.vs, v)));
  }
  if (TR.mode === 'live') {
    row('Hands', chipRow(['all', 'tricky'], LV.hands, k => k === 'all' ? 'All hands' : 'Tricky only (mixed / border)', k => { LV.hands = k; store.set('lv', LV); rerender(); }));
    row('After a best play', chipRow(['manual', 'auto'], LV.auto ? 'auto' : 'manual', k => k === 'auto' ? 'Auto next' : 'Wait for Next', k => { LV.auto = k === 'auto'; store.set('lv', LV); rerender(); }));
    if (RD) trHandPicker(c);   // v1.29.0 (COLA 38)
  }
  row('Exercises', chipRow([10, 20, 50, 100, 150, 200], TR.n, n => String(n), n => { TR.n = n; store.set('tr', TR); rerender(); }));
  if (TR.mode === 'live') c.append(h(`<p class="muted" style="font-size:13px;margin-top:10px">You get a seat, a stack, the action before you and two cards. Pick FOLD / CALL / RAISE / ALL-IN. Grading: the most frequent action = <b>best</b>; another action played at least 15% of the time = <b>correct (mixed)</b>; rarer = <b>error</b>. Source: GTO Wizard MTT chipEV charts (8-max, 1bb ante), measured hand by hand.</p>`));
  const sel = TR.mode === 'live' ? trSelSet() : null;
  const p = TR.mode === 'live' ? trPool().filter(e => RDF[e.file] && trHasHand(RDF[e.file], sel)) : trPool();
  c.append(h(`<p class="muted trcount" style="margin-top:12px">${p.length} ranges match this filter (no filter = all)${sel ? ` and deal at least one of your ${sel.size} hands` : ''}.${TR.mode === 'live' && !RD ? ' <b>Re-import the latest DATA zip to enable the live trainer.</b>' : ''}</p>`));
  const b = h('<button class="btn">Start</button>'); c.append(b);
  b.disabled = !p.length;
  b.onclick = () => { ses = { mode: TR.mode, n: TR.n, i: 0, ok: 0, bad: 0, mid: 0, wrong: [] }; go('#/trainer/run'); };
  if (TR.mode === 'live') liveStatsCard(m);
  const hist = store.get('hist', []).filter(x => lstInPer(hMon(x)));
  const hc = h(`<div class="card" style="margin-top:14px"><h2>Progress</h2></div>`); m.append(hc);
  if (TR.mode !== 'live') periodRow(hc);
  if (!hist.length) hc.append(h(`<p class="muted">${LV.per && LV.per.length ? 'No sessions in this period.' : 'No sessions yet.'}</p>`));
  else {
    const tot = hist.reduce((a, x) => a + x.n, 0), ok = hist.reduce((a, x) => a + x.ok, 0);
    hc.append(h(`<div class="stats"><span class="stat"><b>${hist.length}</b> sessions</span><span class="stat"><b>${tot}</b> exercises</span><span class="stat">Overall accuracy <b>${Math.round(100 * ok / Math.max(1, tot))}%</b></span></div>`));
    const t = h('<table class="hist" style="margin-top:10px"><thead><tr><th>Date</th><th>Mode</th><th>Filter</th><th>Result</th></tr></thead><tbody></tbody></table>');
    hist.slice(0, 20).forEach(x => $('tbody', t).append(h(`<tr><td>${new Date(x.d).toLocaleDateString('en-GB')}</td><td>${esc(x.mode)}</td><td>${esc(x.filt || '')}</td><td><b>${Math.round(100 * x.ok / Math.max(1, x.n))}%</b> (${x.ok}/${x.n})</td></tr>`)));
    hc.append(t);
  }
  if (TR.mode !== 'live' && lstMonths().length) { const rb = h('<button class="btn ghost" style="margin-top:10px">Reset progress…</button>'); rb.onclick = trainerResetModal; hc.append(rb); }
}
function filtLabel() {
  const a = [...TR.pos.map(p => POS_LABEL[p]), ...TR.stack.map(s => s + 'bb'), ...TR.sit.map(s => SIT[s]), ...(TR.vs || []).map(v => 'vs ' + String(v).split('-').map(p => POS_LABEL[p] || p).join('+'))];
  if (TR.mode === 'live' && LV.sel) a.push(LV.sel.length + ' hands');   // v1.29.0
  return a.join(', ') || 'All';
}
function weightOf(e) { const s = SRS[e.file]; if (!s) return 3; return [6, 4, 2, 1, 0.5][Math.min(s.box, 4)]; }
function weightedPick(list) { const t = list.reduce((a, e) => a + weightOf(e), 0); let r = Math.random() * t; for (const e of list) { r -= weightOf(e); if (r <= 0) return e; } return list[list.length - 1]; }
function trainerRun(m) {
  const pool = trPool();
  if (ses.i >= ses.n || !pool.length) {
    LIVEKEY = null;
    const acc = Math.round(100 * (ses.ok + (ses.mode === 'live' ? ses.mid : 0)) / Math.max(1, ses.i));
    saveHist({ mode: MODES[ses.mode], n: ses.i, ok: ses.ok + (ses.mode === 'live' ? ses.mid : 0), filt: (ses.leak ? 'Leak: ' : '') + filtLabel() });
    const c = h(`<div class="card welcome"><div class="big-num">${acc}%</div><h2>Session complete</h2>
      <p class="muted">${ses.mode === 'live' ? `${ses.ok} best · ${ses.mid} correct (mixed) · ${ses.bad} errors` : `${ses.ok} right · ${ses.bad} wrong${ses.mid ? ' · ' + ses.mid + ' so-so' : ''}`} · of ${ses.i}</p><div id="wr"></div>
      <div class="row" style="justify-content:center;margin-top:12px;gap:8px;flex-wrap:wrap"><a class="btn" href="#/trainer">Back to trainer</a>${ses.leak ? '<a class="btn ghost" href="#/leaks/fix">Back to Fix leaks &amp; Study</a>' : ''}</div></div>`);
    m.append(c);
    if (ses.wrong.length) { const w = $('#wr', c); w.append(h('<h3>To review</h3>')); [...new Set(ses.wrong)].slice(0, 20).forEach(f => { const e = RINDEX.find(x => x.file === f); if (e) { const b = h(`<button class="chip small" style="margin:3px">${esc(fullLabel(e))}</button>`); b.onclick = () => openLightbox(e); w.append(b); } }); }
    ses = null; return;
  }
  const head = h(`<div>${ses.leak ? `<div class="muted" style="font-size:13px;margin-bottom:4px">Drilling your leak: <b>${esc(ses.leak)}</b></div>` : ''}<div class="row" style="justify-content:space-between"><b>${MODES[ses.mode]} · ${ses.i + 1} / ${ses.n}</b>
    <span class="score"><span>✅ ${ses.ok}</span>${ses.mode === 'flash' || ses.mode === 'live' ? `<span>🟡 ${ses.mid}</span>` : ''}<span>❌ ${ses.bad}</span></span>
    <span class="row" style="gap:8px"><span class="wbslot"></span><a class="mini" href="#/trainer">Exit</a></span></div><div class="qprog"><div style="width:${100 * ses.i / ses.n}%"></div></div></div>`);
  if (ses.mode === 'live') $('.wbslot', head).append(wideBtn('mini'));   // v1.21.0
  m.append(head);
  const area = h('<div class="card"></div>'); m.append(area);
  ({ pick: trPick, guess: trGuess, flash: trFlash, live: trLive })[ses.mode](area, pool);
}
const nextQ = () => { ses.i++; rerender(); };
const LEGEND = '<p class="muted" style="font-size:12px;margin:4px 0 0">RFI = first in · ROL = raise over your limp · POL = all-in over your limp · 3bet / all-in = response to your open</p>';
function distractors(e) {
  // Wrong options = OTHER positions in the SAME situation (type + villain), stack equal or closest.
  // Never the same position as the answer, never two options with the same position.
  const pi = POS.indexOf(e.pos);
  const near = (list) => { // per position keep only the closest stack
    const best = {}; list.forEach(x => { const d = Math.abs(x.stack - e.stack); if (!best[x.pos] || d < best[x.pos].d) best[x.pos] = { x, d }; });
    return Object.values(best).filter(o => o.d <= 15).map(o => o.x);
  };
  const score = (x) => { const dist = Math.abs(POS.indexOf(x.pos) - pi); return (dist >= 2 ? 0 : 10) + Math.abs(x.stack - e.stack) / 5 + Math.random() * 3; };
  const tiers = [
    near(RINDEX.filter(x => x.pos !== e.pos && spotKey(x) === spotKey(e))),               // same type + same villain
    near(RINDEX.filter(x => x.pos !== e.pos && x.type === e.type && spotKey(x) !== spotKey(e))), // same type, other villain
    near(RINDEX.filter(x => x.pos !== e.pos)),                                              // last resort
  ];
  const out = [];
  let adjacent = 0;
  for (const t of tiers) {
    for (const x of t.sort((a, b) => score(a) - score(b))) {
      if (out.length === 2) break;
      if (x.pos === e.pos || out.some(y => y.pos === x.pos)) continue;
      const adj = Math.abs(POS.indexOf(x.pos) - pi) < 2;
      if (adj && adjacent >= 1 && t.length > 2) continue; // at most one neighbouring seat
      if (adj) adjacent++;
      out.push(x);
    }
    if (out.length === 2) break;
  }
  while (out.length < 2) { const x = pick(RINDEX); if (x.pos !== e.pos && !out.some(y => y.pos === x.pos)) out.push(x); }
  return out;
}
function trPick(area, pool) {
  const e = weightedPick(pool);
  const opts = shuffle([e, ...distractors(e)]);
  area.append(h(`<p class="muted" style="margin:0">Which of the three images is the range for this spot? (The other two are other seats in the same situation.)</p><div class="prompt">You are ${esc(POS_LABEL[e.pos])} with ${e.stack}bb<br>${esc(spotLabel(e))}</div>${LEGEND}`));
  const g = h('<div class="choices"></div>'); area.append(g);
  const fb = h('<div></div>'); area.append(fb);
  let done = false;
  opts.forEach((o, i) => {
    const b = h(`<button class="choice"><div class="frame"><img alt=""></div><div class="cap">Option ${'ABC'[i]}</div></button>`);
    setImg($('img', b), o.file);
    b.onclick = () => {
      if (done) { openLightbox(o); return; }
      done = true;
      const ok = o === e;
      g.querySelectorAll('.choice').forEach((x, j) => { const oo = opts[j]; $('.cap', x).textContent = fullLabel(oo); if (oo === e) x.classList.add('right'); else if (x === b) x.classList.add('wrong'); });
      ok ? ses.ok++ : (ses.bad++, ses.wrong.push(e.file));
      const s = SRS[e.file] || { box: 0 }; s.box = ok ? Math.min(4, s.box + 1) : 0; SRS[e.file] = s; store.set('srs', SRS);
      fb.append(h(`<div class="fb ${ok ? 'ok' : 'ko'}">${ok ? '✓ Correct!' : '✗ No — the correct one is in green'}</div>`));
      const n = h('<div class="row" style="margin-top:12px"><button class="btn">Next →</button><span class="muted" style="font-size:13px">Tap an image to enlarge it.</span></div>');
      $('button', n).onclick = nextQ; fb.append(n);
    };
    g.append(b);
  });
}
function trGuess(area, pool) {
  const e = pick(pool);
  const posOpts = shuffle([e.pos, ...shuffle(POS.filter(x => x !== e.pos && BY[x])).slice(0, 2)]);
  const st = allStacks(); const si = st.indexOf(e.stack);
  const stackOpts = [e.stack, ...st.filter(s => s !== e.stack).sort((a, b) => Math.abs(st.indexOf(a) - si) - Math.abs(st.indexOf(b) - si)).slice(0, 2)].sort((a, b) => b - a);
  const p2 = (BY[e.pos][e.stack] || []).filter(x => spotKey(x) !== spotKey(e));
  const p3 = p2.length >= 2 ? p2 : RINDEX.filter(x => x.pos === e.pos && spotKey(x) !== spotKey(e));
  const spotOpts = shuffle([spotLabel(e), ...[...new Set(shuffle(p3.slice()).map(spotLabel))].filter(l => l !== spotLabel(e)).slice(0, 2)]);
  const ans = {};
  area.append(h(`<p class="muted" style="margin:0 0 10px">Look at the range (the spot info on the right is hidden) and name the position, stack and situation.</p>
    <div class="frame" id="gframe"><img id="gimg" alt=""><div class="cover" id="gcover">?</div></div>
    <div class="qgroup"><h3>Position</h3><div class="chips" id="q-pos"></div></div>
    <div class="qgroup"><h3>Stack</h3><div class="chips" id="q-stack"></div></div>
    <div class="qgroup"><h3>Situation</h3><div class="chips" id="q-spot"></div></div>
    <div class="row" style="margin-top:16px"><button class="btn" id="check" disabled>Check</button><button class="btn" id="nq" style="display:none">Next →</button></div>
    <div id="res"></div>`));
  setImg($('#gimg'), e.file);
  let done = false;
  const grp = (id, opts, lab, k) => { const c = $('#' + id); opts.forEach(o => { const b = h(`<button class="opt">${esc(lab(o))}</button>`); b._v = o;
    b.onclick = () => { if (done) return; ans[k] = o; c.querySelectorAll('.opt').forEach(x => x.classList.toggle('on', x === b)); $('#check').disabled = !(ans.pos && ans.stack && ans.spot); }; c.append(b); }); };
  grp('q-pos', posOpts, x => POS_LABEL[x], 'pos'); grp('q-stack', stackOpts, x => x + 'bb', 'stack'); grp('q-spot', spotOpts, x => x, 'spot');
  $('#check').onclick = () => {
    done = true; const right = { pos: e.pos, stack: e.stack, spot: spotLabel(e) }; let hits = 0;
    [['q-pos', 'pos'], ['q-stack', 'stack'], ['q-spot', 'spot']].forEach(([id, k]) => { $('#' + id).querySelectorAll('.opt').forEach(b => { b.classList.remove('on'); if (b._v === right[k]) b.classList.add('right'); else if (b._v === ans[k]) b.classList.add('wrong'); }); if (ans[k] === right[k]) hits++; });
    const ok = hits === 3; ok ? ses.ok++ : (ses.bad++, ses.wrong.push(e.file));
    $('#gcover').remove(); $('#gimg').onclick = () => openLightbox(e);
    $('#res').append(h(`<div class="fb ${ok ? 'ok' : 'ko'}">${ok ? '✓ Correct!' : `✗ ${hits}/3 — it was ${esc(fullLabel(e))}`}</div>`));
    $('#check').style.display = 'none'; $('#nq').style.display = '';
  };
  $('#nq').onclick = nextQ;
}
function trFlash(area, pool) {
  const e = weightedPick(pool); const box = (SRS[e.file] || { box: -1 }).box;
  area.append(h(`<p class="muted" style="margin:0">Picture the range before you look: what do you open, call, fold?</p>
    <div class="prompt">You are ${esc(POS_LABEL[e.pos])} with ${e.stack}bb<br>${esc(spotLabel(e))}</div>${LEGEND}
    <p class="muted" style="font-size:13px">${box < 0 ? 'New' : 'Level ' + box + ' of 4'}</p>
    <button class="btn" id="reveal">Show range</button>
    <div id="ans" style="display:none;margin-top:14px"><div class="frame"><img id="fimg" alt=""></div>
      <p style="font-weight:700;margin:14px 0 8px">How did you do?</p>
      <div class="row"><button class="btn bad" data-g="0">Wrong</button><button class="btn mid" data-g="1">So-so</button><button class="btn" data-g="2">Right</button></div></div>`));
  $('#reveal').onclick = () => { $('#reveal').style.display = 'none'; $('#ans').style.display = ''; setImg($('#fimg'), e.file); };
  $('#fimg').onclick = () => openLightbox(e);
  area.querySelectorAll('[data-g]').forEach(b => b.onclick = () => {
    const g = Number(b.dataset.g); const s = SRS[e.file] || { box: 0 };
    s.box = g === 0 ? 0 : g === 1 ? Math.max(0, s.box) : Math.min(4, s.box + 1); SRS[e.file] = s; store.set('srs', SRS);
    if (g === 2) ses.ok++; else if (g === 1) ses.mid++; else { ses.bad++; ses.wrong.push(e.file); }
    nextQ();
  });
}


// ================= LIVE TRAINER (v1.8.0) =================
// Play preflop hands at an 8-max table. Frequencies come from rangedata.json (measured from the GTO Wizard charts, MTT chipEV).
const LCOL = { allin: '#7A1C1C', raise: '#E59A94', call: '#6FAE68', check: '#6FAE68', fold: '#5B8AA6' };
const LV = Object.assign({ hands: 'all', auto: false }, store.get('lv', {}));
// ================= v1.29.0 (COLA 38): hands to practise (13x13 picker in the Live trainer) =================
// LV.sel = list of hand names to deal ('AA', 'AKs', '72o'); null = all 169. Ranges that cannot deal any of them are skipped.
const trSelSet = () => (LV.sel && RD) ? new Set(LV.sel) : null;
function trHasHand(r, sel) { if (!sel) return true; return !!r && r.h.some((x, k) => x.length > 1 && x[0] > 0 && sel.has(RD.hands[k])); }
const TRR = 'AKQJT98765432', trRk = (c) => TRR.indexOf(c);
const TRPRE = {
  pairs: ['Pairs', hd => hd.length === 2],
  suited: ['Suited', hd => hd[2] === 's'],
  offsuit: ['Offsuit', hd => hd[2] === 'o'],
  broadway: ['Broadways', hd => trRk(hd[0]) <= 4 && trRk(hd[1]) <= 4],
  ax: ['Ax', hd => hd[0] === 'A' && hd.length === 3],
  kx: ['Kx', hd => hd[0] === 'K' && hd.length === 3],
  sc: ['Suited connectors', hd => hd[2] === 's' && trRk(hd[1]) - trRk(hd[0]) === 1],
  sg: ['Suited gappers', hd => hd[2] === 's' && trRk(hd[1]) - trRk(hd[0]) === 2],
};
// v1.30.0 (COLA 39): one picker for the trainer ('Hands to practise') and the Ranges page ('Hands filter')
// cfg = { title, get(): list|null, set(list|null), help, grid: true/false (13x13 visible), toggle: label of a show/hide grid button, onToggle, onChange }
function handPicker(c, cfg) {
  const all = RD.hands, cur = new Set(cfg.get() || all);
  const save = () => cfg.set(cur.size === all.length ? null : all.filter(hd => cur.has(hd)));
  const combos = () => all.reduce((a, hd) => a + (cur.has(hd) ? combosOf(hd) : 0), 0);
  const box = h(`<div class="trhp${cfg.cls ? ' ' + cfg.cls : ''}"><div class="trhph"><span class="lab">${esc(cfg.title)}</span><span class="trhpn"></span></div>
    <div class="chips trhpq"></div>${cfg.grid ? '<div class="trhg"></div>' : ''}${cfg.help ? `<p class="muted" style="font-size:12px;margin:6px 0 0">${cfg.help}</p>` : ''}</div>`);
  c.append(box);
  const g = $('.trhg', box), q = $('.trhpq', box), n = $('.trhpn', box);
  const paint = () => {
    if (g) [...g.children].forEach((b, k) => b.classList.toggle('on', cur.has(all[k])));
    n.innerHTML = `<b>${cur.size}</b> of 169 hands · ${combos()} of 1326 combos`;
    q.querySelectorAll('.chip[data-g]').forEach(b => { const f = TRPRE[b.dataset.g][1]; b.classList.toggle('on', all.filter(f).every(hd => cur.has(hd))); });
  };
  const done = () => { save(); paint(); cfg.onChange(); };
  const qb = (lab, fn, key) => { const b = h(`<button class="chip small">${esc(lab)}</button>`); if (key) b.dataset.g = key; b.onclick = () => { fn(); done(); }; q.append(b); };
  qb('All', () => all.forEach(hd => cur.add(hd)));
  qb('None', () => cur.clear());
  qb('Invert', () => all.forEach(hd => cur.has(hd) ? cur.delete(hd) : cur.add(hd)));
  Object.entries(TRPRE).forEach(([key, [lab, f]]) => qb(lab, () => { const hs = all.filter(f); if (cur.size === all.length) { cur.clear(); hs.forEach(hd => cur.add(hd)); return; }   // from 'all': only this group
    const on = hs.every(hd => cur.has(hd)); hs.forEach(hd => on ? cur.delete(hd) : cur.add(hd)); }, key));
  if (cfg.toggle) { const t = h(`<button class="chip small trhtg${cfg.grid ? ' on' : ''}">${cfg.grid ? '▴ Hide grid' : '▦ ' + esc(cfg.toggle)}</button>`); t.onclick = cfg.onToggle; q.append(t); }
  if (g) {
    all.forEach((hd, k) => { const b = h(`<button class="trhc${hd.length === 2 ? ' pr' : hd[2] === 's' ? ' su' : ''}" data-k="${k}">${hd}</button>`); g.append(b); });
    // drag to paint: the first cell decides add or remove
    let mode = null, touched = false;
    const hit = (ev) => { const el = document.elementFromPoint(ev.clientX, ev.clientY); return el && el.closest && el.closest('.trhc'); };
    const apply = (b) => { if (!b || mode == null || !g.contains(b)) return; const hd = all[+b.dataset.k]; if (mode) cur.add(hd); else cur.delete(hd); b.classList.toggle('on', mode); touched = true; };
    g.addEventListener('pointerdown', (ev) => { const b = hit(ev); if (!b) return; ev.preventDefault(); mode = !cur.has(all[+b.dataset.k]); apply(b); try { g.setPointerCapture(ev.pointerId); } catch (e) {} });
    g.addEventListener('pointermove', (ev) => { if (mode != null) apply(hit(ev)); });
    const end = () => { if (mode == null) return; mode = null; if (touched) { touched = false; done(); } };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    g.addEventListener('click', (ev) => ev.preventDefault());
  }
  paint();
  return box;
}
function trHandPicker(c) {
  handPicker(c, { title: 'Hands to practise', grid: true, get: () => LV.sel, set: (v) => { LV.sel = v; store.set('lv', LV); }, onChange: () => rerender(),
    help: 'Tap or drag over the grid to add / remove hands. A group button adds the whole group (tap again to remove it). Only the marked hands are dealt; spots where none of them can arrive are skipped.' });
  if (LV.sel && !LV.sel.length) c.append(h('<p class="fb ko" style="margin-top:8px">Pick at least one hand to start.</p>'));
}
// ---- Ranges > Hands filter: hands outside the filter are dimmed in every 13x13 grid of the page (RS.hf = list | null)
const rhfSet = () => (RS.hf && RD) ? new Set(RS.hf) : null;
function hfMark(g, set) {
  g.classList.toggle('hfon', !!set);
  [...g.children].forEach((c, k) => { if (c.classList.contains('mc')) c.classList.toggle('hfo', !!set && !set.has(RD.hands[k])); });
}
function rhfBar(m) {
  if (!RD) return;
  const wrap = h('<div class="card rhfbar"></div>'); m.append(wrap);
  const was = !!rhfSet();
  handPicker(wrap, { title: 'Hands filter', cls: 'rhf', grid: !!RS.hfg, toggle: 'Grid', get: () => RS.hf, set: (v) => { RS.hf = v; store.set('rs', RS); },
    onToggle: () => { RS.hfg = !RS.hfg; store.set('rs', RS); rerender(); },
    onChange: () => { const s = rhfSet(); if (!!s !== was) return rerender(); document.querySelectorAll('.mgrid.rhfg').forEach(g => hfMark(g, s)); } });
  const note = RS.mode === 'study' ? 'Applies to the Value / Bluff map below the screenshot.' : RS.mode === 'duo' && RS.view === 'slider' ? 'The slider shows screenshots: use Side by side or One above the other to see the filter.' : '';
  if (note && rhfSet()) wrap.append(h(`<p class="muted" style="font-size:12px;margin:6px 0 0">${note}</p>`));
}

const LST = Object.assign({ streak: 0, top: 0 }, store.get('lst', {}));
// v1.17.0: live trainer progress stored PER DAY (LST.days['2026-12-05'] = {n,best,mix,err,pos,sit}); stats = sum of the days in the period filter.
// Progress from before v1.17 had no dates: it is kept as one block LST.old (label 'Before <date>'), which can only be deleted as a whole.
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monLabel = ym => ym === 'old' ? 'Before ' + (LST.old && LST.old.before ? new Date(LST.old.before + 'T12:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'v1.17') : MON3[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4);
if (!LST.days) {
  LST.days = {};
  if (LST.n) LST.old = { before: dayKey(), n: LST.n, best: LST.best, mix: LST.mix, err: LST.err, pos: LST.pos, sit: LST.sit };
  delete LST.n; delete LST.best; delete LST.mix; delete LST.err; delete LST.pos; delete LST.sit;
  store.set('lst', LST);
}
// sessions history: date-stamped since v1.0 (x.d ISO); older than v1.17 also falls in 'old' only if no date
const hMon = x => x.d ? x.d.slice(0, 7) : 'old';
function lstMonths() {   // months with live-trainer days or sessions, newest first (+ 'old' block last)
  const s = new Set(Object.keys(LST.days).map(d => d.slice(0, 7)));
  store.get('hist', []).forEach(x => s.add(hMon(x)));
  const a = [...s].filter(x => x !== 'old').sort().reverse();
  if (LST.old || s.has('old')) a.push('old');
  return a;
}
const lstInPer = ym => !LV.per || !LV.per.length || LV.per.includes(ym);
function lstAgg() {   // sum of the days inside the period filter
  const t = { n: 0, best: 0, mix: 0, err: 0, pos: {}, sit: {} };
  const add = d => { ['n', 'best', 'mix', 'err'].forEach(k => t[k] += d[k] || 0);
    ['pos', 'sit'].forEach(g => { for (const k in d[g] || {}) { const v = t[g][k] || (t[g][k] = { n: 0, ok: 0 }); v.n += d[g][k].n; v.ok += d[g][k].ok; } }); };
  for (const dk in LST.days) if (lstInPer(dk.slice(0, 7))) add(LST.days[dk]);
  if (LST.old && lstInPer('old')) add(LST.old);
  return t;
}
function trainerReset(months) {   // months = ['2026-11', 'old', ...] or 'all'
  const all = months === 'all';
  if (all) { LST.days = {}; delete LST.old; LST.streak = 0; LST.top = 0; for (const k in SRS) delete SRS[k]; store.set('srs', SRS); store.set('hist', []); }
  else {
    for (const dk in LST.days) if (months.includes(dk.slice(0, 7))) delete LST.days[dk];
    if (months.includes('old')) delete LST.old;
    store.set('hist', store.get('hist', []).filter(x => !months.includes(hMon(x))));
  }
  if (LV.per) LV.per = LV.per.filter(x => lstMonths().includes(x)); store.set('lv', LV);
  store.set('lst', LST);
}
function trainerResetModal() {
  const ms = lstMonths();
  openModal('Reset trainer progress', body => {
    const sel = new Set();
    const cnt = ym => { let n = 0; if (ym === 'old') n = (LST.old && LST.old.n) || 0; else for (const dk in LST.days) if (dk.slice(0, 7) === ym) n += LST.days[dk].n; const s = store.get('hist', []).filter(x => hMon(x) === ym).length; return `${n} live hands · ${s} sessions`; };
    body.append(h('<p class="muted">Pick the months to delete (live trainer hands + finished sessions of those months). Mastery boxes of the ranges are only cleared with <b>All time</b>.</p>'));
    if (!ms.length) body.append(h('<p>No progress saved yet.</p>'));
    const list = h('<div class="rlist"></div>'); body.append(list);
    ms.forEach(ym => { const r = h(`<label class="rchk"><input type="checkbox"> <b>${esc(monLabel(ym))}</b> <span class="muted">· ${cnt(ym)}</span></label>`); $('input', r).onchange = ev => { ev.target.checked ? sel.add(ym) : sel.delete(ym); }; list.append(r); });
    const row = h('<div class="row" style="margin-top:12px"></div>'); body.append(row);
    const b1 = h('<button class="btn">Delete selected months</button>'), b2 = h('<button class="btn ghost">All time (delete everything)</button>');
    b1.onclick = () => { if (!sel.size) return alert('Pick at least one month.'); if (confirm('Delete trainer progress of: ' + [...sel].map(monLabel).join(', ') + '?')) { trainerReset([...sel]); closeModal(); rerender(); } };
    b2.onclick = () => { if (confirm('Delete ALL trainer progress (live stats, sessions, mastery of every range)? This cannot be undone.')) { trainerReset('all'); closeModal(); rerender(); } };
    row.append(b1, b2);
  });
}
function periodRow(c) {   // 'Period' chips: All time + each month with data (multi-select)
  const ms = lstMonths(); if (!ms.length) return;
  if (!LV.per) LV.per = [];
  const r = chipRow(['all', ...ms], LV.per.length ? LV.per : 'all', k => k === 'all' ? 'All time' : monLabel(k), k => {
    if (k === 'all') LV.per = []; else { const i = LV.per.indexOf(k); i >= 0 ? LV.per.splice(i, 1) : LV.per.push(k); }
    store.set('lv', LV); rerender(); });
  r.prepend(h('<span class="lab">Period</span>')); r.querySelectorAll('.chip').forEach(x => x.classList.add('small')); r.style.marginTop = '6px';
  c.append(r);
}
let LIVEKEY = null;
document.addEventListener('keydown', ev => { if (LIVEKEY && !ev.metaKey && !ev.ctrlKey) LIVEKEY(ev); });
const rdOf = (e) => RDF[e.file] || null;
function findEntry(pos, stack, type, vs) { return RINDEX.find(x => x.pos === pos && x.stack === stack && x.type === type && (vs == null || x.vs === vs)); }
function sizeOf(pos, stack, type, vs, dflt) { const x = findEntry(pos, stack, type, vs); const r = x && rdOf(x); return (r && r.raise_to) || dflt; }
function actLabel(a, e, r) {
  if (a === 'fold') return 'Fold';
  if (a === 'check') return 'Check';
  if (a === 'allin') return 'All-in ' + e.stack;
  if (a === 'raise') return 'Raise ' + (r.raise_to || '');
  if (a === 'call') return (e.type === 'rfi') ? 'Limp' : (e.type === 'vslimp') ? 'Limp behind' : 'Call';
  return a;
}
// Previous action at the table for this spot -> {seat: {txt, amt, folded}}
function tableState(e) {
  const S = {}, st = e.stack, hero = e.pos, hi = POS.indexOf(hero);
  POS.forEach(p => S[p] = { txt: '', amt: p === 'sb' ? 0.5 : p === 'bb' ? 1 : 0, folded: false, wait: false });
  const fold = (p) => { if (p !== hero) { S[p].folded = true; S[p].txt = 'Fold'; } };
  const vs = (e.vs || '').split('-');
  const heroFirst = ['vs3bet', 'vsallin', 'limp-vsraise', 'limp-vsallin'].includes(e.type);
  if (heroFirst) {
    const x = vs[0];
    POS.forEach(p => { if (p !== hero && p !== x) fold(p); });
    if (e.type === 'vs3bet' || e.type === 'vsallin') {
      const open = sizeOf(hero, st, 'rfi', null, 2.2); S[hero].amt = open; S[hero].txt = 'Raise ' + open;
      if (e.type === 'vs3bet') { const tb = sizeOf(x, st, 'vsrfi', hero, Math.round(open * 3.5 * 10) / 10); S[x].amt = tb; S[x].txt = 'Raise ' + tb; }
      else { S[x].amt = st; S[x].txt = 'All-in ' + st; }
    } else {
      S[hero].amt = 1; S[hero].txt = 'Limp';
      if (e.type === 'limp-vsraise') { const rr = sizeOf(x, st, 'vslimp', hero, 3); S[x].amt = rr; S[x].txt = 'Raise ' + rr; }
      else { S[x].amt = st; S[x].txt = 'All-in ' + st; }
    }
  } else {
    POS.forEach((p, i) => { if (i < hi) fold(p); else if (i > hi) S[p].wait = true; });
    if (e.type === 'vsrfi') { const x = vs[0]; const o = sizeOf(x, st, 'rfi', null, 2.2); S[x].folded = false; S[x].amt = o; S[x].txt = 'Raise ' + o; }
    if (e.type === 'vsopenjam') { const x = vs[0]; S[x].folded = false; S[x].amt = st; S[x].txt = 'All-in ' + st; }
    if (e.type === 'vslimp') vs.forEach(x => { if (S[x]) { S[x].folded = false; S[x].amt = 1; S[x].txt = 'Limp'; } });
    if (e.type === 'vslimp-allin') { const [a, b] = vs; if (S[a]) { S[a].folded = false; S[a].amt = 1; S[a].txt = 'Limp'; } if (S[b]) { S[b].folded = false; S[b].wait = false; S[b].amt = st; S[b].txt = 'All-in ' + st; } }
  }
  const pot = Math.round((1 + POS.reduce((a, p) => a + S[p].amt, 0)) * 10) / 10;   // 1bb = big-blind ante
  return { S, pot };
}
function dealCards(hand) {
  const su = shuffle(['♠', '♥', '♦', '♣']);
  const r1 = hand[0], r2 = hand[1];
  if (hand.length === 2) return [r1 + su[0], r2 + su[1]];
  if (hand[2] === 's') return [r1 + su[0], r2 + su[0]];
  return [r1 + su[0], r2 + su[1]];
}
const combosOf = (hd) => hd.length === 2 ? 6 : hd[2] === 's' ? 4 : 12;
function trickySet(r) {
  const best = r.h.map(x => x.length > 1 ? x.slice(1).indexOf(Math.max(...x.slice(1))) : -1);
  const t = new Set();
  r.h.forEach((x, k) => {
    if (x.length < 2) return;
    if (Math.max(...x.slice(1)) < 85) { t.add(k); return; }
    const i = Math.floor(k / 13), j = k % 13;
    [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]].forEach(([a, b]) => { if (a >= 0 && a < 13 && b >= 0 && b < 13) { const n = a * 13 + b; if (best[n] >= 0 && best[n] !== best[k]) t.add(k); } });
  });
  return t;
}
// v1.19.0: 'Drill this leak' -> the hands you got wrong come up more often (60% of the deals, when they reach the spot)
function pickFocus(r, list) {
  const sel = trSelSet();
  const ks = list.map(hd => RD.hands.indexOf(hd)).filter(k => k >= 0 && r.h[k] && r.h[k].length > 1 && r.h[k][0] > 0 && (!sel || sel.has(RD.hands[k])));
  return ks.length ? pick(ks) : null;
}
function pickHand(r) {
  const sel = trSelSet();   // v1.29.0: only the hands picked in the trainer (null = all)
  const ok = (x, k) => x.length > 1 && x[0] > 0 && (!sel || sel.has(RD.hands[k]));
  let tr = LV.hands === 'tricky' ? trickySet(r) : null;
  if (tr && sel && !r.h.some((x, k) => ok(x, k) && tr.has(k))) tr = null;   // none of the picked hands is tricky here: use all the picked ones
  const cand = [];
  r.h.forEach((x, k) => { if (ok(x, k) && (!tr || !tr.size || tr.has(k))) cand.push([k, x[0] * combosOf(RD.hands[k])]); });
  if (!cand.length) return sel ? null : 0;
  let t = cand.reduce((a, c) => a + c[1], 0), q = Math.random() * t;
  for (const [k, w] of cand) { q -= w; if (q <= 0) return k; }
  return cand[cand.length - 1][0];
}
function freqBar(r, x, e) {
  const seg = r.acts.map((a, i) => x[i + 1] > 0 ? `<div style="flex:${x[i + 1]};background:${LCOL[a]}" title="${esc(actLabel(a, e, r))}"><span>${x[i + 1] >= 9 ? x[i + 1] + '%' : ''}</span></div>` : '').join('');
  const leg = r.acts.map((a, i) => `<span class="fli"><i style="background:${LCOL[a]}"></i>${esc(actLabel(a, e, r))} <b>${x[i + 1]}%</b></span>`).join('');
  return `<div class="fbar">${seg}</div><div class="flegend">${leg}</div>`;
}
function miniGrid(r, k0, opts = {}) {
  const g = h('<div class="mgrid"></div>');
  const S = vbSpot(r);   // v1.24.0 (COLA 36): spots with why.json can paint value / bluff colours
  r.h.forEach((x, k) => {
    const c = h(`<div class="mc${k === k0 ? ' me' : ''}${x[0] > 0 ? '' : ' out'}"><span>${RD.hands[k]}</span></div>`);
    g.append(c);
  });
  g._paint = () => {
    const on = !!(S && VB.v), cells = g.children, seen = new Set();
    r.h.forEach((x, k) => {
      const c = cells[k]; if (!c) return;
      const old = c.querySelector('.fl'); if (old) old.remove();
      c.classList.remove('trap', 'lt'); c.removeAttribute('title');
      if (!(x.length > 1 && x[0] > 0)) return;
      let acc = 0; const st = [], parts = on ? vbParts(r, S, k) : null;
      if (parts) {
        let tp = 0, tot = 0;
        parts.forEach(([cat, v]) => { st.push(`${VBC[cat]} ${acc}% ${acc + v}%`); acc += v; tot += v; if (cat === 'T') tp += v; seen.add(cat); });
        if (tot > 0 && tp / tot >= 0.25) c.classList.add('trap');
        const dom = parts[0][0];   // the label sits on the left part
        if (vbLight(dom)) c.classList.add('lt');
        c.title = `${RD.hands[k]}: ` + parts.map(([cat, v]) => `${vbLab(cat, r.type)} ${v}%`).join(' · ');
      } else r.acts.forEach((a, i) => { const v = x[i + 1]; if (v > 0) { st.push(`${LCOL[a]} ${acc}% ${acc + v}%`); acc += v; } });
      c.prepend(h(`<div class="fl" style="height:${Math.max(6, x[0])}%;background:linear-gradient(90deg, ${st.join(', ')})"></div>`));
    });
    g._seen = seen; g.classList.toggle('vbon', on);
    if (g._bar) g._bar._sync();
  };
  g._paint();
  if (opts.rhf) { g.classList.add('rhfg'); hfMark(g, rhfSet()); }   // v1.30.0: Ranges > Hands filter
  if (S) { g.classList.add('vbable'); if (!opts.nobar) queueMicrotask(() => vbBar(g, r)); }
  return g;
}
// ================= v1.24.0 (COLA 36): 'Value / Bluff colors' — the 13x13 grid painted by the role of each part of the hand (why.json) =================
// Roles per part: raise (3-bet / 4-bet / open) value or bluff (steal in RFI), jam value or bluff, call (trap = call with a monster: dashed border),
// vs open-jam / vs all-in: call ahead of his range (eq >= 50%) or call priced in (eq < 50% but above the price), fold. Mixed hands are painted by parts.
const VB = { v: !!store.get('vbcol2', true) };   // v1.24.1: ON by default (new key, so everybody starts with it on)
const VBC = { RV: '#F2A7C3', RB: '#FFD600', JV: '#7B1630', JB: '#0A0A0A', C: '#43A047', T: '#43A047', L: '#8BC34A', CA: '#1B5E20', CP: '#7CB342', F: '#4F7A99' };
// v1.26.0: the 4 aggressive colours can be chosen in Settings (store 'vbpal'); light colours get a dark hand label
const VBDEF = { JV: '#7B1630', JB: '#0A0A0A', RV: '#F2A7C3', RB: '#FFD600' };
const VBPAL = ['#7B1630', '#C62828', '#8E24AA', '#4A148C', '#0A0A0A', '#37474F', '#F2A7C3', '#F48FB1', '#FFD600', '#FB8C00', '#FFF176', '#00ACC1', '#1E88E5', '#5D4037', '#FFFFFF', '#E0E0E0'];
function vbLum(hex) { const n = parseInt(String(hex).slice(1), 16); if (isNaN(n)) return 0; const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
const vbLight = (cat) => vbLum(VBC[cat]) > 0.3;
const vbIcon = () => `background:linear-gradient(90deg, ${VBC.JV} 0 25%, ${VBC.JB} 25% 50%, ${VBC.RV} 50% 75%, ${VBC.RB} 75%)`;
function vbApplyPal() { const P = store.get('vbpal', {}) || {}; Object.keys(VBDEF).forEach(k => { VBC[k] = /^#[0-9a-fA-F]{6}$/.test(P[k] || '') ? P[k] : VBDEF[k]; }); }
queueMicrotask(() => vbApplyPal());   // after VBDEF exists
const VBORD = ['RV', 'RB', 'JV', 'JB', 'CA', 'CP', 'C', 'T', 'L', 'F'];
const VBTYPES = ['vsrfi', 'vs3bet', 'rfi', 'vsopenjam', 'vsallin', 'vslimp', 'limp-vsraise', 'limp-vsallin'];   // v1.25.0: + limp charts (why.json 'vbonly' rows)
const LIMPT = (t) => t === 'vslimp' || t === 'limp-vsraise' || t === 'limp-vsallin';
const vbJC = (t) => isJC(t) || t === 'limp-vsallin';   // call or fold vs an all-in
const vbSpot = (r) => (r && WHY && VBTYPES.includes(r.type) && WHY[r.file] && WHY[r.file].h) ? WHY[r.file] : null;
function vbLab(cat, type) {
  const rz = type === 'rfi' ? 'Open' : (type === 'vsrfi' || type === 'limp-vsraise') ? '3-bet' : type === 'vslimp' ? 'Iso-raise' : '4-bet';
  if (type === 'rfi') return { RV: 'Open for value', RB: 'Open to steal', JV: 'Jam for value', JB: 'Jam to steal', L: 'Limp', C: 'Limp', T: 'Limp', F: 'Fold' }[cat] || cat;
  if (vbJC(type)) return { CA: 'Call — ahead of his range', CP: 'Call — priced in', F: 'Fold', C: 'Call', T: 'Call' }[cat] || cat;
  return { RV: `${rz} value`, RB: `${rz} bluff`, JV: 'Jam value', JB: 'Jam bluff', C: type === 'vslimp' ? 'Check / limp behind' : 'Call', T: 'Trap (call with a monster)', F: 'Fold' }[cat] || cat;
}
function vbCat(type, a, x) {   // role of one part (action a) of a hand; x = why.json row
  const eq = x[0];
  if (a === 'fold') return 'F';
  if (a === 'call' || a === 'check') { if (vbJC(type)) return eq != null && eq >= 50 ? 'CA' : 'CP'; if (type === 'rfi') return 'L'; return type !== 'vslimp' && eq != null && eq >= 60 ? 'T' : 'C'; }
  if (a === 'raise') return eq != null && eq >= 50 ? 'RV' : 'RB';
  if (a === 'allin') {
    if (vbJC(type)) return eq != null && eq >= 50 ? 'CA' : 'CP';
    const ej = x[5] != null ? x[5] : eq;
    return (ej != null && ej >= 50) || (type !== 'rfi' && !LIMPT(type) && eq != null && eq >= 50) ? 'JV' : 'JB';
  }
  return 'F';
}
function vbRole(type, a, role) {   // the hand's own role (why.json) for its main action — same rule, without rounding doubts
  if (role === 'F') return 'F';
  if (role === 'T') return 'T';
  if (role === 'V') return a === 'raise' ? 'RV' : a === 'allin' ? (vbJC(type) ? 'CA' : 'JV') : vbJC(type) ? 'CA' : null;
  if (role === 'B' || role === 'S') return a === 'raise' ? 'RB' : a === 'allin' ? 'JB' : null;
  if (role === 'C') return vbJC(type) ? 'CP' : type === 'rfi' ? 'L' : 'C';
  return null;
}
function vbParts(r, S, k) {   // [[cat, %], ...] in chart order (several parts = mixed hand)
  const x = r.h[k], w = S.h[RD.hands[k]];
  if (!w) return null;
  let bi = 0; r.acts.forEach((a, i) => { if (x[i + 1] > x[bi + 1]) bi = i; });
  const out = [];
  r.acts.forEach((a, i) => {
    const v = x[i + 1]; if (!(v > 0)) return;
    const cat = (i === bi && w[8] !== 'M' && vbRole(r.type, a, w[8])) || vbCat(r.type, a, w);
    const last = out[out.length - 1];
    if (last && last[0] === cat) last[1] += v; else out.push([cat, v]);
  });
  return out;
}
function vbBar(g, r) {
  if (g._bar || !g.parentNode) return;
  const bar = h(`<div class="vbbar"><button class="mini vbtog" type="button"><i class="vbic" style="${vbIcon()}"></i><span class="vbtx">Value / Bluff colors</span></button><div class="vbleg"></div></div>`);
  const b = $('.vbtog', bar), lg = $('.vbleg', bar);
  b.onclick = (ev) => { ev.stopPropagation(); setVB(!VB.v); };
  bar._sync = () => {
    $('.vbtx', b).textContent = VB.v ? 'Value / Bluff colors: ON' : 'Value / Bluff colors: OFF'; b.classList.toggle('on', VB.v); b.setAttribute('aria-pressed', VB.v ? 'true' : 'false');
    b.title = VB.v ? 'Back to the chart colours (Fold / Call / Raise / Jam)' : 'Paint each hand by why it is played: value, bluff, call, trap, fold';
    if (!VB.v) { lg.innerHTML = ''; lg.style.display = 'none'; return; }
    const seen = g._seen || new Set(), cats = VBORD.filter(c => seen.has(c));
    lg.style.display = '';
    lg.innerHTML = cats.map(c => c === 'T' ? `<span class="vbli"><i class="vbsw trapsw" style="background:${VBC.T}"></i>${esc(vbLab('T', r.type))}</span>` : `<span class="vbli"><i class="vbsw" style="background:${VBC[c]}"></i>${esc(vbLab(c, r.type))}</span>`).join('')
      + `<span class="vbli vbnote">Split square = mixed hand, painted by parts${vbJC(r.type) ? ' · ahead = 50%+ equity vs his range' : ''}</span>`;
  };
  g._bar = bar; g.parentNode.insertBefore(bar, g); bar._sync();
}
function setVB(v) {
  VB.v = !!v; store.set('vbcol2', VB.v);
  document.querySelectorAll('.mgrid.vbable').forEach(g => g._paint && g._paint());
  document.querySelectorAll('.vbtiletog').forEach(vbTileSync);
  if (document.querySelector('#main .tile') || document.querySelector('#main .mx')) rerender();   // v1.25.0: Ranges 'By stack' / 'By position' tiles · v1.28.0: 'Multiple'
}
// v1.25.0: legend for a set of grids (tiles) + toggle used above the tiles
function vbLegendHTML(cats, type) {
  return VBORD.filter(c => cats.has(c)).map(c => `<span class="vbli"><i class="vbsw${c === 'T' ? ' trapsw' : ''}" style="background:${VBC[c]}"></i>${esc(vbLab(c, type))}</span>`).join('');
}
function vbTileSync(b) { $('.vbtx', b).textContent = VB.v ? 'Value / Bluff colors: ON' : 'Value / Bluff colors: OFF'; b.classList.toggle('on', VB.v); b.setAttribute('aria-pressed', VB.v ? 'true' : 'false'); }
function vbTileBar(entries) {
  const withVB = entries.filter(e => vbSpot(RDF[e.file]));
  if (!withVB.length) return null;
  const bar = h(`<div class="vbbar vbtiles"><button class="mini vbtog vbtiletog" type="button"><i class="vbic" style="${vbIcon()}"></i><span class="vbtx"></span></button><div class="vbleg"></div></div>`);
  const b = $('.vbtiletog', bar); vbTileSync(b); b.onclick = () => setVB(!VB.v);
  if (VB.v) {
    const cats = new Set(); let type = null;
    withVB.forEach(e => { const r = RDF[e.file], S = vbSpot(r); type = type || r.type; r.h.forEach((x, k) => { if (x.length > 1 && x[0] > 0) (vbParts(r, S, k) || []).forEach(([c]) => cats.add(c)); }); });
    const same = withVB.every(e => RDF[e.file].type === type);
    $('.vbleg', bar).innerHTML = (same ? vbLegendHTML(cats, type) : vbLegendHTML(cats, 'vsrfi')) + '<span class="vbli vbnote">Each square = one range painted by role · split square = mixed hand · watch how value and bluffs move as the stack changes</span>';
  } else $('.vbleg', bar).style.display = 'none';
  return bar;
}
function tableHTML(e, ts, cards) {   // v1.16.0: seats outside the felt, each action in front of its seat (like a poker room)
  const hi = POS.indexOf(e.pos), n = POS.length;
  let seats = '', bets = '';
  POS.forEach((p, i) => {
    const rel = (i - hi + n) % n;                 // 0 = hero (bottom centre), clockwise
    const ang = Math.PI / 2 + rel * 2 * Math.PI / n, cx = Math.cos(ang), cy = Math.sin(ang);
    const x = 50 + 45 * cx, y = 50 + 42 * cy;     // seat on the rail
    const bx = 50 + 27 * cx, by = 50 + 25 * cy;   // bet / action in front of the seat, on the felt
    const s = ts.S[p];
    const cls = p === e.pos ? 'hero' : s.folded ? 'fold' : s.wait ? 'wait' : 'act';
    seats += `<div class="lseat ${cls}" style="left:${x}%;top:${y}%"><div class="nm">${POS_LABEL[p]}${p === e.pos ? ' <small>you</small>' : ''}</div><div class="sk">${e.stack}bb</div></div>`;
    if (p === 'btn') bets += `<div class="dbtn ldb" style="left:${50 + 36 * Math.cos(ang + 0.32)}%;top:${50 + 34 * Math.sin(ang + 0.32)}%">D</div>`;
    let lab = '', amt = s.amt > 0 ? s.amt : 0, k = 'bet';
    if (s.folded) { lab = 'Fold'; amt = 0; k = 'fold'; }
    else if (s.txt) { lab = s.txt.replace(/\s+[\d.]+$/, ''); if (/^All-in/.test(s.txt)) k = 'allin'; }
    else if (amt) lab = p === 'sb' ? 'SB' : p === 'bb' ? 'BB' : '';
    if (lab || amt) bets += `<div class="lbet ${k}${p === e.pos ? ' me' : ''}" style="left:${bx}%;top:${by}%">${amt ? '<i class="lchip"></i>' : ''}<b>${esc(lab)}</b>${amt ? ` <span>${amt}bb</span>` : ''}</div>`;
  });
  return `<div class="ltable"><div class="felt"><div class="pot">Pot ${ts.pot}bb</div><div class="hcards">${cardsHTML(cards.join(' '), true)}</div></div>${bets}${seats}</div>`;
}
// ---------- v1.17.0: S.T.A.C.K. spots shown at a table (same look as the live trainer) ----------
// Built from the spot's setup text (Positions, Stacks, Action, Preflop, Flop, Turn, Pot, Board, Hand).
// If a player cannot be placed the table is simpler (only the seats that can be read); without a hero seat no table is drawn.
const SPT_POS = { 'UTG+1': 'utg1', UTG1: 'utg1', UTG: 'utg', EP: 'utg', MP: 'lj', LJ: 'lj', HJ: 'hj', CO: 'co', BTN: 'btn', BU: 'btn', SB: 'sb', BB: 'bb' };
const SPT_RE = /\b(UTG\+1|UTG1|UTG|EP|MP|LJ|HJ|CO|BTN|BU|SB|BB)\b/;
const SPT_RE_G = /\b(UTG\+1|UTG1|UTG|EP|MP|LJ|HJ|CO|BTN|BU|SB|BB)\b/g;
const SPT_VERB = { 'open-jams': ['All-in', 'allin'], 'open-shoves': ['All-in', 'allin'], jams: ['All-in', 'allin'], 're-jams': ['All-in', 'allin'], shoves: ['All-in', 'allin'], jam: ['All-in', 'allin'],
  opens: ['Raise', 'bet'], open: ['Raise', 'bet'], raises: ['Raise', 'bet'], raise: ['Raise', 'bet'], '3-bets': ['3-bet', 'bet'], '3-bet': ['3-bet', 'bet'], '4-bets': ['4-bet', 'bet'], '4-bet': ['4-bet', 'bet'],
  squeezes: ['Squeeze', 'bet'], 'min-raises': ['Raise', 'bet'], 'c-bets': ['Bet', 'bet'], completes: ['Limp', 'bet'], 'limps behind': ['Limp', 'bet'], limps: ['Limp', 'bet'], limp: ['Limp', 'bet'], calls: ['Call', 'bet'], call: ['Call', 'bet'], bets: ['Bet', 'bet'], bet: ['Bet', 'bet'], bluff: ['Bet', 'bet'],
  leads: ['Bet', 'bet'], donks: ['Bet', 'bet'], checks: ['Check', 'check'], check: ['Check', 'check'], folds: ['Fold', 'fold'], fold: ['Fold', 'fold'] };
function sptParse(sp) {
  const S = sp.setup || {}, P = String(S.Positions || '');
  let hero = null; const ply = {};   // pos -> {prof, folded}
  P.replace(/\([^)]*\)/g, x => x.replace(/[·,]/g, '\u0001')).split(/\s*[·,]\s*/).forEach(tok => {
    const prof = ((tok.match(/\(([^)]*)\)/) || [])[1] || '').replace(/\u0001/g, ',');
    const t = tok.replace(/\([^)]*\)/g, ' ');
    const me = /\bYou\b/.test(t);
    let ps = [];
    if (/\bblinds?\b/i.test(t) && !SPT_RE.test(t)) ps = ['sb', 'bb'];
    else { const mm = t.match(SPT_RE); if (mm) ps = [SPT_POS[mm[1]]]; }
    ps.forEach(p => {
      if (me && !hero) { hero = p; return; }
      if (p === hero) return;
      const o = ply[p] || (ply[p] = { prof: '', folded: false });
      if (prof && !/^\d/.test(prof)) o.prof = prof.length > 22 ? prof.slice(0, 20) + '…' : prof;
      if (/\bfolds?\b/.test(t)) o.folded = true;
    });
  });
  if (!hero) return null;
  // EP / MP used together with UTG / LJ: move them to a free seat
  // stacks
  const stk = {}; const ST = String(S.Stacks || '') + ' · ' + P;
  const eff = (String(S.Stacks || '').match(/^\s*([\d.]+)\s*bb\s+effective/i) || [])[1];
  const meS = (ST.match(/\bYou\s+(?:[A-Z+1]+\s+)?([\d.]+)\s*bb/) || [])[1]; if (meS) stk[hero] = +meS;
  let mm; const reS = /\b(UTG\+1|UTG1|UTG|LJ|HJ|CO|BTN|BU|SB|BB)\b[^·,\d]{0,24}?([\d.]+)\s*bb/g;
  while ((mm = reS.exec(ST))) { const p = SPT_POS[mm[1]]; if (p !== hero || !stk[hero]) { if (p !== hero) stk[p] = +mm[2]; } }
  if (!stk[hero] && eff) stk[hero] = +eff;
  Object.keys(ply).forEach(p => { if (!stk[p] && eff) stk[p] = +eff; });
  // actions of the street being decided (preflop text only tells who is still in the hand when the spot is postflop)
  const pre = sp.street === 'Preflop';
  const after = (x) => { x = String(x || ''); const i = x.indexOf('—'); return i >= 0 ? x.slice(i + 1) : x; };
  const cur = pre ? [S.Preflop, S.Action] : [sp.street === 'Flop' ? after(S.Flop) : sp.street === 'Turn' ? after(S.Turn) : '', S.Action];
  const act = {};
  const verbs = Object.keys(SPT_VERB).sort((a, b) => b.length - a.length).map(v => v.replace('+', '\\+')).join('|');
  const CL = new RegExp(`^(?:folds? to (?:the )?)?(.*?)\\b(${verbs})\\b(?:\\s+(?:to|for)?\\s*([\\d.]+)\\s*bb)?`, 'i');
  const scan = (txt, fn) => String(txt || '').replace(/\b(UTG\+1|UTG1|UTG|LJ|HJ|CO|BTN|BU|SB|BB),?\s+who\s+/g, '$1 ').split(/[,;:]|\.(?!\d)|\bthen\b|\bback to you\b/i).forEach(cl => {
    cl = cl.trim(); if (!cl || /^folded to you|^folds to you/i.test(cl)) return;
    if (/checked through/i.test(cl)) { fn([hero, ...Object.keys(ply)], 'checks'); return; }
    const r = cl.match(CL); if (!r) return;
    const who = r[1], ps = [];
    if (/\b(?:both )?blinds\b/i.test(who)) ps.push('sb', 'bb');
    else if (/^\s*(?:both|everyone|all)\s*$/i.test(who)) Object.keys(ply).forEach(p => { if (!ply[p].folded) ps.push(p); }), /everyone|all/i.test(who) && ps.push(hero);
    (who.match(SPT_RE_G) || []).forEach(x => ps.push(SPT_POS[x]));
    if (/\byou\b/i.test(who)) ps.push(hero);
    if (!ps.length && who.trim()) {   // 'Fish limps', 'Opener c-bets', 'BB (passive) raises': the rival with that profile, or the only rival
      const w = who.toLowerCase(), live = Object.keys(ply).filter(p => !ply[p].folded);
      const byProf = live.filter(p => ply[p].prof && w.split(/\W+/).some(x => x.length > 3 && ply[p].prof.toLowerCase().includes(x)));
      if (byProf.length === 1) ps.push(byProf[0]); else if (live.length === 1 && /fish|whale|villain|opener|raiser|jammer|blind|player|reg|he\b|loose|passive|tight/i.test(w)) ps.push(live[0]);
    }
    fn(ps, r[2].toLowerCase(), r[3]);
  });
  const put = (p, v, n) => { const V = SPT_VERB[v]; if (!p || !V) return; act[p] = { lab: V[0], k: V[1], amt: n ? +n : null };
    if (p !== hero) { if (!ply[p]) ply[p] = { prof: '', folded: false }; ply[p].folded = V[1] === 'fold'; } };
  if (!pre) scan(S.Preflop, (ps, v) => ps.forEach(p => { if (p === hero) return; if (!ply[p]) ply[p] = { prof: '', folded: false }; if (SPT_VERB[v] && SPT_VERB[v][1] === 'fold') ply[p].folded = true; }));
  cur.forEach(t => scan(t, (ps, v, n) => ps.forEach(p => put(p, v, n))));
  // jams without a number: their stack
  Object.entries(act).forEach(([p, a]) => { if (a.k === 'allin' && !a.amt && stk[p]) a.amt = stk[p]; });
  const pot = (String(S.Pot || '').match(/^\s*([\d.]+)\s*bb/) || [])[1];
  return { hero, ply, stk, act, pre, pot: pot ? +pot : null, board: S.Board || '', hand: S.Hand || '' };
}
function stackTableHTML(sp) {
  let T = null; try { T = sptParse(sp); } catch (e) { console.warn('table', sp.id, e); }
  if (!T) return '';
  const hi = POS.indexOf(T.hero), n = POS.length;
  let seats = '', bets = '';
  POS.forEach((p, i) => {
    const rel = (i - hi + n) % n;
    const ang = Math.PI / 2 + rel * 2 * Math.PI / n, cx = Math.cos(ang), cy = Math.sin(ang);
    const x = 50 + 45 * cx, y = 50 + 42 * cy, bx = 50 + 27 * cx, by = 50 + 25 * cy;
    const isH = p === T.hero, o = T.ply[p], inH = isH || (o && !o.folded);
    // preflop: seats before the hero that are not in the spot have folded; postflop: players not in the hand are out
    const out = !inH && (!T.pre || i < hi || (o && o.folded));
    const cls = isH ? 'hero' : out ? 'fold' : inH ? 'act' : 'wait';
    const sk = T.stk[p] ? T.stk[p] + 'bb' : '';
    seats += `<div class="lseat ${cls}" style="left:${x}%;top:${y}%"><div class="nm">${POS_LABEL[p]}${isH ? ' <small>you</small>' : ''}</div>${sk ? `<div class="sk">${sk}</div>` : ''}${o && o.prof ? `<div class="prof">${esc(o.prof)}</div>` : ''}</div>`;
    if (p === 'btn') bets += `<div class="dbtn ldb" style="left:${50 + 36 * Math.cos(ang + 0.32)}%;top:${50 + 34 * Math.sin(ang + 0.32)}%">D</div>`;
    const a = T.act[p];
    let lab = '', amt = 0, k = 'bet';
    if (a) { lab = a.lab; amt = a.amt || 0; k = a.k; if (k === 'fold') amt = 0; }
    else if (T.pre && out && p !== 'sb' && p !== 'bb') { lab = 'Fold'; k = 'fold'; }
    else if (T.pre && (p === 'sb' || p === 'bb')) { if (out) { lab = 'Fold'; k = 'fold'; } else { lab = p === 'sb' ? 'SB' : 'BB'; amt = p === 'sb' ? 0.5 : 1; } }
    if (lab) bets += `<div class="lbet ${k}${isH ? ' me' : ''}" style="left:${bx}%;top:${by}%">${amt ? '<i class="lchip"></i>' : ''}<b>${esc(lab)}</b>${amt ? ` <span>${amt}bb</span>` : ''}</div>`;
  });
  const cardsT = (t) => /[♠♥♦♣]/.test(t) ? cardsHTML(t.replace(/\s+/g, ''), true) : `<span class="ptxt">${esc(t)}</span>`;
  const mid = T.board
    ? `<div class="sboard">${cardsT(T.board)}</div>${T.hand ? `<div class="shand"><small>You</small> ${cardsT(T.hand)}</div>` : ''}`
    : T.hand ? `<div class="hcards">${cardsT(T.hand)}</div>` : '';
  return `<div class="ltable stable"><div class="felt">${T.pot ? `<div class="pot">Pot ${T.pot}bb</div>` : ''}${mid}</div>${bets}${seats}</div>`;
}
function liveSave(e, grade) {
  const dk = dayKey(), d = LST.days[dk] || (LST.days[dk] = { n: 0, best: 0, mix: 0, err: 0, pos: {}, sit: {} });
  d.n++; d[grade]++;
  if (grade !== 'err') { LST.streak++; LST.top = Math.max(LST.top, LST.streak); } else LST.streak = 0;
  const up = (o, k) => { const v = o[k] || (o[k] = { n: 0, ok: 0 }); v.n++; if (grade !== 'err') v.ok++; };
  up(d.pos, e.pos); up(d.sit, sitOf(e.type));
  store.set('lst', LST);
}
function liveStatsCard(m) {
  const c = h('<div class="card" style="margin-top:14px"><h2>Live trainer stats</h2></div>');
  periodRow(c);
  const T = lstAgg();
  const rb = h('<button class="btn ghost" style="margin-top:10px">Reset progress…</button>'); rb.onclick = trainerResetModal;
  if (!T.n) { c.append(h(`<p class="muted">${lstMonths().length ? 'No live hands in this period.' : 'No hands played yet.'}</p>`)); if (lstMonths().length) c.append(rb); m.append(c); return; }
  const pc = (a, b) => Math.round(100 * a / Math.max(1, b));
  c.append(h(`<div class="stats"><span class="stat"><b>${T.n}</b> hands</span><span class="stat">Best <b>${pc(T.best, T.n)}%</b></span><span class="stat">Mixed OK <b>${pc(T.mix, T.n)}%</b></span><span class="stat">Errors <b>${pc(T.err, T.n)}%</b></span><span class="stat">Streak <b>${LST.streak}</b> (record ${LST.top})</span></div>`));
  const tb = (title, obj, lab, order) => {
    const t = h(`<table class="hist" style="margin-top:10px"><thead><tr><th>${title}</th><th>Hands</th><th>Accuracy</th></tr></thead><tbody></tbody></table>`);
    order.filter(k => obj[k]).forEach(k => { const v = obj[k]; const a = pc(v.ok, v.n); $('tbody', t).append(h(`<tr><td>${esc(lab(k))}</td><td>${v.n}</td><td><b style="color:${a >= 85 ? '#5E9C55' : a >= 70 ? '#C9A13B' : 'var(--clay)'}">${a}%</b></td></tr>`)); });
    c.append(t);
  };
  tb('Position', T.pos, p => POS_LABEL[p], POS);
  tb('Situation', T.sit, s => SIT[s], Object.keys(SIT));
  // by month (only the months in the period)
  const ms = lstMonths().filter(lstInPer);
  if (ms.length > 1) {
    const t = h('<table class="hist" style="margin-top:10px"><thead><tr><th>Month</th><th>Hands</th><th>Best</th><th>Errors</th></tr></thead><tbody></tbody></table>');
    ms.forEach(ym => { const x = { n: 0, best: 0, err: 0 }; if (ym === 'old') { if (LST.old) ['n', 'best', 'err'].forEach(k => x[k] = LST.old[k]); } else for (const dk in LST.days) if (dk.slice(0, 7) === ym) ['n', 'best', 'err'].forEach(k => x[k] += LST.days[dk][k]);
      if (x.n) $('tbody', t).append(h(`<tr><td>${esc(monLabel(ym))}</td><td>${x.n}</td><td>${pc(x.best, x.n)}%</td><td>${pc(x.err, x.n)}%</td></tr>`)); });
    c.append(t);
  }
  c.append(rb); m.append(c);
}
function trLive(area, pool) {
  pool = pool.filter(e => rdOf(e));
  if (!pool.length) { area.append(h('<p>No measured ranges for this filter. Re-import the latest DATA zip (it contains rangedata.json).</p>')); return; }
  const sel0 = trSelSet(); if (sel0) pool = pool.filter(e => trHasHand(rdOf(e), sel0));   // v1.29.0: only ranges that can deal a picked hand
  if (!pool.length) { area.append(h('<p>None of the hands you picked reaches these spots. Pick more hands (or other spots) in the trainer setup.</p><a class="btn" href="#/trainer">Back to trainer</a>')); return; }
  const e = pick(pool), r = rdOf(e), k = ((ses && ses.focus && Math.random() < 0.6) ? pickFocus(r, ses.focus) : null) ?? pickHand(r), x = r.h[k], hand = RD.hands[k];
  const cards = dealCards(hand), ts = tableState(e);
  // v1.21.0: 3-column skeleton (wide layout = breakdown | table + grid | Why?; one column below 1200px or with the button off)
  const L3 = wide3('ltr'), [cc, cl, cr, cg] = L3.children; area.append(L3);
  const isVs = WHYTYPES.includes(e.type) && !!(WHY && WHY[e.file]);   // v1.23.0: every type with panels
  cl.append(h(`<div class="w3ph"><b>Range breakdown</b><span>${isVs ? 'Answer to see the whole range by action and why each part plays that way.' : 'No range breakdown for this spot type yet.'}</span></div>`));
  cr.append(h(`<div class="w3ph"><b>Why?</b><span>${isVs ? 'Answer to see why the chart plays this hand that way.' : 'No Why? panel for this spot type yet.'}</span></div>`));
  cg.append(h('<div class="w3ph"><b>Whole range</b><span>The 13×13 grid of this spot appears here after you answer.</span></div>'));
  cc.append(h(`<div class="lhead"><b>${esc(POS_LABEL[e.pos])} · ${e.stack}bb</b> <span class="muted">· ${esc(spotLabel(e))}</span></div>`));
  cc.append(h(tableHTML(e, ts, cards)));
  const btns = h('<div class="lbtns"></div>'); cc.append(btns);
  const res = h('<div></div>'); cc.append(res);
  let done = false;
  const answer = (i) => {
    if (done) return; done = true;
    const f = x.slice(1), mx = Math.max(...f), fc = f[i];
    const grade = fc >= mx - 2 ? 'best' : fc >= 15 ? 'mix' : 'err';
    liveSave(e, grade);
    if (grade === 'best') ses.ok++; else if (grade === 'mix') ses.mid++; else { ses.bad++; ses.wrong.push(e.file); }
    btns.querySelectorAll('button').forEach((b, j) => { b.disabled = true; if (f[j] === mx) b.classList.add('isbest'); if (j === i) b.classList.add(grade === 'err' ? 'picked-bad' : 'picked'); });
    const bestA = r.acts[f.indexOf(mx)];
    const msg = grade === 'best' ? `✓ Best play — ${esc(actLabel(r.acts[i], e, r))} (${fc}%)`
      : grade === 'mix' ? `◐ Correct (mixed) — ${esc(actLabel(r.acts[i], e, r))} is played ${fc}% of the time. Most frequent: ${esc(actLabel(bestA, e, r))} (${mx}%).`
      : `✗ Error — ${esc(actLabel(r.acts[i], e, r))} ${fc > 0 ? 'only ' + fc + '% (too rare to count)' : 'is never played here'}. Best: ${esc(actLabel(bestA, e, r))} (${mx}%).`;
    res.append(h(`<div class="fb ${grade === 'err' ? 'ko' : grade === 'mix' ? 'mid' : 'ok'}">${msg}</div>`));
    // v1.16.0: Next hand / See chart right under the answer; the range comes after
    const nx = h('<div class="row lnextrow" style="margin-top:10px;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn" id="lnext">Next hand →</button><button class="btn ghost" id="lchart">See chart</button><span class="muted" style="font-size:12px">Keys: 1-4 to act · Enter = next</span></div>');
    res.append(nx);
    res.append(h(`<p style="margin:12px 0 4px;font-weight:700">${hand} in this spot</p>`));
    res.append(h(freqBar(r, x, e)));
    if (x[0] < 100) res.append(h(`<p class="muted" style="font-size:12px;margin:4px 0 0">Only ${x[0]}% of ${hand} combos reach this spot (the rest left earlier in the hand).</p>`));
    if (/lowres|approx/.test(r.check)) res.append(h('<p class="muted" style="font-size:12px;margin:4px 0 0">Very small range: frequencies are approximate (thin bars in the chart).</p>'));
    const bp = bdPanel(e, k); if (bp) { cl.innerHTML = ''; cl.append(bp); }   // v1.20.0: Range breakdown (the whole range by action) — v1.21.0: left column
    const wp = whyPanel(e, k); if (wp) { cr.innerHTML = ''; cr.append(wp); }   // v1.18.0: Why? panel — v1.21.0: right column
    const gw = h(`<div class="mgwrap"><p class="muted" style="font-size:12px;margin:10px 0 4px">Whole range (height of each square = share of combos that reach this spot)${wp ? ' · tap a hand for its Why?' : ''}</p></div>`);
    const mg = miniGrid(r, k); gw.append(mg); cg.innerHTML = ''; cg.append(gw); if (wp) whyGridLink(mg, wp); if (bp) bp.linkGrid(mg);
    $('#lnext', nx).onclick = () => { LIVEKEY = null; nextQ(); };
    $('#lchart', nx).onclick = () => openLightbox(e, k);
    LIVEKEY = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); LIVEKEY = null; nextQ(); } };
    if (!(WIDE.v && wideOK())) requestAnimationFrame(() => { const rb = nx.getBoundingClientRect(); if (rb.bottom > window.innerHeight - 80) window.scrollBy({ top: rb.bottom - window.innerHeight + 100, behavior: 'smooth' }); });
    if (LV.auto && grade === 'best') setTimeout(() => { if (LIVEKEY && document.body.contains(nx)) { LIVEKEY = null; nextQ(); } }, 1200);
  };
  r.acts.forEach((a, i) => {
    const b = h(`<button class="lbtn" style="--c:${LCOL[a]}"><span class="kn">${i + 1}</span>${esc(actLabel(a, e, r).toUpperCase())}</button>`);
    b.onclick = () => answer(i); btns.append(b);
  });
  LIVEKEY = (ev) => { const n = Number(ev.key); if (n >= 1 && n <= r.acts.length) { ev.preventDefault(); answer(n - 1); } };
}

// ================= v1.18.0 (COLA 26b): 'Why?' panel for vs RFI / vs 3-bet spots (why.json + why_texts.json) =================
const WROLE = { V: 'Value', B: 'Bluff', C: 'Call', T: 'Trap', F: 'Fold', M: 'Mix', S: 'Steal' };
const wRole = (r, type) => type === 'rfi' && r === 'C' ? 'Limp' : (WROLE[r] || r);   // v1.23.0
const WHYTYPES = ['vsrfi', 'vs3bet', 'rfi', 'vsopenjam', 'vsallin'];   // v1.23.0 (COLA 28): + RFI / vs open-jam / vs all-in
const isJC = (t) => t === 'vsopenjam' || t === 'vsallin';   // calling an all-in
const whyOf = (e) => (WHY && WHYT && e && WHYTYPES.includes(e.type) && WHY[e.file]) || null;
const wNum = (v, sign) => { if (v == null) return '—'; const r = Math.round(v * 10) / 10; return (sign && r > 0 ? '+' : '') + (r === 0 ? '0.0' : r.toFixed(1)); };
function whyHandType(hd) {
  const R = 'AKQJT98765432', a = R.indexOf(hd[0]), b = R.indexOf(hd[1]);
  if (hd.length === 2) return a >= 8 ? 'pair_small' : a >= 4 ? 'pair_mid' : '';
  if (hd[2] === 's') return hd[0] === 'A' && b >= 5 ? 'axs' : 'sc';
  return a <= 4 && b <= 4 ? 'off_bw' : 'off_weak';
}
function whyActName(a, type) { return a === 'fold' ? 'Fold' : a === 'call' ? (type === 'rfi' ? 'Limp' : 'Call') : a === 'check' ? 'Check' : a === 'allin' ? 'Jam' : a === 'raise' ? (type === 'rfi' ? 'Open' : type === 'vsrfi' ? '3-bet' : '4-bet') : a; }
function whyChart(r, xr, type) {
  if (!r || !xr || xr.length < 2 || !(xr[0] > 0)) return '<span class="muted">not in range</span>';
  const L = r.acts.map((a, i) => [whyActName(a, type), xr[i + 1]]).filter(z => z[1] >= 10).sort((p, q) => q[1] - p[1]).slice(0, 2);
  return L.length === 1 && L[0][1] >= 90 ? `${L[0][0]} ${L[0][1]}%` : L.map(z => `${z[0]} ${z[1]}`).join(' · ');
}
// ================= v1.22.0 (COLA 34, PMC 74): per-hand 'Why?' — note by hand group x role (why_texts.grp) + facts that belong to this hand only + border check =================
const wR = (v) => v == null ? v : Math.round(v * 10) / 10;   // v1.22.0: 6.8999999999999995 -> 6.9
const WRK = 'AKQJT98765432';
const WRN = { A: 'aces', K: 'kings', Q: 'queens', J: 'jacks', T: 'tens', 9: 'nines', 8: 'eights', 7: 'sevens', 6: 'sixes', 5: 'fives', 4: 'fours', 3: 'threes', 2: 'twos' };
const WRS = { A: 'ace', K: 'king', Q: 'queen', J: 'jack', T: 'ten', 9: 'nine', 8: 'eight', 7: 'seven', 6: 'six', 5: 'five', 4: 'four', 3: 'three', 2: 'two' };
function wComb(n, k) { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; }
function whyGrp(type, role, hd) {
  const G = (WHYT && WHYT.grp) || {}, r = role === 'T' ? 'V' : role, g = bdGroup(hd);
  if (isJC(type) && r === 'M') return G['jc.M'] || null;   // v1.23.0: all-in calls (call or fold only)
  if (type === 'rfi' && r === 'M') return G['rfi.M'] || null;
  return G[`${type}.${r}.${g}`] || (isJC(type) && G[`jc.${r}.${g}`]) || (type === 'rfi' && (r === 'S' || r === 'C') ? null : G[`${r}.${g}`]) || null;
}
function wStraights(hd) {   // how many different 5-card straights use both ranks (A plays high and low)
  const v = (c) => 14 - WRK.indexOf(c), x = v(hd[0]), y = v(hd[1]);
  let n = 0;
  for (let top = 5; top <= 14; top++) {
    const has = (z) => (z >= top - 4 && z <= top) || (z === 14 && top === 5);
    if (has(x) && has(y)) n++;
  }
  return n;
}
function whyFacts(hd, S) {
  const a = WRK.indexOf(hd[0]), b = WRK.indexOf(hd[1]), out = [];
  if (hd.length === 2) {
    if (a === 0) out.push('AA is the best starting hand: no overcard can come. Only a set, two pair or a board full of draws beats it.');
    else {
      const pNo = wComb(50 - 4 * a, 3) / wComb(50, 3);
      out.push(`${a} rank${a > 1 ? 's are' : ' is'} higher than your ${WRN[hd[0]]} (${WRK.slice(0, a).split('').join(' ')}): at least one of them comes on about ${Math.round((1 - pNo) * 100)}% of flops. You flop a set or better about 12% of the time (1 in 8.5).`);
    }
    if (a <= 1) out.push(`Holding ${hd} also blocks his ${WRN[hd[0]]}: he can have only one combo of ${hd} instead of six, and AK drops from 16 to 8 combos.`);
  } else {
    const s = hd[2] === 's', hi = hd[0], lo = hd[1];
    if (hi === 'A') {
      out.push(`Your ace blocks his aces: AA drops from 6 to 3 combos and AK from 16 to ${lo === 'K' ? 9 : 12}${s ? '. With the suit you also make the nut flush' : ''}.`);
      if (b >= 9) out.push(`The small kicker makes wheel straights (A-2-3-4-5) and does not block the middle hands he folds: the best kind of ace to bluff with.`);
      else if (b >= 2) {
        const big = []; for (let i = 1; i < b && big.length < 3; i++) big.push('A' + WRK[i]);
        out.push(`Your ${WRS[lo]} kicker loses to every bigger ace he holds (${big.join(', ')}${b > 4 ? ' and more' : ''}): when you both pair the ace, he wins.`);
      }
    } else {
      const dom = [];
      for (let i = 0; i < b; i++) if (WRK[i] !== hi) dom.push(WRK[Math.min(i, a)] + WRK[Math.max(i, a)]);   // your high card + a better kicker
      for (let i = 0; i < a; i++) dom.push(WRK[i] + lo);                                                     // your low card + a higher card
      const L = [...new Set(dom)].sort((p, q) => (WRK.indexOf(p[0]) - WRK.indexOf(q[0])) || (WRK.indexOf(p[1]) - WRK.indexOf(q[1])));
      if (L.length && (a <= 3 || !s)) out.push(`Hands that dominate ${hd} (they share a card and have a better kicker): ${L.slice(0, 4).join(', ')}${L.length > 4 ? ` and ${L.length - 4} more` : ''}.`);
      if (hi === 'K') out.push(`Your king blocks his kings: KK drops from 6 to 3 combos and AK from 16 to 12.`);
      const n = wStraights(hd);
      if (n) out.push(`${hd} can make ${n} different straight${n > 1 ? 's' : ''}${s ? ', and flushes: you flop a flush draw or better about 1 time in 9' : ''}${b - a === 1 && n >= 3 ? ' — connected cards realise their equity well' : ''}.`);
      else if (s) out.push(`${hd} makes no straight using both cards; its value after the flop is mostly the flush (a draw or better about 1 flop in 9).`);
      else out.push(`${hd} has no straight using both cards and no flush: after the flop it mostly needs to pair, which is why offsuit gapped hands fold so often.`);
    }
  }
  const x = S && S.h && S.h[hd];
  if (x && x[7] != null && x[7] > 0) out.push(`Your two cards remove about ${x[7]}% of the hands he continues with.`);
  return out;
}
function whyMain(r, k) {   // main chart action of hand index k: [name, %] or null when the hand is not in range
  const xr = r && r.h[k];
  if (!xr || xr.length < 2 || !(xr[0] > 0)) return null;
  let bi = 0; r.acts.forEach((a, i) => { if (xr[i + 1] > xr[bi + 1]) bi = i; });
  return [r.acts[bi], xr[bi + 1]];
}
function whyBorder(hd, r, type) {
  if (!r) return '';
  const a = WRK.indexOf(hd[0]), b = WRK.indexOf(hd[1]);
  let lo = null, hi = null;
  if (hd.length === 2) { if (a < 12) lo = WRK[a + 1].repeat(2); if (a > 0) hi = WRK[a - 1].repeat(2); }
  else { if (b < 12) lo = hd[0] + WRK[b + 1] + hd[2]; if (b - 1 > a) hi = hd[0] + WRK[b - 1] + hd[2]; }
  const me = whyMain(r, RD.hands.indexOf(hd));
  const one = (z) => { if (!z) return null; const m = whyMain(r, RD.hands.indexOf(z)); return { z, m, t: m ? whyChart(r, r.h[RD.hands.indexOf(z)], type) : '<span class="muted">not in range</span>' }; };
  const L = one(lo), U = one(hi);
  if (!L && !U) return '';
  const nm = (m) => m ? whyActName(m[0], type).toLowerCase() : 'not in range';
  let tail = '';
  if (me) {
    const act = nm(me), lch = L && (!L.m || L.m[0] !== me[0]), uch = U && (!U.m || U.m[0] !== me[0]);
    if (lch && uch) tail = ` ${esc(hd)} is a small island: the hands on both sides play differently, so this ${act} is a specific choice (blockers, playability), not just strength.`;
    else if (lch) tail = ` ${esc(hd)} is the last ${act} of this kind: one step weaker, the answer becomes ${nm(L.m)}.`;
    else if (uch) tail = ` ${esc(hd)} is the first ${act} of this kind: one step stronger, the answer becomes ${nm(U.m)}.`;
    else tail = ` ${esc(hd)} sits in the middle of the ${act} block for this kind of hand.`;
  }
  return `<b>Border check.</b> ${L ? `One step weaker, <span class="hk">${esc(L.z)}</span>: ${L.t}.` : ''} ${U ? `One step stronger, <span class="hk">${esc(U.z)}</span>: ${U.t}.` : ''}${tail}`;
}
function whyKey(e, S, x, hd, r, xr) {
  const type = e.type, role = x[8];
  let ctx = '';
  if (isJC(type)) { const P0 = WHYT.play; return P0[`${type}.${role}`] ? `${type}.${role}` : null; }   // v1.23.0
  if (role === 'V' || role === 'B' || role === 'S') {
    let fj = 0, fr = 0; if (r && xr) r.acts.forEach((a, i) => { if (a === 'allin') fj = xr[i + 1] || 0; if (a === 'raise') fr = xr[i + 1] || 0; });
    ctx = fj > fr ? 'jam' : fr > fj ? 'raise' : (x[3] != null && (x[2] == null || x[3] >= x[2])) ? 'jam' : 'raise';
    if (ctx === 'raise' && x[2] == null && x[3] != null) ctx = 'jam';
    if (ctx === 'jam' && x[3] == null && x[2] != null) ctx = 'raise';
  } else if (role === 'C') {
    if (e.stack <= 20 && x[3] != null) ctx = 'short';
    else if (type === 'vsrfi') ctx = e.pos === 'bb' ? 'bb' : e.pos === 'sb' ? 'sb' : 'ip';
    else ctx = S.ip ? 'ip' : 'oop';
  } else if (role === 'F') {
    if (type === 'vsrfi' && e.pos === 'bb') ctx = 'bb';
    else if (type === 'vs3bet' && hd.length === 3 && hd[2] === 'o' && /[AK]/.test(hd[0])) ctx = 'dominated';
  }
  const P = WHYT.play, k1 = `${type}.${role}.${ctx}`, k2 = `${type}.${role}`;
  if (P[k1]) return k1; if (P[k2]) return k2;
  return Object.keys(P).find(k => k.startsWith(k2 + '.')) || null;
}
function whyFill(t, S, x) {
  const V = { v: POS_LABEL[S.v] || String(S.v || '').toUpperCase(), pot: S.pot, call: S.call, need: S.need, spr: S.spr, fe: S.fe, fe3: S.fe3, jp: S.jp, wake: S.wake, sqz: S.sqz, o: wR(S.o), t3: wR(S.t3), t: wR(S.t), be3: S.be3, bej: S.bej, vr: S.vrange,
    eq: x[0], evc: wNum(x[1], 1), evr: wNum(x[2], 1), evj: wNum(x[3], 1), fej: x[4], eqc: x[5], fer: x[6], blk: x[7] == null ? null : Math.max(0, x[7]) };
  return esc(String(t || '')).replace(/\{(\w+)\}/g, (m, k) => V[k] == null ? '—' : String(V[k]))
    .replace(/,?\s*(?:call|3-bet|4-bet|jam|open|limp)\s+—bb/gi, '').replace(/\(\s*,\s*/g, '(').replace(/^\s*,\s*/, '');   // v1.22.0: options missing in this spot
}
// key hands of the spot: best value + value border, trap, mix, best call + call border, best bluff, best fold (+ the current hand)
function whyKeyHands(S, cur) {
  const E = Object.entries(S.h), by = {};
  E.forEach(([hd, x]) => (by[x[8]] || (by[x[8]] = [])).push([hd, x]));
  Object.values(by).forEach(L => L.sort((p, q) => q[1][0] - p[1][0]));
  const out = new Set(), add = (z) => { if (z) out.add(z[0]); };
  const f = (r) => by[r] || [];
  add(f('V')[0]); add(f('V')[f('V').length - 1]); add(f('T')[0]); add(f('M')[0]);
  add(f('C')[0]); add(f('C')[f('C').length - 1]);
  add(f('B').slice().sort((p, q) => (q[1][7] || 0) - (p[1][7] || 0))[0]); add(f('S')[0]); add(f('S')[f('S').length - 1]); add(f('F')[0]);
  const L = [...out].filter(hd => hd !== cur).slice(0, 8);
  if (cur && S.h[cur]) L.push(cur);
  return L.sort((p, q) => S.h[q][0] - S.h[p][0]);
}
function whyPanel(e, k0, opts = {}) {
  const S = whyOf(e); if (!S) return null;
  const r = rdOf(e), type = e.type, V = POS_LABEL[S.v] || S.v;
  const sub = spotSub(type, V, S);   // v1.23.0
  const el = h(`<div class="card why${opts.lb ? ' whylb' : ''}${store.get('whyc', false) && !opts.lb ? ' closed' : ''}">
    <div class="why-h"><b>Why?</b><span class="muted">${esc(POS_LABEL[e.pos])} · ${e.stack}bb · ${esc(sub)}</span><button class="mini wtog"></button></div>
    <div class="why-body"></div><div class="why-tab"></div><div class="why-foot"></div></div>`);
  const tog = $('.wtog', el), setTog = () => { tog.textContent = el.classList.contains('closed') ? 'Show' : 'Hide'; };
  $('.why-h', el).onclick = () => { el.classList.toggle('closed'); setTog(); if (!opts.lb) store.set('whyc', el.classList.contains('closed')); };
  setTog();
  const raiseLab = type === 'rfi' ? 'open' : type === 'vsrfi' ? '3-bet' : '4-bet';
  const show = (k) => {
    const hd = RD.hands[k], x = S.h[hd], xr = r && r.h[k];
    const body = $('.why-body', el); body.innerHTML = '';
    if (!x) {
      body.append(h(`<h3 class="why-t">${esc(hd)}</h3><p class="muted">${type === 'vs3bet' || type === 'vsallin' ? `${esc(hd)} is not in your opening range here, so it never faces this ${type === 'vsallin' ? 'jam' : '3-bet'}.` : `${esc(hd)} does not reach this spot.`} Tap another hand.</p>`));
    } else {
      const key = whyKey(e, S, x, hd, r, xr), P = key ? WHYT.play[key] : null;
      const note = (WHYT.hand || {})[whyHandType(hd)], flag = x[8] === 'T' ? '' : (WHYT.flag || {})[x[9]];   // a trap is by definition what the quick model cannot see
      body.append(h(`<div class="why-t"><span class="wh">${esc(hd)}</span> <span class="wrole r${x[8]}">${wRole(x[8], type)}</span> <span class="muted">Chart: ${whyChart(r, xr, type)}</span></div>`));
      if (P) body.append(h(`<div><p class="why-q">${esc(P.title)}</p><p>${whyFill(P.text, S, x)}</p></div>`));
      const gt = whyGrp(type, x[8], hd);   // v1.22.0: why THIS kind of hand takes this role + facts of this hand only + border check
      if (gt) body.append(h(`<p class="why-grp"><b>${esc(BDGL[bdGroup(hd)] || '')}.</b> ${whyFill(gt.replace(/\{rz\}/g, raiseLab), S, x)}</p>`));
      const fx = whyFacts(hd, S); if (fx.length) body.append(h(`<ul class="why-facts">${fx.map(z => `<li>${esc(z)}</li>`).join('')}</ul>`));
      const nb = whyBorder(hd, r, type); if (nb) body.append(h(`<p class="why-border">${nb}</p>`));
      if (type === 'rfi') body.append(h(`<div class="stats wnums">${x[0] != null ? `<span class="stat">Equity vs the hands that play on <b>${x[0]}%</b></span>` : ''}${x[6] != null ? `<span class="stat">Everybody folds to the open <b>${x[6]}%</b></span>` : ''}${x[4] != null ? `<span class="stat">Everybody folds to a jam <b>${x[4]}%</b></span>` : ''}${x[2] != null ? `<span class="stat">EV open <b>${wNum(x[2], 1)}</b></span>` : ''}${x[3] != null ? `<span class="stat">EV jam <b>${wNum(x[3], 1)}</b></span>` : ''}</div>`));   // v1.23.0
      else body.append(h(`<div class="stats wnums"><span class="stat">Equity vs his ${isJC(type) ? 'jam ' : ''}range <b>${x[0] == null ? '—' : x[0] + '%'}</b></span><span class="stat">Need to call <b>${S.need}%</b></span>${x[1] != null ? `<span class="stat">EV call <b>${wNum(x[1], 1)}</b></span>` : ''}${x[2] != null ? `<span class="stat">EV ${raiseLab} <b>${wNum(x[2], 1)}</b></span>` : ''}${x[3] != null ? `<span class="stat">EV jam <b>${wNum(x[3], 1)}</b></span>` : ''}</div>`));
      if (note && !gt) body.append(h(`<p class="why-note">${esc(note)}</p>`));
      if (flag) body.append(h(`<p class="why-flag f${x[9]}">${esc(flag)}</p>`));
      if (P && P.rules && P.rules.length) body.append(rulesBox(P.rules));
    }
    // key hands table
    const L = whyKeyHands(S, x ? hd : null), tb = $('.why-tab', el); tb.innerHTML = '';
    const hasR = L.some(z => S.h[z][2] != null), hasJ = L.some(z => S.h[z][3] != null), hasC = L.some(z => S.h[z][1] != null);   // v1.23.0: RFI has no call EV
    const t = h(`<div><p class="why-sub">Key hands in this spot <span class="muted">(tap one)</span></p><div class="wscroll"><table class="hist wtab"><thead><tr><th>Hand</th><th>Chart</th><th>Eq</th>${hasC ? '<th>EV call</th>' : ''}${hasR ? `<th>EV ${raiseLab}</th>` : ''}${hasJ ? '<th>EV jam</th>' : ''}<th>Role</th></tr></thead><tbody></tbody></table></div>
      <p class="muted wfn">${isJC(type) ? 'EV in big blinds vs folding (= 0). Calling an all-in has no later decisions, so the call EV is exact for his range.' : type === 'rfi' ? 'EV in big blinds vs folding (= 0). Each player behind answers with his own chart; the open EV is an estimate (play after the flop is not simulated) and limps are not priced.' : 'EV in big blinds vs folding (= 0). The call EV is an estimate (play after the flop is not simulated).'} * = the quick model prefers another action: follow the chart.</p></div>`);
    L.forEach(z => {
      const y = S.h[z], kk = RD.hands.indexOf(z), yr = r && r.h[kk];
      const ev = (v) => `<td class="${v == null ? '' : v > 0.05 ? 'evp' : v < -0.05 ? 'evn' : ''}">${wNum(v, 1)}</td>`;
      const tr = h(`<tr class="wk${z === hd ? ' cur' : ''}"><td><b>${esc(z)}</b></td><td>${whyChart(r, yr, type)}</td><td>${y[0] == null ? '—' : y[0] + '%'}</td>${hasC ? ev(y[1]) : ''}${hasR ? ev(y[2]) : ''}${hasJ ? ev(y[3]) : ''}<td><span class="wrole r${y[8]}">${wRole(y[8], type)}${y[9] === 'X' ? '*' : ''}</span></td></tr>`);
      tr.onclick = () => show(kk);
      $('tbody', t).append(tr);
    });
    tb.append(t);
    if (el.onPick) el.onPick(k, true);
  };
  // spot facts + who calls the jam + terms
  const ft = $('.why-foot', el);
  if (type === 'rfi') {   // v1.23.0
    const nb = (S.behind || []).length;
    ft.append(h(`<p>In the middle: <b>2.5bb</b> (blinds + ante) · ${nb} player${nb === 1 ? '' : 's'} still to act${S.fe3 != null ? ` · open to <b>${wR(S.o)}bb</b>: everybody folds ~<b>${S.fe3}%</b> (a pure steal needs ${S.be3}%)` : ''}${S.fe != null ? ` · jam: everybody folds ~<b>${S.fe}%</b> (a pure steal needs ${S.bej}%)` : ''}.</p>`));
    if (S.vcall && S.vcall.length) { const vc = S.vcall, more = vc.length > 22 ? ` +${vc.length - 22} more` : ''; ft.append(h(`<p>The ${esc(POS_LABEL[S.vsrc] || S.vsrc)} calls your jam with: <span class="vc">${esc(vc.slice(0, 22).join(', '))}${more}</span> <span class="muted">(his chart vs an open-jam; the seats before him call tighter)</span></p>`)); }
  } else if (isJC(type)) {
    ft.append(h(`<p>Pot <b>${S.pot}bb</b> · to call <b>${S.call}bb</b> → you need <b>${S.need}%</b> equity · ${esc(V)}'s ${type === 'vsallin' ? 're-jam' : 'jam'} range: <b>${S.vrange}%</b> of hands${S.eqcall != null ? ` · your calls average <b>${S.eqcall}%</b> against it` : ''}.</p>`));
    if (S.vjam && S.vjam.length) ft.append(h(`<p>His ${type === 'vsallin' ? 're-jam' : 'jam'} range: <span class="vc">${esc(S.vjam.join(', '))}</span> <span class="muted">(${S.vsrc === 'chart' ? 'from his own chart' : `not in your charts at this depth: the top ${S.vx}% of hands, the range that best explains your chart's calls`})</span></p>`));
  } else
  ft.append(h(`<p>Pot <b>${S.pot}bb</b> · to call <b>${S.call}bb</b> → you need <b>${S.need}%</b> equity · SPR after a call <b>${S.spr}</b> · ${esc(V)}'s range: <b>${S.vrange}%</b> of hands${S.sqz ? ` · someone behind squeezes ~<b>${S.sqz}%</b>` : ''}${S.fe != null ? ` · he folds ~<b>${S.fe}%</b> to a jam` : ''}${S.fe3 != null ? ` · ~<b>${S.fe3}%</b> to a ${raiseLab} to ${S.t}bb` : ''}.</p>`));
  if (type !== 'rfi' && !isJC(type) && S.vcall && S.vcall.length) {
    const vc = S.vcall, more = vc.length > 22 ? ` +${vc.length - 22} more` : '';
    ft.append(h(`<p>He calls your jam with: <span class="vc">${esc(vc.slice(0, 22).join(', '))}${more}</span> <span class="muted">(${S.vsrc === 'chart' ? 'his chart vs an all-in' : `hands with at least ${S.jp}% equity vs your jam range`})</span></p>`));
  }
  if (S.approx && S.approx.length) ft.append(h(`<p class="muted" style="font-size:12px">Not every chart exists at ${e.stack}bb, so this model uses the nearest depth for: ${esc(S.approx.join(', '))}.</p>`));   // v1.23.0
  const C = WHYT.concept || {}, cl = { fe: 'Fold equity', price: 'Price', blk: 'Blockers', spr: 'SPR', squeeze: 'Squeeze' };
  const terms = Object.keys(C).filter(k => C[k]);
  if (terms.length) ft.append(h(`<details class="why-terms"><summary>Terms</summary>${terms.map(k => `<p><b>${esc(cl[k] || k)}.</b> ${esc(C[k].replace(/^[^:]+:\s*/, ''))}</p>`).join('')}</details>`));
  el.show = show;
  el.defHand = () => { const L = whyKeyHands(S, null); const v = L.find(z => S.h[z][8] === 'V') || L[0]; return v ? RD.hands.indexOf(v) : 0; };
  show(k0 == null || k0 < 0 ? el.defHand() : k0);
  return el;
}
// make the 13x13 mini grid choose the hand of the Why? panel
function whyGridLink(g, panel) {
  const cells = [...g.querySelectorAll('.mc')];
  const mark = (k) => { cells.forEach(c => c.classList.remove('sel')); if (cells[k]) cells[k].classList.add('sel'); };
  cells.forEach((c, k) => { c.style.cursor = 'pointer'; c.onclick = () => { panel.classList.remove('closed'); panel.show(k); mark(k); const b = panel.getBoundingClientRect(); if (b.top < 60 || b.top > window.innerHeight - 120) panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });
  const prev = panel.onPick; panel.onPick = (k, quiet) => { mark(k); if (prev) prev(k, quiet); };
}

// ================= v1.20.0 (COLA 34): 'Range breakdown' — the whole range by action (Fold / Call / 3-bet / Jam) with coach texts =================
// data: breakdown.json (fase19/_groups.py) -> BD[file]; range_texts.json (fase19/_texts_*.py) -> BDT {fam:[...], gen:{vsrfi, vs3bet}}
const BDA = ['fold', 'call', 'raise', 'jam'];                                   // display order
const BDACT = { jam: 'allin', raise: 'raise', call: 'call', fold: 'fold' };      // breakdown action -> chart action (colours)
const BDGL = { pbig: 'Big pairs (QQ+)', pmid: 'Middle pairs (77-JJ)', psml: 'Small pairs (22-66)', asbig: 'Big suited aces (ATs+)', asmid: 'Middle suited aces (A6s-A9s)',
  aswh: 'Wheel suited aces (A2s-A5s)', aobig: 'Big offsuit aces (ATo+)', aowk: 'Weak offsuit aces (A2o-A9o)', bws: 'Suited broadways (KQs-JTs)', bwo: 'Offsuit broadways (KQo-JTo)',
  ks: 'Suited kings (K2s-K9s)', qjs: 'Suited queens and jacks', sc: 'Suited connectors and gappers', sx: 'Other weak suited hands', kqjo: 'Offsuit Kx, Qx, Jx (K9o and below)',
  oc: 'Offsuit connectors (T9o-43o)', ox: 'Offsuit trash' };
const bdOf = (e) => (BD && e && WHYTYPES.includes(e.type) && BD[e.file]) || null;
function bdName(a, type) { return a === 'raise' ? (type === 'rfi' ? 'Open' : type === 'vsrfi' ? '3-bet' : '4-bet') : a === 'jam' ? 'Jam' : a === 'call' ? (type === 'rfi' ? 'Limp' : 'Call') : 'Fold'; }
// v1.23.0: one line that says what the spot is, for every type with panels
function spotSub(type, V, S) {
  if (type === 'vsrfi') return `vs ${V} open${S && S.o ? ' to ' + wR(S.o) + 'bb' : ''}`;
  if (type === 'vs3bet') return `you opened${S && S.o ? ' ' + wR(S.o) + 'bb' : ''} · ${V} 3-bets${S && S.t3 ? ' to ' + wR(S.t3) + 'bb' : ''}`;
  if (type === 'rfi') return `first in${S && S.o ? ' · open to ' + wR(S.o) + 'bb' : ''}`;
  if (type === 'vsopenjam') return `${V} open-jams`;
  if (type === 'vsallin') return `you opened${S && S.o ? ' ' + wR(S.o) + 'bb' : ''} · ${V} jams`;
  return '';
}
function bdGroup(hd) {   // same families as fase19/_groups.py
  const R = 'AKQJT98765432', a = R.indexOf(hd[0]), b = R.indexOf(hd[1]);
  if (hd.length === 2) return a <= 2 ? 'pbig' : a <= 7 ? 'pmid' : 'psml';
  const s = hd[2] === 's';
  if (hd[0] === 'A') return s ? (b <= 4 ? 'asbig' : b <= 8 ? 'asmid' : 'aswh') : (b <= 4 ? 'aobig' : 'aowk');
  if (a <= 3 && b <= 4) return s ? 'bws' : 'bwo';
  if (s) { if (hd[0] === 'K') return 'ks'; if ('QJ'.includes(hd[0])) return 'qjs'; return a >= 4 && b - a <= 3 ? 'sc' : 'sx'; }
  if ('KQJ'.includes(hd[0])) return 'kqjo';
  return a >= 4 && b - a <= 2 ? 'oc' : 'ox';
}
function bdFam(B) { const F = (BDT && BDT.fam) || []; return F.find(f => f.type === B.type && f.pos === B.pos && f.stacks.includes(B.stack) && f.vs.includes(B.vs)) || null; }
function bdCond(c, B) { return c.split(';').every(p => { const [k, v] = p.split('='); const L = String(v || '').split(','); return k === 'vs' ? L.includes(B.vs) : k === 'st' ? L.includes(String(B.stack)) : true; }); }
const BDTOK = /(^|[^A-Za-z0-9])([AKQJT2-9]{2}[so]?\+?(?:-[AKQJT2-9]{2}[so]?)?)(?=$|[^A-Za-z0-9])/g;
function bdFill(t, B, S) {
  if (!t) return '';
  t = String(t).replace(/\[\[([^|\]]+)\|([^\]]*)\]\]/g, (m, c, x) => bdCond(c, B) ? x : '');   // segments for this villain / stack only
  const V = { V: POS_LABEL[B.vs] || String(B.vs || '').toUpperCase(), stack: B.stack };
  if (S) Object.assign(V, { o: wR(S.o), need: S.need, spr: S.spr, vr: S.vrange, fe: S.fe, fe3: S.fe3, t: wR(S.t), be3: S.be3, bej: S.bej, eqc: S.eqcall });   // v1.23.0: + be3 bej eqc
  t = esc(t).replace(/\{(pct\.)?(\w+)\}/g, (m, p, k) => { const v = p ? (B.pct && B.pct[k] != null ? Math.round(B.pct[k]) : null) : V[k]; return v == null ? '—' : String(v); });
  t = t.replace(BDTOK, (m, pre, hd) => `${pre}<span class="hk">${hd}</span>`);
  return t.replace(/\^([^^]*)\^/g, '$1').replace(/\s+([,.])/g, '$1');
}
function bdMixTxt(m, type) {   // {jam: 90, call: 10} -> "Jam 90 · Call 10"
  return Object.entries(m || {}).filter(z => z[1] >= 10).sort((p, q) => q[1] - p[1]).map(([a, v]) => `${bdName(a, type)} ${v}`).join(' · ') || '—';
}
function bdPanel(e, k0, opts = {}) {
  if (!bdOf(e) || !RD) return null;
  const el = h(`<div class="card rbd${opts.lb ? ' bdlb' : ''}${store.get('bdc', false) && !opts.lb ? ' closed' : ''}">
    <div class="bd-h"><b>Range breakdown</b><span class="muted bd-sub"></span><button class="mini bdtog"></button></div><div class="bd-body"></div></div>`);
  const tog = $('.bdtog', el), setTog = () => { tog.textContent = el.classList.contains('closed') ? 'Show' : 'Hide'; };
  $('.bd-h', el).onclick = (ev) => { if (ev.target.closest('.bd-body')) return; el.classList.toggle('closed'); setTog(); if (!opts.lb) store.set('bdc', el.classList.contains('closed')); };
  setTog();
  let extGrid = null, hl = null;
  const hand = k0 != null && k0 >= 0 ? RD.hands[k0] : null;
  const render = (file) => {
    const B = BD[file], S = WHY && WHY[file], r = RDF[file], type = B.type, V = POS_LABEL[B.vs] || B.vs;
    const fam = bdFam(B), gen = (BDT && BDT.gen && BDT.gen[type]) || {}, own = file !== e.file || opts.grid;
    $('.bd-sub', el).textContent = `${POS_LABEL[B.pos]} · ${B.stack}bb · ${spotSub(type, V, S)}`;   // v1.23.0
    const body = $('.bd-body', el); body.innerHTML = ''; hl = null;
    if (file !== e.file) {
      const bk = h(type === 'rfi' ? `<div class="bdnote">Showing <b>${esc(POS_LABEL[B.pos])} ${B.stack}bb</b> — your spot is ${esc(POS_LABEL[e.pos])} ${e.stack}bb. <button class="mini">Back to your spot</button></div>`
        : `<div class="bdnote">Showing <b>${B.stack}bb vs ${esc(V)}</b> — your spot is ${e.stack}bb vs ${esc(POS_LABEL[e.vs] || e.vs)}. <button class="mini">Back to your spot</button></div>`);
      $('button', bk).onclick = () => render(e.file); body.append(bk);
    }
    if (fam) body.append(h(`<h3 class="bd-t">${esc(fam.title)}</h3>`));
    body.append(h(`<p class="bd-idea">${bdFill((fam && fam.idea) || gen.idea, B, S)}</p>`));
    // the whole range as one bar
    const acts = BDA.filter(a => B.acts.includes(a) && (B.pct[a] || 0) >= 0.5);
    body.append(h(`<div class="bdbar">${acts.map(a => `<i style="width:${B.pct[a]}%;background:${LCOL[BDACT[a]]}">${B.pct[a] >= 16 ? `${bdName(a, type)} ${Math.round(B.pct[a])}%` : B.pct[a] >= 5 ? `${Math.round(B.pct[a])}%` : ''}</i>`).join('')}</div>`));
    if (S && type === 'rfi') body.append(h(`<p class="bd-facts">${(S.behind || []).length} player${(S.behind || []).length === 1 ? '' : 's'} still to act · 2.5bb in the middle${S.fe3 != null ? ` · everybody folds ~<b>${S.fe3}%</b> to an open to ${wR(S.o)}bb` : ''}${S.fe != null ? ` · ~<b>${S.fe}%</b> to a jam` : ''}</p>`));   // v1.23.0
    else if (S && isJC(type)) body.append(h(`<p class="bd-facts">To call you need <b>${S.need}%</b> equity · his ${type === 'vsallin' ? 're-jam' : 'jam'} range: <b>${S.vrange}%</b> of hands${S.vsrc === 'implied' ? ` <span class="muted">(estimated: top ${S.vx}%)</span>` : ''}${S.eqcall != null ? ` · your calls average <b>${S.eqcall}%</b>` : ''}</p>`));
    else if (S) body.append(h(`<p class="bd-facts">To call you need <b>${S.need}%</b> equity · his range: <b>${S.vrange}%</b> of hands · SPR after a call <b>${S.spr}</b>${S.fe != null ? ` · he folds ~<b>${S.fe}%</b> to a jam` : ''}</p>`));
    // your hand
    let myA = null;
    if (hand && file === e.file && r) { const x = r.h[RD.hands.indexOf(hand)]; if (x && x.length > 1 && x[0] > 0) { let best = -1; r.acts.forEach((a, i) => { if (x[i + 1] > best) { best = x[i + 1]; myA = a === 'allin' ? 'jam' : a; } }); } }
    // grid (own grid when looking at another spot or when there is no grid around)
    let grid = extGrid && !own ? extGrid : null;
    if (own && r) { grid = miniGrid(r, file === e.file && hand ? RD.hands.indexOf(hand) : -1); grid.classList.add('bdgrid'); }
    acts.forEach(a => {
      const T = (fam && fam.blocks && fam.blocks[a]) || gen[a] || {}, av = B.avg && B.avg[a];
      const col = LCOL[BDACT[a]], rng = (B.r[a] || []).join(', ');
      const blk = h(`<div class="bdblk" style="--c:${col}"><div class="bdbh"><span class="bdn">${bdName(a, type)}</span><b>${Math.round(B.pct[a])}%</b><span class="muted">of the hands</span>${myA === a ? `<span class="bdme">${esc(hand)} is here</span>` : ''}${grid ? '<button class="mini bdshow">Show in grid</button>' : ''}</div></div>`);
      blk.append(h(`<p class="bdr"><span class="lab">Mostly</span> ${rng ? `<span class="hk">${esc(rng)}</span>` : '<span class="muted">no hand plays it most of the time — only as a mix</span>'}</p>`));
      const mx = (B.mx && B.mx[a]) || [];
      if (mx.length) blk.append(h(`<p class="bdr"><span class="lab">Sometimes</span> ${mx.slice(0, 12).map(([hd, p]) => `<span class="hk">${esc(hd)}</span> ${p}%`).join(', ')}${mx.length > 12 ? ' …' : ''}</p>`));
      const gs = (B.top[a] || []).map(g => { const m = B.g[g]; return m ? `<span class="bdchip" title="${esc(bdMixTxt(m[1], type))}">${esc(BDGL[g] || g)} <b>${m[1][a] || 0}%</b></span>` : ''; }).join('');
      if (gs) blk.append(h(`<div class="bdgs"><span class="lab">Groups</span> ${gs}</div>`));
      if (av) {
        const L = av[0] == null ? [] : [`avg equity ${type === 'rfi' ? 'vs the hands that play on' : 'vs his range'} <b>${av[0]}%</b>`];
        if (av[1] != null && a !== 'fold') L.push(`EV ≈ <b>${av[1] > 0 ? '+' : ''}${av[1]}bb</b>`);
        if (a === 'jam' && av[2] != null) L.push(`${type === 'rfi' ? 'everybody folds' : 'he folds'} ~<b>${av[2]}%</b> to it`);
        if ((a === 'jam' || a === 'raise') && av[3]) L.push(`your cards remove ~<b>${av[3]}%</b> of his calls`);
        if (L.length) blk.append(h(`<p class="bdavg">${L.join(' · ')}</p>`));
      }
      const tx = h('<div class="bdt"></div>');
      if (T.why) tx.append(h(`<p><b>Why these hands.</b> ${bdFill(T.why, B, S)}</p>`));
      if (T.look) tx.append(h(`<p><b>What you want.</b> ${bdFill(T.look, B, S)}</p>`));
      if (T.mix) { const mt = bdFill(T.mix, B, S); if (mt.trim()) tx.append(h(`<p><b>Mixes.</b> ${mt}</p>`)); }
      if (T.err) tx.append(h(`<p class="bderr"><b>Common mistake.</b> ${bdFill(T.err, B, S)}</p>`));
      blk.append(tx);
      const sb = $('.bdshow', blk);
      if (sb && r) sb.onclick = (ev) => {
        ev.stopPropagation(); const on = hl !== a; hl = on ? a : null;
        el.querySelectorAll('.bdshow').forEach(b => b.classList.toggle('on', false)); if (on) sb.classList.add('on');
        const j = r.acts.indexOf(BDACT[a]); const cells = [...grid.querySelectorAll('.mc')];
        cells.forEach((c, kk) => { const x = r.h[kk]; c.classList.toggle('dim', on && !(x && x.length > 1 && x[0] > 0 && x[j + 1] >= 15)); });
        if (!own) { const b = grid.getBoundingClientRect(); if (on && (b.top > window.innerHeight - 80 || b.bottom < 60)) grid.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
      };
      body.append(blk);
    });
    if (own && grid) { const gw = h('<div class="bdgw"><p class="muted" style="font-size:12px;margin:8px 0 4px">This range (tap "Show in grid" on an action)</p></div>'); gw.append(grid); body.append(gw); }
    if (hand && file === e.file) { const g = bdGroup(hand), m = B.g[g]; if (m) body.append(h(`<p class="bd-my"><span class="hk">${esc(hand)}</span> belongs to <b>${esc(BDGL[g])}</b>: here that group plays ${esc(bdMixTxt(m[1], type))} (% of its combos).</p>`)); }
    // what changes with the stack
    const st = h(`<div class="bdsec"><p class="bd-s">What changes with the stack</p><div class="bdsw"></div></div>`), sw = $('.bdsw', st);
    (B.stk || []).forEach(([s, f, p]) => {
      const c = h(`<button class="chip small${f === file ? ' on' : ''}">${s}bb<small>${BDA.filter(a => p[a] != null && p[a] >= 1).map(a => `${bdName(a, type)[0]}${p[a]}`).join(' ')}</small></button>`);
      c.onclick = () => { if (f !== file) render(f); }; sw.append(c);
    });
    const shifts = (L, s2) => L && L.length ? `<p class="bdshift"><b>${B.stack}bb → ${s2}bb:</b></p><ul class="bdsl">${L.map(([g, m1, m2]) => `<li>${esc(BDGL[g] || g)}: ${esc(bdMixTxt(m1, type))} → <b>${esc(bdMixTxt(m2, type))}</b></li>`).join('')}</ul>` : '';
    const sh = shifts(B.up, B.ups) + shifts(B.dn, B.dns);
    st.append(h(`<div>${sh || '<p class="muted" style="font-size:13px">No group changes by 20 points or more versus the neighbouring stacks.</p>'}</div>`));
    if (fam && fam.stack) st.append(h(`<p class="bdt1">${bdFill(fam.stack, B, S)}</p>`));
    body.append(st);
    // and against other openers / 3-bettors
    if (B.riv && B.riv.length) {
      const rv = h(`<div class="bdsec"><p class="bd-s">${{ vsrfi: 'Against other openers', vs3bet: 'Against other 3-bettors', rfi: 'From the other seats', vsopenjam: 'Against other jammers', vsallin: 'Against other re-jammers' }[type] || 'Other spots'} (${B.stack}bb)</p><div class="bdsw"></div></div>`), rw = $('.bdsw', rv);
      [[type === 'rfi' ? B.pos : B.vs, file, Object.fromEntries(Object.entries(B.pct).map(([a, v]) => [a, Math.round(v)]))], ...B.riv].sort((p, q) => POS.indexOf(p[0]) - POS.indexOf(q[0])).forEach(([v, f, p]) => {
        const c = h(`<button class="chip small${f === file ? ' on' : ''}">${esc(POS_LABEL[v] || v)}<small>${BDA.filter(a => p[a] != null && p[a] >= 1).map(a => `${bdName(a, type)[0]}${p[a]}`).join(' ')}</small></button>`);
        c.onclick = () => { if (f !== file) render(f); }; rw.append(c);
      });
      if (fam && fam.rival) rv.append(h(`<p class="bdt1">${bdFill(fam.rival, B, S)}</p>`));
      body.append(rv);
    }
    if (fam) {
      if (fam.rules && fam.rules.length) body.append(rulesBox(fam.rules.filter(c => codeInfo(c))));
      const les = (fam.lessons || []).filter(id => FBY[id]);
      if (les.length) { const lr = h('<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:8px"></div>'); les.forEach(id => lr.append(h(`<a class="btn ghost small" href="#/ficha/${encodeURIComponent(id)}">Lesson: ${esc(FBY[id].title.split(' - ')[0].slice(0, 60))}</a>`))); body.append(lr); }
    } else body.append(h('<p class="muted bdgen">General notes for this kind of spot. Detailed coach notes for this exact spot are being added in the next updates.</p>'));
    body.append(h('<p class="muted bdfn">% = share of the hands that reach this spot. EV in big blinds vs folding (estimate; play after the flop is not simulated). Hands in a group can split between actions: tap a group for its mix.</p>'));
    body.querySelectorAll('.bdchip').forEach(c => c.onclick = () => { c.classList.toggle('open'); if (c.classList.contains('open')) c.setAttribute('data-m', c.title); });
  };
  el.linkGrid = (g) => { extGrid = g; render(e.file); };
  el.render = render;
  render(e.file);
  return el;
}

// ================= AJUSTES =================
// v1.26.0: palette for the 4 aggressive roles (all-in / 3-bet x value / bluff). 3-bet colours are also used for 4-bets, opens and iso-raises.
function vbSettings(box) {
  const ROWS = [['JV', 'All-in — value', '99 jams to get called by worse'], ['JB', 'All-in — bluff', '44 jams to make better hands fold'], ['RV', '3-bet — value', 'also 4-bet / open / iso-raise for value'], ['RB', '3-bet — bluff', 'also 4-bet bluff / open to steal']];
  const paint = () => {
    box.innerHTML = '';
    box.append(h('<p class="muted" style="font-size:13px;margin:0 0 8px">Pick the colours of the 13×13 grids (Trainer, Ranges, See chart, Fix leaks). Call, fold and trap keep their colours.</p>'));
    ROWS.forEach(([k, lab, hint]) => {
      const row = h(`<div class="vbsrow"><div class="vbsl"><i class="vbsw big" style="background:${VBC[k]}"></i><div><b>${lab}</b><br><span class="muted" style="font-size:12px">${hint}</span></div>
        <label class="mini vbpick2">Custom…<input type="color" value="${VBC[k]}"></label></div><div class="vbsp"></div></div>`);
      const set = (c) => { const P = store.get('vbpal', {}) || {}; P[k] = c; store.set('vbpal', P); vbApplyPal(); paint(); };
      $('input', row).onchange = (ev) => set(ev.target.value);
      VBPAL.forEach(c => { const b = h(`<button class="vbdot${c.toLowerCase() === VBC[k].toLowerCase() ? ' on' : ''}" style="background:${c}" title="${c}" aria-label="${c}"></button>`); b.onclick = () => set(c); $('.vbsp', row).append(b); });
      box.append(row);
    });
    const pv = h(`<div class="vbprev"><span class="muted" style="font-size:12px">Preview</span><div class="mgrid vbon vbpv">${[['99', 'JV'], ['44', 'JB'], ['KK', 'RV'], ['A5s', 'RB'], ['AJs', 'C'], ['72o', 'F']].map(([hd, c]) => `<div class="mc${vbLight(c) ? ' lt' : ''}"><div class="fl" style="height:100%;background:${VBC[c]}"></div><span>${hd}</span></div>`).join('')}</div></div>`);
    box.append(pv);
    const rs = h('<button class="btn ghost" style="margin-top:10px">Back to the default colours</button>');
    rs.onclick = () => { store.set('vbpal', {}); vbApplyPal(); paint(); }; box.append(rs);
  };
  paint();
}
// v1.27.0: blank canvas — erase the user's own data (hands, leaks, bankroll, trainer progress, notes) but keep the imported course
const ZERO_KEEP = ['dark', 'wide', 'vbcol2', 'vbpal', 'pzoom', 'lbmode', 'rvmode', 'bdc', 'whyc'];   // look & feel only
async function zeroAll() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('pmc_') && !ZERO_KEEP.includes(k.slice(4))) keys.push(k); }
  keys.forEach(k => localStorage.removeItem(k));
  try { sessionStorage.removeItem('pmc_nav'); } catch (e) {}
  for (const st of ['hands', 'tours']) { try { await idb(st, 'readwrite', s => { s.clear(); }); } catch (e) { console.warn(e); } }
  return keys.length;
}
function zeroSettings(box) {
  box.append(h(`<p class="muted" style="font-size:13px;margin:0 0 8px">Erase everything you added on this device and start with a blank app: imported hands and leaks (study plan included), bankroll numbers, trainer progress and sessions, mastered rules, notes, favourites and history. The course (ranges, lessons, playbook, videos) stays — no need to re-import. Your colours, dark mode and layout stay too.</p>`));
  const b = h('<button class="btn" style="background:#8E2B2B;border-color:#8E2B2B;color:#fff">Start from scratch…</button>');
  b.onclick = async () => {
    if (!confirm('Erase ALL your data on this device (hands, leaks, bankroll, trainer progress, notes)?\n\nThe course stays. This cannot be undone.')) return;
    if (!confirm('Last check: erase everything and start from zero?')) return;
    b.disabled = true; b.textContent = 'Erasing…';
    await zeroAll();
    location.hash = '#/home'; location.reload();
  };
  box.append(b);
}
async function viewSettings(m) {
  const imported = await getMeta('importedAt').catch(() => null);
  const mediaN = await getMeta('mediaCount').catch(() => null);
  const mParts = (await getMeta('mediaParts').catch(() => null)) || {};
  const mOf = Object.values(mParts)[0] ? Object.values(mParts)[0].of : 0;
  const mDone = Object.keys(mParts).map(Number).sort((a, b) => a - b);
  let persisted = false, usage = '';
  try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) {}
  try { if (navigator.storage && navigator.storage.estimate) { const est = await navigator.storage.estimate(); usage = (est.usage / 1048576).toFixed(0) + ' MB used'; } } catch (e) {}
  m.append(h(`<div class="card"><h2>Settings</h2>
    ${ready() ? `<p><b>${FICHAS.length}</b> lessons · <b>${Object.keys(RULE).length}</b> rules · <b>${RINDEX.length}</b> ranges${imported ? ' · imported on ' + new Date(imported).toLocaleDateString('en-GB') : ''}.</p>
    <p class="muted">Data built: ${esc(MAN && MAN.built || '')} · Playbook: ${PB ? pbItems().length + ' tips' : 'not in this zip'} · App v${VERSION}</p>` : '<p>No data imported yet.</p>'}
    <p class="muted">${usage}${usage ? ' · ' : ''}${persisted ? 'Storage protected ✓' : 'Add the app to your Home Screen so the iPad does not delete the data.'}</p>
    <div class="row" style="margin-top:14px">
      <button class="btn" id="s-imp">${ready() ? 'Re-import data' : 'Import data'}</button>
      <button class="btn" id="s-med">${mediaN ? 'Re-import course images' : 'Import course images'}</button>
    </div>
    <p class="muted" style="font-size:13px">Course images (PokerMasterclassCoach_MEDIA.zip): ${mediaN ? '<b>' + mediaN + '</b> images imported' + (mOf ? ` · parts ${mDone.join(', ')} of ${mOf}${mDone.length >= mOf ? ' ✓' : ' — import the missing parts'}` : '') : 'not imported yet — import the PokerMasterclassCoach_MEDIA_1ofN … NofN zips one by one (each adds to the previous ones).'}</p>
    <h3>Progress</h3>
    <div class="row">
      <button class="btn ghost" id="s-k">Reset mastered rules (${KNOWN.size})</button>
      <button class="btn ghost" id="s-t">Reset trainer progress (by month / all time)…</button>
      <button class="btn ghost" id="s-p">Reset study path (${DONE.size})</button>
    </div>
    <h3>Value / Bluff colors</h3><div id="s-vb"></div>
    <h3>Start from scratch</h3><div id="s-zero"></div>
    <p class="muted" style="font-size:12px;margin-top:18px">Poker Masterclass Coach · v${VERSION}</p></div>`));
  vbSettings($('#s-vb'));
  zeroSettings($('#s-zero'));
  $('#s-imp').onclick = runImport; $('#s-med').onclick = runImport;
  $('#s-k').onclick = () => { if (confirm('Clear all rules marked as mastered?')) { KNOWN.clear(); saveKnown(); rerender(); } };
  $('#s-p').onclick = () => { if (confirm('Clear the lessons marked as studied?')) { DONE.clear(); saveDone(); rerender(); } };
  $('#s-t').onclick = () => trainerResetModal();
}

// ---------- arranque ----------
async function boot() {
  setDark(store.get('dark', false));
  wideTop(); document.body.classList.toggle('wide', WIDE.v); $('#lb-wide').onclick = () => setWide(!WIDE.v); wideLabel($('#lb-wide'));   // v1.21.0
  $('#lb-close').onclick = () => { $('#lightbox').classList.add('hidden'); lbEntry = null; };
  $('#lb-mode').onclick = () => { LBMODE.v = LBMODE.v === 'smart' ? 'full' : 'smart'; store.set('lbmode', LBMODE.v); lbZoom = 1; paintLB(); };
  $('#m-close').onclick = closeModal;
  $('#modal').addEventListener('click', ev => { if (ev.target.id === 'modal') closeModal(); });
  $('#darkfab').onclick = () => setDark(!document.body.classList.contains('dark'));
  $('#navback').onclick = goBack;
  $('#navhome').onclick = () => go('#/home');
  $('#zin').onclick = () => setZoom(0.1); $('#zout').onclick = () => setZoom(-0.1); $('#zpct').onclick = () => setZoom(0);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') { if (!$('#lightbox').classList.contains('hidden')) $('#lb-close').click(); else closeModal(); } });
  $('#lb-zoom-in').onclick = () => zoomLB(0.5);
  $('#lb-zoom-out').onclick = () => zoomLB(-0.5);
  try { const d = await getMeta('data'); if (d && d.principles) loadData(d); } catch (e) { console.warn(e); }
  window.addEventListener('hashchange', route);
  route();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
boot();

// ================================================================ COURSE (v1.13.0): one teaching path, search, touch glossary
// path.json = levels -> modules -> lessons {level, module, order, short_title, learn, why_now, prereq[], mental}
// glossary.json = {term: plain explanation}; keys.json / captions.json are optional (filled by later steps of the plan).
function plLevel(n) { return PJ && PJ.levels ? PJ.levels.find(l => l.level === n) : null; }
function plShort(f) { return f.pl && f.pl.short_title ? f.pl.short_title : f.title; }
function plMissing(f) { return (f.pl && f.pl.prereq || []).filter(id => FBY[id] && !DONE.has(id)); }
function plNext(f) { const j = PATH.indexOf(f); return j < 0 ? null : PATH.slice(j + 1).find(x => !DONE.has(x.id)) || PATH[j + 1] || null; }
function mdLite(s) { return cardsHTML(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'); }

function viewPath(m) {
  const L = pathList();
  if (!PJ) { m.append(h('<div class="card empty">This data zip has no course path yet. Re-import the latest PokerMasterclassCoach_DATA.zip in Settings.</div>')); return; }
  const nextF = L.find(f => !DONE.has(f.id));
  const nDone = L.filter(f => DONE.has(f.id)).length;
  m.append(h('<a class="back" href="#/fichas">‹ Lessons</a>'));
  const top = h(`<div class="card"><h2>Your course</h2>
    <p class="muted" style="margin:0 0 10px">All ${L.length} lessons in one path, from the language of poker to exploits: ${PJ.levels.length} levels, ${PJ.modules.length} modules. Each module starts with the idea, then a simple system, then real hands and solver studies. Mental-game lessons close each level.</p>
    <div class="pbar big"><div style="width:${100 * nDone / Math.max(1, L.length)}%"></div></div>
    <p style="margin:8px 0"><b>${nDone}</b> of ${L.length} studied</p>
    ${nextF ? `<a class="btn" href="#/ficha/${encodeURIComponent(nextF.id)}" id="cont">▶ ${nDone ? 'Continue' : 'Start'}: ${esc(plShort(nextF))}</a>
      ${nextF.pl && nextF.pl.learn ? `<p class="muted" style="font-size:13px;margin:8px 0 0">${esc(nextF.pl.learn)}</p>` : ''}` : '<p>🎉 You have studied every lesson.</p>'}
    <div class="row" style="margin-top:10px;gap:8px"><a class="btn ghost small" href="#/search">🔍 Search everything</a><a class="btn ghost small" href="#/glossary">📖 Glossary</a></div></div>`);
  m.append(top);
  const c = $('#cont', top); if (c) c.onclick = () => { lastList = L; store.set('fromPath', true); };
  PJ.levels.forEach(Lv => {
    const fs = L.filter(f => f.pl && f.pl.level === Lv.level); if (!fs.length) return;
    const k = fs.filter(f => DONE.has(f.id)).length;
    const d = h(`<details class="master plv"${nextF && nextF.pl && nextF.pl.level === Lv.level ? ' open' : ''}><summary><span class="code">L${Lv.level}</span><span>${esc(Lv.title.replace(/^Level \d+ · /, ''))}</span><span class="cnt2">${k}/${fs.length}</span></summary>
      <p class="plintro">${esc(Lv.intro || '')}</p></details>`);
    Lv.modules.forEach(mid => {
      const M = PJ.modules.find(x => x.id === mid); if (!M) return;
      const ms = M.lessons.map(id => FBY[id]).filter(Boolean); if (!ms.length) return;
      const mk = ms.filter(f => DONE.has(f.id)).length;
      const mb = h(`<div class="plmod"><div class="plmh"><b>${esc(M.title)}</b><span class="muted">${mk}/${ms.length}</span></div>
        <details class="plmi"><summary>About this module</summary><p>${esc(M.intro || '')}</p></details></div>`);
      ms.forEach((f, i) => {
        const miss = plMissing(f).filter(id => id !== (ms[i - 1] || {}).id && id !== (PATH[PATH.indexOf(f) - 1] || {}).id);
        const a = h(`<a class="pathrow${DONE.has(f.id) ? ' done' : ''}${f === nextF ? ' next' : ''}" href="#/ficha/${encodeURIComponent(f.id)}">
          <span class="ck">${DONE.has(f.id) ? '✓' : f.pl.order || i + 1}</span><span class="pt">${esc(plShort(f))}<small>${esc(f.course)} · ${esc(f.title).slice(0, 80)}${miss.length ? ` · <span class="plneed">first: ${miss.map(id => esc(plShort(FBY[id]))).join(', ')}</span>` : ''}</small></span>
          ${f.pl.mental ? '<span class="bd">Mental</span>' : `<span class="bd ${esc(f.value)}">${f.value === 'A' ? 'Core' : f.value === 'B' ? 'Useful' : 'Intro'}</span>`}</a>`);
        a.onclick = () => { lastList = L; store.set('fromPath', true); };
        mb.append(a);
      });
      d.append(mb);
    });
    m.append(d);
  });
}
// lesson header / footer for the course path (used by viewFicha)
function plHead(f, fromPath) {
  if (!f.pl || !f.pl.mod) return '';
  const Lv = plLevel(f.pl.level), M = f.pl.mod, miss = plMissing(f);
  const first = f.pl.k === 1;
  return `<div class="plcrumb">${Lv ? esc(Lv.title) : ''} › ${esc(M.title)} · lesson ${f.pl.k} of ${f.pl.kn}${fromPath ? ` · #${PATH.indexOf(f) + 1} of ${PATH.length}` : ''}</div>
    ${first && M.intro ? `<div class="card plmodcard"><b>New module: ${esc(M.title)}</b><p>${esc(M.intro)}</p></div>` : ''}
    ${f.pl.learn || f.pl.why_now ? `<div class="card pllearn">${f.pl.learn ? `<p>${esc(f.pl.learn)}</p>` : ''}${f.pl.why_now ? `<p class="muted"><b>Why now.</b> ${esc(f.pl.why_now)}</p>` : ''}</div>` : ''}
    ${miss.length ? `<div class="card plwarn">Before this lesson, study: ${miss.map(id => `<a href="#/ficha/${encodeURIComponent(id)}">${esc(plShort(FBY[id]))}</a>`).join(' · ')}</div>` : ''}`;
}
function plFoot(f) {
  if (!f.pl || !PJ) return '';
  const n = plNext(f); if (!n) return '';
  return `<a class="card plnext" href="#/ficha/${encodeURIComponent(n.id)}"><small>Next in the course</small><b>${esc(plShort(n))}</b>${n.pl && n.pl.learn ? `<span>${esc(n.pl.learn)}</span>` : ''}</a>`;
}

// ---------------------------------------------------------------- search everything  #/search
var SRCH = { q: store.get('srch', ''), all: {} };
function viewSearch(m) {
  m.append(h('<h2>Search</h2>'));
  const q = h(`<input class="search" placeholder="Search lessons, rules, Playbook and glossary: ‘squeeze’, ‘SPR’, ‘river overbet’…" value="${esc(SRCH.q)}">`);
  const res = h('<div></div>'); m.append(q, res);
  const lc = {};
  const lessonText = (f) => lc[f.id] || (lc[f.id] = [f.title, plShort(f), f.pl && f.pl.learn, f.spot, FT[f.file], f.explain && Object.values(f.explain).join(' '), KEYX[f.id] && JSON.stringify(KEYX[f.id])].filter(Boolean).join(' ').toLowerCase());
  const paint = () => {
    res.innerHTML = ''; const s = q.value.trim().toLowerCase(); SRCH.q = q.value; store.set('srch', q.value);
    if (s.length < 2) { res.append(h('<p class="muted">Type at least 2 letters.</p>')); return; }
    const W = s.split(/\s+/), hit = (t) => W.every(w => t.includes(w));
    const score = (t, title) => W.reduce((a, w) => a + (title.toLowerCase().includes(w) ? 5 : 0) + Math.min(5, t.split(w).length - 1), 0);
    const groups = [];
    const Ls = pathList().filter(f => hit(lessonText(f))).map(f => ({ s: score(lessonText(f), plShort(f) + ' ' + f.title), el: () => {
      const a = h(`<a class="pathrow${DONE.has(f.id) ? ' done' : ''}" href="#/ficha/${encodeURIComponent(f.id)}"><span class="ck">${DONE.has(f.id) ? '✓' : (PATH.indexOf(f) + 1)}</span><span class="pt">${esc(plShort(f))}<small>${esc(f.course)} · ${esc(f.title)}${f.pl && f.pl.mod ? ' · ' + esc(f.pl.mod.title) : ''}</small></span></a>`);
      a.onclick = () => { lastList = PATH; store.set('fromPath', true); }; return a; } }));
    groups.push(['Lessons', Ls]);
    const Rs = Object.values(RULE).filter(r => hit((r.code + ' ' + r.text + ' ' + (MASTER[r.master] ? MASTER[r.master].title : '') + ' ' + (r.explain ? Object.values(r.explain).join(' ') : '')).toLowerCase()))
      .map(r => ({ s: score((r.text + ' ' + (r.explain ? Object.values(r.explain).join(' ') : '')).toLowerCase(), r.text), el: () => h(`<a class="pathrow" href="${ruleHref(r.master)}"><span class="ck" style="font-size:10px">${esc(r.code)}</span><span class="pt">${esc(r.text)}<small>${esc(MASTER[r.master] ? MASTER[r.master].title : '')}</small></span></a>`) }));
    groups.push(['Rules', Rs]);
    const Ps = pbItems().filter(x => hit((x.it.title + ' ' + x.it.text + ' ' + (x.it.example || '') + ' ' + (x.it.explain ? Object.values(x.it.explain).join(' ') : '')).toLowerCase()))
      .map(x => ({ s: score((x.it.title + ' ' + x.it.text).toLowerCase(), x.it.title), el: () => h(`<a class="pathrow" href="#/playbook/${encodeURIComponent(x.s.id)}"><span class="ck">📘</span><span class="pt">${esc(x.it.title)}<small>${esc(x.s.title)} · ${esc(x.c.title)}</small></span></a>`) }));
    groups.push(['Playbook', Ps]);
    const Gs = Object.entries(GLOSS).filter(([t, d]) => hit((t + ' ' + d).toLowerCase())).map(([t, d]) => ({ s: score((t + ' ' + d).toLowerCase(), t) + (t.toLowerCase() === s ? 50 : 0), el: () => h(`<div class="pathrow"><span class="ck">📖</span><span class="pt">${esc(t)}<small>${esc(d)}</small></span></div>`) }));
    groups.unshift(['Glossary', Gs]);
    let n = 0;
    groups.forEach(([name, xs]) => {
      if (!xs.length) return; n += xs.length; xs.sort((a, b) => b.s - a.s);
      const lim = SRCH.all[name] ? xs.length : 8;
      const card = h(`<div class="card" style="margin-top:12px"><h3 style="margin:0 0 4px">${name} <span class="muted">${xs.length}</span></h3></div>`);
      xs.slice(0, lim).forEach(x => card.append(x.el()));
      if (xs.length > lim) { const b = h(`<button class="btn ghost small" style="margin-top:8px">Show all ${xs.length}</button>`); b.onclick = () => { SRCH.all[name] = 1; paint(); }; card.append(b); }
      res.append(card);
    });
    if (!n) res.append(h('<p class="muted">Nothing found. Try fewer or shorter words.</p>'));
    glossify(res);
  };
  let t = null; q.oninput = () => { clearTimeout(t); SRCH.all = {}; t = setTimeout(paint, 180); };
  paint(); setTimeout(() => q.focus(), 50);
}

// ---------------------------------------------------------------- glossary  #/glossary + touch underline
var GL_COMMON = new Set(['range', 'open', 'lead', 'flat', 'cover', 'pool', 'equity', 'exploit', 'tilt', 'bubble', 'bounty', 'limp', 'jam', 'outs', 'nuts', 'lead', 'brick', 'stab', 'induce', 'nudge', 'runout', 'solver', 'multiway', 'linear', 'capped', 'condensed']);
var GLRE = null, GLMAP = {};
function glOn() { return store.get('gloss', true); }
function glBuild() {
  if (GLRE) return GLRE;
  GLMAP = {};
  const terms = Object.keys(GLOSS).filter(t => !/[()]/.test(t) && (/[A-Z0-9\/\- ]/.test(t) || !GL_COMMON.has(t)));
  terms.forEach(t => GLMAP[t.toLowerCase()] = t);
  if (!terms.length) return null;
  const rx = terms.sort((a, b) => b.length - a.length).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  GLRE = { cs: new RegExp('(^|[^A-Za-z0-9])(' + rx + ')(s?)(?![A-Za-z0-9])', 'g'), terms };
  return GLRE;
}
// a term written in lower case in the glossary also matches a capital first letter; acronyms only match exactly
function glFind(word) {
  if (GLOSS[word]) return word;
  const t = GLMAP[word.toLowerCase()]; if (!t) return null;
  if (/[A-Z]/.test(t)) return null;                         // acronym: case must match
  return word.toLowerCase() === t.toLowerCase() ? t : null;
}
function glossify(root) {
  if (!root || !glOn() || !Object.keys(GLOSS).length) return;
  const G = glBuild(); if (!G) return;
  const used = new Set();
  root.querySelectorAll('.gl').forEach(x => used.add(x.dataset.t));
  const skip = 'a,button,input,textarea,select,summary,h1,h2,code,.code,.gl,svg,.chip,.bd,.ck,.lfkpi,.pc,.pcard,script,style,table';
  const ci = new RegExp(G.cs.source, 'gi');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.trim().length > 1 && !(n.parentElement && n.parentElement.closest(skip)) ? 1 : 2 });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach(n => {
    const s = n.nodeValue; let out = '', last = 0, any = false, mm;
    ci.lastIndex = 0;
    while ((mm = ci.exec(s))) {
      const word = mm[2], t = glFind(word);
      if (!t || used.has(t)) continue;
      used.add(t); any = true;
      const st = mm.index + mm[1].length;
      out += esc(s.slice(last, st)) + `<span class="gl" data-t="${esc(t)}" role="button" tabindex="0">${esc(word + mm[3])}</span>`;
      last = st + word.length + mm[3].length;
    }
    if (!any) return;
    const sp = document.createElement('span'); sp.innerHTML = out + esc(s.slice(last));
    n.replaceWith(...sp.childNodes);
  });
}
function glPop(el) {
  glClose();
  const t = el.dataset.t, d = GLOSS[t]; if (!d) return;
  const p = h(`<div class="glpop" role="dialog"><b>${esc(t)}</b><p>${esc(d)}</p><a href="#/glossary">Open the glossary ›</a></div>`);
  document.body.append(p);
  const r = el.getBoundingClientRect(), W = Math.min(320, window.innerWidth - 20);
  p.style.width = W + 'px';
  p.style.left = Math.max(10, Math.min(window.innerWidth - W - 10, r.left + r.width / 2 - W / 2)) + window.scrollX + 'px';
  const below = r.bottom + 8, ph = p.offsetHeight;
  p.style.top = (below + ph > window.innerHeight - 10 && r.top - ph - 8 > 10 ? r.top - ph - 8 : below) + window.scrollY + 'px';
}
function glClose() { document.querySelectorAll('.glpop').forEach(x => x.remove()); }
document.addEventListener('click', ev => {
  const g = ev.target.closest && ev.target.closest('.gl');
  if (g) { ev.preventDefault(); ev.stopPropagation(); glPop(g); return; }
  if (!(ev.target.closest && ev.target.closest('.glpop'))) glClose();
}, true);
document.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.classList && ev.target.classList.contains('gl')) glPop(ev.target); if (ev.key === 'Escape') glClose(); });
window.addEventListener('hashchange', glClose);

function viewGlossary(m) {
  const T = Object.keys(GLOSS).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  m.append(h(`<h2>Glossary</h2><p class="muted" style="margin-top:0">${T.length} words and abbreviations used in the lessons, in plain language. In the lessons, the first time a word appears it is underlined: tap it to see this explanation.</p>`));
  const tg = h(`<label class="row" style="gap:8px;margin:6px 0 10px"><input type="checkbox" ${glOn() ? 'checked' : ''}> Underline glossary words in lessons</label>`);
  $('input', tg).onchange = (e) => store.set('gloss', e.target.checked);
  const q = h('<input class="search" placeholder="Find a word: ‘SPR’, ‘blocker’, ‘ICM’…">');
  const list = h('<div class="card glist"></div>');
  m.append(tg, q, list);
  const paint = () => { const s = q.value.trim().toLowerCase(); list.innerHTML = '';
    const xs = T.filter(t => !s || (t + ' ' + GLOSS[t]).toLowerCase().includes(s));
    let L0 = ''; xs.forEach(t => { const L = /[a-z]/i.test(t[0]) ? t[0].toUpperCase() : '#'; if (L !== L0 && !s) { list.append(h(`<div class="ghead">${L}</div>`)); L0 = L; }
      list.append(h(`<div class="glrow"><b>${esc(t)}</b><span>${esc(GLOSS[t])}</span></div>`)); });
    if (!xs.length) list.append(h('<p class="muted">No word matches.</p>')); };
  q.oninput = paint; paint();
}
