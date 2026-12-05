/* Poker Masterclass Coach — BANKROLL (v1.17.0: manual again, like the user's Excel BR-M-New.xlsx)
   Four tabs = the four sheets: Dashboard, STAKES, Mtt Selection, Action Selling 2.
   - Every number is typed by the user (monthly bankroll, MTTs, ITM, final tables). Nothing is read from tournament summaries
     any more (v1.11-v1.16 did it; the user decided 2026-12-05 that the numbers did not match, so it went back to manual).
   - Defaults = his Excel 2026 numbers. On the first run of v1.17 the old imported tournaments (IndexedDB 'tours'),
     the meta 'brtmax' / 'brhtours' and the per-tournament settings are deleted. */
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
  bi: { mega: 1000, high: 750, ml: 600, med: 500, small: 400 }, tab: 'dashboard', ty: null };
const BR = Object.assign(JSON.parse(JSON.stringify(BR_DEF)), store.get('br', {}));
const saveBR = () => store.set('br', BR);
const brField = (n) => BR_FIELDS.find(f => n >= f[3]) || BR_FIELDS[4];
const brMoney = (v, sign) => v == null || isNaN(v) ? '–' : (sign && v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', Math.abs(v) < 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
const brPct = (v, d = 1) => v == null || isNaN(v) || !isFinite(v) ? '–' : (v * 100).toFixed(d) + '%';
function brY(y) {
  y = String(y);
  if (!BR.years[y]) {
    BR.years[y] = { start: null, bk: Array(12).fill(null), mtts: Array(12).fill(null), itm: Array(12).fill(null), ft: Array(12).fill(null) }; }
  return BR.years[y];
}

// Tournament summaries are no longer used; the Leak Finder import only needs to recognise (and skip) them.
const BR_SUM_RE = /^\uFEFF?(?:PokerStars )?Tournament #\d+,[^\n]*\n\s*Buy-?In:/i;
function brIsSummary(txt) { return BR_SUM_RE.test(String(txt).replace(/\r/g, '').slice(0, 400)); }

// ---------------------------------------------------------------- v1.17.0 clean-up of the automatic Bankroll (runs once)
let BR_CLEAN = null;
function brLoad() {
  if (BR_CLEAN) return BR_CLEAN;
  BR_CLEAN = (async () => {
    ['itmOv', 'bounty', 'cny', 'pkoPaid', 'ftDefault', 'tf', 'tm', 'tp'].forEach(k => delete BR[k]);
    if (!BR.v117) { BR.v117 = 1; if (BR.tab && !['dashboard', 'stakes', 'selection', 'selling'].includes(BR.tab)) BR.tab = 'dashboard'; }
    saveBR();
    try { await idb('tours', 'readwrite', st => { st.clear(); }); } catch (e) { console.warn(e); }
    try { await idb('meta', 'readwrite', st => { st.delete('brtmax'); st.delete('brhtours'); }); } catch (e) { console.warn(e); }
  })();
  return BR_CLEAN;
}

// ---------------------------------------------------------------- one year = the STAKES sheet
function brYear(y) {
  const Y = brY(y), start = brStart(y);
  const M = [];
  let prevBk = start;
  for (let i = 0; i < 12; i++) {
    const mk = `${y}-${String(i + 1).padStart(2, '0')}`;
    const R = { i, mk, l: BR_MN[i], bk: Y.bk[i] != null && Y.bk[i] !== '' ? +Y.bk[i] : null, prevBk };
    R.mtts = Y.mtts[i]; R.itm = Y.itm[i]; R.ft = Y.ft[i];
    R.profit = R.bk != null && prevBk != null ? R.bk - prevBk : null;
    R.total = R.bk != null ? R.bk - start : null; R.y = String(y); R.ml = BR_MN[i] + ' ' + String(y).slice(2);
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
  const S = { y, Y, M, start, lastBk: last ? last.bk : start, mtts: sum('mtts'), itm: sum('itm'), ft: sum('ft') };
  const played = M.filter(R => (R.mtts || 0) > 0 && R.roi != null);
  S.avgRoiPlayed = played.length ? played.reduce((s, R) => s + R.roi, 0) / played.length : null;
  const pr = M.filter(R => R.profit != null);
  S.best = pr.length ? pr.reduce((a, b) => b.profit > a.profit ? b : a) : null;
  S.worst = pr.length ? pr.reduce((a, b) => b.profit < a.profit ? b : a) : null;
  return S;
}
// v1.17.1: 'Current bankroll' IS the cell of the current month (today's date). Past months keep what you typed;
// when a new month starts, the box writes into that month; on 1 January a new year starts from the last bankroll of the year before.
const brToday = () => { const d = new Date(); return { y: String(d.getFullYear()), m: d.getMonth() }; };
function brStart(y) {   // start of a year: typed, or (empty) the last bankroll of the year before
  const Y = brY(y); if (Y.start != null && Y.start !== '') return +Y.start;
  const p = String(+y - 1); return BR.years[p] ? brYear(p).lastBk : 0;
}
function brCurNow() {   // last bankroll typed up to today
  const t = brToday(), ys = brYears().filter(y => y <= t.y).reverse();
  for (const y of ys) { const Y = BR.years[y]; if (!Y) continue; for (let i = y === t.y ? t.m : 11; i >= 0; i--) if (Y.bk[i] != null && Y.bk[i] !== '') return +Y.bk[i]; }
  return ys.length ? brStart(ys[ys.length - 1]) : 0;
}
function brSetCurrent(v) { const t = brToday(); brY(t.y).bk[t.m] = v; saveBR(); }
if (BR.current != null && BR.current !== '') { const t = brToday(), Y = brY(t.y); if (Y.bk[t.m] == null || Y.bk[t.m] === '') Y.bk[t.m] = +BR.current; }
delete BR.current; saveBR();
// every month of the selected period: 'all' = all years, else one year
function brMonths(per) {
  const t = brToday();
  const ys = per === 'all' ? brYears() : [String(per)];
  return ys.flatMap(y => brYear(y).M.filter(R => R.y < t.y || (R.y === t.y && R.i <= t.m) || R.bk != null || R.mtts != null && R.mtts !== ''));
}
function brYears() { const s = new Set(Object.keys(BR.years)); s.add(String(new Date().getFullYear())); return [...s].sort(); }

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
  const step = Math.ceil(n / 13);
  const labs = labels.map((l, i) => (i % step && i !== n - 1) ? '' : `<text x="${X(i)}" y="${Ht - 7}" text-anchor="middle" class="lfax">${esc(l)}</text>`).join('');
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
const BR_TABS = [['dashboard', 'Dashboard'], ['stakes', 'STAKES'], ['selection', 'Mtt Selection'], ['selling', 'Action Selling']];
async function viewBankroll(m, args) {
  let tab = args[0] || 'dashboard'; if (!BR_TABS.some(t => t[0] === tab)) tab = 'dashboard';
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
  if (BR.tyNow !== brToday().y) { BR.ty = brToday().y; BR.tmo = null; BR.tyNow = brToday().y; saveBR(); }   // a new year opens on itself
  if (BR.ty !== 'all' && (!BR.ty || !ys.includes(String(BR.ty)))) BR.ty = brToday().y;
  if (['dashboard', 'stakes'].includes(tab)) {   // v1.17.1: All time / one year (/ one month on the Dashboard)
    const yr = chipRow(['all', ...ys], String(BR.ty), y => y === 'all' ? 'All time' : y, y => { BR.ty = y; BR.tmo = null; saveBR(); rerender(); });
    yr.prepend(h('<span class="lab">Period</span>')); yr.querySelectorAll('.chip').forEach(x => x.classList.add('small')); body.append(yr);
    if (tab === 'dashboard' && BR.ty !== 'all') {
      const ms = brMonths(BR.ty).map(R => R.i);
      if (BR.tmo != null && !ms.includes(BR.tmo)) BR.tmo = null;
      const mr = chipRow(['y', ...ms], BR.tmo == null ? 'y' : BR.tmo, k => k === 'y' ? 'Whole year' : BR_MN[k], k => { BR.tmo = k === 'y' ? null : k; saveBR(); rerender(); });
      mr.prepend(h('<span class="lab">Month</span>')); mr.querySelectorAll('.chip').forEach(x => x.classList.add('small')); body.append(mr);
    }
  }
  ({ dashboard: brDash, stakes: brStakes, selection: brSelection, selling: brSelling }[tab] || brDash)(body);
}
function brDash(m) {
  const cur = brCurNow(), t = brToday(), all = BR.ty === 'all', y = all ? null : String(BR.ty);
  const mo = !all && BR.tmo != null ? brYear(y).M[BR.tmo] : null;
  const Ms = mo ? [mo] : brMonths(all ? 'all' : y);
  const ys = brYears();
  const start = mo ? mo.prevBk : brStart(all ? ys[0] : y);
  const nowIn = mo ? (mo.y === t.y && mo.i === t.m) : all || y === t.y;
  const lastTyped = [...Ms].reverse().find(R => R.bk != null);
  const end = nowIn ? cur : lastTyped ? lastTyped.bk : start;
  const perLab = mo ? `${BR_MN[mo.i]} ${mo.y}` : all ? 'all time' : y;
  const growth = start ? end / start - 1 : null;
  const sum = k => Ms.reduce((a, R) => a + (+R[k] || 0), 0);
  const mtts = sum('mtts'), itm = sum('itm'), ft = sum('ft');
  const played = Ms.filter(R => (R.mtts || 0) > 0 && R.roi != null);
  const avgRoi = played.length ? played.reduce((a, R) => a + R.roi, 0) / played.length : null;
  const pr = Ms.filter(R => R.profit != null);
  const best = pr.length ? pr.reduce((a, b) => b.profit > a.profit ? b : a) : null, worst = pr.length ? pr.reduce((a, b) => b.profit < a.profit ? b : a) : null;
  m.append(h(`<div class="card brquote">${esc(BR_QUOTE)}</div>`));
  const selc = brSelCounts(cur);
  m.append(h(`<div class="card" style="margin-top:12px"><h2 style="margin-top:0">${esc(perLab[0].toUpperCase() + perLab.slice(1))}</h2><div class="lfkpi brkpi">
    <div><b>${brMoney(end)}</b><span>${nowIn ? 'Current bankroll' : 'Bankroll at the end'}</span><i>Start of ${esc(perLab)}: ${brMoney(start)}</i></div>
    <div><b>${brMoney(end - start, true)}</b><span>Profit in ${esc(perLab)}</span><i>${growth == null ? '' : (growth >= 0 ? '+' : '') + Math.round(growth * 100) + '% growth'}</i></div>
    ${mo ? '' : `<div><b>${brPct(avgRoi)}</b><span>Average monthly ROI</span><i>months with tournaments played</i></div>
    <div><b>${best ? brMoney(best.profit, true) : '–'}</b><span>Best month${best ? ' · ' + best.ml : ''}</span><i>Worst: ${worst ? brMoney(worst.profit, true) + ' · ' + worst.ml : '–'}</i></div>`}
    <div><b>${mtts.toLocaleString('en-US')}</b><span>MTTs played</span><i>${mo ? 'this month' : all ? 'all years' : 'year total'}</i></div>
    <div><b>${brPct(mtts ? itm / mtts : null)}</b><span>ITM</span><i>${itm.toLocaleString('en-US')} cashes</i></div>
    <div><b>${ft}</b><span>Final tables</span><i>${brPct(itm ? ft / itm : null)} of your ITM</i></div>
    <div><b>${selc.play}</b><span>Tournaments you play without selling</span><i>${selc.sell} require selling action · <a href="#/bankroll/selection">Mtt Selection</a></i></div>
    </div><p class="muted" style="font-size:12px;margin:8px 0 0">The last card counts the tournaments of your <a href="#/bankroll/selection">Mtt Selection</a> list with your current bankroll (${brMoney(cur)}).</p></div>`));
  // max buy-in by field (always with the current bankroll)
  const mb = h(`<div class="card" style="margin-top:12px"><h2>Maximum buy-in you can play today, by field size</h2><div class="brfields"></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Current bankroll ÷ number of buy-ins for that field (change them in <a href="#/bankroll/stakes">STAKES</a>). ABI = average of the five.</p></div>`);
  const fs = $('.brfields', mb); let abi = 0;
  BR_FIELDS.forEach(([k, nm, pl]) => { const v = cur / BR.bi[k]; abi += v / 5; fs.append(h(`<div><span>${nm}</span><b>${brMoney(v)}</b><i>${pl} · ${BR.bi[k]} BI</i></div>`)); });
  fs.append(h(`<div class="abi"><span>ABI</span><b>${brMoney(abi)}</b><i>average</i></div>`));
  m.append(mb);
  // charts: the months of the period (a month alone -> its year, with that month in the title)
  const CM = mo ? brMonths(y) : Ms, L = CM.map(R => all ? R.ml : R.l);
  const grid = h('<div class="brgrid"></div>'); m.append(grid);
  const card = (tt, html, note) => grid.append(h(`<div class="card"><h3 style="margin:0 0 4px">${tt}</h3>${html}${note ? `<p class="muted" style="font-size:12px;margin:4px 0 0">${note}</p>` : ''}</div>`));
  const sfx = mo ? ` · ${esc(y)}` : '';
  card('Bankroll by month' + sfx, brChart([{ name: 'Bankroll', v: CM.map(R => R.bk) }], L, { fmt: (v) => '$' + Math.round(v).toLocaleString('en-US') }));
  card('Profit / loss by month' + sfx, brChart([{ name: 'Profit', v: CM.map(R => R.profit) }], L, { bars: true, signed: true, fmt: (v, f) => f ? brMoney(v, true) : '$' + Math.round(v) }), 'Change of your bankroll vs the month before (includes deposits, withdrawals and rakeback).');
  card('ITM % and final-table %' + sfx, brChart([{ name: 'ITM % (of MTTs)', v: CM.map(R => R.itmPct == null ? null : R.itmPct * 100) }, { name: 'Final tables (% of ITM)', v: CM.map(R => R.ftPct == null ? null : R.ftPct * 100) }], L, { fmt: (v) => v.toFixed(Math.abs(v) < 10 ? 1 : 0) + '%' }));
  card('MTTs per month' + sfx, brChart([{ name: 'MTTs', v: CM.map(R => R.mtts == null || R.mtts === '' ? null : +R.mtts) }], L, { bars: true }));
}
function brStakes(m) {
  const cur = brCurNow(), t = brToday();
  // buy-in table (top of the STAKES sheet) + current bankroll = the cell of the current month
  const bt = h(`<div class="card"><h2>Bankroll management</h2><div class="brfields"></div>
    <div class="brform" style="margin-top:12px" id="brcur"></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Max buy-in = current bankroll ÷ buy-ins needed for that field. Tap a number of buy-ins to change it.</p></div>`);
  let abi = 0; BR_FIELDS.forEach(([k, nm, pl]) => { const v = cur / BR.bi[k]; abi += v / 5;
    const d = h(`<div><span>${nm}</span><b>${brMoney(v)}</b><i>${pl}</i><label class="brbi"><input type="number" step="1" inputmode="numeric" class="brin small" value="${BR.bi[k]}"> BI</label></div>`);
    $('input', d).onchange = (e) => { BR.bi[k] = +e.target.value > 0 ? +e.target.value : BR_DEF.bi[k]; saveBR(); rerender(); };
    $('.brfields', bt).append(d); });
  $('.brfields', bt).append(h(`<div class="abi"><span>ABI</span><b>${brMoney(abi)}</b><i>total bankroll ${brMoney(cur)}</i></div>`));
  const cv = brY(t.y).bk[t.m];
  const cw = h(`<label class="brcurbox"><span>Current bankroll ($)</span><input type="number" step="any" inputmode="decimal" value="${cv ?? ''}" placeholder="${cur}"><i>Saved as your <b>${BR_MN[t.m]} ${t.y}</b> bankroll. Update it after each session; past months stay as they are.</i></label>`);
  $('input', cw).onchange = (e) => { brSetCurrent(e.target.value === '' ? null : +e.target.value); rerender(); };
  $('#brcur', bt).append(cw);
  m.append(bt);
  if (BR.ty === 'all') return brStakesAll(m);
  const S = brYear(BR.ty), Y = S.Y;
  // monthly table
  const c = h(`<div class="card" style="margin-top:12px"><h2>${esc(S.y)} by month</h2><div class="brscroll"><table class="hist brtab"><thead><tr><th></th><th>Starting</th>${BR_MN.map(x => `<th>${x}</th>`).join('')}<th>Year</th></tr></thead><tbody></tbody></table></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Type your bankroll at the end of each month (it includes deposits, withdrawals, rakeback and other rooms), and your MTTs, ITM and final tables, as in your Excel.</p></div>`);
  const tb = $('tbody', c);
  const inp = (val, onSet, cls = '') => { const i = h(`<input type="number" inputmode="decimal" class="brin ${cls}" value="${val == null ? '' : val}">`); i.onchange = () => { onSet(i.value === '' ? null : +i.value); saveBR(); rerender(); }; return i; };
  const row = (lab, cells, tot, cls = '') => { const tr = h(`<tr class="${cls}"><th>${lab}</th></tr>`); cells.forEach(x => { const td = h('<td></td>'); typeof x === 'string' ? td.innerHTML = x : td.append(x); tr.append(td); }); tr.append(h(`<td><b>${tot == null ? '' : tot}</b></td>`)); tb.append(tr); };
  row('Bankroll', [(() => { const i = inp(Y.start, v => Y.start = v); if (Y.start == null || Y.start === '') { i.placeholder = S.start; i.title = 'empty = last bankroll of ' + (+S.y - 1); } return i; })(), ...S.M.map((R, i) => inp(Y.bk[i], v => Y.bk[i] = v))], brMoney(S.lastBk), 'brbk');
  const pc = (v, d) => v == null ? '' : `<span class="${v >= 0 ? 'brp' : 'brn'}">${d ? brPct(v) : brMoney(v, true)}</span>`;
  row('Monthly profit', ['', ...S.M.map(R => pc(R.profit))], brMoney(S.lastBk - S.start, true));
  row('Total profit', ['', ...S.M.map(R => pc(R.total))], '');
  row('Month ROI %', ['', ...S.M.map(R => pc(R.roi, 1))], '');
  row('Avg ROI %', ['', ...S.M.map(R => pc(R.avgRoi, 1))], brPct(S.avgRoiPlayed));
  const nm = (k, R, i) => inp(Y[k][i], v => Y[k][i] = v, 'small');
  row('Total MTTs', ['', ...S.M.map((R, i) => nm('mtts', R, i))], S.mtts.toLocaleString('en-US'), 'brsep');
  row('ITM', ['', ...S.M.map((R, i) => nm('itm', R, i))], S.itm);
  row('ITM %', ['', ...S.M.map(R => R.itmPct == null ? '' : (R.itmPct * 100).toFixed(1) + '%')], S.mtts ? (100 * S.itm / S.mtts).toFixed(1) + '%' : '');
  row('Final tables', ['', ...S.M.map((R, i) => nm('ft', R, i))], S.ft);
  row('FT % (of ITM)', ['', ...S.M.map(R => R.ftPct == null ? '' : (R.ftPct * 100).toFixed(1) + '%')], S.itm ? (100 * S.ft / S.itm).toFixed(1) + '%' : '');
  // the current month column
  if (S.y === t.y) { const col = t.m + 2; c.querySelectorAll('tr').forEach(tr => { const x = tr.children[col]; if (x) x.classList.add('brnow'); }); }
  m.append(c);
  if (S.y === t.y) requestAnimationFrame(() => { const sc = $('.brscroll', c), th = c.querySelector('thead .brnow'); if (sc && th && th.offsetLeft + th.offsetWidth > sc.clientWidth) sc.scrollLeft = th.offsetLeft + th.offsetWidth - sc.clientWidth + 90; });
}
// All time: one row per year
function brStakesAll(m) {
  const ys = brYears(), rows = ys.map(y => brYear(y));
  const c = h(`<div class="card" style="margin-top:12px"><h2>All time by year</h2><div class="brscroll"><table class="hist brtab"><thead><tr><th>Year</th><th>Start</th><th>End</th><th>Profit</th><th>Year ROI</th><th>Avg monthly ROI</th><th>MTTs</th><th>ITM</th><th>ITM %</th><th>Final tables</th><th>FT % (of ITM)</th></tr></thead><tbody></tbody></table></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Each year starts with the last bankroll of the year before (unless you typed another start in that year's STAKES). Tap a year above to edit its months.</p></div>`);
  const tb = $('tbody', c), pc = (v, d) => v == null ? '–' : `<span class="${v >= 0 ? 'brp' : 'brn'}">${d ? brPct(v) : brMoney(v, true)}</span>`;
  rows.forEach(S => tb.append(h(`<tr><th>${S.y}</th><td>${brMoney(S.start)}</td><td>${brMoney(S.lastBk)}</td><td>${pc(S.lastBk - S.start)}</td><td>${pc(S.start ? S.lastBk / S.start - 1 : null, 1)}</td><td>${pc(S.avgRoiPlayed, 1)}</td>
    <td>${S.mtts.toLocaleString('en-US')}</td><td>${S.itm}</td><td>${S.mtts ? (100 * S.itm / S.mtts).toFixed(1) + '%' : '–'}</td><td>${S.ft}</td><td>${S.itm ? (100 * S.ft / S.itm).toFixed(1) + '%' : '–'}</td></tr>`)));
  if (rows.length > 1) { const st = rows[0].start, en = brCurNow(), mt = rows.reduce((a, S) => a + S.mtts, 0), it = rows.reduce((a, S) => a + S.itm, 0), f = rows.reduce((a, S) => a + S.ft, 0);
    tb.append(h(`<tr class="brsep"><th>All time</th><td>${brMoney(st)}</td><td>${brMoney(en)}</td><td>${pc(en - st)}</td><td>${pc(st ? en / st - 1 : null, 1)}</td><td></td><td><b>${mt.toLocaleString('en-US')}</b></td><td><b>${it}</b></td><td>${mt ? (100 * it / mt).toFixed(1) + '%' : '–'}</td><td><b>${f}</b></td><td>${it ? (100 * f / it).toFixed(1) + '%' : '–'}</td></tr>`)); }
  m.append(c);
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
// v1.17.2: + 23 cheaper tournaments sent by the user 2026-12-05 ($2 - $3.20), added to the start
const BR_SEL_ADD2 = [[2,700],[2,1000],[2,1250],[2,1750],[2,2500],[2,4000],[2.5,600],[2.5,1000],[2.5,1500],[2.5,2250],[2.5,2500],[2.5,3000],[2.5,5000],[2.5,7000],[2.5,10000],[3,1000],[3,2500],[3,25000],[3.2,1000],[3.2,1450],[3.2,3500],[3.2,5000],[3.2,6500]];
const BR_SEL_DEF = [...BR_SEL_ADD2, [5,650],[5,1500],[5,3500],[5,5000],[5,15000],[5.5,5000],[5.5,7500],[5.5,10000],[5.5,25000],[8,600],[8,1000],[8,1500],[8,1800],[8,2000],[8,2500],[8,3000],[8,5200],[8,6600],[8.88,1750],[8.88,3500],[8.88,4000],[8.88,6000],[8.88,7500],[8.88,10000],[8.88,17500],[8.88,20000],[8.88,25000],[8.88,40000],[8.88,45000],[10,750],[10,1500],[10,2000],[10,3000],[10,4000],[10,6000],[10,8000],[10,10000],[10,17500],[10,150000],[10,200000],[10.8,1250],[10.8,2500],[10.8,3500],[10.8,4500],[10.8,5500],[10.8,7500],[10.8,9000],[10.8,12500],[10.8,15000],[10.8,20000],[10.8,25000],[10.8,30000],[10.8,35000],[10.8,40000],[10.8,100000],[10.8,200000]];
const BR_MU_DEF = { mega: 1.2, high: 1.1, ml: 1.1, med: 1.1, small: 1.1 };
const brSelDefault = () => BR_SEL_DEF.map(([bi, gtd]) => ({ bi, gtd, fa: 1.2 }));
if (!BR.mu) BR.mu = Object.assign({}, BR_MU_DEF);
if (!Array.isArray(BR.sel)) BR.sel = brSelDefault();
if (!BR.selAdd2) {   // add them once to the list already saved, in price order, skipping any already there
  const have = new Set(BR.sel.map(r => +r.bi + ':' + +r.gtd));
  BR_SEL_ADD2.forEach(([bi, gtd]) => { if (have.has(bi + ':' + gtd)) return;
    const at = BR.sel.findIndex(r => +r.bi > bi); const row = { bi, gtd, fa: 1.2 };
    at < 0 ? BR.sel.push(row) : BR.sel.splice(at, 0, row); });
  BR.selAdd2 = 1; saveBR();
}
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
function brSelCounts(bk) { let play = 0, sell = 0; BR.sel.forEach(r => { const x = brSel(r, bk); if (x.ok) x.sell ? sell++ : play++; }); return { play, sell }; }
// v1.17.1 colours (user 2026-12-05): green = no selling · amber = sell up to 55% · red = sell 56% or more
const brSellCls = (p) => p == null || p <= 0 ? 'brr-ok' : p < 55.5 ? 'brr-sell' : 'brr-skip';
function brSellFmt(p) {
  if (p == null) return '–';
  if (p >= 100) return `<span class="brn" title="you would have to sell everything">${p.toFixed(1)}% · skip</span>`;
  if (p <= 0) return '<span class="muted">0% · play</span>';
  return p.toFixed(1) + '%';
}
const brNum = (v, d = 0) => v == null || isNaN(v) ? '–' : (+v).toLocaleString('en-US', { maximumFractionDigits: d });

function brSelection(m) {
  const bk = brCurNow();
  m.append(h(`<div class="card brquote">Bankroll used: <b>${brMoney(bk)}</b> (current bankroll). Change the buy-ins per field in <a href="#/bankroll/stakes">STAKES</a> and the markups (and Turbo / Hyper multipliers) in <a href="#/bankroll/selling">Action Selling</a>.</div>`));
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
    <p class="brlegend"><span class="brr-ok">Play it (no selling)</span><span class="brr-sell">Sell 1% – 55%</span><span class="brr-skip">Sell 56% or more</span></p>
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
    const tr = h(`<tr class="${!x.ok ? '' : brSellCls(x.sell ? x.pct : 0)}"></tr>`);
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
  const b3 = h('<button class="btn ghost small">Restore the Excel list</button>');
  b3.onclick = () => { if (!confirm('Replace your list with the default ' + BR_SEL_DEF.length + ' tournaments (your Excel + the $2–$3.20 ones)?')) return; BR.sel = brSelDefault(); saveBR(); rerender(); };
  bar.append(b1, b3);
}
function brSelling(m) {
  const bk = brCurNow();
  const c = h(`<div class="card"><h2>Action Selling</h2>
    <p class="muted" style="font-size:13px;margin-top:0">How much of your action to sell when a tournament is above your bankroll (bankroll used: <b>${brMoney(bk)}</b>). The idea: the part you keep should cost about your maximum buy-in for that field, after counting the extra the backers pay you (markup).<br>
    % to sell = 1 − (max buy-in for the field + price × (markup − 1)) ÷ (price × markup). A value of 0 or less means you can play it without selling.</p>
    <h3>Markup by field</h3><div class="brform" id="brmu"></div>
    <h3 style="margin-top:14px">Turbo / Hyper</h3><div class="brform" id="brtm"></div>
    <div class="brscroll" style="margin-top:12px"><table class="hist brtab brsell"><thead></thead><tbody></tbody></table></div></div>`);
  m.append(c);
  BR_FIELDS.forEach(([k, nm, pl]) => { const w = h(`<label><span>${nm}</span><input type="number" step="0.01" inputmode="decimal" value="${BR.mu[k]}"><i>${pl}</i></label>`);
    $('input', w).onchange = (e) => { BR.mu[k] = +e.target.value || BR_MU_DEF[k]; saveBR(); rerender(); }; $('#brmu', c).append(w); });
  [['turbo', 'Turbo multiplier', 1.25], ['hyper', 'Hyper multiplier', 1.5]].forEach(([k, nm, d]) => { const w = h(`<label><span>${nm}</span><input type="number" step="0.01" inputmode="decimal" value="${BR[k]}"><i>bankroll needed and % to sell × this (Excel ${d})</i></label>`);
    $('input', w).onchange = (e) => { BR[k] = +e.target.value || d; saveBR(); rerender(); }; $('#brtm', c).append(w); });
  $('thead', c).innerHTML = `<tr><th>Price $</th>${BR_FIELDS.map(([k, nm]) => `<th>${nm}<div class="muted" style="font-weight:400;font-size:11px">max ${brMoney(bk / BR.bi[k])} · MU ${BR.mu[k]}</div></th>`).join('')}</tr>`;
  const tb = $('tbody', c);
  BR_LEVELS.forEach(A => tb.append(h(`<tr><th>${A}</th>${BR_FIELDS.map(([k]) => { const p = brSellAt(k, A, bk); return `<td class="${brSellCls(p)}">${brSellFmt(p)}</td>`; }).join('')}</tr>`)));
}

