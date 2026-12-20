// Instrument voices for the music renderer: subtractive, FM, additive, Karplus-Strong, whistle and drums.
// Every renderer returns { L: Float32Array, R: Float32Array|null } at unit loudness (velocity only shapes
// the timbre; the mixer applies the gain). Pure JS – safe in workers.
import { fsin, rng, mtof, blep, SVF, OnePole, upsample, clamp, fadeEdges } from './dsp.js';

const WAVE = { saw: 0, square: 1, tri: 2, sine: 3 };
const FTYPE = { lp: 0, bp: 1, hp: 2 };

// ------------------------------------------------------------------------------------------------
// Presets (type: sub | fm | add | ks | whistle)
// sub: osc [{ w, d (cents), o (octaves), l (level), pw }], sub (sine -1 oct), noise, flt {t,f,q,env (oct),kt,a,d,s,r},
//      amp {a,d,s,r}, vib {rate,depth (cents),delay}, pitch {amt (semitones),t}, drive, stereo (cents), rate (render divisor),
//      click (attack transient), gain
// ------------------------------------------------------------------------------------------------
export const PRESETS = {
  // ---- basses
  bassPluck: { type: 'sub', rate: 2, osc: [{ w: 'saw', l: 0.7 }, { w: 'square', o: -1, l: 0.3 }], sub: 0.55, flt: { f: 240, q: 0.28, env: 3.0, kt: 0.3, a: 0.002, d: 0.16, s: 0.12, r: 0.08 }, amp: { a: 0.003, d: 0.32, s: 0.5, r: 0.06 }, gain: 0.9 },
  bassSlap: { type: 'sub', rate: 1, osc: [{ w: 'saw', l: 0.8 }, { w: 'square', pw: 0.3, l: 0.45 }], sub: 0.5, flt: { f: 260, q: 0.5, env: 4.2, kt: 0.3, a: 0.001, d: 0.07, s: 0.18, r: 0.05 }, amp: { a: 0.001, d: 0.22, s: 0.45, r: 0.05 }, click: 0.35, gain: 0.85 },
  bassSynth: { type: 'sub', rate: 2, osc: [{ w: 'saw', d: -6, l: 0.6 }, { w: 'saw', d: 6, l: 0.6 }], sub: 0.7, flt: { f: 380, q: 0.32, env: 1.7, kt: 0.3, a: 0.003, d: 0.22, s: 0.35, r: 0.07 }, amp: { a: 0.004, d: 0.2, s: 0.85, r: 0.06 }, gain: 0.85 },
  bassTuba: { type: 'sub', rate: 4, osc: [{ w: 'saw', l: 0.55 }, { w: 'tri', l: 0.9 }], sub: 0.3, flt: { f: 330, q: 0.2, env: 1.3, kt: 0.5, a: 0.035, d: 0.16, s: 0.55, r: 0.06 }, amp: { a: 0.022, d: 0.25, s: 0.7, r: 0.07 }, vib: { rate: 4.8, depth: 6, delay: 0.25 }, gain: 1.0 },
  bassUpright: { type: 'ks', t60: 1.0, bright: 0.18, pick: 0.25, rel: 0.12, body: [[110, 1.2, 0.8], [240, 1.4, 0.4]], sub: 0.45, gain: 1.1 },
  bassRock: { type: 'sub', rate: 2, osc: [{ w: 'saw', l: 0.7 }, { w: 'square', l: 0.4, pw: 0.45 }], sub: 0.4, flt: { f: 600, q: 0.25, env: 1.2, kt: 0.4, a: 0.002, d: 0.15, s: 0.55, r: 0.05 }, amp: { a: 0.002, d: 0.2, s: 0.8, r: 0.05 }, drive: 0.35, gain: 0.8 },
  bassMarimba: { type: 'add', partials: [[1, 1, 0.45], [3.99, 0.22, 0.09], [9.96, 0.05, 0.04]], a: 0.004, click: 0.12, sub: 0.35, gain: 1.0 },

  // ---- leads
  leadSquare: { type: 'sub', rate: 1, osc: [{ w: 'square', pw: 0.42 }, { w: 'square', d: 7, pw: 0.28, l: 0.45 }], flt: { f: 1700, q: 0.22, env: 1.3, kt: 0.55, a: 0.003, d: 0.22, s: 0.45, r: 0.08 }, amp: { a: 0.004, d: 0.2, s: 0.75, r: 0.08 }, vib: { rate: 5.7, depth: 14, delay: 0.16 }, gain: 0.55 },
  leadSaw: { type: 'sub', rate: 1, osc: [{ w: 'saw', d: -7 }, { w: 'saw', d: 7 }], flt: { f: 2000, q: 0.25, env: 1.1, kt: 0.55, a: 0.004, d: 0.3, s: 0.55, r: 0.1 }, amp: { a: 0.005, d: 0.2, s: 0.8, r: 0.12 }, vib: { rate: 5.5, depth: 12, delay: 0.2 }, stereo: 4, gain: 0.5 },
  leadSuper: { type: 'sub', rate: 1, osc: [{ w: 'saw', d: -14, l: 0.7 }, { w: 'saw' }, { w: 'saw', d: 14, l: 0.7 }, { w: 'square', o: -1, l: 0.25 }], flt: { f: 2600, q: 0.2, env: 0.9, kt: 0.5, a: 0.004, d: 0.3, s: 0.6, r: 0.15 }, amp: { a: 0.005, d: 0.25, s: 0.8, r: 0.16 }, vib: { rate: 5.4, depth: 10, delay: 0.25 }, stereo: 9, gain: 0.42 },
  leadChip: { type: 'sub', rate: 1, osc: [{ w: 'square', pw: 0.25 }], flt: { f: 5000, q: 0.1, env: 0, kt: 0 }, amp: { a: 0.002, d: 0.12, s: 0.6, r: 0.04 }, vib: { rate: 6, depth: 18, delay: 0.12 }, gain: 0.38 },
  whistle: { type: 'whistle', breath: 0.14, h2: 0.08, h3: 0.03, scoop: 0.7, amp: { a: 0.045, d: 0.2, s: 0.85, r: 0.09 }, vib: { rate: 5.6, depth: 22, delay: 0.14 }, gain: 0.75 },
  ocarina: { type: 'whistle', breath: 0.08, h2: 0.18, h3: 0.06, scoop: 0.3, amp: { a: 0.03, d: 0.2, s: 0.8, r: 0.08 }, vib: { rate: 5.2, depth: 14, delay: 0.2 }, gain: 0.75 },
  brass: { type: 'sub', rate: 1, osc: [{ w: 'saw' }, { w: 'saw', d: 6, l: 0.8 }], flt: { f: 620, q: 0.18, env: 2.1, kt: 0.75, a: 0.055, d: 0.25, s: 0.55, r: 0.1 }, amp: { a: 0.028, d: 0.2, s: 0.85, r: 0.11 }, vib: { rate: 5.2, depth: 10, delay: 0.28 }, pitch: { amt: -0.35, t: 0.03 }, gain: 0.45 },
  brassStab: { type: 'sub', rate: 1, osc: [{ w: 'saw' }, { w: 'saw', d: 8, l: 0.8 }, { w: 'saw', d: -8, l: 0.6 }], flt: { f: 700, q: 0.2, env: 2.4, kt: 0.7, a: 0.012, d: 0.12, s: 0.25, r: 0.08 }, amp: { a: 0.008, d: 0.16, s: 0.35, r: 0.08 }, pitch: { amt: -0.5, t: 0.02 }, stereo: 6, gain: 0.4 },
  trumpet: { type: 'sub', rate: 1, osc: [{ w: 'saw' }, { w: 'square', pw: 0.4, l: 0.35 }], flt: { f: 950, q: 0.22, env: 2.3, kt: 0.8, a: 0.04, d: 0.2, s: 0.6, r: 0.08 }, amp: { a: 0.018, d: 0.18, s: 0.85, r: 0.09 }, vib: { rate: 5.6, depth: 12, delay: 0.2 }, pitch: { amt: -0.6, t: 0.025 }, gain: 0.42 },
  accordion: { type: 'sub', rate: 1, osc: [{ w: 'saw', d: -9, l: 0.55 }, { w: 'saw', d: 9, l: 0.55 }, { w: 'square', o: 1, pw: 0.35, l: 0.18 }], flt: { f: 2300, q: 0.3, env: 0.2, kt: 0.35, a: 0.02 }, amp: { a: 0.018, d: 0.12, s: 0.9, r: 0.06 }, gain: 0.42 },
  calliope: { type: 'add', sustain: true, partials: [[1, 1, 9], [2, 0.42, 9], [3, 0.14, 9], [4, 0.05, 9]], a: 0.02, r: 0.06, breath: 0.06, vib: { rate: 6.4, depth: 22, delay: 0.05 }, gain: 0.55 },
  organ: { type: 'add', sustain: true, partials: [[0.5, 0.45, 9], [1, 1, 9], [2, 0.55, 9], [3, 0.32, 9], [4, 0.22, 9], [6, 0.1, 9]], a: 0.004, r: 0.04, click: 0.08, trem: { rate: 6.2, depth: 0.12 }, gain: 0.32 },
  clav: { type: 'sub', rate: 1, osc: [{ w: 'square', pw: 0.22 }, { w: 'saw', l: 0.3 }], flt: { f: 900, q: 0.62, env: 1.8, kt: 0.6, a: 0.001, d: 0.09, s: 0.2, r: 0.03 }, amp: { a: 0.001, d: 0.15, s: 0.3, r: 0.03 }, click: 0.2, gain: 0.45 },
  epiano: { type: 'fm', mr: 1, i0: 2.4, i1: 0.25, it: 0.35, tine: { mr: 14, i: 1.6, t: 0.025, l: 0.22 }, amp: { a: 0.002, d: 1.3, s: 0, r: 0.25 }, trem: { rate: 4.5, depth: 0.08 }, gain: 0.55 },

  // ---- mallets & bells
  glock: { type: 'add', partials: [[1, 1, 0.55], [2.76, 0.42, 0.22], [5.4, 0.2, 0.1], [8.93, 0.08, 0.05]], a: 0.0008, click: 0.22, gain: 0.5 },
  marimba: { type: 'add', partials: [[1, 1, 0.42], [3.99, 0.3, 0.1], [9.96, 0.07, 0.04]], a: 0.0025, click: 0.12, gain: 0.7 },
  celesta: { type: 'add', partials: [[1, 1, 0.65], [2, 0.22, 0.3], [3, 0.08, 0.18], [4.02, 0.06, 0.1]], a: 0.0015, click: 0.1, gain: 0.55 },
  musicbox: { type: 'add', partials: [[1, 1, 0.5], [3.01, 0.3, 0.16], [6.1, 0.14, 0.07], [9.2, 0.05, 0.04]], a: 0.0006, click: 0.15, gain: 0.45 },
  bell: { type: 'add', partials: [[0.5, 0.3, 1.6], [1, 1, 1.2], [1.19, 0.45, 0.8], [1.56, 0.32, 0.6], [2, 0.35, 0.5], [2.51, 0.22, 0.35], [3.01, 0.14, 0.25]], a: 0.001, click: 0.08, gain: 0.4 },
  vibes: { type: 'add', partials: [[1, 1, 0.9], [4, 0.16, 0.25], [10, 0.04, 0.08]], a: 0.003, click: 0.06, trem: { rate: 5.5, depth: 0.28 }, gain: 0.6 },
  steelpan: { type: 'add', partials: [[1, 1, 0.5], [2, 0.6, 0.35], [3, 0.25, 0.2], [4.05, 0.12, 0.12]], a: 0.002, click: 0.1, gain: 0.5 },

  // ---- plucks & guitars
  pluck: { type: 'sub', rate: 1, osc: [{ w: 'saw' }, { w: 'square', d: 9, l: 0.35 }], flt: { f: 380, q: 0.3, env: 3.4, kt: 0.6, a: 0.001, d: 0.13, s: 0, r: 0.08 }, amp: { a: 0.001, d: 0.3, s: 0, r: 0.08 }, gain: 0.55 },
  pluckSoft: { type: 'sub', rate: 1, osc: [{ w: 'saw', d: -5 }, { w: 'saw', d: 5 }], flt: { f: 300, q: 0.2, env: 2.6, kt: 0.6, a: 0.001, d: 0.18, s: 0.05, r: 0.12 }, amp: { a: 0.002, d: 0.45, s: 0, r: 0.12 }, stereo: 6, gain: 0.5 },
  pluckSquare: { type: 'sub', rate: 1, osc: [{ w: 'square', pw: 0.35 }], flt: { f: 900, q: 0.25, env: 2.4, kt: 0.6, a: 0.001, d: 0.1, s: 0, r: 0.05 }, amp: { a: 0.001, d: 0.18, s: 0, r: 0.05 }, gain: 0.45 },
  bubble: { type: 'sub', rate: 1, osc: [{ w: 'sine' }, { w: 'tri', o: 1, l: 0.15 }], pitch: { amt: -7, t: 0.012 }, amp: { a: 0.001, d: 0.13, s: 0, r: 0.05 }, gain: 0.7 },
  ukulele: { type: 'ks', t60: 0.75, bright: 0.55, pick: 0.18, rel: 0.06, body: [[330, 1.3, 0.5], [1100, 1.6, 0.35], [2600, 2, 0.15]], gain: 0.9 },
  guitarTwang: { type: 'ks', t60: 2.2, bright: 0.72, pick: 0.12, rel: 0.15, twang: 0.25, drive: 0.25, body: [[180, 1.2, 0.3], [1400, 1.3, 0.35], [3200, 1.8, 0.25]], gain: 0.75 },
  banjo: { type: 'ks', t60: 0.42, bright: 0.85, pick: 0.07, rel: 0.04, body: [[420, 1.6, 0.4], [1800, 2, 0.45]], gain: 0.8 },
  harp: { type: 'ks', t60: 1.6, bright: 0.38, pick: 0.3, rel: 0.25, body: [[250, 1.1, 0.3]], gain: 0.85 },
  powerChord: { type: 'sub', rate: 1, osc: [{ w: 'saw', d: -8 }, { w: 'saw', d: 8 }, { w: 'square', o: -1, l: 0.3 }], flt: { f: 1500, q: 0.2, env: 0.8, kt: 0.3, a: 0.002, d: 0.2, s: 0.7, r: 0.06 }, amp: { a: 0.003, d: 0.25, s: 0.85, r: 0.06 }, drive: 0.75, stereo: 7, gain: 0.32 },

  // ---- pads
  pad: { type: 'sub', rate: 4, osc: [{ w: 'saw', d: -9 }, { w: 'saw', d: 9 }, { w: 'square', o: -1, l: 0.22 }], flt: { f: 1400, q: 0.15, env: 0.6, kt: 0.3, a: 0.35, d: 1.0, s: 0.55, r: 0.6 }, amp: { a: 0.28, d: 0.6, s: 0.85, r: 0.55 }, stereo: 9, gain: 0.32 },
  padBright: { type: 'sub', rate: 2, osc: [{ w: 'saw', d: -10 }, { w: 'saw', d: 10 }, { w: 'saw', o: 1, l: 0.2 }], flt: { f: 2600, q: 0.15, env: 0.5, kt: 0.3, a: 0.2, d: 0.8, s: 0.6, r: 0.5 }, amp: { a: 0.15, d: 0.5, s: 0.85, r: 0.45 }, stereo: 11, gain: 0.26 },
  strings: { type: 'sub', rate: 2, osc: [{ w: 'saw', d: -6 }, { w: 'saw', d: 6 }], flt: { f: 2100, q: 0.12, env: 0.35, kt: 0.4, a: 0.18, d: 0.5, s: 0.8, r: 0.35 }, amp: { a: 0.14, d: 0.3, s: 0.9, r: 0.32 }, vib: { rate: 5.2, depth: 9, delay: 0.25 }, stereo: 8, gain: 0.3 },
  choir: { type: 'sub', rate: 2, osc: [{ w: 'saw', d: -8 }, { w: 'saw', d: 8 }], flt: { t: 'bp', f: 820, q: 0.55, env: 0.1, kt: 0.15, a: 0.2 }, amp: { a: 0.22, d: 0.4, s: 0.9, r: 0.4 }, vib: { rate: 5, depth: 10, delay: 0.3 }, stereo: 10, gain: 0.5 },
  tremStrings: { type: 'sub', rate: 2, osc: [{ w: 'saw', d: -6 }, { w: 'saw', d: 6 }], flt: { f: 1800, q: 0.12, env: 0.3, kt: 0.4, a: 0.05 }, amp: { a: 0.05, d: 0.3, s: 0.9, r: 0.2 }, trem: { rate: 13, depth: 0.6 }, stereo: 8, gain: 0.3 },
};

