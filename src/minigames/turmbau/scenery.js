// Turmbau scenery: a golden-hour sky world. Sea of clouds far below, cumulus banks, floating islands at
// many heights (the camera rises with the towers, so the backdrop scrolls past), the players' tower
// islands, hot-air balloons, birds and drifting golden motes. Everything is instanced / merged.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { noiseNormalMap } from '../../engine/materials.js';
import { TAU, makeNoise2D, rng } from '../../engine/util.js';

export const SEA_Y = -17;
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------------------------
// Sea of clouds: one big plane, domain-warped band-limited fbm, fake-lit from the sun side.
const NOISE = /* glsl */`
float tbH(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float tbN(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(tbH(i), tbH(i + vec2(1, 0)), u.x), mix(tbH(i + vec2(0, 1)), tbH(i + vec2(1, 1)), u.x), u.y); }
// octaves finer than the pixel footprint fade to their mean: no shimmering streaks at grazing angles
float tbF(vec2 p, float w) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * mix(0.5, tbN(p), 1.0 - smoothstep(0.25, 0.6, w)); p = p * 2.03 + vec2(11.7, 5.3); w *= 2.03; a *= 0.5; } return s; }
`;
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
  vec2 p = vW.xz * 0.026 + vec2(time * 0.007, time * 0.0028);
  vec2 fw = fwidth(p);
  float w = max(fw.x, fw.y);
  vec2 q = vec2(tbF(p + vec2(2.3, 7.1), w), tbF(p + vec2(9.2, 1.4), w));
  float n = tbF(p * 1.25 + q * 1.7, w * 2.1);
  float n2 = tbF((p + sunXZ * 0.04) * 1.25 + q * 1.7, w * 2.1);
  float puff = smoothstep(0.33, 0.6, n);
  float lit = clamp((n - n2) * 6.5 + 0.55, 0.0, 1.0);
  vec3 top = mix(cShadow, mix(cMid, cLit, smoothstep(0.45, 1.0, lit)), smoothstep(0.0, 0.7, lit));
  vec3 col = mix(cGap, top, puff);
  col += cLit * pow(smoothstep(0.5, 0.86, n), 2.0) * 0.22;
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`;

export function makeCloudSea(colors, sunDir) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      time: { value: 0 }, cLit: { value: new THREE.Color(colors.lit) }, cMid: { value: new THREE.Color(colors.mid) },
      cShadow: { value: new THREE.Color(colors.shadow) }, cGap: { value: new THREE.Color(colors.gap) },
      sunXZ: { value: new THREE.Vector2(sunDir[0], sunDir[2]).normalize() },
    }]),
  });
  mat.depthWrite = false;   // cumulus puffs dipping into the sea must not get hard cut lines
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000).rotateX(-Math.PI / 2), mat);
  m.position.y = SEA_Y;
  m.frustumCulled = false;
  m.renderOrder = 1000;     // after the sky dome (999)
  return m;
}

// ---------------------------------------------------------------------------------------------
// Cumulus clouds: merged icosahedron puffs with flattened bottoms, lit by the scene lights.
export function makeCumulus(seed) {
  const r = rng(seed);
  const parts = [];
  for (const [x, y, z, s] of [[0, 0, 0, 1], [0.95, -0.12, 0.2, 0.74], [-0.9, -0.15, -0.1, 0.72], [0.35, 0.44, -0.12, 0.7], [-0.42, 0.32, 0.25, 0.62], [1.55, -0.3, -0.05, 0.46], [-1.5, -0.32, 0.12, 0.44]]) {
    const g = new THREE.IcosahedronGeometry(s, 2); g.translate(x, y, z); parts.push(g);
  }
  const geo = mergeGeometries(parts).scale(1, 0.66, 0.82);
  const pos = geo.attributes.position;
  for (let k = 0; k < pos.count; k++) { const y = pos.getY(k); if (y < -0.18) pos.setY(k, -0.18 + (y + 0.18) * 0.28); }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xfff8ee, roughness: 1, emissive: 0xffc98e, emissiveIntensity: 0.2, envMapIntensity: 0.95 });
  const list = [];
  // cloud floor around and below the islands
  for (let k = 0; k < 30; k++) {
    const a = r() * TAU, d = 9 + r() * 70;
    list.push([Math.cos(a) * d, SEA_Y + 5.5 + r() * 2.5, Math.sin(a) * d - 6, 3.4 + r() * 4]);
  }
  // mid-height clouds behind the towers: the rising camera sees them scroll by
  for (let k = 0; k < 12; k++) {
    const side = k % 2 ? 1 : -1;
    list.push([side * (12 + r() * 34), -2 + k * 3.4 + r() * 2, -30 - r() * 36, 2.6 + r() * 3]);
  }
  // distant cumulus banks
  for (let k = 0; k < 12; k++) {
    const a = Math.PI + (k / 12) * Math.PI + (r() - 0.5) * 0.2, d = 115 + r() * 50;
    list.push([Math.cos(a) * d, -4 + r() * 30, Math.sin(a) * d, 9 + r() * 10]);
  }
  const mesh = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach(([x, y, z, s], k) => {
    _q.setFromAxisAngle(UP, r() * TAU);
    _m4.compose(_p.set(x, y, z), _q, _s.set(s, s * (0.8 + r() * 0.4), s));
    mesh.setMatrixAt(k, _m4);
  });
  const group = new THREE.Group();
  group.add(mesh);
  return group;
}

// ---------------------------------------------------------------------------------------------
// Floating islands: the players' tower islands plus decoration islands at many heights.
const DECOR = [
  // behind the towers, stacked in height so the rising camera passes them
  [-21, -4, -24, 1.2], [23, 1, -27, 1.4], [-28, 7, -34, 1.6], [29, 12, -36, 1.5], [-17, 17, -42, 1.3],
  [18, 22, -44, 1.7], [-33, 27, -50, 1.9], [34, 31, -52, 1.8], [-8, 36, -62, 2.0],
  // far away
  [-62, 4, -82, 2.6], [58, -2, -92, 3.0], [8, 14, -108, 3.4], [-84, 20, -66, 2.3], [84, 25, -72, 2.4],
  // around the arena (seen by the intro orbit)
  [-46, -5, 16, 1.6], [50, -7, 12, 1.7], [6, -6, 46, 2.0], [-30, -3, 34, 1.3], [32, -2, 36, 1.4],
];

export function makeIslands(scene, towers, islandY, flagColors, uTime, seed) {
  const r = rng(seed ^ 0x1234);
  const noise = makeNoise2D(5);
  const n = towers.length;
  // grass cap (profile from the rim bottom to the centre top => outward normals), drippy rim
  const capProf = [[2.18, -0.44], [2.36, -0.4], [2.47, -0.28], [2.45, -0.12], [2.3, -0.02], [1.9, 0.02], [1.0, 0.03], [0, 0.03]];
  const capGeo = new THREE.LatheGeometry(capProf.map(([x, y]) => new THREE.Vector2(x, y)), 56);
  let pos = capGeo.attributes.position;
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
    if (y < -0.3) { const a = Math.atan2(z, x); pos.setY(k, y - Math.max(0, Math.sin(a * 7) * 0.5 + Math.sin(a * 13) * 0.3) * 0.22); }
  }
  capGeo.computeVertexNormals();
  const rockProf = [[0.0, -4.7], [0.3, -4.35], [0.62, -3.8], [1.0, -3.15], [1.42, -2.5], [1.8, -1.85], [2.12, -1.2], [2.3, -0.62], [2.26, -0.25]];
  const rockGeo = new THREE.LatheGeometry(rockProf.map(([x, y]) => new THREE.Vector2(x, y)), 44);
  pos = rockGeo.attributes.position;
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
    const a = Math.atan2(z, x), rr = Math.hypot(x, z);
    if (rr < 1e-3) continue;
    const d = 1 + (noise(Math.cos(a) * 2.2 + 3, y * 0.9 + Math.sin(a) * 2.2) - 0.5) * 0.36 * Math.min(1, -y / 0.8);
    pos.setX(k, x * d); pos.setZ(k, z * d);
  }
  rockGeo.computeVertexNormals();
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x86dc52, roughness: 0.72, envMapIntensity: 0.9 });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xe6a978, roughness: 0.88, normalMap: noiseNormalMap({ scale: 7, strength: 2.6, seed: 21, ridged: true }), normalScale: new THREE.Vector2(0.9, 0.9) });
  rockMat.normalMap.repeat.set(3, 2);
  const isl = towers.map((T) => ({ x: T.x, y: islandY, z: T.z, s: 1, ry: r() * TAU }));
  for (const [x, y, z, s] of DECOR) isl.push({ x, y, z, s, ry: r() * TAU });
  const rockI = new THREE.InstancedMesh(rockGeo, rockMat, isl.length);
  const grassI = new THREE.InstancedMesh(capGeo, grassMat, isl.length);
  isl.forEach((o, k) => {
    _q.setFromAxisAngle(UP, o.ry);
    _m4.compose(_p.set(o.x, o.y, o.z), _q, _s.set(o.s, o.s * (0.9 + r() * 0.25), o.s));
    rockI.setMatrixAt(k, _m4); grassI.setMatrixAt(k, _m4);
  });
  rockI.receiveShadow = true; grassI.receiveShadow = true;
  scene.add(rockI, grassI);

  // bushes, flowers and trees
  const bushParts = [];
  for (const [x, y, z, s] of [[0, 0.32, 0, 0.42], [0.36, 0.24, 0.1, 0.32], [-0.34, 0.22, -0.05, 0.3]]) { const g = new THREE.IcosahedronGeometry(s, 2); g.translate(x, y, z); bushParts.push(g); }
  const bushGeo = mergeGeometries(bushParts);
  const bushes = [], flowers = [], trees = [];
  isl.forEach((o, k) => {
    const tower = k < n;
    const nb = tower ? 3 : 2 + Math.floor(r() * 2);
    for (let b = 0; b < nb; b++) {
      const a = tower ? (b / nb) * TAU + 0.6 + r() * 0.8 : r() * TAU;
      const rad = tower ? 1.95 + r() * 0.25 : (0.8 + r() * 1.2);
      bushes.push({ x: o.x + Math.cos(a) * rad * o.s, y: o.y, z: o.z + Math.sin(a) * rad * o.s, s: (0.75 + r() * 0.5) * o.s, c: r() });
    }
    const nf = tower ? 10 : 5;
    for (let f = 0; f < nf; f++) {
      const a = r() * TAU, rad = tower ? 1.75 + r() * 0.55 : r() * 2;
      flowers.push({ x: o.x + Math.cos(a) * rad * o.s, y: o.y + 0.06, z: o.z + Math.sin(a) * rad * o.s, c: Math.floor(r() * 4) });
    }
    if (!tower || r() < 0.75) {
      const a = tower ? -Math.PI / 2 + (r() - 0.5) * 1.2 : r() * TAU, rad = tower ? 1.85 : 0.5 + r() * 0.8;
      trees.push({ x: o.x + Math.cos(a) * rad * o.s, y: o.y, z: o.z + Math.sin(a) * rad * o.s, s: (tower ? 0.75 : 1.1 + r() * 0.5) * o.s });
    }
  });
  const bushI = new THREE.InstancedMesh(bushGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75 }), bushes.length);
  const greens = [new THREE.Color('#4fbf4a'), new THREE.Color('#6fd05a'), new THREE.Color('#3fae5c')];
  bushes.forEach((b, k) => { _q.setFromAxisAngle(UP, b.c * TAU); _m4.compose(_p.set(b.x, b.y, b.z), _q, _s.setScalar(b.s)); bushI.setMatrixAt(k, _m4); bushI.setColorAt(k, greens[k % 3]); });
  bushI.castShadow = true; bushI.receiveShadow = true;
  const flowerI = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.09, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, emissive: 0x221111 }), flowers.length);
  const fcols = ['#ff6fa8', '#ffe14d', '#ffffff', '#b98cff'].map((c) => new THREE.Color(c));
  flowers.forEach((f, k) => { _m4.makeTranslation(f.x, f.y, f.z); flowerI.setMatrixAt(k, _m4); flowerI.setColorAt(k, fcols[f.c]); });
  const trunkGeo = new THREE.CylinderGeometry(0.09, 0.14, 1.1, 8).translate(0, 0.55, 0);
  const crownParts = [];
  for (const [x, y, z, s] of [[0, 1.45, 0, 0.62], [0.32, 1.25, 0.15, 0.42], [-0.3, 1.3, -0.12, 0.45], [0.05, 1.85, 0.02, 0.4]]) { const g = new THREE.IcosahedronGeometry(s, 1); g.translate(x, y, z); crownParts.push(g); }
  const trunkI = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x9a6342, roughness: 0.8 }), trees.length);
  const crownI = new THREE.InstancedMesh(mergeGeometries(crownParts), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, flatShading: true }), trees.length);
  const tcols = ['#5cc95a', '#ff9ec7', '#7fd96b', '#ffc36b'].map((c) => new THREE.Color(c));
  trees.forEach((t, k) => { _q.setFromAxisAngle(UP, r() * TAU); _m4.compose(_p.set(t.x, t.y, t.z), _q, _s.setScalar(t.s)); trunkI.setMatrixAt(k, _m4); crownI.setMatrixAt(k, _m4); crownI.setColorAt(k, tcols[k % tcols.length]); });
  trunkI.castShadow = crownI.castShadow = true;
  scene.add(bushI, flowerI, trunkI, crownI);

  // flags in the player colours at the back of each tower island (waving in the vertex shader)
  const poleI = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.045, 2.6, 6).translate(0, 1.3, 0), new THREE.MeshStandardMaterial({ color: 0xf5f0e6, roughness: 0.4, metalness: 0.3 }), n);
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, side: THREE.DoubleSide });
  flagMat.customProgramCacheKey = () => 'tbFlag';
  flagMat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `vec3 transformed = vec3(position);
        float ph = float(gl_InstanceID) * 1.7;
        transformed.z += sin(position.x * 4.0 - uTime * 7.0 + ph) * 0.13 * position.x;
        transformed.y += sin(position.x * 3.0 - uTime * 5.0 + ph) * 0.04 * position.x;`);
  };
  const flagI = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.62, 10, 3).translate(0.5, 0, 0), flagMat, n);
  towers.forEach((T, i) => {
    const px = T.x + 1.25, pz = T.z - 1.6;
    _m4.makeTranslation(px, islandY, pz); poleI.setMatrixAt(i, _m4);
    _m4.makeTranslation(px, islandY + 2.25, pz); flagI.setMatrixAt(i, _m4); flagI.setColorAt(i, flagColors[i]);
  });
  poleI.castShadow = true;
  scene.add(poleI, flagI);
}

// ---------------------------------------------------------------------------------------------
// Hot-air balloons (striped gores via shader), birds (flapping in the vertex shader), golden motes.
const MOTE_VERT = /* glsl */`
uniform float time; uniform float focusY; uniform float pxScale;
attribute float seed;
varying float vA;
void main() {
  vec3 p = position;
  float yy = mod(p.y + time * (0.25 + seed * 0.35) - focusY, 16.0);
  p.y = focusY - 6.0 + yy;
  p.x += sin(time * 0.6 + seed * 40.0) * 0.5;
  p.z += cos(time * 0.5 + seed * 25.0) * 0.5;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = pxScale * (0.08 + seed * 0.14) / max(0.5, -mv.z);
  vA = smoothstep(0.0, 2.5, yy) * smoothstep(16.0, 12.5, yy) * (0.55 + 0.45 * sin(time * 2.3 + seed * 60.0));
  gl_Position = projectionMatrix * mv;
}`;
const MOTE_FRAG = /* glsl */`
uniform vec3 color;
varying float vA;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d);
  a = a * a * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(color * a, a);
}`;

export class SkyLife {
  constructor(scene, uTime, opts) {
    this.uTime = uTime;
    const r = rng(opts.seed ^ 0x777);
    // balloons
    const canProf = [[0, 0], [0.3, 0.04], [0.78, 0.36], [1.2, 0.95], [1.42, 1.65], [1.38, 2.35], [1.1, 2.95], [0.62, 3.32], [0, 3.45]];
    const canGeo = new THREE.LatheGeometry(canProf.map(([x, y]) => new THREE.Vector2(x, y)), 36);
    const canMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.5, sheen: 0.6, sheenColor: 0xffffff });
    canMat.customProgramCacheKey = () => 'tbBalloon';
    canMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLocal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocal = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLocal;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float gore = smoothstep(-0.08, 0.08, sin(atan(vLocal.z, vLocal.x) * 6.0));
          float band = smoothstep(0.95, 1.02, vLocal.y) * (1.0 - smoothstep(1.26, 1.33, vLocal.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.95, 0.84), max(gore * 0.9, band));`);
    };
    const basketParts = [new THREE.CylinderGeometry(0.34, 0.28, 0.46, 10).translate(0, -1.05, 0).toNonIndexed()];
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const g = new THREE.CylinderGeometry(0.015, 0.015, 1.0, 4).translate(0, -0.5, 0);
      g.rotateZ(x * 0.22); g.rotateX(-z * 0.22); g.translate(x * 0.18, 0.05, z * 0.18);
      basketParts.push(g.toNonIndexed());
    }
    const basketGeo = mergeGeometries(basketParts);
    this.balloons = [[-15, 7, -22, '#ff5f8f'], [19, 13, -29, '#3f9bff'], [-25, 21, -37, '#5fd35a'], [13, 29, -40, '#ffae3d'], [-6, 37, -54, '#a77bff']]
      .map(([x, y, z, c], k) => ({ x, y, z, c: new THREE.Color(c), ph: k * 2.1 + r() }));
    this.canI = new THREE.InstancedMesh(canGeo, canMat, this.balloons.length);
    this.basketI = new THREE.InstancedMesh(basketGeo, new THREE.MeshStandardMaterial({ color: 0xa06a40, roughness: 0.8 }), this.balloons.length);
    this.balloons.forEach((b, k) => this.canI.setColorAt(k, b.c));
    this.canI.frustumCulled = false; this.basketI.frustumCulled = false;
    scene.add(this.canI, this.basketI);

    // birds
    const bird = new THREE.BufferGeometry();
    bird.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0.35, -0.08, 0, -0.25, 0.08, 0, -0.25,
      -0.06, 0, 0.1, -0.95, 0.06, -0.12, -0.06, 0, -0.18,
      0.06, 0, 0.1, 0.06, 0, -0.18, 0.95, 0.06, -0.12,
    ], 3));
    bird.computeVertexNormals();
    const birdMat = new THREE.MeshBasicMaterial({ color: 0x5a4160, side: THREE.DoubleSide });
    birdMat.customProgramCacheKey = () => 'tbBird';
    birdMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `vec3 transformed = vec3(position);
          float fl = sin(uTime * 11.0 + float(gl_InstanceID) * 2.3);
          transformed.y += abs(position.x) * fl * 0.75;`);
    };
    const flocks = [[-14, 8, -22, 0.32], [17, 17, -30, -0.27], [-10, 27, -38, 0.24]];
    this.birds = [];
    flocks.forEach(([cx, cy, cz, w], f) => { for (let k = 0; k < 4; k++) this.birds.push({ cx, cy, cz, rad: 6 + k * 1.5, w, ph: k * 0.7 + f * 1.3 }); });
    this.birdI = new THREE.InstancedMesh(bird, birdMat, this.birds.length);
    this.birdI.frustumCulled = false;
    scene.add(this.birdI);

    // golden motes drifting through the evening light around the tower tops
    const count = Math.round(150 * Math.max(0.4, opts.particles ?? 1));
    const mp = new Float32Array(count * 3), ms = new Float32Array(count);
    for (let k = 0; k < count; k++) { mp[k * 3] = (r() - 0.5) * opts.width; mp[k * 3 + 1] = r() * 16; mp[k * 3 + 2] = (r() - 0.5) * 12; ms[k] = r(); }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.BufferAttribute(mp, 3));
    mg.setAttribute('seed', new THREE.BufferAttribute(ms, 1));
    this.moteMat = new THREE.ShaderMaterial({
      vertexShader: MOTE_VERT, fragmentShader: MOTE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { time: { value: 0 }, focusY: { value: 0 }, pxScale: { value: 800 }, color: { value: new THREE.Color('#ffd98a').multiplyScalar(1.6) } },
    });
    this.motes = new THREE.Points(mg, this.moteMat);
    this.motes.frustumCulled = false;
    scene.add(this.motes);
  }

  // focusY: height the motes gather around; pxScale: drawing-buffer pixels per world unit at distance 1
  update(focusY, pxScale) {
    const t = this.uTime.value;
    this.moteMat.uniforms.time.value = t;
    this.moteMat.uniforms.focusY.value = focusY;
    this.moteMat.uniforms.pxScale.value = pxScale;
    this.balloons.forEach((b, k) => {
      const y = b.y + Math.sin(t * 0.45 + b.ph) * 0.7, x = b.x + Math.sin(t * 0.08 + b.ph) * 2.5;
      _q.setFromEuler(_e.set(Math.sin(t * 0.6 + b.ph) * 0.05, t * 0.05 + b.ph, Math.cos(t * 0.5 + b.ph) * 0.05));
      _m4.compose(_p.set(x, y, b.z), _q, _s.setScalar(1.3));
      this.canI.setMatrixAt(k, _m4); this.basketI.setMatrixAt(k, _m4);
    });
    this.canI.instanceMatrix.needsUpdate = true; this.basketI.instanceMatrix.needsUpdate = true;
    this.birds.forEach((b, k) => {
      const a = t * b.w + b.ph;
      const x = b.cx + Math.cos(a) * b.rad, z = b.cz + Math.sin(a) * b.rad, y = b.cy + Math.sin(a * 2 + k) * 0.6;
      const yaw = Math.atan2(-Math.sin(a) * b.w, Math.cos(a) * b.w);
      _q.setFromEuler(_e.set(0, yaw, Math.sin(t * 2 + k) * 0.15));
      _m4.compose(_p.set(x, y, z), _q, _s.setScalar(0.75));
      this.birdI.setMatrixAt(k, _m4);
    });
    this.birdI.instanceMatrix.needsUpdate = true;
  }
}
