// Procedural sound effects for Chaos Cup. Pure JS (runs in the audio worker or on the main thread).
// SFX[name] = { fn(sr, R, variant) -> Float32Array | [L, R], vars, vol, gap, max, pv, loop }
//   vars: number of variations, vol: playback gain, gap: min seconds between two plays,
//   max: max simultaneous voices, pv: random pitch variation (+-), loop: seconds (seamless loop buffer).
import { fsin, rng, mtof, SVF, OnePole, blep, fadeEdges, fdnReverb, peakOf } from './dsp.js';
import { renderNote, renderDrum } from './instruments.js';

// ------------------------------------------------------------------------------------------------
// building blocks
const alloc = (sr, sec) => new Float32Array(Math.max(1, Math.ceil(sec * sr)));
function add(dst, src, at = 0, g = 1) {
  const o = Math.round(at);
  const n = Math.min(src.length, dst.length - o);
  for (let i = Math.max(0, -o); i < n; i++) dst[i + o] += src[i] * g;
  return dst;
}
const perc = (a, d) => (t) => (t < a ? t / a : Math.exp(-(t - a) / d));
// attack, hold until `rel` seconds, then release over r
const ahr = (a, rel, r) => (t) => (t < a ? t / a : t < rel ? 1 : Math.max(0, 1 - (t - rel) / r));
const lin = (pts) => (t) => {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const [t0, v0] = pts[i - 1], [t1, v1] = pts[i]; return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0); }
  return pts[pts.length - 1][1];
};

// oscillator with frequency function f(t) and envelope env(t)
function tone(sr, dur, { f = 440, wave = 'sine', env = null, pw = 0.5, ph = 0, h2 = 0 } = {}) {
  const n = Math.max(1, Math.round(dur * sr)), out = new Float32Array(n);
  const ff = typeof f === 'function' ? f : null;
  let p = ph, fr = ff ? 0 : f;
  const w = wave === 'sine' ? 0 : wave === 'tri' ? 1 : wave === 'saw' ? 2 : 3;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if (ff && (i & 7) === 0) fr = ff(t);
    const dt = Math.min(0.45, fr / sr);
    p += dt; if (p >= 1) p -= 1;
    let s;
    if (w === 0) s = fsin(p) + (h2 ? h2 * fsin(2 * p) : 0);
    else if (w === 1) s = 4 * (p < 0.5 ? p : 1 - p) - 1;
    else if (w === 2) s = 2 * p - 1 - blep(p, dt);
    else { s = p < pw ? 1 : -1; s += blep(p, dt); let q = p - pw; if (q < 0) q += 1; s -= blep(q, dt); }
    out[i] = s * (env ? env(t) : 1);
  }
  return out;
}

// filtered noise; f and q may be functions of t
function noise(sr, dur, { type = 'bp', f = 1000, q = 0.7, env = null, color = 'white', seed = 1 } = {}) {
  const n = Math.max(1, Math.round(dur * sr)), out = new Float32Array(n);
  const R = rng(seed), flt = new SVF(sr);
  const ff = typeof f === 'function' ? f : null, qf = typeof q === 'function' ? q : null;
  flt.setQ(ff ? ff(0) : f, qf ? qf(0) : q);
  let b = 0, p0 = 0, p1 = 0, p2 = 0;
  const tt = type === 'lp' ? 0 : type === 'hp' ? 1 : type === 'bp' ? 2 : 3;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if ((i & 31) === 0 && (ff || qf)) flt.setQ(ff ? ff(t) : f, qf ? qf(t) : q);
    let x = R() * 2 - 1;
    if (color === 'brown') { b = (b + 0.04 * x) * 0.985; x = b * 3; }
    else if (color === 'pink') { p0 = 0.997 * p0 + 0.029 * x; p1 = 0.985 * p1 + 0.032 * x; p2 = 0.95 * p2 + 0.048 * x; x = (p0 + p1 + p2 + x * 0.05) * 2.2; }
    const y = tt === 0 ? flt.lp(x) : tt === 1 ? flt.hp(x) : tt === 2 ? flt.bp(x) : x;
    out[i] = y * (env ? env(t) : 1);
  }
  return out;
}

// render a list of notes [midi, at, dur, vel, gain] with an instrument into stereo buffers
function notes(sr, inst, list, total, seed = 3) {
  const L = alloc(sr, total), Rr = alloc(sr, total);
  for (const [m, at, d, v = 0.8, g = 1] of list) {
    const r = renderNote(inst, m, d, v, sr, seed++);
    add(L, r.L, at * sr, g * v); add(Rr, r.R || r.L, at * sr, g * v);
  }
  return [L, Rr];
}
function drum(sr, name, at, total, opt = {}, vel = 0.9, seed = 5, g = 1) {
  const r = renderDrum(name, vel, sr, seed, opt);
  const L = alloc(sr, total), Rr = alloc(sr, total);
  add(L, r.L, at * sr, g); add(Rr, r.R || r.L, at * sr, g);
  return [L, Rr];
}
const st = (m) => [m, m.slice(0)];          // mono -> stereo copy
function mixSt(a, b, g = 1, at = 0) {       // add stereo/mono b into stereo a
  const [bl, br] = Array.isArray(b) ? b : [b, b];
  add(a[0], bl, at, g); add(a[1], br, at, g); return a;
}
function reverb(stereo, sr, { rt = 0.8, mix = 0.25, damp = 6000, size = 0.8 } = {}) {
  const [L, Rr] = stereo;
  const [wl, wr] = fdnReverb(L, Rr, sr, { rt, damp, size, tail: rt * 0.9 });
  const oL = new Float32Array(wl.length), oR = new Float32Array(wr.length);
  oL.set(L); oR.set(Rr);
  for (let i = 0; i < wl.length; i++) { oL[i] += wl[i] * mix; oR[i] += wr[i] * mix; }
  return [oL, oR];
}
// crossfade the tail into the head so the buffer loops seamlessly; input has `xf` extra seconds
function seamless(ch, sr, xf) {
  const X = Math.round(xf * sr), n = ch.length - X, out = new Float32Array(n);
  out.set(ch.subarray(0, n));
  for (let i = 0; i < X; i++) {
    const a = i / X, ga = Math.sin(a * Math.PI * 0.5), gb = Math.cos(a * Math.PI * 0.5);
    out[i] = ch[i] * ga + ch[n + i] * gb;
  }
  return out;
}

const PENTA = [0, 2, 4, 7, 9];

