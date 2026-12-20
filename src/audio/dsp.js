// Low-level DSP helpers in plain JS (no Web Audio): oscillators, filters, envelopes, reverb, delay.
// Used by the music renderer and the SFX synthesizer. Runs in a worker or on the main thread.

export const TAU = Math.PI * 2;

// ---- fast sine (table + linear interpolation), phase in cycles ------------------------------
const SN = 4096;
const SIN = new Float32Array(SN + 1);
for (let i = 0; i <= SN; i++) SIN[i] = Math.sin((i / SN) * TAU);
export function fsin(ph) {
  ph -= Math.floor(ph);
  const x = ph * SN, i = x | 0;
  return SIN[i] + (SIN[i + 1] - SIN[i]) * (x - i);
}

// ---- random -----------------------------------------------------------------------------------
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const db = (d) => Math.pow(10, d / 20);
export const toDb = (g) => 20 * Math.log10(Math.max(1e-9, g));
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// PolyBLEP residual for band-limited saw/square
export function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

// ---- filters ------------------------------------------------------------------------------------
// Topology-preserving state variable filter (Zavalishin). res 0..1 (0.3 ≈ Butterworth).
export class SVF {
  constructor(sr) { this.sr = sr; this.ic1 = 0; this.ic2 = 0; this.k = 1.4; this.a1 = 0; this.a2 = 0; this.a3 = 0; this.set(1000, 0.3); }
  set(fc, res) {
    if (fc < 10) fc = 10; else if (fc > this.sr * 0.45) fc = this.sr * 0.45;
    const g = Math.tan((Math.PI * fc) / this.sr);
    const k = 2 - 2 * (res > 0.985 ? 0.985 : res);
    this.k = k; this.a1 = 1 / (1 + g * (g + k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
  }
  setQ(fc, q) { this.set(fc, 1 - 0.5 / Math.max(0.05, q)); }
  lp(x) {
    const v3 = x - this.ic2, v1 = this.a1 * this.ic1 + this.a2 * v3, v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2; return v2;
  }
  bp(x) {
    const v3 = x - this.ic2, v1 = this.a1 * this.ic1 + this.a2 * v3, v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2; return v1;
  }
  hp(x) {
    const v3 = x - this.ic2, v1 = this.a1 * this.ic1 + this.a2 * v3, v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2; return x - this.k * v1 - v2;
  }
}

export class OnePole {
  constructor(sr, fc) { this.y = 0; this.sr = sr; this.set(fc); }
  set(fc) { this.a = Math.exp((-TAU * Math.min(fc, this.sr * 0.49)) / this.sr); }
  lp(x) { this.y = x + (this.y - x) * this.a; return this.y; }
  hp(x) { this.y = x + (this.y - x) * this.a; return x - this.y; }
}

// ---- buffer helpers ----------------------------------------------------------------------------
export function peakOf(...chs) { let p = 0; for (const c of chs) for (let i = 0; i < c.length; i++) { const v = c[i] < 0 ? -c[i] : c[i]; if (v > p) p = v; } return p; }
export function rmsOf(...chs) { let s = 0, n = 0; for (const c of chs) { for (let i = 0; i < c.length; i++) s += c[i] * c[i]; n += c.length; } return Math.sqrt(s / Math.max(1, n)); }
export function scale(c, g) { for (let i = 0; i < c.length; i++) c[i] *= g; return c; }
export function normalize(chs, peak = 0.89) { const p = peakOf(...chs); if (p > 1e-9) for (const c of chs) scale(c, peak / p); return chs; }

// Linear-interpolation upsampler (for voices rendered at a reduced rate).
export function upsample(src, factor, outLen) {
  const out = new Float32Array(outLen);
  const inv = 1 / factor, last = src.length - 1;
  for (let i = 0; i < outLen; i++) {
    const x = i * inv, j = x | 0;
    if (j >= last) { out[i] = src[last] || 0; continue; }
    const f = x - j; out[i] = src[j] + (src[j + 1] - src[j]) * f;
  }
  return out;
}

// Short fade in/out to avoid clicks at buffer edges.
export function fadeEdges(c, inS, outS) {
  const n = c.length;
  for (let i = 0; i < inS && i < n; i++) c[i] *= i / inS;
  for (let i = 0; i < outS && i < n; i++) c[n - 1 - i] *= i / outS;
  return c;
}

// ---- stereo ping-pong delay (processes mono input, adds into outL/outR, wraps at loopLen) -----
export function pingPong(input, outL, outR, sr, { time = 0.375, fb = 0.35, lp = 3500, wet = 0.3, loopLen = input.length } = {}) {
  const d = Math.max(1, Math.round(time * sr));
  const tail = Math.min(Math.round(sr * 6), Math.round((Math.log(0.001) / Math.log(Math.max(0.05, fb))) * d * 2));
  const total = input.length + tail;
  const bufL = new Float32Array(d), bufR = new Float32Array(d);
  const fL = new OnePole(sr, lp), fR = new OnePole(sr, lp);
  let w = 0;
  for (let n = 0; n < total; n++) {
    const x = n < input.length ? input[n] : 0;
    const yl = bufL[w], yr = bufR[w];
    // ping-pong: input -> L, L -> R, R -> L
    bufL[w] = fL.lp(x + yr * fb);
    bufR[w] = fR.lp(yl);
    w++; if (w >= d) w = 0;
    const idx = n % loopLen;
    outL[idx] += yl * wet; outR[idx] += yr * wet;
  }
}

// ---- small FDN reverb (8 lines, Householder feedback) for SFX and as a fallback ---------------
// Returns wet stereo buffers of length input + tail.
export function fdnReverb(inL, inR, sr, { rt = 1.5, size = 1, damp = 5500, pre = 0.012, tail } = {}) {
  const tailN = Math.round((tail ?? rt * 1.1) * sr);
  const len = inL.length + tailN;
  const outL = new Float32Array(len), outR = new Float32Array(len);
  const base = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0621, 0.0677, 0.0749];
  const N = 8;
  const lines = [], idx = new Int32Array(N), gains = new Float32Array(N), lps = [];
  for (let i = 0; i < N; i++) {
    const L = Math.max(8, Math.round(base[i] * size * sr * 1.6));
    lines.push(new Float32Array(L));
    gains[i] = Math.pow(10, (-3 * (L / sr)) / rt);
    lps.push(new OnePole(sr, damp));
  }
  // input diffusion: 3 allpasses per side
  const apLens = [0.0047, 0.0036, 0.0127].map((t) => Math.round(t * sr));
  const mkAP = (L) => ({ buf: new Float32Array(L), i: 0 });
  const apL = apLens.map(mkAP), apR = apLens.map((L) => mkAP(L + 7));
  const ap = (s, x) => { const v = s.buf[s.i]; const y = -0.6 * x + v; s.buf[s.i] = x + 0.6 * y; s.i++; if (s.i >= s.buf.length) s.i = 0; return y; };
  const preN = Math.max(1, Math.round(pre * sr));
  const preL = new Float32Array(preN), preR = new Float32Array(preN); let pi = 0;
  const hp = [new OnePole(sr, 180), new OnePole(sr, 180)];
  const vals = new Float32Array(N);
  for (let n = 0; n < len; n++) {
    let xl = n < inL.length ? inL[n] : 0, xr = n < inR.length ? inR[n] : 0;
    const dl = preL[pi], dr = preR[pi]; preL[pi] = xl; preR[pi] = xr; pi++; if (pi >= preN) pi = 0;
    xl = hp[0].hp(dl); xr = hp[1].hp(dr);
    for (const s of apL) xl = ap(s, xl);
    for (const s of apR) xr = ap(s, xr);
    let sum = 0;
    for (let i = 0; i < N; i++) { const b = lines[i]; vals[i] = b[idx[i]]; sum += vals[i]; }
    const hh = (2 / N) * sum;
    let ol = 0, or = 0;
    for (let i = 0; i < N; i++) {
      const v = vals[i];
      if (i & 1) or += v; else ol += v;
      const fbv = lps[i].lp((v - hh) * gains[i]) + (i < 4 ? xl : xr) * 0.35;
      const b = lines[i]; b[idx[i]] = fbv; idx[i]++; if (idx[i] >= b.length) idx[i] = 0;
    }
    outL[n] = ol * 0.5; outR[n] = or * 0.5;
  }
  return [outL, outR];
}

// Stereo impulse response for the music convolver: early reflections + damped noise tail.
export function makeImpulse(sr, { rt = 1.8, len = 2.4, pre = 0.014, seed = 7 } = {}) {
  const N = Math.round(len * sr);
  const R = rng(seed);
  const out = [new Float32Array(N), new Float32Array(N)];
  const decay = Math.log(1000) / rt;
  for (let ch = 0; ch < 2; ch++) {
    const h = out[ch];
    const lp = new OnePole(sr, 9000), hp = new OnePole(sr, 140);
    const preN = Math.round(pre * sr);
    for (let n = preN; n < N; n++) {
      const t = (n - preN) / sr;
      // high frequencies die faster: sweep the damping filter down over time
      lp.set(9000 * Math.exp(-t * 1.6) + 900);
      const env = Math.exp(-decay * t) * Math.min(1, t / 0.02);
      h[n] = hp.hp(lp.lp((R() * 2 - 1) * env));
    }
    // early reflections
    for (let k = 0; k < 14; k++) {
      const t = pre * 0.6 + R() * 0.075;
      const i = Math.round(t * sr);
      if (i < N) h[i] += (R() < 0.5 ? -1 : 1) * (0.5 - k * 0.025) * (0.6 + R() * 0.4);
    }
    // energy-normalize each channel
    let e = 0; for (let n = 0; n < N; n++) e += h[n] * h[n];
    const g = 1 / Math.sqrt(Math.max(1e-9, e));
    for (let n = 0; n < N; n++) h[n] *= g;
  }
  return out;
}

// ---- block-processable FDN reverb (stateful; used by the song renderer so it can be time-sliced) --
// process(inp, i0, i1, outL, outR, loopLen, wet): reads mono input inp[i] (0 beyond inp.length) for
// i in [i0, i1) and ADDS the stereo output at index i % loopLen (wrap-around = seamless loops).
export class Reverb {
  constructor(sr, { rt = 1.6, size = 1, damp = 5500, pre = 0.014, hp = 180 } = {}) {
    const base = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0621, 0.0677, 0.0749];
    this.N = 8; this.lines = []; this.idx = new Int32Array(8); this.g = new Float32Array(8); this.lps = [];
    for (let i = 0; i < 8; i++) {
      const L = Math.max(8, Math.round(base[i] * size * sr * 1.6));
      this.lines.push(new Float32Array(L));
      this.g[i] = Math.pow(10, (-3 * (L / sr)) / rt);
      this.lps.push(new OnePole(sr, damp));
    }
    const mk = (L) => ({ buf: new Float32Array(L), i: 0 });
    this.apA = [0.0047, 0.0036, 0.0127].map((t) => mk(Math.round(t * sr)));
    this.apB = [0.0047, 0.0036, 0.0127].map((t) => mk(Math.round(t * sr) + 7));
    this.preN = Math.max(1, Math.round(pre * sr)); this.pre = new Float32Array(this.preN); this.pi = 0;
    this.hp = new OnePole(sr, hp);
    this.vals = new Float32Array(8);
    this.tail = Math.round(rt * 1.25 * sr);
  }
  process(inp, i0, i1, outL, outR, loopLen, wet = 1) {
    const N = 8, lines = this.lines, idx = this.idx, g = this.g, lps = this.lps, vals = this.vals;
    const apA = this.apA, apB = this.apB, pre = this.pre, preN = this.preN, hp = this.hp, inLen = inp.length;
    let pi = this.pi;
    for (let n = i0; n < i1; n++) {
      const x0 = n < inLen ? inp[n] : 0;
      const d = pre[pi]; pre[pi] = x0; if (++pi >= preN) pi = 0;
      const x = hp.hp(d);
      let xl = x, xr = x;
      for (let k = 0; k < 3; k++) {
        let s = apA[k], v = s.buf[s.i], y = -0.6 * xl + v; s.buf[s.i] = xl + 0.6 * y; if (++s.i >= s.buf.length) s.i = 0; xl = y;
        s = apB[k]; v = s.buf[s.i]; y = -0.6 * xr + v; s.buf[s.i] = xr + 0.6 * y; if (++s.i >= s.buf.length) s.i = 0; xr = y;
      }
      let sum = 0;
      for (let i = 0; i < N; i++) { vals[i] = lines[i][idx[i]]; sum += vals[i]; }
      const hh = 0.25 * sum;
      let ol = 0, or = 0;
      for (let i = 0; i < N; i++) {
        const v = vals[i];
        if (i & 1) or += v; else ol += v;
        const b = lines[i];
        b[idx[i]] = lps[i].lp((v - hh) * g[i]) + (i < 4 ? xl : xr) * 0.35;
        if (++idx[i] >= b.length) idx[i] = 0;
      }
      const o = n % loopLen;
      outL[o] += ol * 0.5 * wet; outR[o] += or * 0.5 * wet;
    }
    this.pi = pi;
  }
}

