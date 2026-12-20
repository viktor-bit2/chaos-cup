// "Staubhausen": Wild-West main street at sunset for Schnellzieher. Sand street with wheel ruts,
// false-front facades (saloon with swinging doors + balcony, bank, sheriff, ...), boardwalks,
// porches, water tower, wind pump, cacti, scrub, boulders and distant mesas.
// Static parts are merged per material (a handful of draw calls for the whole town).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { canvasTexture } from '../../engine/materials.js';
import { TAU, rng, clamp } from '../../engine/util.js';

export const ZF = -7.2;          // front face of the north facades
export const ZS = 30;            // front face of the south facades (face -z)
export const WALK = 1.9;         // boardwalk depth
export const WALK_H = 0.3;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color();

// ---------------------------------------------------------------------------------------------
// geometry batching: transform + vertex colour + planar world UVs, merged per material key
export class Batch {
  constructor(seed = 1) { this.lists = new Map(); this.r = rng(seed); }

  add(key, geo, color, o = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    g.clearGroups();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (o.uv === 'keep' || o.cell) {
      const uv = g.attributes.uv;
      const su = o.uvS ? o.uvS[0] : 1, sv = o.uvS ? o.uvS[1] : 1;
      for (let i = 0; i < uv.count; i++) {
        let u = uv.getX(i) * su, v = uv.getY(i) * sv;
        if (o.vert) { const t = u; u = v; v = t; }
        if (o.cell) { u = o.cell[0] + (o.cell[2] - o.cell[0]) * u; v = o.cell[1] + (o.cell[3] - o.cell[1]) * v; }
        uv.setXY(i, u, v);
      }
    }
    const p = o.p || [0, 0, 0], r = o.r || [0, 0, 0], s = o.s || [1, 1, 1];
    _m.compose(_v.set(p[0], p[1], p[2]), _q.setFromEuler(_e.set(r[0], r[1], r[2], o.order || 'XYZ')), _s.set(s[0], s[1], s[2]));
    g.applyMatrix4(_m);
    const pos = g.attributes.position, n = pos.count;
    _c.set(color);
    const j = o.jitter ?? 0.06;
    const f = 1 + (this.r() - 0.5) * 2 * j;
    const col = new Float32Array(n * 3);
    const gr = o.grad;                         // [yLow, yHigh, amount]: darken towards yLow
    for (let i = 0; i < n; i++) {
      let k = f;
      if (gr) k *= 1 - gr[2] * clamp((gr[1] - pos.getY(i)) / (gr[1] - gr[0]), 0, 1);
      col[i * 3] = _c.r * k; col[i * 3 + 1] = _c.g * k; col[i * 3 + 2] = _c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (o.uv !== 'keep' && !o.cell) worldUV(g, o.tile ?? 1.8, !!o.vert);
    if (!this.lists.has(key)) this.lists.set(key, []);
    this.lists.get(key).push(g);
    return g;
  }

  build(parent, mats, shadow = {}) {
    const out = {};
    for (const [key, list] of this.lists) {
      const geo = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      geo.computeBoundingSphere();
      const m = new THREE.Mesh(geo, mats[key]);
      const so = shadow[key] || {};
      m.castShadow = !!so.cast; m.receiveShadow = so.receive !== false;
      parent.add(m);
      out[key] = m;
    }
    this.lists.clear();
    return out;
  }
}

function worldUV(g, tile, vert) {
  const pos = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i + 2 < pos.count; i += 3) {
    _a.fromBufferAttribute(pos, i); _b.fromBufferAttribute(pos, i + 1); _v.fromBufferAttribute(pos, i + 2);
    _n.subVectors(_b, _a).cross(_s.subVectors(_v, _a));
    const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
    for (let k = 0; k < 3; k++) {
      const x = pos.getX(i + k), y = pos.getY(i + k), z = pos.getZ(i + k);
      let u, v;
      if (ay >= ax && ay >= az) { u = x; v = z; } else if (ax >= az) { u = z; v = y; } else { u = x; v = y; }
      if (vert) { const t = u; u = v; v = t; }
      uv.setXY(i + k, u / tile, v / tile);
    }
  }
}

export const rbox = (w, h, d, r = 0.04, seg = 1) => new RoundedBoxGeometry(w, h, d, seg, Math.max(0.001, Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002)));
const cyl = (r0, r1, h, seg = 10, open = false) => new THREE.CylinderGeometry(r0, r1, h, seg, 1, open);

// ---------------------------------------------------------------------------------------------
// textures
export function plankTexture() {
  return canvasTexture('szPlanks', 512, (g, S) => {
    const r = rng(11);
    const B = 8, bh = S / B;
    for (let b = 0; b < B; b++) {
      const y0 = b * bh;
      const base = 214 + r() * 34;
      g.fillStyle = `rgb(${base | 0},${(base * 0.965) | 0},${(base * 0.92) | 0})`;
      g.fillRect(0, y0, S, bh);
      for (let k = 0; k < 34; k++) {
        const y = y0 + 4 + r() * (bh - 8);
        g.strokeStyle = `rgba(90,52,28,${0.05 + r() * 0.09})`;
        g.lineWidth = 0.7 + r() * 1.6;
        const x0 = r() * S, len = 80 + r() * 340;
        g.beginPath(); g.moveTo(x0, y);
        g.bezierCurveTo(x0 + len * 0.3, y + (r() - 0.5) * 5, x0 + len * 0.7, y + (r() - 0.5) * 5, x0 + len, y + (r() - 0.5) * 3);
        g.stroke();
        if (x0 + len > S) { g.beginPath(); g.moveTo(x0 - S, y); g.bezierCurveTo(x0 - S + len * 0.3, y, x0 - S + len * 0.7, y, x0 - S + len, y); g.stroke(); }
      }
      if (r() < 0.55) {
        const kx = r() * S, ky = y0 + bh * (0.3 + r() * 0.4);
        for (let k = 3; k >= 1; k--) { g.strokeStyle = `rgba(90,50,25,${0.12 + 0.1 * (3 - k)})`; g.lineWidth = 1.2; g.beginPath(); g.ellipse(kx, ky, 4 + k * 5, 2 + k * 2, 0, 0, TAU); g.stroke(); }
      }
      g.fillStyle = 'rgba(52,28,14,0.6)'; g.fillRect(0, y0, S, 3);
      g.fillStyle = 'rgba(255,250,240,0.22)'; g.fillRect(0, y0 + 3, S, 2);
      g.fillStyle = 'rgba(52,28,14,0.16)'; g.fillRect(0, y0 + bh - 6, S, 6);
      const jx = r() * S;
      g.fillStyle = 'rgba(52,28,14,0.55)'; g.fillRect(jx, y0, 2.5, bh);
      g.fillStyle = 'rgba(40,30,25,0.55)';
      for (const nx of [jx - 9, jx + 11]) { g.beginPath(); g.arc((nx + S) % S, y0 + bh * 0.3, 2.2, 0, TAU); g.arc((nx + S) % S, y0 + bh * 0.72, 2.2, 0, TAU); g.fill(); }
    }
  });
}