// ------------------------------------------------------------------------------------------------
// envelope helpers
function envLen(A, dur, fs) {
  const offN = Math.max(1, Math.round(dur * fs));
  let len = offN + Math.round((A.r || 0.05) * fs * 5);
  if (!A.s) len = Math.min(len, Math.round(((A.a || 0) + (A.d || 0.2) * 5.5) * fs) + 2);
  return { offN, len: Math.min(len, Math.round(fs * 9)) };
}

function addClick(out, sr, amount, R, fc = 3500) {
  const n = Math.round(0.004 * sr);
  const f = new SVF(sr); f.setQ(fc, 0.9);
  for (let i = 0; i < n && i < out.length; i++) out[i] += f.bp((R() * 2 - 1)) * amount * (1 - i / n) * 2.5;
}

// ---- subtractive -------------------------------------------------------------------------------
function renderSub(P, f0, dur, vel, sr, R) {
  const rate = P.rate || 1, fs = sr / rate;
  const A = P.amp, F = P.flt;
  const { offN, len } = envLen(A, dur, fs);
  const sides = P.stereo ? 2 : 1;
  const outs = [];
  const no = P.osc.length;
  const CR = 16;
  for (let side = 0; side < sides; side++) {
    const out = new Float32Array(len);
    const det = P.stereo ? (side ? P.stereo : -P.stereo) : 0;
    const ph = new Float64Array(no), mul = new Float64Array(no), lv = new Float64Array(no), pw = new Float64Array(no), inc = new Float64Array(no);
    const wt = new Int8Array(no);
    for (let i = 0; i < no; i++) {
      const o = P.osc[i];
      ph[i] = R(); mul[i] = Math.pow(2, (o.o || 0) + ((o.d || 0) + det) / 1200);
      lv[i] = o.l ?? 1; pw[i] = o.pw ?? 0.5; wt[i] = WAVE[o.w] ?? 0;
    }
    let subPh = R();
    const filt = F ? new SVF(fs) : null;
    const ft = F ? FTYPE[F.t || 'lp'] : 0;
    const res = F ? F.q ?? 0.2 : 0;
    let env = 0, stage = 0;
    const aInc = 1 / Math.max(1, A.a * fs), dC = Math.exp(-1 / Math.max(1, A.d * fs)), rC = Math.exp(-1 / Math.max(1, (A.r || 0.05) * fs)), S = A.s || 0;
    let fe = 0, fstage = 0;
    const fA = F ? 1 / Math.max(1, (F.a ?? 0.002) * fs) : 0, fD = F ? Math.exp(-1 / Math.max(1, (F.d ?? 0.2) * fs)) : 0;
    const fR = F ? Math.exp(-1 / Math.max(1, (F.r ?? 0.1) * fs)) : 0, fS = F ? F.s ?? 0 : 0;
    const fBase = F ? F.f * Math.pow(f0 / 261.63, F.kt ?? 0.5) : 0;
    const fEnvOct = F ? (F.env || 0) * (0.55 + 0.45 * vel) : 0;
    const vib = P.vib, pEnv = P.pitch;
    const vibDelayN = vib ? vib.delay * fs : 0;
    let pOff = pEnv ? pEnv.amt / 12 : 0;
    const pC = pEnv ? Math.exp(-CR / Math.max(1, pEnv.t * fs)) : 1;
    const trem = P.trem;
    const noise = P.noise || 0, subL = P.sub || 0;
    const drive = P.drive || 0, dk = 1 + drive * 4, dn = drive ? 1 / Math.tanh(dk) : 1;
    let tremMul = 1;
    for (let n = 0; n < len; n++) {
      if ((n & (CR - 1)) === 0) {
        // control rate: pitch, filter
        let oct = 0;
        if (pEnv) { oct += pOff; pOff *= pC; }
        if (vib && n > vibDelayN) oct += fsin((n / fs) * vib.rate) * (vib.depth / 1200) * Math.min(1, (n - vibDelayN) / (0.3 * fs));
        const f = oct !== 0 ? f0 * Math.pow(2, oct) : f0;
        for (let i = 0; i < no; i++) inc[i] = Math.min(0.49, (f * mul[i]) / fs);
        if (filt) filt.set(fBase * Math.pow(2, fEnvOct * fe), res);
        if (trem) tremMul = 1 - trem.depth * (0.5 + 0.5 * fsin((n / fs) * trem.rate));
      }
      // amp + filter envelopes
      if (n === offN) { stage = 2; fstage = 2; }
      if (stage === 0) { env += aInc; if (env >= 1) { env = 1; stage = 1; } } else if (stage === 1) env = S + (env - S) * dC; else env *= rC;
      if (F) { if (fstage === 0) { fe += fA; if (fe >= 1) { fe = 1; fstage = 1; } } else if (fstage === 1) fe = fS + (fe - fS) * fD; else fe *= fR; }
      let s = 0;
      for (let i = 0; i < no; i++) {
        const dt = inc[i];
        let p = ph[i] + dt; if (p >= 1) p -= 1; ph[i] = p;
        const w = wt[i];
        if (w === 0) s += lv[i] * (2 * p - 1 - blep(p, dt));
        else if (w === 1) { const q0 = pw[i]; let v = p < q0 ? 1 : -1; v += blep(p, dt); let q = p - q0; if (q < 0) q += 1; v -= blep(q, dt); s += lv[i] * v; }
        else if (w === 2) s += lv[i] * (4 * (p < 0.5 ? p : 1 - p) - 1);
        else s += lv[i] * fsin(p);
      }
      if (subL) { subPh += inc[0] * 0.5 / mul[0]; if (subPh >= 1) subPh -= 1; s += subL * fsin(subPh); }
      if (noise) s += noise * (R() * 2 - 1);
      let y = filt ? (ft === 0 ? filt.lp(s) : ft === 1 ? filt.bp(s) : filt.hp(s)) : s;
      if (drive) y = Math.tanh(y * dk) * dn;
      out[n] = y * env * tremMul;
    }
    outs.push(rate > 1 ? upsample(out, rate, len * rate) : out);
  }
  const g = (P.gain ?? 1) / Math.max(1, Math.sqrt(no) * 0.8);
  for (const o of outs) { for (let i = 0; i < o.length; i++) o[i] *= g; fadeEdges(o, 0, 64); }
  if (P.click) for (const o of outs) addClick(o, sr, P.click * (0.5 + vel * 0.5), R);
  return { L: outs[0], R: outs[1] || null };
}

