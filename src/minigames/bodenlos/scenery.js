// Bodenlos scenery: sea of clouds far below, drifting cloud puffs, floating candy islands, glitter.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { canvasTexture } from '../../engine/materials.js';
import { TAU } from '../../engine/util.js';

const NOISE = /* glsl */`
float bh21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float bvn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(bh21(i), bh21(i + vec2(1, 0)), u.x), mix(bh21(i + vec2(0, 1)), bh21(i + vec2(1, 1)), u.x), u.y); }
float bfbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * bvn(p); p = p * 2.07 + vec2(17.3, 9.1); a *= 0.5; } return s; }
// band-limited fbm: octaves finer than the pixel footprint w fade to their mean (no aliasing streaks at grazing angles)
float bfbmF(vec2 p, float w) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { float k = 1.0 - smoothstep(0.25, 0.6, w); s += a * mix(0.5, bvn(p), k); p = p * 2.07 + vec2(17.3, 9.1); w *= 2.07; a *= 0.5; } return s; }
`;

// ---------------------------------------------------------------------------------------------
// Sea of clouds: one big plane with a domain-warped fbm, lit from the sun side.
const SEA_VERT = /* glsl */`
varying vec3 vW;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SEA_FRAG = /* glsl */`
uniform float time; uniform vec3 cLit; uniform vec3 cMid; uniform vec3 cShadow; uniform vec3 cGap; uniform vec2 sunXZ;
varying vec3 vW;
#include <fog_pars_fragment>
${NOISE}
void main() {
  vec2 p = vW.xz * 0.022 + vec2(time * 0.006, time * 0.0025);
  vec2 fw = fwidth(p);
  float w = max(fw.x, fw.y);
  vec2 q = vec2(bfbmF(p + vec2(1.7, 4.2), w), bfbmF(p + vec2(8.3, 2.8), w));
  float n = bfbmF(p * 1.3 + q * 1.6, w * 2.2);
  float n2 = bfbmF((p + sunXZ * 0.035) * 1.3 + q * 1.6, w * 2.2);
  float puff = smoothstep(0.36, 0.62, n);
  float lit = clamp((n - n2) * 6.0 + 0.55, 0.0, 1.0);
  vec3 top = mix(cShadow, mix(cMid, cLit, smoothstep(0.4, 1.0, lit)), smoothstep(0.0, 0.7, lit));
  vec3 col = mix(cGap, top, puff);
  col += cLit * pow(smoothstep(0.55, 0.9, n), 3.0) * 0.25;
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`;

export function makeCloudSea(y, colors, sunDir) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      time: { value: 0 }, cLit: { value: new THREE.Color(colors.lit) }, cMid: { value: new THREE.Color(colors.mid) },
      cShadow: { value: new THREE.Color(colors.shadow) }, cGap: { value: new THREE.Color(colors.gap) },
      sunXZ: { value: new THREE.Vector2(sunDir[0], sunDir[2]).normalize() },
    }]),
  });
  // no depth writes: the big camera-facing cloud puffs must never be cut by the sea plane (hard edges)
  mat.depthWrite = false;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(900, 900, 1, 1).rotateX(-Math.PI / 2), mat);
  m.position.y = y;
  m.frustumCulled = false;
  m.renderOrder = 1000; // after the sky dome (999), which would otherwise paint over it
  return m;
}

// ---------------------------------------------------------------------------------------------
// Drifting cloud puffs (instanced camera-facing quads).
const PUFF_VERT = /* glsl */`
attribute vec3 iPos; attribute float iSize; attribute float iSeed;
uniform float time;
varying vec2 vUv; varying float vSeed;
#include <fog_pars_vertex>
void main() {
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 c = iPos;
  c.x = mod(c.x + time * (0.6 + iSeed * 0.8) + 160.0, 320.0) - 160.0;
  c.y += sin(time * 0.15 + iSeed * 20.0) * 0.6;
  vec3 wp = c + (right * position.x * 1.7 + up * position.y) * iSize;
  vUv = uv; vSeed = iSeed;
  vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const PUFF_FRAG = /* glsl */`
uniform sampler2D map; uniform vec3 cLit; uniform vec3 cShadow;
varying vec2 vUv; varying float vSeed;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vUv);
  vec3 col = mix(cShadow, cLit, smoothstep(0.05, 0.85, vUv.y + (t.r - 0.5) * 0.3));
  gl_FragColor = vec4(col, t.a * 0.92);
  if (gl_FragColor.a < 0.01) discard;
  #include <fog_fragment>
}`;

function puffTexture() {
  return canvasTexture('bodenlosPuff', 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const blobs = [[0.5, 0.58, 0.3], [0.32, 0.62, 0.22], [0.68, 0.63, 0.22], [0.42, 0.45, 0.2], [0.6, 0.44, 0.19], [0.2, 0.7, 0.14], [0.8, 0.7, 0.14]];
    for (const [x, y, r] of blobs) {
      const gr = g.createRadialGradient(x * w, y * h, 0, x * w, y * h, r * w);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    // soften the outer rim radially (no straight edges: they read as streaks when many puffs overlap)
    const fade = g.createRadialGradient(w * 0.5, h * 0.55, w * 0.3, w * 0.5, h * 0.55, w * 0.5);
    fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, 'rgba(0,0,0,1)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = fade; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'source-over';
  }, { mip: true });
}

export function makeCloudPuffs(rand, count, colors) {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const P = new Float32Array(count * 3), S = new Float32Array(count), E = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let a, d;
    do { a = rand() * TAU; d = 28 + rand() * 110; } while (Math.abs(Math.sin(a)) > 0.75 && Math.sin(a) > 0 && d < 60);
    P[i * 3] = Math.cos(a) * d; P[i * 3 + 1] = -22 - rand() * 12; P[i * 3 + 2] = Math.sin(a) * d;
    S[i] = 14 + rand() * 22; E[i] = rand();
  }
  geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(P, 3));
  geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(S, 1));
  geo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(E, 1));
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG, fog: true, transparent: true, depthWrite: false,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      time: { value: 0 }, map: { value: null }, cLit: { value: new THREE.Color(colors.lit) }, cShadow: { value: new THREE.Color(colors.shadow) },
    }]),
  });
  mat.uniforms.map.value = puffTexture();
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}