// Stateful stereo ping-pong delay with the same block/wrap contract as Reverb.
export class PingPongDelay {
  constructor(sr, { time = 0.375, fb = 0.35, lp = 3500, hp = 250 } = {}) {
    this.d = Math.max(1, Math.round(time * sr)); this.fb = fb;
    this.bL = new Float32Array(this.d); this.bR = new Float32Array(this.d); this.w = 0;
    this.fL = new OnePole(sr, lp); this.fR = new OnePole(sr, lp); this.h = new OnePole(sr, hp);
    this.tail = Math.min(Math.round(sr * 6), Math.round((Math.log(0.001) / Math.log(Math.max(0.05, fb))) * this.d * 2));
  }
  process(inp, i0, i1, outL, outR, loopLen, wet = 1) {
    const bL = this.bL, bR = this.bR, d = this.d, fb = this.fb, fL = this.fL, fR = this.fR, h = this.h, inLen = inp.length;
    let w = this.w;
    for (let n = i0; n < i1; n++) {
      const x = h.hp(n < inLen ? inp[n] : 0);
      const yl = bL[w], yr = bR[w];
      bL[w] = fL.lp(x + yr * fb); bR[w] = fR.lp(yl);
      if (++w >= d) w = 0;
      const o = n % loopLen;
      outL[o] += yl * wet; outR[o] += yr * wet;
    }
    this.w = w;
  }
}