// ---- FM (2-op + optional tine pair) -----------------------------------------------------------
function renderFM(P, f0, dur, vel, sr, R) {
  const A = P.amp;
  const { offN, len } = envLen(A, dur, sr);
  const out = new Float32Array(len);
  let pc = 0, pm = R(), pt = 0, ptm = 0;
  const ic = f0 / sr, im = (f0 * P.mr) / sr;
  const iDec = Math.exp(-1 / (P.it * sr));
  let idx = P.i0 * (0.6 + 0.4 * vel);
  const i1 = P.i1;
  const T = P.tine; let tIdx = T ? T.i : 0; const tDec = T ? Math.exp(-1 / (T.t * sr)) : 0; const itm = T ? (f0 * T.mr) / sr : 0;
  let env = 0, stage = 0;
  const aInc = 1 / Math.max(1, A.a * sr), dC = Math.exp(-1 / Math.max(1, A.d * sr)), rC = Math.exp(-1 / Math.max(1, A.r * sr)), S = A.s || 0;
  const trem = P.trem;
  for (let n = 0; n < len; n++) {
    if (n === offN) stage = 2;
    if (stage === 0) { env += aInc; if (env >= 1) { env = 1; stage = 1; } } else if (stage === 1) env = S + (env - S) * dC; else env *= rC;
    pc += ic; pm += im;
    idx = i1 + (idx - i1) * iDec;
    let s = fsin(pc + (idx / 6.283) * fsin(pm));
    if (T) { pt += ic; ptm += itm; tIdx *= tDec; s += T.l * fsin(pt + (tIdx / 6.283) * fsin(ptm)) * (tIdx / T.i); }
    if (trem) s *= 1 - trem.depth * (0.5 + 0.5 * fsin((n / sr) * trem.rate));
    out[n] = s * env;
  }
  if (pc > 1e6) pc = 0;
  const g = P.gain ?? 1;
  for (let i = 0; i < len; i++) out[i] *= g;
  fadeEdges(out, 0, 64);
  return { L: out, R: null };
}

