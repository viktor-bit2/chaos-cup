// Lava steigt: everyone climbs the same course of rock platforms in front of a rock spire inside a
// volcano crater while the lava rises – slowly at first, then faster and faster (and it never lags
// far behind the leader, so the whole pack stays on one screen). Touch the lava and you are out.
// Last one standing wins; at the end of the time the survivors are ranked by height.
import * as THREE from 'three';
import { Minigame, deepLerp } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, steer, MOVE_DEFAULTS, BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { clamp, TAU, makeNoise2D } from '../engine/util.js';
import { addHeat, makeLavaSea, makeCraterWall, makeSpire, makeLavafalls, makeEmbers } from './lava/scenery.js';

const DURATION = 90;
const TIERS = 132;                      // ~200 m: nobody out-climbs the late lava surge
const COL = 6.8;                        // horizontal spacing of the "brick" pattern
const LEDGE_HX = 4.9;
const SHAKE = 0.85, GONE = 3.6;         // crumbling platforms: shake time, then gone for that long
const LAVA0 = -4.5;
const LEAD_GAP = 12;                    // the lava never stays much more than this below the leader
const SURGE_T = 48;                     // from here on the lava accelerates much faster
const SPIRE_Z = -4.6;
const CFG = { ...MOVE_DEFAULTS, speed: 6.4, airAccel: 30, jumpButton: 'a', dashButton: null, knock: 8, restitution: 0.5 };
const JV = CFG.jumpVel, GR = -CFG.gravity;
const MARGIN = 0.24;                    // you may stand a little beyond the visible edge
const KIND_NORMAL = 0, KIND_MOVE = 1, KIND_CRUMBLE = 2;
const SLOTS = 120;                      // platform instances drawn per frame (window around the action)

// time until the feet are back at height dy (descending branch of the jump parabola)
function airTime(dy) {
  const d = JV * JV - 2 * GR * dy;
  return d < 0 ? -1 : (JV + Math.sqrt(d)) / GR;
}

