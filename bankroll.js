/* Poker Masterclass Coach — BANKROLL (v1.12.0)
   Phase 1 of the user's Excel BR-M-New.xlsx: sheets "Dashboard" + "STAKES".
   Phase 2 (v1.12.0, at the end of this file): sheets "Mtt Selection" + "Action Selling 2".
   - The monthly bankroll is typed by the user (it includes deposits, withdrawals, rakeback and other rooms).
   - MTTs / ITM / final tables / results come automatically from GGPoker "Tournament summary" files
     (they are inside the same zips as the hand histories). Months without summaries use the numbers typed by hand.
   - ITM = cashed the regular prize. Bounties are apart: in PKO the summary only gives prize + bounties together,
     so a PKO counts as ITM when the finishing place is inside the paid places (default top 12% of the field,
     editable), and each tournament can be corrected by hand (and its bounty money typed from PokerCraft).
   - Final table = finishing place <= the table size of that tournament (read from its hand histories, 9 if unknown).
   - ¥ (CNY, APL Series) -> $ with a fixed, editable rate. */
'use strict';

const BR_FIELDS = [   // [key, name, players label, min players]
  ['mega', 'Mega', '5000+ players', 5000], ['high', 'High', '2001-4999 players', 2001], ['ml', 'Medium / Large', '1001-2000 players', 1001],
  ['med', 'Medium', '501-1000 players', 501], ['small', 'Small', '0-500 players', 0]];
const BR_MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BR_QUOTE = 'Breathe. Follow the plan. Decisions come from the numbers, not from the last session.';
// defaults = the user's Excel (BR-M-New.xlsx, STAKES), 2026
const BR_DEF = {
  years: { 2026: { start: 100, bk: [100, 373, 686, 944, 1085, 1730, 1803, 1803, 2097, 2409, 1960, 1910],
    mtts: [0, 392, 669, 676, 636, 496, 318, 0, 95, 264, 409, null], itm: [0, 71, 110, 129, 110, 94, 46, 0, 17, 49, 56, null], ft: [0, 9, 13, 13, 16, 14, 9, 0, 4, 8, 4, null] } },
  current: 1910, bi: { mega: 1000, high: 750, ml: 600, med: 500, small: 400 }, cny: 6.9, pkoPaid: 12, ftDefault: 9, itmOv: {}, bounty: {}, tab: 'dashboard', ty: null, tm: null, tf: 'all' };
