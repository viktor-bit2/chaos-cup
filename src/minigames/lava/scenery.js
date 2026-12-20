// Lava steigt scenery: glowing lava sea, crater wall (columnar basalt with magma cracks), central rock
// spire, lavafalls pouring out of wall vents, rising embers, plus the shared "heat glow" shader
// injection (rock surfaces glow orange close to the lava).
import * as THREE from 'three';
import { makeNoise2D, TAU } from '../../engine/util.js';

export const NOISE_GLSL = /* glsl */`
float lh21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float lvn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(lh21(i), lh21(i + vec2(1, 0)), u.x), mix(lh21(i + vec2(0, 1)), lh21(i + vec2(1, 1)), u.x), u.y); }
float lfbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * lvn(p); p = p * 2.03 + vec2(11.7, 5.3); a *= 0.5; } return s; }
`;

// Layered volcanic rock for big surfaces (u = arc length, y = height): wavy strata bands with
// per-band tint, dark seams between bands, rough detail.
const BASALT_GLSL = /* glsl */`
vec3 basaltCol(vec2 uy, float w, vec3 dark, vec3 light) {
  float warp = lfbm(vec2(uy.x * 0.05, uy.y * 0.03)) * 6.0 + lfbm(uy * vec2(0.18, 0.12) + 4.0) * 1.6;
  float sy = (uy.y + warp) / w;
  float bi = floor(sy);
  float f = fract(sy);
  float bh = lh21(vec2(bi, 3.7));
  float seam = smoothstep(0.0, 0.12, f) * smoothstep(1.0, 0.8, f);
  float n = lfbm(uy * vec2(0.45, 0.9) + bh * 7.0);
  float d = lfbm(uy * vec2(1.6, 2.4) + 9.0);
  vec3 c = mix(dark, light, clamp(bh * 0.45 + n * 0.75 - 0.2, 0.0, 1.0));
  c *= 0.62 + 0.55 * d;
  return c * (0.45 + 0.55 * seam);
}
`;