// one short clap/hand hit for crowds
function clapVariants(sr, R, k = 8) {
  const v = [];
  for (let i = 0; i < k; i++) v.push(renderDrum('clap', 0.8, sr, 100 + i * 7, { bp: 850 + R() * 1100, decay: 0.035 + R() * 0.05 }).L);
  return v;
}
function crowdClaps(sr, R, dur, density, envFn) {
  const L = alloc(sr, dur + 0.3), Rr = alloc(sr, dur + 0.3);
  const cl = clapVariants(sr, R);
  const count = Math.round(density * dur);
  for (let i = 0; i < count; i++) {
    const t = R() * dur, e = envFn(t);
    if (R() > e) continue;
    const c = cl[(R() * cl.length) | 0], g = (0.25 + R() * 0.5) * e, pan = R();
    add(L, c, t * sr, g * (1 - pan * 0.7)); add(Rr, c, t * sr, g * (0.3 + pan * 0.7));
  }
  return [L, Rr];
}

// ------------------------------------------------------------------------------------------------
export const SFX = {
  // ================= UI / flow =================
  click: { vol: 0.42, gap: 0.02, pv: 0.02, fn(sr, R) {
    const a = tone(sr, 0.05, { f: (t) => 1900 - 6000 * t, wave: 'tri', env: perc(0.0008, 0.011) });
    return add(a, noise(sr, 0.012, { type: 'hp', f: 5000, env: perc(0.0003, 0.002), seed: R() * 1e9 }), 0, 0.5);
  } },
  hover: { vol: 0.22, gap: 0.045, pv: 0.03, fn(sr) { return tone(sr, 0.045, { f: 2600, env: perc(0.002, 0.012), h2: 0.15 }); } },
  back: { vol: 0.4, pv: 0, fn(sr) {
    const a = alloc(sr, 0.16);
    add(a, tone(sr, 0.05, { f: 1318, wave: 'tri', env: perc(0.002, 0.02) }), 0);
    add(a, tone(sr, 0.08, { f: 988, wave: 'tri', env: perc(0.002, 0.03) }), 0.055 * sr);
    return a;
  } },
  join: { vol: 0.55, pv: 0, fn(sr) {
    const a = notes(sr, 'glock', [[84, 0, 0.15, 0.8], [88, 0.055, 0.15, 0.85], [91, 0.11, 0.15, 0.9], [96, 0.165, 0.4, 1]], 0.9);
    mixSt(a, notes(sr, 'pluckSquare', [[72, 0, 0.1], [76, 0.055, 0.1], [79, 0.11, 0.1], [84, 0.165, 0.2]], 0.9), 0.35);
    return a;
  } },
  leave: { vol: 0.45, pv: 0, fn(sr) {
    return notes(sr, 'pluckSquare', [[79, 0, 0.09, 0.8], [76, 0.075, 0.09, 0.7], [72, 0.15, 0.18, 0.6]], 0.6);
  } },
  ready: { vol: 0.55, pv: 0, fn(sr) {
    const a = notes(sr, 'glock', [[83, 0, 0.2, 0.85], [88, 0.09, 0.45, 1]], 1.1);
    return mixSt(a, notes(sr, 'marimba', [[71, 0, 0.2], [76, 0.09, 0.3]], 1.1), 0.4);
  } },
  count: { vol: 0.5, pv: 0, gap: 0.2, fn(sr) {
    const env = (t) => Math.min(1, t / 0.004) * (t < 0.11 ? 1 : Math.max(0, 1 - (t - 0.11) / 0.05));
    const a = tone(sr, 0.17, { f: 880, env, h2: 0.25 });
    return add(a, tone(sr, 0.17, { f: 880, wave: 'square', env, pw: 0.5 }), 0, 0.12);
  } },
  go: { vol: 0.78, pv: 0, gap: 0.3, fn(sr, R) {
    const dur = 0.85, L = alloc(sr, dur), Rr = alloc(sr, dur);
    const freqs = [523.25, 659.25, 783.99, 1046.5];
    freqs.forEach((f0, k) => {
      for (const side of [0, 1]) {
        const det = side ? 1.004 : 0.996;
        const osc = tone(sr, dur, { f: (t) => f0 * det * (1 - 0.03 * Math.exp(-t / 0.03)), wave: 'saw', ph: R(), env: ahr(0.008, 0.5, 0.3) });
        const flt = new SVF(sr);
        for (let i = 0; i < osc.length; i++) { if ((i & 31) === 0) flt.set(1800 + 6000 * Math.exp(-i / sr / 0.18), 0.25); osc[i] = flt.lp(osc[i]); }
        add(side ? Rr : L, osc, 0, k === 3 ? 0.18 : 0.26);
      }
    });
    mixSt([L, Rr], noise(sr, 0.4, { type: 'bp', f: (t) => 800 + 6000 * t, q: 0.8, env: perc(0.05, 0.1), seed: 9 }), 0.25);
    return reverb([L, Rr], sr, { rt: 0.9, mix: 0.18 });
  } },
  whistle: { vol: 0.6, pv: 0, gap: 0.5, fn(sr) {
    const dur = 1.05, out = alloc(sr, dur), R = rng(4), bp = new SVF(sr); bp.setQ(3000, 2.5);
    const blasts = [[0, 0.17], [0.25, 0.95]];
    let ph = 0;
    for (let i = 0; i < out.length; i++) {
      const t = i / sr;
      let e = 0;
      for (const [a, b] of blasts) if (t >= a && t < b + 0.04) e = Math.max(e, Math.min(1, (t - a) / 0.01) * Math.min(1, (b + 0.04 - t) / 0.04));
      if (e <= 0) { bp.bp(0); continue; }
      const trill = Math.sin(2 * Math.PI * 31 * t);
      ph += (2850 * (1 + 0.03 * trill)) / sr;
      const s = fsin(ph) * (0.75 + 0.25 * trill) + 0.12 * fsin(ph * 2) + bp.bp(R() * 2 - 1) * 0.6;
      out[i] = s * e;
    }
    return out;
  } },
  win: { vol: 0.65, pv: 0, fn(sr) {
    const a = notes(sr, 'marimba', [[72, 0, 0.12], [76, 0.08, 0.12], [79, 0.16, 0.12], [84, 0.24, 0.3], [79, 0.4, 0.5, 0.7], [84, 0.4, 0.6], [88, 0.4, 0.6]], 1.5);
    mixSt(a, notes(sr, 'glock', [[84, 0.24, 0.3, 0.7], [88, 0.4, 0.8, 0.8], [91, 0.4, 0.8, 0.8], [96, 0.4, 0.8, 0.6]], 1.5), 0.5);
    return reverb(a, sr, { rt: 0.9, mix: 0.2 });
  } },
  lose: { vol: 0.6, pv: 0, fn(sr) {
    const a = notes(sr, 'brass', [[55, 0, 0.28, 0.8], [54, 0.33, 0.28, 0.75], [53, 0.66, 0.28, 0.7], [52, 0.99, 1.0, 0.75]], 2.3);
    return reverb(a, sr, { rt: 0.8, mix: 0.15 });
  } },
  fanfare: { vol: 0.75, pv: 0, gap: 1, fn(sr) {
    const T = 3.4;
    const a = notes(sr, 'trumpet', [
      [67, 0, 0.09, 0.8], [67, 0.11, 0.09, 0.8], [67, 0.22, 0.09, 0.85], [72, 0.33, 0.42, 0.95],
      [67, 0.8, 0.13, 0.8], [72, 0.95, 0.13, 0.85], [76, 1.1, 0.13, 0.9], [79, 1.25, 1.3, 1],
    ], T, 11);
    mixSt(a, notes(sr, 'trumpet', [[64, 0.33, 0.42, 0.7], [76, 1.25, 1.3, 0.75]], T, 21), 0.55);
    mixSt(a, notes(sr, 'brass', [[48, 1.25, 1.4, 0.8], [55, 1.25, 1.4, 0.7], [60, 1.25, 1.4, 0.7], [64, 1.25, 1.4, 0.6]], T, 31), 0.45);
    mixSt(a, notes(sr, 'strings', [[60, 1.25, 1.5, 0.7], [64, 1.25, 1.5, 0.7], [67, 1.25, 1.5, 0.7], [72, 1.25, 1.5, 0.6]], T, 41), 0.5);
    mixSt(a, drum(sr, 'timpani', 0.33, T, { midi: 36 }, 0.9), 0.7);
    mixSt(a, drum(sr, 'timpani', 1.25, T, { midi: 43 }, 1), 0.8);
    mixSt(a, drum(sr, 'crash', 1.25, T, {}, 0.9), 0.12);
    return reverb(a, sr, { rt: 1.4, mix: 0.22 });
  } },
  drumroll: { vol: 0.65, pv: 0, gap: 1, fn(sr, R) {
    const T = 3.3, L = alloc(sr, T), Rr = alloc(sr, T);
    const hits = [0, 1, 2, 3].map((k) => renderDrum('snare', 0.6, sr, 50 + k, { decay: 0.09, tone: 200 }).L);
    for (let t = 0; t < 2.0; t += 0.027) {
      const g = (0.25 + 0.75 * (t / 2) ** 1.6) * (0.75 + R() * 0.25);
      const h = hits[(R() * 4) | 0];
      add(L, h, (t + R() * 0.003) * sr, g * 0.5); add(Rr, h, (t + R() * 0.003) * sr, g * 0.5);
    }
    mixSt([L, Rr], drum(sr, 'crash', 2.02, T, {}, 1), 0.2);
    mixSt([L, Rr], drum(sr, 'kick', 2.02, T, {}, 1), 0.8);
    mixSt([L, Rr], drum(sr, 'snare', 2.02, T, {}, 1), 0.6);
    return reverb([L, Rr], sr, { rt: 1, mix: 0.15 });
  }, loopFn(sr, R) {
    const T = 1.2, xf = 0.08, n = alloc(sr, T + xf + 0.2);
    const hits = [0, 1, 2, 3].map((k) => renderDrum('snare', 0.6, sr, 60 + k, { decay: 0.09, tone: 200 }).L);
    for (let t = 0; t < T + xf; t += 0.027) add(n, hits[(R() * 4) | 0], (t + R() * 0.003) * sr, 0.45 * (0.8 + R() * 0.2));
    return seamless(n.subarray(0, Math.round((T + xf) * sr)), sr, xf);
  } },
  applause: { vol: 0.55, pv: 0, gap: 1, fn(sr, R) {
    const env = lin([[0, 0.1], [0.3, 1], [1.7, 0.9], [2.8, 0]]);
    return crowdClaps(sr, R, 2.9, 260, env);
  } },
  cheer: { vol: 0.55, pv: 0, gap: 1, fn(sr, R) {
    const T = 2.6, L = alloc(sr, T), Rr = alloc(sr, T);
    for (let v = 0; v < 9; v++) {
      const f0 = 170 + R() * 160, st0 = R() * 0.25, len = 1.2 + R() * 1.0, pan = R(), vibR = 5 + R() * 3;
      const osc = tone(sr, len, { f: (t) => f0 * (1 + 0.35 * (1 - Math.exp(-t / 0.12)) - 0.1 * t) * (1 + 0.02 * Math.sin(6.283 * vibR * t)), wave: 'saw', ph: R(), env: (t) => Math.min(1, t / 0.06) * Math.max(0, 1 - t / len) ** 0.6 });
      const f1 = new SVF(sr), f2 = new SVF(sr), f3 = new SVF(sr);
      const vow = R() < 0.5 ? [750, 1200, 2600] : [600, 1900, 2700];
      f1.setQ(vow[0], 4); f2.setQ(vow[1], 5); f3.setQ(vow[2], 6);
      for (let i = 0; i < osc.length; i++) { const x = osc[i]; osc[i] = f1.bp(x) + f2.bp(x) * 0.6 + f3.bp(x) * 0.25; }
      add(L, osc, st0 * sr, 0.5 * (1 - pan * 0.6)); add(Rr, osc, st0 * sr, 0.5 * (0.4 + pan * 0.6));
    }
    mixSt([L, Rr], noise(sr, T, { type: 'bp', f: 1100, q: 0.6, env: lin([[0, 0], [0.15, 0.5], [1.6, 0.35], [2.5, 0]]), seed: 77, color: 'pink' }), 0.35);
    mixSt([L, Rr], crowdClaps(sr, R, 2.4, 160, lin([[0, 0], [0.3, 0.9], [2.3, 0]])), 0.6);
    for (let k = 0; k < 2; k++) {
      const w = tone(sr, 0.5, { f: (t) => 1900 + 900 * Math.min(1, t / 0.25), env: ahr(0.03, 0.35, 0.12), h2: 0.1 });
      mixSt([L, Rr], st(w), 0.12, (0.3 + k * 0.7 + R() * 0.2) * sr);
    }
    return reverb([L, Rr], sr, { rt: 0.9, mix: 0.2 });
  } },
  point: { vol: 0.45, pv: 0.01, fn(sr) {
    const a = alloc(sr, 0.5);
    add(a, tone(sr, 0.07, { f: 1318.5, wave: 'square', pw: 0.5, env: perc(0.002, 0.04) }), 0, 0.5);
    add(a, tone(sr, 0.42, { f: 1975.5, wave: 'square', pw: 0.5, env: perc(0.002, 0.13) }), 0.065 * sr, 0.5);
    return add(a, tone(sr, 0.42, { f: 3951, env: perc(0.002, 0.1) }), 0.065 * sr, 0.2);
  } },
  tick: { vol: 0.35, gap: 0.08, pv: 0, fn(sr) { return renderDrum('woodblock', 0.7, sr, 3, { f: 1500 }).L; } },
  roulette: { vol: 0.32, gap: 0.018, max: 4, pv: 0.03, fn(sr, R) {
    const a = tone(sr, 0.035, { f: 1250, wave: 'tri', env: perc(0.0005, 0.007) });
    return add(a, noise(sr, 0.01, { type: 'hp', f: 3500, env: perc(0.0003, 0.002), seed: R() * 1e9 }), 0, 0.5);
  } },
  pop: { vars: 3, vol: 0.45, gap: 0.015, max: 6, fn(sr, R, v) {
    const f0 = 900 + v * 180;
    const a = tone(sr, 0.09, { f: (t) => 260 + f0 * Math.exp(-t / 0.012), env: perc(0.001, 0.025) });
    return add(a, noise(sr, 0.01, { type: 'bp', f: 2500, q: 1, env: perc(0.0003, 0.002), seed: R() * 1e9 }), 0, 0.6);
  } },
  swoosh: { vol: 0.35, pv: 0.05, fn(sr, R) {
    return noise(sr, 0.38, { type: 'bp', f: lin([[0, 500], [0.16, 3200], [0.38, 1100]]), q: 1.1, env: (t) => Math.sin(Math.min(1, t / 0.38) * Math.PI) ** 1.5, seed: R() * 1e9 });
  } },
  error: { vol: 0.42, pv: 0, gap: 0.2, fn(sr) {
    const a = alloc(sr, 0.36);
    for (const at of [0, 0.17]) {
      const env = ahr(0.004, 0.11, 0.03);
      const b = tone(sr, 0.15, { f: 196, wave: 'square', env });
      add(b, tone(sr, 0.15, { f: 185, wave: 'square', env }), 0, 0.8);
      const lp = new OnePole(sr, 1600); for (let i = 0; i < b.length; i++) b[i] = lp.lp(b[i]);
      add(a, b, at * sr, 0.6);
    }
    return a;
  } },

  // ================= movement =================
  jump: { vars: 3, vol: 0.42, gap: 0.04, fn(sr, R, v) {
    const f0 = 250 + v * 25, f1 = 620 + v * 60;
    const a = tone(sr, 0.17, { f: (t) => f0 + (f1 - f0) * (1 - Math.exp(-t / 0.045)), env: perc(0.004, 0.065), h2: 0.2 });
    return add(a, tone(sr, 0.17, { f: (t) => (f0 + (f1 - f0) * (1 - Math.exp(-t / 0.045))) * 0.5, wave: 'square', env: perc(0.004, 0.04) }), 0, 0.08);
  } },
  land: { vars: 3, vol: 0.5, gap: 0.04, fn(sr, R, v) {
    const a = tone(sr, 0.16, { f: (t) => 50 + (95 + v * 15) * Math.exp(-t / 0.03), env: perc(0.002, 0.045) });
    return add(a, noise(sr, 0.1, { type: 'lp', f: 700 + v * 200, q: 0.6, env: perc(0.001, 0.025), seed: R() * 1e9, color: 'pink' }), 0, 0.7);
  } },
  dash: { vol: 0.5, gap: 0.05, fn(sr, R) {
    const a = noise(sr, 0.28, { type: 'bp', f: (t) => 600 + 4500 * Math.min(1, t / 0.12), q: 1.2, env: (t) => Math.min(1, t / 0.03) * Math.exp(-Math.max(0, t - 0.06) / 0.07), seed: R() * 1e9 });
    return add(a, tone(sr, 0.12, { f: (t) => 300 + 900 * (t / 0.12), wave: 'tri', env: perc(0.005, 0.04) }), 0, 0.25);
  } },
  step: { vars: 3, vol: 0.18, gap: 0.05, max: 3, fn(sr, R, v) {
    const a = noise(sr, 0.05, { type: 'bp', f: 1200 + v * 450, q: 1.4, env: perc(0.0008, 0.011), seed: R() * 1e9 });
    return add(a, tone(sr, 0.04, { f: 170 + v * 20, env: perc(0.001, 0.012) }), 0, 0.4);
  } },
  bump: { vars: 3, vol: 0.55, gap: 0.04, fn(sr, R, v) {
    const f0 = 210 + v * 30;
    const a = tone(sr, 0.22, { f: (t) => f0 * (0.5 + 0.5 * Math.exp(-t / 0.05)), env: perc(0.001, 0.07), h2: 0.35 });
    return add(a, noise(sr, 0.08, { type: 'lp', f: 900, q: 0.7, env: perc(0.0008, 0.018), seed: R() * 1e9 }), 0, 0.6);
  } },
  boing: { vol: 0.5, gap: 0.06, fn(sr) {
    return tone(sr, 0.6, { f: (t) => (170 + 60 * t) * (1 + 0.55 * Math.exp(-t / 0.22) * Math.sin(2 * Math.PI * 13 * t)), wave: 'tri', env: perc(0.003, 0.18) });
  } },
  whoosh: { vol: 0.45, gap: 0.06, fn(sr, R) {
    return noise(sr, 0.52, { type: 'bp', f: lin([[0, 300], [0.25, 1900], [0.52, 500]]), q: 1.3, env: (t) => Math.sin(Math.min(1, t / 0.52) * Math.PI) ** 2, seed: R() * 1e9, color: 'pink' });
  } },
  slide: { vol: 0.32, gap: 0.12, fn(sr, R) {
    const a = noise(sr, 0.55, { type: 'bp', f: 3200, q: 0.9, env: (t) => Math.min(1, t / 0.05) * Math.max(0, 1 - t / 0.55) * (0.8 + 0.2 * Math.sin(2 * Math.PI * 18 * t)), seed: R() * 1e9 });
    return add(a, noise(sr, 0.55, { type: 'hp', f: 6000, q: 0.7, env: (t) => Math.max(0, 1 - t / 0.5) * 0.4, seed: R() * 1e9 }));
  } },

  // ================= world =================
  crack: { vars: 2, vol: 0.65, gap: 0.05, fn(sr, R) {
    const a = noise(sr, 0.35, { type: 'hp', f: 1500, q: 0.7, env: perc(0.0005, 0.005), seed: R() * 1e9 });
    for (let k = 0; k < 7; k++) add(a, noise(sr, 0.02, { type: 'bp', f: 1500 + R() * 3000, q: 2, env: perc(0.0003, 0.003), seed: R() * 1e9 }), (0.01 + R() * 0.2) * sr, 0.5 + R() * 0.5);
    return add(a, tone(sr, 0.2, { f: (t) => 95 - 30 * t, wave: 'tri', env: perc(0.004, 0.06) }), 0, 0.4);
  } },
  crumble: { vars: 2, vol: 0.55, gap: 0.05, fn(sr, R) {
    const a = noise(sr, 0.65, { type: 'lp', f: 220, q: 0.7, env: perc(0.01, 0.22), seed: R() * 1e9, color: 'brown' });
    for (let k = 0; k < 13; k++) { const t = R() ** 1.5 * 0.5; add(a, noise(sr, 0.08, { type: 'lp', f: 700 + R() * 1100, q: 0.9, env: perc(0.0008, 0.015 + R() * 0.03), seed: R() * 1e9 }), t * sr, (1 - t * 1.4) * (0.5 + R() * 0.5)); }
    return a;
  } },
  shatter: { vol: 0.55, gap: 0.08, fn(sr, R) {
    const L = alloc(sr, 0.85), Rr = alloc(sr, 0.85);
    mixSt([L, Rr], noise(sr, 0.1, { type: 'hp', f: 2200, q: 0.7, env: perc(0.0005, 0.025), seed: R() * 1e9 }), 0.9);
    for (let k = 0; k < 30; k++) {
      const t = -Math.log(1 - R() * 0.97) * 0.12, f = 2500 + R() * 4800, pan = R();
      const p = tone(sr, 0.15, { f, env: perc(0.0004, 0.02 + R() * 0.06) });
      add(L, p, t * sr, 0.18 * (1 - pan * 0.7)); add(Rr, p, t * sr, 0.18 * (0.3 + pan * 0.7));
    }
    return [L, Rr];
  } },
  splash: { vars: 2, vol: 0.55, gap: 0.06, fn(sr, R) {
    const a = noise(sr, 0.7, { type: 'bp', f: (t) => 500 + 2200 * Math.exp(-t / 0.12), q: 0.8, env: perc(0.005, 0.14), seed: R() * 1e9 });
    add(a, noise(sr, 0.2, { type: 'hp', f: 3000, q: 0.7, env: perc(0.002, 0.05), seed: R() * 1e9 }), 0, 0.5);
    for (let k = 0; k < 6; k++) { const f0 = 250 + R() * 250; add(a, tone(sr, 0.06, { f: (t) => f0 * (1 + 8 * t), env: perc(0.003, 0.02) }), (0.08 + R() * 0.4) * sr, 0.25); }
    return a;
  } },
  splashBig: { vol: 0.75, gap: 0.1, fn(sr, R) {
    const T = 1.4, L = alloc(sr, T), Rr = alloc(sr, T);
    mixSt([L, Rr], tone(sr, 0.4, { f: (t) => 38 + 45 * Math.exp(-t / 0.08), env: perc(0.004, 0.13) }), 0.8);
    for (const side of [0, 1]) {
      const n = noise(sr, T, { type: 'bp', f: (t) => 380 + 2400 * Math.exp(-t / 0.2), q: 0.7, env: perc(0.006, 0.3), seed: R() * 1e9 });
      add(side ? Rr : L, n, 0, 0.9);
      add(side ? Rr : L, noise(sr, 0.4, { type: 'hp', f: 2800, q: 0.7, env: perc(0.003, 0.1), seed: R() * 1e9 }), 0.02 * sr, 0.5);
    }
    for (let k = 0; k < 14; k++) { const f0 = 200 + R() * 300, pan = R(), b = tone(sr, 0.07, { f: (t) => f0 * (1 + 9 * t), env: perc(0.003, 0.025) }); const at = (0.15 + R() * 0.9) * sr; add(L, b, at, 0.22 * (1 - pan * 0.7)); add(Rr, b, at, 0.22 * (0.3 + pan * 0.7)); }
    return [L, Rr];
  } },
  fallout: { vol: 0.42, gap: 0.2, fn(sr) {
    return tone(sr, 1.15, { f: (t) => 1500 * Math.pow(2, -t * 2.3) * (1 + 0.012 * Math.sin(2 * Math.PI * 6 * t)), env: (t) => Math.min(1, t / 0.03) * Math.min(1, (1.15 - t) / 0.12), h2: 0.12 });
  } },
  explosion: { vol: 0.9, gap: 0.08, max: 3, fn(sr, R) {
    const T = 2.0, L = alloc(sr, T), Rr = alloc(sr, T);
    for (const side of [0, 1]) {
      add(side ? Rr : L, noise(sr, T, { type: 'lp', f: (t) => 160 + 4200 * Math.exp(-t / 0.11), q: 0.75, env: perc(0.002, 0.42), seed: R() * 1e9, color: 'pink' }), 0, 1.0);
      for (let k = 0; k < 40; k++) { const t = R() ** 2 * 1.3; add(side ? Rr : L, noise(sr, 0.01, { type: 'hp', f: 1500, q: 0.7, env: perc(0.0003, 0.002), seed: R() * 1e9 }), t * sr, 0.35 * (1 - t / 1.4)); }
    }
    mixSt([L, Rr], tone(sr, 0.7, { f: (t) => 28 + 50 * Math.exp(-t / 0.09), env: perc(0.003, 0.3) }), 1.1);
    return reverb([L, Rr], sr, { rt: 1.2, mix: 0.25, damp: 3500 });
  } },
  fuse: { vol: 0.45, gap: 0.2, loop: 1.6, fn(sr, R) {
    const T = 1.6, xf = 0.1, n = noise(sr, T + xf, { type: 'hp', f: 3500, q: 0.6, seed: R() * 1e9 });
    let fl = 0.6; const lp = new OnePole(sr, 30);
    for (let i = 0; i < n.length; i++) { fl = lp.lp(R()); n[i] *= 0.45 + fl * 0.9; }
    for (let k = 0; k < 48; k++) add(n, noise(sr, 0.012, { type: 'bp', f: 2500 + R() * 4000, q: 1.5, env: perc(0.0003, 0.003), seed: R() * 1e9 }), R() * (T + xf - 0.02) * sr, 0.6 + R() * 0.6);
    return seamless(n, sr, xf);
  } },
  beep: { vol: 0.45, gap: 0.05, pv: 0, fn(sr) {
    const env = ahr(0.003, 0.07, 0.02);
    const a = tone(sr, 0.1, { f: 1046.5, env, h2: 0.2 });
    return add(a, tone(sr, 0.1, { f: 1046.5, wave: 'square', env }), 0, 0.15);
  } },
  pickup: { vars: 2, vol: 0.45, gap: 0.04, pv: 0.02, fn(sr, R, v) {
    const base = v ? 74 : 76, a = alloc(sr, 0.3);
    [0, 4, 7, 12].forEach((iv, k) => {
      const f = mtof(base + iv);
      add(a, tone(sr, 0.09, { f, wave: 'tri', env: perc(0.002, 0.04) }), k * 0.035 * sr, 0.7);
      add(a, tone(sr, 0.09, { f, wave: 'square', env: perc(0.002, 0.025) }), k * 0.035 * sr, 0.12);
    });
    return a;
  } },
  gem: { vol: 0.5, gap: 0.04, pv: 0.02, fn(sr, R) {
    const a = notes(sr, 'celesta', [[88, 0, 0.2, 0.9], [95, 0.06, 0.4, 1]], 0.8);
    for (let k = 0; k < 9; k++) mixSt(a, tone(sr, 0.12, { f: 3000 + R() * 3500, env: perc(0.001, 0.03) }), 0.06, (0.05 + R() * 0.35) * sr);
    return a;
  } },
  coin: { vars: 2, vol: 0.42, gap: 0.04, pv: 0.01, fn(sr, R, v) {
    const f1 = v ? 880 : 987.8, f2 = v ? 1174.7 : 1318.5, a = alloc(sr, 0.45);
    add(a, tone(sr, 0.065, { f: f1, wave: 'square', env: perc(0.001, 0.05) }), 0, 0.5);
    add(a, tone(sr, 0.4, { f: f2, wave: 'square', env: perc(0.001, 0.12) }), 0.06 * sr, 0.5);
    return a;
  } },
  powerup: { vol: 0.5, gap: 0.2, pv: 0, fn(sr) {
    const a = alloc(sr, 0.7);
    for (let k = 0; k < 13; k++) {
      const m = 72 + [0, 4, 7][k % 3] + 12 * Math.floor(k / 3);
      add(a, tone(sr, 0.06, { f: mtof(m), wave: 'square', pw: 0.3, env: perc(0.001, 0.03) }), k * 0.032 * sr, 0.35);
    }
    return add(a, tone(sr, 0.25, { f: (t) => mtof(96) * (1 + 0.02 * Math.sin(2 * Math.PI * 9 * t)), env: perc(0.003, 0.09) }), 0.45 * sr, 0.3);
  } },
  zap: { vol: 0.48, gap: 0.05, fn(sr, R) {
    const n = alloc(sr, 0.3), lp = new OnePole(sr, 300); let ph = 0;
    for (let i = 0; i < n.length; i++) { const t = i / sr, j = lp.lp(R() * 2 - 1) * 8; ph += (140 * (1 + j)) / sr; ph -= Math.floor(ph); n[i] = (2 * ph - 1) * perc(0.002, 0.1)(t); }
    return add(n, noise(sr, 0.3, { type: 'hp', f: 2500, q: 0.7, env: (t) => perc(0.001, 0.08)(t) * (R() < 0.3 ? 1 : 0.2), seed: R() * 1e9 }), 0, 0.6);
  } },
  laser: { vol: 0.38, gap: 0.2, loop: 2.0, fn(sr, R) {
    const T = 2.0, xf = 0.05, n = alloc(sr, T + xf);
    const lp = new SVF(sr); let p1 = 0, p2 = 0, p3 = 0;
    for (let i = 0; i < n.length; i++) {
      const t = i / sr;
      p1 += 110 / sr; p2 += 110.5 / sr; p3 += 1760 / sr;
      p1 -= Math.floor(p1); p2 -= Math.floor(p2); p3 -= Math.floor(p3);
      if ((i & 31) === 0) lp.set(700 + 400 * Math.sin(2 * Math.PI * 1 * t), 0.4);
      n[i] = lp.lp((2 * p1 - 1) + (2 * p2 - 1)) * 0.5 + fsin(p3) * 0.08 * (0.7 + 0.3 * Math.sin(2 * Math.PI * 2 * t));
    }
    return seamless(n, sr, xf);
  } },
  shoot: { vol: 0.42, gap: 0.03, fn(sr, R) {
    const a = tone(sr, 0.18, { f: (t) => 260 + 1500 * Math.exp(-t / 0.045), wave: 'square', pw: 0.4, env: perc(0.001, 0.07) });
    const lp = new OnePole(sr, 3500); for (let i = 0; i < a.length; i++) a[i] = lp.lp(a[i]);
    return add(a, noise(sr, 0.05, { type: 'hp', f: 3000, q: 0.7, env: perc(0.0005, 0.01), seed: R() * 1e9 }), 0, 0.5);
  } },
  paint: { vars: 2, vol: 0.48, gap: 0.03, fn(sr, R) {
    const a = noise(sr, 0.32, { type: 'bp', f: (t) => 1300 - 1500 * t, q: 1.4, env: perc(0.003, 0.07), seed: R() * 1e9 });
    add(a, tone(sr, 0.1, { f: (t) => 150 + 200 * Math.exp(-t / 0.02), env: perc(0.002, 0.045) }), 0, 0.6);
    for (let k = 0; k < 4; k++) add(a, noise(sr, 0.03, { type: 'bp', f: 2500 + R() * 2500, q: 2, env: perc(0.001, 0.008), seed: R() * 1e9 }), (0.04 + R() * 0.2) * sr, 0.4);
    return a;
  } },
  splat: { vars: 3, vol: 0.55, gap: 0.03, fn(sr, R, v) {
    const a = noise(sr, 0.3, { type: 'lp', f: 900 + v * 200, q: 0.9, env: perc(0.002, 0.055), seed: R() * 1e9 });
    add(a, tone(sr, 0.12, { f: (t) => 70 + (220 + v * 40) * Math.exp(-t / 0.025), env: perc(0.001, 0.06) }), 0, 0.8);
    return add(a, noise(sr, 0.3, { type: 'bp', f: 650, q: 1.5, env: perc(0.01, 0.1), seed: R() * 1e9 }), 0.015 * sr, 0.3);
  } },
  thud: { vol: 0.65, gap: 0.04, fn(sr, R) {
    const a = tone(sr, 0.35, { f: (t) => 42 + 55 * Math.exp(-t / 0.05), env: perc(0.002, 0.15) });
    return add(a, noise(sr, 0.12, { type: 'lp', f: 600, q: 0.7, env: perc(0.001, 0.04), seed: R() * 1e9, color: 'pink' }), 0, 0.8);
  } },
  stack: { vars: 2, vol: 0.55, gap: 0.03, fn(sr, R, v) {
    const a = renderDrum('woodblock', 0.9, sr, 7 + v, { f: 600 + v * 90 }).L;
    const out = alloc(sr, 0.3);
    add(out, a, 0, 0.8);
    return add(out, tone(sr, 0.2, { f: (t) => 70 + 90 * Math.exp(-t / 0.03), env: perc(0.001, 0.05) }), 0, 0.7);
  } },
  perfect: { vol: 0.55, gap: 0.1, pv: 0, fn(sr, R) {
    const a = notes(sr, 'glock', [[88, 0, 0.5, 0.9], [95, 0, 0.5, 0.8], [100, 0.08, 0.6, 1]], 1.2);
    for (let k = 0; k < 12; k++) mixSt(a, tone(sr, 0.1, { f: 2000 * Math.pow(1.11, k), env: perc(0.001, 0.025) }), 0.08, k * 0.02 * sr);
    return reverb(a, sr, { rt: 0.9, mix: 0.2 });
  } },
  wobble: { vol: 0.42, gap: 0.1, fn(sr) {
    const n = alloc(sr, 0.75), lp = new SVF(sr); let ph = 0;
    for (let i = 0; i < n.length; i++) {
      const t = i / sr, w = Math.sin(2 * Math.PI * 7 * t);
      ph += (120 * (1 + 0.03 * w)) / sr; ph -= Math.floor(ph);
      if ((i & 31) === 0) lp.set(850 + 550 * w, 0.55);
      n[i] = lp.lp(2 * ph - 1) * ahr(0.02, 0.55, 0.2)(t);
    }
    return n;
  } },
  collapse: { vol: 0.75, gap: 0.3, fn(sr, R) {
    const T = 1.6, L = alloc(sr, T), Rr = alloc(sr, T);
    mixSt([L, Rr], noise(sr, T, { type: 'lp', f: 260, q: 0.7, env: perc(0.02, 0.45), seed: R() * 1e9, color: 'brown' }), 1.0);
    for (let k = 0; k < 18; k++) {
      const t = R() ** 1.6 * 1.1, pan = R();
      const c = R() < 0.6 ? renderDrum('woodblock', 0.8, sr, k, { f: 380 + R() * 520 }).L : tone(sr, 0.2, { f: (tt) => 60 + 80 * Math.exp(-tt / 0.03), env: perc(0.001, 0.05) });
      const g = (0.6 + R() * 0.4) * (1 - t * 0.5);
      add(L, c, t * sr, g * (1 - pan * 0.7)); add(Rr, c, t * sr, g * (0.3 + pan * 0.7));
    }
    return [L, Rr];
  } },
  engine: { vol: 0.42, gap: 0.2, loop: 1.0, fn(sr, R) {
    const T = 1.0, xf = 0.02, n = alloc(sr, T + xf), lp = new SVF(sr); lp.set(750, 0.35);
    let p1 = 0, p2 = 0;
    for (let i = 0; i < n.length; i++) {
      const t = i / sr;
      p1 += 55 / sr; p2 += 110 / sr; p1 -= Math.floor(p1); p2 -= Math.floor(p2);
      const pulse = (p1 < 0.3 ? 1 : -1) * 0.6 + (2 * p2 - 1) * 0.4;
      const put = 0.65 + 0.35 * Math.sin(2 * Math.PI * 28 * t);
      n[i] = lp.lp(pulse + (R() * 2 - 1) * 0.15) * put;
    }
    return seamless(n, sr, xf);
  } },
  boost: { vol: 0.55, gap: 0.1, fn(sr, R) {
    const a = noise(sr, 0.75, { type: 'lp', f: (t) => 400 + 6000 * Math.min(1, t / 0.4), q: 0.9, env: (t) => Math.min(1, t / 0.05) * Math.exp(-Math.max(0, t - 0.25) / 0.18), seed: R() * 1e9 });
    return add(a, tone(sr, 0.6, { f: (t) => 180 * Math.pow(3, Math.min(1, t / 0.4)), wave: 'saw', env: (t) => Math.min(1, t / 0.05) * Math.exp(-Math.max(0, t - 0.2) / 0.15) }), 0, 0.18);
  } },
  skid: { vol: 0.42, gap: 0.15, fn(sr, R) {
    const env = (t) => Math.min(1, t / 0.03) * Math.max(0, 1 - t / 0.6) * (0.75 + 0.25 * Math.sin(2 * Math.PI * 30 * t));
    const a = noise(sr, 0.6, { type: 'bp', f: 1800, q: 3, env, seed: R() * 1e9 });
    return add(a, noise(sr, 0.6, { type: 'bp', f: 2650, q: 4, env, seed: R() * 1e9 }), 0, 0.6);
  } },
  item: { vol: 0.45, gap: 0.2, pv: 0, fn(sr, R) {
    const a = alloc(sr, 0.9);
    for (let k = 0; k < 9; k++) add(a, tone(sr, 0.05, { f: mtof(76 + PENTA[(R() * 5) | 0] + 12 * ((R() * 2) | 0)), wave: 'square', pw: 0.35, env: perc(0.001, 0.02) }), k * 0.05 * sr, 0.3);
    const d = renderNote('glock', 96, 0.4, 1, sr, 5).L;
    return add(a, d, 0.47 * sr, 0.8);
  } },
  lava: { vol: 0.5, gap: 0.3, loop: 3.0, fn(sr, R) {
    const T = 3.0, xf = 0.15, n = noise(sr, T + xf, { type: 'lp', f: 180, q: 0.7, seed: R() * 1e9, color: 'brown' });
    for (let i = 0; i < n.length; i++) n[i] *= 0.9;
    for (let k = 0; k < 12; k++) { const f0 = 80 + R() * 90, b = tone(sr, 0.12, { f: (t) => f0 * (1 + 12 * t), env: perc(0.004, 0.035) }); add(n, b, R() * (T + xf - 0.15) * sr, 0.35 + R() * 0.3); }
    return seamless(n, sr, xf);
  } },
  sizzle: { vol: 0.5, gap: 0.1, fn(sr, R) {
    const a = noise(sr, 0.85, { type: 'hp', f: 2500, q: 0.7, env: (t) => perc(0.005, 0.3)(t) * (0.6 + 0.4 * (R() < 0.15 ? 1 : 0)), seed: R() * 1e9 });
    return add(a, noise(sr, 0.85, { type: 'bp', f: 5200, q: 0.8, env: perc(0.02, 0.4), seed: R() * 1e9 }), 0, 0.5);
  } },
  bubble: { vars: 3, vol: 0.38, gap: 0.03, max: 4, fn(sr, R, v) {
    const f0 = 170 + v * 40;
    return tone(sr, 0.08, { f: (t) => f0 * Math.pow(3.5, t / 0.07), env: perc(0.002, 0.035) });
  } },
  gong: { vol: 0.65, gap: 0.5, pv: 0, fn(sr, R) {
    const T = 3.8, L = alloc(sr, T), Rr = alloc(sr, T);
    const parts = [[1, 1, 3.0], [1.52, 0.7, 2.4], [2.03, 0.6, 2.0], [2.48, 0.45, 1.6], [2.92, 0.4, 1.3], [3.47, 0.3, 1.0], [4.1, 0.2, 0.7], [5.2, 0.12, 0.5]];
    for (const side of [0, 1]) {
      const out = side ? Rr : L, det = side ? 1.003 : 1;
      parts.forEach(([r, a, d], k) => {
        const swell = k > 0 && k < 5;
        add(out, tone(sr, T, { f: (t) => 98 * r * det * (1 + 0.004 * (1 - Math.exp(-t / 0.4))), ph: R(), env: (t) => (swell ? Math.min(1, 0.4 + t / 0.15) : 1) * Math.min(1, t / 0.002) * Math.exp(-t / d) }), 0, a * 0.3);
      });
      add(out, noise(sr, 0.1, { type: 'lp', f: 600, q: 0.7, env: perc(0.002, 0.03), seed: R() * 1e9 }), 0, 0.5);
    }
    return [L, Rr];
  } },
  bang: { vol: 0.7, gap: 0.05, fn(sr, R) {
    const a = noise(sr, 0.12, { type: 'bp', f: 2200, q: 0.9, env: perc(0.0005, 0.014), seed: R() * 1e9 });
    add(a, noise(sr, 0.15, { type: 'lp', f: 520, q: 0.7, env: perc(0.002, 0.045), seed: R() * 1e9 }), 0, 0.7);
    add(a, tone(sr, 0.15, { f: (t) => 60 + 70 * Math.exp(-t / 0.02), env: perc(0.002, 0.04) }), 0, 0.5);
    return reverb(st(a), sr, { rt: 0.5, mix: 0.3, size: 0.7 });
  } },
  tension: { vol: 0.4, gap: 0.5, loop: 4.0, fn(sr, R) {
    const T = 4.0, xf = 0.05, n = alloc(sr, T + xf), lp = new SVF(sr);
    let p1 = 0, p2 = 0, p3 = 0;
    for (let i = 0; i < n.length; i++) {
      const t = i / sr;
      p1 += 55 / sr; p2 += 55.5 / sr; p3 += 880 / sr; p1 -= Math.floor(p1); p2 -= Math.floor(p2); p3 -= Math.floor(p3);
      if ((i & 31) === 0) lp.set(330 + 170 * Math.sin(2 * Math.PI * 0.25 * t), 0.5);
      n[i] = lp.lp((2 * p1 - 1) + (2 * p2 - 1)) * 0.5 + fsin(p3) * 0.05 * (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.5 * t));
    }
    return seamless(n, sr, xf);
  } },
  wind: { vol: 0.4, gap: 0.5, loop: 4.0, fn(sr, R) {
    const T = 4.0, xf = 0.3, out = [];
    for (const side of [0, 1]) {
      const ph = side * 0.37;
      const n = noise(sr, T + xf, { type: 'bp', f: (t) => 650 + 420 * Math.sin(2 * Math.PI * (0.25 * t + ph)) + 200 * Math.sin(2 * Math.PI * 0.5 * t), q: 1.1, seed: R() * 1e9, color: 'pink' });
      for (let i = 0; i < n.length; i++) { const t = i / sr; n[i] *= 0.6 + 0.4 * Math.sin(2 * Math.PI * (0.5 * t + ph)); }
      out.push(seamless(n, sr, xf));
    }
    return out;
  } },
  rise: { vol: 0.5, gap: 0.3, pv: 0, fn(sr, R) {
    const T = 1.5;
    const a = noise(sr, T, { type: 'bp', f: (t) => 300 * Math.pow(20, t / T), q: 1.6, env: (t) => (t / T) ** 2 * Math.min(1, (T - t) / 0.02), seed: R() * 1e9 });
    return add(a, tone(sr, T, { f: (t) => 110 * Math.pow(8, t / T), wave: 'saw', env: (t) => (t / T) ** 2.5 * Math.min(1, (T - t) / 0.02) }), 0, 0.12);
  } },
};