const BR = Object.assign(JSON.parse(JSON.stringify(BR_DEF)), store.get('br', {}));
const saveBR = () => store.set('br', BR);
const brField = (n) => BR_FIELDS.find(f => n >= f[3]) || BR_FIELDS[4];
const brMoney = (v, sign) => v == null || isNaN(v) ? '–' : (sign && v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', Math.abs(v) < 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
const brPct = (v, d = 1) => v == null || isNaN(v) || !isFinite(v) ? '–' : (v * 100).toFixed(d) + '%';
function brY(y) {
  y = String(y);
  if (!BR.years[y]) { const prev = BR.years[String(+y - 1)]; const last = prev ? [...prev.bk].reverse().find(v => v != null) : null;
    BR.years[y] = { start: last != null ? last : 0, bk: Array(12).fill(null), mtts: Array(12).fill(null), itm: Array(12).fill(null), ft: Array(12).fill(null) }; }
  return BR.years[y];
}

// ---------------------------------------------------------------- summaries (parser)
const BR_SUM_RE = /^﻿?(?:PokerStars )?Tournament #\d+,[^\n]*\n\s*Buy-?In:/i;
function brIsSummary(txt) { return BR_SUM_RE.test(String(txt).replace(/\r/g, '').slice(0, 400)); }
function brParseSummary(txt) {
  const t = String(txt).replace(/\r/g, '').replace(/^﻿/, '');
  const head = t.split('\n')[0];
  const stars = /^PokerStars/i.test(head);
  let m = head.match(/Tournament #(\d+),\s*(.*)$/); if (!m) return null;
  const tid = m[1]; let name = m[2];
  if (!stars) name = name.replace(/,\s*(Hold'?em|Omaha|PLO)[^,]*$/i, '').trim();
  const bl = (t.match(/^\s*Buy-?In:\s*(.+)$/mi) || [])[1] || '';
  const amts = [...bl.matchAll(/([$¥€£])\s?([\d.,]+)/g)];
  const cur = amts.length ? amts[0][1] : '$';
  const bi = amts.reduce((s, a) => s + LFP.num(a[2]), 0);
  const n = LFP.num((t.match(/^\s*([\d,]+)\s+[Pp]layers/m) || [])[1]);
  const pool = LFP.num((t.match(/Total Prize Pool:\s*[$¥€£]?\s?([\d.,]+)/i) || [])[1]);
  const d = LFP.date((t.match(/Tournament started\s+([^\n\[]+)/i) || [])[1] || '');
  let place = null, won = 0;
  m = t.match(/^(\d+)(?:st|nd|rd|th)\s*:\s*Hero,\s*[$¥€£]?\s?([\d.,]+)/m);
  if (m) { place = +m[1]; won = LFP.num(m[2]); }
  m = t.match(/You finished (?:the tournament )?in (\d+)(?:st|nd|rd|th)/i); if (m) place = +m[1];
  m = t.match(/received a total of\s*[$¥€£]?\s?([\d.,]+)/i) || t.match(/You received\s*[$¥€£]?\s?([\d.,]+)/i); if (m) won = LFP.num(m[1]);
  const re = +((t.match(/You made (\d+) re-?entr/i) || [])[1] || 0);
  if (!d || !place || !n) return null;        // tournament still running or unknown format
  const z = (v) => String(v).padStart(2, '0');
  const room = stars ? 'PokerStars' : 'GGPoker';
  return { id: room + ':' + tid, room, tid, name, cur, bi: Math.round(bi * 100) / 100, ent: 1 + re, n, pool, place, won,
    date: `${d.y}-${z(d.mo)}-${z(d.d)}`, ts: Date.UTC(d.y, d.mo - 1, d.d, d.h, d.mi, d.s), pko: LF_PKO.test(name) };
}

// ---------------------------------------------------------------- storage
let BT = null, BTMAX = {}, BHT = {};   // BHT (v1.16.0) = tournaments seen in your hand histories: 'room:tid' -> {name, date, n hands}
async function brLoad(force) {
  if (BT && !force) return BT;
  try { BT = ((await idb('tours', 'readonly', s => s.getAll())) || []).sort((a, b) => a.ts - b.ts); } catch (e) { console.warn(e); BT = []; }
  BTMAX = (await getMeta('brtmax').catch(() => null)) || null;
  BHT = (await getMeta('brhtours').catch(() => null)) || null;
  if (!BTMAX || !BHT) {   // first run after an update: rebuild from the hands already imported (one by one, low memory)
    const tm = {}, ht = {};
    const each = (H) => { if (!H.tour) return; const k = H.room + ':' + H.tour; if (H.max) tm[k] = Math.max(tm[k] || 0, H.max);
      const o = ht[k] || (ht[k] = { name: H.tname || '', date: H.date, n: 0 }); o.n++; if (H.date < o.date) o.date = H.date; };
    try { if (typeof lfEachHand === 'function') await lfEachHand(each); else ((await idb('hands', 'readonly', s => s.getAll())) || []).forEach(each); } catch (e) { console.warn(e); }
    if (!BTMAX) { BTMAX = tm; await setMeta('brtmax', BTMAX).catch(() => {}); }
    if (!BHT) { BHT = ht; await setMeta('brhtours', BHT).catch(() => {}); }
  }
  return BT;
}
async function brSaveImport(sums, tmax, htours) {
  let added = 0, dup = 0;
  const have = new Set(((await idb('tours', 'readonly', s => s.getAllKeys())) || []));
  const neu = sums.filter(x => { if (have.has(x.id)) { dup++; return false; } have.add(x.id); added++; return true; });
  if (neu.length) await idb('tours', 'readwrite', s => { neu.forEach(x => s.put(x)); });
  const cur = (await getMeta('brtmax').catch(() => null)) || {};
  Object.entries(tmax || {}).forEach(([k, v]) => { cur[k] = Math.max(cur[k] || 0, v); });
  await setMeta('brtmax', cur).catch(() => {});
  if (htours && Object.keys(htours).length) {
    const ht = (await getMeta('brhtours').catch(() => null)) || {};
    Object.entries(htours).forEach(([k, v]) => { const o = ht[k]; if (!o) ht[k] = v; else { o.n = Math.max(o.n, v.n); if (v.date < o.date) o.date = v.date; if (!o.name) o.name = v.name; } });
    await setMeta('brhtours', ht).catch(() => {});
  }
  await brLoad(true);
  return { added, dup };
}
// v1.16.0: tournaments that are in your hand histories but have no Tournament summary (so Bankroll cannot count them)
function brMissing(ym) {
  const have = new Set((BT || []).map(t => t.id));
  return Object.entries(BHT || {}).filter(([k, v]) => !have.has(k) && (!ym || v.date.startsWith(ym))).map(([k, v]) => Object.assign({ k }, v)).sort((a, b) => a.date < b.date ? -1 : 1);
}
const BR_MISS_HOW = 'GGPoker: open PokerCraft → Tournaments → pick the dates → tick the tournaments → <b>Download</b> → choose <b>Tournament summary</b> (not only hand histories). Then import that zip here.';
function brMissingCard(ym) {
  const L = brMissing(ym); if (!L.length) return null;
  const by = {}; L.forEach(x => { const k = x.date.slice(0, 7); by[k] = (by[k] || 0) + 1; });
  const c = h(`<div class="card brmiss" style="margin-top:12px"><h2>⚠️ ${L.length} tournament${L.length > 1 ? 's' : ''} without a summary</h2>
    <p>You have hands from ${L.length > 1 ? 'these tournaments' : 'this tournament'}, but not ${L.length > 1 ? 'their' : 'its'} <b>Tournament summary</b> file, so Bankroll cannot count buy-in, place or prize. ${BR_MISS_HOW}</p>
    <p class="muted" style="font-size:13px">${Object.entries(by).sort().map(([k, v]) => `${BR_MN[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}: <b>${v}</b>`).join(' · ')}</p>
    <details><summary>See the list</summary><div class="brmissl">${L.slice(0, 300).map(x => `<div>${x.date} · ${esc(x.name || 'Tournament')} <span class="muted">#${esc(x.k.split(':')[1])} · ${x.n} hands</span></div>`).join('')}${L.length > 300 ? `<div class="muted">… and ${L.length - 300} more</div>` : ''}</div></details></div>`);
  return c;
}

// ---------------------------------------------------------------- per tournament
function brRate(cur) { return cur === '¥' ? 1 / (+BR.cny || 6.9) : 1; }
function brT(t) {
  const r = brRate(t.cur), paid = Math.max(1, Math.round(t.n * (+BR.pkoPaid || 12) / 100));
  const auto = t.pko ? t.place <= paid : t.won > 0;
  const itm = BR.itmOv[t.id] != null ? !!BR.itmOv[t.id] : auto;
  const tsz = BTMAX[t.room + ':' + t.tid] || +BR.ftDefault || 9;
  const bty = !t.pko ? 0 : BR.bounty[t.id] != null ? +BR.bounty[t.id] : (!itm ? t.won : null);   // null = not split (ITM PKO)
  const cost = t.bi * t.ent * r, won = t.won * r;
  return { t, itm, auto, ov: BR.itmOv[t.id] != null, ft: t.place <= tsz, tsz, paid, cost, won, net: won - cost,
    bounty: bty == null ? null : bty * r, prize: bty == null ? null : (t.won - bty) * r, buyin: t.bi * r, field: brField(t.n) };
}

// ---------------------------------------------------------------- one year = the STAKES sheet
function brYear(y) {
  const Y = brY(y), T = (BT || []).filter(t => t.date.startsWith(y + '-')).map(brT);
  const M = [];
  let prevBk = Y.start;
  for (let i = 0; i < 12; i++) {
    const mk = `${y}-${String(i + 1).padStart(2, '0')}`, tm = T.filter(x => x.t.date.startsWith(mk));
    const auto = tm.length > 0;
    const R = { i, mk, l: BR_MN[i], auto, tours: tm, n: tm.length, bk: Y.bk[i] != null && Y.bk[i] !== '' ? +Y.bk[i] : null, prevBk };
    R.mtts = auto ? tm.reduce((s, x) => s + x.t.ent, 0) : Y.mtts[i];
    R.itm = auto ? tm.filter(x => x.itm).length : Y.itm[i];
    R.ft = auto ? tm.filter(x => x.ft).length : Y.ft[i];
    if (auto) { R.cost = tm.reduce((s, x) => s + x.cost, 0); R.won = tm.reduce((s, x) => s + x.won, 0); R.net = R.won - R.cost;
      R.bounty = tm.reduce((s, x) => s + (x.bounty || 0), 0); R.unsplit = tm.filter(x => x.bounty == null).length;
      R.above = tm.filter(x => R.prevBk != null && x.buyin > R.prevBk / BR.bi[x.field[0]] + 1e-9).length; }
    R.profit = R.bk != null && prevBk != null ? R.bk - prevBk : null;
    R.total = R.bk != null ? R.bk - Y.start : null;
    R.roi = R.bk != null && prevBk ? R.bk / prevBk - 1 : null;
    R.itmPct = R.mtts ? R.itm / R.mtts : null;
    R.ftPct = R.itm ? R.ft / R.itm : null;
    if (R.bk != null) prevBk = R.bk;
    M.push(R);
  }
  // Avg ROI % = running average of Month ROI from the first month that moved (Excel: from Feb)
  const first = M.findIndex(R => (R.mtts || 0) > 0 || (R.roi != null && Math.abs(R.roi) > 1e-9));
  M.forEach((R, i) => { const xs = M.slice(first < 0 ? 0 : Math.min(first, i), i + 1).map(x => x.roi).filter(v => v != null); R.avgRoi = R.roi == null ? null : xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; });
  const last = [...M].reverse().find(R => R.bk != null);
  const sum = (k) => M.reduce((s, R) => s + (+R[k] || 0), 0);
  const S = { y, Y, M, T, start: Y.start, lastBk: last ? last.bk : Y.start, mtts: sum('mtts'), itm: sum('itm'), ft: sum('ft') };
  const played = M.filter(R => (R.mtts || 0) > 0 && R.roi != null);
  S.avgRoiPlayed = played.length ? played.reduce((s, R) => s + R.roi, 0) / played.length : null;
  const pr = M.filter(R => R.profit != null);
  S.best = pr.length ? pr.reduce((a, b) => b.profit > a.profit ? b : a) : null;
  S.worst = pr.length ? pr.reduce((a, b) => b.profit < a.profit ? b : a) : null;
  return S;
}
function brCurrent(S) { return BR.current != null && BR.current !== '' && String(S.y) === String(brYears().slice(-1)[0]) ? +BR.current : S.lastBk; }
function brYears() { const s = new Set(Object.keys(BR.years)); (BT || []).forEach(t => s.add(t.date.slice(0, 4))); return [...s].sort(); }

// ---------------------------------------------------------------- charts (SVG, hover = native title)
function brChart(series, labels, opt = {}) {
  const W = 640, Ht = opt.h || 190, pl = 46, pr = 10, pt = 14, pb = 26, n = labels.length;
  const vals = series.flatMap(s => s.v).filter(v => v != null);
  if (!vals.length) return '<p class="muted">No data yet.</p>';
  let mn = Math.min(0, ...vals), mx = Math.max(...vals); if (opt.bars && mx < 0) mx = 0; if (mx === mn) mx = mn + 1;
  const pad = (mx - mn) * 0.08; mx += pad; if (mn < 0) mn -= pad;
  const cw = (W - pl - pr) / n, X = (i) => pl + cw * (i + 0.5), Y = (v) => pt + (mx - v) * (Ht - pt - pb) / (mx - mn);
  const fmt = opt.fmt || (v => Math.round(v));
  const grid = [mn, 0, mx].filter((v, i, a) => a.indexOf(v) === i).map(v => `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" class="${v === 0 ? 'brzero' : 'lfgl'}"/><text x="${pl - 5}" y="${Y(v) + 4}" text-anchor="end" class="lfax">${fmt(v)}</text>`).join('');
  const labs = labels.map((l, i) => `<text x="${X(i)}" y="${Ht - 7}" text-anchor="middle" class="lfax">${esc(l)}</text>`).join('');
  let marks = '';
  if (opt.bars) {
    const s = series[0], bw = Math.min(30, cw * 0.62);
    s.v.forEach((v, i) => { if (v == null) return; const y0 = Y(0), y1 = Y(v), top = Math.min(y0, y1), hh = Math.max(1.5, Math.abs(y1 - y0));
      const cls = opt.signed ? (v >= 0 ? 'brpos' : 'brneg') : 'brbar';
      marks += `<g><rect x="${X(i) - bw / 2}" y="${top}" width="${bw}" height="${hh}" rx="3" class="${cls}"/><rect x="${X(i) - cw / 2}" y="${pt}" width="${cw}" height="${Ht - pt - pb}" class="brhit"><title>${esc(labels[i])}: ${esc(fmt(v, true))}</title></rect></g>`; });
  } else {
    series.forEach((s, k) => {
      const segs = []; let cur = [];
      s.v.forEach((v, i) => { if (v == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push([X(i), Y(v), v, i]); });
      if (cur.length) segs.push(cur);
      segs.forEach(sg => { marks += `<path d="${sg.map((p, j) => (j ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')}" class="brl brl${k}"/>`; });
      s.v.forEach((v, i) => { if (v != null) marks += `<circle cx="${X(i)}" cy="${Y(v)}" r="4" class="brd brd${k}"><title>${esc(labels[i])} · ${esc(s.name || '')}: ${esc(fmt(v, true))}</title></circle>`; });
    });
  }
  const legend = series.length > 1 ? `<div class="brleg">${series.map((s, k) => `<span><i class="brk${k}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return `${legend}<svg viewBox="0 0 ${W} ${Ht}" class="lfchart brchart" preserveAspectRatio="none">${grid}${marks}${labs}</svg>`;
}

// ---------------------------------------------------------------- views  #/bankroll/<tab>
const BR_TABS = [['dashboard', 'Dashboard'], ['stakes', 'STAKES'], ['tournaments', 'Tournaments'], ['selection', 'Mtt Selection'], ['selling', 'Action Selling'], ['plan', 'Plan & settings'], ['import', 'Import']];
async function viewBankroll(m, args) {
  const tab = args[0] || 'dashboard';
  m.append(h('<h2 style="margin:0">Bankroll</h2>'));
  const tabs = h('<div class="chips lftabs" style="margin:10px 0 12px"></div>');
  BR_TABS.forEach(([k, l]) => tabs.append(h(`<a class="chip small${k === tab ? ' on' : ''}" href="#/bankroll/${k}">${l}</a>`)));
  m.append(tabs);
  const body = h('<div><p class="muted">Loading…</p></div>'); m.append(body);
  const tok = location.hash;
  await brLoad();
  if (location.hash !== tok || !body.isConnected) return;
  body.innerHTML = '';
  const ys = brYears();
  if (!BR.ty || !ys.includes(String(BR.ty))) BR.ty = ys.includes(String(new Date().getFullYear())) ? String(new Date().getFullYear()) : ys[ys.length - 1];
  if (!['import', 'plan', 'selection', 'selling'].includes(tab) && ys.length > 1) {
    const yr = chipRow(ys, String(BR.ty), y => y, y => { BR.ty = y; BR.tm = null; saveBR(); rerender(); });
    yr.prepend(h('<span class="lab">Year</span>')); yr.querySelectorAll('.chip').forEach(x => x.classList.add('small')); body.append(yr);
  }
  ({ dashboard: brDash, stakes: brStakes, tournaments: brTours, selection: brSelection, selling: brSelling, plan: brPlan, import: brImport }[tab] || brDash)(body);
}
function brDash(m) {
  const S = brYear(BR.ty), cur = brCurrent(S);
  const growth = S.start ? cur / S.start - 1 : null;
  m.append(h(`<div class="card brquote">${esc(BR_QUOTE)}</div>`));
  const selc = brSelCounts(cur), tour = S.T, within = tour.filter(x => { const R = S.M[+x.t.date.slice(5, 7) - 1]; return R.prevBk != null && x.buyin <= R.prevBk / BR.bi[x.field[0]] + 1e-9; }).length;
  m.append(h(`<div class="card" style="margin-top:12px"><div class="lfkpi brkpi">
    <div><b>${brMoney(cur)}</b><span>Current bankroll</span><i>Start of ${esc(S.y)}: ${brMoney(S.start)}</i></div>
    <div><b>${brMoney(cur - S.start, true)}</b><span>Profit since the start</span><i>${growth == null ? '' : (growth >= 0 ? '+' : '') + Math.round(growth * 100) + '% growth'}</i></div>
    <div><b>${brPct(S.avgRoiPlayed)}</b><span>Average monthly ROI</span><i>months with tournaments played</i></div>
    <div><b>${S.best ? brMoney(S.best.profit, true) : '–'}</b><span>Best month${S.best ? ' · ' + S.best.l : ''}</span><i>Worst: ${S.worst ? brMoney(S.worst.profit, true) + ' · ' + S.worst.l : '–'}</i></div>
    <div><b>${S.mtts.toLocaleString('en-US')}</b><span>MTTs played</span><i>year total</i></div>
    <div><b>${brPct(S.mtts ? S.itm / S.mtts : null)}</b><span>ITM</span><i>${S.itm.toLocaleString('en-US')} cashes</i></div>
    <div><b>${S.ft}</b><span>Final tables</span><i>${brPct(S.itm ? S.ft / S.itm : null)} of your ITM</i></div>
    <div><b>${selc.play}</b><span>Tournaments you play without selling</span><i>${selc.sell} require selling action · <a href="#/bankroll/selection">Mtt Selection</a></i></div>
    </div><p class="muted" style="font-size:12px;margin:8px 0 0">The last card counts the tournaments of your <a href="#/bankroll/selection">Mtt Selection</a> list with your current bankroll.${tour.length ? ` Your real GG tournaments in ${esc(S.y)}: <b>${within}</b> within your bankroll, <b>${tour.length - within}</b> needed selling action (buy-in above the maximum for their field, with your bankroll at the start of that month).` : ''}</p></div>`));
  // max buy-in by field
  const mb = h(`<div class="card" style="margin-top:12px"><h2>Maximum buy-in you can play, by field size</h2><div class="brfields"></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Current bankroll ÷ number of buy-ins for that field (change them in <a href="#/bankroll/plan">Plan & settings</a>). ABI = average of the five.</p></div>`);
  const fs = $('.brfields', mb); let abi = 0;
  BR_FIELDS.forEach(([k, nm, pl]) => { const v = cur / BR.bi[k]; abi += v / 5; fs.append(h(`<div><span>${nm}</span><b>${brMoney(v)}</b><i>${pl} · ${BR.bi[k]} BI</i></div>`)); });
  fs.append(h(`<div class="abi"><span>ABI</span><b>${brMoney(abi)}</b><i>average</i></div>`));
  m.append(mb);
  // charts
  const L = S.M.map(R => R.l);
  const grid = h('<div class="brgrid"></div>'); m.append(grid);
  const card = (t, html, note) => grid.append(h(`<div class="card"><h3 style="margin:0 0 4px">${t}</h3>${html}${note ? `<p class="muted" style="font-size:12px;margin:4px 0 0">${note}</p>` : ''}</div>`));
  card('Bankroll by month', brChart([{ name: 'Bankroll', v: S.M.map(R => R.bk) }], L, { fmt: (v) => '$' + Math.round(v).toLocaleString('en-US') }));
  card('Profit / loss by month', brChart([{ name: 'Profit', v: S.M.map(R => R.profit) }], L, { bars: true, signed: true, fmt: (v, f) => f ? brMoney(v, true) : '$' + Math.round(v) }), 'Change of your bankroll vs the month before (includes deposits, withdrawals and rakeback).');
  card('ITM % and final-table %', brChart([{ name: 'ITM % (of MTTs)', v: S.M.map(R => R.itmPct == null ? null : R.itmPct * 100) }, { name: 'Final tables (% of ITM)', v: S.M.map(R => R.ftPct == null ? null : R.ftPct * 100) }], L, { fmt: (v) => v.toFixed(Math.abs(v) < 10 ? 1 : 0) + '%' }));
  card('MTTs per month', brChart([{ name: 'MTTs', v: S.M.map(R => R.mtts == null ? null : +R.mtts) }], L, { bars: true }));
}
function brStakes(m) {
  const S = brYear(BR.ty), Y = S.Y, cur = brCurrent(S);
  // buy-in table (top of the STAKES sheet)
  const bt = h(`<div class="card"><h2>Bankroll management</h2><div class="brfields"></div></div>`);
  let abi = 0; BR_FIELDS.forEach(([k, nm, pl]) => { const v = cur / BR.bi[k]; abi += v / 5; $('.brfields', bt).append(h(`<div><span>${nm}</span><b>${brMoney(v)}</b><i>${pl} · ${BR.bi[k]} BI</i></div>`)); });
  $('.brfields', bt).append(h(`<div class="abi"><span>ABI</span><b>${brMoney(abi)}</b><i>total bankroll ${brMoney(cur)}</i></div>`));
  m.append(bt);
  // monthly table
  const c = h(`<div class="card" style="margin-top:12px"><h2>${esc(S.y)} by month</h2><div class="brscroll"><table class="hist brtab"><thead><tr><th></th><th>Starting</th>${BR_MN.map(x => `<th>${x}</th>`).join('')}<th>Year</th></tr></thead><tbody></tbody></table></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Type your bankroll at the end of each month (it includes deposits, withdrawals, rakeback and other rooms). <span class="brauto">auto</span> = counted from your GG tournament summaries; other months use the numbers you typed (editable here).</p></div>`);
  const tb = $('tbody', c);
  const inp = (val, onSet, cls = '') => { const i = h(`<input type="number" inputmode="decimal" class="brin ${cls}" value="${val == null ? '' : val}">`); i.onchange = () => { onSet(i.value === '' ? null : +i.value); saveBR(); rerender(); }; return i; };
  const row = (lab, cells, tot, cls = '') => { const tr = h(`<tr class="${cls}"><th>${lab}</th></tr>`); cells.forEach(x => { const td = h('<td></td>'); typeof x === 'string' ? td.innerHTML = x : td.append(x); tr.append(td); }); tr.append(h(`<td><b>${tot == null ? '' : tot}</b></td>`)); tb.append(tr); };
  row('Bankroll', [inp(Y.start, v => Y.start = v ?? 0), ...S.M.map((R, i) => inp(Y.bk[i], v => Y.bk[i] = v))], brMoney(S.lastBk), 'brbk');
  const pc = (v, d) => v == null ? '' : `<span class="${v >= 0 ? 'brp' : 'brn'}">${d ? brPct(v) : brMoney(v, true)}</span>`;
  row('Monthly profit', ['', ...S.M.map(R => pc(R.profit))], brMoney(S.lastBk - S.start, true));
  row('Total profit', ['', ...S.M.map(R => pc(R.total))], '');
  row('Month ROI %', ['', ...S.M.map(R => pc(R.roi, 1))], '');
  row('Avg ROI %', ['', ...S.M.map(R => pc(R.avgRoi, 1))], brPct(S.avgRoiPlayed));
  const nm = (k, R, i) => R.auto ? `<span class="brauto" title="from ${R.n} GG tournament summaries">${R[k]}</span>` : inp(Y[k][i], v => Y[k][i] = v, 'small');
  row('Total MTTs', ['', ...S.M.map((R, i) => nm('mtts', R, i))], S.mtts.toLocaleString('en-US'), 'brsep');
  row('ITM', ['', ...S.M.map((R, i) => nm('itm', R, i))], S.itm);
  row('ITM %', ['', ...S.M.map(R => R.itmPct == null ? '' : (R.itmPct * 100).toFixed(1) + '%')], S.mtts ? (100 * S.itm / S.mtts).toFixed(1) + '%' : '');
  row('Final tables', ['', ...S.M.map((R, i) => nm('ft', R, i))], S.ft);
  row('FT % (of ITM)', ['', ...S.M.map(R => R.ftPct == null ? '' : (R.ftPct * 100).toFixed(1) + '%')], S.itm ? (100 * S.ft / S.itm).toFixed(1) + '%' : '');
  if (S.M.some(R => R.auto)) {
    row('Tournament result', ['', ...S.M.map(R => R.auto ? pc(R.net) : '')], brMoney(S.M.reduce((s, R) => s + (R.net || 0), 0), true), 'brsep');
    row('Buy-ins paid', ['', ...S.M.map(R => R.auto ? brMoney(R.cost) : '')], brMoney(S.M.reduce((s, R) => s + (R.cost || 0), 0)));
    row('Bounties won', ['', ...S.M.map(R => R.auto ? brMoney(R.bounty) + (R.unsplit ? `<div class="muted" style="font-size:11px">+ ${R.unsplit} PKO cashes not split</div>` : '') : '')], '');
    row('Needed selling action', ['', ...S.M.map(R => R.auto ? (R.above ? `<span class="brn">${R.above}</span>` : '0') : '')], '');
  }
  m.append(c);
  // suggestion for months with summaries but no bankroll typed
  const sug = S.M.filter(R => R.auto && R.bk == null && R.prevBk != null);
  if (sug.length) {
    const s = h('<div class="card" style="margin-top:12px"><h3 style="margin-top:0">Suggested bankroll</h3></div>');
    sug.forEach(R => { const v = Math.round((R.prevBk + R.net) * 100) / 100; const b = h(`<button class="btn ghost small" style="margin:4px 6px 0 0">${R.l}: ${brMoney(v)} — use</button>`);
      b.onclick = () => { Y.bk[R.i] = v; saveBR(); rerender(); }; s.append(b); });
    s.append(h('<p class="muted" style="font-size:12px;margin:8px 0 0">= bankroll of the month before + your GG tournament result. Add deposits, withdrawals, rakeback and other rooms yourself.</p>'));
    m.append(s);
  }
}
function brTours(m) {
  const S = brYear(BR.ty);
  if (!S.T.length) { m.append(h(`<div class="card empty">No tournament summaries for ${esc(BR.ty)} yet. <a href="#/bankroll/import">Import</a> your GGPoker zips: the same files you import for the Leak Finder.</div>`)); const mc = brMissingCard(String(BR.ty)); if (mc) m.append(mc); return; }
  const c = h('<div class="card lffilt"></div>'); m.append(c);
  const months = [...new Set(S.T.map(x => +x.t.date.slice(5, 7)))].sort((a, b) => a - b);
  if (!BR.tm || !months.includes(BR.tm)) BR.tm = months[months.length - 1];
  const r1 = chipRow(months, BR.tm, k => `${BR_MN[k - 1]} (${S.M[k - 1].mtts} entries)`, k => { BR.tm = k; BR.tp = 0; saveBR(); rerender(); }); r1.prepend(h('<span class="lab">Month</span>'));
  const F = { all: 'All', itm: 'ITM', pko: 'PKO', split: 'PKO: type bounties', above: 'Needed selling', ft: 'Final tables' };
  const r2 = chipRow(Object.keys(F), BR.tf, k => F[k], k => { BR.tf = k; BR.tp = 0; saveBR(); rerender(); }); r2.prepend(h('<span class="lab">Show</span>'));
  [r1, r2].forEach(r => { r.querySelectorAll('.chip').forEach(x => x.classList.add('small')); c.append(r); });
  const R = S.M[BR.tm - 1];
  let L = R.tours.slice();
  const lim = (x) => R.prevBk == null ? null : R.prevBk / BR.bi[x.field[0]];
  L = L.filter({ all: () => true, itm: x => x.itm, pko: x => x.t.pko, split: x => x.t.pko && x.itm && x.bounty == null, above: x => lim(x) != null && x.buyin > lim(x) + 1e-9, ft: x => x.ft }[BR.tf] || (() => true));
  const k = h(`<div class="card" style="margin-top:12px"><div class="lfkpi">
    <div><b>${R.mtts}</b><span>entries · ${R.n} tournaments (a re-entry = 1 tournament, 2 entries)</span></div><div><b>${R.itm}</b><span>ITM · ${brPct(R.itmPct)}</span></div>
    <div><b>${R.ft}</b><span>final tables</span></div><div><b>${brMoney(R.cost)}</b><span>buy-ins paid</span></div>
    <div><b>${brMoney(R.won)}</b><span>received (prizes + bounties)</span></div><div><b class="${R.net >= 0 ? 'brp' : 'brn'}">${brMoney(R.net, true)}</b><span>result</span></div></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0"><b>ITM</b> = cashed the regular prize. Normal tournaments: you received money. <b>PKO</b>: the summary mixes prize and bounties, so it counts as ITM when you finished inside the paid places (top ${BR.pkoPaid}% of the field — change it in Plan & settings). Tap ITM to correct one, and type the bounty money (PokerCraft shows it) to split prize and bounties. Final table = place ≤ table size of that tournament.${BR.cny ? ` ¥ → $ at ${BR.cny} ¥ per $.` : ''}</p></div>`);
  m.append(k);
  { const mc = brMissingCard(R.mk); if (mc) m.append(mc); }
  const list = h('<div class="card" style="margin-top:12px"><div class="brtl"></div></div>'); m.append(list);
  const tl = $('.brtl', list);
  if (!L.length) tl.append(h('<p class="muted">Nothing with this filter.</p>'));
  const per = 60, pages = Math.max(1, Math.ceil(L.length / per)); BR.tp = Math.min(BR.tp || 0, pages - 1);
  L.slice().reverse().slice(BR.tp * per, BR.tp * per + per).forEach(x => {
    const t = x.t, l = lim(x), above = l != null && x.buyin > l + 1e-9;
    const el = h(`<div class="brt"><div style="flex:1;min-width:0"><b>${esc(t.name)}</b>${t.pko ? ' <span class="brtag">PKO</span>' : ''}${above ? ' <span class="brtag bad" title="max for this field: ' + brMoney(l) + ' · markup ' + BR.mu[x.field[0]] + '">sell ' + Math.min(100, brSellPct(x.field[0], x.buyin, R.prevBk)).toFixed(0) + '%</span>' : ''}
      <div class="muted" style="font-size:12px">${t.date} · ${t.n.toLocaleString('en-US')} players (${x.field[1]}) · ${t.cur}${t.bi.toFixed(2)}${t.ent > 1 ? ' × ' + t.ent + ' entries' : ''} · place <b>${t.place}</b>${x.ft ? ' · <b>final table</b>' : ''}</div></div>
      <div class="brtr"><span class="${x.net >= 0 ? 'brp' : 'brn'}">${brMoney(x.net, true)}</span><button class="chip small brI${x.itm ? ' on' : ''}" title="${x.ov ? 'set by you' : 'automatic'}">ITM${x.ov ? ' ✎' : ''}</button></div></div>`);
    $('.brI', el).onclick = () => { const nv = !x.itm; if (nv === x.auto) delete BR.itmOv[t.id]; else BR.itmOv[t.id] = nv; saveBR(); rerender(); };
    if (t.pko && t.won > 0) {
      const b = h(`<div class="brbty muted">Received ${t.cur}${t.won}${x.itm ? ' · bounties: ' : ' = all bounties'}</div>`);
      if (x.itm) { const i = h(`<input type="number" inputmode="decimal" class="brin small" placeholder="?" value="${BR.bounty[t.id] ?? ''}">`);
        i.onchange = () => { if (i.value === '') delete BR.bounty[t.id]; else BR.bounty[t.id] = Math.min(t.won, Math.max(0, +i.value)); saveBR(); rerender(); };
        b.append(i, h(`<span>${x.bounty == null ? ' (not split yet)' : ` → prize ${t.cur}${(t.won - BR.bounty[t.id]).toFixed(2)}`}</span>`)); }
      el.append(b);
    }
    tl.append(el);
  });
  if (pages > 1) { const pg = h('<div class="row" style="gap:8px;margin-top:10px;justify-content:center"></div>');
    const p1 = h('<button class="btn ghost small">‹ Newer</button>'); p1.disabled = BR.tp <= 0; p1.onclick = () => { BR.tp--; saveBR(); rerender(); };
    const p2 = h('<button class="btn ghost small">Older ›</button>'); p2.disabled = BR.tp >= pages - 1; p2.onclick = () => { BR.tp++; saveBR(); rerender(); };
    pg.append(p1, h(`<span>${BR.tp + 1} / ${pages} · ${L.length} tournaments</span>`), p2); list.append(pg); }
}
function brPlan(m) {
  const c = h(`<div class="card"><h2>Plan & settings</h2>
    <h3>Buy-ins of bankroll needed, by field size</h3><div class="brform" id="brbi"></div>
    <h3 style="margin-top:16px">Current bankroll</h3><div class="brform" id="brcur"></div>
    <h3 style="margin-top:16px">Counting rules</h3><div class="brform" id="brrules"></div>
    <p class="muted" style="font-size:12px;margin-top:12px">The monthly bankroll, starting bankroll and the hand-typed MTTs / ITM / final tables are edited in the <a href="#/bankroll/stakes">STAKES</a> tab.</p></div>`);
  m.append(c);
  const field = (box, lab, val, onSet, hint, step = 'any') => { const w = h(`<label><span>${lab}</span><input type="number" step="${step}" inputmode="decimal" value="${val ?? ''}" placeholder="${hint || ''}"><i>${hint || ''}</i></label>`);
    $('input', w).onchange = (e) => { onSet(e.target.value === '' ? null : +e.target.value); saveBR(); }; $(box, c).append(w); };
  BR_FIELDS.forEach(([k, nm, pl]) => field('#brbi', nm, BR.bi[k], v => BR.bi[k] = v || BR_DEF.bi[k], pl));
  const ys = brYears(), S = brYear(ys[ys.length - 1]);
  field('#brcur', 'Current bankroll ($)', BR.current, v => BR.current = v, `empty = last month typed (${brMoney(S.lastBk)})`);
  field('#brrules', '¥ per $ (CNY rate)', BR.cny, v => BR.cny = v || 6.9, 'APL Series etc. Default 6.9');
  field('#brrules', 'PKO paid places (% of field)', BR.pkoPaid, v => BR.pkoPaid = v || 12, 'a PKO is ITM when your place is inside this % (default 12)');
  field('#brrules', 'Turbo multiplier', BR.turbo, v => BR.turbo = v || 1.25, 'bankroll needed and % to sell × this (Excel 1.25)');
  field('#brrules', 'Hyper multiplier', BR.hyper, v => BR.hyper = v || 1.5, 'bankroll needed and % to sell × this (Excel 1.5)');
  field('#brrules', 'Table size when unknown', BR.ftDefault, v => BR.ftDefault = v || 9, 'final table if place ≤ this (used only when no hands of that tournament were imported)', 1);
  const rs = h('<button class="btn ghost" style="margin-top:14px">Reset manual ITM marks and bounties</button>');
  rs.onclick = () => { if (!confirm('Remove all your manual ITM corrections and bounty amounts?')) return; BR.itmOv = {}; BR.bounty = {}; saveBR(); rerender(); };
  c.append(rs);
}
let BR_LASTMSG = '';
function brImport(m) {
  const c = h(`<div class="card"><h2>Import tournament summaries</h2>
    <p>Choose the GGPoker <b>.zip</b> files (or .txt) downloaded from PokerCraft — the same files as for the Leak Finder. Every file is used: <b>Tournament summaries</b> go to Bankroll, <b>hand histories</b> go to the Leak Finder. Already imported tournaments and hands are skipped, so import each month's zips when the month ends.</p>
    <p class="muted" style="font-size:13px">PokerStars summaries are read too (beta, format not checked with a real file yet).</p>
    <button class="btn" id="brpick">Choose files</button><input type="file" id="brfile" multiple accept=".txt,.zip,text/plain,application/zip" hidden>
    <div id="brmsg" class="muted" style="margin-top:10px"></div></div>`);
  m.append(c);
  const inp = $('#brfile', c), msg = $('#brmsg', c);
  if (BR_LASTMSG) { msg.innerHTML = BR_LASTMSG; BR_LASTMSG = ''; }
  $('#brpick', c).onclick = () => inp.click();
  inp.onchange = async () => {
    const files = [...inp.files]; if (!files.length) return;
    try { const t = await lfImportFiles(files, s => msg.textContent = s);
      msg.innerHTML = `<b>Done.</b> Tournament summaries: <b>${t.tours.added} new</b>, ${t.tours.dup} already imported${t.tours.bad ? ', ' + t.tours.bad + ' unfinished / unreadable (' + esc(t.tours.badNames.join(', ')) + ')' : ''}. Hands: ${t.added} new, ${t.dup} already imported.${brMissing().length ? ' <b>' + brMissing().length + ' tournaments have hands but no summary</b> — see below.' : ''}`;
      inp.value = ''; BR_LASTMSG = msg.innerHTML; rerender();
    } catch (e) { msg.textContent = 'Import failed: ' + e.message; }
  };
  const mc = brMissingCard(); if (mc) m.append(mc);
  if (BT && BT.length) {
    const by = {}, en = {}; BT.forEach(t => { const k = t.room + ' · ' + t.date.slice(0, 7); by[k] = (by[k] || 0) + 1; en[k] = (en[k] || 0) + (t.ent || 1); });
    const s = h(`<div class="card" style="margin-top:12px"><h2>Stored on this device</h2><p><b>${BT.length}</b> tournaments · ${BT[0].date} to ${BT[BT.length - 1].date}</p>
      <table class="hist lft"><thead><tr><th>Room · month</th><th>Tournaments</th><th>Entries (with re-entries)</th></tr></thead><tbody>${Object.entries(by).sort().reverse().map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td><td>${en[k]}</td></tr>`).join('')}</tbody></table>
      <button class="btn ghost" id="brdel" style="margin-top:12px">Delete all tournament summaries</button></div>`);
    m.append(s);
    $('#brdel', s).onclick = async () => { if (!confirm('Delete all ' + BT.length + ' tournament summaries from this device? Your typed bankroll stays.')) return; await idb('tours', 'readwrite', st => { st.clear(); }); await brLoad(true); rerender(); };
  }
}

// ================================================================ PHASE 2 (v1.12.0): Excel sheets "Mtt Selection" + "Action Selling 2"
// Formulas copied from BR-M-New.xlsx:
//   AVP (estimated players) = guarantee × %FA ÷ buy-in            (Mtt Selection H)
//   Field = Mega ≥5000 · High ≥2000 · Medium / Large ≥1000 · Medium ≥500 · Small ≥1   (I)
//   BR needed = buy-ins for that field × buy-in                   (J, K)   SELL? = BR needed > bankroll (D)
//   SELL % = Action Selling 2 at the smallest price level ≥ ROUND(buy-in,1) (MATCH -1):
//            (1 − (max buy-in for the field + (level × markup − level)) ÷ (level × markup)) × 100
//            max buy-in for the field = bankroll ÷ buy-ins for that field (STAKES row 8)
//   Turbo = BR needed and SELL % × 1.25 · Hyper = × 1.5         (P-S)
//   Dashboard K10/K11 = how many tournaments of the list are played without selling / need selling.
const BR_LEVELS = [1100, 888, 777, 660, 550, 500, 444, 400, 330, 300, 250, 215, 188, 150, 125, 109, 100, 88, 80, 77, 66, 60, 54, 50, 44, 40, 33, 30, 25, 21.6, 20, 15, 13, 11, 10, 9, 8, 5.5, 5, 4, 3.5, 3, 2.5, 2, 1.1];
const BR_SEL_DEF = [[5,650],[5,1500],[5,3500],[5,5000],[5,15000],[5.5,5000],[5.5,7500],[5.5,10000],[5.5,25000],[8,600],[8,1000],[8,1500],[8,1800],[8,2000],[8,2500],[8,3000],[8,5200],[8,6600],[8.88,1750],[8.88,3500],[8.88,4000],[8.88,6000],[8.88,7500],[8.88,10000],[8.88,17500],[8.88,20000],[8.88,25000],[8.88,40000],[8.88,45000],[10,750],[10,1500],[10,2000],[10,3000],[10,4000],[10,6000],[10,8000],[10,10000],[10,17500],[10,150000],[10,200000],[10.8,1250],[10.8,2500],[10.8,3500],[10.8,4500],[10.8,5500],[10.8,7500],[10.8,9000],[10.8,12500],[10.8,15000],[10.8,20000],[10.8,25000],[10.8,30000],[10.8,35000],[10.8,40000],[10.8,100000],[10.8,200000]];
const BR_MU_DEF = { mega: 1.2, high: 1.1, ml: 1.1, med: 1.1, small: 1.1 };
const brSelDefault = () => BR_SEL_DEF.map(([bi, gtd]) => ({ bi, gtd, fa: 1.2 }));
if (!BR.mu) BR.mu = Object.assign({}, BR_MU_DEF);
if (!Array.isArray(BR.sel)) BR.sel = brSelDefault();
if (BR.turbo == null) BR.turbo = 1.25;
if (BR.hyper == null) BR.hyper = 1.5;
if (!BR.sf) BR.sf = 'all';

function brFieldAVP(avp) {
  if (!(avp >= 1)) return null;
  const k = avp >= 5000 ? 'mega' : avp >= 2000 ? 'high' : avp >= 1000 ? 'ml' : avp >= 500 ? 'med' : 'small';
  return BR_FIELDS.find(f => f[0] === k);
}
function brLevel(bi) { const r = Math.round(bi * 10) / 10, c = BR_LEVELS.filter(v => v >= r - 1e-9); return c.length ? Math.min(...c) : null; }
function brSellAt(k, A, bk) { const N = +BR.mu[k] || 1, L = bk / BR.bi[k]; return (1 - (L + (A * N - A)) / (A * N)) * 100; }
function brSellPct(k, bi, bk) { const A = brLevel(bi); return brSellAt(k, A == null ? bi : A, bk); }   // above $1100 (no level): the buy-in itself
function brSel(row, bk) {
  const bi = +row.bi, gtd = +row.gtd || 0, fa = row.fa == null || row.fa === '' ? 1.2 : +row.fa;
  const avp = row.n ? +row.n : bi > 0 ? Math.round(gtd * fa / bi * 1e6) / 1e6 : 0;   // rounded: 4500×1.2÷10.8 = 500 exactly, as in Excel
  const f = brFieldAVP(avp);
  if (!f || !(bi > 0)) return { ok: false, bi, gtd, fa, avp };
  const k = f[0], nbi = BR.bi[k], need = nbi * bi, sell = need > bk + 1e-9, pct = sell ? brSellPct(k, bi, bk) : null;
  return { ok: true, bi, gtd, fa, avp, f, k, nbi, need, sell, pct, mu: +BR.mu[k], lvl: brLevel(bi), maxBi: bk / nbi,
    turbo: { need: need * BR.turbo, pct: pct == null ? null : pct * BR.turbo }, hyper: { need: need * BR.hyper, pct: pct == null ? null : pct * BR.hyper } };
}
function brCurNow() { const ys = brYears(); return brCurrent(brYear(ys[ys.length - 1])); }
function brSelCounts(bk) { let play = 0, sell = 0; BR.sel.forEach(r => { const x = brSel(r, bk); if (x.ok) x.sell ? sell++ : play++; }); return { play, sell }; }
function brSellFmt(p) {
  if (p == null) return '–';
  if (p >= 100) return `<span class="brn" title="you would have to sell everything">${p.toFixed(1)}% · skip</span>`;
  if (p <= 0) return '<span class="muted">0% · play</span>';
  return p.toFixed(1) + '%';
}
const brNum = (v, d = 0) => v == null || isNaN(v) ? '–' : (+v).toLocaleString('en-US', { maximumFractionDigits: d });

function brSelection(m) {
  const bk = brCurNow();
  m.append(h(`<div class="card brquote">Bankroll used: <b>${brMoney(bk)}</b> (current bankroll). Change the buy-ins per field in <a href="#/bankroll/plan">Plan & settings</a> and the markups in <a href="#/bankroll/selling">Action Selling</a>.</div>`));
  // ---- quick check
  const q = h(`<div class="card" style="margin-top:12px"><h2>Check a tournament</h2>
    <div class="brform brq">
      <label><span>Buy-in ($)</span><input type="number" step="any" inputmode="decimal" data-k="bi"></label>
      <label><span>Guarantee ($)</span><input type="number" step="any" inputmode="decimal" data-k="gtd"></label>
      <label><span>% FA</span><input type="number" step="any" inputmode="decimal" data-k="fa" value="1.2"><i>pool ÷ guarantee</i></label>
      <label><span>Players</span><input type="number" step="1" inputmode="numeric" data-k="n" placeholder="optional"><i>if you know the field</i></label>
    </div><div class="brqres"></div></div>`);
  m.append(q);
  const res = $('.brqres', q);
  const calc = () => {
    const v = {}; q.querySelectorAll('input').forEach(i => v[i.dataset.k] = i.value === '' ? null : +i.value);
    const x = brSel(v, bk);
    if (!x.ok) { res.innerHTML = '<p class="muted">Type the buy-in and the guarantee (or the number of players).</p>'; return; }
    const verdict = !x.sell ? `<div class="brverd ok">✓ Play it without selling action</div>`
      : x.pct >= 100 ? `<div class="brverd bad">✗ Skip it: you would have to sell everything</div>`
      : `<div class="brverd sell">Sell <b>${x.pct.toFixed(1)}%</b> of your action at markup <b>${x.mu}</b></div>`;
    res.innerHTML = `${verdict}<div class="lfkpi" style="margin-top:10px">
      <div><b>${brNum(x.avp)}</b><span>players ${v.n ? '(typed)' : '(estimated)'}</span></div>
      <div><b>${x.f[1]}</b><span>field · ${x.nbi} buy-ins</span></div>
      <div><b>${brMoney(x.need)}</b><span>bankroll needed</span></div>
      <div><b>${brMoney(x.maxBi)}</b><span>your max buy-in here</span></div>
      <div><b>${brSellFmt(x.turbo.pct)}</b><span>Turbo: sell · BR ${brMoney(x.turbo.need)}</span></div>
      <div><b>${brSellFmt(x.hyper.pct)}</b><span>Hyper: sell · BR ${brMoney(x.hyper.need)}</span></div></div>
      ${x.sell && x.pct < 100 ? `<p class="muted" style="font-size:12px;margin:8px 0 0">Price level used from the Action Selling table: $${x.lvl ?? x.bi}. Backers pay ${x.mu}× for each share, so for a ${brMoney(x.bi)} buy-in you sell ${x.pct.toFixed(1)}% for about ${brMoney(x.bi * x.pct / 100 * x.mu)} and your own risk stays near your max buy-in.</p>` : ''}`;
  };
  q.querySelectorAll('input').forEach(i => i.oninput = calc); calc();
  const add = h('<button class="btn ghost small" style="margin-top:10px">+ Add to my list</button>');
  add.onclick = () => { const v = {}; q.querySelectorAll('input').forEach(i => v[i.dataset.k] = i.value === '' ? null : +i.value);
    if (!(v.bi > 0) || !(v.gtd > 0 || v.n > 0)) { alert('Type at least the buy-in and the guarantee (or players).'); return; }
    BR.sel.push({ bi: v.bi, gtd: v.gtd || 0, fa: v.fa ?? 1.2, n: v.n || undefined }); saveBR(); rerender(); };
  q.append(add);
  // ---- the list (sheet Mtt Selection)
  const rows = BR.sel.map((r, i) => ({ r, i, x: brSel(r, bk) }));
  const cnt = brSelCounts(bk);
  const c = h(`<div class="card" style="margin-top:12px"><h2>My tournament list</h2>
    <div class="lfkpi"><div><b>${cnt.play}</b><span>played without selling</span></div><div><b>${cnt.sell}</b><span>require selling action</span></div><div><b>${BR.sel.length}</b><span>tournaments in the list</span></div></div>
    <div class="brsf" style="margin:10px 0"></div>
    <div class="brscroll"><table class="hist brtab brsel"><thead><tr>
      <th>Tournament</th><th class="brsort" data-s="p">Buy-in $ ${BR.ss === 'pa' ? '▲' : BR.ss === 'pd' ? '▼' : '↕'}</th><th>Guarantee $</th><th>% FA</th><th>Players</th><th class="brsort" data-s="f">Field ${BR.ss === 'fa' ? '▲' : BR.ss === 'fd' ? '▼' : '↕'}</th><th>BR needed</th><th>Sell?</th><th>Sell %</th><th>MU</th>
      <th>Turbo BR</th><th>Turbo sell</th><th>Hyper BR</th><th>Hyper sell</th><th></th></tr></thead><tbody></tbody></table></div>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:10px"></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0"><b>Players</b> = guarantee × % FA ÷ buy-in (FA 1.2 = the prize pool usually ends 20% above the guarantee), unless you typed the real field. <b>BR needed</b> = buy-ins for that field × buy-in. <b>Sell?</b> = YES when the bankroll needed is bigger than your bankroll. Turbo and Hyper need ${BR.turbo}× and ${BR.hyper}× (bankroll and % to sell), because they are more random.</p></div>`);
  m.append(c);
  const F = { all: 'All', play: 'No selling', sell: 'Sell action' };
  const sf = chipRow(Object.keys(F), BR.sf, k => F[k], k => { BR.sf = k; saveBR(); rerender(); });
  sf.prepend(h('<span class="lab">Show</span>')); sf.querySelectorAll('.chip').forEach(x => x.classList.add('small')); $('.brsf', c).append(sf);
  // v1.16.0: sort (price / field); new tournaments are added at the end of the list, the sort shows them in place
  const SO = { list: 'List order', pa: 'Price ↑', pd: 'Price ↓', fa: 'Field ↑', fd: 'Field ↓' };
  if (!SO[BR.ss]) BR.ss = 'list';
  const so = chipRow(Object.keys(SO), BR.ss, k => SO[k], k => { BR.ss = k; saveBR(); rerender(); });
  so.prepend(h('<span class="lab">Sort</span>')); so.querySelectorAll('.chip').forEach(x => x.classList.add('small')); $('.brsf', c).append(so);
  c.querySelectorAll('th.brsort').forEach(th => th.onclick = () => { const k = th.dataset.s; BR.ss = BR.ss === k + 'a' ? k + 'd' : k + 'a'; saveBR(); rerender(); });
  const tb = $('tbody', c);
  const inp = (row, k, cls = 'small') => { const i = h(`<input type="number" step="any" inputmode="decimal" class="brin ${cls}" value="${row[k] ?? ''}">`);
    i.onchange = () => { row[k] = i.value === '' ? (k === 'fa' ? 1.2 : 0) : +i.value; saveBR(); rerender(); }; return i; };
  const pv = ({ r }) => +r.bi || 0, fv = ({ x }) => x.ok ? +x.avp || 0 : 0;
  const cmp = { pa: (a, b) => pv(a) - pv(b) || fv(a) - fv(b), pd: (a, b) => pv(b) - pv(a) || fv(b) - fv(a), fa: (a, b) => fv(a) - fv(b) || pv(a) - pv(b), fd: (a, b) => fv(b) - fv(a) || pv(b) - pv(a) }[BR.ss];
  const shown = rows.filter(({ x }) => BR.sf === 'all' || (x.ok && (BR.sf === 'sell') === x.sell));
  if (cmp) shown.sort(cmp);
  shown.forEach(({ r, i, x }) => {
    const tr = h('<tr></tr>');
    const td = (v) => { const t = h('<td></td>'); typeof v === 'string' ? t.innerHTML = v : t.append(v); tr.append(t); };
    td(r.name ? `<span class="brnm" title="${esc(r.name)}">${esc(r.name)}</span>` : `<span class="muted">#${i + 1}</span>`);
    td(inp(r, 'bi')); td(inp(r, 'gtd', '')); td(inp(r, 'fa'));
    td(x.ok ? brNum(x.avp) + (r.n ? ' <span class="brauto" title="real field">real</span>' : '') : '–');
    td(x.ok ? x.f[1] : '–'); td(x.ok ? brMoney(x.need) : '–');
    td(x.ok ? (x.sell ? '<span class="brtag bad">YES</span>' : '<span class="brtag">NO</span>') : '–');
    td(x.ok ? brSellFmt(x.pct) : '–'); td(x.ok ? String(x.mu) : '–');
    td(x.ok ? brMoney(x.turbo.need) : '–'); td(x.ok ? brSellFmt(x.turbo.pct) : '–');
    td(x.ok ? brMoney(x.hyper.need) : '–'); td(x.ok ? brSellFmt(x.hyper.pct) : '–');
    const del = h('<button class="chip small" title="remove">✕</button>'); del.onclick = () => { BR.sel.splice(i, 1); saveBR(); rerender(); }; td(del);
    tb.append(tr);
  });
  if (!tb.children.length) tb.append(h('<tr><td colspan="15" class="muted">Nothing with this filter.</td></tr>'));
  const bar = c.querySelector('.row');
  const b1 = h('<button class="btn ghost small">+ Add an empty row</button>'); b1.onclick = () => { BR.sel.push({ bi: 0, gtd: 0, fa: 1.2 }); saveBR(); rerender(); };
  const b2 = h('<button class="btn ghost small">+ Add my most-played GG tournaments</button>');
  b2.onclick = () => { const n = brAddPlayed(); alert(n ? n + ' tournaments added (real field and prize pool from your summaries).' : 'Nothing new to add: import your GG tournament summaries first, or they are already in the list.'); rerender(); };
  const b3 = h('<button class="btn ghost small">Restore the Excel list</button>');
  b3.onclick = () => { if (!confirm('Replace your list with the 56 tournaments of your Excel (Mtt Selection)?')) return; BR.sel = brSelDefault(); saveBR(); rerender(); };
  bar.append(b1, b2, b3);
}
// most-played real tournaments (by name) -> rows with the real average field and prize pool
function brAddPlayed(max = 15) {
  if (!BT || !BT.length) return 0;
  const g = {};
  BT.forEach(t => { const r = brRate(t.cur), k = t.name; const o = g[k] || (g[k] = { name: k, c: 0, bi: 0, n: 0, pool: 0 });
    o.c += t.ent; o.bi += t.bi * r; o.n += t.n; o.pool += (t.pool || 0) * r; o.k = (o.k || 0) + 1; });
  const have = new Set(BR.sel.filter(r => r.name).map(r => r.name));
  const L = Object.values(g).filter(o => !have.has(o.name)).sort((a, b) => b.c - a.c).slice(0, max);
  L.forEach(o => BR.sel.push({ name: o.name, bi: Math.round(o.bi / o.k * 100) / 100, gtd: Math.round(o.pool / o.k), fa: 1, n: Math.round(o.n / o.k) }));
  saveBR(); return L.length;
}

function brSelling(m) {
  const bk = brCurNow();
  const c = h(`<div class="card"><h2>Action Selling</h2>
    <p class="muted" style="font-size:13px;margin-top:0">How much of your action to sell when a tournament is above your bankroll (bankroll used: <b>${brMoney(bk)}</b>). The idea: the part you keep should cost about your maximum buy-in for that field, after counting the extra the backers pay you (markup).<br>
    % to sell = 1 − (max buy-in for the field + price × (markup − 1)) ÷ (price × markup). A value of 0 or less means you can play it without selling.</p>
    <h3>Markup by field</h3><div class="brform" id="brmu"></div>
    <div class="brscroll" style="margin-top:12px"><table class="hist brtab brsell"><thead></thead><tbody></tbody></table></div></div>`);
  m.append(c);
  BR_FIELDS.forEach(([k, nm, pl]) => { const w = h(`<label><span>${nm}</span><input type="number" step="0.01" inputmode="decimal" value="${BR.mu[k]}"><i>${pl}</i></label>`);
    $('input', w).onchange = (e) => { BR.mu[k] = +e.target.value || BR_MU_DEF[k]; saveBR(); rerender(); }; $('#brmu', c).append(w); });
  $('thead', c).innerHTML = `<tr><th>Price $</th>${BR_FIELDS.map(([k, nm]) => `<th>${nm}<div class="muted" style="font-weight:400;font-size:11px">max ${brMoney(bk / BR.bi[k])} · MU ${BR.mu[k]}</div></th>`).join('')}</tr>`;
  const tb = $('tbody', c);
  BR_LEVELS.forEach(A => tb.append(h(`<tr><th>${A}</th>${BR_FIELDS.map(([k]) => `<td>${brSellFmt(brSellAt(k, A, bk))}</td>`).join('')}</tr>`)));
}

/* v1.16.0 */