function windowTexture() {
  return canvasTexture('szWindow', [128, 192], (g, W, H) => {
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, '#ffcf7a'); gr.addColorStop(0.55, '#f08a3c'); gr.addColorStop(1, '#7a3420');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    // lamp glow
    const lg = g.createRadialGradient(W * 0.5, H * 0.28, 2, W * 0.5, H * 0.28, W * 0.55);
    lg.addColorStop(0, 'rgba(255,245,200,0.95)'); lg.addColorStop(1, 'rgba(255,200,120,0)');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    // curtains
    for (const s of [0, 1]) {
      g.fillStyle = '#b3263a';
      g.beginPath();
      const x0 = s ? W : 0, x1 = s ? W - W * 0.3 : W * 0.3;
      g.moveTo(x0, 0); g.lineTo(x1, 0); g.quadraticCurveTo(x1 + (s ? 14 : -14), H * 0.45, x0 + (s ? -W * 0.08 : W * 0.08), H * 0.62); g.lineTo(x0, H * 0.62); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(80,10,20,0.45)'; g.lineWidth = 3;
      for (let k = 1; k < 4; k++) { const xx = x0 + (x1 - x0) * k / 4; g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx + (s ? 6 : -6), H * 0.5); g.stroke(); }
    }
    g.fillStyle = '#f6e3b0'; g.fillRect(0, 0, W, 12);
    // mullions
    g.fillStyle = '#3b2216'; g.fillRect(W / 2 - 4, 0, 8, H); g.fillRect(0, H * 0.5 - 4, W, 8);
    // glass reflection streaks
    g.fillStyle = 'rgba(255,255,255,0.22)';
    g.beginPath(); g.moveTo(W * 0.1, H); g.lineTo(W * 0.35, H); g.lineTo(W * 0.95, H * 0.2); g.lineTo(W * 0.8, H * 0.08); g.closePath(); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.beginPath(); g.moveTo(W * 0.45, H); g.lineTo(W * 0.55, H); g.lineTo(W, H * 0.45); g.lineTo(W, H * 0.33); g.closePath(); g.fill();
  }, { mip: true });
}

// sign atlas: wooden boards with painted letters
const SIGNS = [
  { id: 'saloon', text: 'SALOON', w: 768, h: 160, bg: '#2f6b3f', fg: '#ffd15a', edge: '#173d22', deco: 'stars' },
  { id: 'sheriff', text: 'SHERIFF', w: 512, h: 128, bg: '#4a2a18', fg: '#ffe9b0', edge: '#26140a', deco: 'star' },
  { id: 'bank', text: 'BANK', w: 384, h: 128, bg: '#1f4c6e', fg: '#fff3d0', edge: '#0f2840', deco: 'dots' },
  { id: 'laden', text: 'KRÄMERLADEN', w: 640, h: 112, bg: '#f4e4c0', fg: '#8a2b1c', edge: '#7a4a2a', deco: 'dots' },
  { id: 'barbier', text: 'BARBIER', w: 448, h: 112, bg: '#ffffff', fg: '#c6283c', edge: '#2b4fa8', deco: 'dots' },
  { id: 'hotel', text: 'HOTEL', w: 448, h: 128, bg: '#7a2333', fg: '#ffe7a8', edge: '#3d0f18', deco: 'stars' },
  { id: 'post', text: 'POST', w: 320, h: 112, bg: '#ffd04a', fg: '#1d3f8a', edge: '#8a5a10', deco: 'dots' },
  { id: 'schmiede', text: 'SCHMIEDE', w: 512, h: 112, bg: '#3a3a44', fg: '#ff9a3a', edge: '#18181e', deco: 'dots' },
  { id: 'stall', text: 'STALL', w: 384, h: 112, bg: '#c0442e', fg: '#fff1d6', edge: '#6a1e10', deco: 'dots' },
  { id: 'theater', text: 'THEATER', w: 512, h: 112, bg: '#6a3fb0', fg: '#ffe066', edge: '#331a66', deco: 'stars' },
  { id: 'town', text: 'STAUBHAUSEN', w: 640, h: 128, bg: '#e9d2a2', fg: '#6a2a14', edge: '#5a3418', deco: 'none' },
  { id: 'welcome', text: 'EINWOHNER: 12', w: 512, h: 96, bg: '#e9d2a2', fg: '#4a2a14', edge: '#5a3418', deco: 'none' },
  { id: 'poster', poster: true, w: 192, h: 256 },
  { id: 'poster2', poster: true, w: 192, h: 256 },
];