export const SFX_NAMES = Object.keys(SFX);
export const LOOP_NAMES = ['fuse', 'engine', 'laser', 'lava', 'tension', 'wind', 'drumroll'];

// Loudness-style normalization: loudest 50 ms window to TARGET_RMS, peak capped at 0.95.
const TARGET_RMS = 0.3;
export function shortTermRms(L, Rr, sr) {
  const W = Math.max(1, Math.round(0.05 * sr)), H = W >> 1, n = L.length;
  let best = 0;
  for (let s = 0; s < n; s += H) {
    let e = 0; const end = Math.min(n, s + W);
    for (let i = s; i < end; i++) { const x = Rr ? (L[i] + Rr[i]) * 0.5 : L[i]; e += x * x; }
    const r = Math.sqrt(e / W); if (r > best) best = r;
  }
  return best;
}
function normGain(L, Rr, sr) {
  const p = peakOf(L, ...(Rr ? [Rr] : []));
  if (p < 1e-6) return 0;
  const r = shortTermRms(L, Rr, sr);
  return Math.min(0.95 / p, r > 1e-6 ? TARGET_RMS / r : 0.95 / p);
}

// Build all variants of one SFX (or its loop buffer with loop=true) -> array of [L, R|null], normalized.
export function buildSfx(name, sr, loop = false) {
  const spec = SFX[name];
  if (!spec) return null;
  const vars = loop ? 1 : spec.vars || 1;
  const out = [];
  for (let v = 0; v < vars; v++) {
    const R = rng(0x5f3759df ^ (name.length * 7919 + v * 104729 + (loop ? 1 : 0)));
    let r = loop ? (spec.loopFn || spec.fn)(sr, R, v) : spec.fn(sr, R, v);
    let L, Rr = null;
    if (Array.isArray(r)) { L = r[0]; Rr = r[1]; } else L = r;
    const g = normGain(L, Rr, sr);
    for (let i = 0; i < L.length; i++) { const x = L[i] * g; L[i] = x === x ? x : 0; }
    if (Rr) for (let i = 0; i < Rr.length; i++) { const x = Rr[i] * g; Rr[i] = x === x ? x : 0; }
    const isLoop = loop || !!spec.loop;
    if (!isLoop) { fadeEdges(L, 0, 64); if (Rr) fadeEdges(Rr, 0, 64); }
    out.push([L, Rr]);
  }
  return out;
}
