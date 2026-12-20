// Song renderer: a tiny step-sequencer DSL -> two seamless stereo loops (main + intensity stem).
// Pure JS, written as a generator so it can run in a worker (to completion) or time-sliced on the
// main thread. Everything wraps at the loop length (note tails, reverb, delay) => gapless loops.
import { rng, hashStr, db, Reverb, PingPongDelay, peakOf, rmsOf } from './dsp.js';
import { renderNote, renderDrum } from './instruments.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// ---- notes & chords -------------------------------------------------------------------------
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function noteToMidi(s) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(s);
  if (!m) throw new Error('bad note "' + s + '"');
  return PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12 * (+m[3] + 1);
}
const QUAL = {
  '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], sus4: [0, 5, 7], sus2: [0, 2, 7],
  dim: [0, 3, 6], aug: [0, 4, 8], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], add9: [0, 4, 7, 14], 9: [0, 4, 7, 10, 14], m9: [0, 3, 7, 10, 14],
  5: [0, 7], dim7: [0, 3, 6, 9], '7sus4': [0, 5, 7, 10],
};
export function parseChord(s) {
  const m = /^([A-G])([#b]?)([^/]*)(?:\/([A-G])([#b]?))?$/.exec(s);
  if (!m || !QUAL[m[3]]) throw new Error('bad chord "' + s + '"');
  const pc = (l, a) => (PC[l] + (a === '#' ? 1 : a === 'b' ? -1 : 0) + 12) % 12;
  const root = pc(m[1], m[2]);
  return { name: s, root, bass: m[4] ? pc(m[4], m[5]) : root, tones: QUAL[m[3]] };
}
function parseChords(src, S, bars) {
  const barStrs = (Array.isArray(src) ? src : src.split('|')).map((b) => b.trim()).filter(Boolean);
  if (barStrs.length !== bars) throw new Error(`chords: ${barStrs.length} bars, expected ${bars}`);
  const tl = [];
  barStrs.forEach((b, i) => {
    const cs = b.split(/\s+/);
    const len = S / cs.length;
    cs.forEach((c, j) => tl.push({ start: i * S + j * len, len, chord: parseChord(c) }));
  });
  return tl;
}
function chordAt(tl, step, total) {
  const s = ((step % total) + total) % total;
  for (let i = tl.length - 1; i >= 0; i--) if (tl[i].start <= s + 1e-6) return tl[i];
  return tl[0];
}

// close-position voicing near `center`, voice-led from `prev`
function voice(ch, center, nv, prev) {
  const pcs = [];
  for (const t of ch.tones) { const p = (ch.root + t) % 12; if (!pcs.includes(p)) pcs.push(p); }
  let best = null, bestCost = Infinity;
  for (let r = 0; r < pcs.length; r++) {
    const lo = center - 7;
    const ns = [lo + ((pcs[r] - lo) % 12 + 12) % 12];
    for (let k = 1; k < nv; k++) {
      const pc = pcs[(r + k) % pcs.length];
      let n = ns[k - 1] + 1;
      while (((n % 12) + 12) % 12 !== pc) n++;
      ns.push(n);
    }
    let cost = Math.abs(ns.reduce((a, b) => a + b, 0) / nv - center) * 0.6;
    if (prev && prev.length === nv) for (let i = 0; i < nv; i++) cost += Math.abs(ns[i] - prev[i]);
    if (cost < bestCost) { bestCost = cost; best = ns; }
  }
  return best;
}

// ---- melody tokens:  C5:2  Eb5+G5:4!  -:4   ('|' = bar line, checked) -----------------------
function parseMel(src, S) {
  const out = [];
  let step = 0, barStart = 0, bar = 0;
  for (const tok of src.trim().split(/\s+/)) {
    if (tok === '|') {
      if (step - barStart !== S) throw new Error(`melody bar ${bar}: ${step - barStart} steps, expected ${S} (near "${tok}")`);
      barStart = step; bar++; continue;
    }
    const m = /^([^:]+):(\d+(?:\.\d+)?)([!?.]*)$/.exec(tok);
    if (!m) throw new Error('bad melody token "' + tok + '"');
    const dur = +m[2];
    if (m[1] !== '-' && m[1] !== 'r') {
      const fl = m[3];
      out.push({ step, dur, midis: m[1].split('+').map(noteToMidi), vel: fl.includes('!') ? 1 : fl.includes('?') ? 0.6 : 0.8, stac: fl.includes('.') });
    }
    step += dur;
  }
  return { notes: out, len: step };
}

// ---- pattern helpers --------------------------------------------------------------------------
const clean = (p) => p.replace(/\s+/g, '');
function barOn(tr, b) {
  const on = tr.on;
  if (!on) return true;
  if (typeof on === 'string') { const c = on[b % on.length]; return c === 'x' || c === '1'; }
  return on.some(([a, e]) => b >= a && b < e);
}
function patFor(tr, b) {
  if (tr.over && tr.over[b] !== undefined) return tr.over[b] ? clean(tr.over[b]) : null;
  if (!barOn(tr, b)) return null;
  const p = tr.pat;
  if (p == null || p === '') return null;
  return clean(Array.isArray(p) ? p[b % p.length] : p);
}
const ties = (p, i) => { let k = 0; while (p[i + 1 + k] === '-') k++; return k; };

// ---- event generation ------------------------------------------------------------------------
function swingOff(song, stepInBar) {
  let o = 0;
  if (song.swing && stepInBar % 2 === 1) o += song.swing;
  if (song.shuffle && stepInBar % 4 === 2) o += song.shuffle * 2;
  return o;
}

function trackEvents(tr, song, tl, R) {
  const S = song.S, bars = song.bars, total = S * bars, ev = [];
  const type = tr.t;
  const push = (step, e) => { e.step = step; ev.push(e); };
  if (type === 'mel') {
    const src = Array.isArray(tr.mel) ? tr.mel.join(' | ') : tr.mel;
    const { notes } = parseMel(src, S);
    const gate = tr.gate ?? 0.92, tp = tr.tr || 0;
    for (const n of notes) {
      const pos = n.step + (tr.at || 0);
      if (tr.on && !barOn(tr, ((Math.floor(pos / S) % bars) + bars) % bars)) continue;
      const sib = Math.round(((pos % S) + S) % S);
      const st = pos + (Number.isInteger(n.step) ? swingOff(song, sib) : 0);
      for (const m of n.midis) push(st, { m: m + tp, d: n.dur * (n.stac ? 0.45 : gate), v: n.vel + (sib === 0 ? 0.05 : 0) });
    }
    return ev;
  }
  let prevVoicing = null;
  for (let b = 0; b < bars; b++) {
    const p = patFor(tr, b);
    if (!p) continue;
    if (p.length !== S) throw new Error(`track ${tr.name || tr.inst || tr.drum}: pattern "${p}" has ${p.length} steps, expected ${S}`);
    for (let i = 0; i < S; i++) {
      const c = p[i];
      if (c === '.' || c === '-') continue;
      const step = b * S + i, st = step + swingOff(song, i);
      if (type === 'drum') {
        const v = c === 'X' ? 1 : c === 'o' ? 0.45 : 0.8;
        if (c === 'r') { push(st, { v: 0.6 }); push(st + 0.5, { v: 0.7 }); }
        else if (c === 'f') { push(st - 0.1, { v: 0.45 }); push(st, { v: 0.9 }); }
        else push(st, { v });
        continue;
      }
      const ent = chordAt(tl, step, total), ch = ent.chord;
      const len = (1 + ties(p, i));
      if (type === 'bass') {
        const lo = tr.lo ?? 33;
        const root = lo + ((ch.root - lo) % 12 + 12) % 12;
        const bas = lo + ((ch.bass - lo) % 12 + 12) % 12;
        const third = ch.tones.includes(3) ? 3 : 4, sev = ch.tones.includes(11) ? 11 : 10;
        const fifth = ch.tones.includes(6) && !ch.tones.includes(7) ? 6 : 7;
        let m;
        switch (c) {
          case 'R': case 'r': m = bas; break;
          case '5': m = root + fifth; if (m > lo + 16) m -= 12; break;
          case '8': m = bas + 12; break;
          case '3': m = root + third; break;
          case '7': m = root + sev; if (m > lo + 16) m -= 12; break;
          case '6': m = root + 9; break;
          case '2': m = root + 2; break;
          case 'b': m = root - 5; break;
          case 'c': { const nx = chordAt(tl, (b + 1) * S, total).chord; const nb = lo + ((nx.bass - lo) % 12 + 12) % 12; m = nb - 1; break; }
          default: continue;
        }
        push(st, { m: m + (tr.tr || 0), d: len * (tr.gate ?? 0.85), v: c === 'r' ? 0.55 : 0.85 });
      } else if (type === 'chord') {
        const v = c === 'X' ? 1 : c === 'o' ? 0.5 : c === 'u' ? 0.62 : 0.8;
        let ns;
        if (tr.power) { const lo = tr.lo ?? 40; const r0 = lo + ((ch.root - lo) % 12 + 12) % 12; ns = [r0, r0 + 7, r0 + 12]; }
        else ns = prevVoicing = voice(ch, tr.voice ?? 62, tr.nv ?? 4, prevVoicing);
        const order = c === 'u' ? [...ns].reverse() : ns;
        const strum = tr.strum || 0;
        order.forEach((m, k) => push(st + (strum * k) / song.stepSec, { m: m + (tr.tr || 0), d: len * (tr.gate ?? 0.95), v: v * (1 - k * 0.03) }));
      } else if (type === 'arp') {
        const idx = c.charCodeAt(0) - 48;
        if (idx < 0 || idx > 9) continue;
        const nv = tr.nv ?? Math.min(4, new Set(ch.tones.map((t) => t % 12)).size);
        const ns = prevVoicing = voice(ch, tr.voice ?? 64, nv, prevVoicing && prevVoicing.length === nv ? prevVoicing : null);
        const m = ns[idx % nv] + 12 * Math.floor(idx / nv);
        push(st, { m: m + (tr.tr || 0), d: len * (tr.gate ?? 0.8), v: (i % 4 === 0 ? 0.85 : 0.72) });
      }
    }
  }
  return ev;
}

// ---- rendering ----------------------------------------------------------------------------------
export function* renderSong(def, sr, { budget = 6 } = {}) {
  const T0 = now();
  const S = def.steps || 16, bars = def.bars, beat = 60 / def.bpm, stepSec = (beat * 4) / S;
  const song = { S, bars, stepSec, swing: def.swing || 0, shuffle: def.shuffle || 0 };
  const loopLen = Math.round(bars * S * stepSec * sr);
  const tl = parseChords(def.chords, S, bars);
  const R = rng(hashStr(def.id || 'song'));
  const cache = new Map();
  let slice = now(), notesRendered = 0;
  const tick = () => now() - slice > budget;

  const getNote = (inst, m, d, v) => {
    const vb = v > 0.88 ? 1 : v > 0.62 ? 0.78 : 0.55;
    const key = inst + '|' + m + '|' + Math.round(d * 500) + '|' + vb;
    let r = cache.get(key);
    if (!r) { r = renderNote(inst, m, Math.round(d * 500) / 500, vb, sr, hashStr(key)); cache.set(key, r); notesRendered++; }
    return r;
  };
  const getDrum = (name, v, variant, optKey, opt) => {
    const vb = v > 0.7 ? 1 : 0.6;
    const key = name + '|' + variant + '|' + vb + '|' + optKey;
    let r = cache.get(key);
    if (!r) { r = renderDrum(name, vb, sr, 977 + variant * 131 + hashStr(optKey), opt); cache.set(key, r); notesRendered++; }
    return r;
  };

  const stems = {};
  const stemDefs = [['main', def.tracks || []], ['intense', def.intense || []]];
  for (const [stemName, tracks] of stemDefs) {
    if (!tracks.length) { stems[stemName] = null; continue; }
    const L = new Float32Array(loopLen), Rr = new Float32Array(loopLen);
    const rev = new Float32Array(loopLen), dly = new Float32Array(loopLen);
    let pL = null, pR = null, anyRev = false, anyDly = false;
    for (const tr of tracks) {
      const evs = trackEvents(tr, song, tl, R);
      const isDrum = tr.t === 'drum';
      const optKey = isDrum ? JSON.stringify(tr.opt || {}) : '';
      const hum = tr.hum ?? (isDrum ? 0.0025 : 0.005);
      const vol = db(tr.vol ?? 0), pan = tr.pan || 0;
      const a = ((pan + 1) * Math.PI) / 4, panL = Math.cos(a) * Math.SQRT2, panR = Math.sin(a) * Math.SQRT2;
      if (tr.pump && !pL) { pL = new Float32Array(loopLen); pR = new Float32Array(loopLen); }
      const dL = tr.pump ? pL : L, dR = tr.pump ? pR : Rr;
      const rs = tr.rev || 0, ds = tr.dly || 0;
      if (rs) anyRev = true;
      if (ds) anyDly = true;
      let k = 0;
      for (const e of evs) {
        const t = e.step * stepSec + (R() * 2 - 1) * hum;
        const v = Math.min(1, e.v * (1 + (R() * 2 - 1) * (tr.vh ?? 0.07)));
        const note = isDrum ? getDrum(tr.drum, v, (k++) % 3, optKey, tr.opt || {}) : getNote(tr.inst, e.m, e.d * stepSec, v);
        const g = vol * Math.pow(v, 1.3);
        const gl = g * panL, gr = g * panR, gs = (rs * g) * 0.5, gd = (ds * g) * 0.5;
        const nL = note.L, nR = note.R || note.L, n = Math.min(nL.length, loopLen);
        let o = Math.round(t * sr) % loopLen; if (o < 0) o += loopLen;
        const n1 = Math.min(n, loopLen - o);
        mixSeg(dL, dR, rev, dly, nL, nR, 0, n1, o, gl, gr, gs, gd);
        if (n1 < n) mixSeg(dL, dR, rev, dly, nL, nR, n1, n, -n1, gl, gr, gs, gd);
        if (tick()) { yield; slice = now(); }
      }
    }
    // sidechain-style pump on the pump bus
    if (pL) {
      const depth = def.pump ?? 0.6, bs = beat * sr;
      for (let i = 0; i < loopLen; i++) {
        const ph = (i % bs) / bs;
        const q = ph < 0.5 ? 1 - ph / 0.5 : 0;
        const g = 1 - depth * q * q;
        L[i] += pL[i] * g; Rr[i] += pR[i] * g;
      }
      pL = pR = null;
    }
    const CH = 16384;
    if (anyRev) {
      const rv = new Reverb(sr, def.rev || {});
      const end = loopLen + rv.tail, wet = (def.rev && def.rev.wet) ?? 1;
      for (let i = 0; i < end; i += CH) { rv.process(rev, i, Math.min(end, i + CH), L, Rr, loopLen, wet); if (tick()) { yield; slice = now(); } }
    }
    if (anyDly) {
      const dd = def.dly || {};
      const pp = new PingPongDelay(sr, { time: (dd.beats ?? 0.75) * beat, fb: dd.fb ?? 0.32, lp: dd.lp ?? 3200 });
      const end = loopLen + pp.tail, wet = dd.wet ?? 0.8;
      for (let i = 0; i < end; i += CH) { pp.process(dly, i, Math.min(end, i + CH), L, Rr, loopLen, wet); if (tick()) { yield; slice = now(); } }
    }
    stems[stemName] = [L, Rr];
  }
  cache.clear();

  // ---- loudness: main stem to target RMS, limiter, then guarantee main+intense <= -1 dBFS
  const [mL, mR] = stems.main;
  const rms = rmsOf(mL, mR);
  const G = rms > 1e-7 ? db(def.loud ?? -17) / rms : 1;
  for (const st of [stems.main, stems.intense]) if (st) for (const c of st) for (let i = 0; i < c.length; i++) c[i] *= G;
  yield* limitStereo(stems.main[0], stems.main[1], sr, db(-2), tick, () => { slice = now(); });
  if (stems.intense) yield* limitStereo(stems.intense[0], stems.intense[1], sr, db(-5), tick, () => { slice = now(); });
  let peakSum = peakOf(mL, mR);
  if (stems.intense) {
    const [iL, iR] = stems.intense;
    peakSum = 0;
    for (let i = 0; i < loopLen; i++) { const a = Math.abs(mL[i] + iL[i]), b = Math.abs(mR[i] + iR[i]); if (a > peakSum) peakSum = a; if (b > peakSum) peakSum = b; }
  }
  const ceil = db(-1.05);
  if (peakSum > ceil) { const g = ceil / peakSum; for (const st of [stems.main, stems.intense]) if (st) for (const c of st) for (let i = 0; i < c.length; i++) c[i] *= g; peakSum = ceil; }
  return {
    main: stems.main, intense: stems.intense, loopLen, sr,
    stats: { ms: Math.round(now() - T0), notes: notesRendered, sec: +(loopLen / sr).toFixed(2), gain: +G.toFixed(2), peakSum: +peakSum.toFixed(3), rms: +rmsOf(mL, mR).toFixed(4) },
  };
}

function mixSeg(dL, dR, rev, dly, nL, nR, i0, i1, off, gl, gr, gs, gd) {
  for (let i = i0; i < i1; i++) { dL[i + off] += nL[i] * gl; dR[i + off] += nR[i] * gr; }
  if (gs) for (let i = i0; i < i1; i++) rev[i + off] += (nL[i] + nR[i]) * gs;
  if (gd) for (let i = i0; i < i1; i++) dly[i + off] += (nL[i] + nR[i]) * gd;
}

// look-ahead peak limiter (periodic: the window and the envelope wrap around the loop seam)
function* limitStereo(L, R, sr, ceil, tick, resetSlice) {
  const n = L.length, W = Math.max(8, Math.round(0.0025 * sr));
  const nb = Math.ceil(n / W), bm = new Float32Array(nb + 2);
  for (let b = 0; b < nb; b++) {
    let m = 0; const e = Math.min(n, (b + 1) * W);
    for (let i = b * W; i < e; i++) { const a = L[i] < 0 ? -L[i] : L[i], c = R[i] < 0 ? -R[i] : R[i]; if (a > m) m = a; if (c > m) m = c; }
    bm[b] = m;
  }
  bm[nb] = bm[0]; bm[nb + 1] = bm[1 % nb];
  const gt = new Float32Array(nb);
  for (let b = 0; b < nb; b++) { const m = Math.max(bm[b], bm[b + 1]); gt[b] = m > ceil ? ceil / m : 1; }
  const att = Math.exp(-1 / (0.0008 * sr)), rel = Math.exp(-1 / (0.09 * sr));
  let g = 1;
  const warm = Math.min(n, Math.round(0.4 * sr));
  for (let i = n - warm; i < n; i++) { const t = gt[(i / W) | 0]; g = t < g ? t + (g - t) * att : t + (g - t) * rel; }
  const CH = 65536;
  for (let s = 0; s < n; s += CH) {
    const e = Math.min(n, s + CH);
    for (let i = s; i < e; i++) {
      const t = gt[(i / W) | 0];
      g = t < g ? t + (g - t) * att : t + (g - t) * rel;
      let a = L[i] * g, c = R[i] * g;
      if (a > ceil) a = ceil; else if (a < -ceil) a = -ceil;
      if (c > ceil) c = ceil; else if (c < -ceil) c = -ceil;
      L[i] = a; R[i] = c;
    }
    if (tick()) { yield; resetSlice(); }
  }
}
