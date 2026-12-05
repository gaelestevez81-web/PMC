/* Poker Masterclass Coach — LEAK FINDER (v1.9.0; monthly score v1.11.0; Fix leaks & Study v1.19.0)
   Imports hand histories (PokerStars, GGPoker, CoinPoker, Winamax, 888poker and other PokerStars-style rooms),
   keeps every hand on this device (IndexedDB store 'hands'), grades each verifiable preflop decision against the
   measured GTO Wizard charts (rangedata.json) and checks postflop patterns against the course's numeric rules.
   Only verifiable data: no squeeze / cold-call-after-call grading, no invented solver EV. */
'use strict';

// =====================================================================================
// 1. PARSER
// =====================================================================================
const LFP = {};
LFP.num = (s) => {
  if (s == null) return 0;
  let t = String(s).replace(/[^\d.,]/g, '');
  if (!t) return 0;
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');          // 1,234.5
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); // 1.234,5
  else if (/^\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');                    // 0,50
  else t = t.replace(/,/g, '');
  const v = parseFloat(t); return isNaN(v) ? 0 : v;
};
LFP.cards = (s) => (String(s || '').match(/(10|[2-9TJQKA])([shdc])/gi) || []).map(c => (c.length === 3 ? 'T' : c[0].toUpperCase()) + c[c.length - 1].toLowerCase());
LFP.room = (head) => {
  if (/^PokerStars/i.test(head)) return 'PokerStars';
  if (/^Poker Hand #/i.test(head)) return 'GGPoker';
  if (/CoinPoker/i.test(head)) return 'CoinPoker';
  if (/^Winamax/i.test(head)) return 'Winamax';
  if (/888/.test(head) || /^#Game No/i.test(head)) return '888poker';
  const m = head.match(/^([A-Za-z][\w .'-]*?)\s+(?:Hand|Game)\b/); return m ? m[1].trim() : 'Other';
};
LFP.date = (txt) => {
  let m = txt.match(/(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) };
  m = txt.match(/(\d{1,2}) (\d{1,2}) (\d{4}) (\d{1,2}):(\d{2}):(\d{2})/);           // 888: dd mm yyyy
  if (m) return { y: +m[3], mo: +m[2], d: +m[1], h: +m[4], mi: +m[5], s: +m[6] };
  return null;
};
const HDR_RE = /^﻿?(?:PokerStars\b.*Hand #|Poker Hand #|CoinPoker\b.*#|Winamax Poker\b|#Game No\s*:|[A-Za-z][\w .'-]*\bHand #\s*[\w-]+\s*:)/;
function lfSplit(text) {
  const lines = String(text).replace(/\r/g, '').split('\n'); const out = []; let cur = null;
  for (const raw of lines) {
    const ln = raw.replace(/^﻿/, '').trimEnd();
    if (HDR_RE.test(ln)) { cur = [ln]; out.push(cur); }
    else if (cur) cur.push(ln);
  }
  return out;
}
function lfParseText(text) {
  const res = { hands: [], errors: 0, nohero: 0, notholdem: 0 };
  for (const blk of lfSplit(text)) {
    try {
      const H = /^#Game No/i.test(blk[0]) ? lfParse888(blk) : lfParseStd(blk);
      if (!H) { res.errors++; continue; }
      if (H.skip === 'game') { res.notholdem++; continue; }
      if (H.hi < 0) { res.nohero++; continue; }
      res.hands.push(H);
    } catch (e) { res.errors++; }
  }
  return res;
}
// shared builder: keeps contributions per street and remaining chips; records actions [s,p,t,to,add,ai]
function lfNewHand(room, hid) {
  return { id: '', room, hid, date: '', ts: 0, tour: null, tname: '', table: '', max: 0, btn: 0, sb: 0, bb: 0, ante: 0,
    seats: [], hi: -1, cards: '', sbp: -1, bbp: -1, acts: [], board: [], sd: false, shown: {}, won: 0, inv: 0, ant: [], skip: null };
}
function lfBuilder(H) {
  const B = { s: 0, com: [], rem: [], cur: 0, antes: 0 };
  B.init = () => { B.com = H.seats.map(() => [0, 0, 0, 0]); B.rem = H.seats.map(x => x[2]); };
  B.street = (s) => { B.s = s; B.cur = 0; };
  B.ante = (p, a) => { H.ant[p] = (H.ant[p] || 0) + a; B.antes += a; B.rem[p] -= a; };
  B.post = (p, a, kind) => { B.com[p][0] += a; B.rem[p] -= a; if (B.com[p][0] > B.cur) B.cur = B.com[p][0];
    if (kind === 'sb' && H.sbp < 0) { H.sbp = p; H.sb = H.sb || a; } if (kind === 'bb' && H.bbp < 0) { H.bbp = p; H.bb = H.bb || a; } };
  B.act = (p, t, amt, amt2, ai, mode) => {   // mode 'std': raise amt2 = to ; '888': raise amt = added
    const s = B.s, c = B.com[p]; let add = 0, to = c[s];
    if (t === 'c') { add = amt; to = c[s] + add; }
    else if (t === 'b') { add = mode === '888' ? amt : amt - c[s]; to = c[s] + add; }
    else if (t === 'r') {
      if (mode === '888') { add = amt; to = c[s] + add; }
      else if (amt2 != null) { to = amt2; add = to - c[s]; }
      else { to = amt > B.cur ? amt : B.cur + amt; add = to - c[s]; }   // "raises X" without 'to'
    }
    if (add < 0) add = 0;
    c[s] += add; B.rem[p] -= add; if (c[s] > B.cur) B.cur = c[s];
    const allin = !!ai || (add > 0 && B.rem[p] <= 0.0001);
    H.acts.push([s, p, t, Math.round(to * 1000) / 1000, Math.round(add * 1000) / 1000, allin ? 1 : 0]);
  };
  B.ret = (p, a) => { B.com[p][B.s] -= a; B.rem[p] += a; };
  B.done = () => {
    if (H.hi >= 0) H.inv = (H.ant[H.hi] || 0) + B.com[H.hi].reduce((a, b) => a + b, 0);
    H.pot0 = B.antes; H.ant = undefined;
    H.cs = B.com.map(c => c.map(v => Math.round(v * 1000) / 1000));   // contributions per player per street
  };
  return B;
}
function lfFinish(H, d) {
  if (d) { const z = (n) => String(n).padStart(2, '0'); H.date = `${d.y}-${z(d.mo)}-${z(d.d)}`; H.ts = Date.UTC(d.y, d.mo - 1, d.d, d.h, d.mi, d.s); }
  H.id = H.room + ':' + H.hid;
  H.board = H.board.slice(0, 5).join('');
  if (H.hb && (!H.bb || H.bb < H.hb)) H.bb = H.hb; if (H.hsb && (!H.sb || H.sb < H.hsb)) H.sb = H.hsb;   // v1.16.0: a short all-in blind post is not the blind level delete H.hb; delete H.hsb;
  return H;
}
function lfParseStd(L) {
  const head = L[0];
  if (/omaha|stud|razz|draw|plo|short ?deck|6\+|courchevel|badugi/i.test(head) && !/hold'?em/i.test(head)) return { skip: 'game' };
  const room = LFP.room(head);
  let m = head.match(/HandId:\s*#([\w-]+)/i) || head.match(/(?:Hand|Game) #\s*([\w-]+)/i) || head.match(/#\s*([\w-]+)/);
  if (!m) return null;
  const H = lfNewHand(room, m[1]);
  // tournament / cash
  m = head.match(/Tournament #?\s*([\w-]+)/i);
  if (m && /\d/.test(m[1])) H.tour = m[1];
  if (/Tournament|Tourney|\bMTT\b|\bSNG\b|Sit ?& ?Go|Spin/i.test(head)) {
    H.tour = H.tour || 'T';
    m = head.match(/Tournament\s+"([^"]+)"/i) || head.match(/Tournament #?[\w-]+,\s*(.+?)\s+(?:Hold'?em|Holdem|NLH)/i);
    H.tname = m ? m[1].trim() : '';
  }
  // blinds from the header (fallback; posts are the main source)
  const pm = [...head.matchAll(/\(([^()]*\d[^()]*(?:\([^()]*\))?)\)/g)].map(x => x[1]).filter(x => x.includes('/'));
  if (pm.length) {
    const nums = (pm[pm.length - 1].match(/[\d.,]+/g) || []).map(LFP.num);
    if (room === 'Winamax' && nums.length >= 3) { H.ante = nums[0]; H.hsb = nums[1]; H.hb = nums[2]; }
    else if (nums.length >= 2) { H.hsb = nums[0]; H.hb = nums[1]; if (nums[2]) H.ante = nums[2]; }
  }
  if (!/hold'?em|holdem|NLH/i.test(head) && /omaha|stud/i.test(L.slice(0, 3).join(' '))) return { skip: 'game' };
  const d = LFP.date(head) || LFP.date(L.slice(1, 3).join(' '));
  let i = 1;
  // table line
  for (; i < Math.min(L.length, 4); i++) {
    const t = L[i].match(/^Table:?\s*'([^']*)'\s*(?:(\d+)-max)?.*?(?:Seat #(\d+) is the button)?$/i);
    if (t) { H.table = t[1]; H.max = +(t[2] || 0); H.btn = +(t[3] || 0);
      if (H.tour === 'T') { const q = t[1].match(/\((\d+)\)/) || t[1].match(/^(\d+)\s/); if (q) H.tour = q[1]; }
      if (!H.tour && /tournament|tourney|\(\d+\)#\d+/i.test(t[1]) && room === 'Winamax') { const q = t[1].match(/\((\d+)\)/); if (q) H.tour = q[1]; }
      i++; break; }
  }
  if (H.tour === 'T') H.tour = (H.tname || 'T') + '@' + (d ? d.y + '-' + d.mo + '-' + d.d : '');
  // seats
  for (; i < L.length; i++) {
    const ln = L[i];
    const s = ln.match(/^Seat (\d+):\s*(.+?)\s*\(\s*([^)]*?)\s*\)(.*)$/);
    if (s) { if (/out of hand/i.test(s[4])) continue; const st = LFP.num(s[3].split(/ in chips|,\s/i)[0]); if (st > 0) H.seats.push([+s[1], s[2], st]); continue; }
    if (H.seats.length) break;
  }
  if (H.seats.length < 2) return null;
  const B = lfBuilder(H); B.init();
  const names = H.seats.map((x, k) => [x[1], k]).sort((a, b) => b[0].length - a[0].length);
  const who = (ln) => { for (const [n, k] of names) { if (ln.startsWith(n + ':') || ln.startsWith(n + ' ')) return [k, ln.slice(n.length).replace(/^:?\s*/, '')]; } return null; };
  let stop = false, runs = 0;
  for (; i < L.length && !stop; i++) {
    const ln = L[i]; if (!ln) continue;
    const st = ln.match(/^\*\*\*\s*([A-Z0-9 /\-]+?)\s*\*\*\*(.*)$/i);
    if (st) {
      const nm = st[1].toUpperCase();
      if (/SUMMARY/.test(nm)) { stop = true; break; }
      if (/SHOW ?DOWN/.test(nm)) { H.sd = true; continue; }
      if (/SECOND|THIRD/.test(nm)) { runs++; continue; }
      if (/HOLE|PRE-?FLOP|DEAL/.test(nm)) { B.street(0); continue; }
      const cs = LFP.cards(st[2]);
      if (/FLOP/.test(nm)) { B.street(1); H.board = cs.slice(0, 3); continue; }
      if (/TURN/.test(nm)) { B.street(2); H.board = cs.slice(0, 4); continue; }
      if (/RIVER/.test(nm)) { B.street(3); H.board = cs.slice(0, 5); continue; }
      continue;
    }
    let mm = ln.match(/^Dealt to (.+?)\s*\[([^\]]+)\]/i);
    if (mm) { const k = H.seats.findIndex(x => x[1] === mm[1]); if (k >= 0) { H.hi = k; H.cards = LFP.cards(mm[2]).join(''); } continue; }
    mm = ln.match(/^Uncalled bet \(([^)]+)\) returned to (.+)$/i);
    if (mm) { const k = H.seats.findIndex(x => x[1] === mm[2].trim()); if (k >= 0) B.ret(k, LFP.num(mm[1])); continue; }
    const w = who(ln); if (!w) continue;
    const [p, r0] = w; const r = r0.toLowerCase(); const ai = /all-?in|all in/.test(r);
    const n1 = () => LFP.num((r0.match(/[\d.,]*\d/) || ['0'])[0]);
    if (/^posts (the )?ante/.test(r)) { B.ante(p, n1()); if (!H.ante) H.ante = n1(); continue; }
    if (/^posts small (&|and) big/.test(r)) { B.post(p, n1(), 'x'); continue; }
    if (/^posts small blind/.test(r)) { B.post(p, n1(), 'sb'); continue; }
    if (/^posts big blind/.test(r)) { B.post(p, n1(), 'bb'); continue; }
    if (/^posts (straddle|the straddle|dead)/.test(r)) { B.post(p, n1(), 'x'); continue; }
    if (/^folds/.test(r)) { B.act(p, 'f', 0, null, false, 'std'); continue; }
    if (/^checks/.test(r)) { B.act(p, 'x', 0, null, false, 'std'); continue; }
    if (/^calls/.test(r)) { B.act(p, 'c', n1(), null, ai, 'std'); continue; }
    if (/^bets/.test(r)) { B.act(p, 'b', n1(), null, ai, 'std'); continue; }
    if (/^raises/.test(r)) {
      const q = r0.match(/raises\s+([\d.,$€£₮]*\d)\s+to\s+([\d.,$€£₮]*\d)/i) || r0.match(/raises\s+to\s+([\d.,$€£₮]*\d)/i);
      if (q && q[2]) B.act(p, 'r', LFP.num(q[1]), LFP.num(q[2]), ai, 'std');
      else if (q) B.act(p, 'r', 0, LFP.num(q[1]), ai, 'std');
      else B.act(p, 'r', n1(), null, ai, 'std');
      continue;
    }
    mm = r0.match(/^shows\s*\[([^\]]+)\]/i); if (mm) { H.shown[p] = LFP.cards(mm[1]).join(''); continue; }
    mm = r0.match(/^(?:collected|wins|won)\s*\(?\s*([\d.,$€£₮]*\d)/i); if (mm && p === H.hi) { H.won += LFP.num(mm[1]); continue; }
  }
  // summary: shown cards in "Seat n: name ... showed [..]" (some rooms only show there)
  for (; i < L.length; i++) {
    const mm = L[i].match(/^Seat \d+:\s*(.+?)\s(?:\(.*?\)\s)?(?:showed|mucked)\s*\[([^\]]+)\]/i);
    if (mm) { const k = H.seats.findIndex(x => x[1] === mm[1].trim()); if (k >= 0 && !H.shown[k]) H.shown[k] = LFP.cards(mm[2]).join(''); }
  }
  B.done();
  return lfFinish(H, d);
}
function lfParse888(L) {
  const H = lfNewHand('888poker', (L[0].match(/(\d+)/) || [0, ''])[1]);
  if (!H.hid) return null;
  let i = 1, d = null;
  for (; i < Math.min(L.length, 8); i++) {
    const ln = L[i];
    if (/888poker Hand History/i.test(ln)) continue;
    if (!d && LFP.date(ln)) { d = LFP.date(ln); if (/omaha|stud/i.test(ln)) return { skip: 'game' };
      const b = ln.match(/([\d.,$€]+)\/([\d.,$€]+)\s+Blinds/i); if (b) { H.hsb = LFP.num(b[1]); H.hb = LFP.num(b[2]); } continue; }
    const t = ln.match(/^Tournament #(\d+)\s*(.*?)\s*-\s*Table #?(\S+)\s+(\d+) Max/i);
    if (t) { H.tour = t[1]; H.tname = t[2]; H.table = t[3]; H.max = +t[4]; continue; }
    const t2 = ln.match(/^Table\s+(.+?)\s+(\d+) Max/i); if (t2) { H.table = t2[1]; H.max = +t2[2]; continue; }
    const bt = ln.match(/^Seat (\d+) is the button/i); if (bt) { H.btn = +bt[1]; continue; }
    if (/^Total number of players/i.test(ln)) continue;
    if (/^Seat \d+:/.test(ln)) break;
  }
  for (; i < L.length; i++) { const s = L[i].match(/^Seat (\d+):\s*(.+?)\s*\(\s*([^)]+?)\s*\)/); if (s) H.seats.push([+s[1], s[2], LFP.num(s[3])]); else if (H.seats.length) break; }
  if (H.seats.length < 2) return null;
  const B = lfBuilder(H); B.init();
  const names = H.seats.map((x, k) => [x[1], k]).sort((a, b) => b[0].length - a[0].length);
  const who = (ln) => { for (const [n, k] of names) if (ln.startsWith(n + ' ')) return [k, ln.slice(n.length + 1)]; return null; };
  for (; i < L.length; i++) {
    const ln = L[i]; if (!ln) continue;
    if (/^\*\* Summary/i.test(ln)) { i++; break; }
    if (/^\*\* Dealing down cards/i.test(ln)) { B.street(0); continue; }
    let mm = ln.match(/^\*\* Dealing (flop|turn|river) \*\*\s*\[([^\]]+)\]/i);
    if (mm) { const cs = LFP.cards(mm[2]); const s = { flop: 1, turn: 2, river: 3 }[mm[1].toLowerCase()]; B.street(s); H.board = s === 1 ? cs.slice(0, 3) : H.board.concat(cs).slice(0, s + 2); continue; }
    mm = ln.match(/^Dealt to (.+?)\s*\[([^\]]+)\]/i);
    if (mm) { const k = H.seats.findIndex(x => x[1] === mm[1]); if (k >= 0) { H.hi = k; H.cards = LFP.cards(mm[2]).join(''); } continue; }
    const w = who(ln); if (!w) continue;
    const [p, r0] = w; const r = r0.toLowerCase(); const amt = LFP.num((r0.match(/\[\s*([^\]]+)\]/) || [0, '0'])[1]);
    if (/^posts ante/.test(r)) { B.ante(p, amt); if (!H.ante) H.ante = amt; continue; }
    if (/^posts small blind/.test(r)) { B.post(p, amt, 'sb'); continue; }
    if (/^posts big blind/.test(r)) { B.post(p, amt, 'bb'); continue; }
    if (/^posts/.test(r)) { B.post(p, amt, 'x'); continue; }
    if (/^folds/.test(r)) { B.act(p, 'f', 0, null, false, '888'); continue; }
    if (/^checks/.test(r)) { B.act(p, 'x', 0, null, false, '888'); continue; }
    if (/^calls/.test(r)) { B.act(p, 'c', amt, null, /all-?in/.test(r), '888'); continue; }
    if (/^bets/.test(r)) { B.act(p, 'b', amt, null, /all-?in/.test(r), '888'); continue; }
    if (/^raises/.test(r)) { B.act(p, 'r', amt, null, /all-?in/.test(r), '888'); continue; }
    if (/^shows/.test(r)) { H.shown[p] = LFP.cards(r0).join(''); H.sd = true; continue; }
  }
  for (; i < L.length; i++) { const mm = L[i].match(/^(.+?) collected \[\s*([^\]]+)\]/i); if (mm && H.seats[H.hi] && mm[1] === H.seats[H.hi][1]) H.won += LFP.num(mm[2]); }
  B.done();
  return lfFinish(H, d);
}

// =====================================================================================
// 2. ANALYSIS (positions, preflop decisions vs charts, postflop patterns)
// =====================================================================================
const LF_AGG = { fold: 0, check: 1, call: 1, raise: 2, allin: 3 };
const LF_RANKS = 'AKQJT98765432';
let LF_HIDX = null;
function lfHand169(cards) {
  if (!cards || cards.length < 4) return null;
  const a = cards[0], b = cards[2], sa = cards[1], sb = cards[3];
  let i = LF_RANKS.indexOf(a), j = LF_RANKS.indexOf(b); if (i < 0 || j < 0) return null;
  if (i > j) [i, j] = [j, i];
  return i === j ? LF_RANKS[i] + LF_RANKS[i] : LF_RANKS[i] + LF_RANKS[j] + (sa === sb ? 's' : 'o');
}
function lfPositions(H) {
  const n = H.seats.length, pos = new Array(n).fill(null);
  let bi = H.seats.findIndex(x => x[0] === H.btn);
  if (bi < 0) { let best = -1; H.seats.forEach((x, k) => { if (x[0] < H.btn) best = k; }); bi = best >= 0 ? best : n - 1; }
  const bb = H.bbp; if (bb < 0) return null;
  const sb = H.sbp;
  if (n === 2) { pos[bb] = 'bb'; pos[(bb + 1) % 2] = 'sb'; return { pos, bi: (bb + 1) % 2, order: [(bb + 1) % 2, bb] }; }
  pos[bb] = 'bb'; if (sb >= 0) pos[sb] = 'sb';
  if (pos[bi] == null) pos[bi] = 'btn';
  const rest = []; for (let k = 1; k < n; k++) { const q = (bb + k) % n; if (q === bi) break; if (pos[q] == null) rest.push(q); }
  const names = ['co', 'hj', 'lj', 'utg1', 'utg'];
  for (let k = rest.length - 1, j = 0; k >= 0; k--, j++) pos[rest[k]] = names[Math.min(j, 4)];
  // postflop order: first after the button
  const order = []; for (let k = 1; k <= n; k++) order.push((bi + k) % n);
  return { pos, bi, order };
}
function lfFindRange(pos, type, vs, stack) {
  if (!RD || !RD.ranges) return null;
  let cand = RD.ranges.filter(r => r.pos === pos && r.type === type); if (!cand.length) return null;
  let approx = false;
  if (vs != null) {
    let ex = cand.filter(r => r.vs === vs);
    if (!ex.length) {
      const vv = [...new Set(cand.map(r => r.vs))].filter(v => v && !v.includes('-') && !vs.includes('-'));
      if (!vv.length) return null;
      vv.sort((a, b) => Math.abs(POS.indexOf(a) - POS.indexOf(vs)) - Math.abs(POS.indexOf(b) - POS.indexOf(vs)));
      ex = cand.filter(r => r.vs === vv[0]); approx = true;
    }
    cand = ex;
  }
  const s = Math.max(1, stack);
  cand.sort((a, b) => Math.abs(Math.log(a.stack / s)) - Math.abs(Math.log(b.stack / s)) || a.stack - b.stack);
  const r = cand[0];
  if (Math.abs(Math.log(r.stack / s)) > Math.log(1.3)) approx = true;
  return { r, approx };
}
function lfMapAct(a, acts, commit, type) {
  // same action, or the chart's equivalent; a non-all-in raise counts as the chart's all-in only when it commits 40%+ of the stack
  if (acts.includes(a)) return a;
  // facing an all-in, re-jamming (or raising) puts the same chips in as calling: the chart only has call / fold
  if (LF_VSJAM.has(type) && (a === 'allin' || a === 'raise') && acts.includes('call')) return 'call';
  if (a === 'call' && acts.includes('check')) return 'check';
  if (a === 'check' && acts.includes('call')) return 'call';
  if (a === 'raise' && !acts.includes('raise')) return acts.includes('allin') && (commit == null || commit >= 0.4) ? 'allin' : null;
  return a;   // e.g. a jam where the chart only raises: an action the chart never takes (0%)
}
const LF_VSJAM = new Set(['vsopenjam', 'vsallin', 'limp-vsallin']);
const LF_PKO = /bount|\bpko\b|knock ?out|\bko\b|mystery|progressive/i;
function lfGrade(rr, hand, act, commit) {
  if (!LF_HIDX) { LF_HIDX = {}; RD.hands.forEach((x, k) => LF_HIDX[x] = k); }
  const k = LF_HIDX[hand]; if (k == null) return null;
  const x = rr.h[k]; if (!x || x.length < 2 || x[0] <= 0) return { grade: 'na' };
  const a = lfMapAct(act, rr.acts, commit, rr.type); if (!a) return { grade: 'na', why: 'your raise size is not in the chart' };
  const fr = x.slice(1), mx = Math.max(...fr), bi = fr.indexOf(mx), ia = rr.acts.indexOf(a), f = ia >= 0 ? fr[ia] : 0;
  let grade = 'good';
  if (!(f >= 15 || f >= mx - 2)) grade = LF_AGG[a] > LF_AGG[rr.acts[bi]] ? 'loose' : 'tight';
  return { grade, act: a, f, best: rr.acts[bi], bestF: mx, w: x[0], freqs: fr };
}
const lfR = (v) => Math.round(v * 10) / 10;
const LF_EVST = { cbet: 1, ftcb: 1, xr: 1, xrtp: 1, stab: 1, fold1: 1, barrel: 2, fold2: 2, rvalue: 3, fold3: 3 };   // street of each postflop event
function lfAnalyze(H) {
  const P = lfPositions(H); if (!P) return null;
  const pos = P.pos, n = H.seats.length, hero = H.hi, bb = H.bb || 1;
  const stk = (p) => H.seats[p][2] / bb;
  const A = { pko: !!(H.tour && LF_PKO.test(H.tname || '')), pos: pos[hero], stackBB: lfR(stk(hero)), dec: [], vpip: false, pfr: false, walk: false, pre: null, post: null, net: lfR((H.won - H.inv) / bb), n };
  // ---------- preflop ----------
  const pre = H.acts.filter(a => a[0] === 0);
  const raises = []; const limpers = []; let callersAfter = 0; const folded = new Set();
  let heroN = 0, heroFirst = null, heroLimp = false;
  for (let k = 0; k < pre.length; k++) {
    const [, p, t, to, add, ai] = pre[k];
    if (p === hero) {
      const isAgg = t === 'r' || t === 'b';
      const hAct = t === 'f' ? 'fold' : t === 'x' ? 'check' : t === 'c' ? 'call' : (ai || to >= 0.9 * H.seats[hero][2]) ? 'allin' : 'raise';
      if (t === 'c' || isAgg) A.vpip = true; if (isAgg) A.pfr = true;
      let spot = null, why = '';
      if (heroN === 0) {
        if (!raises.length) {
          if (!limpers.length) {
            const behind = H.seats.map((x, q) => q).filter(q => q !== hero && !folded.has(q));
            if (behind.length) spot = { type: 'rfi', vs: null, eff: Math.min(stk(hero), Math.max(...behind.map(stk))) };
          }
          else {
            const lp = limpers.map(q => pos[q]); const vs = lp.join('-');
            if (limpers.length === 1 || vs === 'btn-sb') spot = { type: 'vslimp', vs, eff: Math.min(stk(hero), Math.max(...limpers.map(stk))) };
            else why = 'multi-limp';
          }
        } else if (raises.length === 1 && !callersAfter && !raises[0].limpersBefore) {
          const R = raises[0]; const jam = R.ai || R.to >= 0.9 * H.seats[R.p][2];
          spot = { type: jam ? 'vsopenjam' : 'vsrfi', vs: pos[R.p], eff: Math.min(stk(hero), stk(R.p)) };
        } else why = raises.length > 1 ? 'cold 4-bet / multi-raise' : raises[0].limpersBefore ? 'iso-raise over limp' : 'raise + call(s) before you';
        heroFirst = hAct; heroLimp = t === 'c' && !raises.length;
      } else if (heroN === 1) {
        if (heroFirst === 'raise' && raises.length === 2 && raises[1].p !== hero && raises[0].p === hero && !raises[1].callersBefore && !callersAfter) {
          const R = raises[1]; const jam = R.ai || R.to >= 0.9 * H.seats[R.p][2];
          spot = { type: jam ? 'vsallin' : 'vs3bet', vs: pos[R.p], eff: Math.min(stk(hero), stk(R.p)) };
        } else if (heroLimp && raises.length === 1 && !callersAfter && limpers.length === 1 && limpers[0] === hero) {
          const R = raises[0]; const jam = R.ai || R.to >= 0.9 * H.seats[R.p][2];
          spot = { type: jam ? 'limp-vsallin' : 'limp-vsraise', vs: pos[R.p], eff: Math.min(stk(hero), stk(R.p)) };
        } else why = 'later decision';
      }
      const hand = lfHand169(H.cards);
      const D = { n: heroN, act: hAct, real: hAct, hand, spot: spot ? spot.type : null, vs: spot ? spot.vs : null, why };
      if (spot && hand && RD) {
        D.eff = lfR(spot.eff);
        // 9-handed tables: the first two seats are both called UTG; the second one facing the first one's open uses the UTG+1 charts
        const hp = (pos[hero] === 'utg' && spot.vs === 'utg') ? 'utg1' : pos[hero];
        const fr = lfFindRange(hp, spot.type, spot.vs, spot.eff);
        const far = fr && Math.abs(Math.log(fr.r.stack / Math.max(0.5, spot.eff))) > Math.log(1.5) && !(spot.eff > 100 && fr.r.stack >= 100);
        if (fr && far) D.why = `no chart close to ${lfR(spot.eff)}bb (nearest: ${fr.r.stack}bb)`;
        else if (fr) {
          const g = lfGrade(fr.r, hand, hAct, to / H.seats[hero][2]);
          if (g) Object.assign(D, g, { file: fr.r.file, st: fr.r.stack, approx: fr.approx, agg: fr.r.agg, acts: fr.r.acts });
          // bounty tournaments: calling an all-in is wider than the chip-EV charts (you also win a bounty), so a 'too loose' call is not counted
          if (A.pko && D.grade === 'loose' && LF_VSJAM.has(spot.type) && D.act === 'call') { D.grade = 'na'; D.why = 'PKO: the bounty makes this call wider than the chip-EV chart'; D.pkoCall = true; }
        } else D.why = 'no chart for this spot';
      }
      A.dec.push(D); heroN++;
    }
    if (t === 'f') folded.add(p);
    if (t === 'r' || t === 'b') { raises.push({ p, to, ai, callersBefore: callersAfter, limpersBefore: limpers.length }); callersAfter = 0; }
    else if (t === 'c') { if (!raises.length) limpers.push(p); else callersAfter++; }
  }
  if (!pre.some(a => a[1] === hero) && pos[hero] === 'bb') A.walk = true;
  // ---------- postflop ----------
  const heroFoldPre = pre.some(a => a[1] === hero && a[2] === 'f');
  const inFlop = []; for (let q = 0; q < n; q++) if (!pre.some(a => a[1] === q && a[2] === 'f') && (H.cs[q][0] > 0 || pre.some(a => a[1] === q))) inFlop.push(q);
  const pfr = raises.length ? raises[raises.length - 1].p : -1;
  const board = LFP.cards(H.board);
  if (!heroFoldPre && board.length >= 3 && inFlop.length >= 2 && inFlop.includes(hero)) {
    const ord = (q) => P.order.indexOf(q);
    const potAt = (s) => (H.pot0 || 0) + H.cs.reduce((a, c) => a + c.slice(0, s).reduce((x, y) => x + y, 0), 0);
    const hu = inFlop.length === 2, vil = hu ? inFlop.find(q => q !== hero) : -1;
    const O = { hu, multi: inFlop.length, ip: hu ? ord(hero) > ord(vil) : null, pfr: pfr === hero, vpfr: hu && pfr === vil,
      srp: raises.length === 1, eff: hu ? lfR(Math.min(stk(hero), stk(vil))) : A.stackBB, tex: lfTexture(board.slice(0, 3)), str: [], sd: false, wsd: false, ev: [] };
    for (let s = 1; s <= 3; s++) O.str[s] = board.length >= s + 2 ? lfStrength(LFP.cards(H.cards), board.slice(0, s + 2)) : null;
    const st = (s) => H.acts.filter(a => a[0] === s);
    // v1.19.0: every postflop event also stores the pot (bb) of its street, so Fix leaks & Study can estimate what a leak costs
    const ev = (k, ok, extra) => { const s = LF_EVST[k]; O.ev.push(Object.assign({ k, ok: ok ? 1 : 0 }, s ? { pot: lfR(potAt(s) / bb) } : {}, extra || {})); };
    // per-street helper: hero's first action and the first bet before hero
    const info = (s) => {
      const L = st(s); const pot = potAt(s); let firstBet = null, heroFirst = null, potB = pot, heroAfterBet = null, betSize = 0;
      for (const a of L) {
        if (a[1] === hero && !heroFirst) heroFirst = { t: a[2], add: a[4], pot: potB, betBefore: firstBet };
        if ((a[2] === 'b' || a[2] === 'r') && !firstBet) { firstBet = { p: a[1], add: a[4], pot: potB }; if (a[1] !== hero) betSize = a[4] / Math.max(0.01, potB); }
        if (firstBet && a[1] === hero && firstBet.p !== hero && !heroAfterBet) heroAfterBet = a[2];
        potB += a[4];
      }
      return { L, pot, firstBet, heroFirst, heroAfterBet, betSize };
    };
    const F = info(1);
    if (hu && O.srp && F.heroFirst) {
      // c-bet as preflop raiser
      if (O.pfr && !F.heroFirst.betBefore) ev('cbet', F.heroFirst.t === 'b', { ip: O.ip, size: F.heroFirst.t === 'b' ? lfR(F.heroFirst.add / F.heroFirst.pot * 100) : null, tex: O.tex, hp: A.pos, vp: pos[vil] });
      // facing the c-bet
      if (O.vpfr && F.firstBet && F.firstBet.p === vil && F.heroAfterBet) {
        const sz = F.firstBet.add / Math.max(0.01, F.firstBet.pot), alpha = F.firstBet.add / (F.firstBet.pot + F.firstBet.add);
        ev('ftcb', F.heroAfterBet === 'f', { ip: O.ip, size: lfR(sz * 100), alpha: lfR(alpha * 100) });
        if (!O.ip && F.heroFirst.t === 'x') {
          ev('xr', F.heroAfterBet === 'r', { size: lfR(sz * 100) });
          if (O.str[1] && O.str[1].cls === 'top' && O.eff <= 35) ev('xrtp', F.heroAfterBet === 'r', { size: lfR(sz * 100) });
        }
      }
      // PFR checks to the caller in position -> stab
      if (O.vpfr && O.ip && F.L.length && F.L[0][1] === vil && F.L[0][2] === 'x' && F.heroFirst.t !== 'f') ev('stab', F.heroFirst.t === 'b');
    }
    if (hu && F.firstBet && F.firstBet.p !== hero && F.heroAfterBet) {
      const alpha = F.firstBet.add / (F.firstBet.pot + F.firstBet.add);
      ev('fold1', F.heroAfterBet === 'f', { alpha: lfR(alpha * 100), size: lfR(F.firstBet.add / Math.max(0.01, F.firstBet.pot) * 100) });
    }
    // turn
    const heroAlive = (s) => !H.acts.some(a => a[0] < s && a[1] === hero && a[2] === 'f');
    if (board.length >= 4 && heroAlive(2) && hu) {
      const T = info(2);
      const flopBetCalled = F.firstBet && F.L.some(a => a[1] !== F.firstBet.p && a[2] === 'c') && !F.L.some(a => a[2] === 'r');
      if (F.firstBet && F.firstBet.p === hero && flopBetCalled && T.heroFirst && !T.heroFirst.betBefore && O.pfr) ev('barrel', T.heroFirst.t === 'b');
      if (F.firstBet && F.firstBet.p !== hero && flopBetCalled && T.firstBet && T.firstBet.p !== hero && T.heroAfterBet) {
        const alpha = T.firstBet.add / (T.firstBet.pot + T.firstBet.add);
        ev('fold2', T.heroAfterBet === 'f', { alpha: lfR(alpha * 100), size: lfR(T.firstBet.add / Math.max(0.01, T.firstBet.pot) * 100) });
      }
      // river
      if (board.length >= 5 && heroAlive(3)) {
        const R = info(3);
        const turnChecked = T.L.length >= 2 && T.L.every(a => a[2] === 'x');
        if (turnChecked && R.heroFirst && !R.heroFirst.betBefore && O.str[3] && ['top', 'over', 'two+'].includes(O.str[3].cls)) ev('rvalue', R.heroFirst.t === 'b', { cls: O.str[3].cls });
        if (R.firstBet && R.firstBet.p !== hero && R.heroAfterBet) {
          const alpha = R.firstBet.add / (R.firstBet.pot + R.firstBet.add);
          ev('fold3', R.heroAfterBet === 'f', { alpha: lfR(alpha * 100), size: lfR(R.firstBet.add / Math.max(0.01, R.firstBet.pot) * 100) });
        }
      }
    }
    const heroFolded = H.acts.some(a => a[0] >= 1 && a[1] === hero && a[2] === 'f');
    const others = inFlop.filter(q => q !== hero && !H.acts.some(a => a[1] === q && a[2] === 'f'));
    O.sd = !heroFolded && others.length > 0 && (H.sd || Object.keys(H.shown).some(k => +k !== hero));
    O.wsd = O.sd && H.won > 0;
    ev('wtsd', O.sd); if (O.sd) ev('wsd', O.wsd);
    A.post = O;
  }
  return A;
}
function lfTexture(f) {
  const r = f.map(c => 12 - LF_RANKS.indexOf(c[0])).sort((a, b) => b - a), su = f.map(c => c[1]);
  const paired = new Set(r).size < 3, mono = new Set(su).size === 1, two = new Set(su).size === 2;
  const hi = r[0]; const band = hi === 12 ? 'A' : hi >= 8 ? 'KT' : hi >= 4 ? '96' : '52';
  const conn = !paired && (r[0] - r[2] <= 4 || (r[0] === 12 && r[1] <= 3));
  return { band, paired, mono, two, conn, txt: f.join('') };
}
function lfCat(cs) {
  const rs = cs.map(c => 12 - LF_RANKS.indexOf(c[0])), cnt = Array(13).fill(0); rs.forEach(r => cnt[r]++);
  const sc = {}; cs.forEach(c => sc[c[1]] = (sc[c[1]] || 0) + 1);
  const fs = Object.keys(sc).find(s => sc[s] >= 5);
  const str = (set) => { for (let hi = 12; hi >= 3; hi--) { let ok = true; for (let k = 0; k < 5; k++) { const q = hi - k < 0 ? 12 : hi - k; if (!set.has(q)) { ok = false; break; } } if (ok) return true; } return false; };
  if (fs && str(new Set(cs.filter(c => c[1] === fs).map(c => 12 - LF_RANKS.indexOf(c[0]))))) return 8;
  const c = cnt.filter(x => x > 0).sort((a, b) => b - a);
  if (c[0] >= 4) return 7; if (c[0] === 3 && c[1] >= 2) return 6; if (fs) return 5; if (str(new Set(rs))) return 4;
  if (c[0] === 3) return 3; if (c[0] === 2 && c[1] === 2) return 2; if (c[0] === 2) return 1; return 0;
}
function lfStrength(hole, bd) {
  if (hole.length < 2) return null;
  const all = lfCat(hole.concat(bd)), b = lfCat(bd);
  const hr = hole.map(c => 12 - LF_RANKS.indexOf(c[0])), br = bd.map(c => 12 - LF_RANKS.indexOf(c[0])), top = Math.max(...br);
  let cls = 'air';
  if (all >= 2 && all > b) cls = 'two+';
  else if (hr[0] === hr[1] && hr[0] > top) cls = 'over';
  else if (all >= 1 && hr.includes(top) && all > b) cls = 'top';
  else if (all > b) cls = 'pair';
  return { cat: all, cls };
}

// =====================================================================================
// 3. STATS, CHECKS AND LEAKS
// =====================================================================================
const LF_SITG = { rfi: 'rfi', vsrfi: 'vsrfi', vs3bet: 'vs3bet', vsallin: 'jam', vsopenjam: 'jam', vslimp: 'vslimp', 'limp-vsraise': 'limp', 'limp-vsallin': 'limp' };
const LF_SITN = { rfi: 'Open (RFI)', vsrfi: 'vs open', vs3bet: 'vs 3-bet', jam: 'vs jam / all-in', vslimp: 'vs limp', limp: 'after your limp' };
// course rules behind each check (codes exist in principles.json)
const LF_CHECKS = [
  { k: 'ftcb', title: 'Fold to a small flop c-bet (in position)', filt: e => e.ip && e.size <= 40, lo: 0, hi: 25, codes: ['DEF.1.b', 'DEF.3.a'], street: 'Flop', min: 20,
    say: 'In position against a normal small c-bet the course folds only about 20% (25% at most).' },
  { k: 'ftcb', id: 'ftcb_oop', title: 'Fold to a small flop c-bet (out of position)', filt: e => !e.ip && e.size <= 40, lo: 0, hi: 40, codes: ['DEF.1.b', 'DEF.1.g'], street: 'Flop', min: 20,
    say: 'Out of position against a 1/3-pot c-bet the course folds a bit more than the minimum defence: from ~20% on high boards up to ~40% on low boards.' },
  { k: 'fold1', id: 'mdf1', title: 'Folding to flop bets vs the price (MDF)', mdf: true, codes: ['DEF.1.a', 'BCATCH.1.b'], street: 'Flop', min: 25,
    say: 'Fold % should stay close to bet ÷ (pot after the bet). Folding much more lets any two cards bet profitably.' },
  { k: 'xr', title: 'Check-raise vs small flop c-bets (out of position)', filt: e => e.size <= 40, lo: 12, hi: 30, codes: ['XR.1.a', 'XR.1.e'], street: 'Flop', min: 25,
    say: 'Against 20-30% c-bets on dry or middling boards the course check-raises about 20-25% of the time.' },
  { k: 'xrtp', title: 'Check-raise top pair at 35bb or less', lo: 40, hi: 100, codes: ['XR.1.b'], street: 'Flop', min: 8,
    say: 'Below ~35bb the course check-raises top pair (even with a weak kicker) at high frequency.' },
  { k: 'stab', title: 'Stab when the raiser checks to you (in position)', lo: 30, hi: 70, codes: ['DEF.3.f'], street: 'Flop', min: 15,
    say: 'When the out-of-position raiser checks, bet often (~45%), mostly small — you need little equity.' },
  { k: 'cbet', id: 'cbet_btn_A', title: 'C-bet as BTN vs BB on ace-high flops', filt: e => e.ip && e.hp === 'btn' && e.vp === 'bb' && e.tex.band === 'A' && !e.tex.paired, lo: 75, hi: 100, codes: ['CB.2.b'], street: 'Flop', min: 15,
    say: 'BTN vs BB: ace-high flops are close to a range bet (~100%).' },
  { k: 'cbet', id: 'cbet_btn_low', title: 'C-bet as BTN vs BB on 9-high-and-lower flops', filt: e => e.ip && e.hp === 'btn' && e.vp === 'bb' && (e.tex.band === '96' || e.tex.band === '52'), lo: 45, hi: 80, codes: ['CB.2.b', 'CB.2.e'], street: 'Flop', min: 15,
    say: 'BTN vs BB: 9-high and lower flops are about 60% bet / 40% check.' },
  { k: 'cbet', id: 'cbet_oop_ep', title: 'C-bet out of position from early position vs a BTN call', filt: e => !e.ip && ['utg', 'utg1', 'lj'].includes(e.hp) && e.vp === 'btn', lo: 40, hi: 80, codes: ['CB.1.d'], street: 'Flop', min: 15,
    say: 'Out of position vs a BTN flat the course c-bets about 60% from early position (HJ ~40%, CO ~25%).' },
  { k: 'cbet', id: 'cbet_oop_co', title: 'C-bet out of position from CO vs a BTN call', filt: e => !e.ip && e.hp === 'co' && e.vp === 'btn', lo: 10, hi: 45, codes: ['CB.1.d'], street: 'Flop', min: 15,
    say: 'Out of position the c-bet frequency falls as the opener gets closer to the button: CO ~25%.' },
  { k: 'barrel', title: 'Turn barrel after a called c-bet', lo: 0, hi: 85, codes: ['BARREL.1.a'], street: 'Turn', min: 20,
    say: 'After a called range c-bet no turn allows betting 100%: bet the nuts and some bluffs, check the middle.' },
  { k: 'fold2', id: 'mdf2', title: 'Folding to turn bets vs the price (MDF)', mdf: true, codes: ['DEF.1.a', 'DEF.3.c'], street: 'Turn', min: 20,
    say: 'Against a turn bet after calling the flop, fold close to bet ÷ (pot after the bet); keep your draws by their thresholds.' },
  { k: 'rvalue', title: 'Value-bet the river after the turn checks through (top pair+)', lo: 55, hi: 100, codes: ['RVALUE.1.c', 'RVALUE.1.d'], street: 'River', min: 12,
    say: 'If you would win when it checks through, it is usually a value bet; after a turn check his range is capped.' },
  { k: 'fold3', id: 'mdf3', title: 'Folding to river bets vs the price', mdf: true, info: true, codes: ['BCATCH.1.b', 'BCATCH.3.a'], street: 'River', min: 20,
    say: 'Fold the bottom alpha = bet ÷ (bet + pot) of your bluff-catchers. The pool under-bluffs many rivers, so folding a bit more here is normal (information only).' },
];
const LF_PRECODES = { rfi: ['PF.1', 'PUSH.1'], vsrfi: ['PF.2', 'PUSH.2'], vs3bet: ['PF.5', 'PUSH.3'], jam: ['PUSH.4', 'PUSH.4'], vslimp: ['PF.6', 'PUSH.6'], limp: ['PF.6', 'PUSH.6'] };
function lfPreCodes(type, pos, eff, dir) {
  const g = LF_SITG[type]; const pair = LF_PRECODES[g] || ['PF.1', 'PUSH.1'];
  let m = eff <= 20 ? pair[1] : pair[0];
  if (g === 'vsrfi' && eff > 20 && !['sb', 'bb'].includes(pos)) m = dir === 'loose' ? 'PF.3' : 'PF.2';
  if (g === 'rfi' && pos === 'sb' && eff > 20) m = 'PF.6';
  const M = typeof MASTER !== 'undefined' && MASTER[m]; return M ? M.rules.slice(0, 3).map(r => r.code) : [];
}
function lfCheckEval(C, evs) {
  const xs = evs.filter(e => e.k === C.k && (!C.filt || C.filt(e)));
  const n = xs.length, y = xs.filter(e => e.ok).length, v = n ? 100 * y / n : null;
  let lo = C.lo, hi = C.hi;
  if (C.mdf && n) { const a = xs.reduce((s, e) => s + e.alpha, 0) / n; lo = 0; hi = Math.min(100, a + 10); }
  const dev = v == null ? 0 : v < lo ? v - lo : v > hi ? v - hi : 0;
  return { n, y, v, lo, hi, dev, ok: n >= C.min && !dev, enough: n >= C.min, xs };
}

// =====================================================================================
// 4. STORAGE + STATE
// =====================================================================================
let LH = null;                     // analysed hands in memory (sorted by time)
const LFS = Object.assign({ y: null, m: null, w: null, d: null, pos: [], icm: 'excl', pko: 'incl', fmt: 'all', room: 'all', sit: 'rfi', gpos: 'btn', band: 'all', metric: 'err', page: 0, only: 'all' }, store.get('lfs', {}));
const saveLFS = () => store.set('lfs', LFS);
const LFICM = store.get('lficm', {});          // tournament id -> timestamp from which hands count as ICM
const LFSEL = new Set();                       // hands selected for export
const LFCOL = { good: '#8FBF88', tight: '#EDD07A', loose: '#E39A8F' };
const LFGN = { good: 'Good', tight: 'Too tight', loose: 'Too loose', na: 'Not graded' };
const lfYou = (D) => D.real && D.real !== D.act ? `${D.real} (= chart's ${D.act})` : D.act;
const lfIsICM = (H) => !!(H.tour && LFICM[H.tour] != null && H.ts >= LFICM[H.tour]);
const lfPct = (y, n) => n ? Math.round(100 * y / n) : null;
const lfFmtP = (v) => v == null ? '–' : Math.round(v) + '%';
// v1.16.0: hands are read one by one (cursor) and only a slim copy stays in memory (id, dates, tournament, cards + analysis).
// The full hand (seats, actions, board) is read again from IndexedDB only when you open or export it (lfFull).
// Before, every hand stayed in memory twice: with several months imported the page ran out of memory and reloaded blank.
const LF_SLIM = ['id', 'room', 'hid', 'date', 'ts', 'tour', 'tname', 'max', 'cards', 'bb'];
async function lfEachHand(fn) {
  const d = await db();
  await new Promise((res, rej) => {
    const tx = d.transaction('hands', 'readonly'), rq = tx.objectStore('hands').openCursor();
    rq.onsuccess = () => { const c = rq.result; if (!c) return; try { fn(c.value); } catch (e) { console.warn(e); } c.continue(); };
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
  });
}
async function lfLoad(force) {
  if (LH && !force) return LH;
  LF_HIDX = null;
  const out = [];
  try {
    await lfEachHand(H => { let A = null; try { A = lfAnalyze(H); } catch (e) { console.warn('analyse', H.id, e); }
      if (!A) return; const S = { A }; LF_SLIM.forEach(k => { if (H[k] !== undefined) S[k] = H[k]; }); out.push(S); });
  } catch (e) { console.warn(e); }
  LH = out.sort((a, b) => a.ts - b.ts);
  return LH;
}
async function lfFull(H) {
  if (H.seats) return H;
  try { const F = await idb('hands', 'readonly', s => s.get(H.id)); if (F) { F.A = H.A; return F; } } catch (e) { console.warn(e); }
  return H;
}
// v1.17.0: weeks run Monday-Sunday; key = date of the Monday ('2026-02-02'). Inside a month the week chip only shows that month's days.
function lfWk(date) { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toISOString().slice(0, 10); }
function lfWkLab(wk, ym) {   // '2–8 Feb' (clipped to the month ym if given)
  const a = new Date(wk + 'T12:00:00'), b = new Date(a); b.setDate(b.getDate() + 6);
  let s = a, e = b; if (ym) { const f = new Date(ym + '-01T12:00:00'), l = new Date(f.getFullYear(), f.getMonth() + 1, 0, 12); if (s < f) s = f; if (e > l) e = l; }
  const M = d => LF_MN[d.getMonth() + 1];
  if (s.getMonth() === e.getMonth() && s.getDate() === e.getDate()) return `${s.getDate()} ${M(s)}`;
  return s.getMonth() === e.getMonth() ? `${s.getDate()}–${e.getDate()} ${M(e)}` : `${s.getDate()} ${M(s)}–${e.getDate()} ${M(e)}`;
}
function lfFilter(opt = {}) {
  const y = opt.y !== undefined ? opt.y : LFS.y, mo = opt.m !== undefined ? opt.m : LFS.m, d = opt.d !== undefined ? opt.d : LFS.d;
  const w = opt.w !== undefined ? opt.w : (mo ? LFS.w : null);
  const pre = y ? (y + (mo ? '-' + String(mo).padStart(2, '0') + (d ? '-' + String(d).padStart(2, '0') : '') : '')) : '';
  return (LH || []).filter(H => (!pre || H.date.startsWith(pre)) && (!w || d || lfWk(H.date) === w)
    && (!LFS.pos.length || LFS.pos.includes(H.A.pos))
    && (LFS.fmt === 'all' || (LFS.fmt === 'mtt') === !!H.tour)
    && (LFS.room === 'all' || H.room === LFS.room)
    && (LFS.icm === 'incl' || (LFS.icm === 'only') === lfIsICM(H))
    && (!LFS.pko || LFS.pko === 'incl' || (LFS.pko === 'only') === !!H.A.pko));
}

// =====================================================================================
// 5. AGGREGATES
// =====================================================================================
function lfDecs(hands) { const out = []; hands.forEach(H => H.A.dec.forEach(D => { if (D.spot && D.grade && D.grade !== 'na') out.push([H, D]); })); return out; }
function lfAllDecs(hands) { const out = []; hands.forEach(H => H.A.dec.forEach(D => { if (D.spot && D.agg) out.push([H, D]); })); return out; }
const LF_PRESTATS = [
  // [label, situation group, which hero actions count, chart actions]
  ['Open (RFI) — play the hand', 'rfi', ['raise', 'allin', 'call']],
  ['Open-limp', 'rfi', ['call']],
  ['vs open — 3-bet (incl. jam)', 'vsrfi', ['raise', 'allin']],
  ['vs open — call', 'vsrfi', ['call']],
  ['vs open — fold', 'vsrfi', ['fold']],
  ['vs 3-bet — fold', 'vs3bet', ['fold']],
  ['vs 3-bet — 4-bet (incl. jam)', 'vs3bet', ['raise', 'allin']],
  ['vs 3-bet — call', 'vs3bet', ['call']],
  ['vs jam / all-in — call', 'jam', ['call']],
  ['vs limp — raise over limp (ROL)', 'vslimp', ['raise']],
  ['vs limp — push over limp (POL)', 'vslimp', ['allin']],
  ['After your limp — fold to the raise', 'limp', ['fold']],
];
function lfPreStats(hands) {
  const all = lfAllDecs(hands);
  return LF_PRESTATS.map(([lab, g, acts]) => {
    const xs = all.filter(([, D]) => LF_SITG[D.spot] === g);
    const y = xs.filter(([, D]) => acts.includes(D.act)).length;
    const ch = xs.length ? xs.reduce((s, [, D]) => s + acts.reduce((a, k) => a + (D.agg[k] || 0), 0), 0) / xs.length : null;
    return { lab, g, n: xs.length, you: lfPct(y, xs.length), chart: ch };
  });
}
function lfEvs(hands) { const out = []; hands.forEach(H => { if (H.A.post) H.A.post.ev.forEach(e => out.push(Object.assign({ H }, e))); }); return out; }
function lfHud(hands) {
  const dealt = hands.filter(H => !H.A.walk), evs = lfEvs(hands);
  const r = (k, f) => { const xs = evs.filter(e => e.k === k && (!f || f(e))); return { n: xs.length, v: lfPct(xs.filter(e => e.ok).length, xs.length) }; };
  const bb = hands.reduce((s, H) => s + H.A.net, 0);
  return {
    hands: hands.length, vpip: { n: dealt.length, v: lfPct(dealt.filter(H => H.A.vpip).length, dealt.length) },
    pfr: { n: dealt.length, v: lfPct(dealt.filter(H => H.A.pfr).length, dealt.length) },
    cbet: r('cbet'), ftcb: r('ftcb'), xr: r('xr'), barrel: r('barrel'), fold2: r('fold2'), wtsd: r('wtsd'), wsd: r('wsd'),
    net: hands.length ? Math.round(100 * bb / hands.length * 10) / 10 : null,
  };
}
const LF_METRICS = {
  err: ['Preflop errors %', hs => { const d = lfDecs(hs); return { n: d.length, v: lfPct(d.filter(([, D]) => D.grade !== 'good').length, d.length) }; }],
  loose: ['Too loose %', hs => { const d = lfDecs(hs); return { n: d.length, v: lfPct(d.filter(([, D]) => D.grade === 'loose').length, d.length) }; }],
  tight: ['Too tight %', hs => { const d = lfDecs(hs); return { n: d.length, v: lfPct(d.filter(([, D]) => D.grade === 'tight').length, d.length) }; }],
  vpip: ['VPIP', hs => lfHud(hs).vpip], pfr: ['PFR', hs => lfHud(hs).pfr],
  cbet: ['Flop c-bet', hs => lfHud(hs).cbet], ftcb: ['Fold to c-bet', hs => lfHud(hs).ftcb], xr: ['Flop check-raise', hs => lfHud(hs).xr],
  wtsd: ['WTSD', hs => lfHud(hs).wtsd], net: ['bb / 100 hands', hs => ({ n: hs.length, v: hs.length ? lfHud(hs).net : null })],
};
function lfBuckets(hands) {
  // by day when a month is chosen, by month when a year is chosen, by month (all years) otherwise
  const key = LFS.m ? (H => H.date) : (H => H.date.slice(0, 7));
  const map = new Map(); hands.forEach(H => { const k = key(H); if (!map.has(k)) map.set(k, []); map.get(k).push(H); });
  return [...map.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1);
}
function lfChart(points, opt = {}) {
  const P = points.filter(p => p.v != null); if (P.length < 1) return '<p class="muted">Not enough data for a chart yet.</p>';
  const W = 640, Ht = opt.h || 170, pl = 34, pr = 10, pt = 12, pb = 26;
  let mn = Math.min(...P.map(p => p.v)), mx = Math.max(...P.map(p => p.v)); if (opt.pct) { mn = Math.min(0, mn); mx = Math.max(mx, 10); }
  if (mx === mn) { mx += 1; mn -= 1; }
  const X = (i) => pl + (P.length === 1 ? (W - pl - pr) / 2 : i * (W - pl - pr) / (P.length - 1)), Y = (v) => pt + (mx - v) * (Ht - pt - pb) / (mx - mn);
  const path = P.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join(' ');
  const step = Math.ceil(P.length / 8);
  const labs = P.map((p, i) => i % step === 0 || i === P.length - 1 ? `<text x="${X(i)}" y="${Ht - 6}" text-anchor="middle" class="lfax">${esc(p.l)}</text>` : '').join('');
  const dots = P.map((p, i) => `<circle cx="${X(i)}" cy="${Y(p.v)}" r="3.5" class="lfdot"><title>${esc(p.l)}: ${p.v}${opt.pct ? '%' : ''} (${p.n} ${opt.unit || 'hands'})</title></circle>`).join('');
  const grid = [mn, (mn + mx) / 2, mx].map(v => `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" class="lfgl"/><text x="${pl - 4}" y="${Y(v) + 4}" text-anchor="end" class="lfax">${Math.round(v)}${opt.pct ? '%' : ''}</text>`).join('');
  return `<svg viewBox="0 0 ${W} ${Ht}" class="lfchart" preserveAspectRatio="none">${grid}<path d="${path}" class="lfline"/>${dots}${labs}</svg>`;
}
function lfSpark(vals) {
  const P = vals.filter(v => v.v != null); if (P.length < 2) return '<span class="muted" style="font-size:12px">tracking starts when there are 2+ months of data</span>';
  const W = 160, Ht = 36, mn = Math.min(...P.map(p => p.v)), mx = Math.max(...P.map(p => p.v)) || 1;
  const X = i => 4 + i * (W - 8) / (P.length - 1), Y = v => 4 + (mx - v) * (Ht - 8) / Math.max(1, mx - mn);
  return `<svg viewBox="0 0 ${W} ${Ht}" class="lfspark"><path d="${P.map((p, i) => (i ? 'L' : 'M') + X(i) + ' ' + Y(p.v)).join(' ')}" class="lfline"/>${P.map((p, i) => `<circle cx="${X(i)}" cy="${Y(p.v)}" r="2.5" class="lfdot"><title>${p.l}: ${p.v}%</title></circle>`).join('')}</svg>
    <span class="muted" style="font-size:12px">${esc(P[0].l)} ${P[0].v}% → ${esc(P[P.length - 1].l)} ${P[P.length - 1].v}%</span>`;
}

// ---------- leaks ----------
function lfLeaks(hands) {
  const out = [];
  // preflop: situation x position groups
  const G = new Map();
  lfDecs(hands).forEach(([H, D]) => { const k = LF_SITG[D.spot] + '|' + H.A.pos; if (!G.has(k)) G.set(k, []); G.get(k).push([H, D]); });
  for (const [k, xs] of G) {
    if (xs.length < 15) continue;
    const err = xs.filter(([, D]) => D.grade !== 'good'); if (err.length < 3 || err.length / xs.length < 0.1) continue;
    const loose = err.filter(([, D]) => D.grade === 'loose').length, dir = loose >= err.length - loose ? 'loose' : 'tight';
    const mass = err.reduce((s, [, D]) => s + (D.bestF - D.f) / 100, 0);
    const [g, pos] = k.split('|'); const eff = xs.reduce((s, [, D]) => s + D.eff, 0) / xs.length;
    const ex = err.slice().sort((a, b) => (b[1].bestF - b[1].f) - (a[1].bestF - a[1].f)).slice(0, 3);
    out.push({ kind: 'pre', sev: mass, g, pos, dir, n: xs.length, e: err.length, loose, tight: err.length - loose,
      title: `${POS_LABEL[pos] || pos} · ${LF_SITN[g]}: ${dir === 'loose' ? 'too loose' : 'too tight'}`,
      ex, codes: lfPreCodes(ex[0][1].spot, pos, eff, dir),
      metric: hs => { const d = lfDecs(hs).filter(([H, D]) => LF_SITG[D.spot] === g && H.A.pos === pos); return d.length >= 5 ? lfPct(d.filter(([, D]) => D.grade !== 'good').length, d.length) : null; } });
  }
  // postflop pattern checks
  const evs = lfEvs(hands);
  LF_CHECKS.forEach(C => {
    if (C.info) return;
    const r = lfCheckEval(C, evs); if (!r.enough || !r.dev) return;
    const ex = r.xs.filter(e => C.mdf || (r.dev > 0 ? e.ok : !e.ok)).slice(-3).reverse().map(e => [e.H, null]);
    out.push({ kind: 'post', sev: Math.abs(r.dev) / 100 * r.n, C, r, title: C.title + (r.dev > 0 ? ': too often' : ': too rarely'), ex, codes: C.codes,
      metric: hs => { const q = lfCheckEval(C, lfEvs(hs)); return q.n >= 5 ? Math.round(q.v) : null; } });
  });
  return out.sort((a, b) => b.sev - a.sev);
}

// =====================================================================================
// 6. HAND TEXT (detail + export for Claude)
// =====================================================================================
const lfBB = (H, v) => Math.round(v / (H.bb || 1) * 10) / 10;
function lfCardsTxt(s) { return (LFP.cards(s).map(c => c[0] + ({ s: '♠', h: '♥', d: '♦', c: '♣' })[c[1]]).join(' ')); }
function lfHandText(H, withNotes = true) {
  const P = lfPositions(H), pos = P ? P.pos : [], A = H.A;
  const nm = (p) => p === H.hi ? 'Hero (' + (POS_LABEL[pos[p]] || '?') + ')' : (POS_LABEL[pos[p]] || 'Seat ' + H.seats[p][0]);
  const L = [];
  L.push(`${H.room} · ${H.tour ? 'Tournament' + (H.tname ? ' "' + H.tname + '"' : '') : 'Cash game'} · ${H.date} ${new Date(H.ts).toISOString().slice(11, 16)} · Hand ${H.hid}`);
  L.push(`Blinds ${H.sb}/${H.bb}${H.ante ? ' ante ' + H.ante : ''} · ${H.seats.length} players${H.A && H.A.pko ? ' · bounty tournament (PKO)' : ''}${lfIsICM(H) ? ' · ICM spot (bubble / final table)' : ''}`);
  L.push('Stacks: ' + (P ? P.order.map(p => `${nm(p)} ${lfBB(H, H.seats[p][2])}bb`).join(', ') : ''));
  L.push(`Hero: ${lfCardsTxt(H.cards)}`);
  const bd = LFP.cards(H.board); const SN = ['Preflop', 'Flop', 'Turn', 'River'];

  for (let s = 0; s <= 3; s++) {
    const xs = H.acts.filter(a => a[0] === s);
    if (s > 0 && bd.length < s + 2) break;
    const potS = (H.pot0 || 0) + H.cs.reduce((a, c) => a + c.slice(0, s).reduce((x, y) => x + y, 0), 0);
    const head = s === 0 ? 'Preflop' : `${SN[s]} (pot ${lfBB(H, potS)}bb): ${lfCardsTxt(bd.slice(0, s + 2).join(''))}`;
    const acts = xs.map(a => { const [, p, t, to, add, ai] = a; const w = nm(p);
      const tx = t === 'f' ? 'folds' : t === 'x' ? 'checks' : t === 'c' ? `calls ${lfBB(H, add)}` : t === 'b' ? `bets ${lfBB(H, to)}` : `raises to ${lfBB(H, to)}`;
      return w + ' ' + tx + (ai ? ' (all-in)' : ''); });
    L.push(head + (acts.length ? ' — ' + acts.join(', ') : ''));
  }
  const sh = Object.keys(H.shown).filter(k => +k !== H.hi).map(k => `${nm(+k)} shows ${lfCardsTxt(H.shown[k])}`);
  if (sh.length) L.push('Showdown: ' + sh.join(', '));
  L.push(`Result: Hero ${A.net >= 0 ? 'wins' : 'loses'} ${Math.abs(A.net)}bb`);
  if (withNotes) A.dec.forEach(D => {
    if (!D.spot) { if (D.why) L.push(`Leak Finder: preflop decision ${D.n + 1} not graded (${D.why}).`); return; }
    if (!D.grade || D.grade === 'na') { L.push(`Leak Finder: ${spotName(D)} — not graded (${D.why || "hand outside the chart's range for this node"}).`); return; }
    L.push(`Leak Finder: ${spotName(D)} at ${D.st}bb (real ${D.eff}bb${D.approx ? ', nearest chart' : ''}) — chart for ${D.hand}: ${D.acts.map((a, i) => a + ' ' + D.freqs[i] + '%').join(' / ')}; you: ${lfYou(D)} → ${LFGN[D.grade]}.`);
  });
  return L.join('\n');
}
function spotName(D) {
  const t = { rfi: 'first in (RFI)', vsrfi: 'vs open from ' + (POS_LABEL[D.vs] || D.vs), vsopenjam: 'vs open-jam from ' + (POS_LABEL[D.vs] || D.vs), vs3bet: 'vs 3-bet from ' + (POS_LABEL[D.vs] || D.vs),
    vsallin: 'vs all-in from ' + (POS_LABEL[D.vs] || D.vs), vslimp: 'vs limp (' + String(D.vs).split('-').map(x => POS_LABEL[x] || x).join('+') + ')', 'limp-vsraise': 'your limp vs raise from ' + (POS_LABEL[D.vs] || D.vs), 'limp-vsallin': 'your limp vs all-in from ' + (POS_LABEL[D.vs] || D.vs) }[D.spot];
  return t || D.spot;
}
function lfExport(hands) {
  const head = 'Poker Masterclass Coach · Leak Finder export\nPlease review these hands with me. Positions use 8-max names (UTG, UTG+1, LJ, HJ, CO, BU, SB, BB); amounts in big blinds. The "Leak Finder" lines compare my preflop play with GTO Wizard MTT chipEV charts (measured frequencies). Postflop there is no solver check: tell me where my lines break the course rules.\n';
  return head + '\n' + hands.map((H, i) => `### Hand ${i + 1}\n` + lfHandText(H)).join('\n\n');
}
function lfDownload(text, name) {
  const b = new Blob([text], { type: 'text/plain' }); const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
async function lfOpenHand(H0) {
  const H = await lfFull(H0);
  openModal(`Hand ${H.hid}`, (b) => {
    b.append(h(`<pre class="lfhand">${esc(lfHandText(H))}</pre>`));
    const row = h('<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:10px"></div>'); b.append(row);
    const sel = h(`<button class="btn ghost">${LFSEL.has(H.id) ? '✓ Selected for export' : 'Select for export'}</button>`);
    sel.onclick = () => { LFSEL.has(H.id) ? LFSEL.delete(H.id) : LFSEL.add(H.id); sel.textContent = LFSEL.has(H.id) ? '✓ Selected for export' : 'Select for export'; }; row.append(sel);
    const cp = h('<button class="btn ghost">Copy for Claude</button>'); cp.onclick = () => lfCopy(lfExport([H]), cp); row.append(cp);
    if (H.tour) {
      const on = lfIsICM(H);
      const ib = h(`<button class="btn ghost">${on ? 'Clear ICM mark for this tournament' : 'Mark ICM from this hand to the end of the tournament'}</button>`);
      ib.onclick = () => { if (on) delete LFICM[H.tour]; else LFICM[H.tour] = H.ts; store.set('lficm', LFICM); closeModal(); rerender(); };
      row.append(ib);
      b.append(h('<p class="muted" style="font-size:12px;margin-top:8px">ICM hands (bubble, final table) are graded against chipEV charts, which ignore pay jumps — by default they are left out of the leak numbers. Mark where the money pressure starts.</p>'));
    }
    H.A.dec.forEach(D => { if (D.file) { const e = RINDEX.find(x => x.file === D.file); if (e) { const v = h(`<button class="mini" style="margin-top:8px">See chart: ${esc(fullLabel(e))}</button>`); v.onclick = () => openLightbox(e); b.append(v); } } });
  });
}
function lfCopy(text, btn) {
  const done = () => { if (btn) { const o = btn.textContent; btn.textContent = '✓ Copied'; setTimeout(() => btn.textContent = o, 1500); } };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => lfDownload(text, 'hands-for-claude.txt'));
  else lfDownload(text, 'hands-for-claude.txt');
}

// =====================================================================================
// 7. IMPORT
// =====================================================================================
async function lfImportFiles(files, onMsg) {   // v1.16.0: streams file by file (low memory); summaries saved after every zip
  // v1.17.0: Tournament summary files are recognised and skipped (Bankroll is manual again)
  const tot = { files: 0, parsed: 0, added: 0, dup: 0, errors: 0, nohero: 0, notholdem: 0, rooms: {}, sums: 0 };
  let keys = new Set(); try { keys = new Set(await idb('hands', 'readonly', s => s.getAllKeys())); } catch (e) {}
  let batch = [];
  const flush = async () => { if (!batch.length) return; const b = batch; batch = []; await idb('hands', 'readwrite', s => { b.forEach(x => s.put(x)); }); };
  const save = flush;
  const one = async (name, txt) => {
    tot.files++;
    try {
      if (typeof brIsSummary === 'function' && brIsSummary(txt)) { tot.sums++; return; }
      const r = lfParseText(txt);
      tot.errors += r.errors; tot.nohero += r.nohero; tot.notholdem += r.notholdem;
      for (const H of r.hands) {
        tot.parsed++; tot.rooms[H.room] = (tot.rooms[H.room] || 0) + 1;
        if (keys.has(H.id)) { tot.dup++; continue; }
        keys.add(H.id); batch.push(H); tot.added++;
        if (batch.length >= 400) await flush();
      }
    } catch (e) { console.warn('import', name, e); tot.errors++; }
  };
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi];
    const pre = files.length > 1 ? `File ${fi + 1}/${files.length} · ` : '';
    if (/\.zip$/i.test(f.name)) {
      const z = await JSZip.loadAsync(f);
      const names = Object.keys(z.files).filter(n => !z.files[n].dir && /\.txt$/i.test(n));
      for (let i = 0; i < names.length; i++) {
        if (i % 5 === 0) onMsg && onMsg(`${pre}${f.name}: ${i + 1}/${names.length} files · ${tot.added} new hands…`);
        await one(names[i], await z.files[names[i]].async('string'));
      }
    } else { onMsg && onMsg(`${pre}Reading ${f.name}…`); await one(f.name, await f.text()); }
    await save();
  }
  await save();
  onMsg && onMsg('Analysing your hands…');
  await lfLoad(true);
  return tot;
}

