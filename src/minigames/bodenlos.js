// Bodenlos: glossy candy hex tiles float high above a sea of clouds. Every tile you step on wobbles,
// glows and drops away. Three floors – fall through and you land on the next one; miss the last one
// and you are out. Last one standing wins.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/BufferGeometryUtils.js';
import { Minigame, deepLerp } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, steer, MOVE_DEFAULTS, BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { clamp, TAU } from '../engine/util.js';
import { makeCloudSea, makeCloudPuffs, makeIsland, makeGlitter } from './bodenlos/scenery.js';

const DURATION = 90;
const RINGS = 5;                       // hex rings per floor => 91 tiles
const HEX = 1.0;                       // cell circumradius (walkable area)
const TILE_R = 0.94;                   // drawn tile radius (leaves small gaps)
const LAYERS = 4;
const GAP = 4.6;                       // vertical distance between floors
const LY = [0, -GAP, -2 * GAP, -3 * GAP];
const KILL_Y = -21;
const TRIGGER = 0.85;                  // seconds a stepped tile wobbles before it drops
const SQ3 = Math.sqrt(3);
const CFG = { ...MOVE_DEFAULTS, speed: 5.3, accel: 50, jumpButton: 'a', dashButton: null, knock: 9 };

// floor palettes (3-colour tessellation per floor, one colour family per floor)
const PALETTES = [
  ['#ff4f93', '#ff7fb5', '#ff6a74'],     // 1: strawberry / bubblegum / cherry
  ['#22d3a6', '#3fb5ff', '#8fe04a'],     // 2: mint / sky / lime
  ['#9a6bff', '#d56bff', '#6f86ff'],     // 3: grape / lilac / blueberry
  ['#ffc21a', '#ff9d1f', '#ffdd55'],     // 4: lemon / orange / honey (pops against the lilac sky)
];

const SKY = { top: '#5a6fe0', horizon: '#ffbfa0', bottom: '#f6a6c8', sun: '#ffd9a8', sunDir: [0.62, 0.22, -0.55], sunSize: 2.4, sunGlow: 1.5, clouds: 0.4, cloud: '#ffe2d6' };

// ---------------------------------------------------------------------------------------------
// Tile mesh: a rounded hexagon (lathe, radius modulated to a hexagon with soft corners) with a
// raised "icing" plateau on top. aPart = 1 on the icing.
function makeTileGeometry() {
  const prof = [ // [radius factor, y, part] from bottom centre to top centre
    [0.0, -0.58, 0], [0.88, -0.58, 0], [1.0, -0.44, 0], [1.0, -0.1, 0],
    [0.92, -0.004, 0], [0.8, 0.012, 1], [0.0, 0.042, 1],
  ];
  const g = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r * TILE_R, y)), 24);
  const pos = g.attributes.position;
  const np = prof.length;
  const part = new Float32Array(pos.count);
  const cos30 = Math.cos(Math.PI / 6), lim = Math.cos(Math.PI / 6 - 0.17), W = Math.PI / 3;
  for (let v = 0; v < pos.count; v++) {
    part[v] = prof[v % np][2];
    const x = pos.getX(v), z = pos.getZ(v);
    if (Math.hypot(x, z) < 1e-6) continue;
    const th = Math.atan2(z, x);
    const tp = ((((th + W / 2) % W) + W) % W) - W / 2;
    const h = cos30 / Math.max(Math.cos(tp), lim);
    pos.setX(v, x * h); pos.setZ(v, z * h);
  }
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
  const m = mergeVertices(g, 1e-4);
  m.computeVertexNormals();
  g.dispose();
  return m;
}

// Candy material: instance colour, glossy clearcoat, icing tint, sugar glints, glow when triggered,
// soft fresnel "jelly" rim and a dithered see-through hole around players on lower floors.
function makeTileMaterial(seeUniform, timeUniform, focusUniform) {
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1 });
  mat.customProgramCacheKey = () => 'bodenlosTile';
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSee = seeUniform;
    sh.uniforms.uTime = timeUniform;
    sh.uniforms.uFocus = focusUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aPart; attribute float aGlow;