// ---- additive (mallets, bells, organ) ---------------------------------------------------------
function renderAdd(P, f0, dur, vel, sr, R) {
  const parts = P.partials.filter((p) => f0 * p[0] < sr * 0.45);
  const sustain = !!P.sustain;
  const offN = Math.max(1, Math.round(dur * sr));
  const rel = P.r ?? 0.08;
  let maxDec = 0; for (const p of parts) maxDec = Math.max(maxDec, p[2]);
  let len = sustain ? offN + Math.round(rel * sr * 6.5) : Math.round(Math.min(maxDec * 6, 4.5) * sr);
  len = Math.min(len, Math.round(sr * 9));
  const out = new Float32Array(len);
  const np = parts.length;
  const ph = new Float64Array(np), inc = new Float64Array(np), amp = new Float64Array(np), dec = new Float64Array(np);
  for (let i = 0; i < np; i++) {
    ph[i] = R(); inc[i] = (f0 * parts[i][0]) / sr;
    // brighter partials for harder hits
    amp[i] = parts[i][1] * (i === 0 ? 1 : 0.6 + 0.6 * vel);
    dec[i] = Math.exp(-1 / (parts[i][2] * sr));
  }
  const aN = Math.max(1, Math.round((P.a ?? 0.002) * sr));
  const rC = Math.exp(-1 / Math.max(1, rel * sr));
  const vib = P.vib, trem = P.trem, breath = P.breath || 0;
  const bf = breath ? new SVF(sr) : null; if (bf) bf.setQ(f0 * 2, 3);
  let relEnv = 1;
  const CR = 16; let fm = 1;
  for (let n = 0; n < len; n++) {
    if ((n & (CR - 1)) === 0 && vib) fm = 1 + fsin((n / sr) * vib.rate) * (vib.depth / 1731) * Math.min(1, n / (sr * (vib.delay + 0.2)));
    let s = 0;
    for (let i = 0; i < np; i++) {
      ph[i] += inc[i] * fm; if (ph[i] >= 1) ph[i] -= 1;
      s += amp[i] * fsin(ph[i]);
      if (!sustain) amp[i] *= dec[i];
    }
    if (bf) s += bf.bp(R() * 2 - 1) * breath * 4;
    let e = n < aN ? n / aN : 1;
    if (sustain && n >= offN) { relEnv *= rC; e *= relEnv; }
    if (trem) e *= 1 - trem.depth * (0.5 + 0.5 * fsin((n / sr) * trem.rate));
    out[n] = s * e;
  }
  const g = (P.gain ?? 1) / Math.max(1, Math.sqrt(np) * 0.7);
  for (let i = 0; i < len; i++) out[i] *= g;
  if (P.sub) { let sp = 0; const si = f0 / (2 * sr); const sd = Math.exp(-1 / (0.3 * sr)); let sa = P.sub * g; for (let i = 0; i < len; i++) { sp += si; out[i] += fsin(sp) * sa; sa *= sd; } }
  fadeEdges(out, 0, 96);
  if (P.click) addClick(out, sr, P.click * (0.4 + vel * 0.6), R, Math.min(sr * 0.4, f0 * 6));
  return { L: out, R: null };
}