// Inject world position + lava heat glow into a MeshStandard/Physical material.
// u = { uLava: {value}, uTime: {value} }; extra = { vDecl, vMain, fDecl, fColor, fEmissive } GLSL snippets.
// heat: strength of the glow close to the lava (mostly on surfaces facing down).
export function addHeat(mat, u, key, extra = {}, heat = 1) {
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uLava = u.uLava;
    sh.uniforms.uTime = u.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vHW;
${extra.vDecl || ''}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
{ vec4 hw = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  hw = instanceMatrix * hw;
#endif
  vHW = (modelMatrix * hw).xyz; }
${extra.vMain || ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uLava; uniform float uTime; varying vec3 vHW;
${NOISE_GLSL}
${BASALT_GLSL}
${extra.fDecl || ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
${extra.fColor || ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ float hgt = max(0.0, vHW.y - uLava);
  vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  float facing = clamp(-nW.y * 0.7 + 0.35, 0.06, 1.0);
  float flick = 0.88 + 0.12 * sin(uTime * 3.1 + vHW.x * 0.7) * sin(uTime * 2.3 + vHW.z * 0.9);
  totalEmissiveRadiance += vec3(1.0, 0.28, 0.04) * (exp(-hgt * 0.75) * 0.9 + exp(-hgt * 0.16) * 0.1) * facing * flick * ${heat.toFixed(3)};
  ${extra.fEmissive || ''} }`);
  };
  return mat;
}

// ---------------------------------------------------------------------------------------------
// Lava sea: domain-warped flowing noise, dark drifting crust plates with glowing rims and cracks.
// Kept in a range the neutral tonemapper renders as saturated orange (no washed-out white).
const LAVA_VERT = /* glsl */`
uniform float uTime;
varying vec3 vW;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  wp.y += sin(wp.x * 0.35 + uTime * 1.1) * 0.08 + sin(wp.z * 0.42 - uTime * 0.9) * 0.07 + sin((wp.x + wp.z) * 0.9 + uTime * 2.0) * 0.025;
  vW = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const LAVA_FRAG = /* glsl */`
uniform float uTime;
varying vec3 vW;
#include <fog_pars_fragment>
${NOISE_GLSL}
void main() {
  vec2 p = vW.xz * 0.13;
  float t = uTime;
  vec2 q = vec2(lfbm(p + vec2(0.0, t * 0.045)), lfbm(p + vec2(5.2, 1.3) - vec2(t * 0.04, 0.0)));
  float n = lfbm(p * 1.25 + q * 2.1 + vec2(t * 0.018, -t * 0.028));
  float m = lfbm(p * 3.3 - q * 1.4 + vec2(-t * 0.06, t * 0.045));
  float crust = smoothstep(0.47, 0.54, n);
  float rim = smoothstep(0.41, 0.475, n) * (1.0 - smoothstep(0.5, 0.58, n));
  float c = lfbm(p * 4.6 + q * 2.6 + 7.0);
  float crack = (1.0 - smoothstep(0.0, 0.028, abs(c - 0.5))) * crust;
  float pulse = 0.88 + 0.12 * sin(t * 1.6 + n * 11.0);
  vec3 molten = mix(vec3(0.82, 0.075, 0.01), vec3(1.0, 0.27, 0.03), smoothstep(0.3, 0.72, m));
  molten = mix(molten, vec3(1.0, 0.52, 0.13), smoothstep(0.72, 0.92, m) * 0.7);
  vec3 col = molten * 1.12 * pulse;
  vec3 crustCol = mix(vec3(0.055, 0.016, 0.022), vec3(0.17, 0.045, 0.03), m);
  col = mix(col, crustCol, crust);
  col += vec3(1.0, 0.3, 0.04) * rim * 0.5;
  col += vec3(1.0, 0.36, 0.05) * crack * 1.15;
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`;

export function makeLavaSea() {
  const mat = new THREE.ShaderMaterial({
    vertexShader: LAVA_VERT, fragmentShader: LAVA_FRAG, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
  });
  const geo = new THREE.PlaneGeometry(96, 76, 64, 50).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(0, 0, 6);
  m.frustumCulled = false;
  return m;
}

// ---------------------------------------------------------------------------------------------
// Crater wall: the back 3/4 of a rough cylinder, columnar basalt with sparse glowing cracks.
export const WALL_R = 21;
export const WALL_CZ = -3;
export const WALL_A0 = Math.PI * 0.34, WALL_A1 = Math.PI * 1.66; // three.js cylinder angle (0 = +z)

export function wallRadius(noise, theta, y) {
  return WALL_R - (noise(theta * 3.2, y * 0.07) - 0.5) * 5 - (noise(theta * 9 + 4, y * 0.21) - 0.5) * 1.6;
}

export function makeCraterWall(seed, u, yMin, yMax) {
  const noise = makeNoise2D(seed);
  const H = yMax - yMin;
  const geo = new THREE.CylinderGeometry(WALL_R, WALL_R, H, 96, Math.round(H / 2.2), true, WALL_A0, WALL_A1 - WALL_A0);
  geo.translate(0, yMin + H / 2, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const th = Math.atan2(x, z);
    const r = wallRadius(noise, th, y);
    pos.setXYZ(i, Math.sin(th) * r, y + (noise(th * 5 + 9, y * 0.1) - 0.5) * 1.2, Math.cos(th) * r + WALL_CZ);
  }
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.BackSide });
  addHeat(mat, u, 'lavaWall', {
    fColor: `{ vec2 uy = vec2(atan(vHW.x, vHW.z - ${WALL_CZ.toFixed(1)}) * ${WALL_R.toFixed(1)}, vHW.y);
      vec3 c = basaltCol(uy, 3.2, vec3(0.06, 0.035, 0.05), vec3(0.24, 0.13, 0.14));
      float hi = smoothstep(16.0, 60.0, vHW.y - uLava);
      diffuseColor.rgb = c * (1.0 - hi * 0.4); }`,
    fEmissive: `{ float c = lfbm(vHW.xy * vec2(0.2, 0.1) + vec2(vHW.z * 0.03, 7.0));
      float crack = (1.0 - smoothstep(0.0, 0.01, abs(c - 0.5))) * smoothstep(0.6, 0.78, lfbm(vHW.xy * 0.045 + 2.0));
      totalEmissiveRadiance += vec3(1.0, 0.28, 0.04) * crack * (0.75 + 0.25 * sin(uTime * 1.3 + vHW.y * 0.4)); }`,
  }, 0.8);
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  m.frustumCulled = false;
  return { mesh: m, noise };
}

// ---------------------------------------------------------------------------------------------
// Central rock spire behind the course (only the front 2/3 is built: the back is never seen).
export function makeSpire(seed, u, cz, yMin, yMax) {
  const noise = makeNoise2D(seed);
  const H = yMax - yMin;
  const a0 = -Math.PI * 0.7, a1 = Math.PI * 0.7;
  const geo = new THREE.CylinderGeometry(1, 1, H, 30, Math.round(H / 1.4), true, a0, a1 - a0);
  geo.translate(0, yMin + H / 2, 0);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const th = Math.atan2(x, z);
    const r = 2.35 + (noise(th * 1.6, y * 0.06) - 0.5) * 1.5 + (noise(th * 5 + 3, y * 0.22) - 0.5) * 0.6 + (noise(th * 11 + 7, y * 0.6) - 0.5) * 0.22;
    pos.setXYZ(i, Math.sin(th) * r, y, Math.cos(th) * r + cz);
  }
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  addHeat(mat, u, 'lavaSpire', {
    fColor: `{ vec2 uy = vec2(atan(vHW.x, vHW.z - ${cz.toFixed(2)}) * 2.4, vHW.y);
      diffuseColor.rgb = basaltCol(uy, 1.7, vec3(0.055, 0.035, 0.05), vec3(0.22, 0.13, 0.14)); }`,
    fEmissive: `{ float c = lfbm(vec2(atan(vHW.x, vHW.z - ${cz.toFixed(2)}) * 1.3, vHW.y * 0.11) + 3.0);
      float vein = (1.0 - smoothstep(0.0, 0.011, abs(c - 0.5))) * smoothstep(0.58, 0.74, lfbm(vec2(vHW.x * 0.2, vHW.y * 0.05) + 9.0));
      totalEmissiveRadiance += vec3(1.0, 0.3, 0.05) * vein * (0.8 + 0.3 * sin(uTime * 1.7 + vHW.y * 0.3)); }`,
  }, 0.9);
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  m.frustumCulled = false;
  return m;
}