// =====================================================================================
// 8. VIEWS  (#/leaks, #/leaks/<tab>)
// =====================================================================================
const LF_TABS = [['overview', 'Overview'], ['fix', 'Fix leaks & Study'], ['score', 'Monthly score'], ['ranges', 'Preflop ranges'], ['post', 'Postflop'], ['top', 'Top 5 leaks'], ['hands', 'Hands'], ['import', 'Import']];
async function viewLeaks(m, args) {
  const tab = args[0] || 'overview';
  m.append(h(`<div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><h2 style="margin:0">Leak Finder</h2></div>`));
  const tabs = h('<div class="chips lftabs" style="margin:10px 0 12px"></div>');
  LF_TABS.forEach(([k, l]) => { const a = h(`<a class="chip small${k === tab ? ' on' : ''}" href="#/leaks/${k}">${l}</a>`); tabs.append(a); });
  m.append(tabs);
  const body = h('<div><p class="muted">Loading your hands…</p></div>'); m.append(body);
  const tok = location.hash;
  await lfLoad();
  if (location.hash !== tok || !body.isConnected) return;   // the user moved on while hands were loading
  body.innerHTML = '';
  if (!RD) body.append(h('<div class="card empty">The measured charts (rangedata.json) are not in this data import. Re-import the latest PokerMasterclassCoach_DATA.zip in Settings to grade preflop decisions.</div>'));
  if (!LH.length && tab !== 'import') { lfEmpty(body); return; }
  ({ overview: lfOverview, fix: lfFixTab, score: lfScore, ranges: lfRanges, post: lfPost, top: lfTop, hands: lfHands, import: lfImportView })[tab](body);
}
function lfEmpty(m) {
  m.append(h(`<div class="card welcome"><h2>Find your leaks in your own hands</h2>
    <p>Import the hand histories (.txt, or a .zip of .txt files) that your poker room saves. Supported: <b>PokerStars, GGPoker (PokerCraft), CoinPoker</b>, Winamax, 888poker and other rooms that use the PokerStars text format.</p>
    <p class="muted">Everything stays on this device. Each preflop decision is compared with your GTO Wizard charts; postflop lines are checked against the course rules.</p>
    <a class="btn" href="#/leaks/import">Import hand histories</a></div>`));
}
function lfFilters(m, opts = {}) {
  const c = h('<div class="card lffilt"></div>'); m.append(c);
  const row = (lab, el) => { el.prepend(h(`<span class="lab">${lab}</span>`)); el.querySelectorAll('.chip').forEach(x => x.classList.add('small')); c.append(el); };
  const set = (k, v) => { LFS[k] = v; if (k === 'y') { LFS.m = null; LFS.w = null; LFS.d = null; } if (k === 'm') { LFS.w = null; LFS.d = null; } if (k === 'w') LFS.d = null; LFS.page = 0; saveLFS(); rerender(); };
  const years = [...new Set(LH.map(H => H.date.slice(0, 4)))].sort();
  row('Year', chipRow(['all', ...years], LFS.y || 'all', y => y === 'all' ? 'All' : y, y => set('y', y === 'all' ? null : y)));
  if (LFS.y) {
    const months = {}; LH.forEach(H => { if (H.date.startsWith(LFS.y)) { const k = +H.date.slice(5, 7); months[k] = (months[k] || 0) + 1; } });
    const MN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    row('Month', chipRow(['all', ...Object.keys(months).map(Number)], LFS.m || 'all', k => k === 'all' ? 'All' : `${MN[k]} (${months[k]})`, k => set('m', k === 'all' ? null : k)));
    if (LFS.m) {
      const pre = LFS.y + '-' + String(LFS.m).padStart(2, '0'); const days = {}, wks = {};
      LH.forEach(H => { if (H.date.startsWith(pre)) { const w = lfWk(H.date); wks[w] = (wks[w] || 0) + 1; } });
      if (LFS.w && !wks[LFS.w]) LFS.w = null;
      row('Week', chipRow(['all', ...Object.keys(wks).sort()], LFS.w || 'all', k => k === 'all' ? 'All' : `${lfWkLab(k, pre)} (${wks[k]})`, k => set('w', k === 'all' ? null : k)));
      LH.forEach(H => { if (H.date.startsWith(pre) && (!LFS.w || lfWk(H.date) === LFS.w)) { const k = +H.date.slice(8, 10); days[k] = (days[k] || 0) + 1; } });
      row('Day', chipRow(['all', ...Object.keys(days).map(Number)], LFS.d || 'all', k => k === 'all' ? 'All' : `${k} (${days[k]})`, k => set('d', k === 'all' ? null : k)));
    }
  }
  if (!opts.noPos) row('Position', chipRow(POS, LFS.pos, p => POS_LABEL[p], p => { const i = LFS.pos.indexOf(p); i >= 0 ? LFS.pos.splice(i, 1) : LFS.pos.push(p); LFS.page = 0; saveLFS(); rerender(); }));
  const rooms = [...new Set(LH.map(H => H.room))];
  if (rooms.length > 1) row('Room', chipRow(['all', ...rooms], LFS.room, r => r === 'all' ? 'All' : r, r => set('room', r)));
  if (LH.some(H => !H.tour)) row('Format', chipRow(['all', 'mtt', 'cash'], LFS.fmt, k => ({ all: 'All', mtt: 'Tournaments', cash: 'Cash' })[k], k => set('fmt', k)));
  row('ICM hands', chipRow(['excl', 'incl', 'only'], LFS.icm, k => ({ excl: 'Leave out', incl: 'Include', only: 'Only ICM' })[k], k => set('icm', k)));
  if (LH.some(H => H.A.pko)) row('Bounty (PKO)', chipRow(['incl', 'excl', 'only'], LFS.pko || 'incl', k => ({ excl: 'Leave out', incl: 'Include', only: 'Only PKO' })[k], k => set('pko', k)));
  const n = lfFilter().length;
  c.append(h(`<p class="muted" style="font-size:12px;margin:8px 0 0"><b>${n}</b> hands match.${Object.keys(LFICM).length ? '' : ' ICM: open a hand from a bubble / final table and mark it, so chipEV grading leaves those hands out.'}</p>`));
  return n;
}
function lfOverview(m) {
  const n = lfFilters(m); const hs = lfFilter(); if (!n) return;
  const H = lfHud(hs), decs = lfDecs(hs);
  const g = { good: 0, tight: 0, loose: 0 }; decs.forEach(([, D]) => g[D.grade]++);
  const tot = decs.length;
  const k = h(`<div class="card" style="margin-top:12px"><h2>Summary</h2><div class="lfkpi">
    <div><b>${H.hands}</b><span>hands</span></div>
    <div><b>${lfFmtP(H.vpip.v)}</b><span>VPIP</span></div><div><b>${lfFmtP(H.pfr.v)}</b><span>PFR</span></div>
    <div><b>${H.net == null ? '–' : H.net}</b><span>bb / 100</span></div>
    <div><b>${tot}</b><span>graded preflop decisions</span></div>
    <div style="color:${LFCOL.good}"><b>${lfFmtP(lfPct(g.good, tot))}</b><span>good</span></div>
    <div><b style="color:#B8962E">${lfFmtP(lfPct(g.tight, tot))}</b><span>too tight</span></div>
    <div><b style="color:#B85C50">${lfFmtP(lfPct(g.loose, tot))}</b><span>too loose</span></div></div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Graded = spots that exist in your charts (first in, vs open, vs 3-bet, vs limp, after your limp, vs jam / all-in). Squeezes, cold calls after a call and multi-limp pots are never graded. A play is <b>good</b> if the chart uses it at least 15% with that hand (or it is the most frequent action).</p></div>`);
  m.append(k);
  lfPlanCard(m, hs);
  lfScoreCard(m);
  // preflop vs charts
  const t = h(`<div class="card" style="margin-top:12px"><h2>Preflop: you vs the charts</h2><table class="hist lft"><thead><tr><th>Stat</th><th>You</th><th>Charts</th><th>Spots</th></tr></thead><tbody></tbody></table>
    <p class="muted" style="font-size:12px;margin:8px 0 0">"Charts" = how often the GTO Wizard chart takes that action in exactly the same spots (same position, situation and nearest stack) — so the two columns are directly comparable.</p></div>`);
  lfPreStats(hs).forEach(r => { if (!r.n) return; const d = r.you != null && r.chart != null ? r.you - r.chart : 0;
    $('tbody', t).append(h(`<tr><td>${esc(r.lab)}</td><td><b>${lfFmtP(r.you)}</b></td><td>${lfFmtP(r.chart)}</td><td>${r.n}${r.n < 20 ? ' <span class="muted">(small)</span>' : ''}${Math.abs(d) >= 8 && r.n >= 20 ? ` <span class="lfdev">${d > 0 ? '+' : ''}${Math.round(d)}</span>` : ''}</td></tr>`)); });
  m.append(t);
  // postflop HUD
  const p = h(`<div class="card" style="margin-top:12px"><h2>Postflop stats</h2><div class="lfkpi">
    ${[['cbet', 'Flop c-bet (heads-up)'], ['ftcb', 'Fold to c-bet'], ['xr', 'Check-raise vs c-bet (OOP)'], ['barrel', 'Turn barrel'], ['fold2', 'Fold to turn bet'], ['wtsd', 'Went to showdown'], ['wsd', 'Won at showdown']]
      .map(([k2, l]) => `<div><b>${lfFmtP(H[k2].v)}</b><span>${l} <i>(${H[k2].n})</i></span></div>`).join('')}</div>
    <p class="muted" style="font-size:12px;margin:8px 0 0">Course targets for these are in the <a href="#/leaks/post">Postflop</a> tab.</p></div>`);
  m.append(p);
  // evolution
  const ev = h(`<div class="card" style="margin-top:12px"><h2>Evolution ${LFS.m ? 'by day' : 'by month'}</h2><div id="lfmet"></div><div id="lfch"></div></div>`); m.append(ev);
  $('#lfmet', ev).append(chipRow(Object.keys(LF_METRICS), LFS.metric, k2 => LF_METRICS[k2][0], k2 => { LFS.metric = k2; saveLFS(); rerender(); }));
  $('#lfmet', ev).querySelectorAll('.chip').forEach(x => x.classList.add('small'));
  const met = LF_METRICS[LFS.metric] || LF_METRICS.err;
  const pts = lfBuckets(hs).map(([l, xs]) => { const r = met[1](xs); return { l: LFS.m ? l.slice(8) : l, v: r.n >= 5 ? r.v : null, n: r.n }; });
  $('#lfch', ev).innerHTML = lfChart(pts, { pct: LFS.metric !== 'net', unit: LFS.metric.match(/err|loose|tight/) ? 'decisions' : 'spots' });
  // by situation
  const bs = h(`<div class="card" style="margin-top:12px"><h2>Preflop errors by situation</h2><table class="hist lft"><thead><tr><th>Situation</th><th>Decisions</th><th>Good</th><th>Too tight</th><th>Too loose</th></tr></thead><tbody></tbody></table></div>`);
  Object.keys(LF_SITN).forEach(gk => { const xs = decs.filter(([, D]) => LF_SITG[D.spot] === gk); if (!xs.length) return;
    const c = { good: 0, tight: 0, loose: 0 }; xs.forEach(([, D]) => c[D.grade]++);
    const tr = h(`<tr class="lfclick"><td>${LF_SITN[gk]}</td><td>${xs.length}</td><td>${lfFmtP(lfPct(c.good, xs.length))}</td><td>${c.tight}</td><td>${c.loose}</td></tr>`);
    tr.onclick = () => { LFS.sit = gk; saveLFS(); go('#/leaks/ranges'); }; $('tbody', bs).append(tr); });
  m.append(bs);
}
function lfRanges(m) {
  lfFilters(m, { noPos: true });
  const c = h('<div class="card" style="margin-top:12px"></div>'); m.append(c);
  const row = (lab, el) => { el.prepend(h(`<span class="lab">${lab}</span>`)); el.querySelectorAll('.chip').forEach(x => x.classList.add('small')); c.append(el); };
  row('Situation', chipRow(Object.keys(LF_SITN), LFS.sit, k => LF_SITN[k], k => { LFS.sit = k; saveLFS(); rerender(); }));
  row('Position', chipRow(POS, LFS.gpos, p => POS_LABEL[p], p => { LFS.gpos = p; saveLFS(); rerender(); }));
  const BANDS = { all: 'All stacks', s: '≤15bb', m: '16-30bb', l: '31-60bb', xl: '60bb+' }, inB = (v) => LFS.band === 'all' || (LFS.band === 's' ? v <= 15 : LFS.band === 'm' ? v > 15 && v <= 30 : LFS.band === 'l' ? v > 30 && v <= 60 : v > 60);
  row('Stack', chipRow(Object.keys(BANDS), LFS.band, k => BANDS[k], k => { LFS.band = k; saveLFS(); rerender(); }));
  const xs = lfDecs(lfFilter()).filter(([H, D]) => LF_SITG[D.spot] === LFS.sit && H.A.pos === LFS.gpos && inB(D.eff));
  const cell = {}; xs.forEach(([H, D]) => { (cell[D.hand] ||= []).push([H, D]); });
  const cnt = { good: 0, tight: 0, loose: 0 }; xs.forEach(([, D]) => cnt[D.grade]++);
  c.append(h(`<p style="margin:10px 0 6px"><b>${xs.length}</b> decisions · <span class="lfsw" style="background:${LFCOL.good}"></span>Good ${cnt.good} · <span class="lfsw" style="background:${LFCOL.tight}"></span>Too tight ${cnt.tight} · <span class="lfsw" style="background:${LFCOL.loose}"></span>Too loose ${cnt.loose}</p>`));
  const g = h('<div class="lfgrid"></div>');
  const hands = RD ? RD.hands : [];
  hands.forEach(hd => {
    const L = cell[hd] || []; const cc = { good: 0, tight: 0, loose: 0 }; L.forEach(([, D]) => cc[D.grade]++);
    const top = L.length ? Object.keys(cc).sort((a, b) => cc[b] - cc[a] || (a === 'good' ? 1 : -1))[0] : null;
    const mix = L.length && cc[top] < L.length;
    const el = h(`<button class="lfc${L.length ? '' : ' empty'}${mix ? ' mix' : ''}" style="${top ? `background:${LFCOL[top]}` : ''}"><span>${hd}</span>${L.length ? `<b>${L.length}</b>` : ''}</button>`);
    if (L.length) el.onclick = () => lfCellList(hd, L);
    g.append(el);
  });
  c.append(g);
  c.append(h(`<p class="muted" style="font-size:12px;margin-top:8px">Colour = what happened most often with that hand (a dot marks mixed results). Number = hands played in this spot. Tap a cell to see each hand and the chart's frequencies. Stacks are matched to the nearest chart (100, 80, 60, 50, 40, 35, 30, 25, 20, 17, 14, 12, 10, 8, 5bb).</p>`));
  if (xs.length) {
    const b = h('<button class="btn ghost" style="margin-top:8px">Practise this spot in the Live trainer</button>');
    b.onclick = () => lfPractice(LFS.gpos, LFS.sit); c.append(b);
  }
}
function lfCellList(hd, L) {
  openModal(`${hd} · ${POS_LABEL[LFS.gpos]} · ${LF_SITN[LFS.sit]}`, (b) => {
    L.slice().reverse().forEach(([H, D]) => {
      const r = h(`<div class="lfrow"><span class="lfg" style="background:${LFCOL[D.grade]}"></span><div style="flex:1"><b>${LFGN[D.grade]}</b> · you <b>${esc(lfYou(D))}</b> · ${esc(spotName(D))} · ${D.eff}bb (chart ${D.st}bb${D.approx ? ', nearest' : ''})
        <div class="muted" style="font-size:12px">${H.date} · ${esc(H.room)} · chart: ${D.acts.map((a, i) => `${a} ${D.freqs[i]}%`).join(' / ')}</div></div><button class="mini">Hand</button></div>`);
      $('button', r).onclick = () => lfOpenHand(H); b.append(r);
    });
  });
}
function lfPost(m) {
  lfFilters(m); const hs = lfFilter(); const evs = lfEvs(hs);
  const c = h(`<div class="card" style="margin-top:12px"><h2>Postflop patterns vs the course</h2>
    <p class="muted" style="font-size:13px;margin-top:0">No solver here: each line counts how often you did something in a clearly defined spot and compares it with a number the course gives. Heads-up pots only. A result is shown once there are enough spots.</p></div>`);
  m.append(c);
  LF_CHECKS.forEach(C => {
    const r = lfCheckEval(C, evs);
    const st = !r.enough ? `<span class="lfst wait">${r.n}/${C.min} spots</span>` : C.info ? '<span class="lfst info">info</span>' : r.dev ? `<span class="lfst bad">${r.dev > 0 ? 'too often' : 'too rarely'}</span>` : '<span class="lfst ok">on target</span>';
    const el = h(`<div class="lfcheck"><div class="row" style="justify-content:space-between;gap:8px;flex-wrap:wrap"><div><span class="muted" style="font-size:12px">${C.street}</span><br><b>${esc(C.title)}</b></div>
      <div class="lfnums"><span>You <b>${r.enough || r.n ? lfFmtP(r.v) : '–'}</b></span><span>Course <b>${r.lo == null ? '–' : (r.lo ? Math.round(r.lo) + '–' : '≤') + Math.round(r.hi) + '%'}</b></span>${st}</div></div>
      <p style="margin:6px 0 0;font-size:13px">${esc(C.say)}</p></div>`);
    el.append(rulesBox(C.codes.filter(x => RULE[x])));
    c.append(el);
  });
}
function lfTop(m) {
  lfFilters(m); const hs = lfFilter();
  const L = lfLeaks(hs).slice(0, 5);
  const intro = h(`<div class="card" style="margin-top:12px"><h2>Top 5 leaks</h2><p class="muted" style="font-size:13px;margin:0">Ranked by how many decisions they cost (preflop: missing chart frequency added up; postflop: distance from the course number × spots). Minimum 15 graded decisions for a preflop spot and the minimum shown for each postflop check.</p>
    <p style="font-size:13px;margin:8px 0 0">The full list ordered by what each leak <b>costs</b>, with a study plan: <a href="#/leaks/fix">Fix leaks &amp; Study →</a></p></div>`);
  m.append(intro);
  if (!L.length) { m.append(h('<div class="card empty" style="margin-top:12px">No leak passes the minimum sample with this filter. Import more hands or widen the dates.</div>')); return; }
  const months = lfBuckets(LH.filter(H => (LFS.icm === 'incl' || (LFS.icm === 'only') === lfIsICM(H)) && (LFS.room === 'all' || H.room === LFS.room))).slice(-12);
  L.forEach((x, i) => {
    const el = h(`<div class="card lfleak" style="margin-top:12px"><div class="lfnum">${i + 1}</div><h3 style="margin-top:0">${esc(x.title)}</h3><div class="lfbody"></div></div>`);
    const b = $('.lfbody', el);
    if (x.kind === 'pre') {
      b.append(h(`<p><b>What you do:</b> ${x.e} of ${x.n} decisions here are off the chart (${x.loose} too loose, ${x.tight} too tight).
        ${x.dir === 'loose' ? 'You play hands — or play them more aggressively — that the chart folds or plays more passively.' : 'You fold or just call hands that the chart plays, or plays more aggressively.'}</p>`));
      const ex = h('<div class="lfex"><b>Examples</b></div>');
      x.ex.forEach(([H, D]) => { const r = h(`<div class="lfrow"><span class="lfg" style="background:${LFCOL[D.grade]}"></span><div style="flex:1">${esc(D.hand)} · ${esc(spotName(D))} · ${D.eff}bb — you <b>${esc(lfYou(D))}</b>; chart ${D.acts.map((a, j) => `${a} ${D.freqs[j]}%`).join(' / ')}</div><button class="mini">Hand</button></div>`);
        $('button', r).onclick = () => lfOpenHand(H); ex.append(r); });
      b.append(ex);
    } else {
      const r = x.r;
      b.append(h(`<p><b>What you do:</b> ${Math.round(r.v)}% over ${r.n} spots. <b>Course:</b> ${r.lo ? Math.round(r.lo) + '–' : '≤'}${Math.round(r.hi)}%. ${esc(x.C.say)}</p>`));
      if (x.ex.length) { const ex = h('<div class="lfex"><b>Examples</b></div>'); x.ex.forEach(([H]) => { const rr = h(`<div class="lfrow"><div style="flex:1">${H.date} · ${esc(POS_LABEL[H.A.pos] || '')} · ${esc(lfCardsTxt(H.cards))} · board ${esc(lfCardsTxt(H.board))}</div><button class="mini">Hand</button></div>`); $('button', rr).onclick = () => lfOpenHand(H); ex.append(rr); }); b.append(ex); }
    }
    b.append(h('<p style="margin:10px 0 4px"><b>What the course says</b></p>'));
    b.append(rulesBox(x.codes.filter(c => RULE[c])));
    const lc = {}; x.codes.forEach(c => ((RULE[c] && RULE[c].fichas) || []).forEach(id => lc[id] = (lc[id] || 0) + 1));
    const les = Object.keys(lc).filter(id => FBY[id]).sort((p, q) => lc[q] - lc[p]).slice(0, 2);   // lessons that back most of these rules first
    const acts = h('<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:10px"></div>'); b.append(acts);
    les.forEach(id => acts.append(h(`<a class="btn ghost" href="#/ficha/${encodeURIComponent(id)}">Lesson: ${esc(lfShort(FBY[id].title))}</a>`)));
    if (x.kind === 'pre') { const pb = h('<button class="btn">Fix it in the Live trainer</button>'); pb.onclick = () => lfPractice(x.pos, x.g); acts.append(pb); }
    const sp = lfSpotsFor(x.codes);
    if (sp.length) { const sb = h(`<button class="btn${x.kind === 'pre' ? ' ghost' : ''}">Practise ${sp.length} S.T.A.C.K. spot${sp.length > 1 ? 's' : ''}</button>`);
      sb.onclick = () => { drill = { list: shuffle(sp.slice()).slice(0, 10), i: 0, ok: 0, letters: 0 }; go('#/stack/drill'); }; acts.append(sb); }
    b.append(h(`<div style="margin-top:12px"><b style="font-size:13px">Tracking (${x.kind === 'pre' ? 'error % in this spot' : 'your %'} by month)</b><div>${lfSpark(months.map(([l, xs]) => ({ l, v: x.metric(xs) })))}</div></div>`));
    m.append(el);
  });
  m.append(h('<p class="muted" style="font-size:12px;margin-top:12px">For exact EV of a single postflop hand, use the GTO Wizard Analyzer. This report never invents solver numbers.</p>'));
}
const lfShort = (t) => { t = String(t || '').split(/ - | – |: /)[0]; return t.length > 60 ? t.slice(0, 57) + '…' : t; };
function lfSpotsFor(codes) {
  const ms = new Set(codes.map(c => c.split('.').slice(0, 2).join('.')));
  return SPOTS.filter(s => (s.codes || []).some(c => codes.includes(c))).concat(SPOTS.filter(s => (s.codes || []).some(c => ms.has(c.split('.').slice(0, 2).join('.')))))
    .filter((s, i, a) => a.indexOf(s) === i).slice(0, 15);
}
function lfPractice(pos, g) {
  const sitKey = { rfi: 'rfi', vsrfi: 'vsrfi', vs3bet: 'vs3bet', jam: 'jam', vslimp: 'limp', limp: 'limp' }[g] || 'rfi';
  TR.mode = 'live'; TR.pos = [pos]; TR.sit = [sitKey]; TR.stack = []; TR.vs = []; store.set('tr', TR);
  ses = { mode: 'live', n: TR.n || 20, i: 0, ok: 0, bad: 0, mid: 0, wrong: [] }; go('#/trainer/run');
}
function lfHands(m) {
  lfFilters(m);
  let hs = lfFilter().slice().reverse();
  const c = h('<div class="card" style="margin-top:12px"></div>'); m.append(c);
  const only = { all: 'All hands', err: 'Preflop errors', loose: 'Too loose', tight: 'Too tight', sd: 'Showdowns', big: 'Big pots (±20bb)' };
  const r0 = chipRow(Object.keys(only), LFS.only, k => only[k], k => { LFS.only = k; LFS.page = 0; saveLFS(); rerender(); }); r0.prepend(h('<span class="lab">Show</span>')); r0.querySelectorAll('.chip').forEach(x => x.classList.add('small')); c.append(r0);
  const fx = { err: H => H.A.dec.some(D => D.grade === 'loose' || D.grade === 'tight'), loose: H => H.A.dec.some(D => D.grade === 'loose'), tight: H => H.A.dec.some(D => D.grade === 'tight'), sd: H => H.A.post && H.A.post.sd, big: H => Math.abs(H.A.net) >= 20 }[LFS.only];
  if (fx) hs = hs.filter(fx);
  const per = 50, pages = Math.max(1, Math.ceil(hs.length / per)); LFS.page = Math.min(LFS.page, pages - 1);
  const bar = h(`<div class="row" style="flex-wrap:wrap;gap:8px;margin:10px 0"><b>${hs.length}</b> hands · selected <b id="lfseln">${LFSEL.size}</b></div>`); c.append(bar);
  const cp = h('<button class="btn small">Copy selected for Claude</button>'); cp.onclick = async () => { let sel = LH.filter(H => LFSEL.has(H.id)); if (!sel.length) return alert('Select hands first (tick the boxes).'); sel = await Promise.all(sel.map(lfFull)); lfCopy(lfExport(sel), cp); };
  const dl = h('<button class="btn ghost small">Download .txt</button>'); dl.onclick = async () => { let sel = LH.filter(H => LFSEL.has(H.id)); if (!sel.length) return alert('Select hands first (tick the boxes).'); sel = await Promise.all(sel.map(lfFull)); lfDownload(lfExport(sel), 'hands-for-claude.txt'); };
  const top = h('<button class="btn ghost small">Select the 20 biggest preflop errors</button>');
  top.onclick = () => { lfDecs(hs).filter(([, D]) => D.grade !== 'good').sort((a, b) => (b[1].bestF - b[1].f) - (a[1].bestF - a[1].f)).slice(0, 20).forEach(([H]) => LFSEL.add(H.id)); rerender(); };
  const clr = h('<button class="btn ghost small">Clear selection</button>'); clr.onclick = () => { LFSEL.clear(); rerender(); };
  bar.append(cp, dl, top, clr);
  const list = h('<div class="lflist"></div>'); c.append(list);
  hs.slice(LFS.page * per, LFS.page * per + per).forEach(H => {
    const gs = H.A.dec.filter(D => D.grade && D.grade !== 'na').map(D => `<span class="lfg" title="${LFGN[D.grade]}" style="background:${LFCOL[D.grade]}"></span>`).join('');
    const r = h(`<div class="lfrow"><input type="checkbox" ${LFSEL.has(H.id) ? 'checked' : ''}><div style="flex:1;min-width:0"><b>${esc(POS_LABEL[H.A.pos] || '?')}</b> · ${H.A.stackBB}bb · <span class="hc">${cardsHTML(lfCardsTxt(H.cards))}</span>${H.board ? ' · ' + cardsHTML(lfCardsTxt(H.board)) : ''}
      <div class="muted" style="font-size:12px">${H.date} ${new Date(H.ts).toISOString().slice(11, 16)} · ${esc(H.room)}${H.tour ? ' · MTT' : ''}${H.A.pko ? ' · PKO' : ''}${lfIsICM(H) ? ' · ICM' : ''}</div></div>${gs}<span class="lfnet ${H.A.net >= 0 ? 'pos' : 'neg'}">${H.A.net > 0 ? '+' : ''}${H.A.net}</span><button class="mini">Open</button></div>`);
    $('input', r).onchange = (ev) => { ev.target.checked ? LFSEL.add(H.id) : LFSEL.delete(H.id); $('#lfseln').textContent = LFSEL.size; };
    $('button', r).onclick = () => lfOpenHand(H);
    list.append(r);
  });
  if (pages > 1) { const pg = h('<div class="row" style="gap:8px;margin-top:10px;justify-content:center"></div>');
    const p1 = h('<button class="btn ghost small">‹ Newer</button>'); p1.disabled = LFS.page <= 0; p1.onclick = () => { LFS.page--; saveLFS(); rerender(); };
    const p2 = h('<button class="btn ghost small">Older ›</button>'); p2.disabled = LFS.page >= pages - 1; p2.onclick = () => { LFS.page++; saveLFS(); rerender(); };
    pg.append(p1, h(`<span>${LFS.page + 1} / ${pages}</span>`), p2); c.append(pg); }
}
function lfImportView(m) {
  const c = h(`<div class="card"><h2>Import hand histories</h2>
    <p>Choose one or more <b>.txt</b> files (or a <b>.zip</b> of them). Hands already imported are skipped, so you can import the same folder again every week.</p>
    <ul class="howto"><li><b>PokerStars</b>: Settings → Playing history → Hand history → open the folder (one .txt per table).</li>
    <li><b>GGPoker</b>: PokerCraft → Tournaments / Game sessions → select → Download hand histories (.zip or .txt).</li>
    <li><b>CoinPoker</b>: profile → Hand History → export the session as text.</li>
    <li>Winamax, 888poker and other rooms with the PokerStars text format also work.</li></ul>
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" id="lfpick">Choose files</button></div>
    <input type="file" id="lffile" multiple accept=".txt,.zip,text/plain,application/zip" hidden>
    <div id="lfmsg" class="muted" style="margin-top:10px"></div></div>`);
  m.append(c);
  const inp = $('#lffile', c), msg = $('#lfmsg', c);
  $('#lfpick', c).onclick = () => inp.click();
  inp.onchange = async () => {
    const files = [...inp.files]; if (!files.length) return;
    try {
      const t = await lfImportFiles(files, s => msg.textContent = s);
      msg.innerHTML = `<b>Done.</b> ${t.files} file(s) · ${t.parsed} hands read · <b>${t.added} new</b>${t.sums ? ` · ${t.sums} tournament summaries skipped` : ''} · ${t.dup} already imported${t.nohero ? ' · ' + t.nohero + ' without your cards (observed)' : ''}${t.notholdem ? ' · ' + t.notholdem + ' not Hold\'em' : ''}${t.errors ? ' · ' + t.errors + ' could not be read' : ''}<br>${Object.entries(t.rooms).map(([k, v]) => esc(k) + ': ' + v).join(' · ')}`;
      msg.append(h(`<div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap"><a class="btn" href="#/leaks/fix">Fix leaks &amp; Study →</a><a class="btn ghost" href="#/leaks/overview">Overview</a></div>`));
      inp.value = '';
      if (t.added) { LF_PLAN_NEWS = lfPlanSync(); if (LF_PLAN_NEWS.length) msg.append(h(`<p style="margin:8px 0 0"><b>${LF_PLAN_NEWS.filter(z => z[1] === 'fixed').length} leak(s) confirmed fixed</b>${LF_PLAN_NEWS.some(z => z[1] === 'back') ? ' · some came back' : ''} — see Fix leaks &amp; Study.</p>`)); }
    } catch (e) { msg.textContent = 'Import failed: ' + e.message; }
  };
  if (LH.length) {
    const by = {}; LH.forEach(H => { const k = H.room + ' · ' + H.date.slice(0, 7); by[k] = (by[k] || 0) + 1; });
    const s = h(`<div class="card" style="margin-top:12px"><h2>Stored on this device</h2><p><b>${LH.length}</b> hands · from ${LH[0].date} to ${LH[LH.length - 1].date}</p>
      <table class="hist lft"><thead><tr><th>Room · month</th><th>Hands</th></tr></thead><tbody>${Object.entries(by).sort().reverse().map(([k, v]) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`).join('')}</tbody></table></div>`);
    m.append(s);
    lfDeleteCard(m);
  }
}
// ---------- v1.17.0: delete old hands by year / month / week, and leave nothing behind ----------
const LFDEL = { by: 'month' };
const lfPerKey = (H, by) => by === 'year' ? H.date.slice(0, 4) : by === 'month' ? H.date.slice(0, 7) : lfWk(H.date);
const lfPerLab = (k, by) => by === 'year' ? k : by === 'month' ? lfMonLab(k) : 'Week ' + lfWkLab(k) + ' ' + k.slice(0, 4);
function lfDeleteCard(m) {
  const c = h(`<div class="card" style="margin-top:12px"><h2>Delete old hands</h2>
    <p class="muted" style="font-size:13px">Pick whole years, months or weeks (Monday–Sunday) to delete from this device. Everything linked to those hands is cleaned too (ICM marks, selections, monthly score). Your hand history files are not touched.</p></div>`);
  m.append(c);
  const sel = new Set();
  c.append((() => { const r = chipRow(['year', 'month', 'week'], LFDEL.by, k => ({ year: 'By year', month: 'By month', week: 'By week' })[k], k => { LFDEL.by = k; rerender(); });
    r.querySelectorAll('.chip').forEach(x => x.classList.add('small')); return r; })());
  const cnt = {}; LH.forEach(H => { const k = lfPerKey(H, LFDEL.by); cnt[k] = (cnt[k] || 0) + 1; });
  const list = h('<div class="rlist"></div>'); c.append(list);
  Object.keys(cnt).sort().reverse().forEach(k => { const r = h(`<label class="rchk"><input type="checkbox"> <b>${esc(lfPerLab(k, LFDEL.by))}</b> <span class="muted">· ${cnt[k]} hands</span></label>`);
    $('input', r).onchange = ev => { ev.target.checked ? sel.add(k) : sel.delete(k); upd(); }; list.append(r); });
  const row = h('<div class="row" style="margin-top:12px;gap:8px;flex-wrap:wrap"></div>'); c.append(row);
  const b1 = h('<button class="btn">Delete selected</button>'), b2 = h('<button class="btn ghost">Delete all imported hands</button>'), msg = h('<div class="muted" style="margin-top:8px"></div>');
  row.append(b1, b2); c.append(msg);
  const upd = () => { const n = [...sel].reduce((a, k) => a + cnt[k], 0); b1.textContent = sel.size ? `Delete selected (${n} hands)` : 'Delete selected'; b1.disabled = !sel.size; };
  upd();
  b1.onclick = async () => {
    const ids = LH.filter(H => sel.has(lfPerKey(H, LFDEL.by))).map(H => H.id);
    if (!ids.length || !confirm(`Delete ${ids.length} hands (${[...sel].sort().map(k => lfPerLab(k, LFDEL.by)).join(', ')}) from this device?`)) return;
    b1.disabled = b2.disabled = true; msg.textContent = 'Deleting…';
    try { const r = await lfDeleteHands(ids); alert(r.text); } catch (e) { alert('Delete failed: ' + e.message); }
    rerender();
  };
  b2.onclick = async () => {
    if (!confirm('Delete all ' + LH.length + ' imported hands from this device? Your hand history files are not touched.')) return;
    b1.disabled = b2.disabled = true; msg.textContent = 'Deleting…';
    try { const r = await lfDeleteHands('all'); alert(r.text); } catch (e) { alert('Delete failed: ' + e.message); }
    rerender();
  };
}
// ids = array of hand ids, or 'all'. One transaction; then every derived thing is cleaned and the store is recounted.
async function lfDeleteHands(ids) {
  const all = ids === 'all', before = (LH || []).length;
  await idb('hands', 'readwrite', st => { if (all) st.clear(); else ids.forEach(id => st.delete(id)); });
  await lfClean();
  const left = (await idb('hands', 'readonly', st => st.getAllKeys())).length;
  const want = all ? 0 : before - ids.length;
  return { left, ok: left === want, text: `Deleted ${before - left} hands. ${left} hands left on this device.${left === want ? ' ✓ Checked: nothing left behind.' : ' (Expected ' + want + ': open Import again to check.)'}` };
}
async function lfClean() {   // remove everything derived from hands that no longer exist
  await lfLoad(true);
  const tours = new Set(LH.map(H => H.tour).filter(Boolean));
  Object.keys(LFICM).forEach(t => { if (!tours.has(t)) delete LFICM[t]; }); store.set('lficm', LFICM);
  LFSEL.clear(); LF_SC_CACHE = null; LF_HIDX = null;
  if (!LH.length) { Object.keys(LFPLAN).forEach(k => delete LFPLAN[k]); saveLFPLAN(); store.set('lffixo', {}); }   // v1.19: no hands = no study plan
  const dates = new Set(LH.map(H => H.date.slice(0, 7)));
  if (LFS.y && !LH.some(H => H.date.startsWith(LFS.y))) { LFS.y = null; LFS.m = null; LFS.w = null; LFS.d = null; }
  if (LFS.m && !dates.has(LFS.y + '-' + String(LFS.m).padStart(2, '0'))) { LFS.m = null; LFS.w = null; LFS.d = null; }
  LFS.page = 0; saveLFS();
  // old Bankroll links built from hands (removed in v1.17: Bankroll is manual)
  await idb('meta', 'readwrite', st => { st.delete('brtmax'); st.delete('brhtours'); }).catch(() => {});
}

// =====================================================================================
// 9. MONTHLY SCORE  (v1.11.0)  #/leaks/score
//    0-100 + grade A-F per month: 50% preflop (share of Good decisions vs the charts),
//    30% postflop (course checks on target), 20% evolution of the Top 5 leaks.
//    Missing parts (not enough spots) are left out and the weights re-balanced.
// =====================================================================================
const LF_SCORE_MIN = 300;
const LF_SCORE_W = { pre: 50, post: 30, leak: 20 };
const LF_MN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const lfMonLab = (k) => LF_MN[+k.slice(5, 7)] + ' ' + k.slice(0, 4);
const lfScGrade = (s) => s == null ? '–' : s >= 85 ? 'A' : s >= 75 ? 'B' : s >= 65 ? 'C' : s >= 55 ? 'D' : 'F';
const lfClamp = (v) => Math.max(0, Math.min(1, v));
let LF_SC_CACHE = null;
// same filters as the rest of the Leak Finder except dates and position (the score is always the whole month)
function lfScoreBase() {
  return (LH || []).filter(H => (LFS.fmt === 'all' || (LFS.fmt === 'mtt') === !!H.tour)
    && (LFS.room === 'all' || H.room === LFS.room)
    && (LFS.icm === 'incl' || (LFS.icm === 'only') === lfIsICM(H))
    && (!LFS.pko || LFS.pko === 'incl' || (LFS.pko === 'only') === !!H.A.pko));
}
// distance of a leak from "fixed": preflop = error % in the spot, postflop = points outside the course range
function lfLeakDist(x, hs) {
  if (x.kind === 'pre') return x.metric(hs);
  const q = lfCheckEval(x.C, lfEvs(hs)); return q.n >= 5 ? Math.round(Math.abs(q.dev)) : null;
}
function lfLeakLevel(x, d) { return x.kind === 'pre' ? lfClamp(1 - d / 60) : lfClamp(1 - d / 25); }
function lfScoreMonths() {
  const base = lfScoreBase();
  const key = [LH ? LH.length : 0, LFS.fmt, LFS.room, LFS.icm, LFS.pko, Object.keys(LFICM).length].join('|');
  if (LF_SC_CACHE && LF_SC_CACHE.key === key) return LF_SC_CACHE.rows;
  const by = new Map(); base.forEach(H => { const k = H.date.slice(0, 7); if (!by.has(k)) by.set(k, []); by.get(k).push(H); });
  const keys = [...by.keys()].sort(); const rows = [];
  keys.forEach((k, i) => {
    const hs = by.get(k), prevK = i ? keys[i - 1] : null, prev = prevK ? by.get(prevK) : null;
    const R = { k, l: lfMonLab(k), hands: hs.length, prevK, parts: {}, enough: hs.length >= LF_SCORE_MIN };
    // preflop
    const decs = lfDecs(hs), good = decs.filter(([, D]) => D.grade === 'good').length;
    R.goodPct = decs.length ? 100 * good / decs.length : null;
    if (decs.length >= 50) R.parts.pre = Math.round(100 * lfClamp((R.goodPct - 60) / 35));
    R.sits = {}; Object.keys(LF_SITN).forEach(g => { const xs = decs.filter(([, D]) => LF_SITG[D.spot] === g); if (xs.length >= 10) R.sits[g] = { n: xs.length, v: 100 * xs.filter(([, D]) => D.grade === 'good').length / xs.length }; });
    // postflop
    const evs = lfEvs(hs); R.checks = {}; const cs = [];
    LF_CHECKS.forEach(C => { if (C.info) return; const r = lfCheckEval(C, evs); const id = C.id || C.k;
      if (r.enough) { const s = lfClamp(1 - Math.abs(r.dev) / 25); cs.push(s); R.checks[id] = { C, v: r.v, dev: r.dev, n: r.n, s }; } });
    if (cs.length) R.parts.post = Math.round(100 * cs.reduce((a, b) => a + b, 0) / cs.length);
    // Top 5 leaks: found in all hands before this month (or this month if there is no history yet)
    const hist = base.filter(H => H.date.slice(0, 7) < k);
    const L = lfLeaks(hist.length >= LF_SCORE_MIN ? hist : hs).slice(0, 5);
    R.leaks = []; const ls = [];
    L.forEach(x => {
      const cur = lfLeakDist(x, hs); if (cur == null) return;
      const was = prev ? lfLeakDist(x, prev) : null;
      let s, how;
      if (was == null) { s = lfLeakLevel(x, cur); how = 'level'; }
      else { const imp = was - cur; s = imp >= 3 ? 1 : imp <= -3 ? 0 : 0.5; how = imp >= 3 ? 'better' : imp <= -3 ? 'worse' : 'same'; }
      ls.push(s); R.leaks.push({ title: x.title, kind: x.kind, cur, was, s, how });
    });
    if (ls.length) R.parts.leak = Math.round(100 * ls.reduce((a, b) => a + b, 0) / ls.length);
    let w = 0, t = 0; Object.entries(R.parts).forEach(([p, v]) => { w += LF_SCORE_W[p]; t += LF_SCORE_W[p] * v; });
    R.score = R.enough && w ? Math.round(t / w) : null;
    R.grade = lfScGrade(R.score);
    rows.push(R);
  });
  LF_SC_CACHE = { key, rows };
  return rows;
}
function lfScoreBadge(R, big) {
  if (!R || R.score == null) return `<span class="lfsc none${big ? ' big' : ''}">–</span>`;
  return `<span class="lfsc g${R.grade}${big ? ' big' : ''}"><b>${R.score}</b><i>${R.grade}</i></span>`;
}
function lfScoreCard(m) {   // small card for the Overview tab
  const rows = lfScoreMonths().filter(r => r.score != null); if (!rows.length) return;
  const R = rows[rows.length - 1], P = rows.length > 1 ? rows[rows.length - 2] : null;
  const d = P ? R.score - P.score : null;
  const c = h(`<div class="card lfsccard" style="margin-top:12px"><div class="row" style="gap:14px;align-items:center;flex-wrap:wrap">${lfScoreBadge(R, true)}
    <div style="flex:1;min-width:180px"><b>Monthly score · ${esc(R.l)}</b><div class="muted" style="font-size:13px">${R.hands} hands${d != null ? ` · ${d > 0 ? '▲ +' + d : d < 0 ? '▼ ' + d : '= 0'} vs ${esc(P.l)}` : ''}</div></div>
    <a class="btn ghost small" href="#/leaks/score">See the score</a></div></div>`);
  m.append(c);
}
function lfScore(m) {
  const c0 = h('<div class="card lffilt"></div>'); m.append(c0);
  c0.append(h(`<p class="muted" style="font-size:13px;margin:0">One score per calendar month. Import your new hand histories every month (Leaks › Import) and the month appears here. The score uses the Room / Format / ICM / Bounty filters of the other tabs, never the date or position filters.</p>`));
  const rows = lfScoreMonths();
  if (!rows.length) { m.append(h('<div class="card empty" style="margin-top:12px">No hands yet.</div>')); return; }
  const scored = rows.filter(r => r.score != null);
  if (!LFS.scm || !rows.some(r => r.k === LFS.scm)) LFS.scm = (scored.length ? scored[scored.length - 1] : rows[rows.length - 1]).k;
  const R = rows.find(r => r.k === LFS.scm), P = R.prevK ? rows.find(r => r.k === R.prevK) : null;
  // month chips
  const ch = chipRow(rows.map(r => r.k), LFS.scm, k => { const r = rows.find(x => x.k === k); return `${r.l} ${r.score != null ? '· ' + r.score + ' ' + r.grade : '· –'}`; }, k => { LFS.scm = k; saveLFS(); rerender(); });
  ch.prepend(h('<span class="lab">Month</span>')); ch.querySelectorAll('.chip').forEach(x => x.classList.add('small')); c0.append(ch);
  // headline
  const d = R.score != null && P && P.score != null ? R.score - P.score : null;
  const hd = h(`<div class="card" style="margin-top:12px"><div class="row" style="gap:18px;align-items:center;flex-wrap:wrap">${lfScoreBadge(R, true)}
    <div style="flex:1;min-width:200px"><h2 style="margin:0">${esc(R.l)}</h2>
    <div class="muted">${R.hands} hands${R.enough ? '' : ` — <b>not enough hands</b> (a score needs at least ${LF_SCORE_MIN})`}</div>
    ${d != null ? `<div class="lfscd ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${d > 0 ? '▲ +' + d : d < 0 ? '▼ ' + d : '= same'} points vs ${esc(P.l)} (${P.score} ${P.grade})</div>` : P ? `<div class="muted" style="font-size:13px">${esc(P.l)}: ${P.score == null ? 'no score' : P.score}</div>` : ''}</div></div>
    <div class="lfscparts"></div>
    <p class="muted" style="font-size:12px;margin:10px 0 0">Grades: A 85+ · B 75-84 · C 65-74 · D 55-64 · F below 55. A part with too few spots is left out and the other weights are re-balanced.</p></div>`);
  const parts = $('.lfscparts', hd);
  [['pre', 'Preflop vs the charts', 50, R.goodPct != null ? `${Math.round(R.goodPct)}% of graded decisions are Good (60% = 0 points, 95%+ = 100)` : 'no graded decisions'],
   ['post', 'Postflop vs the course numbers', 30, `${Object.keys(R.checks).length} check(s) with enough spots; each loses points the further you are from the course range (25 points away = 0)`],
   ['leak', 'Your Top 5 leaks', 20, P ? `each leak: better than last month = full points, same = half, worse = 0` : `first month: points for how close each leak already is to fixed`]].forEach(([k, lab, w, how]) => {
    const v = R.parts[k], pv = P && P.parts[k] != null ? P.parts[k] : null;
    parts.append(h(`<div class="lfscpart"><div class="row" style="justify-content:space-between;gap:8px"><b>${lab} <span class="muted" style="font-weight:400">· ${w}%</span></b>
      <span>${v == null ? '<span class="muted">not enough spots</span>' : `<b>${v}</b>/100${pv != null ? ` <span class="lfdev2 ${v > pv ? 'up' : v < pv ? 'down' : ''}">${v > pv ? '▲' : v < pv ? '▼' : '='} ${v - pv > 0 ? '+' : ''}${v - pv}</span>` : ''}`}</span></div>
      <div class="lfbar"><i style="width:${v || 0}%"></i></div><div class="muted" style="font-size:12px">${how}</div></div>`));
  });
  m.append(hd);
  // chart
  const ev = h(`<div class="card" style="margin-top:12px"><h2>Score by month</h2>${lfChart(rows.map(r => ({ l: r.l.replace(/ 20(\d\d)$/, " '$1"), v: r.score, n: r.hands })), { pct: false, unit: 'hands' })}
    <p class="muted" style="font-size:12px;margin:6px 0 0">Months under ${LF_SCORE_MIN} hands have no score and are skipped in the line.</p></div>`);
  m.append(ev);
  // what went up / down
  const br = h(`<div class="card" style="margin-top:12px"><h2>What changed${P ? ' vs ' + esc(P.l) : ''}</h2></div>`); m.append(br);
  const arrow = (a, b, lowerBetter) => { if (a == null || b == null) return ''; const dd = Math.round(a - b); if (Math.abs(dd) < 2) return '<span class="lfdev2">= </span>';
    const good = lowerBetter ? dd < 0 : dd > 0; return `<span class="lfdev2 ${good ? 'up' : 'down'}">${dd > 0 ? '▲ +' : '▼ '}${dd}</span>`; };
  const t1 = h(`<table class="hist lft"><thead><tr><th>Preflop situation</th><th>Good %</th><th>${P ? esc(P.l) : 'Before'}</th><th>Change</th></tr></thead><tbody></tbody></table>`);
  Object.keys(LF_SITN).forEach(g => { const a = R.sits[g], b = P && P.sits[g]; if (!a && !b) return;
    $('tbody', t1).append(h(`<tr><td>${LF_SITN[g]}</td><td>${a ? Math.round(a.v) + '% <span class="muted">(' + a.n + ')</span>' : '–'}</td><td>${b ? Math.round(b.v) + '%' : '–'}</td><td>${arrow(a && a.v, b && b.v)}</td></tr>`)); });
  br.append(t1);
  const t2 = h(`<table class="hist lft" style="margin-top:10px"><thead><tr><th>Postflop check</th><th>You</th><th>Course</th><th>${P ? esc(P.l) : 'Before'}</th><th>Distance</th></tr></thead><tbody></tbody></table>`);
  LF_CHECKS.forEach(C => { if (C.info) return; const id = C.id || C.k, a = R.checks[id], b = P && P.checks[id]; if (!a && !b) return;
    const rng = C.mdf ? 'by the price' : (C.lo ? C.lo + '–' : '≤') + C.hi + '%';
    $('tbody', t2).append(h(`<tr><td>${esc(C.title)}</td><td>${a ? Math.round(a.v) + '%' : '–'}</td><td>${rng}</td><td>${b ? Math.round(b.v) + '%' : '–'}</td><td>${a ? (a.dev ? Math.round(Math.abs(a.dev)) + ' pts off' : '<span class="lfst ok">on target</span>') : '–'} ${arrow(a && Math.abs(a.dev), b && Math.abs(b.dev), true)}</td></tr>`)); });
  if ($('tbody', t2).children.length) br.append(t2);
  if (R.leaks.length) {
    const t3 = h(`<table class="hist lft" style="margin-top:10px"><thead><tr><th>Top 5 leak</th><th>This month</th><th>${P ? esc(P.l) : 'Before'}</th><th>Points</th></tr></thead><tbody></tbody></table>`);
    R.leaks.forEach(x => { const u = x.kind === 'pre' ? '% errors' : ' pts off';
      $('tbody', t3).append(h(`<tr><td>${esc(x.title)}</td><td>${x.cur}${u}</td><td>${x.was == null ? '–' : x.was + u}</td><td>${Math.round(x.s * 100)} <span class="muted">${x.how === 'level' ? '(level)' : x.how}</span></td></tr>`)); });
    br.append(t3);
  }
  br.append(h(`<p class="muted" style="font-size:12px;margin:8px 0 0">Leaks are taken from all your hands <i>before</i> this month, so the score rewards fixing what was already wrong. See the details in <a href="#/leaks/top">Top 5 leaks</a>.</p>`));
}

// =====================================================================================
// 10. FIX LEAKS & STUDY  (v1.19.0, COLA 29)  #/leaks/fix
//     The whole list of leaks ordered by IMPACT = how often you make the mistake x what one mistake costs (bb).
//     Preflop vs open / vs 3-bet: cost = EV(chart action) - EV(your action) from why.json (simplified model -> 'approx.';
//       when the model disagrees with the chart (check X) the chart frequency you missed is used instead).
//     Other preflop spots: chart frequency missed x bb in play in the spot x LF_KPOT.
//     Postflop checks: distance from the course number x spots x average pot x LF_KPOT ('estimated').
//     LF_KPOT = 0.18: median of (EV loss / (frequency missed x pot)) over the 109k errors of why.json where the model
//       agrees with the chart -> the same scale for every kind of leak. Good for ORDERING, never exact money.
//     Statuses (store 'lfplan'): To fix -> Studying -> Practising -> Fixed (only when hands played AFTER you started
//       confirm it) -> Back (it came back after Fixed).
// =====================================================================================
const LF_KPOT = 0.18, LF_PLAN_MIN = 15, LF_PLAN_RATE = 6, LF_FOCUS_MAX = 3;
const LF_BANDN = { s: '≤15bb', m: '16-30bb', l: '31-60bb', xl: '60bb+' };
const lfBand = (eff) => eff <= 15 ? 's' : eff <= 30 ? 'm' : eff <= 60 ? 'l' : 'xl';
const lfInBand = (b, eff) => lfBand(eff) === b;
const LFPLAN = store.get('lfplan', {});        // leak id -> { st, title, base, baseDate, at, fix, back, log[] }
const saveLFPLAN = () => store.set('lfplan', LFPLAN);
let LF_PLAN_NEWS = null;                      // what the last sync changed (shown once as a banner)
const LF_STN = { todo: 'To fix', study: 'Studying', practice: 'Practising', fixed: 'Fixed', back: 'Back' };
const lfSt = (id) => (LFPLAN[id] && LFPLAN[id].st) || 'todo';
const lfActive = (id) => ['study', 'practice'].includes(lfSt(id));
// bb in play before you act (pot), for the spots without why.json
function lfSpotPot(D) {
  const S = typeof WHY !== 'undefined' && WHY && D.file && WHY[D.file]; if (S && S.pot) return S.pot;
  const e = D.eff || 20;
  return ({ rfi: 2.5, vslimp: 3.5, 'limp-vsraise': 7, vsrfi: 4.7, vs3bet: Math.min(e, 9.2) + 2.5, vsopenjam: e + 2.5, vsallin: e + 4.7, 'limp-vsallin': e + 3.5 })[D.spot] || 4;
}
function lfEvOf(x, a) { return a === 'fold' ? 0 : (a === 'call' || a === 'check') ? x[1] : a === 'raise' ? x[2] : a === 'allin' ? x[3] : null; }
// cost of ONE preflop error in bb: { c, src: 'ev' | 'freq' }
function lfDecCost(D) {
  const S = typeof WHY !== 'undefined' && WHY && D.file && WHY[D.file], x = S && S.h && S.h[D.hand];
  if (x && x[9] !== 'X') { const b = lfEvOf(x, D.best), t = lfEvOf(x, D.act); if (b != null && t != null) return { c: Math.max(0, b - t), src: 'ev' }; }
  return { c: Math.max(0, (D.bestF - D.f) / 100) * lfSpotPot(D) * LF_KPOT, src: 'freq' };
}
function lfActName(a, g) {
  if (a === 'allin') return 'jam';
  if (a === 'raise') return ({ rfi: 'open', vsrfi: '3-bet', vs3bet: '4-bet', vslimp: 'raise', limp: 'raise' })[g] || 'raise';
  if (a === 'call') return g === 'rfi' ? 'limp' : 'call';
  return a;
}
// group decisions by situation + position + stack band; returns Map key -> [[H, D], ...] (all graded decisions)
function lfPreGroups(hands) {
  const G = new Map();
  lfDecs(hands).forEach(([H, D]) => { const k = `${LF_SITG[D.spot]}|${H.A.pos}|${lfBand(D.eff)}`; if (!G.has(k)) G.set(k, []); G.get(k).push([H, D]); });
  return G;
}
// error rate (%) of one leak (by id) in a set of hands; null when the sample is too small
function lfLeakRate(id, hands) {
  const p = id.split('|');
  if (p[0] === 'pre') {
    const [, g, pos, band, dir] = p;
    const xs = lfDecs(hands).filter(([H, D]) => LF_SITG[D.spot] === g && H.A.pos === pos && lfInBand(band, D.eff));
    if (xs.length < LF_PLAN_MIN) return { n: xs.length, v: null };
    return { n: xs.length, v: 100 * xs.filter(([, D]) => D.grade === dir).length / xs.length };
  }
  const C = LF_CHECKS.find(c => (c.id || c.k) === p[1]); if (!C) return { n: 0, v: null };
  const r = lfCheckEval(C, lfEvs(hands));
  return { n: r.n, v: r.enough ? r.v : null, dev: r.dev, lo: r.lo, hi: r.hi };
}
// is the leak gone in this sample? (same threshold that makes it a leak)
function lfLeakGone(id, R) {
  if (R.v == null) return null;
  if (id.startsWith('pre|')) return R.v < LF_PLAN_RATE;
  const dir = id.split('|')[2]; return dir === 'often' ? R.dev <= 0 : R.dev >= 0;
}
function lfPlan(hands) {
  const out = [], nh = Math.max(1, hands.length);
  for (const [k, xs] of lfPreGroups(hands)) {
    if (xs.length < LF_PLAN_MIN) continue;
    const [g, pos, band] = k.split('|');
    ['loose', 'tight'].forEach(dir => {
      const err = xs.filter(([, D]) => D.grade === dir); const rate = 100 * err.length / xs.length;
      if (err.length < 3 || rate < LF_PLAN_RATE) return;
      let cost = 0, nev = 0; const what = {}, vs = {}, hands169 = {};
      const ex = err.map(([H, D]) => { const c = lfDecCost(D); cost += c.c; if (c.src === 'ev') nev++;
        const w = `${D.act}>${D.best}`; what[w] = (what[w] || 0) + 1; if (D.vs) vs[D.vs] = (vs[D.vs] || 0) + 1; hands169[D.hand] = (hands169[D.hand] || 0) + 1;
        return [H, D, c.c]; }).sort((a, b) => b[2] - a[2]);
      const eff = xs.reduce((s, [, D]) => s + D.eff, 0) / xs.length;
      const id = `pre|${g}|${pos}|${band}|${dir}`;
      out.push({ id, kind: 'pre', g, pos, band, dir, n: xs.length, e: err.length, rate, cost, per100: 100 * cost / nh, ev: nev / err.length,
        what: Object.entries(what).sort((a, b) => b[1] - a[1]), vs: Object.entries(vs).sort((a, b) => b[1] - a[1]), hands: Object.entries(hands169).sort((a, b) => b[1] - a[1]),
        ex, codes: lfPreCodes(ex[0][1].spot, pos, eff, dir),
        title: `${POS_LABEL[pos] || pos} · ${LF_SITN[g]} · ${LF_BANDN[band]}: ${dir === 'loose' ? 'too loose' : 'too tight'}` });
    });
  }
  const evs = lfEvs(hands);
  LF_CHECKS.forEach(C => {
    if (C.info) return;
    const r = lfCheckEval(C, evs); if (!r.enough || !r.dev) return;
    const pots = r.xs.map(e => e.pot).filter(v => v > 0), pot = pots.length ? pots.reduce((a, b) => a + b, 0) / pots.length : 6;
    const wrong = Math.abs(r.dev) / 100 * r.n, cost = wrong * pot * LF_KPOT, dir = r.dev > 0 ? 'often' : 'rarely';
    const ex = r.xs.filter(e => C.mdf || (r.dev > 0 ? e.ok : !e.ok)).slice(-3).reverse().map(e => [e.H, null, null]);
    out.push({ id: `post|${C.id || C.k}|${dir}`, kind: 'post', C, r, dir, n: r.n, e: Math.round(wrong), rate: r.v, pot, cost, per100: 100 * cost / nh, ex, codes: C.codes,
      title: C.title + (r.dev > 0 ? ': too often' : ': too rarely') });
  });
  return out.sort((a, b) => b.cost - a.cost);
}
// automatic statuses: Fixed only when hands played after you started working on the leak confirm it; Back if it returns
function lfPlanSync() {
  if (!LH || !LH.length) return [];
  const base = lfScoreBase(), news = [];
  Object.entries(LFPLAN).forEach(([id, P]) => {
    if (P.st === 'study' || P.st === 'practice') {
      const after = base.filter(H => H.ts > (P.base || 0)); if (!after.length) return;
      const R = lfLeakRate(id, after), gone = lfLeakGone(id, R);
      P.check = { n: R.n, v: R.v == null ? null : Math.round(R.v), from: after[0].date, to: after[after.length - 1].date };
      if (gone) { P.st = 'fixed'; P.fix = Object.assign({ ts: base[base.length - 1].ts }, P.check); P.at = Date.now(); (P.log ||= []).push(['fixed', Date.now()]); news.push([id, 'fixed']); }
    } else if (P.st === 'fixed') {
      const after = base.filter(H => H.ts > ((P.fix && P.fix.ts) || 0)); if (!after.length) return;
      const R = lfLeakRate(id, after), gone = lfLeakGone(id, R);
      if (gone === false) { P.st = 'back'; P.back = { n: R.n, v: Math.round(R.v), from: after[0].date, to: after[after.length - 1].date }; P.at = Date.now(); (P.log ||= []).push(['back', Date.now()]); news.push([id, 'back']); }
    }
  });
  if (news.length) saveLFPLAN();
  return news;
}
function lfSetSt(x, st) {
  const P = LFPLAN[x.id] || (LFPLAN[x.id] = { st: 'todo', log: [] });
  if ((st === 'study' || st === 'practice') && !lfActive(x.id)) {
    const act = Object.keys(LFPLAN).filter(k => lfActive(k)).length;
    if (act >= LF_FOCUS_MAX && !confirm(`You already work on ${act} leaks. The plan works best with ${LF_FOCUS_MAX} at a time. Add this one anyway?`)) return false;
    const last = (LH || []).length ? LH[LH.length - 1] : null;   // only hands played AFTER this point can confirm the fix
    P.base = last ? last.ts : Date.now(); P.baseDate = last ? last.date : new Date().toISOString().slice(0, 10); delete P.check;
  }
  if (st === 'todo') { delete P.base; delete P.baseDate; delete P.check; }
  P.st = st; P.title = x.title; P.at = Date.now(); (P.log ||= []).push([st, Date.now()]);
  saveLFPLAN(); return true;
}
const lfBb = (v) => v >= 100 ? Math.round(v) : v >= 10 ? Math.round(v) : (Math.round(v * 10) / 10).toFixed(1);
function lfWhat(x) {   // plain sentence: what you do vs the chart / the course
  if (x.kind === 'post') { const r = x.r;
    return `You: <b>${Math.round(r.v)}%</b> over ${r.n} spots · course: <b>${r.lo ? Math.round(r.lo) + '–' : '≤'}${Math.round(r.hi)}%</b>${x.C.mdf ? ' (from the bet sizes you faced)' : ''}. ${esc(x.C.say)}`; }
  const parts = x.what.slice(0, 3).map(([w, c]) => { const [a, b] = w.split('>'); return `<b>${lfActName(a, x.g)}</b> where the chart <b>${lfActName(b, x.g)}s</b> ×${c}`; });
  return `${parts.join(' · ')}.`;
}
function lfFixTab(m) {
  lfFilters(m);
  const hs = lfFilter(); if (!hs.length) return;
  const news = lfPlanSync();
  if (LF_PLAN_NEWS && LF_PLAN_NEWS.length) news.push(...LF_PLAN_NEWS); LF_PLAN_NEWS = null;
  const L = lfPlan(hs), byId = {}; L.forEach(x => byId[x.id] = x);
  // banner after an import / a confirmation
  if (news.length) {
    const t = news.map(([id, w]) => `<li>${w === 'fixed' ? '✅ <b>Fixed</b>' : '↩︎ <b>Back</b>'}: ${esc((LFPLAN[id] && LFPLAN[id].title) || id)}${w === 'fixed' && LFPLAN[id].fix ? ` <span class="muted">(${LFPLAN[id].fix.n} new spots, ${LFPLAN[id].fix.v}%${id.startsWith('pre|') ? ' errors' : ''})</span>` : ''}</li>`).join('');
    m.append(h(`<div class="card lfnews" style="margin-top:12px"><b>Your new hands updated the plan</b><ul>${t}</ul></div>`));
  }
  const active = L.filter(x => lfActive(x.id)), fixedIds = Object.keys(LFPLAN).filter(id => LFPLAN[id].st === 'fixed');
  const open = L.filter(x => lfSt(x.id) !== 'fixed');
  const totCost = open.reduce((s, x) => s + x.cost, 0);
  // headline + progress
  const nAll = open.length + fixedIds.length;
  const hd = h(`<div class="card" style="margin-top:12px"><h2 style="margin-bottom:4px">Fix leaks &amp; Study</h2>
    <p class="muted" style="font-size:13px;margin:0">Every leak in these ${hs.length} hands, the most expensive first (cost = times you make the mistake × what one mistake costs). Work on 1–3 at a time: study the lesson, drill the spot, then play. A leak turns <b>Fixed</b> only when hands you import later show it is gone.</p>
    <div class="lfplanbar"><i class="pf" style="width:${nAll ? 100 * fixedIds.length / nAll : 0}%"></i><i class="pa" style="width:${nAll ? 100 * active.length / nAll : 0}%"></i></div>
    <div class="stats"><span class="stat"><b>${open.length}</b> leaks to fix</span><span class="stat"><b>${active.length}</b> in focus</span><span class="stat"><b>${fixedIds.length}</b> fixed</span><span class="stat">They cost about <b>${lfBb(totCost)} bb</b> here (≈ ${lfBb(100 * totCost / hs.length)} bb / 100 hands)</span></div></div>`);
  m.append(hd);
  if (!L.length && !fixedIds.length) { m.append(h('<div class="card empty" style="margin-top:12px">No leak passes the minimum sample with this filter (15 decisions in a spot, or the minimum of each postflop check). Import more hands or widen the dates.</div>')); return; }
  // focus
  const fc = h('<div class="card lffocus" style="margin-top:12px"><h2>Your focus now</h2></div>'); m.append(fc);
  if (active.length) fc.append(h(`<p class="muted" style="font-size:13px;margin:0">${active.map(x => `<b>#${L.indexOf(x) + 1}</b> ${esc(x.title)} <span class="lfstc s${lfSt(x.id)}">${LF_STN[lfSt(x.id)]}</span>`).join('<br>')}</p>`));
  else {
    const sug = open.filter(x => lfSt(x.id) !== 'fixed').slice(0, LF_FOCUS_MAX);
    fc.append(h(`<p style="margin:0 0 8px">Start with the ${sug.length} leak${sug.length > 1 ? 's' : ''} that cost${sug.length > 1 ? '' : 's'} the most:</p><ol class="lfsug">${sug.map(x => `<li>${esc(x.title)} <span class="muted">· ≈ ${lfBb(x.cost)} bb</span></li>`).join('')}</ol>`));
    const b = h(`<button class="btn">Start studying ${sug.length > 1 ? 'these ' + sug.length : 'it'}</button>`);
    b.onclick = () => { for (const x of sug) if (!lfActive(x.id) && !lfSetSt(x, 'study')) break; rerender(); };
    fc.append(b);
  }
  // the ordered list
  const lc = h(`<div style="margin-top:12px"></div>`); m.append(lc);
  open.forEach((x, i) => lc.append(lfFixCard(x, i + 1, hs)));
  // fixed
  if (fixedIds.length) {
    const fx = h('<div class="card" style="margin-top:12px"><h2>Fixed ✅</h2></div>'); m.append(fx);
    fixedIds.forEach(id => { const P = LFPLAN[id], x = byId[id];
      const r = h(`<div class="lfrow"><span class="lfstc sfixed">Fixed</span><div style="flex:1">${esc(P.title || id)}<div class="muted" style="font-size:12px">${P.fix ? `confirmed by ${P.fix.n} new spots (${P.fix.from} → ${P.fix.to}): ${P.fix.v}%${id.startsWith('pre|') ? ' errors' : ''}` : ''}${x ? ' · the old mistakes are still in these dates' : ''}</div></div><button class="mini">Reopen</button></div>`);
      $('button', r).onclick = () => { lfSetSt(x || { id, title: P.title }, 'todo'); rerender(); };
      fx.append(r); });
  }
  m.append(h(`<p class="muted" style="font-size:12px;margin-top:12px">Costs are estimates in big blinds, good for putting the leaks in order — not exact money. Preflop vs open / vs 3-bet uses the EV of the quick model of the <i>Why?</i> panel ("approx."); other preflop spots and postflop use the chart frequency or the course number you miss × the pot × ${LF_KPOT} (the average share of the pot a preflop mistake loses in that model) ("estimated"). For the exact EV of one hand, use the GTO Wizard Analyzer.</p>`));
}
function lfFixCard(x, num, hs) {
  const st = lfSt(x.id), P = LFPLAN[x.id] || {};
  const openC = lfActive(x.id) || st === 'back' || (store.get('lffixo', {})[x.id]);
  const el = h(`<div class="card lfleak lffix${openC ? ' open' : ''}" style="margin-top:10px" id="lf-${num}"><div class="lfnum">${num}</div>
    <div class="lffh"><div style="flex:1;min-width:0"><h3 style="margin:0">${esc(x.title)}</h3>
    <div class="muted" style="font-size:13px">${x.kind === 'pre' ? `${x.e} of ${x.n} decisions (${Math.round(x.rate)}%)` : `${Math.round(Math.abs(x.r.dev))} points off over ${x.n} spots`} · <b class="lfcost">≈ ${lfBb(x.cost)} bb</b> <span class="lfsrc">${x.kind === 'pre' && x.ev >= 0.5 ? 'approx.' : 'estimated'}</span> · ${lfBb(x.per100)} bb / 100 hands</div></div>
    <span class="lfstc s${st}">${LF_STN[st]}</span><button class="mini lftog">${openC ? 'Hide' : 'Open'}</button></div>
    <div class="lfbody"></div></div>`);
  const tog = () => { el.classList.toggle('open'); $('.lftog', el).textContent = el.classList.contains('open') ? 'Hide' : 'Open';
    const o = store.get('lffixo', {}); if (el.classList.contains('open')) o[x.id] = 1; else delete o[x.id]; store.set('lffixo', o); fill(); };
  $('.lffh', el).onclick = (ev) => { if (ev.target.closest('.lfstc')) return; tog(); };
  let filled = false;
  const fill = () => { if (filled || !el.classList.contains('open')) return; filled = true; lfFixBody($('.lfbody', el), x, st, P, hs); };
  fill();
  return el;
}
function lfFixBody(b, x, st, P, hs) {
  if (st === 'back' && P.back) b.append(h(`<p class="lfwarn">↩︎ It came back: ${P.back.v}%${x.kind === 'pre' ? ' errors' : ''} in ${P.back.n} spots played ${P.back.from} → ${P.back.to}.</p>`));
  if (lfActive(x.id)) b.append(h(`<p class="muted" style="font-size:12px;margin:6px 0">Working on it since your hands of ${esc(P.baseDate || '–')}. ${P.check && P.check.n ? `Hands after that: ${P.check.n} spots, ${P.check.v == null ? 'not enough yet' : P.check.v + '%' + (x.kind === 'pre' ? ' errors' : '')} (needs ${x.kind === 'pre' ? `${LF_PLAN_MIN}+ decisions under ${LF_PLAN_RATE}%` : `${x.C.min}+ spots on target`}).` : `It turns Fixed when the hands you import next show it is gone (${x.kind === 'pre' ? `${LF_PLAN_MIN}+ decisions in this spot under ${LF_PLAN_RATE}% errors` : `${x.C.min}+ spots on the course number`}).`}</p>`));
  b.append(h(`<p style="margin:8px 0"><b>What you do:</b> ${lfWhat(x)}</p>`));
  if (x.kind === 'pre') {
    const vs = x.vs.length ? `<div class="muted" style="font-size:12px">Against: ${x.vs.slice(0, 5).map(([v, c]) => `${v.split('-').map(p => POS_LABEL[p] || p).join('+')} ${c}`).join(' · ')}</div>` : '';
    b.append(h(`<div class="muted" style="font-size:12px">Hands you miss most: ${x.hands.slice(0, 10).map(([hd, c]) => `${hd}${c > 1 ? ' ×' + c : ''}`).join(', ')}</div>${vs}`));
    const ex = h('<div class="lfex"><b>Costliest examples</b></div>');
    x.ex.slice(0, 3).forEach(([H, D, c]) => { const r = h(`<div class="lfrow"><span class="lfg" style="background:${LFCOL[D.grade]}"></span><div style="flex:1">${esc(D.hand)} · ${esc(spotName(D))} · ${D.eff}bb — you <b>${esc(lfYou(D))}</b>; chart ${D.acts.map((a, j) => `${a} ${D.freqs[j]}%`).join(' / ')} <span class="muted">(≈ −${lfBb(c)} bb)</span></div><button class="mini">Hand</button></div>`);
      $('button', r).onclick = () => lfOpenHand(H); ex.append(r); });
    b.append(ex);
  } else if (x.ex.length) {
    const ex = h('<div class="lfex"><b>Examples</b></div>');
    x.ex.forEach(([H]) => { const rr = h(`<div class="lfrow"><div style="flex:1">${H.date} · ${esc(POS_LABEL[H.A.pos] || '')} · ${esc(lfCardsTxt(H.cards))} · board ${esc(lfCardsTxt(H.board))}</div><button class="mini">Hand</button></div>`); $('button', rr).onclick = () => lfOpenHand(H); ex.append(rr); });
    b.append(ex);
  }
  // STUDY
  b.append(h('<p style="margin:12px 0 4px"><b>Study</b></p>'));
  const lc = {}; x.codes.forEach(c => ((RULE[c] && RULE[c].fichas) || []).forEach(id => lc[id] = (lc[id] || 0) + 1));
  const les = Object.keys(lc).filter(id => FBY[id]).sort((p, q) => lc[q] - lc[p]).slice(0, 2);
  const acts = h('<div class="row" style="flex-wrap:wrap;gap:8px"></div>'); b.append(acts);
  les.forEach(id => acts.append(h(`<a class="btn ghost small" href="#/ficha/${encodeURIComponent(id)}">Lesson: ${esc(lfShort(FBY[id].title))}</a>`)));
  b.append(rulesBox(x.codes.filter(c => RULE[c])));
  if (x.kind === 'pre' && typeof whyPanel === 'function') {
    const z = x.ex.find(([, D]) => WHY && WHY[D.file]);
    if (z) { const e = RINDEX.find(r => r.file === z[1].file) || RDF[z[1].file], k = RD.hands.indexOf(z[1].hand);
      const wp = e && k >= 0 ? whyPanel(e, k, { lb: true }) : null;
      const bp = e && k >= 0 && typeof bdPanel === 'function' ? bdPanel(e, k, { lb: true, grid: true }) : null;   // v1.20.0: Range breakdown of the leak's spot
      const two = h('<div class="lf2"></div>'); b.append(two);   // v1.21.0: breakdown | Why? side by side in wide layout
      if (bp) { const w = h(`<div class="lfwhy"><p class="muted" style="font-size:12px;margin:10px 0 0">Range breakdown — the whole ${esc(spotName(z[1]))} range at ${e.stack}bb: what folds, calls, 3-bets and jams, and why.</p></div>`); w.append(bp); two.append(w); }
      if (wp) { const w = h(`<div class="lfwhy"><p class="muted" style="font-size:12px;margin:10px 0 0">Why? — your costliest example (${esc(z[1].hand)}, ${esc(spotName(z[1]))}, chart ${e.stack}bb). Tap other hands in the table.</p></div>`); w.append(wp); two.append(w); }
      if (!bp && !wp && RDF[z[1].file] && typeof miniGrid === 'function') { const w = h(`<div class="lfwhy"><p class="muted" style="font-size:12px;margin:10px 0 0">The whole ${esc(spotName(z[1]))} range at ${e.stack}bb (your hand ${esc(z[1].hand)} outlined).</p></div>`); w.append(miniGrid(RDF[z[1].file], k)); two.append(w); } }
  }
  // PRACTISE + STATUS
  const pr = h('<div class="row" style="flex-wrap:wrap;gap:8px;margin-top:12px"></div>'); b.append(pr);
  if (x.kind === 'pre') { const d = h('<button class="btn">Drill this leak</button>'); d.onclick = () => { if (st === 'todo' || st === 'back') lfSetSt(x, 'practice'); else if (st === 'study') lfSetSt(x, 'practice'); lfDrill(x); }; pr.append(d); }
  const sp = lfSpotsFor(x.codes);
  if (sp.length) { const sb = h(`<button class="btn ghost">Practise ${sp.length} S.T.A.C.K. spot${sp.length > 1 ? 's' : ''}</button>`);
    sb.onclick = () => { drill = { list: shuffle(sp.slice()).slice(0, 10), i: 0, ok: 0, letters: 0 }; go('#/stack/drill'); }; pr.append(sb); }
  const sr = h('<div class="row lfstrow" style="flex-wrap:wrap;gap:6px;margin-top:10px;align-items:center"><span class="muted" style="font-size:12px">Status:</span></div>'); b.append(sr);
  [['todo', 'To fix'], ['study', 'Studying'], ['practice', 'Practising']].forEach(([k, l]) => {
    const on = st === k || (k === 'todo' && st === 'back');
    const c = h(`<button class="chip small${on ? ' on' : ''}">${l}</button>`); c.onclick = () => { if (on) return; if (lfSetSt(x, k)) rerender(); }; sr.append(c); });
  sr.append(h(`<span class="muted" style="font-size:12px">· Fixed is set by your next imported hands</span>`));
  // tracking by month (whole history with the same room / format / ICM / bounty filters)
  const months = lfBuckets(lfScoreBase()).slice(-12);
  const pts = months.map(([l, xs]) => { const R = lfLeakRate(x.id, xs); return { l, v: R.v == null ? null : Math.round(R.v) }; });
  b.append(h(`<div style="margin-top:12px"><b style="font-size:13px">Tracking (${x.kind === 'pre' ? 'error % in this spot' : 'your %'} by month)</b><div>${lfSpark(pts)}</div></div>`));
}
// Live trainer on exactly this spot: position + situation + chart stacks of the band + the villains you met; the hands you miss come up more often
function lfDrill(x) {
  const sitKey = { rfi: 'rfi', vsrfi: 'vsrfi', vs3bet: 'vs3bet', jam: 'jam', vslimp: 'limp', limp: 'limp' }[x.g] || 'rfi';
  const ok = (e) => e.pos === x.pos && sitOf(e.type) === sitKey && RDF[e.file];
  let st = [...new Set(RINDEX.filter(e => ok(e) && lfInBand(x.band, e.stack)).map(e => e.stack))];
  if (!st.length) st = [];
  const vs = x.vs.map(([v]) => v).filter(v => RINDEX.some(e => ok(e) && e.vs === v && (!st.length || st.includes(e.stack))));
  TR.mode = 'live'; TR.pos = [x.pos]; TR.sit = [sitKey]; TR.stack = st; TR.vs = vs; store.set('tr', TR);
  ses = { mode: 'live', n: TR.n || 20, i: 0, ok: 0, bad: 0, mid: 0, wrong: [], focus: x.hands.map(([hd]) => hd), leak: x.title };
  go('#/trainer/run');
}

function lfPlanCard(m, hs) {   // small card for the Overview tab
  const L = lfPlan(hs).filter(x => lfSt(x.id) !== 'fixed'); if (!L.length) return;
  const act = L.filter(x => lfActive(x.id));
  const c = h(`<div class="card lfsccard" style="margin-top:12px"><div class="row" style="gap:14px;align-items:center;flex-wrap:wrap"><div class="lfnum0">1</div>
    <div style="flex:1;min-width:180px"><b>Most expensive leak: ${esc(L[0].title)}</b><div class="muted" style="font-size:13px">≈ ${lfBb(L[0].cost)} bb in these hands · ${L.length} leaks in the plan${act.length ? ` · ${act.length} in focus` : ''}</div></div>
    <a class="btn small" href="#/leaks/fix">Fix leaks &amp; Study →</a></div></div>`);
  m.append(c);
}