// ---- Karplus-Strong plucked strings -----------------------------------------------------------
function renderKS(P, f0, dur, vel, sr, R) {
  const offN = Math.max(1, Math.round(dur * sr));
  const relN = Math.round((P.rel ?? 0.1) * sr);
  let len = Math.min(offN + relN * 6, Math.round(P.t60 * 1.1 * sr));
  len = Math.max(len, Math.round(0.05 * sr));
  const out = new Float32Array(len);
  const period = sr / f0;
  const sBlend = 0.5 - P.bright * 0.35;     // loop filter blend; its low-frequency delay is ~sBlend samples
  const D = Math.max(2, period - sBlend);
  const size = Math.ceil(D) + 4;
  const buf = new Float32Array(size);
  // excitation: filtered noise burst with a pick-position comb
  const exN = Math.max(2, Math.round(period));
  const ex = new Float32Array(exN);
  const lpE = new OnePole(sr, 900 + 9000 * P.bright * (0.5 + 0.5 * vel));
  for (let i = 0; i < exN; i++) ex[i] = lpE.lp(R() * 2 - 1);
  const pk = Math.max(1, Math.round(P.pick * exN));
  for (let i = exN - 1; i >= pk; i--) ex[i] -= ex[i - pk] * 0.9;
  let mean = 0; for (let i = 0; i < exN; i++) mean += ex[i]; mean /= exN; for (let i = 0; i < exN; i++) ex[i] -= mean;
  let g = Math.pow(10, -3 / (P.t60 * f0));
  const s = sBlend;                          // loop filter blend (0.5 = averaging, darker)
  const relG = Math.pow(10, -3 / (Math.max(0.03, P.rel ?? 0.1) * f0));
  let w = 0, prev = 0;
  const twang = P.twang || 0; let tw = twang;
  const twD = Math.exp(-1 / (0.04 * sr));
  for (let n = 0; n < len; n++) {
    let d = D;
    if (twang) { d = D * Math.pow(2, tw / 12); tw *= twD; }
    let rp = w - d; while (rp < 0) rp += size;
    const i0 = rp | 0, fr = rp - i0, i1 = i0 + 1 >= size ? 0 : i0 + 1;
    const cur = buf[i0] + (buf[i1] - buf[i0]) * fr;
    const y = (n < exN ? ex[n] : 0) + g * ((1 - s) * cur + s * prev);
    prev = cur;
    buf[w] = y; w++; if (w >= size) w = 0;
    out[n] = y;
    if (n === offN) g = Math.min(g, relG);
  }
  let o = out;
  if (P.body) {
    const res = new Float32Array(len);
    for (const [fc, q, gain] of P.body) { const f = new SVF(sr); f.setQ(fc, q * 2); for (let i = 0; i < len; i++) res[i] += f.bp(out[i]) * gain; }
    for (let i = 0; i < len; i++) res[i] += out[i] * 0.55;
    o = res;
  }
  if (P.drive) { const k = 1 + P.drive * 5, nn = 1 / Math.tanh(k); for (let i = 0; i < len; i++) o[i] = Math.tanh(o[i] * k) * nn; }
  if (P.sub) { let sp = 0; const si = f0 / sr; let sa = P.sub; const sd = Math.exp(-1 / (0.35 * sr)); for (let i = 0; i < len; i++) { sp += si; o[i] += fsin(sp) * sa * Math.min(1, i / 40); sa *= sd; } }
  const gg = P.gain ?? 1;
  for (let i = 0; i < len; i++) o[i] *= gg;
  fadeEdges(o, 0, 128);
  return { L: o, R: null };
}

