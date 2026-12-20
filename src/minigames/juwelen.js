// Juwelenjagd: collect the gems that rain down in a glowing crystal cave.
// Falling rocks (telegraphed by growing shadows) stun you and scatter half of your gems.
// A = Rempeln (dash): bump into a player to knock some of their gems loose.
import * as THREE from 'three';
import { Minigame, deepLerp } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, knock, steer, MOVE_DEFAULTS, BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { canvasTexture, noiseNormalMap, noiseTexture, contactShadowMaterial } from '../engine/materials.js';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/BufferGeometryUtils.js';
import { clamp, lerp, TAU, rng } from '../engine/util.js';

const DURATION = 60;
const R = 8.6;                 // playable floor radius
const LIM = R - 0.55;          // limit for player centres
const PICK_R = 0.95;           // pickup distance
const MAX_GEMS = 26;
const FALL_T = 0.55;           // sky drop duration
const SCAT_T = 0.6;            // scatter flight duration
const DROP_H = 7.5;            // sky drop start height
const GEM_Y = 0.5;             // resting hover height
const ROCK_R = 1.25;           // rock impact radius
const ROCK_FALL = 0.42;        // visible fall time of a rock
const RAIN_T = 10;             // last seconds: gem shower
const BIG = 4;
const KINDS = [
  { col: '#ff2d6a', glow: '#ff4f86', v: 1 },   // Rubin
  { col: '#14dc82', glow: '#3dffa6', v: 1 },   // Smaragd
  { col: '#2b7dff', glow: '#5aa4ff', v: 1 },   // Saphir
  { col: '#ffb21a', glow: '#ffd35c', v: 1 },   // Topas
  { col: '#eaf7ff', glow: '#c6ecff', v: 3 },   // Riesen-Diamant
];
const CFG = { ...MOVE_DEFAULTS, speed: 6.6, jumpButton: null, dashButton: 'a', dashSpeed: 17, dashTime: 0.18, dashCooldown: 1.1, dashKnock: 10, knockLift: 3, restitution: 0.6 };
const CRYSTAL_COLS = ['#46e8ff', '#ff4fd8', '#9a6bff', '#46ffc1'];

const r2 = (v) => Math.round(v * 100) / 100;
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();

// ---------- procedural assets -------------------------------------------------------------------
// Smooth lumpy rock (unit size, flat-ish bottom), vertex coloured dark bottom -> light top.
function rockGeometry(seed, detail = 2, bottom = '#1c1930', top = '#5d5a92') {
  const r = rng(seed);
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g);
  const ph = [r() * 6, r() * 6, r() * 6, r() * 6, r() * 6];
  const pos = g.attributes.position;
  const cb = new THREE.Color(bottom), ct = new THREE.Color(top), cc = new THREE.Color();
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const f = 1 + 0.2 * Math.sin(2.3 * x + ph[0]) * Math.sin(2.9 * y + ph[1]) * Math.sin(2.1 * z + ph[2]) + 0.08 * Math.sin(5.3 * x + 4.1 * z + ph[3]) + 0.05 * Math.sin(7.7 * y + ph[4]);
    x *= f; y *= f; z *= f;
    if (y < -0.3) y = -0.3 + (y + 0.3) * 0.25;
    pos.setXYZ(i, x, y, z);
    const k = clamp((y + 0.3) / 1.4, 0, 1);
    cc.copy(cb).lerp(ct, Math.pow(k, 0.8));
    cols[i * 3] = cc.r; cols[i * 3 + 1] = cc.g; cols[i * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeVertexNormals();
  return g;
}

function crystalGeometry() {
  const body = new THREE.CylinderGeometry(0.16, 0.2, 1, 6, 1).translate(0, 0.5, 0);
  const tip = new THREE.ConeGeometry(0.16, 0.38, 6, 1).translate(0, 1.19, 0);
  return mergeGeometries([body, tip]);
}

function gemGeometry() {
  const pts = [[0.001, -0.34], [0.33, -0.02], [0.33, 0.05], [0.2, 0.19], [0.001, 0.19]].map(([x, y]) => new THREE.Vector2(x, y));
  return new THREE.LatheGeometry(pts, 8);
}

// Tileable cobblestone floor (Voronoi) -> colour + normal map
let floorHeights = null;
function floorTextures() {
  const S = 512, N = 8;
  const build = () => {
    const r = rng(77);
    const pts = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) pts.push([(i + 0.18 + r() * 0.64) / N, (j + 0.18 + r() * 0.64) / N, r()]);
    const H = new Float32Array(S * S), ID = new Float32Array(S * S), E = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      const v = y / S, cj = Math.floor(v * N);
      for (let x = 0; x < S; x++) {
        const u = x / S, ci = Math.floor(u * N);
        let f1 = 9, f2 = 9, best = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = (ci + di + N) % N, jj = (cj + dj + N) % N;
          const p = pts[jj * N + ii];
          const dx = p[0] + (ci + di - ii) / N - u, dy = p[1] + (cj + dj - jj) / N - v;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < f1) { f2 = f1; f1 = d; best = p[2]; } else if (d < f2) f2 = d;
        }
        const e = (f2 - f1) * N;
        const k = y * S + x;
        const edge = clamp((e - 0.015) / 0.11, 0, 1);
        E[k] = edge * edge * (3 - 2 * edge);
        H[k] = E[k] * 0.75 + clamp(1 - f1 * N, 0, 1) * 0.25;
        ID[k] = best;
      }
    }
    floorHeights = { H, ID, E };
  };
  const col = canvasTexture('juwFloorCol', S, (g) => {
    if (!floorHeights) build();
    const { ID, E } = floorHeights;
    const img = g.createImageData(S, S), d = img.data;
    const r = rng(5);
    // stones: slate blue / lavender / a few warm mauve ones, darker indigo gaps
    const tints = [[98, 108, 148], [110, 106, 150], [120, 106, 140], [94, 114, 146]];
    for (let k = 0; k < S * S; k++) {
      const id = ID[k], e = E[k];
      const tc = tints[(id * 977 | 0) % 4], br = 0.9 + id * 0.18;
      const sr = tc[0] * br, sg = tc[1] * br, sb = tc[2] * br;
      const gr = 44, gg = 42, gb = 76;
      const n = (r() - 0.5) * 9, c = 1 + (e - 1) * 0.12;     // slightly brighter stone centres
      d[k * 4] = (gr + (sr - gr) * e) * c + n; d[k * 4 + 1] = (gg + (sg - gg) * e) * c + n; d[k * 4 + 2] = (gb + (sb - gb) * e) * c + n; d[k * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
  const nrm = canvasTexture('juwFloorNrm', S, (g) => {
    if (!floorHeights) build();
    const { H } = floorHeights;
    const img = g.createImageData(S, S), d = img.data, st = 3.2;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const l = H[y * S + ((x - 1 + S) % S)], rr = H[y * S + ((x + 1) % S)];
      const u = H[((y - 1 + S) % S) * S + x], dd = H[((y + 1) % S) * S + x];
      let nx = (l - rr) * st, ny = (u - dd) * st, nz = 1;
      const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
      const i = (y * S + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
  return { col, nrm };
}

function radialTexture(id, stops) {
  return canvasTexture(id, 128, (g, w) => {
    const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    for (const [o, c] of stops) gr.addColorStop(o, c);
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  }, { mip: true });
}

// Soft additive light beam / shaft (works for plain and instanced meshes)
function beamMaterial(color, strength = 1) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color).multiplyScalar(strength) } },
    vertexShader: `
      varying vec2 vUv; varying vec3 vCol; varying float vFres;
      void main() {
        vUv = uv;
        mat4 mm = modelMatrix;
        #ifdef USE_INSTANCING
          mm = modelMatrix * instanceMatrix;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #else
          vCol = vec3(1.0);
        #endif
        vec4 wp = mm * vec4(position, 1.0);
        vec3 n = normalize(mat3(mm) * normal);
        vFres = abs(dot(n, normalize(cameraPosition - wp.xyz)));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec2 vUv; varying vec3 vCol; varying float vFres;
      void main() {
        float a = pow(1.0 - vUv.y, 1.5) * smoothstep(0.0, 0.75, vFres) * smoothstep(0.0, 0.06, vUv.y);
        gl_FragColor = vec4(uColor * vCol * a, 1.0);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
}

function addEmissiveFresnel(mat, key, strength, base = 0) {
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    if (mat.userData.time) sh.uniforms.uTime = mat.userData.time;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
    float fr = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0);
    #if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
      vec3 ecol = vColor.rgb;
    #else
      vec3 ecol = diffuse;
    #endif
    totalEmissiveRadiance += ecol * (${base.toFixed(2)} + ${strength.toFixed(2)} * fr) * (0.88 + 0.12 * sin(uTime * 1.7 + vViewPosition.x * 0.3));
  }`);
  };
}

export default class Juwelen extends Minigame {
  static meta = {
    id: 'juwelen', title: 'Juwelenjagd', music: 'juwelen', duration: DURATION,
    howto: [
      'Sammelt die Juwelen, die von der Höhlendecke regnen! Riesen-Diamanten zählen 3.',
      'Achtung, Steinschlag! Wachsende Schatten zeigen, wo Felsen landen – wer getroffen wird, verliert die Hälfte.',
      'A: Rempeln – stoßt reiche Gegner an, damit ihre Juwelen herausfallen. Wer am Ende die meisten hat, gewinnt.',
    ],
    controls: { move: true, a: 'Rempeln', b: null },
  };