// ---------------------------------------------------------------------------------------------
// Lavafalls: glowing streams pouring out of vents in the crater wall at different heights
// (one merged mesh with a flowing shader; the vent end glows hottest).
const FALL_VERT = /* glsl */`
attribute float aTop;
varying vec2 vUv; varying vec3 vW; varying float vTop;
#include <fog_pars_vertex>
void main() {
  vUv = uv; vTop = aTop;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vW = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FALL_FRAG = /* glsl */`
uniform float uTime; uniform float uLava;
varying vec2 vUv; varying vec3 vW; varying float vTop;
#include <fog_pars_fragment>
${NOISE_GLSL}
void main() {
  float u = vUv.x;
  float d = vTop - vW.y;                       // distance below the vent
  float wid = mix(0.62, 1.0, smoothstep(0.0, 6.0, d));
  float x = abs(u - 0.5) * 2.0 / wid;
  x += (lfbm(vec2(u * 2.0 + 3.0, vW.y * 0.16 + uTime * 1.3)) - 0.5) * 0.55;
  float flow = lfbm(vec2(u * 3.0, vW.y * 0.2 + uTime * 1.7));
  float edge = (1.0 - smoothstep(0.5, 0.95, x)) * smoothstep(0.0, 0.22, vUv.y + (flow - 0.5) * 0.1);
  float streak = lfbm(vec2(u * 8.0, vW.y * 0.05 + uTime * 0.9));
  vec3 col = mix(vec3(0.75, 0.07, 0.01), vec3(1.0, 0.3, 0.035), smoothstep(0.3, 0.75, flow)) * (0.7 + 0.45 * streak);
  float core = 1.0 - smoothstep(0.0, 0.4, x);
  col += vec3(0.25, 0.09, 0.015) * core;
  float crust = smoothstep(0.62, 0.76, lfbm(vec2(u * 4.0, vW.y * 0.32 + uTime * 1.7) + 4.0));
  col = mix(col, vec3(0.16, 0.035, 0.025), crust * 0.75 * (1.0 - core * 0.5));
  col *= 1.0 + 0.6 * exp(-d * 0.5);
  if (edge < 0.04 || vW.y < uLava - 0.4 || d < -0.2) discard;
  gl_FragColor = vec4(col * (0.35 + 0.65 * edge), 1.0);
  #include <fog_fragment>
}`;

// returns { mesh, vents: [{x, y, z, a}] }
export function makeLavafalls(rand, noise, u, yMin, yMax, count = 7) {
  const parts = [], tops = [], vents = [];
  for (let k = 0; k < count; k++) {
    // spread across the back wall, alternating sides, vents spread over the whole climb
    const side = k % 2 ? 1 : -1;
    const th = Math.PI + side * (0.1 + rand() * 0.2) * Math.PI;
    const top = yMin + 12 + ((k + rand() * 0.8) / count) * (yMax - yMin - 30);
    const w = 1.6 + rand() * 1.2;
    const yb = Math.max(yMin, top - 24 - rand() * 14);   // the stream disappears into the wall lower down
    const H = top - yb;
    const g = new THREE.PlaneGeometry(1, 1, 4, Math.max(2, Math.round(H / 1.5)));
    const pos = g.attributes.position;
    const aTop = new Float32Array(pos.count).fill(top);
    for (let i = 0; i < pos.count; i++) {
      const fx = pos.getX(i), fy = pos.getY(i);
      const y = yb + (fy + 0.5) * H;
      const d = top - y;
      // meandering stream, narrow at the vent, varying width further down
      const wv = w * (0.7 + 0.6 * noise(k * 3.1 + 2, y * 0.07)) * Math.min(1, 0.4 + d * 0.15);
      const mid = th + (Math.sin(y * 0.08 + k * 2.3) * 0.8 + (noise(k * 1.7 + 5, y * 0.045) - 0.5) * 2.4) / WALL_R;
      const a = mid + (fx * wv) / WALL_R;
      const r = wallRadius(noise, a, y) - 0.5 + (y > top - 1.5 ? (y - top + 1.5) * 0.33 : 0);
      pos.setXYZ(i, Math.sin(a) * r, y, Math.cos(a) * r + WALL_CZ);
    }
    g.setAttribute('aTop', new THREE.BufferAttribute(aTop, 1));
    parts.push(g); tops.push(top);
    const r0 = wallRadius(noise, th, top) - 0.6;
    vents.push({ x: Math.sin(th) * r0, y: top, z: Math.cos(th) * r0 + WALL_CZ, a: th });
  }
  const geo = mergeSimple(parts);
  const mat = new THREE.ShaderMaterial({
    vertexShader: FALL_VERT, fragmentShader: FALL_FRAG, fog: true, side: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uLava: { value: 0 } }]),
  });
  mat.uniforms.uTime = u.uTime; mat.uniforms.uLava = u.uLava;
  const m = new THREE.Mesh(geo, mat);
  m.frustumCulled = false;
  return { mesh: m, vents };
}

function mergeSimple(geos) {
  let nv = 0, ni = 0;
  for (const g of geos) { nv += g.attributes.position.count; ni += g.index.count; }
  const P = new Float32Array(nv * 3), U = new Float32Array(nv * 2), T = new Float32Array(nv), I = new Uint32Array(ni);
  let ov = 0, oi = 0;
  for (const g of geos) {
    P.set(g.attributes.position.array, ov * 3); U.set(g.attributes.uv.array, ov * 2);
    if (g.attributes.aTop) T.set(g.attributes.aTop.array, ov);
    const idx = g.index.array;
    for (let k = 0; k < idx.length; k++) I[oi + k] = idx[k] + ov;
    ov += g.attributes.position.count; oi += idx.length;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setAttribute('aTop', new THREE.BufferAttribute(T, 1));
  out.setIndex(new THREE.BufferAttribute(I, 1));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Embers: additive points rising from the lava and fading out (wrap around in the shader).
const EMBER_VERT = /* glsl */`
uniform float uTime; uniform float uLava; uniform float uSize;
attribute float aSeed;
varying float vA; varying float vHot;
void main() {
  vec3 p = position;
  float span = 30.0;
  float rise = mod(p.y + uTime * (1.3 + aSeed * 1.9), span);
  p.y = uLava + rise;
  p.x += sin(uTime * (0.6 + aSeed) + aSeed * 40.0) * 0.9 + sin(rise * 0.35 + aSeed * 9.0) * 0.6;
  p.z += cos(uTime * (0.5 + aSeed * 0.7) + aSeed * 23.0) * 0.7;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float life = rise / span;
  vA = smoothstep(0.0, 0.04, life) * (1.0 - smoothstep(0.3, 1.0, life)) * (0.6 + 0.4 * sin(uTime * 9.0 + aSeed * 70.0));
  vHot = 1.0 - life;
  gl_PointSize = uSize * (0.6 + aSeed * 0.8) * (24.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;
const EMBER_FRAG = /* glsl */`
varying float vA; varying float vHot;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.0, length(c)) * vA;
  if (a < 0.01) discard;
  vec3 col = mix(vec3(1.0, 0.25, 0.04), vec3(1.0, 0.7, 0.3), vHot);
  gl_FragColor = vec4(col * a * 2.6, a);
}`;

export function makeEmbers(rand, count, u, pixelRatio) {
  const g = new THREE.BufferGeometry();
  const P = new Float32Array(count * 3), S = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    P[i * 3] = (rand() - 0.5) * 32; P[i * 3 + 1] = rand() * 30; P[i * 3 + 2] = -10 + rand() * 20;
    S[i] = rand();
  }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(S, 1));
  const mat = new THREE.ShaderMaterial({
    vertexShader: EMBER_VERT, fragmentShader: EMBER_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: u.uTime, uLava: u.uLava, uSize: { value: 3.2 * pixelRatio } },
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 20;
  return pts;
}

export { TAU };