// ---------------------------------------------------------------------------------------------
// Floating candy islands: cookie/chocolate base, dripping frosting, sprinkles, lollipops, gumdrops.
const _c = new THREE.Color();
function paint(geo, fn) {
  geo.deleteAttribute('uv');
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    fn(pos.getX(i), pos.getY(i), pos.getZ(i), _c);
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
const solid = (hex) => (x, y, z, c) => c.set(hex);

function lathe(points, seg) { return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), seg); }

export function makeIsland(rand, R) {
  const parts = [];
  const frosting = rand.pick(['#ff8fc4', '#9ff0d0', '#fff1a8', '#ffffff', '#c8a6ff']);
  const cookie = new THREE.Color(rand.pick(['#e8a96a', '#d9925a', '#f0b878']));
  const choc = new THREE.Color(rand.pick(['#6f3f2a', '#7d4a30', '#5c3322']));
  // base: a floating cake/rock that tapers to a point
  const base = lathe([[0, -1.55 * R], [0.32 * R, -1.2 * R], [0.62 * R, -0.78 * R], [0.86 * R, -0.42 * R], [0.98 * R, -0.16 * R], [R, 0], [0.001, 0]], 28);
  paint(base, (x, y, z, c) => {
    const k = Math.min(1, Math.max(0, (-y / R - 0.15) / 0.6));
    c.copy(cookie).lerp(choc, k);
    const layer = Math.sin(y / R * 9) * 0.5 + 0.5;    // cake layers
    if (-y / R < 0.55) c.multiplyScalar(0.92 + layer * 0.12);
  });
  parts.push(base);
  // frosting cap with drips
  const cap = lathe([[0.98 * R, -0.15 * R], [1.04 * R, -0.13 * R], [1.06 * R, -0.08 * R], [1.04 * R, 0.0], [0.9 * R, 0.1 * R], [0.55 * R, 0.17 * R], [0.001, 0.2 * R]], 40);
  const cp = cap.attributes.position;
  const drips = 6 + Math.floor(rand() * 5), dph = rand() * TAU;
  for (let i = 0; i < cp.count; i++) {
    const y = cp.getY(i);
    if (y < -0.05 * R) {
      const a = Math.atan2(cp.getZ(i), cp.getX(i));
      const d = Math.pow(Math.max(0, Math.sin(a * drips + dph)), 4);
      cp.setY(i, y - d * 0.32 * R);
    }
  }
  cap.computeVertexNormals();
  paint(cap, solid(frosting));
  parts.push(cap);
  // sprinkles
  const sprinkleColors = ['#ff4f7a', '#ffd23f', '#3fd0ff', '#6cff8a', '#ffffff', '#b66bff'];
  const sprinkle = new THREE.CapsuleGeometry(0.06 * Math.max(1, R / 4), 0.22 * Math.max(1, R / 4), 2, 5);
  const n = Math.round(14 + R * 3);
  for (let i = 0; i < n; i++) {
    const g = sprinkle.clone();
    const a = rand() * TAU, d = Math.sqrt(rand()) * R * 0.85;
    g.rotateZ(Math.PI / 2); g.rotateY(rand() * TAU);
    g.translate(Math.cos(a) * d, 0.2 * R - (d / R) * 0.08 * R + 0.03, Math.sin(a) * d);
    paint(g, solid(sprinkleColors[i % sprinkleColors.length]));
    parts.push(g);
  }
  // lollipops
  const pops = 1 + Math.floor(rand() * 3);
  for (let k = 0; k < pops; k++) {
    const a = rand() * TAU, d = rand() * R * 0.6;
    const hgt = R * (0.7 + rand() * 0.6) + 1.5;
    const stick = new THREE.CylinderGeometry(0.09 * R / 3, 0.09 * R / 3, hgt, 8);
    stick.translate(Math.cos(a) * d, 0.18 * R + hgt / 2, Math.sin(a) * d);
    paint(stick, solid('#fff4e8'));
    parts.push(stick);
    const pr = 0.38 * R + 0.6;
    const disk = new THREE.SphereGeometry(pr, 40, 16);
    disk.scale(1, 1, 0.32);
    const c1 = new THREE.Color(rand.pick(['#ff3f6f', '#ff7a2f', '#8f4fff', '#1fbfff', '#1fd38a']));
    const c2 = new THREE.Color('#fff8f0');
    paint(disk, (x, y, z, c) => {
      const r = Math.hypot(x, y) / pr, ang = Math.atan2(y, x);
      const s = ((ang / TAU) * 3 + r * 2.2) % 1;
      c.copy((s + 1) % 1 < 0.5 ? c1 : c2);
    });
    disk.rotateY(rand() * TAU);
    disk.translate(Math.cos(a) * d, 0.18 * R + hgt + pr * 0.85, Math.sin(a) * d);
    parts.push(disk);
  }
  // gumdrops
  const drops = 2 + Math.floor(rand() * 4);
  for (let k = 0; k < drops; k++) {
    const a = rand() * TAU, d = (0.3 + rand() * 0.6) * R, s = 0.25 * R / 2 + 0.35;
    const g = lathe([[0.001, 0], [s, 0], [s * 0.98, s * 0.4], [s * 0.75, s * 0.95], [s * 0.4, s * 1.25], [0.001, s * 1.35]], 16);
    g.translate(Math.cos(a) * d, 0.17 * R, Math.sin(a) * d);
    paint(g, solid(rand.pick(['#ff5a8a', '#ffb02e', '#56e39f', '#5ab4ff', '#d27bff'])));
    parts.push(g);
  }
  for (const p of parts) { if (p.index === null) throw new Error('non-indexed part'); }
  const merged = mergeGeometries(parts.map((p) => { p.deleteAttribute('uv'); return p; }), false);
  parts.forEach((p) => p.dispose());
  sprinkle.dispose();
  return merged;
}