// ---- whistle / ocarina ---------------------------------------------------------------------------
function renderWhistle(P, f0, dur, vel, sr, R) {
  const A = P.amp;
  const { offN, len } = envLen(A, dur, sr);
  const out = new Float32Array(len);
  let ph = R(), env = 0, stage = 0;
  const aInc = 1 / Math.max(1, A.a * sr), dC = Math.exp(-1 / Math.max(1, A.d * sr)), rC = Math.exp(-1 / Math.max(1, A.r * sr)), S = A.s;
  const bp = new SVF(sr); bp.setQ(f0, 6);
  const vib = P.vib;
  let scoop = -(P.scoop || 0) / 12; const sc = Math.exp(-1 / (0.035 * sr));
  for (let n = 0; n < len; n++) {
    if (n === offN) stage = 2;
    if (stage === 0) { env += aInc; if (env >= 1) { env = 1; stage = 1; } } else if (stage === 1) env = S + (env - S) * dC; else env *= rC;
    let oct = scoop; scoop *= sc;
    if (vib && n > vib.delay * sr) oct += fsin((n / sr) * vib.rate) * (vib.depth / 1200) * Math.min(1, (n - vib.delay * sr) / (0.25 * sr));
    ph += (f0 * (1 + oct * 0.6931 + oct * oct * 0.2402)) / sr; if (ph >= 1) ph -= 1;
    let s = fsin(ph) + P.h2 * fsin(ph * 2) + P.h3 * fsin(ph * 3);
    s += bp.bp(R() * 2 - 1) * P.breath * 3;
    out[n] = s * env * (P.gain ?? 1);
  }
  fadeEdges(out, 0, 64);
  return { L: out, R: null };
}

export function renderNote(name, midi, dur, vel, sr, seed = 1) {
  const P = PRESETS[name];
  if (!P) throw new Error('unknown instrument ' + name);
  const R = rng(seed);
  const f0 = mtof(midi);
  switch (P.type) {
    case 'sub': return renderSub(P, f0, dur, vel, sr, R);
    case 'fm': return renderFM(P, f0, dur, vel, sr, R);
    case 'add': return renderAdd(P, f0, dur, vel, sr, R);
    case 'ks': return renderKS(P, f0, dur, vel, sr, R);
    case 'whistle': return renderWhistle(P, f0, dur, vel, sr, R);
    default: throw new Error('bad preset type ' + P.type);
  }
}

// ================================================================================================
// Drums (one-shots). opt.p = pitch multiplier / midi for tuned drums.
// ================================================================================================
function metallic(sr, len, R, freqs, hp, bpF, bpQ, decay, noiseAmt = 0.35) {
  const out = new Float32Array(len);
  const ph = freqs.map(() => R());
  const inc = freqs.map((f) => f / sr);
  const fH = new SVF(sr), fB = new SVF(sr); fH.set(hp, 0.2); fB.setQ(bpF, bpQ);
  const dC = Math.exp(-1 / (decay * sr));
  let e = 1;
  for (let n = 0; n < len; n++) {
    let s = 0;
    for (let i = 0; i < ph.length; i++) { ph[i] += inc[i]; if (ph[i] >= 1) ph[i] -= 1; s += ph[i] < 0.5 ? 1 : -1; }
    s = s / ph.length + (R() * 2 - 1) * noiseAmt;
    const a = n < 24 ? n / 24 : 1;
    out[n] = fH.hp(fB.bp(s)) * e * a;
    e *= dC;
  }
  return out;
}