// Unit rock slab: flat top (y = 0) with a soft bevel and a rocky underside tapering to a point.
// Footprint: superellipse (rounded square) with half-size 0.5.
function makeSlabGeometry() {
  const SEG = 26;
  const rings = [[0, 0], [0.84, 0], [0.96, -0.04], [1.0, -0.13], [0.97, -0.27], [0.85, -0.43], [0.65, -0.62], [0.42, -0.82], [0.2, -1.0], [0, -1.1]];
  const noise = makeNoise2D(77);
  const P = [], idx = [];
  const start = [];
  for (let j = 0; j < rings.length; j++) {
    const [s, y] = rings[j];
    start.push(P.length / 3);
    if (s === 0) { P.push(0, y, 0); continue; }
    for (let i = 0; i < SEG; i++) {
      const a = (i / SEG) * TAU;
      const c = Math.cos(a), sn = Math.sin(a);
      const r = Math.pow(Math.pow(Math.abs(c), 4) + Math.pow(Math.abs(sn), 4), -0.25) * 0.5 * s;
      let k = 1, dy = 0;
      if (j >= 4) { k = 1 + (noise(c * 2 + j * 0.7, sn * 2 + j) - 0.5) * 0.34; dy = (noise(a * 3, j * 1.7) - 0.5) * 0.12; }
      P.push(c * r * k, y + dy, sn * r * k);
    }
  }
  for (let j = 0; j < rings.length - 1; j++) {
    const a0 = start[j], a1 = start[j + 1];
    const s0 = rings[j][0], s1 = rings[j + 1][0];
    for (let i = 0; i < SEG; i++) {
      const i2 = (i + 1) % SEG;
      if (s0 === 0) idx.push(a0, a1 + i2, a1 + i);
      else if (s1 === 0) idx.push(a0 + i, a0 + i2, a1);
      else { idx.push(a0 + i, a0 + i2, a1 + i2); idx.push(a0 + i, a1 + i2, a1 + i); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Platform look: basalt sides with glowing magma veins, warm rock top. Moving platforms: violet
// magic rock with a glowing rim and runes. Crumbling: sandstone with cracks that flare up.
const PLAT_SHADER = {
  vDecl: 'attribute float aKind; attribute float aCrack; varying float vKind; varying float vCrack; varying vec3 vLP;',
  vMain: 'vKind = aKind; vCrack = aCrack; vLP = position;',
  fDecl: 'varying float vKind; varying float vCrack; varying vec3 vLP;',
  fColor: `{ float top = smoothstep(-0.12, -0.03, vLP.y);
    float mv = step(0.5, vKind) * (1.0 - step(1.5, vKind));
    float crum = step(1.5, vKind);
    float n1 = lfbm(vLP.xz * 6.0 + vLP.y * 2.0);
    float n2 = lfbm(vLP.xz * 17.0 + 4.0);
    vec3 side = mix(vec3(0.07, 0.045, 0.06), vec3(0.2, 0.12, 0.12), lfbm(vLP.xz * 3.0 + vLP.y * 5.0 + 3.0));
    side = mix(side, vec3(0.08, 0.05, 0.16) + vec3(0.07, 0.04, 0.12) * n1, mv);
    float r = max(abs(vLP.x), abs(vLP.z));
    vec3 topc = diffuseColor.rgb * (0.8 + 0.32 * n1) * (0.9 + 0.2 * n2);
    topc *= 1.0 + 0.25 * smoothstep(0.34, 0.46, r);
    float crl = 1.0 - smoothstep(0.0, 0.035, abs(lfbm(vLP.xz * 7.0 + 5.0) - 0.5));
    topc *= 1.0 - crum * crl * 0.75;
    diffuseColor.rgb = mix(side, topc, top); }`,
  fEmissive: `{ float side = 1.0 - smoothstep(-0.2, -0.07, vLP.y);
    float mv = step(0.5, vKind) * (1.0 - step(1.5, vKind));
    float crum = step(1.5, vKind);
    float pulse = 0.55 + 0.45 * sin(uTime * 26.0);
    float v = lfbm(vLP.xz * 5.0 + vec2(vLP.y * 3.0, 1.7));
    float vein = (1.0 - smoothstep(0.0, 0.03, abs(v - 0.5))) * side;
    totalEmissiveRadiance += vec3(1.0, 0.3, 0.05) * vein * (1.0 - mv) * (0.75 + crum * vCrack * 3.0 * pulse);
    totalEmissiveRadiance += vec3(0.55, 0.22, 1.0) * vein * mv * 1.1;
    float cr = 1.0 - smoothstep(0.0, 0.03, abs(lfbm(vLP.xz * 7.0 + 5.0) - 0.5));
    totalEmissiveRadiance += vec3(1.0, 0.38, 0.06) * cr * crum * (1.0 - side) * (0.18 + vCrack * 3.0 * pulse);
    float rim = smoothstep(0.4, 0.48, max(abs(vLP.x), abs(vLP.z))) * smoothstep(-0.2, -0.03, vLP.y);
    totalEmissiveRadiance += vec3(0.7, 0.32, 1.0) * rim * mv * (0.8 + 0.3 * sin(uTime * 4.0));
    float rune = smoothstep(0.66, 0.71, lvn(vLP.xz * 9.0 + 2.0)) * (1.0 - side);
    totalEmissiveRadiance += vec3(0.62, 0.3, 1.0) * rune * mv * 0.75; }`,
};

function hash1(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();
const _ctr = new THREE.Vector3();

export default class LavaSteigt extends Minigame {
  static meta = {
    id: 'lava', title: 'Lava steigt', music: 'lava', duration: DURATION,
    howto: ['Die Lava steigt – und wird immer schneller! Springt von Fels zu Fels nach oben.', 'Lila Felsen bewegen sich, rissige Felsen zerbröseln kurz nach der Landung.', 'Wer die Lava berührt, ist raus. Wer am längsten überlebt, gewinnt!'],
    controls: { move: true, a: 'Springen', b: null },
  };

  // ---------- deterministic layout ---------------------------------------------------------
  layout() {
    const r = this.rand;
    const plats = [];
    const tiers = [];
    const tierY = [];
    // tier 0: the starting ledge
    plats.push({ id: 0, tier: 0, x: 0, z: 0.3, y: 0, hx: LEDGE_HX, hz: 2.2, kind: KIND_NORMAL, sy: 1.3, amp: 0, w: 0, ph: 0, rot: 0 });
    tiers.push([0]); tierY.push(0);
    let y = 0;
    let lastMissing = -9;
    for (let k = 1; k <= TIERS; k++) {
      const diff = Math.min(1, k / 60);
      y += k === 1 ? 1.5 : 1.4 + r() * (0.2 + diff * 0.15);
      const two = k % 2 === 0;           // tier 1 uses the wide pattern, tier 2 the offset one, ...
      const ledge = two && k % 16 === 0; // every ~25 m a wide ledge to regroup (and to bump around on)
      const xs = ledge ? [0] : two ? [-COL / 2, COL / 2] : [-COL, 0, COL];
      let missing = -1;
      if (!two && k > 7 && k - lastMissing > 2 && r() < 0.18 + diff * 0.17) missing = Math.floor(r() * 3);
      if (k === 1) missing = 1;          // nothing right above the start ledge
      if (missing >= 0) lastMissing = k;
      const row = [];
      for (let l = 0; l < xs.length; l++) {
        if (l === missing) continue;
        const hx = 1.42 - diff * 0.32 + r() * 0.22;
        const hz = 1.25 - diff * 0.15 + r() * 0.2;
        const id = plats.length;
        let kind = KIND_NORMAL;
        const roll = r();
        if (!ledge && k >= 5 && roll < 0.12 + diff * 0.12) kind = KIND_MOVE;
        else if (!ledge && k >= 3 && roll > 1 - (0.1 + diff * 0.14)) kind = KIND_CRUMBLE;
        const P = {
          id, tier: k, x: xs[l] + (r() - 0.5) * 0.7, z: (r() - 0.5) * 1.0, y, hx, hz, kind,
          sy: kind === KIND_MOVE ? 0.5 : 0.55 + r() * 0.25, amp: 0, w: 0, ph: 0, rot: r() < 0.5 ? 0 : Math.PI,
        };
        if (ledge) { P.x = (P.x - xs[l]) * 0.6; P.hx = COL / 2 + 0.85; P.hz = 1.55; P.z = 0; P.sy = 0.85; }
        if (k === 1) P.x = (l === 0 ? -1 : 1) * (LEDGE_HX + hx + 0.3);
        if (kind === KIND_MOVE) { P.amp = 0.9 + r() * 0.6; P.w = 0.75 + r() * 0.45; P.ph = r() * TAU; }
        plats.push(P);
        row.push(id);
      }
      tiers.push(row); tierY.push(y);
    }
    this.plats = plats;
    this.tiers = tiers;
    this.tierY = tierY;
    this.topY = y;
    // bot graph: reachable platforms one tier up and on the same tier
    for (const P of plats) {
      P.up = []; P.side = [];
      for (const kk of [P.tier + 1, P.tier]) {
        if (kk >= tiers.length) continue;
        for (const id of tiers[kk]) {
          if (id === P.id) continue;
          const Q = plats[id];
          const gap = Math.max(0, Math.abs(Q.x - P.x) - P.hx - Q.hx - Q.amp - P.amp);
          if (kk > P.tier && gap < 2.3) P.up.push(id);
          else if (kk === P.tier && gap < 3.4) P.side.push(id);
        }
      }
    }
    // never leave a platform whose only ways up all crumble
    for (const P of plats) {
      if (P.up.length && P.up.every((id) => plats[id].kind === KIND_CRUMBLE)) plats[P.up[0]].kind = KIND_NORMAL;
    }
  }

  platX(P, t) { return P.kind === KIND_MOVE ? P.x + Math.sin(t * P.w + P.ph) * P.amp : P.x; }

  // crumbling bookkeeping: state.cr = flat [id, t0, ...]; crT = lookup table rebuilt per step / frame
  syncCr() {
    const a = this.crT, cr = this.state.cr;
    a.fill(-1);
    for (let k = 0; k < cr.length; k += 2) a[cr[k]] = cr[k + 1];
  }

  solid(id, t) {
    const t0 = this.crT[id];
    if (t0 < 0) return true;
    const age = t - t0;
    return age < SHAKE || age >= SHAKE + GONE;
  }

  inside(P, px, x, z, m = MARGIN) {
    const ux = Math.abs(x - px) / (P.hx + m), uz = Math.abs(z - P.z) / (P.hz + m);
    return ux * ux * ux * ux + uz * uz * uz * uz <= 1;
  }

  // highest tier index whose height is <= y
  tierBelow(y) {
    const ty = this.tierY;
    let lo = 0, hi = ty.length - 1;
    if (y < ty[0]) return -1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ty[mid] <= y) lo = mid; else hi = mid - 1; }
    return lo;
  }

  groundAt(x, z, maxY, p) {
    const s = this.state, t = s.t, lava = s.lava;
    for (let k = this.tierBelow(maxY); k >= 0; k--) {
      const ty = this.tierY[k];
      if (ty < lava - 0.05) break;
      for (const id of this.tiers[k]) {
        const P = this.plats[id];
        if (!this.solid(id, t)) continue;
        if (this.inside(P, this.platX(P, t), x, z)) { if (p) p._plat = id; return ty; }
      }
    }
    if (p) p._plat = -1;
    return null;
  }

  initState() {
    this.layout();
    this.crT = new Float32Array(this.plats.length).fill(-1);
    const p = [];
    const xs = this.n <= 2 ? [-1.6, 1.6] : this.n === 3 ? [-2.6, 0, 2.6] : [-3.3, -1.1, 1.1, 3.3];
    for (let i = 0; i < this.n; i++) {
      const m = makeMover(xs[i], 0.6, 0, 0);
      m._plat = 0;
      p.push(m);
    }
    return { t: 0, over: false, lava: LAVA0, p, cr: [], out: [], _outT: p.map(() => -1), ev: [] };
  }

  lerpState(a, b, t) {
    const o = deepLerp(a, b, t, '');
    o.cr = b.cr;
    return o;
  }

  // ---------- visuals -------------------------------------------------------------------------
  async build() {
    const scene = this.scene;
    const { rig } = setupStage(this.engine, scene, 'volcano', {
      sky: { top: '#1c0a22', horizon: '#ff6a2a', bottom: '#ff4a12', clouds: 0 },
      sunDir: [0.32, 0.86, 0.62], sunIntensity: 2.0, sunColor: '#ffe0c4',
      hemiSky: '#6a4a9a', hemiGround: '#ff5a1a', hemiIntensity: 0.7,
      rimColor: '#ff9a50', rimIntensity: 1.4,
      envIntensity: 0.5, envSky: { top: '#3a1a3a', horizon: '#ff7a3a', bottom: '#ff5a14' },
      fogColor: '#2a0c18', fogNear: 30, fogFar: 110, radius: 15,
    });
    this.lightRig = rig;
    this.u = { uLava: { value: LAVA0 }, uTime: { value: 0 } };
    this.arena = { x: 0, y: 3, z: 0, r: 9 };

    // platforms: one instanced mesh drawn through a sliding window of slots
    const geo = makeSlabGeometry();
    geo.setAttribute('aKind', new THREE.InstancedBufferAttribute(new Float32Array(SLOTS), 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aCrack', new THREE.InstancedBufferAttribute(new Float32Array(SLOTS), 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
    addHeat(mat, this.u, 'lavaPlat', PLAT_SHADER, 1.0);
    const mesh = new THREE.InstancedMesh(geo, mat, SLOTS);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, _c.set(0xffffff));
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    scene.add(mesh);
    this.platMesh = mesh;
    this.aKind = geo.attributes.aKind;
    this.aCrack = geo.attributes.aCrack;
    // per-platform top colour (purely visual)
    const N = this.plats.length;
    this.platCol = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const P = this.plats[i];
      if (P.kind === KIND_MOVE) _c.set('#8c6ee8');
      else if (P.kind === KIND_CRUMBLE) _c.set('#c99c6a');
      else _c.setHSL(0.06 + (hash1(i) - 0.5) * 0.03, 0.17, 0.42 + (hash1(i + 50) - 0.5) * 0.08);
      this.platCol[i * 3] = _c.r; this.platCol[i * 3 + 1] = _c.g; this.platCol[i * 3 + 2] = _c.b;
    }

    // scenery
    const yTop = this.topY + 30;
    const wall = makeCraterWall(this.seed ^ 0x2f, this.u, -14, yTop);
    scene.add(wall.mesh);
    this.spire = makeSpire(this.seed ^ 0x51, this.u, SPIRE_Z, -14, yTop);
    scene.add(this.spire);
    const falls = makeLavafalls(this.rand, wall.noise, this.u, -14, this.topY, 9);
    scene.add(falls.mesh);
    this.vents = falls.vents;
    this.sea = makeLavaSea();
    this.sea.material.uniforms.uTime = this.u.uTime;
    scene.add(this.sea);
    this.embers = makeEmbers(this.rand, Math.round(300 * this.engine.tier.particles), this.u, this.engine.renderer.bufH / Math.max(1, this.engine.renderer.cssH));
    scene.add(this.embers);
    // a warm light that rides on the lava surface (no shadows)
    this.lavaLight = new THREE.PointLight('#ff6a20', 10, 20, 1.3);
    scene.add(this.lavaLight);

    this.addChars();
    this.engine.rig.lambda = 3.2;
    const pp = this.engine.post.params;
    pp.bloomStrength = 0.7; pp.bloomThreshold = 1.0; pp.exposure = 1.0; pp.saturation = 1.14; pp.contrast = 1.08; pp.vignette = 0.38;

    this.brains = this.players.map((pl) => new BotBrain(this.simRand, pl.skill ?? 0.5));
    this.world = { ground: (x, z, maxY, p) => this.groundAt(x, z, maxY, p) };
    this.sinkers = this.players.map(() => null);
    this.hotT = this.players.map(() => 0);
    this.camPts = Array.from({ length: 24 }, () => ({ x: 0, y: 0, z: 0 }));
    this.bubbleT = 0;
    this.ventT = 0;
    this._dropped = new Set();
  }

  setPlatMatrix(mesh, slot, P, x, y, scale, tilt, spin) {
    _p.set(x, y, P.z);
    _e.set(tilt, P.rot + spin, tilt * 0.6);
    _q.setFromEuler(_e);
    _s.set(2 * P.hx * scale, P.sy * scale, 2 * P.hz * scale);
    _m.compose(_p, _q, _s);
    mesh.setMatrixAt(slot, _m);
  }

  // ---------- simulation (host) -------------------------------------------------------------
  step(dt, inputs) {
    const s = this.state, t = s.t, cr = s.cr;
    this.syncCr();
    // lava: base speed grows over time (and surges late); it also catches up when the leader is far ahead
    let leader = -1e9;
    for (const p of s.p) if (p.alive) leader = Math.max(leader, p.y);
    const gap = leader - s.lava;
    const v = 0.3 + 0.026 * t + Math.max(0, t - SURGE_T) * 0.055 + (gap > LEAD_GAP ? (gap - LEAD_GAP) * 0.8 : 0);
    s.lava = Math.min(this.topY + 6, s.lava + v * dt);
    if (!this._faster1 && t > 25) { this._faster1 = true; this.emit('faster', 1); }
    if (!this._faster2 && t > SURGE_T) { this._faster2 = true; this.emit('faster', 2); }
    // crumbling platforms
    for (let k = cr.length - 2; k >= 0; k -= 2) {
      const id = cr[k], age = t - cr[k + 1];
      if (age >= SHAKE && !this._dropped.has(id)) { this._dropped.add(id); this.emit('drop', id); }
      if (age >= SHAKE + GONE) {
        cr.splice(k, 2); this._dropped.delete(id); this.crT[id] = -1;
        if (this.plats[id].y > s.lava + 0.5) this.emit('regrow', id);
      }
    }
    const ev = this._ev || (this._ev = []);
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      if (!p.alive) continue;
      // ride along on moving platforms
      if (p.gr && p._plat > 0) {
        const P = this.plats[p._plat];
        if (P.kind === KIND_MOVE) p.x += this.platX(P, t) - this.platX(P, t - dt);
      }
      ev.length = 0;
      stepMover(p, inputs[i], dt, this.world, CFG, ev);
      for (const e of ev) {
        if (e === 'jump') this.emit('jump', i);
        else if (e === 'land') this.emit('land', [i, Math.round(-(p.landV || 0))]);
      }
      if (p.gr && p._plat > 0) {
        const P = this.plats[p._plat];
        if (P.kind === KIND_CRUMBLE && this.crT[P.id] < 0) { cr.push(P.id, t); this.crT[P.id] = t; this.emit('crack', P.id); }
      }
      if (p.y < s.lava + 0.12) {
        p.alive = 0; p.anim = 'dead'; p.vx = p.vz = 0;
        s.out.push(i); s._outT[i] = t;
        this.emit('burn', i);
      }
    }
    collidePlayers(s.p, CFG, (i, j, strength) => { if (strength > 5) this.emit('hit', [i, j]); });
    let alive = 0;
    for (const p of s.p) if (p.alive) alive++;
    if ((this.n > 1 && alive <= 1) || alive === 0 || t >= DURATION) s.over = true;
  }

  // ---------- bots ------------------------------------------------------------------------------
  usable(id) {
    const P = this.plats[id];
    if (P.y < this.state.lava + 0.8) return false;
    if (P.kind === KIND_CRUMBLE && this.crT[id] >= 0) return false;
    return true;
  }

  chooseTarget(i, cur) {
    const s = this.state, P = this.plats[cur], b = this.brains[i], skill = b.skill;
    let best = -1, bestS = -1e9;
    const consider = (id, bonus) => {
      if (!this.usable(id)) return;
      const Q = this.plats[id];
      let sc = bonus + Q.up.length * 0.35 - Math.abs(Q.x) * 0.02;
      if (Q.kind === KIND_CRUMBLE) sc -= 0.4 + skill * 0.5;
      if (Q.kind === KIND_MOVE) sc -= 0.3 + (1 - skill) * 0.6;
      for (let o = 0; o < this.n; o++) {
        if (o === i) continue;
        const q = s.p[o];
        if (!q.alive) continue;
        if (q._plat === id) sc -= 1.2;
        if (this.brains[o].mem.tg === id) sc -= 0.6;
      }
      sc += this.simRand() * (1.3 - skill);
      if (sc > bestS) { bestS = sc; best = id; }
    };
    for (const id of P.up) consider(id, 3);
    if (best < 0 || bestS < 1.2) for (const id of P.side) consider(id, 0.5);
    return best;
  }

  // distance from (x, z) to the edge of platform P (at px) along the unit direction (ux, uz)
  edgeDist(P, px, x, z, ux, uz) {
    let d = 1e9;
    if (ux > 1e-4) d = Math.min(d, (px + P.hx - x) / ux); else if (ux < -1e-4) d = Math.min(d, (px - P.hx - x) / ux);
    if (uz > 1e-4) d = Math.min(d, (P.z + P.hz - z) / uz); else if (uz < -1e-4) d = Math.min(d, (P.z - P.hz - z) / uz);
    return d;
  }

  botInput(i, dt) {
    const s = this.state, p = s.p[i], b = this.brains[i];
    if (!p.alive) return null;
    const t = s.t, skill = b.skill, m = b.mem;
    const out = { x: 0, y: 0, a: false, b: false, aP: false, bP: false };
    b.tick(dt);
    if (!p.gr) {
      if (m.tg >= 0) {
        const T = this.plats[m.tg];
        const tl = Math.max(0, (m.eta ?? t) - t);
        const tx = this.platX(T, t + tl);
        const lx = clamp(p.x, tx - Math.max(0.15, T.hx - 0.6), tx + Math.max(0.15, T.hx - 0.6));
        const lz = clamp(p.z, T.z - Math.max(0.15, T.hz - 0.55), T.z + Math.max(0.15, T.hz - 0.55));
        const v = steer(p, lx + (m.miss || 0), lz, 0.45);
        out.x = v.x; out.y = v.y;
      }
      out.a = p.vy > 0;
      return out;
    }
    const cur = p._plat ?? -1;
    if (cur < 0) return out;
    const P = this.plats[cur];
    if (m.from !== cur || m.tg === undefined || m.tg < 0 || !this.usable(m.tg)) {
      if (m.from !== cur) {
        // "think" after landing: hard bots chain their jumps, easy bots dawdle and hesitate
        let w = (0.1 + (1 - skill) * 0.42) * (0.7 + this.simRand() * 0.6);
        if (b.chance((1 - skill) * 0.25)) w += 0.25 + this.simRand() * 0.6;
        m.wait = t + w;
      }
      m.from = cur;
      m.tg = this.chooseTarget(i, cur);
      m.miss = 0;
    }
    if (m.tg < 0) { const v = steer(p, this.platX(P, t), P.z, 0.5); out.x = v.x * 0.5; out.y = v.y * 0.5; return out; }
    const T = this.plats[m.tg];
    const danger = P.y - s.lava < 2.2 || (P.kind === KIND_CRUMBLE && this.crT[cur] >= 0);
    const dy = T.y - P.y;
    const ta = airTime(Math.max(0, dy) + 0.05);
    if (ta < 0) { m.tg = -1; return out; }
    const tx = this.platX(T, t + ta + 0.12);
    const ix = Math.max(0.15, T.hx - 0.6), iz = Math.max(0.15, T.hz - 0.55);
    const lx = clamp(p.x, tx - ix, tx + ix), lz = clamp(p.z, T.z - iz, T.z + iz);
    let dx = lx - p.x, dz = lz - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) { dx = 0; dz = 1; } else { dx /= d; dz /= d; }
    const vTo = p.vx * dx + p.vz * dz;
    const reach = ta * (0.62 * CFG.speed + 0.38 * Math.max(0, vTo));
    if (m.jit === undefined || m.from !== m.jitFrom) { m.jit = (this.simRand() - 0.5) * (1 - skill) * 0.5; m.jitFrom = m.from; }
    const px = this.platX(P, t);
    const edge = this.edgeDist(P, px, p.x, p.z, dx, dz);
    const waiting = t < m.wait && !danger;
    // moving target out of range: wait near the edge
    const farMoving = T.kind === KIND_MOVE && d - Math.max(0, edge) > reach * 0.95;
    let mag = 1;
    if (waiting || farMoving) mag = edge > 0.6 ? 0.55 : 0;
    const v = steer(p, lx, lz, 0.3);
    out.x = v.x * mag; out.y = v.y * mag;
    if (!waiting && !farMoving && d > 0.25 && (d < reach * (0.9 + m.jit) || (edge < 0.3 + Math.max(0, vTo) * 0.05 && d < reach * 1.3))) {
      out.a = out.aP = true;
      m.eta = t + ta;
      // easy bots sometimes misjudge the landing a little
      m.miss = b.chance((1 - skill) * 0.35) ? (this.simRand() - 0.5) * 1.6 : 0;
    }
    return out;
  }

  // ---------- rendering (all peers) -------------------------------------------------------
  updatePlatforms(s, t) {
    const mesh = this.platMesh, kind = this.aKind.array, crack = this.aCrack.array, col = mesh.instanceColor, pc = this.platCol;
    const camY = this.engine.camera.position.y;
    const lo = Math.max(0, this.tierBelow(s.lava - 2.5)), hi = Math.min(this.tierY.length - 1, this.tierBelow(camY + 18));
    let n = 0;
    for (let k = lo; k <= hi && n < SLOTS; k++) {
      for (const id of this.tiers[k]) {
        if (n >= SLOTS) break;
        const P = this.plats[id];
        let x = P.x, y = P.y, sc = 1, tilt = 0, spin = 0, ck = 0;
        if (P.kind === KIND_MOVE) x = this.platX(P, t);
        else if (P.kind === KIND_CRUMBLE && this.crT[id] >= 0) {
          const age = t - this.crT[id];
          if (age < SHAKE) {
            const k2 = age / SHAKE, w = 0.03 + k2 * 0.06;
            ck = k2;
            x += Math.sin(this.time * 53 + id) * w; y += -k2 * 0.06 + Math.sin(this.time * 41 + id) * w * 0.4; tilt = Math.sin(this.time * 37 + id) * w * 0.4;
          } else if (age < SHAKE + 1.4) {
            const e = age - SHAKE;
            ck = 1; y -= 11 * e * e + e; sc = Math.max(0.02, 1 - e * 0.45); tilt = e * 0.9; spin = e * 0.5;
            if (y < s.lava - 1.5) continue;
          } else if (age < SHAKE + GONE - 0.45) continue;
          else {
            const e = clamp((age - (SHAKE + GONE - 0.45)) / 0.45, 0, 1);
            sc = Math.max(0.02, e < 1 ? Math.sin(e * Math.PI * 0.5) * (1 + Math.sin(e * Math.PI) * 0.15) : 1);
          }
        }
        this.setPlatMatrix(mesh, n, P, x, y, sc, tilt, spin);
        col.setXYZ(n, pc[id * 3], pc[id * 3 + 1], pc[id * 3 + 2]);
        kind[n] = P.kind; crack[n] = ck;
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    col.needsUpdate = true;
    this.aKind.needsUpdate = true;
    this.aCrack.needsUpdate = true;
  }

  render(dt) {
    const s = this.state, t = s.t, fx = this.engine.fx;
    this.syncCr();
    this.u.uTime.value += dt;
    this.u.uLava.value = s.lava;
    this.sea.position.y = s.lava;
    this.updatePlatforms(s, t);

    // characters
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      const c = this.chars[i];
      if (p.alive) {
        this.sinkers[i] = null;
        this.syncChar(i, p, dt);
        const h = p.y - s.lava;
        if (!this.celebrate) c.setExpression(h < 2.6 ? 'surprised' : 'focused');
        // hot feet: little smoke puffs when the lava gets close
        if (h < 2.2 && this.playing && (this.hotT[i] -= dt) <= 0) {
          this.hotT[i] = 0.08 + h * 0.07;
          fx.burst('smoke', p.x + (Math.random() - 0.5) * 0.5, p.y + 0.1, p.z + (Math.random() - 0.5) * 0.4, { count: 1, color: 0x6a5a60, speed: [0.2, 0.6], up: 1.6, size: [0.25, 0.4], sizeEnd: 0.9, life: [0.5, 0.8], alpha: 0.5, gravity: 1, drag: 2, intensity: 1 });
        }
        continue;
      }
      // burnt: cartoon hot-foot hop with flailing arms, then down into the lava
      let f = this.sinkers[i];
      if (!f) { f = this.sinkers[i] = { x: p.x, z: p.z, t0: this.time, puff: 0, yaw: p.yaw, sp: false }; c.setExpression('dizzy'); }
      const e = this.time - f.t0;
      const st = c.state;
      st.x = f.x; st.z = f.z;
      st.y = e < 0.9 ? s.lava + 0.1 + 9 * e - 10 * e * e : s.lava + 0.1 - (e - 0.9) * 2.6;
      st.yaw = f.yaw + e * 13; st.vx = st.vz = 0; st.vy = e < 0.45 ? 4 : -4; st.grounded = false; st.groundY = null; st.anim = 'dead';
      if (e < 1.5) { c.setVisible(true); c.update(dt, st); } else c.setVisible(false);
      if (e < 0.9 && this.time - f.puff > 0.05) { f.puff = this.time; fx.burst('smoke', f.x, st.y + 0.5, f.z, { count: 2, color: [0x2a2228, 0x4a3a40], speed: [0.2, 0.8], up: 0.8, size: [0.35, 0.55], sizeEnd: 1.3, life: [0.6, 1.0], alpha: 0.65, gravity: 0.6, drag: 2, intensity: 1 }); }
      if (e >= 0.9 && !f.sp) {
        f.sp = true;
        fx.burst('spark', f.x, s.lava + 0.15, f.z, { count: 16, color: [0xffd060, 0xff7a20], speed: [2, 5], up: 4, spread: 0.4, size: [0.12, 0.26], sizeEnd: 0.02, life: [0.4, 0.8], gravity: -14, intensity: 2.2 });
        fx.ring(f.x, s.lava + 0.06, f.z, 0xffa040, 2.6, 0.5);
        this.audio?.sfx('splash', { x: f.x, vol: 0.5, pitch: 0.55 });
      }
    }

    // lava light, bubbles, vents, sound
    const cam = this.engine.camera.position;
    this.lavaLight.position.set(clamp(cam.x, -8, 8), s.lava + 1.2, 4);
    this.lavaLight.intensity = 10 + Math.sin(this.time * 2.7) * 1.2 + Math.sin(this.time * 7.3) * 0.6;
    this.bubbleT -= dt;
    if (this.bubbleT <= 0 && this.phase !== 'loading') {
      this.bubbleT = 0.1 + Math.random() * 0.2;
      const bx = cam.x + (Math.random() - 0.5) * 28, bz = -7 + Math.random() * 13;
      const big = Math.random() < 0.18;
      fx.burst('spark', bx, s.lava + 0.1, bz, { count: big ? 9 : 4, color: [0xffa030, 0xff5a10, 0xffd060], speed: [1, big ? 4 : 2.6], up: big ? 4 : 2.8, spread: 0.5, size: [0.1, big ? 0.26 : 0.18], sizeEnd: 0.02, life: [0.4, 0.8], gravity: -11, intensity: 2.2 });
      if (big) {
        fx.ring(bx, s.lava + 0.05, bz, 0xff8a30, 1.4, 0.45);
        if (Math.random() < 0.35) this.audio?.sfx('bubble', { x: bx, vol: 0.22 });
      }
    }
    this.ventT -= dt;
    if (this.ventT <= 0 && this.phase !== 'loading') {
      this.ventT = 0.25;
      for (const vt of this.vents) {
        if (Math.abs(vt.y - cam.y) > 22 || vt.y < s.lava) continue;
        fx.burst('spark', vt.x, vt.y, vt.z, { count: 2, color: [0xffc050, 0xff6a20], speed: [0.8, 2], up: 1.5, size: [0.1, 0.2], sizeEnd: 0.02, life: [0.4, 0.8], gravity: -8, intensity: 2 });
        if (Math.random() < 0.3) fx.burst('smoke', vt.x, vt.y + 0.5, vt.z, { count: 1, color: 0x3a2a30, speed: [0.3, 0.8], up: 1.4, size: [0.8, 1.2], sizeEnd: 2.6, life: [1.2, 2], alpha: 0.4, gravity: 0.6, drag: 1.5, intensity: 1 });
      }
    }
    if (this.playing && !this.lavaLoop) this.lavaLoop = this.audio?.loop('lava', { vol: 0.35 }) || 0;
    if (this.lavaLoop) this.lavaLoop.set({ vol: clamp(0.65 - (cam.y - s.lava) * 0.02, 0.2, 0.6) });
    if (s.over && this.lavaLoop) { this.lavaLoop.stop(1.2); this.lavaLoop = 0; }
    if (this.playing && !this._intense) {
      let alive = 0; for (const p of s.p) if (p.alive) alive++;
      if (t > SURGE_T || (alive <= 2 && this.n > 2)) { this._intense = true; this.audio?.songIntensity(1); }
    }

    if (this.phase !== 'intro') this.frameCamera(s);
  }

  frameCamera(s) {
    const pts = this.camPts;
    let n = 0, minY = 1e9, maxY = -1e9, minX = 1e9, maxX = -1e9;
    for (const p of s.p) {
      if (!p.alive) continue;
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      let q = pts[n++]; q.x = p.x; q.y = p.y + 1.6; q.z = p.z;
      q = pts[n++]; q.x = p.x; q.y = p.y - 0.3; q.z = p.z;
    }
    if (!n) { minY = maxY = s.lava + 2; minX = -3; maxX = 3; }
    // landscape: the whole course width; portrait: a bit narrower, following the pack
    const half = this.engine.camera.aspect < 1 ? 5.4 : 7;
    const cx = clamp((minX + maxX) / 2, -(7.6 - half), 7.6 - half);
    // look ahead: show the next platforms above the leader
    let q = pts[n++]; q.x = cx - half; q.y = maxY + 3.4; q.z = 0;
    q = pts[n++]; q.x = cx + half; q.y = maxY + 3.4; q.z = 0;
    // the lava below (when close enough to matter)
    const ly = Math.max(s.lava, minY - 5.5);
    q = pts[n++]; q.x = cx - half * 0.9; q.y = ly; q.z = 1.5;
    q = pts[n++]; q.x = cx + half * 0.9; q.y = ly; q.z = 1.5;
    this.engine.rig.frame(this.ptsView(n), { yaw: 0, pitch: 0.2, fov: 42, margin: 0.5, minDist: 12, maxDist: 70, padTop: 0.12 });
    _ctr.set(cx, (maxY + ly) / 2, 0);
    this.lightRig.fit(_ctr, Math.max(12, (maxY - ly) * 0.72 + 7));
  }

  // first n camera points as a reused array (no per-frame allocation)
  ptsView(n) {
    const v = this.camView || (this.camView = []);
    v.length = 0;
    for (let k = 0; k < n; k++) v.push(this.camPts[k]);
    return v;
  }

  // intro: pan down the course from high above to the players on the starting ledge
  introCamera(t) {
    const h = Math.max(3.5, 34 - t * 6);
    const pts = this.camPts;
    let n = 0;
    for (const [x, y] of [[-9, h - 6], [9, h - 6], [-9, h + 6], [9, h + 6]]) { const q = pts[n++]; q.x = x; q.y = y; q.z = 0; }
    this.engine.rig.frame(this.ptsView(n), { yaw: Math.sin(t * 0.35) * 0.25, pitch: 0.16, fov: 46, margin: 0.4, pad: 0.03, padTop: 0.12, minDist: 10, maxDist: 80 });
  }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio;
    switch (type) {
      case 'jump': { const p = s.p[d]; a?.sfx('jump', { x: p.x, vol: 0.45 }); break; }
      case 'land': {
        const p = s.p[d[0]];
        fx.dust(p.x, p.y, p.z, 4, 0xb08070, 0.7);
        if (d[1] > 7) a?.sfx('land', { x: p.x, vol: Math.min(1, d[1] / 20) });
        break;
      }
      case 'crack': {
        const P = this.plats[d];
        fx.burst('spark', P.x, P.y + 0.05, P.z, { count: 6, color: [0xffa040, 0xff6020], speed: [1, 2.5], up: 1.5, size: [0.08, 0.16], life: [0.3, 0.6], gravity: -8, intensity: 2.5, jitter: P.hx });
        a?.sfx('crack', { x: P.x, vol: 0.55 });
        break;
      }
      case 'drop': {
        const P = this.plats[d];
        fx.debris(P.x, P.y - 0.2, P.z, { count: 9, color: [0x5a3a40, 0xc99c6a, 0x3a2a30], speed: [1.5, 4], up: [1, 4], size: [0.18, 0.4], life: [1, 1.8], jitter: P.hx, floor: s.lava });
        fx.burst('spark', P.x, P.y, P.z, { count: 10, color: [0xffb040, 0xff5a10], speed: [1.5, 4], up: 2, size: [0.1, 0.2], life: [0.4, 0.8], gravity: -10, intensity: 2.5, jitter: P.hx });
        a?.sfx('crumble', { x: P.x, vol: 0.7 });
        break;
      }
      case 'regrow': {
        const P = this.plats[d];
        fx.burst('star', P.x, P.y + 0.2, P.z, { count: 5, color: [0xffd27a, 0xffffff], speed: [1, 2.5], up: 1.2, size: [0.18, 0.3], sizeEnd: 0, life: [0.3, 0.6], gravity: -2, intensity: 2, jitter: P.hx });
        a?.sfx('pop', { x: P.x, vol: 0.25, pitch: 0.8 });
        break;
      }
      case 'burn': {
        const p = s.p[d];
        fx.burst('spark', p.x, s.lava + 0.2, p.z, { count: 26, color: [0xffd060, 0xff7a20, 0xff3a10], speed: [3, 8], up: 6, spread: 0.45, size: [0.14, 0.32], sizeEnd: 0.02, life: [0.5, 1.1], gravity: -14, intensity: 3 });
        fx.smokePuff(p.x, s.lava + 0.6, p.z, 10, 0x2a1a22, 1.3);
        fx.ring(p.x, s.lava + 0.08, p.z, 0xffa040, 4, 0.6);
        this.engine.rig.shake(0.35);
        this.engine.flash?.(0.18);
        a?.sfx('sizzle', { x: p.x, vol: 1 });
        a?.sfx('splash', { x: p.x, vol: 0.6, pitch: 0.6 });
        this.ctx.app?.ui?.feed(`${this.players[d].name} ist in der Lava gelandet!`, this.players[d].color);
        this.ctx.app?.input?.rumble?.(this.players[d].device, 0.9, 260);
        break;
      }
      case 'hit': {
        const p1 = s.p[d[0]], p2 = s.p[d[1]];
        const x = (p1.x + p2.x) / 2, z = (p1.z + p2.z) / 2;
        fx.burst('star', x, p1.y + 1, z, { count: 4, color: 0xffffff, speed: [2, 4], size: [0.2, 0.35], life: [0.2, 0.4], intensity: 2 });
        a?.sfx('bump', { x, vol: 0.5 });
        break;
      }
      case 'faster': {
        a?.sfx('rise', { vol: 0.8 });
        this.engine.rig.shake(d === 2 ? 0.3 : 0.15);
        this.ctx.app?.ui?.feed(d === 1 ? 'Die Lava wird schneller!' : 'Die Lava kocht über!', '#ff7a2a');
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
      scores: s.p.map((p, i) => (p.alive ? `${Math.max(0, Math.round(p.y))} m` : `${this.n - s.out.indexOf(i)}.`)),
    };
  }

  finishText() {
    const s = this.state;
    const alive = s.p.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
    if (alive.length === 1) return `${this.players[alive[0]].name} gewinnt!`;
    if (alive.length === 0) return 'Die Lava war schneller!';
    return 'Zeit um!';
  }

  results() {
    const s = this.state;
    return Minigame.rankBy(s.p.map((p, i) => (p.alive ? 1e5 + p.y : s._outT[i])), true);
  }

  dispose() {
    if (this.lavaLoop) { this.lavaLoop.stop(0.3); this.lavaLoop = 0; }
  }
}