function starPath(g, x, y, ro, ri, rot = -Math.PI / 2) {
  g.beginPath();
  for (let i = 0; i < 10; i++) { const a = rot + (i / 10) * TAU, rr = i % 2 ? ri : ro; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  g.closePath();
}

function signAtlas() {
  const S = 1024, SH = 1280;
  // shelf packing
  let x = 0, y = 0, rowH = 0;
  for (const s of SIGNS) {
    if (x + s.w > S) { x = 0; y += rowH; rowH = 0; }
    s.px = x; s.py = y; x += s.w; rowH = Math.max(rowH, s.h);
    s.cell = [s.px / S, 1 - (s.py + s.h) / SH, (s.px + s.w) / S, 1 - s.py / SH];
  }
  const tex = canvasTexture('szSigns3', [S, SH], (g) => {
    g.fillStyle = '#6b4a30'; g.fillRect(0, 0, S, SH);
    for (const s of SIGNS) {
      const { px, py, w, h } = s;
      g.save(); g.translate(px, py);
      if (s.poster) { drawPoster(g, w, h, s.id === 'poster2'); g.restore(); continue; }
      const pad = 6, rad = Math.min(22, h * 0.22);
      const rr = (x0, y0, x1, y1, r0) => { g.beginPath(); g.moveTo(x0 + r0, y0); g.arcTo(x1, y0, x1, y1, r0); g.arcTo(x1, y1, x0, y1, r0); g.arcTo(x0, y1, x0, y0, r0); g.arcTo(x0, y0, x1, y0, r0); g.closePath(); };
      g.fillStyle = s.edge; rr(0, 0, w, h, rad + 4); g.fill();
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, s.bg); bg.addColorStop(1, shade(s.bg, -0.18));
      g.fillStyle = bg; rr(pad, pad, w - pad, h - pad, rad); g.fill();
      // plank lines
      g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 2;
      for (let k = 1; k < 3; k++) { g.beginPath(); g.moveTo(pad, pad + (h - 2 * pad) * k / 3); g.lineTo(w - pad, pad + (h - 2 * pad) * k / 3); g.stroke(); }
      g.strokeStyle = s.fg; g.globalAlpha = 0.55; g.lineWidth = 3; rr(pad + 8, pad + 8, w - pad - 8, h - pad - 8, Math.max(4, rad - 8)); g.stroke(); g.globalAlpha = 1;
      // letters
      const fs = Math.min(h * 0.62, (w - 70) / (s.text.length * 0.62));
      g.font = `700 ${fs | 0}px Fredoka, 'Arial Rounded MT Bold', sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillText(s.text, w / 2 + 3, h / 2 + 5);
      g.strokeStyle = shade(s.fg, -0.55); g.lineWidth = Math.max(4, fs * 0.1); g.strokeText(s.text, w / 2, h / 2 + 2);
      g.fillStyle = s.fg; g.fillText(s.text, w / 2, h / 2 + 2);
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(pad + 10, pad + 4, w - 2 * pad - 20, 3);
      // decorations
      g.fillStyle = s.fg;
      if (s.deco === 'stars' || s.deco === 'star') { for (const sx of [26, w - 26]) { starPath(g, sx, h / 2, h * 0.16, h * 0.07); g.fill(); } }
      else if (s.deco === 'dots') { for (const sx of [20, w - 20]) { g.beginPath(); g.arc(sx, h / 2, 5, 0, TAU); g.fill(); } }
      g.restore();
    }
  });
  const cells = {};
  for (const s of SIGNS) cells[s.id] = { cell: s.cell, aspect: s.w / s.h };
  return { tex, cells };
}

function drawPoster(g, w, h, alt) {
  g.fillStyle = '#f1dfb4'; g.fillRect(0, 0, w, h);
  g.fillStyle = 'rgba(150,100,50,0.25)'; for (let i = 0; i < 40; i++) g.fillRect((i * 37) % w, (i * 53) % h, 3, 3);
  g.strokeStyle = '#8a5a30'; g.lineWidth = 4; g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = '#5a2a14'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 34px Fredoka, sans-serif`; g.fillText('GESUCHT', w / 2, 34);
  // a round knubbel face
  const cx = w / 2, cy = h * 0.48;
  g.fillStyle = alt ? '#9d5cff' : '#ff8a3d'; g.beginPath(); g.arc(cx, cy, 48, 0, TAU); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(cx - 16, cy - 8, 11, 0, TAU); g.arc(cx + 16, cy - 8, 11, 0, TAU); g.fill();
  g.fillStyle = '#222'; g.beginPath(); g.arc(cx - 14, cy - 6, 5, 0, TAU); g.arc(cx + 18, cy - 6, 5, 0, TAU); g.fill();
  g.strokeStyle = '#3a1a0a'; g.lineWidth = 7; g.lineCap = 'round';
  if (alt) { g.beginPath(); g.arc(cx, cy + 14, 12, 0.2, Math.PI - 0.2); g.stroke(); }
  else { g.beginPath(); g.moveTo(cx - 22, cy + 18); g.quadraticCurveTo(cx - 6, cy + 8, cx, cy + 16); g.quadraticCurveTo(cx + 6, cy + 8, cx + 22, cy + 18); g.stroke(); }
  g.font = `700 22px Fredoka, sans-serif`; g.fillStyle = '#5a2a14';
  g.fillText(alt ? 'KEKSDIEB' : 'KITZELBANDE', w / 2, h - 58);
  g.font = `700 26px Fredoka, sans-serif`; g.fillText('100 TALER', w / 2, h - 28);
}

function shade(hex, k) {
  _c.set(hex);
  if (k < 0) _c.multiplyScalar(1 + k); else _c.lerp(new THREE.Color(1, 1, 1), k);
  return '#' + _c.getHexString();
}

// ---------------------------------------------------------------------------------------------
// ground: warm sand with ruts, pebbles and a redder desert outside the street
const GROUND_PARS = /* glsl */`
varying vec3 vGW;
float szh(vec2 p) { p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
float szn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(szh(i), szh(i + vec2(1, 0)), u.x), mix(szh(i + vec2(0, 1)), szh(i + vec2(1, 1)), u.x), u.y); }`;

export function makeGround() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 });
  mat.customProgramCacheKey = () => 'szGround';
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + GROUND_PARS)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 p = vGW.xz;
  float n = szn(p * 0.16) * 0.5 + szn(p * 0.63) * 0.3 + szn(p * 2.7) * 0.2;
  float zs = p.y;
  float inStreet = smoothstep(${(ZF + WALK - 1.5).toFixed(1)}, ${(ZF + WALK + 0.5).toFixed(1)}, zs) * (1.0 - smoothstep(${(ZS - WALK - 0.5).toFixed(1)}, ${(ZS - WALK + 1.5).toFixed(1)}, zs));
  inStreet *= 1.0 - smoothstep(30.0, 44.0, abs(p.x));
  vec3 sand = mix(vec3(0.80, 0.52, 0.31), vec3(0.95, 0.70, 0.46), n);
  vec3 desert = mix(vec3(0.74, 0.40, 0.23), vec3(0.88, 0.55, 0.33), n);
  vec3 col = mix(desert, sand, inStreet);
  float rz = min(abs(abs(zs + 2.7) - 0.78), abs(abs(zs - 7.0) - 0.78));
  float rut = (1.0 - smoothstep(0.06, 0.32, rz)) * inStreet * (0.65 + 0.35 * szn(p * vec2(0.35, 2.5)));
  col *= 1.0 - rut * 0.22;
  col *= 1.0 + (1.0 - smoothstep(0.0, 0.12, rz)) * inStreet * 0.05;
  vec2 q = p * 5.0; vec2 ci = floor(q); vec2 fq = fract(q) - 0.5 - (vec2(szh(ci + 3.1), szh(ci + 7.7)) - 0.5) * 0.55;
  float peb = step(0.935, szh(ci)) * smoothstep(0.13, 0.06, length(fq));
  col = mix(col, col * vec3(0.62, 0.58, 0.56), peb);
  float shadeWalk = smoothstep(${(ZF + WALK + 1.2).toFixed(1)}, ${(ZF + WALK).toFixed(1)}, zs);
  col *= 1.0 - shadeWalk * 0.18;
  diffuseColor.rgb *= col;
}`);
  };
  const geo = new THREE.PlaneGeometry(600, 600, 1, 1).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------------------------------------
// buildings
const NORTH = [
  { id: 'barbier', x: -19.95, w: 4.5, h: 5.6, wall: '#9b7fd1', trim: '#fff6ee', top: 'arch', awn: 'stripe', awnC: ['#ffffff', '#e2384e'], pole: true },
  { id: 'laden', x: -14.1, w: 6.0, h: 6.0, wall: '#e8b44c', trim: '#7a4a2a', top: 'step', awn: 'stripe', awnC: ['#fff4dc', '#2f8f6a'] },
  { id: 'bank', x: -7.0, w: 5.4, h: 6.3, wall: '#5aa69e', trim: '#fbe9c7', top: 'peak', awn: 'wood', roofC: '#3d6f7c' },
  { id: 'saloon', x: 0, w: 7.4, h: 7.3, wall: '#d9644a', trim: '#fff1d6', top: 'arch', saloon: true },
  { id: 'sheriff', x: 6.9, w: 5.2, h: 6.0, wall: '#b07a4c', trim: '#f4d9a8', top: 'flat', awn: 'wood', roofC: '#7a4a2a', poster: true },
  { id: 'hotel', x: 14.2, w: 6.6, h: 6.9, wall: '#6f9bd8', trim: '#fff4e0', top: 'step', awn: 'stripe', awnC: ['#fff4e0', '#e8603c'] },
  { id: 'post', x: 20.35, w: 4.5, h: 5.4, wall: '#7cc47a', trim: '#ffffff', top: 'flat', awn: 'wood', roofC: '#3b6b3a' },
];
const SOUTH = [
  { id: 'stall', x: -15, w: 7.5, h: 6.2, wall: '#c0442e', trim: '#fff1d6', top: 'peak', awn: 'wood', roofC: '#6a2e1c' },
  { id: 'schmiede', x: -5.5, w: 6.0, h: 5.6, wall: '#8c8f99', trim: '#2e2e36', top: 'flat', awn: 'wood', roofC: '#4a4a52' },
  { id: 'theater', x: 4.5, w: 7.0, h: 7.4, wall: '#f0a8c0', trim: '#fff8f0', top: 'arch', awn: 'stripe', awnC: ['#ffe066', '#6a3fb0'] },
  { id: 'post2', x: 14, w: 5.5, h: 5.8, wall: '#e8c44c', trim: '#8a4a2a', top: 'step', awn: 'wood', roofC: '#7a4a2a', sign: 'laden' },
];

function facadeShape(w, h, top) {
  const s = new THREE.Shape(), hw = w / 2;
  s.moveTo(-hw, 0); s.lineTo(hw, 0);
  if (top === 'step') {
    const a = h - 0.95, b = h - 0.5;
    s.lineTo(hw, a); s.lineTo(hw - 0.55, a); s.lineTo(hw - 0.55, b); s.lineTo(hw - 1.1, b); s.lineTo(hw - 1.1, h);
    s.lineTo(-hw + 1.1, h); s.lineTo(-hw + 1.1, b); s.lineTo(-hw + 0.55, b); s.lineTo(-hw + 0.55, a); s.lineTo(-hw, a);
  } else if (top === 'arch') {
    const a = h - 1.0;
    s.lineTo(hw, a); s.quadraticCurveTo(hw * 0.62, h, 0, h); s.quadraticCurveTo(-hw * 0.62, h, -hw, a);
  } else if (top === 'peak') {
    const a = h - 0.9;
    s.lineTo(hw, a); s.lineTo(hw - 0.35, a); s.lineTo(0.7, h); s.lineTo(-0.7, h); s.lineTo(-hw + 0.35, a); s.lineTo(-hw, a);
  } else {
    s.lineTo(hw, h); s.lineTo(-hw, h);
  }
  s.closePath();
  return s;
}

function sideHeight(bd) { return bd.top === 'flat' ? bd.h : bd.h - (bd.top === 'arch' ? 1.0 : 0.92); }

// one building; dir = +1 faces +z (north row), -1 faces -z (south row)
function building(b, bd, zf, dir, atlas, extras) {
  const { x, w, h, wall, trim } = bd;
  const ry = dir > 0 ? 0 : Math.PI;
  // local -> world helper (local z = towards the street)
  const P = (lx, ly, lz) => [x + lx * dir, ly, zf + lz * dir];
  const add = (key, geo, color, lx, ly, lz, o = {}) => b.add(key, geo, color, { ...o, p: P(lx, ly, lz), r: [o.r?.[0] || 0, (o.r?.[1] || 0) + ry, o.r?.[2] || 0], order: 'YXZ' });
  const hs = sideHeight(bd);
  // facade panel + slightly larger trim silhouette behind it
  const fshape = facadeShape(w, h, bd.top);
  const fgeo = new THREE.ExtrudeGeometry(fshape, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 1, curveSegments: 12 });
  add('wood', fgeo, wall, 0, 0, -0.26, { grad: [0, 3, 0.12] });
  const tgeo = new THREE.ExtrudeGeometry(fshape, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 1, curveSegments: 12 });
  tgeo.scale((w + 0.34) / w, (h + 0.16) / h, 1);
  add('wood', tgeo, trim, 0, 0, -0.36, { jitter: 0.02 });
  // body + roof behind the false front
  const bh = Math.max(3.4, hs - 1.3), depth = 6.5;
  add('wood', new THREE.BoxGeometry(w - 0.3, bh, depth), shade(wall, -0.35), 0, bh / 2, -0.3 - depth / 2, { jitter: 0.03 });
  const R = (w - 0.1) / 1.732;
  const roof = new THREE.CylinderGeometry(R, R, depth + 0.4, 3, 1).rotateX(-Math.PI / 2).scale(1, 0.55, 1);
  add('plain', roof, bd.roofC || '#7a4a36', 0, bh + R * 0.275, -0.3 - depth / 2, { jitter: 0.04 });
  // cornice + corner boards + floor band
  add('wood', rbox(w + 0.5, 0.26, 0.42, 0.06), trim, 0, hs - 0.1, 0.06, { jitter: 0.02 });
  add('wood', rbox(w + 0.3, 0.12, 0.2, 0.04), trim, 0, hs - 0.42, 0.04, { jitter: 0.02 });
  for (const sx of [-1, 1]) add('wood', rbox(0.26, hs - 0.2, 0.3, 0.05), trim, sx * (w / 2 - 0.05), (hs - 0.2) / 2, 0.02, { vert: true, jitter: 0.02 });
  add('wood', rbox(w + 0.06, 0.16, 0.24, 0.04), trim, 0, 3.05, 0.04, { jitter: 0.02 });
  // dentils under the cornice
  const nd = Math.floor(w / 0.42);
  for (let i = 0; i < nd; i++) add('wood', new THREE.BoxGeometry(0.16, 0.16, 0.12), shade(trim, -0.15), -w / 2 + 0.3 + i * ((w - 0.6) / (nd - 1)), hs - 0.32, 0.12, { jitter: 0.02 });
  // sign
  const sid = bd.sign || bd.id;
  const sc = atlas.cells[sid];
  if (sc && !bd.saloon) {
    const sw = Math.min(w - 1.0, 0.8 * sc.aspect), shh = sw / sc.aspect;
    const sy = hs - 0.66 - shh / 2 + 0.02;
    add('wood', rbox(sw + 0.16, shh + 0.16, 0.1, 0.04), '#3b2216', 0, sy, 0.08, { jitter: 0 });
    add('sign', new THREE.PlaneGeometry(sw, shh), '#ffffff', 0, sy, 0.135, { cell: sc.cell, jitter: 0 });
  }
  // upper windows
  if (!bd.saloon) {
    const nw = w > 5.8 ? 3 : 2;
    for (let i = 0; i < nw; i++) {
      const wx = (i - (nw - 1) / 2) * (w / nw);
      win(add, wx, 3.95, 0.8, 0.85, trim, bd.shutter || shade(wall, -0.3), i);
    }
  }
  // ground floor
  if (bd.saloon) saloonFront(b, add, bd, atlas, extras, dir);
  else {
    const doorX = w > 5.6 ? -w * 0.18 : 0;
    // door
    add('wood', rbox(1.2, 2.25, 0.12, 0.04), trim, doorX, WALK_H + 1.12, 0.03, { jitter: 0.02 });
    add('wood', rbox(0.98, 2.05, 0.1, 0.03), shade(wall, -0.45), doorX, WALK_H + 1.04, 0.08, { vert: true, jitter: 0.03 });
    add('wood', rbox(0.38, 0.62, 0.04, 0.02), '#ffffff', doorX, WALK_H + 1.55, 0.14, { jitter: 0 });
    add('glass', new THREE.PlaneGeometry(0.32, 0.55), '#ffffff', doorX, WALK_H + 1.55, 0.165, { uv: 'keep' });
    add('metal', new THREE.SphereGeometry(0.05, 8, 6), '#ffd36a', doorX + 0.36, WALK_H + 1.0, 0.17);
    // display windows
    const wy = WALK_H + 1.25;
    for (const sx of [-1, 1]) {
      const avail = (w / 2 - 0.35) - sx * doorX - 0.85;
      const ww = Math.min(2.1, avail - 0.25);
      if (ww < 0.6) continue;
      const cx = doorX + sx * (0.85 + 0.12 + ww / 2);
      add('wood', rbox(ww + 0.22, 1.55, 0.14, 0.04), trim, cx, wy, 0.04, { jitter: 0.02 });
      add('glass', new THREE.PlaneGeometry(ww, 1.33), '#ffffff', cx, wy, 0.12, { uv: 'keep' });
      add('wood', rbox(ww + 0.36, 0.1, 0.3, 0.03), trim, cx, wy - 0.82, 0.12, { jitter: 0.02 });
    }
    if (bd.poster) {
      add('sign', new THREE.PlaneGeometry(0.55, 0.73), '#ffffff', w / 2 - 0.62, WALK_H + 1.5, 0.12, { cell: atlas.cells.poster.cell, jitter: 0, r: [0, 0, 0.06] });
      add('sign', new THREE.PlaneGeometry(0.5, 0.67), '#ffffff', -w / 2 + 0.55, WALK_H + 1.62, 0.12, { cell: atlas.cells.poster2.cell, jitter: 0, r: [0, 0, -0.05] });
    }
    // porch awning
    if (bd.awn === 'stripe') {
      const n = Math.round(w / 0.55), sw = w / n;
      for (let i = 0; i < n; i++) {
        add('plain', new THREE.BoxGeometry(sw, 0.05, 1.5), bd.awnC[i % 2], -w / 2 + sw * (i + 0.5), 2.9, 0.78, { r: [0.36, 0, 0], jitter: 0.02 });
        add('plain', new THREE.CylinderGeometry(sw / 2, sw / 2, 0.05, 10, 1, false, Math.PI / 2, Math.PI).rotateX(-Math.PI / 2), bd.awnC[i % 2], -w / 2 + sw * (i + 0.5), 2.64, 1.49, { jitter: 0.02 });
      }
      add('wood', rbox(w + 0.1, 0.1, 0.12, 0.03), trim, 0, 3.18, 0.08);
      for (const sx of [-1, 1]) add('metal', cyl(0.025, 0.025, 1.6, 6), '#3a3030', sx * (w / 2 - 0.15), 2.9, 0.75, { r: [Math.PI / 2 - 0.36, 0, 0] });
    } else {
      const roofC = bd.roofC || '#7a4a36';
      add('wood', rbox(w + 0.2, 0.09, 2.0, 0.03), roofC, 0, 2.86, 1.0, { r: [0.2, 0, 0], vert: true });
      add('wood', rbox(w + 0.24, 0.16, 0.12, 0.03), trim, 0, 2.64, 1.98);
      const np = w > 5.6 ? 3 : 2;
      for (let i = 0; i < np; i++) {
        const px = (i - (np - 1) / 2) * (w - 0.5) / (np - 1);
        add('wood', rbox(0.15, 2.4, 0.15, 0.04), trim, px, WALK_H + 1.17, 1.88, { vert: true, jitter: 0.03 });
      }
    }
  }
  if (bd.pole) {
    extras.poles.push(P(w / 2 + 0.15, WALK_H + 1.3, 0.35));
  }
}

function win(add, wx, wy, ww, wh, trim, shutter, i) {
  add('wood', rbox(ww + 0.22, wh + 0.22, 0.12, 0.04), trim, wx, wy, 0.04, { jitter: 0.02 });
  add('glass', new THREE.PlaneGeometry(ww, wh), '#ffffff', wx, wy, 0.11, { uv: 'keep' });
  add('wood', rbox(ww + 0.44, 0.1, 0.26, 0.03), trim, wx, wy - wh / 2 - 0.16, 0.1, { jitter: 0.02 });
  const R = (ww + 0.45) / 1.732;
  add('wood', new THREE.CylinderGeometry(R, R, 0.14, 3, 1).rotateX(-Math.PI / 2).scale(1, 0.42, 1), trim, wx, wy + wh / 2 + 0.11 + R * 0.21, 0.06, { jitter: 0.02 });
  if (i % 2 === 0) for (const sx of [-1, 1]) add('wood', rbox(0.34, wh + 0.1, 0.06, 0.03), shutter, wx + sx * (ww / 2 + 0.3), wy, 0.06, { vert: true, jitter: 0.04 });
}

function saloonFront(b, add, bd, atlas, extras, dir) {
  const { w, trim, wall } = bd;
  const sc = atlas.cells.saloon;
  // big sign on the arched top
  const sw = 4.9, shh = sw / sc.aspect, sy = sideHeight(bd) - 0.98;
  add('wood', rbox(sw + 0.24, shh + 0.24, 0.12, 0.06), '#173d22', 0, sy, 0.1, { jitter: 0 });
  add('sign', new THREE.PlaneGeometry(sw, shh), '#ffffff', 0, sy, 0.165, { cell: sc.cell, jitter: 0 });
  // balcony
  const by = 3.1;
  add('wood', rbox(w - 0.4, 0.2, 1.55, 0.05), shade(wall, -0.25), 0, by, 0.78, { vert: true });
  add('wood', rbox(w - 0.3, 0.12, 0.14, 0.03), trim, 0, by + 0.98, 1.5);
  add('wood', rbox(w - 0.3, 0.1, 0.12, 0.03), trim, 0, by + 0.2, 1.5);
  const nb = Math.round((w - 0.6) / 0.24);
  for (let i = 0; i <= nb; i++) add('wood', rbox(0.07, 0.78, 0.07, 0.02), trim, -(w - 0.6) / 2 + i * (w - 0.6) / nb, by + 0.59, 1.5, { jitter: 0.02 });
  for (let i = 0; i < 4; i++) {
    const px = (i - 1.5) * (w - 0.7) / 3;
    add('wood', rbox(0.18, by - WALK_H, 0.18, 0.05), trim, px, (by + WALK_H) / 2, 1.45, { vert: true, jitter: 0.02 });
    add('wood', rbox(0.1, 0.62, 0.1, 0.03), trim, px + 0.28, by - 0.32, 1.45, { r: [0, 0, 0.78], jitter: 0.02 });
    add('wood', rbox(0.1, 0.62, 0.1, 0.03), trim, px - 0.28, by - 0.32, 1.45, { r: [0, 0, -0.78], jitter: 0.02 });
  }
  // upper floor: two doors and windows behind the balcony
  for (const sx of [-1, 1]) {
    add('wood', rbox(0.95, 1.75, 0.12, 0.04), trim, sx * 1.15, by + 1.0, 0.04);
    add('glass', new THREE.PlaneGeometry(0.72, 1.5), '#ffffff', sx * 1.15, by + 1.0, 0.11, { uv: 'keep' });
    add('wood', rbox(0.82, 1.08, 0.12, 0.04), trim, sx * 2.75, by + 1.2, 0.04);
    add('glass', new THREE.PlaneGeometry(0.6, 0.86), '#ffffff', sx * 2.75, by + 1.2, 0.11, { uv: 'keep' });
  }
  // ground floor: doorway with dark warm interior, two big windows
  add('wood', rbox(1.9, 2.55, 0.16, 0.05), trim, 0, WALK_H + 1.27, 0.05);
  add('plain', new THREE.PlaneGeometry(1.55, 2.3), '#3a1a0c', 0, WALK_H + 1.15, 0.14, { jitter: 0, grad: [WALK_H, WALK_H + 2.3, 0.6] });
  add('glass', new THREE.PlaneGeometry(1.45, 0.62), '#ffffff', 0, WALK_H + 1.92, 0.145, { uv: 'keep' });
  for (const sx of [-1, 1]) {
    add('wood', rbox(1.8, 1.7, 0.14, 0.04), trim, sx * 2.35, WALK_H + 1.3, 0.04);
    add('glass', new THREE.PlaneGeometry(1.55, 1.46), '#ffffff', sx * 2.35, WALK_H + 1.3, 0.12, { uv: 'keep' });
  }
  // lanterns either side of the door
  for (const sx of [-1, 1]) {
    add('metal', rbox(0.18, 0.06, 0.18, 0.02), '#2a2420', sx * 1.25, 2.35, 0.25);
    add('glow', new THREE.SphereGeometry(0.11, 10, 8), '#ffffff', sx * 1.25, 2.22, 0.25);
    extras.lights.push([bd.x + sx * 1.25, 2.22, ZF + 0.25 * dir]);
  }
  // swinging doors (dynamic)
  extras.doors = { x: bd.x, y: WALK_H + 1.0, z: ZF + 0.22 * dir, w: 1.5 };
}

// ---------------------------------------------------------------------------------------------
// water tower, wind pump, props, cacti, mesas
function waterTower(b, atlas, x, z) {
  const legH = 7.8, s = 1.55;
  for (const [lx, lz] of [[-s, -s], [s, -s], [s, s], [-s, s]]) {
    b.add('wood', cyl(0.16, 0.22, legH, 8), '#8a5a3a', { p: [x + lx * 0.92, legH / 2, z + lz * 0.92], r: [-lz * 0.03, 0, lx * 0.03], vert: true });
  }
  for (const y of [2.4, 5.0]) {
    for (const [ax, az, ry] of [[0, -s, 0], [0, s, 0], [-s, 0, Math.PI / 2], [s, 0, Math.PI / 2]]) {
      b.add('wood', new THREE.BoxGeometry(2 * s * 1.1, 0.12, 0.1), '#7a4a2e', { p: [x + ax * 0.94, y, z + az * 0.94], r: [0, ry, 0.62] });
      b.add('wood', new THREE.BoxGeometry(2 * s * 1.1, 0.12, 0.1), '#7a4a2e', { p: [x + ax * 0.94, y, z + az * 0.94], r: [0, ry, -0.62] });
    }
  }
  b.add('wood', rbox(4.4, 0.24, 4.4, 0.06), '#6a4028', { p: [x, legH, z] });
  const tank = new THREE.CylinderGeometry(2.05, 2.1, 3.3, 24, 1, false);
  b.add('wood', tank, '#c98d58', { p: [x, legH + 1.75, z], uv: 'keep', uvS: [8, 1.6], vert: true });
  for (const y of [0.5, 1.6, 2.8]) b.add('metal', new THREE.TorusGeometry(2.1, 0.05, 6, 32).rotateX(Math.PI / 2), '#3a3230', { p: [x, legH + 0.12 + y, z] });
  b.add('plain', new THREE.ConeGeometry(2.4, 1.5, 24, 1), '#b5482e', { p: [x, legH + 4.15, z] });
  b.add('plain', new THREE.SphereGeometry(0.16, 10, 8), '#ffd36a', { p: [x, legH + 4.95, z] });
  const sc = atlas.cells.town;
  b.add('wood', rbox(3.0, 3.0 / sc.aspect + 0.12, 0.08, 0.03), '#5a3418', { p: [x, legH + 1.8, z + 2.12] });
  b.add('sign', new THREE.PlaneGeometry(2.86, 2.86 / sc.aspect), '#ffffff', { p: [x, legH + 1.8, z + 2.17], cell: sc.cell, jitter: 0 });
  // ladder
  for (const sx of [-0.25, 0.25]) b.add('wood', new THREE.BoxGeometry(0.06, 8.05, 0.06), '#5a3a26', { p: [x + sx, 3.95, z + 1.0 + 3.95 * 0.158], r: [0.157, 0, 0] });
  for (let y = 0.4; y < legH - 0.1; y += 0.45) b.add('wood', new THREE.BoxGeometry(0.5, 0.04, 0.05), '#5a3a26', { p: [x, y, z + 1.0 + y * 0.158] });
}

function windPump(b, x, z) {
  const H = 9.5;
  for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const bx = lx * 1.1, bz = lz * 1.1;
    const len = Math.hypot(H, 0.9 * 1.41);
    b.add('metal', cyl(0.05, 0.07, len, 6), '#6e6a66', { p: [x + bx * 0.6, H / 2, z + bz * 0.6], r: [-lz * 0.095, 0, lx * 0.095] });
  }
  for (const y of [2, 4.2, 6.4, 8.2]) {
    const k = 1.1 - (y / H) * 0.9;
    for (const ry of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      const ox = Math.sin(ry) * k, oz = Math.cos(ry) * k;
      b.add('metal', new THREE.BoxGeometry(2 * k, 0.05, 0.05), '#6e6a66', { p: [x + ox, y, z + oz], r: [0, ry, 0] });
    }
  }
  // tail vane
  b.add('wood', rbox(1.8, 0.7, 0.05, 0.02), '#e8603c', { p: [x, H + 0.1, z - 1.3], r: [0, Math.PI / 2, 0] });
  b.add('metal', cyl(0.04, 0.04, 1.4, 6), '#55504c', { p: [x, H + 0.1, z - 0.6], r: [Math.PI / 2, 0, 0] });
  // rotor (separate mesh, faces +z)
  const rb = new Batch(5);
  const nb = 16;
  for (let i = 0; i < nb; i++) {
    const a = (i / nb) * TAU;
    rb.add('wood', new THREE.BoxGeometry(0.34, 1.45, 0.03), i % 2 ? '#f2efe6' : '#e04a3a', { p: [Math.sin(a) * 1.05, Math.cos(a) * 1.05, 0], r: [0, 0.35, -a], order: 'ZYX' });
  }
  rb.add('metal', new THREE.TorusGeometry(1.75, 0.04, 6, 32), '#55504c', {});
  rb.add('metal', new THREE.TorusGeometry(0.4, 0.04, 6, 20), '#55504c', {});
  rb.add('metal', cyl(0.14, 0.14, 0.3, 10).rotateX(Math.PI / 2), '#3a3634', {});
  return { rb, pos: [x, H + 0.1, z + 0.35] };
}

function barrel(b, x, y, z, s = 1, color = '#9a5f34') {
  const pts = [];
  for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector2(0.3 + Math.sin(t * Math.PI) * 0.06, t * 0.9)); }
  b.add('wood', new THREE.LatheGeometry(pts, 14), color, { p: [x, y, z], s: [s, s, s], uv: 'keep', uvS: [3, 0.6], vert: true });
  b.add('plain', new THREE.CircleGeometry(0.3, 14).rotateX(-Math.PI / 2), shade(color, -0.25), { p: [x, y + 0.9 * s, z], s: [s, s, s] });
  for (const t of [0.15, 0.75]) b.add('metal', new THREE.TorusGeometry(0.33, 0.02, 5, 18).rotateX(Math.PI / 2), '#3a3634', { p: [x, y + t * 0.9 * s, z], s: [s, s, s] });
}

function crate(b, x, y, z, s, ry) {
  b.add('wood', rbox(0.8 * s, 0.8 * s, 0.8 * s, 0.04), '#c08a50', { p: [x, y + 0.4 * s, z], r: [0, ry, 0], vert: true });
  for (const sy of [-1, 1]) b.add('wood', rbox(0.84 * s, 0.1 * s, 0.84 * s, 0.02), '#8a5a30', { p: [x, y + 0.4 * s + sy * 0.36 * s, z], r: [0, ry, 0] });
}

function ribbedCapsule(r, len, ribs = 8) {
  const g = new THREE.CapsuleGeometry(r, len, 4, ribs * 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 0.87 + 0.13 * (Math.cos(a * ribs) * 0.5 + 0.5);
    p.setX(i, x * k); p.setZ(i, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function saguaro(b, r, x, z, h) {
  const R = 0.3 + h * 0.03, G = ['#3f9a4a', '#4aa852', '#368a40'][Math.floor(r() * 3)];
  b.add('cactus', ribbedCapsule(R, h - 2 * R), G, { p: [x, h / 2, z], grad: [0, h, 0.25] });
  const na = 1 + Math.floor(r() * 2.4);
  for (let k = 0; k < na; k++) {
    const a = (k / na) * TAU + r() * 1.2, ay = h * (0.35 + r() * 0.25), out = 0.55 + r() * 0.25, up = 0.8 + r() * h * 0.25;
    const ar = R * 0.72, ca = Math.cos(a), sa = Math.sin(a);
    b.add('cactus', ribbedCapsule(ar, out).rotateZ(Math.PI / 2), G, { p: [x + ca * (R + out / 2 - 0.05), ay, z + sa * (R + out / 2 - 0.05)], r: [0, -a, 0] });
    b.add('cactus', ribbedCapsule(ar, up), G, { p: [x + ca * (R + out), ay + up / 2, z + sa * (R + out)], grad: [0, h, 0.25] });
  }
  if (r() < 0.6) for (let k = 0; k < 3; k++) b.add('plain', new THREE.SphereGeometry(0.09, 8, 6), k % 2 ? '#ff7eb6' : '#fff1a8', { p: [x + (r() - 0.5) * 0.3, h - 0.02, z + (r() - 0.5) * 0.3] });
}

function pricklyPear(b, r, x, z) {
  const G = '#5cae56';
  const pads = [[0, 0.42, 0, 0], [0.32, 0.86, 0.05, -0.5], [-0.3, 0.8, -0.04, 0.45], [0.1, 1.22, 0.02, 0.15]];
  for (const [px, py, pz, rz] of pads) {
    b.add('cactus', new THREE.SphereGeometry(1, 12, 8), G, { p: [x + px, py, z + pz], s: [0.33, 0.42, 0.1], r: [0, r() * 0.8, rz] });
    if (r() < 0.6) b.add('plain', new THREE.SphereGeometry(0.07, 6, 5), '#e2385e', { p: [x + px + 0.2 * Math.sin(-rz), py + 0.4, z + pz] });
  }
}

function mesa(b, r, cx, cz, rad, h) {
  const N = 11;
  const outline = [];
  for (let i = 0; i < N; i++) { const a = (i / N) * TAU; const k = 0.72 + r() * 0.42; outline.push([Math.cos(a) * rad * k, Math.sin(a) * rad * k * (0.55 + r() * 0.25)]); }
  const layers = [[0, 0.42, 1.0, '#b65838'], [0.42, 0.82, 0.88, '#d0703f'], [0.82, 1.0, 0.8, '#e08a4e']];
  for (const [y0, y1, sc, col] of layers) {
    const sh = new THREE.Shape(outline.map(([px, pz]) => new THREE.Vector2(px * sc, pz * sc)));
    const geo = new THREE.ExtrudeGeometry(sh, { depth: (y1 - y0) * h, bevelEnabled: true, bevelThickness: h * 0.06, bevelSize: rad * 0.07, bevelSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    b.add('rock', geo, col, { p: [cx, y0 * h - h * 0.02, cz], grad: [y0 * h, y1 * h, 0.25], jitter: 0.03 });
  }
}

// ---------------------------------------------------------------------------------------------
export function buildTown(scene, { particles = 1 } = {}) {
  const atlas = signAtlas();
  const planks = plankTexture();
  const winTex = windowTexture();
  const mats = {
    wood: new THREE.MeshStandardMaterial({ vertexColors: true, map: planks, roughness: 0.8 }),
    plain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }),
    metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.65 }),
    glass: new THREE.MeshStandardMaterial({ map: winTex, emissiveMap: winTex, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.18 }),
    sign: new THREE.MeshStandardMaterial({ map: atlas.tex, roughness: 0.66 }),
    glow: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffb54a, emissiveIntensity: 4.0 }),
    rock: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }),
    cactus: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }),
  };
  const b = new Batch(7);
  const r = rng(4242);
  const extras = { lights: [], poles: [], doors: null };
  for (const bd of NORTH) building(b, bd, ZF, 1, atlas, extras);
  for (const bd of SOUTH) building(b, bd, ZS, -1, atlas, { lights: [], poles: [], doors: null });
  // boardwalks + steps
  for (const [z0, dir, x0, x1] of [[ZF, 1, -22.6, 22.8], [ZS, -1, -19, 17.5]]) {
    const L = x1 - x0, cx = (x0 + x1) / 2, cz = z0 + dir * WALK / 2;
    b.add('wood', rbox(L, WALK_H, WALK, 0.05), '#b88a5c', { p: [cx, WALK_H / 2, cz], vert: true, tile: 1.4 });
    b.add('wood', rbox(L + 0.1, 0.12, 0.14, 0.03), '#7a5232', { p: [cx, WALK_H - 0.05, z0 + dir * (WALK - 0.02)] });
  }
  for (const sx of [0, -7.0, 6.9, -14.1, 14.2]) b.add('wood', rbox(1.8, 0.15, 0.45, 0.04), '#a87a4c', { p: [sx, 0.075, ZF + WALK + 0.2], vert: true });
  // hitching rails, water trough, barrels, crates, bench
  for (const hx of [-4.4, 4.6]) {
    for (const sx of [-1, 1]) b.add('wood', rbox(0.13, 1.0, 0.13, 0.03), '#7a5232', { p: [hx + sx * 0.95, 0.5, ZF + WALK + 1.15], vert: true });
    b.add('wood', rbox(2.2, 0.11, 0.11, 0.03), '#8a6040', { p: [hx, 0.92, ZF + WALK + 1.15] });
  }
  b.add('wood', rbox(1.7, 0.5, 0.62, 0.05), '#8a6040', { p: [-4.4, 0.25, ZF + WALK + 1.8] });
  b.add('plain', new THREE.PlaneGeometry(1.5, 0.45).rotateX(-Math.PI / 2), '#3a8ab8', { p: [-4.4, 0.46, ZF + WALK + 1.8], jitter: 0 });
  barrel(b, -9.6, WALK_H, ZF + 1.0, 1); barrel(b, -9.0, WALK_H, ZF + 1.3, 0.95, '#a86a3a'); barrel(b, 9.6, WALK_H, ZF + 0.9, 1);
  barrel(b, 3.0, WALK_H, ZF + 1.45, 0.9, '#8c5530');
  barrel(b, -10.7, 0, ZF + WALK + 0.5, 1.05); barrel(b, 10.6, 0, ZF + WALK + 0.6, 1);
  crate(b, 10.2, WALK_H, ZF + 1.0, 1, 0.2); crate(b, 10.35, WALK_H + 0.8, ZF + 1.05, 0.75, -0.3); crate(b, -16.0, WALK_H, ZF + 1.1, 0.9, 0.5);
  crate(b, -11.6, 0, ZF + WALK + 0.9, 0.95, 0.15);
  b.add('wood', rbox(1.6, 0.08, 0.42, 0.03), '#8a5a30', { p: [12.6, WALK_H + 0.48, ZF + 0.55] });
  for (const sx of [-0.65, 0.65]) b.add('wood', rbox(0.08, 0.46, 0.36, 0.02), '#6a4024', { p: [12.6 + sx, WALK_H + 0.23, ZF + 0.55] });
  // barber pole
  for (const p of extras.poles) {
    b.add('plain', cyl(0.1, 0.1, 1.1, 12), '#ffffff', { p: [p[0], p[1], p[2]] });
    for (let k = 0; k < 4; k++) b.add('plain', new THREE.TorusGeometry(0.105, 0.03, 5, 14).rotateX(Math.PI / 2 - 0.5), k % 2 ? '#2b4fa8' : '#e2384e', { p: [p[0], p[1] - 0.38 + k * 0.26, p[2]] });
    b.add('metal', new THREE.SphereGeometry(0.13, 10, 8), '#ffd36a', { p: [p[0], p[1] + 0.63, p[2]] });
  }
  // street lantern posts along the north boardwalk edge
  for (const lx of [-10.4, 10.4, -17.4, 17.4]) {
    b.add('wood', rbox(0.16, 3.1, 0.16, 0.04), '#4a3424', { p: [lx, 1.55, ZF + WALK + 0.15], vert: true });
    b.add('wood', rbox(0.6, 0.1, 0.1, 0.03), '#4a3424', { p: [lx, 3.0, ZF + WALK + 0.15], r: [0, Math.PI / 2, 0] });
    b.add('metal', rbox(0.26, 0.07, 0.26, 0.02), '#2a2420', { p: [lx, 2.83, ZF + WALK + 0.42] });
    b.add('glow', new THREE.SphereGeometry(0.13, 10, 8), '#ffffff', { p: [lx, 2.68, ZF + WALK + 0.42] });
    extras.lights.push([lx, 2.68, ZF + WALK + 0.42]);
  }
  // water tower + wind pump
  waterTower(b, atlas, 11.5, -15.5);
  const wp = windPump(b, -12.5, -14.8);
  // town sign at the west entrance
  b.add('wood', rbox(0.16, 2.6, 0.16, 0.04), '#5a3a26', { p: [-27, 1.3, 3.5], vert: true });
  b.add('wood', rbox(2.4, 0.62, 0.1, 0.04), '#5a3418', { p: [-27, 2.15, 3.62], r: [0, Math.PI / 2 - 0.4, 0.05] });
  b.add('sign', new THREE.PlaneGeometry(2.28, 2.28 / atlas.cells.town.aspect), '#ffffff', { p: [-26.94, 2.15, 3.62], r: [0, Math.PI / 2 - 0.4, 0.05], cell: atlas.cells.town.cell, jitter: 0 });
  b.add('wood', rbox(1.9, 0.42, 0.1, 0.04), '#5a3418', { p: [-27, 1.55, 3.62], r: [0, Math.PI / 2 - 0.4, -0.04] });
  b.add('sign', new THREE.PlaneGeometry(1.8, 1.8 / atlas.cells.welcome.aspect), '#ffffff', { p: [-26.94, 1.55, 3.62], r: [0, Math.PI / 2 - 0.4, -0.04], cell: atlas.cells.welcome.cell, jitter: 0 });
  // cacti, scrub, boulders
  const spots = [[-25, -3], [-29, 9], [26, -2], [29, 12], [-34, -14], [33, -16], [-21, 22], [22, 24], [-40, 30], [41, 28], [0, -24], [-6, -26], [16, -27], [-26, -22], [27, -24], [-46, 4], [47, 6]];
  for (const [x, z] of spots) saguaro(b, r, x + (r() - 0.5) * 2, z + (r() - 0.5) * 2, 3.2 + r() * 2.6);
  for (const [x, z] of [[-24.5, -5.6], [25.5, -4.6], [-23, 8], [24, 10], [-12.8, -4.0], [13.2, -4.2]]) pricklyPear(b, r, x, z);
  for (let i = 0; i < 46; i++) {
    const a = r() * TAU, d = 26 + r() * 50;
    const x = Math.cos(a) * d, z = Math.sin(a) * d * 0.8;
    if (z > ZF - 9 && z < ZS + 9 && Math.abs(x) < 26) continue;
    const s = 0.4 + r() * 0.6;
    b.add('rock', new THREE.IcosahedronGeometry(1, 0), r() < 0.5 ? '#8a9a5a' : '#a3a86a', { p: [x, s * 0.35, z], s: [s * 1.3, s * 0.7, s * 1.1], r: [0, r() * TAU, 0], jitter: 0.1 });
  }
  for (let i = 0; i < 22; i++) {
    const a = r() * TAU, d = 28 + r() * 60;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (z > ZF - 9 && z < ZS + 9 && Math.abs(x) < 28) continue;
    const s = 0.5 + r() * 1.4;
    b.add('rock', new THREE.DodecahedronGeometry(1, 0), r() < 0.5 ? '#c0703f' : '#a85a34', { p: [x, s * 0.4, z], s: [s * 1.2, s * 0.85, s], r: [r(), r() * TAU, r()], jitter: 0.08 });
  }
  // mesas + buttes on the horizon
  const ms = [[-70, -120, 34, 26], [10, -150, 46, 34], [90, -130, 38, 22], [-150, -60, 40, 30], [160, -40, 36, 26], [-120, 110, 40, 24], [100, 140, 46, 30], [-20, 170, 36, 22], [170, 70, 30, 20]];
  for (const [x, z, rad, h] of ms) mesa(b, r, x, z, rad, h);
  for (const [x, z, h] of [[-38, -95, 30], [52, -98, 24], [-96, -98, 20], [130, -95, 28]]) {
    const geo = new THREE.CylinderGeometry(3.5, 6.5, h, 7, 3);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 0.85 + Math.sin(p.getY(i) * 0.5 + i) * 0.12; p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
    b.add('rock', geo, '#c8683e', { p: [x, h / 2 - 1, z], grad: [0, h, 0.3], jitter: 0.05 });
    b.add('rock', new THREE.CylinderGeometry(4.2, 3.6, 2.2, 7, 1), '#e2925a', { p: [x, h - 0.6, z], jitter: 0.03 });
  }
  const meshes = b.build(scene, mats, { wood: { cast: false }, cactus: { cast: false }, rock: { receive: false }, glow: { receive: false }, sign: {}, glass: {} });
  // wind pump rotor
  const rotorMeshes = wp.rb.build(new THREE.Group(), { wood: mats.plain, metal: mats.metal });
  const rotor = new THREE.Group();
  for (const k in rotorMeshes) { rotorMeshes[k].receiveShadow = false; rotor.add(rotorMeshes[k]); }
  rotor.position.set(...wp.pos);
  scene.add(rotor);
  // swinging saloon doors
  const doors = new THREE.Group();
  const d = extras.doors;
  doors.position.set(d.x, d.y, d.z);
  const leafGeo = rbox(0.7, 0.92, 0.06, 0.03);
  leafGeo.translate(0.35, 0, 0);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0xf4d9a8, map: planks, roughness: 0.75 });
  const leaves = [];
  for (const sx of [-1, 1]) {
    const pv = new THREE.Group();
    pv.position.set(sx * 0.73, 0.05, 0);
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.scale.x = -sx;
    pv.add(leaf);
    doors.add(pv);
    leaves.push(pv);
  }
  scene.add(doors);
  return { meshes, mats, rotor, doors: { group: doors, leaves, ang: 0, vel: 0 }, lights: extras.lights, atlas };
}