// ---------------------------------------------------------------------------------------------
// Twinkling glitter around the floors.
const GLITTER_VERT = /* glsl */`
uniform float time; uniform float size;
attribute float seed;
varying float vA;
void main() {
  vec3 p = position;
  p.y += sin(time * 0.3 + seed * 40.0) * 0.6;
  p.x += cos(time * 0.2 + seed * 17.0) * 0.5;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float tw = pow(0.5 + 0.5 * sin(time * (1.5 + seed * 3.0) + seed * 60.0), 6.0);
  gl_PointSize = size * (0.4 + tw * 1.2) * (30.0 / -mv.z);
  vA = tw * smoothstep(3.0, 9.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const GLITTER_FRAG = /* glsl */`
uniform vec3 color;
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float star = max(0.0, 1.0 - abs(c.x) * 9.0 - abs(c.y) * 1.2) + max(0.0, 1.0 - abs(c.y) * 9.0 - abs(c.x) * 1.2);
  float a = (smoothstep(0.5, 0.0, d) * 0.6 + star * 0.8) * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(color * a * 2.5, a);
}`;

export function makeGlitter(rand, count, pixelRatio) {
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(count * 3), S = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = rand() * TAU, d = 3 + Math.sqrt(rand()) * 26;
    P[i * 3] = Math.cos(a) * d; P[i * 3 + 1] = -12 + rand() * 20; P[i * 3 + 2] = Math.sin(a) * d;
    S[i] = rand();
  }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(S, 1));
  const mat = new THREE.ShaderMaterial({
    vertexShader: GLITTER_VERT, fragmentShader: GLITTER_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 }, size: { value: 4.0 * pixelRatio }, color: { value: new THREE.Color('#fff0d8') } },
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 15;
  return pts;
}