const DRUMS = {
  kick(sr, R, v, o) {
    const decay = o.decay ?? 0.32, f0 = o.f0 ?? 165, f1 = o.f1 ?? 47, pt = o.pt ?? 0.034;
    const len = Math.round(decay * 5 * sr);
    const out = new Float32Array(len);
    let ph = 0; const hp = new SVF(sr); hp.set(1800, 0.2);
    const drive = o.drive ?? 1.6, nk = 1 / Math.tanh(drive);
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      const f = f1 + (f0 - f1) * Math.exp(-t / pt);
      ph += f / sr;
      const a = Math.exp(-t / decay) * Math.min(1, n / 20);
      let s = fsin(ph) * a;
      s += hp.hp(R() * 2 - 1) * Math.exp(-t / 0.0028) * (o.click ?? 0.35) * (0.5 + v * 0.5);
      out[n] = Math.tanh(s * drive) * nk;
    }
    return out;
  },
  snare(sr, R, v, o) {
    const len = Math.round(0.45 * sr), out = new Float32Array(len);
    const t1 = o.tone ?? 190; let p1 = 0, p2 = 0;
    const hp = new SVF(sr), bp = new SVF(sr); hp.set(1400, 0.2); bp.setQ(o.bp ?? 5200, 0.6);
    const nd = o.decay ?? 0.16;
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      const fd = 1 + 0.3 * Math.exp(-t / 0.01);
      p1 += (t1 * fd) / sr; p2 += (t1 * 1.78 * fd) / sr;
      const tone = (fsin(p1) * 0.6 + fsin(p2) * 0.35) * Math.exp(-t / 0.055);
      const nz = R() * 2 - 1;
      const noise = (hp.hp(nz) * 0.6 + bp.bp(nz) * 0.7) * Math.exp(-t / nd) * (0.7 + v * 0.4);
      out[n] = Math.tanh((tone * 0.9 + noise) * 1.3) * Math.min(1, n / 10);
    }
    return out;
  },
  clap(sr, R, v, o) {
    const len = Math.round(0.4 * sr), out = new Float32Array(len);
    const bp = new SVF(sr); bp.setQ(o.bp ?? 1250, 1.4); const hp = new OnePole(sr, 500);
    const bursts = [0, 0.0095, 0.019, 0.027];
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      let e = 0;
      for (let k = 0; k < 3; k++) { const dt = t - bursts[k]; if (dt >= 0) e = Math.max(e, Math.exp(-dt / 0.0045)); }
      const dt = t - bursts[3]; if (dt >= 0) e = Math.max(e, Math.exp(-dt / (o.decay ?? 0.11)));
      out[n] = hp.hp(bp.bp(R() * 2 - 1)) * e * 2.2;
    }
    return out;
  },
  hat(sr, R, v, o) {
    const decay = o.decay ?? 0.042;
    const len = Math.round(decay * 7 * sr);
    return metallic(sr, len, R, [263, 400, 421, 474, 587, 845].map((f) => f * 2.2), 7200, 10500, 0.9, decay, 0.45);
  },
  ohat(sr, R, v, o) { return DRUMS.hat(sr, R, v, { decay: o.decay ?? 0.26 }); },
  shaker(sr, R, v, o) {
    const len = Math.round(0.16 * sr), out = new Float32Array(len);
    const bp = new SVF(sr); bp.setQ(o.bp ?? 7200, 1.1);
    const atk = o.atk ?? 0.012, dec = o.decay ?? 0.045;
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      const e = t < atk ? t / atk : Math.exp(-(t - atk) / dec);
      out[n] = bp.bp(R() * 2 - 1) * e * 1.6;
    }
    return out;
  },
  tamb(sr, R, v, o) {
    const len = Math.round(0.35 * sr), out = new Float32Array(len);
    const jing = metallic(sr, len, R, [4100, 5300, 6350, 7900, 9100].map((f) => f / 2), 6000, 8500, 1.3, 0.11, 0.6);
    for (let n = 0; n < len; n++) { const t = n / sr; out[n] = jing[n] * (1 + 0.8 * Math.exp(-Math.max(0, t - 0.012) / 0.02) * (t > 0.012 ? 1 : 0)); }
    return out;
  },
  crash(sr, R, v, o) {
    const decay = o.decay ?? 1.1;
    const len = Math.round(decay * 4.5 * sr);
    const a = metallic(sr, len, R, [263, 400, 421, 474, 587, 845, 1131].map((f) => f * 1.7), 3800, 7000, 0.45, decay, 0.75);
    return a;
  },
  ride(sr, R, v, o) {
    const len = Math.round(1.2 * sr), out = metallic(sr, len, R, [263, 400, 421, 474, 587, 845].map((f) => f * 2.6), 5000, 8000, 0.8, 0.35, 0.3);
    let p = 0; for (let n = 0; n < len; n++) { p += 3100 / sr; out[n] += fsin(p) * 0.25 * Math.exp(-n / (0.4 * sr)); }
    return out;
  },
  tom(sr, R, v, o) {
    const f0 = o.f ?? 140, len = Math.round(0.55 * sr), out = new Float32Array(len);
    let ph = 0; const lp = new OnePole(sr, 2500);
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      ph += (f0 * (1 + 0.45 * Math.exp(-t / 0.05))) / sr;
      out[n] = (fsin(ph) * Math.exp(-t / (o.decay ?? 0.2)) + lp.lp(R() * 2 - 1) * Math.exp(-t / 0.015) * 0.4) * Math.min(1, n / 12);
    }
    return out;
  },
  taiko(sr, R, v, o) {
    const len = Math.round(0.9 * sr), out = new Float32Array(len);
    let ph = 0; const lp = new OnePole(sr, 900);
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      ph += ((o.f ?? 78) * (1 + 0.6 * Math.exp(-t / 0.03))) / sr;
      const s = fsin(ph) * Math.exp(-t / 0.28) + lp.lp(R() * 2 - 1) * Math.exp(-t / 0.05) * 0.8;
      out[n] = Math.tanh(s * 1.8) * 0.8 * Math.min(1, n / 16);
    }
    return out;
  },
  rim(sr, R, v, o) {
    const len = Math.round(0.08 * sr), out = new Float32Array(len);
    let p = 0; const bp = new SVF(sr); bp.setQ(2600, 3);
    for (let n = 0; n < len; n++) { const t = n / sr; p += 1750 / sr; out[n] = (fsin(p) * 0.7 * Math.exp(-t / 0.012) + bp.bp(R() * 2 - 1) * Math.exp(-t / 0.006) * 1.5); }
    return out;
  },
  clave(sr, R, v, o) {
    const len = Math.round(0.12 * sr), out = new Float32Array(len);
    let p = 0; for (let n = 0; n < len; n++) { p += (o.f ?? 2450) / sr; out[n] = fsin(p) * Math.exp(-n / (0.022 * sr)) * Math.min(1, n / 6); }
    return out;
  },
  woodblock(sr, R, v, o) {
    const len = Math.round(0.15 * sr), out = new Float32Array(len);
    let p1 = 0, p2 = 0; const f = o.f ?? 950;
    for (let n = 0; n < len; n++) { p1 += f / sr; p2 += (f * 1.73) / sr; const e = Math.exp(-n / (0.03 * sr)); out[n] = (fsin(p1) * 0.8 + fsin(p2) * 0.3 * e) * e * Math.min(1, n / 8); }
    return out;
  },
  cowbell(sr, R, v, o) {
    const len = Math.round(0.4 * sr), out = new Float32Array(len);
    let p1 = 0, p2 = 0; const bp = new SVF(sr); bp.setQ(1050, 1.6);
    for (let n = 0; n < len; n++) {
      const t = n / sr; p1 += 562 / sr; p2 += 845 / sr;
      const s = (p1 % 1 < 0.5 ? 1 : -1) + (p2 % 1 < 0.5 ? 1 : -1);
      const e = 0.6 * Math.exp(-t / 0.02) + 0.4 * Math.exp(-t / 0.14);
      out[n] = bp.bp(s * 0.5) * e * 2.2;
    }
    return out;
  },
  castanet(sr, R, v, o) {
    const len = Math.round(0.09 * sr), out = new Float32Array(len);
    const bp = new SVF(sr); bp.setQ(3200, 3.5); let p = 0;
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      let e = Math.exp(-t / 0.006); if (t > 0.016) e += 0.8 * Math.exp(-(t - 0.016) / 0.006);
      p += 2050 / sr;
      out[n] = (bp.bp(R() * 2 - 1) * 2.4 + fsin(p) * 0.5) * e;
    }
    return out;
  },
  conga(sr, R, v, o) {
    const f0 = o.f ?? 330, len = Math.round(0.35 * sr), out = new Float32Array(len);
    let p = 0; const bp = new SVF(sr); bp.setQ(1800, 1.2);
    for (let n = 0; n < len; n++) {
      const t = n / sr; p += (f0 * (1 + 0.12 * Math.exp(-t / 0.02))) / sr;
      out[n] = (fsin(p) * Math.exp(-t / (o.decay ?? 0.16)) + bp.bp(R() * 2 - 1) * Math.exp(-t / 0.008) * (o.slap ?? 0.5)) * Math.min(1, n / 8);
    }
    return out;
  },
  bongo(sr, R, v, o) { return DRUMS.conga(sr, R, v, { f: o.f ?? 520, decay: 0.09, slap: 0.35 }); },
  timbale(sr, R, v, o) {
    const len = Math.round(0.4 * sr), out = new Float32Array(len);
    let p1 = 0, p2 = 0; const f = o.f ?? 640; const hp = new OnePole(sr, 3000);
    for (let n = 0; n < len; n++) {
      const t = n / sr; p1 += f / sr; p2 += (f * 1.58) / sr;
      out[n] = (fsin(p1) * 0.7 + fsin(p2) * 0.4) * Math.exp(-t / 0.13) + hp.hp(R() * 2 - 1) * Math.exp(-t / 0.02) * 0.6;
    }
    return out;
  },
  snap(sr, R, v, o) {
    const len = Math.round(0.08 * sr), out = new Float32Array(len);
    const bp = new SVF(sr); bp.setQ(2300, 2.5);
    for (let n = 0; n < len; n++) { const t = n / sr; out[n] = bp.bp(R() * 2 - 1) * Math.exp(-t / 0.011) * 3 * Math.min(1, n / 4); }
    return out;
  },
  triangle(sr, R, v, o) {
    const len = Math.round(1.4 * sr), out = new Float32Array(len);
    const fs = [1, 2.76, 5.4].map((m) => m * (o.f ?? 1480)); const ph = [0, 0, 0];
    for (let n = 0; n < len; n++) { const t = n / sr; let s = 0; for (let i = 0; i < 3; i++) { ph[i] += fs[i] / sr; s += fsin(ph[i]) * [1, 0.5, 0.3][i] * Math.exp(-t / [0.5, 0.25, 0.12][i]); } out[n] = s * Math.min(1, n / 10) * 0.6; }
    return out;
  },
  timpani(sr, R, v, o) {
    const f0 = mtof(o.midi ?? 43), len = Math.round(1.6 * sr), out = new Float32Array(len);
    const parts = [[1, 1, 0.55], [1.5, 0.5, 0.35], [1.99, 0.3, 0.25], [2.44, 0.15, 0.15]]; const ph = parts.map(() => 0);
    const lp = new OnePole(sr, 600);
    for (let n = 0; n < len; n++) {
      const t = n / sr; let s = 0;
      for (let i = 0; i < parts.length; i++) { ph[i] += (f0 * parts[i][0] * (1 + 0.02 * Math.exp(-t / 0.05))) / sr; s += fsin(ph[i]) * parts[i][1] * Math.exp(-t / parts[i][2]); }
      s += lp.lp(R() * 2 - 1) * Math.exp(-t / 0.03) * 0.8;
      out[n] = s * 0.7 * Math.min(1, n / 20);
    }
    return out;
  },
  // noise riser: o.len seconds, sweeps up
  riser(sr, R, v, o) {
    const dur = o.len ?? 2, len = Math.round(dur * sr), out = new Float32Array(len);
    const bp = new SVF(sr);
    for (let n = 0; n < len; n++) {
      const t = n / len;
      if ((n & 15) === 0) bp.setQ(300 * Math.pow(30, t), 2.2);
      out[n] = bp.bp(R() * 2 - 1) * t * t * 1.6 * (n > len - 200 ? (len - n) / 200 : 1);
    }
    return out;
  },
  swell(sr, R, v, o) {
    // reversed crash
    const c = DRUMS.crash(sr, R, v, { decay: 0.5 });
    const len = Math.round((o.len ?? 1) * sr); const out = new Float32Array(len);
    for (let n = 0; n < len; n++) { const s = c[len - 1 - n] || 0; out[n] = s; }
    return out;
  },
};

const STEREO_DRUMS = new Set(['crash', 'ride', 'swell', 'riser']);

// level trim so every drum voice sits at a usable level (metallic voices are heavily filtered)
const DRUM_GAIN = { hat: 8, ohat: 8, crash: 3, ride: 2, tamb: 3.5, rim: 3.5, snap: 3, shaker: 1.4, clave: 1.6, woodblock: 2 };

export function renderDrum(name, vel, sr, seed = 1, opt = {}) {
  const fn = DRUMS[name];
  if (!fn) throw new Error('unknown drum ' + name);
  const L = fn(sr, rng(seed), vel, opt);
  const Rr = STEREO_DRUMS.has(name) ? fn(sr, rng(seed + 977), vel, opt) : null;
  const dg = DRUM_GAIN[name];
  if (dg) { for (let i = 0; i < L.length; i++) L[i] *= dg; if (Rr) for (let i = 0; i < Rr.length; i++) Rr[i] *= dg; }
  fadeEdges(L, 0, 32); if (Rr) fadeEdges(Rr, 0, 32);
  return { L, R: Rr };
}

export const DRUM_NAMES = Object.keys(DRUMS);
export const isDrum = (name) => !!DRUMS[name];