varying float vPart; varying float vGlow; varying vec3 vTW;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vPart = aPart; vGlow = aGlow;
{ vec4 tw = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  tw = instanceMatrix * tw;
#endif
  vTW = (modelMatrix * tw).xyz; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec4 uSee[4]; uniform float uTime; uniform float uFocus;
varying float vPart; varying float vGlow; varying vec3 vTW;
float tH(vec2 p) { p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
float bay2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bay4(vec2 a) { return bay2(0.5 * a) * 0.25 + bay2(a); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
{ float seeA = 0.0;
  for (int k = 0; k < 4; k++) { vec4 s = uSee[k]; if (s.z > 0.0) { float d = length(gl_FragCoord.xy - s.xy); seeA = max(seeA, s.w * (1.0 - smoothstep(s.z * 0.35, s.z, d))); } }
  if (seeA > 0.0 && bay4(gl_FragCoord.xy) < seeA * 0.92) discard; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 tileCol = diffuseColor.rgb;
diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(1.0, 0.965, 0.94), 0.22), vPart);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), clamp(vGlow, 0.0, 1.0) * 0.25);
{ float below = clamp((uFocus - vTW.y) / 4.6, 0.0, 2.0);
  diffuseColor.rgb *= 1.0 - below * 0.08; tileCol *= 1.0 - below * 0.15; }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ vec3 Vt = normalize(cameraPosition - vTW);
  float fr = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 2.5);
  totalEmissiveRadiance += tileCol * fr * 0.22;
  vec2 gp = vTW.xz * 16.0;
  float h = tH(floor(gp) + floor(Vt.xz * 8.0) * 7.31);
  float glint = smoothstep(0.994, 1.0, h) * smoothstep(0.35, 0.0, length(fract(gp) - 0.5)) * vPart;
  totalEmissiveRadiance += vec3(1.0, 0.95, 0.9) * glint * 7.0;
  float pulse = 0.65 + 0.35 * sin(uTime * 26.0);
  totalEmissiveRadiance += (tileCol * 1.6 + 0.25) * vGlow * pulse; }`);
  };
  return mat;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _v = new THREE.Vector3();
const _col = new THREE.Color();

export default class Bodenlos extends Minigame {
  static meta = {
    id: 'bodenlos', title: 'Bodenlos', music: 'bodenlos', duration: DURATION,
    howto: ['Jede Fliese, die du betrittst, wackelt kurz und fällt dann in die Tiefe.', 'Fällst du durch, landest du eine Ebene tiefer – unter der letzten Ebene ist nur noch Himmel.', 'Bleib in Bewegung und spring über Löcher. Wer zuletzt noch steht, gewinnt!'],
    controls: { move: true, a: 'Springen', b: null },
  };

  // ---------- deterministic layout ---------------------------------------------------------
  layout() {
    const cells = [];
    const W = 2 * RINGS + 1;
    const map = new Int16Array(W * W).fill(-1);
    this.cellKey = (q, r) => (q + RINGS) * W + (r + RINGS);
    for (let r = -RINGS; r <= RINGS; r++) {
      for (let q = -RINGS; q <= RINGS; q++) {
        if (Math.abs(q + r) > RINGS) continue;
        map[this.cellKey(q, r)] = cells.length;
        cells.push({ q, r, x: HEX * SQ3 * (q + r / 2), z: HEX * 1.5 * r, ring: Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) });
      }
    }
    this.cellMap = map;
    const inGrid = (q, r) => Math.abs(q) <= RINGS && Math.abs(r) <= RINGS && Math.abs(q + r) <= RINGS;
    cells.forEach((c, i) => {
      c.i = i;
      c.nb = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].filter(([dq, dr]) => inGrid(c.q + dq, c.r + dr)).map(([dq, dr]) => map[this.cellKey(c.q + dq, c.r + dr)]);
    });
    cells.forEach((c) => {
      const set = new Set();
      for (const a of c.nb) for (const b of cells[a].nb) if (b !== c.i && !c.nb.includes(b)) set.add(b);
      c.nb2 = [...set];
    });
    this.cells = cells;
    this.NT = cells.length;
    // collapse wave: ripples outward from a random point
    const ox = (this.rand() - 0.5) * 6, oz = (this.rand() - 0.5) * 6;
    this.colDelay = cells.map((c) => 0.15 + Math.hypot(c.x - ox, c.z - oz) * 0.07 + this.rand() * 0.12);
  }

  cellAt(x, z) {
    const qf = ((SQ3 / 3) * x - z / 3) / HEX, rf = ((2 / 3) * z) / HEX, sf = -qf - rf;
    let q = Math.round(qf), r = Math.round(rf);
    const s = Math.round(sf);
    const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s - sf);
    if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
    if (Math.abs(q) > RINGS || Math.abs(r) > RINGS || Math.abs(q + r) > RINGS) return -1;
    return this.cellMap[this.cellKey(q, r)];
  }

  layerOf(y) { return clamp(Math.round(-y / GAP), 0, LAYERS - 1); }

  // State encoding: L[layer] = string, one char per tile ('1' solid, '0' gone); tr = flat list
  // [id, t, id, t, ...] of triggered tiles (id = layer * NT + tile); col[layer] = collapse time | -1.
  // trT mirrors tr as a lookup table (rebuilt every step / frame).
  syncTr() {
    const a = this.trT, tr = this.state.tr;
    a.fill(-1);
    for (let k = 0; k < tr.length; k += 2) a[tr[k]] = tr[k + 1];
  }

  // 0 = solid, 1 = triggered (still solid, progress in this._k), 2 = gone
  tileState(L, i, t) {
    const s = this.state;
    if (s.L[L].charCodeAt(i) === 48) return 2;
    let k = -1;
    const tr = this.trT[L * this.NT + i];
    if (tr >= 0) k = (t - tr) / TRIGGER;
    const c = s.col[L];
    if (c >= 0) { const kc = (t - c - this.colDelay[i]) / TRIGGER; if (kc > k) k = kc; }
    if (k >= 1) return 2;
    if (k >= 0) { this._k = k; return 1; }
    return 0;
  }

  initState() {
    this.layout();
    const p = [];
    const starts = this.n <= 2 ? [[-2.2, 0], [2.2, 0]] : [[-2.4, -2.1], [2.4, -2.1], [-2.4, 2.1], [2.4, 2.1]];
    for (let i = 0; i < this.n; i++) {
      const [x, z] = starts[i % starts.length];
      const m = makeMover(x, z, Math.atan2(-x, -z) + Math.PI, 0);
      m.yaw = Math.atan2(x, z) + Math.PI;
      m._tile = -1;
      p.push(m);
    }
    const one = '1'.repeat(this.NT);
    this.trT = new Float32Array(LAYERS * this.NT).fill(-1);
    return { t: 0, over: false, p, L: LY.map(() => one), tr: [], col: LY.map(() => -1), out: [], _outT: p.map(() => -1), ev: [] };
  }

  // tile bookkeeping must never be interpolated (a lerped id/time would make tiles flicker away)
  lerpState(a, b, t) {
    const o = deepLerp(a, b, t, '');
    o.tr = b.tr; o.col = b.col; o.L = b.L;
    return o;
  }

  // ---------- visuals -------------------------------------------------------------------------
  async build() {
    const scene = this.scene;
    const { rig } = setupStage(this.engine, scene, 'sunset', {
      sky: SKY, radius: 14, sunDir: [0.5, 0.78, 0.38], sunIntensity: 2.7, envIntensity: 0.95,
      envSky: { horizon: '#ffd8c8', bottom: '#d9b8ff', sun: '#fff0e0' }, fillColor: '#8fa0ff', groundColor: '#f0b8e0',
      fogColor: '#ffc8b4', fogNear: 70, fogFar: 260, rimIntensity: 1.1,
    });
    this.rig = rig;
    rig.fit(new THREE.Vector3(0, -GAP * 1.5, 0), 16.5);
    this.arena = { x: 0, y: -GAP * 0.8, z: 0, r: 9.5 };

    // tiles: one InstancedMesh per floor
    this.timeU = { value: 0 };
    this.focusU = { value: 0 };
    this.see = [];
    this.tileMeshes = [];
    const baseGeo = makeTileGeometry();
    for (let L = 0; L < LAYERS; L++) {
      const see = Array.from({ length: 4 }, () => new THREE.Vector4());
      this.see.push(see);
      const geo = baseGeo.clone();
      geo.setAttribute('aGlow', new THREE.InstancedBufferAttribute(new Float32Array(this.NT), 1).setUsage(THREE.DynamicDrawUsage));
      const mesh = new THREE.InstancedMesh(geo, makeTileMaterial({ value: see }, this.timeU, this.focusU), this.NT);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      const pal = PALETTES[L];
      for (let i = 0; i < this.NT; i++) {
        const c = this.cells[i];
        _m.makeTranslation(c.x, LY[L], c.z);
        mesh.setMatrixAt(i, _m);
        const ci = (((c.q - c.r) % 3) + 3) % 3;
        _col.set(pal[ci]);
        mesh.setColorAt(i, _col);
      }
      mesh.instanceColor.needsUpdate = true;
      scene.add(mesh);
      this.tileMeshes.push(mesh);
    }
    baseGeo.dispose();
    // render-side tile state: mode 0 rest, 1 triggered, 2 falling, 3 hidden
    this.rs = Array.from({ length: LAYERS }, () => this.cells.map(() => ({ mode: 0, t0: 0, spx: 0, spz: 0, dir: 1 })));
    this.renderInit = false;

    // scenery
    const r = this.rand;
    this.sea = makeCloudSea(-36, { lit: '#fff6ef', mid: '#ffd6cf', shadow: '#dcb4ec', gap: '#b49ae4' }, SKY.sunDir);
    scene.add(this.sea);
    this.puffs = makeCloudPuffs(r, Math.round(18 * Math.max(0.6, this.engine.tier.particles)), { lit: '#fff4ec', shadow: '#d6b0ec' });
    scene.add(this.puffs);
    const islandMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    this.islands = [];
    const nIsl = 8;
    for (let k = 0; k < nIsl; k++) {
      let a = (k / nIsl) * TAU + r() * 0.5;
      // keep the space between the gameplay camera (+z) and the floors free
      if (Math.sin(a) > 0.55) a += Math.PI * 0.55;
      const d = 36 + r() * 46, R = 2.4 + r() * 4.5;
      const geo = makeIsland(r, R);
      const m = new THREE.Mesh(geo, islandMat);
      m.position.set(Math.cos(a) * d, -14 + r() * 20, Math.sin(a) * d);
      m.rotation.y = r() * TAU;
      m.userData.base = m.position.y; m.userData.ph = r() * TAU;
      scene.add(m);
      this.islands.push(m);
    }
    this.glitter = makeGlitter(r, Math.round(260 * this.engine.tier.particles), this.engine.renderer.bufH / Math.max(1, this.engine.renderer.cssH));
    scene.add(this.glitter);

    this.addChars();
    this.engine.rig.frameArena(9.4, { pitch: 0.95, fov: 38, center: new THREE.Vector3(0, 0, 0) });
    this.engine.rig.update(0, true);
    this.engine.rig.lambda = 3;
    const pp = this.engine.post.params;
    pp.bloomStrength = 0.5; pp.bloomThreshold = 1.0; pp.exposure = 1.02; pp.saturation = 1.1; pp.contrast = 1.05; pp.vignette = 0.3;

    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this.world = { ground: (x, z, maxY, p) => this.groundAt(x, z, maxY, p), killY: KILL_Y };
    this.fallers = this.players.map(() => null);
    this.abandon = LY.map(() => 0);
    this.sndBudget = 0;
    this.camPts = [];
    for (let k = 0; k < 20; k++) this.camPts.push({ x: 0, y: 0, z: 0 });
  }

  groundAt(x, z, maxY, p) {
    const t = this.state.t;
    for (let L = 0; L < LAYERS; L++) {
      const top = LY[L];
      if (top > maxY) continue;
      let i = this.cellAt(x, z);
      if (i >= 0 && this.tileState(L, i, t) === 2) i = -1;
      if (i < 0) {
        // small ledge grace so a toe on the tile still counts
        for (let k = 0; k < 6; k++) {
          const a = k * (TAU / 6) + 0.52;
          const j = this.cellAt(x + Math.cos(a) * 0.24, z + Math.sin(a) * 0.24);
          if (j >= 0 && this.tileState(L, j, t) !== 2) { i = j; break; }
        }
      }
      if (i >= 0) { if (p) p._tile = L * this.NT + i; return top; }
    }
    if (p) p._tile = -1;
    return null;
  }

  // ---------- simulation (host) -------------------------------------------------------------
  step(dt, inputs) {
    const s = this.state;
    const t = s.t, NT = this.NT, tr = s.tr;
    this.syncTr();
    // triggered tiles that have run out drop for good
    for (let k = tr.length - 2; k >= 0; k -= 2) {
      if (t - tr[k + 1] >= TRIGGER) {
        const id = tr[k], L = Math.floor(id / NT), i = id % NT;
        s.L[L] = s.L[L].slice(0, i) + '0' + s.L[L].slice(i + 1);
        tr.splice(k, 2);
        this.trT[id] = -1;
      }
    }
    const ev = this._ev || (this._ev = []);
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      if (!p.alive) continue;
      ev.length = 0;
      stepMover(p, inputs[i], dt, this.world, CFG, ev);
      for (const e of ev) {
        if (e === 'jump') this.emit('jump', i);
        else if (e === 'land') {
          const L = this.layerOf(p.y);
          this.emit('land', [i, Math.round(-(p.landV || 0))]);
          if (L > (p._maxL ?? 0)) { p._maxL = L; this.emit('layer', [i, L]); }
        } else if (e === 'fall') { s.out.push(i); s._outT[i] = t; this.emit('fall', i); }
      }
      if (p.alive && p.gr && p._tile >= 0) {
        const L = Math.floor(p._tile / NT), ti = p._tile % NT;
        if (this.tileState(L, ti, t) === 0) { tr.push(p._tile, t); this.trT[p._tile] = t; }
      }
    }
    collidePlayers(s.p, CFG, (i, j, strength) => { if (strength > 5) this.emit('hit', [i, j]); });
    // floors nobody can reach any more collapse in a wave
    for (let L = 0; L < LAYERS - 1; L++) {
      if (s.col[L] >= 0) continue;
      let occupied = false;
      for (const p of s.p) if (p.alive && p.y > LY[L] - 1.2) { occupied = true; break; }
      if (occupied) { this.abandon[L] = 0; continue; }
      this.abandon[L] += dt;
      if (this.abandon[L] > 0.7) { s.col[L] = t; this.emit('collapse', L); }
    }
    const alive = s.p.reduce((a, p) => a + (p.alive ? 1 : 0), 0);
    if ((this.n > 1 && alive <= 1) || alive === 0 || t >= DURATION) s.over = true;
  }

  // ---------- bots ------------------------------------------------------------------------------
  pathHoles(L, x0, z0, x1, z1, t) {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(d / 0.5));
    let holes = 0;
    for (let k = 1; k <= steps; k++) {
      const f = k / steps;
      const c = this.cellAt(x0 + (x1 - x0) * f, z0 + (z1 - z0) * f);
      const st = c < 0 ? 2 : this.tileState(L, c, t);
      if (st === 2) holes++; else if (st === 1) holes += 0.4;
    }
    return holes;
  }

  pickTarget(i, L, cur) {
    const s = this.state, p = s.p[i], b = this.brains[i], t = s.t;
    const skill = b.skill;
    let best = -1, bestS = -1e9;
    for (let j = 0; j < this.NT; j++) {
      if (j === cur || this.tileState(L, j, t) !== 0) continue;
      const c = this.cells[j];
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d > 6 || d < 1.4) continue;
      let dens = 0;
      for (const k of c.nb) if (this.tileState(L, k, t) === 0) dens += 1;
      for (const k of c.nb2) if (this.tileState(L, k, t) === 0) dens += 0.35;
      let crowd = 0;
      for (let o = 0; o < this.n; o++) {
        if (o === i) continue;
        const q = s.p[o];
        if (!q.alive || this.layerOf(q.y) !== L) continue;
        const dd = Math.hypot(q.x - c.x, q.z - c.z);
        if (dd < 3.4) crowd += 3.4 - dd;
      }
      const holes = this.pathHoles(L, p.x, p.z, c.x, c.z, t);
      const sc = dens - d * 0.22 - crowd * (0.5 + skill) - (c.ring === RINGS ? 0.6 + skill : 0) - holes * (1.5 + skill * 4) + this.simRand() * (1.8 - skill * 1.4);
      if (sc > bestS) { bestS = sc; best = j; }
    }
    b.mem.score = bestS;
    return best;
  }

  // is the spot (x, z) on floor L a safe place to land (solid, not near the end of its timer)?
  safeAt(L, x, z, t) {
    const c = this.cellAt(x, z);
    if (c < 0) return false;
    const st = this.tileState(L, c, t);
    return st === 0 || (st === 1 && this._k < 0.3);
  }

  botInput(i, dt) {
    const s = this.state, p = s.p[i], b = this.brains[i];
    if (!p.alive) return null;
    const t = s.t, skill = b.skill, m = b.mem;
    const out = { x: 0, y: 0, a: false, b: false, aP: false, bP: false };
    const rethink = b.tick(dt);
    m.hold = Math.max(0, (m.hold || 0) - dt);
    m.hopCd = Math.max(0, (m.hopCd || 0) - dt);
    if (!p.gr) {
      if (m.tx !== undefined) { const v = steer(p, m.tx, m.tz, 0.25); out.x = v.x; out.y = v.y; }
      out.a = m.hold > 0;
      return out;
    }
    const L = this.layerOf(p.y);
    const cur = this.cellAt(p.x, p.z);
    const curSt = cur < 0 ? 2 : this.tileState(L, cur, t);
    const curK = curSt === 1 ? this._k : 0;
    const valid = m.tgt >= 0 && m.tL === L && this.tileState(L, m.tgt, t) === 0;
    const reached = valid && Math.hypot(this.cells[m.tgt].x - p.x, this.cells[m.tgt].z - p.z) < 0.7;
    if (!valid || reached || (rethink && this.simRand() < 0.25)) {
      m.tgt = this.pickTarget(i, L, cur); m.tL = L; m.drop = false;
      // nothing good left on this floor: drop through a hole above a good spot of the floor below
      if ((m.tgt < 0 || m.score < 1.5) && L < LAYERS - 1 && this.simRand() < 0.25 + skill * 0.6) {
        let bestH = -1, bs = -1e9;
        for (let j = 0; j < this.NT; j++) {
          if (this.tileState(L, j, t) !== 2 || this.tileState(L + 1, j, t) !== 0) continue;
          const c = this.cells[j];
          let dens = 0; for (const k of c.nb) if (this.tileState(L + 1, k, t) === 0) dens++;
          const sc = dens - Math.hypot(c.x - p.x, c.z - p.z) * 0.45;
          if (sc > bs) { bs = sc; bestH = j; }
        }
        if (bestH >= 0 && bs > 2) { m.tgt = bestH; m.drop = true; }
      }
    }
    let gx = 0, gz = 0;
    if (m.tgt >= 0) {
      const c = this.cells[m.tgt];
      m.tx = c.x; m.tz = c.z;
      const v = steer(p, c.x, c.z, 0.3);
      gx = v.x; gz = v.y;
    } else {
      const v = steer(p, 0, 0, 1); gx = v.x; gz = v.y;
    }
    // walk calmly to save tiles (good players do), hurry when the own tile is about to drop
    let mag = m.drop ? 1 : 0.5 + (1 - skill) * 0.42;
    if (curK > 0.45 || curSt === 2) mag = 1;
    let gl = Math.hypot(gx, gz);
    if (gl > 0.2 && !m.drop) {
      const dx = gx / gl, dz = gz / gl;
      // look ahead for holes / tiles that are about to drop
      const look = 0.55 + skill * 0.75;
      const ac = this.cellAt(p.x + dx * look, p.z + dz * look);
      const st = ac < 0 ? 2 : this.tileState(L, ac, t);
      const bad = st === 2 || (st === 1 && this._k > 0.5);
      const land = 0.66 * CFG.speed;
      if (bad) {
        if (m.seen === undefined) m.seen = t + b.reaction() * (1.2 - skill * 0.5);
        if (t >= m.seen) {
          if (this.safeAt(L, p.x + dx * land, p.z + dz * land, t) && b.chance(0.3 + skill * 0.7)) {
            out.a = out.aP = true; m.hold = 0.32; m.tx = p.x + dx * land; m.tz = p.z + dz * land; mag = 1; m.hopCd = 0.5;
          } else if (b.chance(0.35 + skill * 0.65)) {
            m.tgt = -1; gx = -dz; gz = dx;               // sidestep and choose something else
            if (this.simRand() < 0.5) { gx = -gx; gz = -gz; }
          }
          m.seen = undefined;
        }
      } else {
        m.seen = undefined;
        // tile-saving hops: one landing instead of two or three steps
        if (m.hopCd <= 0 && this.simRand() < dt * (0.3 + skill * 1.6) && this.safeAt(L, p.x + dx * land, p.z + dz * land, t)) {
          out.a = out.aP = true; m.hold = 0.25; m.tx = p.x + dx * land; m.tz = p.z + dz * land; mag = 1; m.hopCd = 0.45;
        }
      }
    }
    gl = Math.hypot(gx, gz);
    if (gl > 1e-4) { const k = Math.min(1, gl) * mag / gl; gx *= k; gz *= k; }
    const noise = (1 - skill) * 0.3;
    out.x = clamp(gx + (this.simRand() - 0.5) * noise, -1, 1);
    out.y = clamp(gz + (this.simRand() - 0.5) * noise, -1, 1);
    return out;
  }

  // ---------- rendering (all peers) -------------------------------------------------------
  render(dt) {
    const s = this.state, t = s.t;
    this.syncTr();
    this._dt = dt;
    this.timeU.value += dt;
    this.sea.material.uniforms.time.value += dt;
    this.puffs.material.uniforms.time.value += dt;
    this.glitter.material.uniforms.time.value += dt;
    this.sndBudget = Math.min(6, this.sndBudget + dt * 10);
    for (const isl of this.islands) { isl.position.y = isl.userData.base + Math.sin(this.time * 0.35 + isl.userData.ph) * 0.8; isl.rotation.y += dt * 0.02; }

    // tiles
    for (let L = 0; L < LAYERS; L++) {
      const mesh = this.tileMeshes[L];
      const glow = mesh.geometry.attributes.aGlow;
      let dirty = false, gdirty = false;
      for (let i = 0; i < this.NT; i++) {
        const st = this.tileState(L, i, t);
        const rs = this.rs[L][i];
        const c = this.cells[i];
        if (st === 2) {
          if (rs.mode <= 1) {
            if (this.renderInit) { rs.mode = 2; rs.t0 = this.time; rs.spx = (this.hash(L, i) - 0.5) * 5; rs.spz = (this.hash(i, L + 7) - 0.5) * 5; this.onTileDrop(L, i); }
            else { rs.mode = 3; _m.makeScale(0, 0, 0); mesh.setMatrixAt(i, _m); dirty = true; }
          }
        } else if (st === 1) {
          if (rs.mode === 0) { rs.mode = 1; this.onTileTrigger(L, i); }
        }
        if (rs.mode === 1) {
          const k = this._k;
          const w = 0.03 + k * 0.07;
          _p.set(c.x + Math.sin(this.time * 47 + i) * w * 0.5, LY[L] - k * 0.07 + Math.sin(this.time * 31 + i * 3) * 0.015, c.z + Math.cos(this.time * 43 + i) * w * 0.5);
          _e.set(Math.sin(this.time * 39 + i) * w * 0.6, 0, Math.cos(this.time * 35 + i) * w * 0.6);
          _q.setFromEuler(_e);
          const sc = 1 + Math.sin(k * Math.PI) * 0.04;
          _s.set(sc, 1, sc);
          _m.compose(_p, _q, _s);
          mesh.setMatrixAt(i, _m);
          glow.array[i] = 0.25 + k * 0.75; gdirty = true; dirty = true;
        } else if (rs.mode === 2) {
          const e = this.time - rs.t0;
          if (e > 1.35) { rs.mode = 3; _m.makeScale(0, 0, 0); glow.array[i] = 0; }
          else {
            const pop = e < 0.08 ? 1 + e * 1.5 : Math.max(0, 1.12 - (e - 0.08) * 0.85);
            _p.set(c.x + rs.spx * e * 0.25, LY[L] - 0.5 * 26 * e * e - e * 1.2, c.z + rs.spz * e * 0.25);
            _e.set(rs.spz * e * 0.5, 0, -rs.spx * e * 0.5);
            _q.setFromEuler(_e);
            _s.setScalar(pop);
            _m.compose(_p, _q, _s);
            glow.array[i] = Math.max(0, 1 - e * 3);
          }
          mesh.setMatrixAt(i, _m);
          dirty = true; gdirty = true;
        }
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
      if (gdirty) glow.needsUpdate = true;
    }
    this.renderInit = true;

    // characters
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      const c = this.chars[i];
      if (p.alive) { this.fallers[i] = null; this.syncChar(i, p, dt); continue; }
      let f = this.fallers[i];
      if (!f) f = this.fallers[i] = { x: p.x, y: p.y, z: p.z, vy: Math.min(p.vy, -6), vx: p.vx * 0.3, vz: p.vz * 0.3, puff: false };
      f.vy = Math.max(-40, f.vy - 30 * dt); f.y += f.vy * dt; f.x += f.vx * dt; f.z += f.vz * dt;
      const st = c.state;
      st.x = f.x; st.y = f.y; st.z = f.z; st.vx = 0; st.vz = 0; st.vy = f.vy; st.grounded = false; st.groundY = null; st.anim = 'fall';
      if (f.y > -34) { c.setVisible(true); c.update(dt, st); }
      else {
        if (!f.puff) { f.puff = true; this.engine.fx.burst('smoke', f.x, -34, f.z, { count: 10, color: [0xffffff, 0xffe0f0], speed: [1, 3], up: 2, size: [2, 3.5], sizeEnd: 6, life: [1, 1.8], alpha: 0.8, gravity: 0.5, drag: 1.2, intensity: 1.1 }); }
        c.setVisible(false);
      }
    }

    // see-through holes in floors above players on lower floors
    this.updateSee(s);

    // camera
    if (this.phase !== 'intro') this.frameCamera(s);
    if (this.playing) {
      let alive = 0; for (const p of s.p) if (p.alive) alive++;
      if (!this._intense && (DURATION - t < 15 || (alive <= 2 && this.n > 2))) { this._intense = true; this.audio?.songIntensity(1); }
    }
  }

  // intro: a slow orbit that shows the whole stack of floors floating in the sky
  introCamera(t) {
    const pts = this.camPts;
    let n = 0;
    const Rc = RINGS * HEX * SQ3 + TILE_R;
    for (const y of [0.6, LY[LAYERS - 1] - 0.6]) {
      for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU; const q = pts[n++]; q.x = Math.cos(a) * Rc; q.y = y; q.z = Math.sin(a) * Rc; }
    }
    this.engine.rig.frame(pts.slice(0, n), { yaw: 0.5 + t * 0.08, pitch: 0.36, fov: 40, margin: 0.4, pad: 0.04, padTop: 0.12, minDist: 10, maxDist: 90 });
  }

  hash(a, b) { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); }

  updateSee(s) {
    const cam = this.engine.camera, r = this.engine.renderer;
    const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    for (let L = 0; L < LAYERS; L++) {
      const arr = this.see[L];
      let k = 0;
      if (L < LAYERS - 1) {
        for (let i = 0; i < this.n && k < 4; i++) {
          const p = s.p[i];
          if (!p.alive || p.y > LY[L] - 1.5) continue;
          _v.set(p.x, p.y + 0.75, p.z);
          const dist = _v.distanceTo(cam.position);
          _v.project(cam);
          if (_v.z > 1) continue;
          const rad = (2.7 / (dist * tanH)) * (r.bufH / 2);
          arr[k++].set((_v.x * 0.5 + 0.5) * r.bufW, (_v.y * 0.5 + 0.5) * r.bufH, rad, 1);
        }
      }
      for (; k < 4; k++) arr[k].set(0, 0, 0, 0);
    }
  }

  frameCamera(s) {
    let top = LAYERS - 1, any = false;
    for (const p of s.p) if (p.alive) { top = Math.min(top, this.layerOf(p.y)); any = true; }
    if (!any) top = 0;
    const pts = this.camPts;
    let n = 0;
    // board outline: 6 corners + 6 edge midpoints of the big hexagon
    const Rc = RINGS * HEX * SQ3 + TILE_R * 0.4, Re = RINGS * HEX * 1.5 + TILE_R * 0.7;
    for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU, R = k % 2 ? Re : Rc; const q = pts[n++]; q.x = Math.cos(a) * R; q.y = LY[top]; q.z = Math.sin(a) * R; }
    for (const p of s.p) { if (!p.alive) continue; const q = pts[n++]; q.x = p.x; q.y = p.y + 1.5; q.z = p.z; }
    this.focusU.value += (LY[top] - this.focusU.value) * Math.min(1, this._dt * 3);
    this.engine.rig.frame(pts.slice(0, n), { pitch: 1.04, fov: 38, margin: 0.5, minDist: 12, maxDist: 60, padTop: 0.1 });
  }

  onTileTrigger(L, i) {
    if (this.sndBudget >= 1) { this.sndBudget -= 1; this.audio?.sfx('pop', { x: this.cells[i].x, vol: 0.16, pitch: 1.1 + this.hash(i, L) * 0.5 }); }
  }

  onTileDrop(L, i) {
    const c = this.cells[i];
    const col = new THREE.Color(PALETTES[L][(((c.q - c.r) % 3) + 3) % 3]).getHex();
    this.engine.fx.burst('spark', c.x, LY[L] - 0.1, c.z, { count: 7, color: [col, 0xffffff], speed: [1, 3], up: 1.5, size: [0.1, 0.22], life: [0.4, 0.8], gravity: -10, intensity: 1.6, jitter: 1.2 });
    if (this.sndBudget >= 1) { this.sndBudget -= 1; this.audio?.sfx('crumble', { x: c.x, vol: 0.22, pitch: 1 + this.hash(L, i) * 0.4 }); }
  }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio;
    switch (type) {
      case 'jump': { const p = s.p[d]; a?.sfx('jump', { x: p.x, vol: 0.45 }); break; }
      case 'land': {
        const p = s.p[d[0]];
        const L = this.layerOf(p.y);
        fx.dust(p.x, p.y, p.z, 4, new THREE.Color(PALETTES[L][0]).lerp(new THREE.Color(1, 1, 1), 0.6).getHex(), 0.7);
        if (d[1] > 6) a?.sfx('land', { x: p.x, vol: Math.min(1, d[1] / 20) });
        break;
      }
      case 'layer': {
        const p = s.p[d[0]];
        fx.burst('star', p.x, p.y + 0.5, p.z, { count: 8, color: 0xffffff, speed: [2, 4], size: [0.25, 0.4], life: [0.3, 0.6], intensity: 2 });
        this.engine.rig.shake(0.18);
        a?.sfx('boing', { x: p.x, vol: 0.6 });
        break;
      }
      case 'hit': {
        const p1 = s.p[d[0]], p2 = s.p[d[1]];
        const x = (p1.x + p2.x) / 2, z = (p1.z + p2.z) / 2;
        fx.burst('star', x, p1.y + 1, z, { count: 4, color: 0xffffff, speed: [2, 4], size: [0.2, 0.35], life: [0.2, 0.4], intensity: 2 });
        a?.sfx('bump', { x, vol: 0.5 });
        break;
      }
      case 'collapse': {
        this.engine.rig.shake(0.3);
        a?.sfx('collapse', { vol: 0.7 });
        this.ctx.app?.ui?.feed(`Ebene ${d + 1} stürzt ein!`, '#ffc83a');
        break;
      }
      case 'fall': {
        const p = s.p[d];
        a?.sfx('fallout', { x: p.x, vol: 0.9 });
        this.engine.rig.shake(0.2);
        this.ctx.app?.ui?.feed(`${this.players[d].name} ist ins Bodenlose gestürzt!`, this.players[d].color);
        break;
      }
      default: break;
    }
  }

  hud() {
    const s = this.state;
    return {
      timer: Math.max(0, DURATION - s.t),
      status: s.p.map((p) => (p.alive ? '' : 'out')),
      scores: s.p.map((p, i) => (p.alive ? `Ebene ${this.layerOf(p.y) + 1}` : `${this.n - s.out.indexOf(i)}.`)),
    };
  }

  finishText() {
    const s = this.state;
    const alive = s.p.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
    if (alive.length === 1) return `${this.players[alive[0]].name} gewinnt!`;
    if (alive.length === 0) return 'Alle abgestürzt!';
    return 'Zeit um!';
  }

  results() {
    const s = this.state;
    const keys = s.p.map((p, i) => (p.alive ? 1000 - this.layerOf(p.y) : s._outT[i]));
    return Minigame.rankBy(keys, true);
  }
}