  // ---------- state ---------------------------------------------------------------------------
  layout() {
    const r = this.rand;
    const a0 = r() * TAU;
    this.obst = [];
    for (let k = 0; k < 3; k++) {
      const a = a0 + (k / 3) * TAU + (r() - 0.5) * 0.5;
      const d = 4.9 + r() * 0.8;
      this.obst.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, r: 0.78 + r() * 0.12 });
    }
  }

  // free random spot on the floor (away from obstacles and other gems)
  freeSpot(rand, gems, maxR = LIM - 0.4) {
    let x = 0, z = 0;
    for (let tries = 0; tries < 14; tries++) {
      const a = rand() * TAU, d = Math.sqrt(rand()) * maxR;
      x = Math.cos(a) * d; z = Math.sin(a) * d;
      let ok = true;
      for (const o of this.obst) if (Math.hypot(x - o.x, z - o.z) < o.r + 0.85) { ok = false; break; }
      if (ok) for (const g of gems) if (Math.hypot(x - g[2], z - g[3]) < 1.2) { ok = false; break; }
      if (ok) break;
    }
    return { x: r2(x), z: r2(z) };
  }

  clampSpot(x, z) {
    for (const o of this.obst) {
      const dx = x - o.x, dz = z - o.z, d = Math.hypot(dx, dz), m = o.r + 0.6;
      if (d < m) { const k = m / (d || 1e-3); x = o.x + dx * k; z = o.z + dz * k; }
    }
    const d = Math.hypot(x, z), m = LIM - 0.25;
    if (d > m) { x *= m / d; z *= m / d; }
    return { x: r2(x), z: r2(z) };
  }

  initState() {
    this.layout();
    const p = [];
    for (let i = 0; i < this.n; i++) {
      const a = this.n === 2 ? Math.PI * i : Math.PI / 4 + (i / this.n) * TAU;
      const x = Math.cos(a) * 2.8, z = Math.sin(a) * 2.8;
      p.push(makeMover(r2(x), r2(z), Math.atan2(-x, -z)));
    }
    const g = [];
    for (let k = 0; k < 6; k++) { const s = this.freeSpot(this.rand, g); g.push([k + 1, k % 4, s.x, s.z, -5]); }
    return {
      t: 0, over: false, p, gems: new Array(this.n).fill(0), g, r: [], rain: 0, ev: [],
      _gid: 7, _rid: 1, _nextGem: 0.5, _nextBig: 8 + this.rand() * 3, _nextRock: 4.2, _quake: 19 + this.rand() * 4, _qn: 0, _qt: 0, _lead: -1, _leadT: 0, _leadSaid: -1, _leadSaidT: -10,
    };
  }

  // gem / rock lists hold static entries: never lerp them (an index may refer to a different gem)
  lerpState(a, b, t) {
    const o = deepLerp(a, b, t, '');
    o.g = b.g; o.r = b.r;
    return o;
  }

  // ---------- visuals -------------------------------------------------------------------------
  async build() {
    const scene = this.scene;
    setupStage(this.engine, scene, 'cave', {
      radius: 11.5, sunDir: [0.25, 0.92, 0.3], sunColor: '#ffe2b5', sunIntensity: 3.1, envIntensity: 0.8,
      envSky: { top: '#5a60aa', horizon: '#3a3570', bottom: '#1d1934', sun: '#ffd9a8' },
      fillColor: '#3f5dff', groundColor: '#2a2050', hemiIntensity: 0.35, rimColor: '#b07bff', rimIntensity: 1.2,
      fogColor: '#151229', fogNear: 24, fogFar: 70,
    });
    this.arena = { x: 0, y: 0, z: 0, r: 9.6 };
    this.time01 = { value: 0 };

    this.buildFloor();
    this.buildRocksAndCrystals();
    this.buildDecor();
    this.buildGlow();
    this.buildAtmosphere();
    this.buildGems();
    this.buildHazards();

    this.addChars();
    this.cam = { pitch: 0.98, fov: 38 };
    this.frameCam(true);
    this.engine.rig.lambda = 3;
    const pp = this.engine.post.params;
    pp.exposure = 1.08; pp.bloomStrength = 0.8; pp.bloomThreshold = 0.9; pp.saturation = 1.12; pp.contrast = 1.06; pp.vignette = 0.5;
    this.initSim();
    this.landed = new Set();
    this.exprT = this.players.map(() => 0);
    this.leadFx = 0;
    this.glintT = 0;
    this.quakeT = 0;
  }

  // host simulation helpers (bots + collision world); no rendering, so a headless sim can use it
  initSim() {
    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this.world = {
      ground: () => 0,
      collide: (p) => {
        for (const o of this.obst) {
          const dx = p.x - o.x, dz = p.z - o.z, d = Math.hypot(dx, dz), m = o.r + CFG.radius;
          if (d < m && d > 1e-4) {
            const nx = dx / d, nz = dz / d;
            p.x = o.x + nx * m; p.z = o.z + nz * m;
            const vn = p.vx * nx + p.vz * nz;
            if (vn < 0) { p.vx -= vn * nx * 1.2; p.vz -= vn * nz * 1.2; }
          }
        }
        const d = Math.hypot(p.x, p.z);
        if (d > LIM) {
          const nx = p.x / d, nz = p.z / d;
          p.x = nx * LIM; p.z = nz * LIM;
          const vn = p.vx * nx + p.vz * nz;
          if (vn > 0) { p.vx -= vn * nx * 1.3; p.vz -= vn * nz * 1.3; }
        }
      },
    };
  }

  buildFloor() {
    const { col, nrm } = floorTextures();
    col.repeat.set(3, 3); nrm.repeat.set(3, 3);
    // arena floor: lit centre, slightly darker towards the rim (vertex colours)
    const fg = new THREE.CircleGeometry(R + 1.3, 96).rotateX(-Math.PI / 2);
    const fp = fg.attributes.position, fc = new Float32Array(fp.count * 3);
    for (let i = 0; i < fp.count; i++) {
      const d = Math.hypot(fp.getX(i), fp.getZ(i)) / (R + 1.3);
      const k = 1.08 - 0.5 * d * d;
      fc[i * 3] = k; fc[i * 3 + 1] = k; fc[i * 3 + 2] = k * 1.04;
    }
    fg.setAttribute('color', new THREE.BufferAttribute(fc, 3));
    const floorMat = new THREE.MeshStandardMaterial({ map: col, normalMap: nrm, normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.78, vertexColors: true });
    const floor = new THREE.Mesh(fg, floorMat);
    floor.receiveShadow = true;
    this.scene.add(floor);
    // outer cave floor
    const og = new THREE.RingGeometry(R + 1.1, 75, 96, 6).rotateX(-Math.PI / 2);
    const op = og.attributes.position, oc = new Float32Array(op.count * 3);
    for (let i = 0; i < op.count; i++) {
      const d = Math.hypot(op.getX(i), op.getZ(i));
      const k = clamp(1.05 - (d - R) / 26, 0.32, 1);
      oc[i * 3] = k * 0.95; oc[i * 3 + 1] = k * 0.9; oc[i * 3 + 2] = k;
    }
    og.setAttribute('color', new THREE.BufferAttribute(oc, 3));
    // cached textures are shared between games: clone before changing the repeat
    const ntex = noiseTexture({ size: 256, scale: 6, seed: 12, lo: 120, hi: 255, contrast: 1.4 }).clone();
    const onrm = noiseNormalMap({ scale: 8, strength: 1.6, seed: 4 }).clone();
    ntex.repeat.set(10, 10); onrm.repeat.set(14, 14);
    const outerMat = new THREE.MeshStandardMaterial({ color: '#5a4d80', map: ntex, roughness: 0.95, vertexColors: true, normalMap: onrm, normalScale: new THREE.Vector2(0.8, 0.8) });
    const outer = new THREE.Mesh(og, outerMat);
    outer.position.y = -0.04;
    outer.receiveShadow = true;
    this.scene.add(outer);
  }

  buildRocksAndCrystals() {
    const r = this.rand;
    this.glowSpots = [];   // coloured light pools on the floor: [x, z, colour, radius, strength]
    // ---- rocks: rim boulders, obstacle bases, back walls, far silhouettes ----
    const rocks = [];   // [x, y, z, sx, sy, sz, ry, bright]
    const K = 34;
    for (let k = 0; k < K; k++) {
      const a = (k / K) * TAU + (r() - 0.5) * 0.1;
      const front = Math.sin(a) > 0.1;            // +z = towards the default camera
      const d = R + 0.95 + r() * 0.45;
      const s = front ? 0.36 + r() * 0.22 : 0.6 + r() * 0.5;
      rocks.push([Math.cos(a) * d, 0, Math.sin(a) * d, s * (1.2 + r() * 0.4), s * (front ? 0.8 : 1.0 + r() * 0.5), s * (1.2 + r() * 0.3), r() * TAU, 0.85 + r() * 0.3]);
    }
    for (let k = 0; k < 16; k++) {                 // second row (back half only)
      const a = Math.PI + (k / 15) * Math.PI + (r() - 0.5) * 0.15;
      const d = R + 5.8 + r() * 2.2;
      const s = 1.3 + r() * 1.3;
      rocks.push([Math.cos(a) * d, 0, Math.sin(a) * d, s, s * (1.0 + r() * 0.8), s, r() * TAU, 0.3 + r() * 0.12]);
    }
    for (let k = 0; k < 12; k++) {                 // second row, front sides (low)
      const a = (k / 11) * Math.PI + (r() - 0.5) * 0.15;
      const d = R + 2.4 + r() * 1.4;
      const s = 0.8 + r() * 0.6;
      rocks.push([Math.cos(a) * d, 0, Math.sin(a) * d, s * 1.3, s * 0.6, s * 1.3, r() * TAU, 0.4 + r() * 0.14]);
    }
    for (let k = 0; k < 26; k++) {                 // far cave walls (silhouettes in the fog)
      const a = (k / 26) * TAU + r() * 0.2;
      const d = 30 + r() * 14;
      const s = 6 + r() * 7;
      rocks.push([Math.cos(a) * d, -1, Math.sin(a) * d, s * 1.4, s * (1.2 + r() * 1.2), s * 1.4, r() * TAU, 0.13 + r() * 0.07]);
    }
    for (const o of this.obst) rocks.push([o.x, 0, o.z, o.r * 1.1, 0.55, o.r * 1.1, r() * TAU, 0.95]);
    const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.0, normalMap: noiseNormalMap({ scale: 10, strength: 1.5, seed: 21 }), normalScale: new THREE.Vector2(0.5, 0.5) });
    const rockGeo = rockGeometry(3, 2);
    this.rockGeo = rockGeo;
    // IcosahedronGeometry lost its uv: add a cheap planar uv so the normal map works
    const rp = rockGeo.attributes.position, uv = new Float32Array(rp.count * 2);
    for (let i = 0; i < rp.count; i++) { uv[i * 2] = rp.getX(i) * 0.5 + rp.getZ(i) * 0.3; uv[i * 2 + 1] = rp.getY(i) * 0.5 + rp.getZ(i) * 0.2; }
    rockGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const rm = new THREE.InstancedMesh(rockGeo, rockMat, rocks.length);
    const TINTS = [[0.92, 0.96, 1.08], [1.06, 0.9, 1.0], [0.86, 1.0, 1.06], [1.0, 0.95, 0.98]];
    rocks.forEach(([x, y, z, sx, sy, sz, ry, b], i) => {
      _m4.compose(_v.set(x, y + sy * 0.25, z), _q.setFromEuler(_e.set(0, ry, 0)), _s.set(sx, sy, sz));
      rm.setMatrixAt(i, _m4);
      const tc = TINTS[(i * 7) % 4];
      rm.setColorAt(i, _c.setRGB(b * tc[0], b * tc[1], b * tc[2]));
    });
    rm.castShadow = true; rm.receiveShadow = true;
    this.scene.add(rm);

    // stalagmites (outside the arena)
    const sg = new THREE.ConeGeometry(1, 1, 9, 5).translate(0, 0.5, 0);
    const spos = sg.attributes.position, scol = new Float32Array(spos.count * 3);
    for (let i = 0; i < spos.count; i++) {
      const y = spos.getY(i), a = Math.atan2(spos.getZ(i), spos.getX(i));
      const w = 1 + 0.12 * Math.sin(a * 3 + y * 7) + 0.08 * Math.sin(y * 13);
      spos.setX(i, spos.getX(i) * w); spos.setZ(i, spos.getZ(i) * w);
      const c = 0.16 + y * 0.3;
      scol[i * 3] = c * 0.8; scol[i * 3 + 1] = c * 0.76; scol[i * 3 + 2] = c * 1.12;
    }
    sg.setAttribute('color', new THREE.BufferAttribute(scol, 3));
    sg.computeVertexNormals();
    const stals = [];
    for (let k = 0; k < 22; k++) {
      const a = r() * TAU, d = 13 + r() * 16;
      if (Math.sin(a) > 0.55 && d < 20) continue;          // keep the camera side open
      stals.push([Math.cos(a) * d, Math.sin(a) * d, 0.9 + r() * 1.6, 3 + r() * 7]);
    }
    const sm = new THREE.InstancedMesh(sg, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), stals.length);
    stals.forEach(([x, z, w, h], i) => { _m4.compose(_v.set(x, -0.1, z), _q.setFromEuler(_e.set((r() - 0.5) * 0.15, r() * TAU, (r() - 0.5) * 0.15)), _s.set(w, h, w)); sm.setMatrixAt(i, _m4); });
    sm.castShadow = false; sm.receiveShadow = true;
    this.scene.add(sm);

    // ---- crystals (one instanced mesh, glowing) ----
    const cry = [];  // [x, y, z, rx, ry, rz, w, h, colorIdx]
    const cluster = (cx, cz, n, h0, h1, ci, spread, tilt, y0 = -0.08) => {
      for (let k = 0; k < n; k++) {
        const a = r() * TAU, d = k === 0 ? 0 : spread * (0.35 + r() * 0.65);
        const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
        const ta = Math.atan2(z - cz, x - cx);
        const tl = k === 0 ? (r() - 0.5) * 0.2 : tilt * (0.6 + r() * 0.6);
        cry.push([x, y0, z, Math.sin(ta) * tl, r() * TAU, -Math.cos(ta) * tl, 0.75 + r() * 0.6, lerp(h0, h1, k === 0 ? 1 : r()), ci]);
      }
    };
    // rim clusters between the boulders
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU + 0.13 + (r() - 0.5) * 0.15;
      const front = Math.sin(a) > 0.1;
      const d = R + 1.2 + r() * 0.5;
      cluster(Math.cos(a) * d, Math.sin(a) * d, 3 + ((r() * 3) | 0), front ? 0.45 : 0.8, front ? 0.85 : 1.8, k % 4, 0.45, 0.45);
      this.glowSpots.push([Math.cos(a) * (d - 0.5), Math.sin(a) * (d - 0.5), CRYSTAL_COLS[k % 4], front ? 1.5 : 2.1, 0.42]);
    }
    // obstacles
    this.obst.forEach((o, k) => {
      cluster(o.x, o.z, 7, 0.6, 1.35, (k + 1) % 4, o.r * 0.7, 0.4, 0.12);
      this.glowSpots.push([o.x, o.z, CRYSTAL_COLS[(k + 1) % 4], o.r + 1.9, 0.5]);
    });
    // big clusters in the cave
    for (let k = 0; k < 14; k++) {
      const a = r() * TAU, d = 13 + r() * 14;
      if (Math.sin(a) > 0.5 && d < 18) continue;
      const s = 2 + r() * 2.5;
      cluster(Math.cos(a) * d, Math.sin(a) * d, 5 + ((r() * 4) | 0), s * 0.6, s * 1.4, (r() * 4) | 0, s * 0.45, 0.5);
    }
    // gems in the mine cart (cart body in buildDecor)
    const cartA = 4.15, cartR = R + 4.2;
    const cx = Math.cos(cartA) * cartR, cz = Math.sin(cartA) * cartR;
    for (let k = 0; k < 9; k++) cry.push([cx + (r() - 0.5) * 0.9, 0.78, cz + (r() - 0.5) * 0.55, (r() - 0.5) * 1.2, r() * TAU, (r() - 0.5) * 1.2, 0.9, 0.35 + r() * 0.25, k % 4]);
    this.cart = { a: cartA, r: cartR, x: cx, z: cz };

    const crystalMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.14, metalness: 0.05, flatShading: true, envMapIntensity: 1.6 });
    crystalMat.userData.time = this.time01;
    addEmissiveFresnel(crystalMat, 'juwCrystal', 1.9, 0.38);
    const cm = new THREE.InstancedMesh(crystalGeometry(), crystalMat, cry.length);
    cry.forEach(([x, y, z, rx, ry, rz, w, h, ci], i) => {
      _m4.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(w, h, w));
      cm.setMatrixAt(i, _m4);
      cm.setColorAt(i, _c.set(CRYSTAL_COLS[ci]));
    });
    cm.castShadow = false; cm.receiveShadow = false;
    this.scene.add(cm);
  }

  buildDecor() {
    const r = this.rand;
    const geos = [];
    const tint = (g, color) => {
      g = g.index ? g.toNonIndexed() : g;
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
      const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(a, 3));
      return g;
    };
    const put = (g, color, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) => {
      g = tint(g, color);
      const sc = Array.isArray(s) ? _s.set(s[0], s[1], s[2]) : _s.set(s, s, s);
      g.applyMatrix4(_m4.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), sc));
      geos.push(g);
    };
    // ---- rails (arc behind the arena) with sleepers ----
    const a0 = Math.PI * 1.08, a1 = Math.PI * 1.92, RR = this.cart.r;
    for (const off of [-0.36, 0.36]) {
      const tor = new THREE.TorusGeometry(RR + off, 0.05, 6, 64, a1 - a0).rotateX(Math.PI / 2).rotateY(-a0);
      put(tor, '#b9b6c8', 0, 0.12, 0);
    }
    for (let a = a0; a <= a1; a += 0.055) {
      const x = Math.cos(a) * RR, z = Math.sin(a) * RR;
      put(new RoundedBoxGeometry(0.22, 0.08, 1.05, 1, 0.03), '#6b4a3a', x, 0.05, z, 0, -a, 0);
    }
    // ---- mine cart ----
    {
      const { a, x, z } = this.cart;
      const yaw = -a + Math.PI / 2;
      put(new RoundedBoxGeometry(1.35, 0.7, 0.9, 3, 0.1), '#9a3f35', x, 0.55, z, 0, yaw, 0);
      put(new RoundedBoxGeometry(1.42, 0.12, 0.97, 2, 0.05), '#7d7b92', x, 0.86, z, 0, yaw, 0);
      put(new RoundedBoxGeometry(1.42, 0.1, 0.97, 2, 0.04), '#7d7b92', x, 0.32, z, 0, yaw, 0);
      const tx = -Math.sin(a), tz = Math.cos(a), rx = Math.cos(a), rz = Math.sin(a);   // rail tangent / radial
      for (const s of [-1, 1]) for (const w of [-1, 1]) {
        put(new THREE.CylinderGeometry(0.17, 0.17, 0.1, 14).rotateX(Math.PI / 2), '#3d3a4d', x + tx * 0.42 * s + rx * 0.42 * w, 0.17, z + tz * 0.42 * s + rz * 0.42 * w, 0, yaw, 0);
      }
      // gold nuggets on top
      for (let k = 0; k < 7; k++) put(new THREE.IcosahedronGeometry(0.13 + r() * 0.06, 0), '#ffc43d', x + (r() - 0.5) * 0.9, 0.9 + r() * 0.08, z + (r() - 0.5) * 0.5, r() * 3, r() * 3, 0);
      // a tipped-over second cart further along
      const b = a + 0.55, bx = Math.cos(b) * RR, bz = Math.sin(b) * RR;
      put(new RoundedBoxGeometry(1.35, 0.7, 0.9, 3, 0.1), '#3f6f9a', bx, 0.48, bz, 0.0, -b + Math.PI / 2, 1.15);
      for (let k = 0; k < 6; k++) put(new THREE.IcosahedronGeometry(0.12 + r() * 0.05, 0), '#ffc43d', bx + Math.cos(b - 0.3) * (0.6 + k * 0.18), 0.1, bz + Math.sin(b - 0.3) * (0.6 + k * 0.18) + (r() - 0.5) * 0.4, r() * 3, r() * 3, 0);
    }
    // ---- lanterns on posts ----
    this.lanterns = [];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.52;
      const d = R + 1.75;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const front = Math.sin(a) > 0.1;
      const h = front ? 1.25 : 2.1;
      put(new THREE.CylinderGeometry(0.07, 0.1, h, 8), '#6b4a3a', x, h / 2, z);
      put(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6).rotateZ(Math.PI / 2), '#6b4a3a', x - Math.cos(a) * 0.2, h - 0.08, z - Math.sin(a) * 0.2, 0, -a, 0);
      const lx = x - Math.cos(a) * 0.42, lz = z - Math.sin(a) * 0.42, ly = h - 0.38;
      put(new THREE.CylinderGeometry(0.14, 0.17, 0.08, 8), '#3d3a4d', lx, ly + 0.22, lz);
      put(new THREE.CylinderGeometry(0.17, 0.14, 0.06, 8), '#3d3a4d', lx, ly - 0.2, lz);
      this.lanterns.push([lx, ly, lz]);
      this.glowSpots.push([lx - Math.cos(a) * 0.3, lz - Math.sin(a) * 0.3, '#ff9a3c', front ? 1.6 : 2.0, 0.5]);
    }
    const decor = new THREE.Mesh(mergeGeometries(geos), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }));
    decor.castShadow = true; decor.receiveShadow = true;
    this.scene.add(decor);
    // lantern bulbs + halos
    const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 12, 8), new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffb04a', emissiveIntensity: 5 }), this.lanterns.length);
    this.lanterns.forEach(([x, y, z], i) => { _m4.makeTranslation(x, y, z); bulbs.setMatrixAt(i, _m4); });
    this.scene.add(bulbs);
    const halo = radialTexture('juwHalo', [[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.45)'], [1, 'rgba(255,255,255,0)']]);
    const hp = new Float32Array(this.lanterns.length * 3);
    this.lanterns.forEach(([x, y, z], i) => { hp[i * 3] = x; hp[i * 3 + 1] = y; hp[i * 3 + 2] = z; });
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.BufferAttribute(hp, 3));
    this.halos = new THREE.Points(hg, new THREE.PointsMaterial({ map: halo, color: new THREE.Color('#ff9a3c').multiplyScalar(1.6), size: 2.4, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    this.scene.add(this.halos);
  }

  // fake coloured light: additive pools under crystals and lanterns + a glowing vein along the edge
  buildGlow() {
    const tex = radialTexture('juwPool', [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,255,255,0.5)'], [0.65, 'rgba(255,255,255,0.14)'], [1, 'rgba(255,255,255,0)']]);
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), this.glowSpots.length);
    this.glowSpots.forEach(([x, z, col, rad, k], i) => {
      _m4.compose(_v.set(x, 0.012, z), _q.identity(), _s.set(rad * 2, 1, rad * 2));
      pools.setMatrixAt(i, _m4);
      pools.setColorAt(i, _c.set(col).multiplyScalar(k));
    });
    pools.renderOrder = 1;
    this.scene.add(pools);
    const vein = new THREE.Mesh(new THREE.RingGeometry(R - 0.16, R + 0.16, 192, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uTime: this.time01, uRain: { value: 0 } },
      vertexShader: `varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `uniform float uTime; uniform float uRain; varying vec2 vP;
        void main() {
          float r = length(vP), a = atan(vP.y, vP.x);
          float w = 1.0 - smoothstep(0.0, 0.16, abs(r - ${R.toFixed(2)}));
          float core = 1.0 - smoothstep(0.0, 0.04, abs(r - ${R.toFixed(2)}));
          float pulse = 0.55 + 0.45 * sin(a * 9.0 - uTime * 1.6) * sin(a * 4.0 + uTime * 0.7);
          vec3 c = mix(vec3(0.25, 0.85, 1.0), vec3(1.0, 0.82, 0.35), uRain);
          gl_FragColor = vec4(c * (w * w * 0.55 * pulse + core * 0.9) * (1.0 + uRain * 0.8), 1.0);
        }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    vein.position.y = 0.02; vein.renderOrder = 1;
    this.veinMat = vein.material;
    this.scene.add(vein);
  }

  buildAtmosphere() {
    const r = this.rand;
    // light shafts from cracks in the ceiling
    this.shafts = [];
    for (const [x, z, rt, rb, k, tilt] of [[2.5, -6.5, 1.3, 3.2, 0.12, 0.07], [-9, -16, 1.0, 2.6, 0.08, -0.1]]) {
      const geo = new THREE.CylinderGeometry(rt, rb, 26, 32, 1, true).translate(0, 13, 0);
      const m = new THREE.Mesh(geo, beamMaterial('#fff1d6', k));
      m.position.set(x, 0, z); m.rotation.z = tilt;
      m.renderOrder = 2;
      this.scene.add(m);
      this.shafts.push(m);
    }
    // floating motes
    const n = Math.round(260 * this.engine.tier.particles);
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * 15;
      pos[i * 3] = Math.cos(a) * d; pos[i * 3 + 1] = 0.3 + r() * 8; pos[i * 3 + 2] = Math.sin(a) * d;
    }
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dot = radialTexture('juwMote', [[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]);
    this.motes = new THREE.Points(mg, new THREE.PointsMaterial({ map: dot, color: new THREE.Color('#bfe9ff').multiplyScalar(1.5), size: 0.13, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.motes);
  }

  buildGems() {
    const geo = gemGeometry();
    this.gemMeshes = KINDS.map((k, i) => {
      const big = i === BIG;
      const mat = new THREE.MeshPhysicalMaterial({
        color: k.col, roughness: big ? 0.04 : 0.08, metalness: 0.0, flatShading: true, clearcoat: 1, clearcoatRoughness: 0.04,
        emissive: k.col, emissiveIntensity: big ? 0.3 : 0.38, envMapIntensity: big ? 2.6 : 2.0, iridescence: big ? 1 : 0, iridescenceIOR: 1.7,
      });
      mat.userData.time = this.time01;
      addEmissiveFresnel(mat, 'juwGem', big ? 1.2 : 1.6, 0);
      const m = new THREE.InstancedMesh(geo, mat, MAX_GEMS);
      m.count = 0; m.frustumCulled = false;
      this.scene.add(m);
      return m;
    });
    const glowTex = radialTexture('juwGlow', [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]);
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.gemGlow = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), MAX_GEMS);
    this.gemGlow.frustumCulled = false; this.gemGlow.renderOrder = 1;
    for (let i = 0; i < MAX_GEMS; i++) this.gemGlow.setColorAt(i, _c.setRGB(1, 1, 1));
    this.gemGlow.count = 0;
    this.scene.add(this.gemGlow);
    const beamGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 20, 1, true).translate(0, 0.5, 0);
    this.beams = new THREE.InstancedMesh(beamGeo, beamMaterial('#ffffff', 1), MAX_GEMS);
    this.beams.frustumCulled = false; this.beams.renderOrder = 2;
    for (let i = 0; i < MAX_GEMS; i++) this.beams.setColorAt(i, _c.setRGB(1, 1, 1));
    this.beams.count = 0;
    this.scene.add(this.beams);
    this.kindCols = KINDS.map((k) => new THREE.Color(k.glow));
  }

  buildHazards() {
    const plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.rockShadows = new THREE.InstancedMesh(plane, contactShadowMaterial(0.75), 8);
    this.rockShadows.frustumCulled = false; this.rockShadows.count = 0; this.rockShadows.renderOrder = 1;
    this.scene.add(this.rockShadows);
    const ringTex = canvasTexture('juwWarnRing', 128, (g, w) => {
      const c = w / 2;
      const gr = g.createRadialGradient(c, c, c * 0.72, c, c, c);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.85)'); gr.addColorStop(0.68, 'rgba(255,255,255,1)'); gr.addColorStop(0.85, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
      g.fillStyle = 'rgba(255,255,255,0.07)'; g.beginPath(); g.arc(c, c, c * 0.8, 0, TAU); g.fill();
    }, { mip: true });
    // growing fill disk: when it reaches the ring, the rock hits
    const fillTex = canvasTexture('juwWarnFill', 128, (g, w) => {
      const c = w / 2;
      const gr = g.createRadialGradient(c, c, 0, c, c, c);
      gr.addColorStop(0, 'rgba(255,255,255,0.04)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.12)'); gr.addColorStop(0.9, 'rgba(255,255,255,0.8)'); gr.addColorStop(0.95, 'rgba(255,255,255,0.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    }, { mip: true });
    this.warnFill = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: fillTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), 8);
    this.warnFill.frustumCulled = false; this.warnFill.count = 0; this.warnFill.renderOrder = 1;
    for (let i = 0; i < 8; i++) this.warnFill.setColorAt(i, _c.setRGB(1, 0.3, 0.1));
    this.scene.add(this.warnFill);
    this.warnRings = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: ringTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), 8);
    this.warnRings.frustumCulled = false; this.warnRings.count = 0; this.warnRings.renderOrder = 1;
    for (let i = 0; i < 8; i++) this.warnRings.setColorAt(i, _c.setRGB(1, 0.3, 0.1));
    this.scene.add(this.warnRings);
    const fallMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    this.fallRocks = new THREE.InstancedMesh(this.rockGeo, fallMat, 8);
    this.fallRocks.frustumCulled = false; this.fallRocks.count = 0; this.fallRocks.castShadow = true;
    this.scene.add(this.fallRocks);
  }

  frameCam(snap = false) {
    const pts = this._camPts || (this._camPts = []);
    if (!pts.length) {
      for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU; pts.push({ x: Math.cos(a) * (R + 1.0), y: 0, z: Math.sin(a) * (R + 1.0) }); }
      pts.push({ x: 0, y: 1.2, z: -(R + 1.3) });
    }
    this.engine.rig.frame(pts, { pitch: this.cam.pitch, fov: this.cam.fov, margin: 0.05, minDist: 10, pad: 0.03, padTop: 0.08 });
    if (snap) this.engine.rig.update(0, true);
  }

  // ---------- simulation (host) -------------------------------------------------------------
  step(dt, inputs) {
    const s = this.state, t = s.t;
    const ev = this._stepEv || (this._stepEv = []);
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      ev.length = 0;
      stepMover(p, inputs[i], dt, this.world, CFG, ev);
      for (const e of ev) if (e === 'dash') this.emit('dash', i);
    }
    collidePlayers(s.p, CFG, (i, j, strength, att) => {
      if (att >= 0) this.hitPlayer(att === i ? j : i, att);
      else if (strength > 5) this.emit('bump', [i, j]);
    });

    // pickups (rotating start index so ties are fair)
    const off = Math.floor(t * 60) % this.n;
    for (let gi = s.g.length - 1; gi >= 0; gi--) {
      const g = s.g[gi];
      if (t - g[4] < (g.length > 5 ? SCAT_T * 0.85 : FALL_T * 0.8)) continue;
      for (let kk = 0; kk < this.n; kk++) {
        const i = (kk + off) % this.n, p = s.p[i];
        if (p.stun > 0 || p.y > 1.6) continue;
        const dx = p.x - g[2], dz = p.z - g[3];
        if (dx * dx + dz * dz < PICK_R * PICK_R) {
          s.gems[i] += KINDS[g[1]].v;
          s.g.splice(gi, 1);
          this.emit('gem', [i, g[1], g[2], g[3]]);
          break;
        }
      }
    }

    // gem spawns
    if (DURATION - t <= RAIN_T && !s.rain) { s.rain = 1; this.emit('rain'); }
    const target = s.rain ? 12 + this.n * 1.5 : 5 + this.n + Math.floor(t / 15);
    if (t >= s._nextGem) {
      if (s.g.length < Math.min(target, MAX_GEMS - 4)) {
        const sp = this.freeSpot(this.simRand, s.g);
        s.g.push([s._gid++, (this.simRand() * 4) | 0, sp.x, sp.z, r2(t)]);
      }
      s._nextGem = t + (s.rain ? 0.16 + this.simRand() * 0.14 : 0.45 + this.simRand() * 0.4);
    }
    if (t >= s._nextBig) {
      if (!s.g.some((g) => g[1] === BIG) && s.g.length < MAX_GEMS && t < DURATION - 2) {
        const sp = this.freeSpot(this.simRand, s.g, LIM - 1.5);
        s.g.push([s._gid++, BIG, sp.x, sp.z, r2(t)]);
        this.emit('big', [sp.x, sp.z]);
      }
      s._nextBig = t + 9 + this.simRand() * 4;
    }

    // rocks: mostly aimed at gems somebody is going for, at the leader or at players
    if (t >= s._nextRock && s.r.length < 7 && t < DURATION - 0.8) {
      this.spawnRock(t, lerp(1.6, 1.15, t / DURATION));
      s._nextRock = t + lerp(2.6, 1.25, t / DURATION) * (0.7 + this.simRand() * 0.6) * (s.rain ? 0.8 : 1);
    }
    // tremor: the cave shakes and a volley of rocks comes down around everybody
    if (t >= s._quake && t < DURATION - 3) {
      s._quake = t + 17 + this.simRand() * 4;
      s._qn = this.n + 1; s._qt = t + 0.5;
      this.emit('quake');
    }
    if (s._qn > 0 && t >= s._qt && s.r.length < 8) {
      s._qn--; s._qt = t + 0.24;
      this.spawnRock(t, 1.45, s._qn < this.n ? s.p[(s._qn + s._rid) % this.n] : null);
      s._nextRock = Math.max(s._nextRock, t + 1.2);
    }
    for (let ri = s.r.length - 1; ri >= 0; ri--) {
      const rk = s.r[ri];
      if (!rk[5] && t >= rk[4]) {
        rk[5] = 1;
        let hits = 0;
        for (let i = 0; i < this.n; i++) {
          const p = s.p[i];
          const dx = p.x - rk[1], dz = p.z - rk[2], d = Math.hypot(dx, dz);
          if (d < ROCK_R + 0.35 && p.y < 1.8 && !(p.inv > 0)) {
            hits++;
            const n = s.gems[i] > 0 ? Math.ceil(s.gems[i] / 2) : 0;
            this.dropGems(i, n, p.x, p.z);
            const nx = d > 1e-3 ? dx / d : 1, nz = d > 1e-3 ? dz / d : 0;
            knock(p, nx, nz, 6.5, 4, true);
            p.stun = 1.3; p.inv = 2.2;
            this.emit('stun', [i, n]);
          }
        }
        // gems under the rock are flung away
        for (const g of s.g) {
          if (Math.hypot(g[2] - rk[1], g[3] - rk[2]) < ROCK_R && t - g[4] > 0.5) {
            const a = this.simRand() * TAU, dd = ROCK_R + 0.8 + this.simRand() * 1.4;
            const sp = this.clampSpot(rk[1] + Math.cos(a) * dd, rk[2] + Math.sin(a) * dd);
            g.length = 5; g.push(g[2], g[3]);
            g[2] = sp.x; g[3] = sp.z; g[4] = r2(t);
          }
        }
        // the rubble sometimes holds a gem
        if (this.simRand() < 0.55 && s.g.length < MAX_GEMS) {
          const a = this.simRand() * TAU, dd = 1.5 + this.simRand();
          const sp = this.clampSpot(rk[1] + Math.cos(a) * dd, rk[2] + Math.sin(a) * dd);
          s.g.push([s._gid++, (this.simRand() * 4) | 0, sp.x, sp.z, r2(t), rk[1], rk[2]]);
        }
        this.emit('rock', [rk[1], rk[2], hits]);
      }
      if (t >= rk[4] + 0.5) s.r.splice(ri, 1);
    }

    // leader announcements
    const lead = this.leader(3);
    if (lead !== s._lead) { s._lead = lead; s._leadT = 0; } else s._leadT += dt;
    if (lead >= 0 && s._leadT > 1.0 && s._leadSaid !== lead && t - s._leadSaidT > 5) {
      s._leadSaid = lead; s._leadSaidT = t;
      this.emit('lead', lead);
    }
    if (t >= DURATION) s.over = true;
  }

  leader(min = 1) {
    const gm = this.state.gems;
    let best = -1, bv = min - 1, tie = false;
    for (let i = 0; i < gm.length; i++) { if (gm[i] > bv) { bv = gm[i]; best = i; tie = false; } else if (gm[i] === bv) tie = true; }
    return tie ? -1 : best;
  }

  spawnRock(t, warn, near = null) {
    const s = this.state, rand = this.simRand;
    let x = 0, z = 0;
    for (let tries = 0; tries < 6; tries++) {
      const roll = rand(), lead = this.leader(3);
      if (near) {
        const a = rand() * TAU, d = 0.4 + rand() * 1.4;
        x = near.x + near.vx * 0.2 + Math.cos(a) * d; z = near.z + near.vz * 0.2 + Math.sin(a) * d;
      } else if (roll < 0.4 && s.g.length) {
        // the gem a random player is heading for (risk vs reward: grab it or wait?)
        const i = (rand() * this.n) | 0, p = s.p[i], sp = Math.hypot(p.vx, p.vz);
        const want = this.players[i].bot ? this.brains[i].mem.gid : -1;
        let best = null, bs = -1e9;
        for (const g of s.g) {
          const dx = g[2] - p.x, dz = g[3] - p.z, d = Math.hypot(dx, dz);
          if (d < 1 || d > 6 || t - g[4] < FALL_T) continue;
          const sc = g[0] === want ? 99 : (sp > 1 ? (dx * p.vx + dz * p.vz) / (d * sp) : 0) * 2 - d * 0.4;
          if (sc > bs) { bs = sc; best = g; }
        }
        if (!best) continue;
        x = best[2] + (rand() - 0.5) * 0.7; z = best[3] + (rand() - 0.5) * 0.7;
      } else if (roll < 0.62 && lead >= 0) {
        const p = s.p[lead];
        x = p.x + p.vx * 0.3 + (rand() - 0.5) * 1.2; z = p.z + p.vz * 0.3 + (rand() - 0.5) * 1.2;
      } else if (roll < 0.86) {
        const p = s.p[(rand() * this.n) | 0];
        x = p.x + (rand() - 0.5) * 2.4; z = p.z + (rand() - 0.5) * 2.4;
      } else {
        const a = rand() * TAU, d = Math.sqrt(rand()) * (LIM - 0.5);
        x = Math.cos(a) * d; z = Math.sin(a) * d;
      }
      const d = Math.hypot(x, z);
      if (d > LIM - 0.4) { x *= (LIM - 0.4) / d; z *= (LIM - 0.4) / d; }
      if (!s.r.some((rk) => !rk[5] && Math.hypot(rk[1] - x, rk[2] - z) < 2.2)) break;
    }
    s.r.push([s._rid++, r2(x), r2(z), r2(t), r2(t + warn), 0]);
    this.emit('warn', [r2(x), r2(z)]);
  }

  hitPlayer(v, att) {
    const s = this.state, p = s.p[v];
    const have = s.gems[v];
    const n = have > 0 ? Math.min(4, Math.max(1, Math.round(have * 0.25))) : 0;
    this.dropGems(v, n, p.x, p.z);
    p.stun = Math.max(p.stun, 0.55); p.inv = 1.2;
    const m = this.brains?.[v]?.mem;
    if (m) { m.grudge = att; m.grudgeT = s.t + 8; }
    this.emit('hit', [att, v, n]);
  }

  // scatter n gems (value) around (x, z); when the gem list is nearly full, some fly out as
  // big diamonds so that no value is lost
  dropGems(i, n, x, z) {
    const s = this.state;
    n = Math.min(n, s.gems[i]);
    if (n <= 0) return;
    s.gems[i] -= n;
    const slots = MAX_GEMS - s.g.length;
    let m = Math.min(slots, n), big = 0;
    if (n > m) { if ((n - m) % 2) m--; big = Math.min(m, (n - m) / 2); }
    for (let k = 0; k < m; k++) {
      const a = this.simRand() * TAU, d = 1.6 + this.simRand() * 1.9;
      const sp = this.clampSpot(x + Math.cos(a) * d, z + Math.sin(a) * d);
      s.g.push([s._gid++, k < big ? BIG : (this.simRand() * 4) | 0, sp.x, sp.z, r2(s.t), r2(x), r2(z)]);
    }
  }

  // ---------- bots ------------------------------------------------------------------------------
  // Skill shapes everything: how fast a rock warning is noticed, how much safety margin is kept,
  // how greedy a bot is for gems inside an impact zone, how often and how well it bumps others.
  botCfg(b) {
    if (b.cfg) return b.cfg;
    const k = b.skill;
    return (b.cfg = {
      react: lerp(1.05, 0.32, k),        // s until a fresh warning is noticed (varies per rock)
      lapse: lerp(0.4, 0.06, k),         // chance to notice a rock really late
      margin: lerp(0.04, 0.4, k),        // kept distance beyond the impact radius
      judge: lerp(0.55, 0.08, k),        // misjudgement of zone size / timing
      bumpGap: lerp(22, 12, k),          // s between deliberate bumps
      bumpChance: lerp(0.12, 0.4, k),    // per think while a worthwhile target is in reach
      aimErr: lerp(0.8, 0.1, k),         // rad
      speed: lerp(0.84, 1, k),           // easy bots walk a little slower
      noise: (1 - k) * 0.35,
    });
  }

  // impact zones the bot currently knows about: [x, z, radius it believes, seconds to impact]
  // every bot notices every rock with its own delay and misjudges its size a little
  botZones(b, cfg, t) {
    const z = b.mem.zones || (b.mem.zones = []);
    const seen = b.mem.seen || (b.mem.seen = {});
    z.length = 0;
    for (const rk of this.state.r) {
      if (rk[5]) continue;
      let k = seen[rk[0]];
      if (!k) {
        const late = this.simRand() < cfg.lapse ? 1.9 : 1;
        k = seen[rk[0]] = [cfg.react * (0.7 + this.simRand() * 0.6) * late, (this.simRand() - 0.65) * cfg.judge];
        for (const id in seen) if (id < rk[0] - 12) delete seen[id];
      }
      if (t - rk[3] < k[0]) continue;
      z.push([rk[1], rk[2], ROCK_R + 0.35 + cfg.margin + k[1], rk[4] - t]);
    }
    return z;
  }

  botInput(i, dt) {
    const s = this.state, p = s.p[i], b = this.brains[i], t = s.t;
    const out = { x: 0, y: 0, a: false, b: false, aP: false, bP: false };
    if (!p.alive || p.stun > 0) return out;
    const cfg = this.botCfg(b), skill = b.skill, sp = CFG.speed * cfg.speed;
    const rethink = b.tick(dt);
    if (b.mem.nextBump === undefined) b.mem.nextBump = 3 + this.simRand() * cfg.bumpGap * 0.5;
    const zones = this.botZones(b, cfg, t);

    // the gem we are after (with hysteresis so bots do not dither between two gems)
    let g = b.mem.gid ? s.g.find((e) => e[0] === b.mem.gid) : null;
    if (rethink || !g) {
      const pick = this.pickGem(i, skill, zones, g);
      if (pick) b.mem.gid = pick[0];
      g = pick;
    }

    // 1) inside a zone I know of: grab the gem first if there is time, else get out
    let inZone = null;
    for (const z of zones) {
      const d = Math.hypot(p.x - z[0], p.z - z[1]);
      if (d < z[2] && (!inZone || z[3] < inZone[3])) inZone = z;
    }
    if (inZone && g) {
      const dg = Math.hypot(g[2] - p.x, g[3] - p.z);
      const exitG = Math.max(0, inZone[2] - Math.hypot(g[2] - inZone[0], g[3] - inZone[1]));
      const need = (dg + exitG) / sp + lerp(-0.2, 0.35, skill) - cfg.judge * 0.4 * this.simRand();
      if (dg < 2.6 && need < inZone[3]) inZone = null;     // worth the risk (or so the bot thinks)
    }
    if (inZone) {
      const v = this.fleeDir(p, b, zones, g);
      out.x = v.x * cfg.speed; out.y = v.y * cfg.speed;
      return out;
    }

    // 2) Rempeln: dash into a player that carries a lot (leader / grudge preferred)
    if (rethink && p.dcd <= 0 && t >= b.mem.nextBump) {
      const lead = this.leader(3);
      let bestJ = -1, bs = 0, bx = 0, bz = 0;
      for (let j = 0; j < this.n; j++) {
        if (j === i) continue;
        const q = s.p[j];
        if (q.inv > 0 || q.stun > 0 || !q.alive || s.gems[j] < 3) continue;
        const d0 = Math.hypot(q.x - p.x, q.z - p.z);
        const lt = skill > 0.5 ? d0 / CFG.dashSpeed + 0.04 : 0.05;       // lead the target
        const lx = q.x + q.vx * lt, lz = q.z + q.vz * lt;
        const d = Math.hypot(lx - p.x, lz - p.z);
        if (d < 0.8 || d > 2.9) continue;
        const sc = s.gems[j] * (0.5 + skill * 0.5) + (j === lead ? 4 * skill : 0) + (b.mem.grudge === j && t < b.mem.grudgeT ? 5 : 0) - d * 0.8 + 2;
        if (sc > bs) { bs = sc; bestJ = j; bx = lx; bz = lz; }
      }
      if (bestJ >= 0 && b.chance(cfg.bumpChance)) {
        b.mem.nextBump = t + cfg.bumpGap * (0.75 + this.simRand() * 0.55);
        const dx = bx - p.x, dz = bz - p.z, m = Math.hypot(dx, dz) || 1;
        const err = cfg.aimErr * (this.simRand() - 0.5) * 2;
        const c = Math.cos(err), sn = Math.sin(err);
        out.x = (dx * c - dz * sn) / m; out.y = (dx * sn + dz * c) / m; out.a = out.aP = true;
        return out;
      }
    }

    // 3) run to the gem; good bots dash to snatch a contested one
    let v;
    if (g) {
      v = steer(p, g[2], g[3], 0.35);
      const d = Math.hypot(g[2] - p.x, g[3] - p.z);
      if (rethink && skill > 0.7 && p.dcd <= 0 && d > 1.7 && d < 3.1 && t - g[4] > 0.3 && t >= (b.mem.nextSnatch ?? 4)) {
        let rival = false;
        for (let j = 0; j < this.n; j++) if (j !== i && Math.hypot(s.p[j].x - g[2], s.p[j].z - g[3]) < d + 0.4) rival = true;
        if (rival && b.chance((skill - 0.5) * 0.8)) {
          b.mem.nextSnatch = t + lerp(22, 11, skill);
          out.x = (g[2] - p.x) / d; out.y = (g[3] - p.z) / d; out.a = out.aP = true;
          return out;
        }
      }
    } else {
      if (!b.mem.wander || (rethink && b.chance(0.2))) { const a = this.simRand() * TAU, d = this.simRand() * 4; b.mem.wander = { x: Math.cos(a) * d, z: Math.sin(a) * d }; }
      v = steer(p, b.mem.wander.x, b.mem.wander.z, 1.2);
    }
    v = this.avoid(p, v, zones);
    out.x = clamp((v.x + (this.simRand() - 0.5) * cfg.noise) * cfg.speed, -1, 1);
    out.y = clamp((v.y + (this.simRand() - 0.5) * cfg.noise) * cfg.speed, -1, 1);
    return out;
  }

  // best escape direction out of the known zones: sample 12 directions, stay in the arena,
  // stay clear of other zones and obstacles, prefer the way to the wanted gem (and the last choice)
  fleeDir(p, b, zones, g) {
    let best = -1e9, bx = 0, bz = 0;
    const prev = b.mem.flee;
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU, dx = Math.cos(a), dz = Math.sin(a);
      let sc = 0;
      for (const step of [0.9, 1.8, 2.6]) {
        const x = p.x + dx * step, z = p.z + dz * step;
        if (Math.hypot(x, z) > LIM - 0.2) { sc -= 6; break; }
        for (const o of this.obst) if (Math.hypot(x - o.x, z - o.z) < o.r + 0.55) sc -= 3;
        for (const zn of zones) { const d = Math.hypot(x - zn[0], z - zn[1]); if (d < zn[2]) sc -= (zn[2] - d) * (step < 2 ? 2.5 : 1.2); }
      }
      if (g) sc += 0.6 * (dx * (g[2] - p.x) + dz * (g[3] - p.z)) / (Math.hypot(g[2] - p.x, g[3] - p.z) || 1);
      if (prev) sc += 0.8 * (dx * prev.x + dz * prev.y);
      sc += (this.simRand() - 0.5) * (1 - b.skill) * 2.5;
      if (sc > best) { best = sc; bx = dx; bz = dz; }
    }
    b.mem.flee = { x: bx, y: bz };
    return b.mem.flee;
  }

  pickGem(i, skill, zones, cur) {
    const s = this.state, p = s.p[i];
    let best = null, bs = -1e9;
    for (const g of s.g) {
      const v = KINDS[g[1]].v;
      const d = Math.hypot(g[2] - p.x, g[3] - p.z);
      const travel = d / CFG.speed + 0.15;
      let sc = (v * (v > 1 ? 0.6 + skill * 0.9 : 1)) / (d + 1.3);
      for (let j = 0; j < this.n; j++) {
        if (j === i) continue;
        const dj = Math.hypot(s.p[j].x - g[2], s.p[j].z - g[3]);
        if (dj < d * 0.75) sc *= 0.3 + (1 - skill) * 0.5;
        else if (dj < 2.2) sc *= 0.8;
      }
      for (const z of zones) if (Math.hypot(z[0] - g[2], z[1] - g[3]) < z[2] && z[3] > travel - 0.5) sc *= 0.12 + (1 - skill) * 0.4;
      for (const h of s.g) if (h !== g && Math.hypot(h[2] - g[2], h[3] - g[3]) < 2.2) sc += KINDS[h[1]].v * 0.05 * skill;
      sc *= 1 + (this.simRand() - 0.5) * (1 - skill) * 0.8;
      if (g === cur) sc *= 1.3;
      if (sc > bs) { bs = sc; best = g; }
    }
    return best;
  }

  // steer around the crystal obstacles and (if known) impact zones
  avoid(p, v, zones) {
    let x = v.x, y = v.y;
    const push = (ox, oz, rad, reach) => {
      const dx = p.x - ox, dz = p.z - oz, d = Math.hypot(dx, dz) || 1e-3;
      if (d > rad + reach) return;
      const toward = -(dx * x + dz * y) / d;
      if (toward <= 0.1) return;
      let tx = -dz / d, tz = dx / d;
      if (tx * x + tz * y < 0) { tx = -tx; tz = -tz; }
      const w = clamp((rad + reach - d) / reach, 0, 1) * toward;
      x = x * (1 - w) + tx * w; y = y * (1 - w) + tz * w;
    };
    for (const o of this.obst) push(o.x, o.z, o.r, 1.6);
    if (zones) for (const z of zones) if (z[3] > 0.05) push(z[0], z[1], z[2], 0.9);
    return { x, y };
  }

  // ---------- rendering (all peers) -------------------------------------------------------
  gemPos(g, t, out) {
    const age = t - g[4];
    let x = g[2], z = g[3], y, sc = 1;
    if (g.length > 5) {
      const u = clamp(age / SCAT_T, 0, 1);
      x = lerp(g[5], g[2], u); z = lerp(g[6], g[3], u);
      y = u < 1 ? lerp(1.0, GEM_Y, u) + Math.sin(u * Math.PI) * 1.7 : GEM_Y + Math.sin(t * 2.4 + g[0]) * 0.08;
      sc = 0.6 + 0.4 * Math.min(1, u * 2);
    } else if (age < FALL_T) {
      const u = clamp(age / FALL_T, 0, 1);
      y = DROP_H - (DROP_H - GEM_Y) * u * u;
      sc = 0.5 + 0.5 * Math.min(1, age * 6);
    } else if (age < FALL_T + 0.32) {
      const u = (age - FALL_T) / 0.32;
      y = GEM_Y + Math.sin(u * Math.PI) * 0.42;
    } else y = GEM_Y + Math.sin(t * 2.4 + g[0]) * 0.08;
    out.x = x; out.y = y; out.z = z; out.s = sc; out.age = age;
    return out;
  }

  render(dt) {
    const s = this.state, t = s.t, fx = this.engine.fx;
    this.time01.value += dt;
    // players
    let lead = -1;
    { let bv = 2, tie = false; s.gems.forEach((v, i) => { if (v > bv) { bv = v; lead = i; tie = false; } else if (v === bv) tie = true; }); if (tie) lead = -1; }
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      this.syncChar(i, p, dt);
      if (this.exprT[i] > 0) { this.exprT[i] -= dt; if (this.exprT[i] <= 0) this.chars[i].setExpression('normal'); }
    }
    if (lead >= 0 && !this.celebrate) {
      this.leadFx -= dt;
      if (this.leadFx <= 0) {
        this.leadFx = 0.14 / this.engine.tier.particles;
        const c = this.chars[lead].root.position;
        fx.sparkle(c.x + (Math.random() - 0.5) * 0.9, c.y + 1.0 + Math.random() * 0.7, c.z + (Math.random() - 0.5) * 0.9, 0xffd65a, 1);
      }
    }

    // gems
    const counts = [0, 0, 0, 0, 0];
    let ng = 0, nb = 0;
    const gp = this._gp || (this._gp = {});
    const gt = this.playing || this.phase === 'countdown' || this.phase === 'intro' ? t : t + 3;
    for (const g of s.g) {
      this.gemPos(g, gt, gp);
      const k = g[1], big = k === BIG, m = this.gemMeshes[k];
      const sz = (big ? 2.2 : 1.5) * gp.s;
      _m4.compose(_v.set(gp.x, gp.y, gp.z), _q.setFromEuler(_e.set(0.38, t * 2.1 + g[0] * 1.7, 0.12, 'YXZ')), _s.set(sz, sz, sz));
      m.setMatrixAt(counts[k]++, _m4);
      const landedK = g.length > 5 ? clamp((gp.age - SCAT_T * 0.6) * 3, 0, 1) : clamp((gp.age - FALL_T * 0.5) * 3, 0, 1);
      const gs = (big ? 3.2 : 1.9) * (0.85 + 0.15 * Math.sin(t * 3 + g[0]));
      _m4.compose(_v.set(gp.x, 0.03, gp.z), _q.identity(), _s.set(gs, 1, gs));
      this.gemGlow.setMatrixAt(ng, _m4);
      this.gemGlow.setColorAt(ng, _c.copy(this.kindCols[k]).multiplyScalar((big ? 1.5 : 1.15) * landedK));
      ng++;
      // sky-drop beam
      if (this.playing && g.length === 5 && gp.age < FALL_T + 0.45 && gp.age > -0.1) {
        const f = gp.age < FALL_T ? 1 : 1 - (gp.age - FALL_T) / 0.45;
        const w = (big ? 1.4 : 0.75) * (0.4 + 0.6 * f);
        _m4.compose(_v.set(gp.x, 0, gp.z), _q.identity(), _s.set(w, big ? 9 : 6, w));
        this.beams.setMatrixAt(nb, _m4);
        this.beams.setColorAt(nb, _c.copy(this.kindCols[k]).multiplyScalar((big ? 1.1 : 0.55) * f));
        nb++;
      }
      // landing clink + sparkle (local, derived from the state)
      const landAt = g.length > 5 ? SCAT_T : FALL_T;
      if (gp.age >= landAt && !this.landed.has(g[0])) {
        this.landed.add(g[0]);
        if (gp.age < landAt + 0.5) {
          fx.sparkle(gp.x, 0.5, gp.z, this.kindCols[k].getHex(), big ? 14 : 4);
          if (g.length === 5) fx.ring(gp.x, 0.04, gp.z, this.kindCols[k].getHex(), big ? 3 : 1.6, 0.45);
          this.audio?.sfx(big ? 'gem' : 'coin', { x: gp.x, vol: big ? 0.7 : 0.18, pitch: big ? 0.7 : 1.3 });
        }
      }
    }
    this.gemMeshes.forEach((m, k) => { m.count = counts[k]; m.instanceMatrix.needsUpdate = true; });
    this.gemGlow.count = ng; this.gemGlow.instanceMatrix.needsUpdate = true; if (this.gemGlow.instanceColor) this.gemGlow.instanceColor.needsUpdate = true;
    this.beams.count = nb; this.beams.instanceMatrix.needsUpdate = true; if (this.beams.instanceColor) this.beams.instanceColor.needsUpdate = true;
    // glints on resting gems
    this.glintT -= dt;
    if (this.glintT <= 0 && s.g.length) {
      this.glintT = 0.22 / this.engine.tier.particles;
      const g = s.g[(Math.random() * s.g.length) | 0];
      this.gemPos(g, t, gp);
      if (gp.age > FALL_T) fx.burst('star', gp.x, gp.y + 0.15, gp.z, { count: 1, color: 0xffffff, speed: [0, 0.2], up: 0, size: [0.35, 0.5], sizeEnd: 0, life: [0.25, 0.35], gravity: 0, intensity: 3 });
    }

    // rocks
    let nr = 0, nf = 0;
    for (const rk of s.r) {
      const span = Math.max(0.1, rk[4] - rk[3]);
      const u = clamp((t - rk[3]) / span, 0, 1);
      const after = t - rk[4];
      if (after < 0.35) {
        const sc = after > 0 ? ROCK_R * 2.3 * (1 - after / 0.35) : ROCK_R * 2.3 * (0.3 + 0.7 * u);
        _m4.compose(_v.set(rk[1], 0.02, rk[2]), _q.identity(), _s.set(sc, 1, sc));
        this.rockShadows.setMatrixAt(nr, _m4);
        const pulse = 0.78 + 0.22 * Math.sin(t * (9 + u * 14));
        const ws = ROCK_R * 2.35;
        _m4.compose(_v.set(rk[1], 0.035, rk[2]), _q.identity(), _s.set(ws, 1, ws));
        this.warnRings.setMatrixAt(nr, _m4);
        this.warnRings.setColorAt(nr, _c.setRGB(1.6, 0.42, 0.12).multiplyScalar(after > 0 ? 0 : (0.6 + 0.5 * u) * pulse));
        const fs = ws * 0.97 * Math.max(0.02, u);
        _m4.compose(_v.set(rk[1], 0.03, rk[2]), _q.identity(), _s.set(fs, 1, fs));
        this.warnFill.setMatrixAt(nr, _m4);
        this.warnFill.setColorAt(nr, _c.setRGB(1.5, 0.36, 0.1).multiplyScalar(after > 0 ? 0 : 0.5 + 0.5 * u));
        nr++;
      }
      if (after < 0 && -after < ROCK_FALL) {
        const k = -after / ROCK_FALL;
        _m4.compose(_v.set(rk[1], 0.55 + k * k * 11, rk[2]), _q.setFromEuler(_e.set(rk[0] + t * 3, rk[0] * 2, t * 2)), _s.set(0.95, 0.85, 0.95));
        this.fallRocks.setMatrixAt(nf++, _m4);
      }
    }
    this.rockShadows.count = nr; this.rockShadows.instanceMatrix.needsUpdate = true;
    this.warnRings.count = nr; this.warnRings.instanceMatrix.needsUpdate = true; if (this.warnRings.instanceColor) this.warnRings.instanceColor.needsUpdate = true;
    this.warnFill.count = nr; this.warnFill.instanceMatrix.needsUpdate = true; if (this.warnFill.instanceColor) this.warnFill.instanceColor.needsUpdate = true;
    this.fallRocks.count = nf; this.fallRocks.instanceMatrix.needsUpdate = true;

    // ambience
    const vr = this.veinMat.uniforms.uRain;
    vr.value += ((s.rain ? 1 : 0) - vr.value) * Math.min(1, dt * 2);
    if (this.quakeT > 0) {      // pebbles trickle from the ceiling while the cave shakes
      this.quakeT -= dt;
      if (Math.random() < dt * 14) {
        const ang = Math.random() * TAU, dd = Math.sqrt(Math.random()) * (R + 2);
        fx.debris(Math.cos(ang) * dd, 7 + Math.random() * 2, Math.sin(ang) * dd, { count: 2, color: [0x6e6290, 0x8d7fb0], size: [0.08, 0.16], speed: [0, 0.5], up: [0, 0.5], floor: 0, life: [1.0, 1.4] });
      }
    }
    this.motes.rotation.y += dt * 0.02;
    this.motes.position.y = Math.sin(this.time01.value * 0.3) * 0.3;
    this.halos.material.size = 2.4 + Math.sin(this.time01.value * 7.3) * 0.08 + Math.sin(this.time01.value * 13.1) * 0.06;

    this.frameCam();
    if (this.playing && s.rain) this.audio?.songIntensity(1);
  }

  feedOk(gap = 2.5) {
    const now = this.time;
    if (now - (this.lastFeed ?? -99) < gap) return false;
    this.lastFeed = now;
    return true;
  }

  setExpr(i, e, sec) { this.chars[i]?.setExpression(e); this.exprT[i] = sec; }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio, ui = this.ctx.app?.ui;
    const name = (i) => this.players[i]?.name ?? '';
    switch (type) {
      case 'gem': {
        const [i, k, x, z] = d, big = k === BIG, col = this.kindCols[k].getHex();
        fx.sparkle(x, 0.7, z, col, big ? 22 : 9);
        fx.ring(x, 0.05, z, col, big ? 2.8 : 1.5, 0.4);
        a?.sfx('gem', { x, vol: big ? 1 : 0.75, pitch: big ? 0.85 : 0.95 + k * 0.06 });
        if (big) { a?.sfx('powerup', { x, vol: 0.8 }); fx.confetti(x, 0.8, z, 30); }
        ui?.floatText(x, 1.7, z, big ? '+3' : '+1', this.players[i].color);
        this.setExpr(i, 'happy', big ? 1.2 : 0.6);
        break;
      }
      case 'dash': {
        const p = s.p[d];
        a?.sfx('dash', { x: p.x, vol: 0.7 });
        fx.dust(p.x, 0, p.z, 5, 0xd9d0ff, 0.8);
        break;
      }
      case 'hit': {
        const [att, v, n] = d, p = s.p[v];
        fx.burst('star', p.x, 1, p.z, { count: 8, color: [0xffffff, 0xffe066], speed: [2, 5], size: [0.25, 0.4], life: [0.25, 0.45], intensity: 2.4 });
        a?.sfx('bump', { x: p.x, vol: 0.9 });
        if (n > 0) a?.sfx('pop', { x: p.x, vol: 0.7, pitch: 1.2 });
        this.engine.rig.shake(0.12);
        this.setExpr(v, 'surprised', 0.8);
        this.setExpr(att, 'angry', 0.6);
        if (n >= 3 && this.feedOk()) ui?.feed(`${name(att)} rempelt ${name(v)} – ${n} Juwelen fliegen!`, this.players[att].color);
        this.ctx.app?.input?.rumble?.(this.players[v].device, 0.5, 120);
        break;
      }
      case 'warn': {
        const [x, z] = d;
        a?.sfx('crack', { x, vol: 0.4, pitch: 0.8 + Math.random() * 0.3 });
        fx.burst('smoke', x, 9, z, { count: 6, color: 0x9a8fb8, speed: [0.2, 0.8], up: -2, size: [0.12, 0.22], sizeEnd: 0.1, life: [0.8, 1.2], alpha: 0.9, alphaEnd: 0.6, gravity: -9, drag: 0.5, intensity: 1 });
        break;
      }
      case 'rock': {
        const [x, z, hits] = d;
        a?.sfx('thud', { x, vol: 1 });
        a?.sfx('crumble', { x, vol: 0.7 });
        fx.debris(x, 0.5, z, { count: 12, color: [0x6e6290, 0x8d7fb0, 0x4a3f66], size: [0.16, 0.36], speed: [2.5, 6], up: [3, 7], floor: 0, life: [0.8, 1.4] });
        fx.dust(x, 0, z, 12, 0xb9aed6, 1.6);
        fx.ring(x, 0.05, z, 0xffffff, ROCK_R * 2.8, 0.4);
        this.engine.rig.shake(0.22 + hits * 0.15);
        break;
      }
      case 'stun': {
        const [i, n] = d, p = s.p[i];
        a?.sfx('bump', { x: p.x, vol: 1, pitch: 0.8 });
        if (n > 0) a?.sfx('shatter', { x: p.x, vol: 0.6 });
        this.ctx.app?.input?.rumble?.(this.players[i].device, 0.9, 260);
        if (n >= 2 && this.feedOk()) ui?.feed(`Steinschlag! ${name(i)} verliert ${n} Juwelen!`, this.players[i].color);
        this.setExpr(i, 'sad', 1.6);
        break;
      }
      case 'big': {
        const [x, z] = d;
        a?.sfx('item', { x, vol: 0.9 });
        ui?.feed('Ein Riesen-Diamant! (+3)', '#7fd8ff');
        fx.sparkle(x, 2, z, 0xffffff, 16);
        break;
      }
      case 'quake': {
        a?.sfx('collapse', { vol: 0.9 });
        a?.sfx('crumble', { vol: 0.8, pitch: 0.7 });
        this.engine.rig.shake(0.55);
        ui?.feed('Erdbeben! Felsen von allen Seiten!', '#ffb86b');
        for (let k = 0; k < 7; k++) {
          const ang = Math.random() * TAU, dd = Math.sqrt(Math.random()) * R;
          fx.burst('smoke', Math.cos(ang) * dd, 8.5, Math.sin(ang) * dd, { count: 4, color: 0x9a8fb8, speed: [0.2, 0.8], up: -2, size: [0.14, 0.26], sizeEnd: 0.1, life: [0.9, 1.3], alpha: 0.85, alphaEnd: 0.5, gravity: -8, drag: 0.5, intensity: 1 });
        }
        this.quakeT = 1.6;
        for (let i = 0; i < this.n; i++) { this.setExpr(i, 'surprised', 1.0); this.ctx.app?.input?.rumble?.(this.players[i].device, 0.6, 400); }
        break;
      }
      case 'rain':
        a?.sfx('rise', { vol: 0.9 });
        ui?.feed('Juwelenregen! Schnell, sammeln!', '#ffd65a');
        this.engine.flash?.(0.18);
        break;
      case 'lead':
        ui?.feed(`${name(d)} führt!`, this.players[d].color);
        break;
      case 'bump': {
        const p = s.p[d[0]];
        a?.sfx('boing', { x: p.x, vol: 0.35 });
        break;
      }
      default: break;
    }
  }

  hud() {
    const s = this.state;
    return {
      timer: Math.max(0, DURATION - s.t),
      scores: this.players.map((_, i) => `💎 ${s.gems[i] ?? 0}`),
      info: s.rain && DURATION - s.t > 0 ? 'Juwelenregen!' : '',
    };
  }

  finishText() {
    const gm = this.state.gems;
    let best = -1, bi = -1, tie = false;
    gm.forEach((v, i) => { if (v > best) { best = v; bi = i; tie = false; } else if (v === best) tie = true; });
    if (bi < 0 || tie) return 'Unentschieden!';
    return `${this.players[bi].name} gewinnt!`;
  }

  results() {
    return Minigame.rankBy(this.state.gems.slice());
  }
}
