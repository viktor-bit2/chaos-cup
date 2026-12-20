// Turmbau: stack sliding toy blocks into the golden-hour sky. One button – drop at the right moment.
// Each player owns a tower on a floating island. A block slides back and forth (alternating x/z axis);
// on drop the overhang is cut off and tumbles into the clouds, perfect drops snap and regrow the block.
// A complete miss ends the tower. Highest tower wins (tie-break: remaining footprint).
import * as THREE from 'three';
import { Minigame, NO_INPUT } from '../game/minigame.js';
import { BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { canvasTexture } from '../engine/materials.js';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/BufferGeometryUtils.js';
import { clamp, TAU, lerp, ease } from '../engine/util.js';
import { COLORS } from '../config.js';
import { makeCloudSea, makeCumulus, makeIslands, SkyLife } from './turmbau/scenery.js';

const DURATION = 60;
const B = 2.4;                 // full block footprint (x and z)
const H = 0.5;                 // block height
const HOVER = 0.32;            // gap between the sliding block and the tower top
const TOL = 0.06 * B;          // perfect-drop tolerance
const GROW = 0.05 * B;         // regrow per perfect drop (x combo, max 3)
const SPAWN = 0.5;             // seconds from a drop until the next block starts sliding
const DROP_T = 0.075;          // visual fall of a placed block
const SQUASH_T = 0.26;         // landing squash of a placed block
const HOP0 = 0.13, HOP1 = 0.45; // character hop window after a drop
const SP0 = 2.5, SP_INC = 0.085, SP_MAX = 6.4; // slide speed (units/s), grows with height
const REMOTE_COMP = 0.15;      // latency compensation for remote players (s)
const MAXB = 90;               // blocks per tower (capacity)
const BASE_Y = 0;              // top of the foundation plate
const ISLAND_Y = -0.9;         // grass surface of the islands
const PLINTH = B + 0.36;       // pedestal under each tower
const R_UNIT = 0.25, R_WORLD = 0.1; // rounded box: radius in the unit geometry / in the world
const MAX_PIECES = 36;
const TOWER_SP = 4.8, STAGGER = 1.45;
const END_GRACE = 2.5;         // a lone builder who already leads keeps going this long, then the game ends
const SUN = [0.55, 0.62, 0.56];
const PRESS = Object.freeze({ x: 0, y: 0, a: true, b: false, aP: true, bP: false });

// Rounded boxes of any size from one unit geometry: corners keep a constant world radius.
function patchSized(mat, key) {
  mat.customProgramCacheKey = () => 'tbSized_' + key;
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 iSize;')
      .replace('#include <begin_vertex>', `
        vec3 sgnP = sign(position);
        vec3 rndP = position - sgnP * ${(0.5 - R_UNIT).toFixed(4)};
        float rrP = min(${R_WORLD.toFixed(4)}, 0.5 * min(iSize.x, min(iSize.y, iSize.z)));
        vec3 transformed = sgnP * max(iSize * 0.5 - rrP, vec3(0.0)) + rndP * (rrP / ${R_UNIT.toFixed(4)});`);
  };
  return mat;
}

function sizedMesh(baseGeo, mat, depthMat, count) {
  const geo = baseGeo.clone();
  const size = new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3);
  size.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('iSize', size);
  const m = new THREE.InstancedMesh(geo, mat, count);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.setColorAt(0, new THREE.Color(1, 1, 1));
  m.frustumCulled = false;
  if (depthMat) m.customDepthMaterial = depthMat;
  m.userData.size = size;
  return m;
}

function gauss(r) {
  const u = Math.max(1e-9, r()), v = r();
  return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v), -3, 3);
}

const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _c = new THREE.Color(), _c2 = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const GOLD = new THREE.Color(1.0, 0.86, 0.45), WHITE = new THREE.Color(1, 1, 1), DANGER = new THREE.Color(1.0, 0.25, 0.18);
const SHADOW = new THREE.Color('#2a1a4a'), GUIDE_OK = new THREE.Color('#ffd23a');

export default class Turmbau extends Minigame {
  static meta = {
    id: 'turmbau', title: 'Turmbau', music: 'turmbau', duration: DURATION,
    howto: [
      'Über deinem Turm saust ein Block hin und her – drück, um ihn fallen zu lassen.',
      'Was übersteht, wird abgeschnitten. Genau getroffen gibt PERFEKT und der Block wächst wieder.',
      'Verfehlst du den Turm ganz, ist er fertig. Der höchste Turm gewinnt!',
    ],
    controls: { move: false, a: 'Fallen lassen', b: null },
  };

  // ---------- deterministic layout & state ------------------------------------------------
  layout() {
    const n = this.n;
    this.towers = Array.from({ length: n }, (_, i) => ({ x: (i - (n - 1) / 2) * TOWER_SP, z: i % 2 ? -STAGGER : STAGGER }));
  }

  initState() {
    this.layout();
    const p = this.players.map((_, i) => ({ h: 0, x0: -B / 2, x1: B / 2, z0: -B / 2, z1: B / 2, sd: i % 2 ? -1 : 1, st: 0.35, sp: SP0, live: 1, lt: -9, lq: -1, cb: 0, dx: 0, dz: 0 }));
    return { t: 0, over: false, p, ev: [], _dec: -1 };
  }

  // Everything but the clock changes in discrete steps: only lerp t (the slide is derived from it).
  lerpState(a, b, k) { return { ...b, t: a.t + (b.t - a.t) * k }; }

  // Slide amplitude for the current level: the block starts just past the far edge of the tower top.
  amp(q) { return ((q.h % 2 ? q.z1 - q.z0 : q.x1 - q.x0) + B) * 0.45 + 0.1; }

  // Offset of the sliding block's centre from the tower-top centre along its axis.
  slidePos(q, t) {
    const A = this.amp(q);
    const u = Math.max(0, t - q.st) * q.sp;
    const ph = u % (4 * A);
    return q.sd * (ph < 2 * A ? -A + ph : 3 * A - ph);
  }

  // ---------- simulation (host) ----------------------------------------------------------
  step(dt, inputs) {
    const s = this.state;
    for (let i = 0; i < this.n; i++) {
      const q = s.p[i];
      if (!q.live) continue;
      const inp = inputs[i];
      if (inp && inp.aP && s.t >= q.st) {
        const pl = this.players[i];
        const remote = !pl.bot && pl.local === false;
        this.place(i, Math.max(q.st, s.t - (remote ? REMOTE_COMP : 0)));
      }
    }
    let alive = 0, last = -1;
    for (let i = 0; i < this.n; i++) if (s.p[i].live) { alive++; last = i; }
    if (s.t >= DURATION || !alive) { s.over = true; return; }
    // a lone builder who already leads cannot change the ranking any more: wrap up after a moment
    if (this.n > 1 && alive === 1 && s.p.every((o, j) => j === last || o.h < s.p[last].h)) {
      if (s._dec < 0) { s._dec = s.t; this.emit('lead', { i: last }); } else if (s.t - s._dec >= END_GRACE) s.over = true;
    } else s._dec = -1;
  }

  place(i, te) {
    const s = this.state, q = s.p[i];
    const ax = q.h % 2;
    const pos = this.slidePos(q, te);
    const lo = ax ? q.z0 : q.x0, hi = ax ? q.z1 : q.x1;
    const w = hi - lo, mid = (lo + hi) / 2;
    const c = mid + pos, b0 = c - w / 2, b1 = c + w / 2;
    q.dx = ax ? (q.x0 + q.x1) / 2 : c;
    q.dz = ax ? c : (q.z0 + q.z1) / 2;
    const level = q.h;
    let quality, piece = null;
    if (Math.abs(pos) <= TOL) {
      quality = 0; q.cb++;
      const grow = Math.max(0, Math.min(GROW * Math.min(q.cb, 3), B - w));
      if (ax) { q.z0 = mid - (w + grow) / 2; q.z1 = mid + (w + grow) / 2; } else { q.x0 = mid - (w + grow) / 2; q.x1 = mid + (w + grow) / 2; }
    } else {
      q.cb = 0;
      const ol = Math.max(b0, lo), oh = Math.min(b1, hi);
      if (oh - ol < 0.05) { quality = 2; piece = [b0, b1]; } else {
        quality = 1; piece = b0 < lo ? [b0, lo] : [hi, b1];
        if (ax) { q.z0 = ol; q.z1 = oh; } else { q.x0 = ol; q.x1 = oh; }
      }
    }
    q.lt = s.t; q.lq = quality;
    const r3 = (v) => Math.round(v * 1000) / 1000;
    const ev = { i, q: quality, h: level, cb: q.cb };
    if (piece) { ev.ax = ax; ev.a = r3(piece[0]); ev.b = r3(piece[1]); ev.c = r3(ax ? q.x0 : q.z0); ev.d = r3(ax ? q.x1 : q.z1); ev.f = r3((piece[1] - piece[0]) / w); }
    if (quality === 2) { q.live = 0; this.emit('drop', ev); this.emit('done', { i, h: q.h }); return; }
    q.h++;
    q.st = s.t + SPAWN;
    q.sp = Math.min(SP_MAX, SP0 + q.h * SP_INC);
    q.sd = this.simRand() < 0.5 ? 1 : -1;
    this.emit('drop', ev);
    if (q.h >= MAXB - 1) { q.live = 0; this.emit('done', { i, h: q.h }); }
  }

  // Bots aim with a timing error (seconds) that scales with skill; the spatial error grows with the
  // slide speed, so towers of weaker bots crumble as the blocks get faster. Easy bots also hesitate
  // (let the block pass once) and have occasional lapses.
  botInput(i, dt) {
    const s = this.state, q = s.p[i], b = this.brains[i], m = b.mem;
    if (!q.live || s.t < q.st) return NO_INPUT;
    if (m.h !== q.h) {
      m.h = q.h;
      const sk = b.skill;
      const lapse = this.simRand() < (1 - sk) * 0.1;
      const A = this.amp(q);
      m.e = clamp(gauss(this.simRand) * (0.012 + Math.pow(1 - sk, 1.6) * 0.12) * (lapse ? 3.5 : 1) * q.sp, -A * 0.95, A * 0.95);
      m.skip = this.simRand() < (1 - sk) * 0.3 ? 1 : 0;
      m.go = 0;
    }
    if (m.go) { m.go = 0; return PRESS; }
    const p0 = this.slidePos(q, s.t), p1 = this.slidePos(q, s.t + dt), e = m.e;
    if (p0 !== p1 && (p0 - e) * (p1 - e) <= 0) {
      if (m.skip > 0) { m.skip--; return NO_INPUT; }
      if (Math.abs(p0 - e) <= Math.abs(p1 - e)) return PRESS;
      m.go = 1;       // the crossing is closer to the next tick
    }
    return NO_INPUT;
  }

  // ---------- visuals ------------------------------------------------------------------------
  async build() {
    const scene = this.scene, n = this.n;
    const { rig } = setupStage(this.engine, scene, 'golden', {
      sky: { top: '#3a82e4', horizon: '#ffd9a8', bottom: '#ffcf9e', sun: '#ffe0a0', sunDir: [-0.5, 0.2, -0.84], sunSize: 2.2, sunGlow: 1.6, clouds: 0.45, cloud: '#fff1dc' },
      envSky: { sunDir: SUN, bottom: '#ffd2a8' },
      radius: 12, sunDir: SUN, sunColor: '#ffd9a2', sunIntensity: 2.9, envIntensity: 0.95,
      fogColor: '#ffdcb0', fogNear: 55, fogFar: 240,
      hemiSky: '#bcd2ff', hemiGround: '#ffc890', hemiIntensity: 0.5, rimColor: '#ffe6c0', rimIntensity: 1.15,
      fillColor: '#9fb6ff', groundColor: '#ffcf9a',
    });
    this.rig = rig;
    this.fitLo = -99; this.fitHi = -99;
    this.uTime = { value: 0 };
    this.arena = { x: 0, y: 0.4, z: 0, r: Math.max(6.5, ((n - 1) * TOWER_SP) / 2 + 3.5) };
    const post = this.engine.post.params;
    post.exposure = 1.0; post.bloomStrength = 0.5; post.saturation = 1.16; post.contrast = 1.07; post.vignette = 0.26;

    this.colBase = []; this.colAlt = []; this.colHex = []; this.altHex = [];
    for (const pl of this.players) {
      const def = COLORS.find((c) => c.id === pl.color) || COLORS[0];
      const base = new THREE.Color(def.hex);
      const alt = base.clone().lerp(new THREE.Color(def.dark), 0.34);   // second, richer shade (never washed out)
      this.colHex.push(def.hex); this.altHex.push('#' + alt.getHexString());
      this.colBase.push(base); this.colAlt.push(alt);
    }

    // --- blocks: one instanced mesh for pedestals, sliding blocks and every placed block
    const unit = mergeVertices(new RoundedBoxGeometry(1, 1, 1, 2, R_UNIT));
    this.blockMat = patchSized(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.05 }), 'phys');
    this.depthMat = patchSized(new THREE.MeshDepthMaterial(), 'depth');
    const cap = 3 * n + n * MAXB;
    this.blocks = sizedMesh(unit, this.blockMat, this.depthMat, cap);
    this.blocks.castShadow = true; this.blocks.receiveShadow = true;
    for (let k = 0; k < cap; k++) this.blocks.setMatrixAt(k, ZERO);
    scene.add(this.blocks);
    const cream = new THREE.Color('#f7e6c8');
    for (let i = 0; i < n; i++) {
      const T = this.towers[i];
      this.setBlock(this.blocks, 2 * i, T.x, ISLAND_Y + 0.33, T.z, PLINTH, 0.66, PLINTH, cream);
      this.setBlock(this.blocks, 2 * i + 1, T.x, BASE_Y - 0.12, T.z, B + 0.14, 0.24, B + 0.14, _c.copy(this.colAlt[i]).multiplyScalar(0.8));
    }
    this.blocks.count = 3 * n;
    this.nextSlot = 0;
    this.hist = this.players.map(() => []);
    this.anim = this.players.map(() => -1);          // block index whose landing is being animated
    this.sway = this.players.map(() => ({ t0: -9, amp: 0, ax: 0, dir: 1, on: false }));
    this.swayOff = this.players.map(() => ({ x: 0, z: 0 }));

    // glowing shell around the sliding blocks (back faces of a slightly larger box)
    this.outlineMat = patchSized(new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, fog: false }), 'outline');
    this.outline = sizedMesh(unit, this.outlineMat, null, n);
    this.outline.count = n;
    for (let i = 0; i < n; i++) this.outline.setMatrixAt(i, ZERO);
    scene.add(this.outline);

    // falling cut-off pieces
    this.pieceMesh = sizedMesh(unit, this.blockMat, this.depthMat, MAX_PIECES);
    this.pieceMesh.castShadow = true;
    this.pieceMesh.count = 0;
    scene.add(this.pieceMesh);
    this.pieces = [];

    // landing guide: soft "shadow" of the overlap on the tower top, turns golden when a drop would be perfect
    const decalTex = canvasTexture('tbDecal2', 64, (g, w) => {
      g.clearRect(0, 0, w, w);
      g.fillStyle = 'rgba(255,255,255,0.55)'; g.beginPath(); g.roundRect(6, 6, w - 12, w - 12, 7); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.roundRect(6, 6, w - 12, w - 12, 7); g.stroke();
    });
    this.decal = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, opacity: 0.5, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), n);
    this.decal.renderOrder = 2; this.decal.frustumCulled = false;
    for (let i = 0; i < n; i++) { this.decal.setMatrixAt(i, ZERO); this.decal.setColorAt(i, SHADOW); }
    scene.add(this.decal);

    // world
    this.sea = makeCloudSea({ lit: '#fff8ec', mid: '#ffdcb4', shadow: '#b4c1ee', gap: '#98ade6' }, SUN);
    scene.add(this.sea);
    this.clouds = makeCumulus(this.seed);
    scene.add(this.clouds);
    makeIslands(scene, this.towers, ISLAND_Y, this.colBase, this.uTime, this.seed);
    this.life = new SkyLife(scene, this.uTime, { seed: this.seed, particles: this.engine.tier.particles, width: (n - 1) * TOWER_SP + 14 });

    this.addChars();
    this.lastCut = this.players.map(() => 0);
    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this._ptPool = Array.from({ length: n * 6 + 8 }, () => ({ x: 0, y: 0, z: 0 }));
    this._pts = [];
    this.engine.rig.lambda = 2.6;
    this.render(0);
    this.engine.rig.update(0, true);
  }

  setBlock(mesh, idx, x, y, z, sx, sy, sz, color, rot) {
    if (rot) _q.setFromEuler(rot); else _q.identity();
    _m4.compose(_p.set(x, y, z), _q, _s.set(1, 1, 1));
    mesh.setMatrixAt(idx, _m4);
    mesh.userData.size.setXYZ(idx, sx, sy, sz);
    if (color) mesh.setColorAt(idx, color);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.userData.size.needsUpdate = true;
    if (color && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  // ---------- per-frame rendering (all peers) ------------------------------------------------
  // Camera framing points come from a preallocated pool (no per-frame allocations).
  addPt(x, y, z) {
    const p = this._ptPool[this._pts.length];
    p.x = x; p.y = y; p.z = z;
    this._pts.push(p);
  }

  blockColor(i, k) { return k % 2 ? this.colAlt[i] : this.colBase[i]; }

  // Final transform of placed block k of tower i (plus the current sway offset).
  placeBlock(i, k, ox = 0, oz = 0) {
    const f = this.hist[i][k], T = this.towers[i];
    this.setBlock(this.blocks, 3 * this.n + f.slot, T.x + (f.x0 + f.x1) / 2 + ox, BASE_Y + k * H + H / 2, T.z + (f.z0 + f.z1) / 2 + oz, f.x1 - f.x0, H, f.z1 - f.z0, this.blockColor(i, k));
  }

  syncHistory(i) {
    const q = this.state.p[i], hist = this.hist[i];
    while (hist.length < q.h) {
      hist.push({ x0: q.x0, x1: q.x1, z0: q.z0, z1: q.z1, slot: this.nextSlot++ });
      this.placeBlock(i, hist.length - 1);
      this.blocks.count = 3 * this.n + this.nextSlot;
    }
  }

  // Tower wobble after a miss or a big cut: the upper blocks sway with a decaying oscillation.
  renderSway(i) {
    const w = this.sway[i], off = this.swayOff[i];
    if (!w.on) return;
    const age = this.time - w.t0, hist = this.hist[i];
    const done = age > 1.4;
    const osc = done ? 0 : w.amp * Math.sin(age * 15) * Math.exp(-age * 3.2) * w.dir;
    const h = Math.max(1, hist.length);
    for (let k = 0; k < hist.length; k++) {
      const f = (k + 1) / h, o = osc * f * f;
      this.placeBlock(i, k, w.ax ? 0 : o, w.ax ? o : 0);
    }
    off.x = w.ax ? 0 : osc; off.z = w.ax ? osc : 0;
    if (done) w.on = false;
  }

  startSway(i, ax, dir, amp) {
    const w = this.sway[i];
    w.t0 = this.time; w.amp = amp; w.ax = ax; w.dir = dir; w.on = true;
  }

  render(dt) {
    const s = this.state;
    if (!s) return;
    const t = s.t, n = this.n;
    this.uTime.value += dt;
    const cam = this.engine.camera.position;
    const building = !s.over && s.p.some((q) => q.live);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < n; i++) {
      this.syncHistory(i);
      const q = s.p[i], T = this.towers[i], hist = this.hist[i];
      const top = BASE_Y + q.h * H;
      if (!building || q.live) { lo = Math.min(lo, top); hi = Math.max(hi, top); }
      const since = t - q.lt;
      this.renderSway(i);
      const off = this.swayOff[i];

      // latest placed block: drop the last centimetres, squash on landing, golden flash when perfect
      const k = hist.length - 1;
      if (k >= 0 && q.lq !== 2 && since >= 0 && since < DROP_T + SQUASH_T + 0.12) {
        const f = hist[k];
        let y = BASE_Y + k * H + H / 2, sy = 1, sxz = 1;
        if (since < DROP_T) { const u = since / DROP_T; y += HOVER * (1 - u * u); } else {
          const u = Math.min(1, (since - DROP_T) / SQUASH_T), a = 0.16 * (1 - u) * (1 - u) * Math.cos(u * TAU);
          sy = 1 - a; sxz = 1 + a * 0.45; y -= (H * (1 - sy)) / 2;
        }
        _c.copy(this.blockColor(i, k));
        if (q.lq === 0) { const fl = clamp(1 - since / 0.42, 0, 1); _c.lerp(GOLD, fl * 0.8).multiplyScalar(1 + fl * 1.3); }
        this.setBlock(this.blocks, 3 * n + f.slot, T.x + (f.x0 + f.x1) / 2 + off.x, y, T.z + (f.z0 + f.z1) / 2 + off.z, (f.x1 - f.x0) * sxz, H * sy, (f.z1 - f.z0) * sxz, _c);
        this.anim[i] = k;
      } else if (this.anim[i] >= 0) {
        if (this.anim[i] < hist.length) this.placeBlock(i, this.anim[i], off.x, off.z);
        this.anim[i] = -1;
      }

      // sliding block + glow shell + landing guide
      const ax = q.h % 2;
      const tcx = (q.x0 + q.x1) / 2, tcz = (q.z0 + q.z1) / 2;
      const wx = q.x1 - q.x0, wz = q.z1 - q.z0;
      const pos = this.slidePos(q, t);
      const bx = (ax ? tcx : tcx + pos) + off.x, bz = (ax ? tcz + pos : tcz) + off.z;
      const showMove = q.live && !s.over && (q.lt < 0 || since > 0.1);
      if (showMove) {
        const pop = q.lt < 0 ? 1 : ease.outBack(clamp((since - 0.1) / 0.24, 0, 1));
        const y = top + HOVER + H / 2;
        this.setBlock(this.blocks, 2 * n + i, T.x + bx, y, T.z + bz, wx * pop, H * pop, wz * pop, this.blockColor(i, q.h));
        const near = clamp(1 - Math.abs(pos) / (TOL * 3), 0, 1);
        const wAx = ax ? wz : wx;
        const danger = clamp((0.9 - wAx) / 0.6, 0, 1);
        const pulse = 0.5 + 0.5 * Math.sin(this.time * (6 + danger * 8) + i);
        _c.copy(this.colBase[i]).lerp(DANGER, danger * pulse * 0.85).lerp(WHITE, near * 0.75);
        _c.multiplyScalar((0.55 + 0.3 * pulse) * (1 - near) + near * 2.6 + 0.35);
        this.setBlock(this.outline, i, T.x + bx, y, T.z + bz, (wx + 0.1) * pop, (H + 0.1) * pop, (wz + 0.1) * pop, _c);
        // landing guide = overlap of the sliding block with the tower top
        const lo2 = ax ? q.z0 : q.x0, hi2 = ax ? q.z1 : q.x1, c = (lo2 + hi2) / 2 + pos, w = hi2 - lo2;
        const ol = Math.max(lo2, c - w / 2), oh = Math.min(hi2, c + w / 2);
        if (oh - ol > 0.02 && since > 0.25) {
          const m = (ol + oh) / 2;
          _m4.compose(_p.set(T.x + (ax ? tcx : m) + off.x, top + 0.006, T.z + (ax ? m : tcz) + off.z), _q.identity(), _s.set(ax ? wx : oh - ol, 1, ax ? oh - ol : wz));
          this.decal.setMatrixAt(i, _m4);
          this.decal.setColorAt(i, Math.abs(pos) <= TOL ? GUIDE_OK : SHADOW);
        } else this.decal.setMatrixAt(i, ZERO);
      } else {
        this.blocks.setMatrixAt(2 * n + i, ZERO); this.outline.setMatrixAt(i, ZERO); this.decal.setMatrixAt(i, ZERO);
      }
      this.renderChar(i, q, T, top, since, bx, bz, tcx + off.x, tcz + off.z, dt, cam);
    }
    this.decal.instanceMatrix.needsUpdate = true;
    if (this.decal.instanceColor) this.decal.instanceColor.needsUpdate = true;
    this.blocks.instanceMatrix.needsUpdate = true; this.outline.instanceMatrix.needsUpdate = true;
    if (this.outline.instanceColor) this.outline.instanceColor.needsUpdate = true;
    this.updatePieces(dt);

    // world animation
    this.sea.material.uniforms.time.value = this.uTime.value;
    this.clouds.rotation.y += dt * 0.004;
    const camObj = this.engine.camera;
    this.life.update(this.engine.rig.target.y, this.engine.renderer.bufH / (2 * Math.tan(THREE.MathUtils.degToRad(camObj.fov) / 2)));

    // keep the shadow frustum around the tower tops that matter
    if (Math.abs(lo - this.fitLo) > 0.8 || Math.abs(hi - this.fitHi) > 0.8) {
      this.fitLo = lo; this.fitHi = hi;
      this.rig.fit(_p.set(0, (lo + hi) / 2 - 0.6, 0), Math.max(12, (hi - lo) / 2 + 8, ((n - 1) * TOWER_SP) / 2 + 5.5));
    }

    // camera: all towers side by side; vertically the tops that are still being built. Finished towers
    // stay in the picture horizontally without dragging the view down.
    this._pts.length = 0;
    for (let i = 0; i < n; i++) {
      const q = s.p[i], T = this.towers[i];
      let top = BASE_Y + q.h * H;
      if (building && !q.live) top = clamp(top, lo - 3, hi);
      this.addPt(T.x - 3.5, top, T.z); this.addPt(T.x + 3.5, top, T.z); this.addPt(T.x, top, T.z - 2.4); this.addPt(T.x, top, T.z + 2.4);
      this.addPt(T.x, top + 2.5, T.z); this.addPt(T.x, top - 1.5, T.z);
    }
    const fov = clamp(36 + (1.55 - camObj.aspect) * 15, 34, 50);
    this.engine.rig.frame(this._pts, { yaw: 0.22, pitch: 0.5, fov, margin: 0.4, minDist: 12, maxDist: 150, pad: 0.03, padTop: 0.13 });
    if (this.playing && DURATION - t < 12) this.audio?.songIntensity(1);
  }

  renderChar(i, q, T, top, since, bx, bz, tcx, tcz, dt, cam) {
    const c = this.chars[i], st = c.state, s = this.state;
    let lx = tcx, lz = tcz, y = top, gy = top, grounded = true, vy = 0, anim = 'idle', expr = 'normal';
    const badCut = q.lq === 1 && this.lastCut[i] > 0.35;
    if (q.lq === 2 && since >= 0 && since < 0.5) {
      // missed: scramble back from the falling block onto the tower
      const k = clamp(since / 0.42, 0, 1);
      lx = lerp(q.dx, tcx, k); lz = lerp(q.dz, tcz, k);
      y = lerp(top + HOVER + H, top, k) + Math.sin(k * Math.PI) * 0.9;
      grounded = k >= 1; vy = k < 0.5 ? 4 : -7; anim = grounded ? 'lose' : 'fall'; expr = 'surprised';
    } else if (!q.live || s.over) {
      anim = !q.live && since < 3 ? 'lose' : 'idle';
      expr = q.live ? 'normal' : 'sad';
    } else {
      const ride = top + HOVER + H;
      if (q.lt < 0 || since >= HOP1) {
        lx = bx; lz = bz; y = ride; gy = ride; expr = 'focused';
        if (badCut && since < HOP1 + 0.7) { anim = 'stun'; expr = 'surprised'; }
      } else if (since < DROP_T) { const k = since / DROP_T; lx = q.dx; lz = q.dz; y = top + HOVER * (1 - k * k); grounded = false; vy = -7; } else if (since < HOP0) { lx = q.dx; lz = q.dz; } else {
        const k = clamp((since - HOP0) / (HOP1 - HOP0), 0, 1), e = k * k * (3 - 2 * k);
        lx = lerp(q.dx, bx, e); lz = lerp(q.dz, bz, e);
        y = lerp(top, ride, k) + Math.sin(k * Math.PI) * 0.85; gy = ride;
        grounded = false; vy = k < 0.5 ? 5 : -5; anim = q.lq === 0 ? 'cheer' : badCut ? 'fall' : 'jump';
      }
      if (q.lq === 0 && since < 0.9) expr = 'happy';
      else if (badCut && since < 1.1) expr = 'surprised';
    }
    st.x = T.x + lx; st.y = y; st.z = T.z + lz;
    st.yaw = Math.atan2(cam.x - st.x, cam.z - st.z);
    st.vx = 0; st.vz = 0; st.vy = vy; st.grounded = grounded; st.groundY = gy;
    st.anim = anim;
    if (this.celebrate) { st.anim = this.celebrate[i] === 1 ? 'win' : 'lose'; st.grounded = true; st.y = top; st.x = T.x + tcx; st.z = T.z + tcz; st.groundY = top; st.vy = 0; } else c.setExpression(expr);
    c.update(dt, st);
  }

  spawnPiece(d, color) {
    const T = this.towers[d.i], q = this.state.p[d.i];
    const ax = d.ax, len = d.b - d.a, mid = (d.a + d.b) / 2, across = (d.c + d.d) / 2, w2 = d.d - d.c;
    const centre = ax ? (q.z0 + q.z1) / 2 : (q.x0 + q.x1) / 2;
    const dir = Math.sign(mid - centre) || 1;
    const out = d.q === 2 ? 0.6 : 1.6;
    if (this.pieces.length >= MAX_PIECES) this.pieces.shift();
    this.pieces.push({
      i: d.i, x: T.x + (ax ? across : mid), y: BASE_Y + d.h * H + HOVER + H / 2, z: T.z + (ax ? mid : across),
      sx: ax ? w2 : len, sz: ax ? len : w2,
      vx: ax ? 0 : dir * out, vy: 1.4, vz: ax ? dir * out : 0,
      rx: 0, rz: 0, wx: ax ? dir * (2.5 + Math.random() * 2) : (Math.random() - 0.5), wz: ax ? (Math.random() - 0.5) : -dir * (2.5 + Math.random() * 2),
      life: 3.6, color, hits: 0,
    });
    return dir;
  }

  // Cut-off pieces tumble down, bounce off lower ledges of their tower / the pedestal / the island,
  // then fall into the clouds.
  updatePieces(dt) {
    const ps = this.pieces, m = this.pieceMesh;
    for (let k = ps.length - 1; k >= 0; k--) {
      const p = ps[k];
      p.life -= dt; p.vy -= 22 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.rx += p.wx * dt; p.rz += p.wz * dt;
      if (p.hits < 2 && p.vy < 0) {
        const T = this.towers[p.i], lx = p.x - T.x, lz = p.z - T.z, bottom = p.y - H / 2;
        const lev = Math.floor((bottom - BASE_Y) / H), hist = this.hist[p.i];
        let floor = null;
        if (lev >= 0 && lev < hist.length) {
          const f = hist[lev];
          if (lx > f.x0 && lx < f.x1 && lz > f.z0 && lz < f.z1) floor = BASE_Y + (lev + 1) * H;
        } else if (lev < 0) {
          if (Math.abs(lx) < PLINTH / 2 && Math.abs(lz) < PLINTH / 2) floor = Math.min(BASE_Y, ISLAND_Y + 0.66);
          else if (Math.hypot(lx, lz) < 2.35) floor = ISLAND_Y;
        }
        if (floor !== null && bottom < floor) {
          p.y = floor + H / 2; p.vy = Math.abs(p.vy) * 0.3; p.hits++;
          const r = Math.max(0.3, Math.hypot(lx, lz)), push = 2.2 / r;
          p.vx += lx * push; p.vz += lz * push;
          p.wx *= -0.7; p.wz *= -0.7;
          this.engine.fx.dust(p.x, floor - 0.1, p.z, 3, 0xfff0dc, 0.7);
        }
      }
      if (p.life <= 0 || p.y < -30) ps.splice(k, 1);
    }
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k];
      _e.set(p.rx, 0, p.rz);
      this.setBlock(m, k, p.x, p.y, p.z, p.sx, H, p.sz, p.color, _e);
    }
    m.count = ps.length;
  }

  // Low cinematic orbit around the tower islands for the intro card.
  introCamera(t) {
    this._pts.length = 0;
    for (const T of this.towers) {
      this.addPt(T.x - 2.6, ISLAND_Y - 1.2, T.z); this.addPt(T.x + 2.6, ISLAND_Y - 1.2, T.z); this.addPt(T.x, 2.4, T.z);
      this.addPt(T.x, ISLAND_Y, T.z - 2.6); this.addPt(T.x, ISLAND_Y, T.z + 2.6);
    }
    this.engine.rig.frame(this._pts, { yaw: -0.45 + t * 0.07, pitch: 0.2, fov: 40, margin: 0.3, minDist: 8, maxDist: 90, pad: 0.05, padTop: 0.05 });
  }

  onPhase(phase) {
    if (phase !== 'results') return;
    const places = this.results(), s = this.state;
    places.forEach((pl, i) => {
      if (pl !== 1) return;
      const q = s.p[i], T = this.towers[i];
      this.engine.fx.confetti(T.x + (q.x0 + q.x1) / 2, BASE_Y + q.h * H + 1.5, T.z + (q.z0 + q.z1) / 2, 90);
    });
  }

  onEvent(type, d) {
    const fx = this.engine.fx, a = this.audio, s = this.state, ui = this.ctx.app?.ui;
    if (type === 'drop') {
      const T = this.towers[d.i], q = s.p[d.i];
      const y = BASE_Y + (d.h + 1) * H;            // top of the placed block
      const cx = T.x + (q.x0 + q.x1) / 2, cz = T.z + (q.z0 + q.z1) / 2;
      const col = this.blockColor(d.i, d.h);
      if (d.q === 0) {
        const big = d.cb >= 3;
        fx.sparkle(cx, y + 0.25, cz, 0xfff1a0, big ? 24 : 14);
        fx.ring(cx, y + 0.03, cz, 0xffe9a0, big ? 5.6 : 4.2, 0.5);
        if (big) fx.burst('star', cx, y + 0.6, cz, { count: 8, color: [0xffe066, 0xffffff, this.colHex[d.i]], speed: [2.5, 5.5], up: 3, size: [0.28, 0.5], life: [0.5, 0.9], gravity: -6, intensity: 2.6 });
        ui?.floatText?.(cx, y + 2.4, cz, d.cb >= 2 ? `PERFEKT! x${d.cb}` : 'PERFEKT!', '#ffd84a');
        a?.sfx('perfect', { x: cx, vol: 0.9, pitch: 1 + Math.min(d.cb - 1, 6) * 0.07 });
        this.lastCut[d.i] = 0;
      } else {
        const dir = this.spawnPiece(d, col);
        this.lastCut[d.i] = d.f || 0;
        // crumbs at the cut line
        const edge = dir > 0 ? d.a : d.b, across = (d.c + d.d) / 2, py = BASE_Y + d.h * H + HOVER + H / 2;
        fx.debris(T.x + (d.ax ? across : edge), py, T.z + (d.ax ? edge : across), { count: d.q === 2 ? 3 : 5, color: [this.colHex[d.i], this.altHex[d.i]], size: [0.07, 0.15], speed: [1, 2.6], up: [1, 3], life: [0.6, 1.1], jitter: 0.6 });
        if (d.q === 2) {
          a?.sfx('fallout', { x: cx, vol: 0.9 });
          a?.sfx('wobble', { x: cx, vol: 0.6 });
          this.engine.rig.shake(0.22);
          this.startSway(d.i, d.ax, dir, 0.16);
          ui?.floatText?.(cx, y + 1.6, cz, 'DANEBEN!', '#ff6b5e');
        } else if (d.f > 0.3) {
          a?.sfx('crumble', { x: cx, vol: 0.5 });
          this.startSway(d.i, d.ax, dir, 0.04 + d.f * 0.08);
        }
      }
      if (d.q !== 2) {
        const hx = (q.x1 - q.x0) / 2, hz = (q.z1 - q.z0) / 2;
        for (const [ox, oz] of [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]]) fx.dust(cx + ox, y - H, cz + oz, 2, 0xfff3e0, 0.6);
        a?.sfx('stack', { x: cx, vol: 0.85, pitch: 0.9 + Math.min(0.5, d.h * 0.012) });
        this.engine.rig.shake(d.q === 0 ? 0.05 : 0.09);
        if ((d.h + 1) % 10 === 0) {
          fx.ring(cx, y + 0.05, cz, this.colBase[d.i].getHex(), 6.5, 0.7);
          fx.burst('spark', cx, y + 0.4, cz, { count: 18, color: [this.colHex[d.i], 0xffffff, 0xffe066], speed: [3, 7], up: 2.5, size: [0.12, 0.26], life: [0.5, 1.0], gravity: -8 });
          ui?.floatText?.(cx, y + 3.3, cz, `${d.h + 1} Blöcke!`, this.players[d.i].color);
          a?.sfx('point', { x: cx, vol: 0.7 });
        }
      }
      this.ctx.app?.input?.rumble?.(this.players[d.i]?.device, d.q === 2 ? 0.8 : 0.35, d.q === 2 ? 220 : 80);
    } else if (type === 'done') {
      const pl = this.players[d.i];
      ui?.feed?.(`${pl.name}: Turm fertig mit ${d.h} ${d.h === 1 ? 'Block' : 'Blöcken'}!`, pl.color);
    } else if (type === 'lead') {
      const pl = this.players[d.i], q = s.p[d.i], T = this.towers[d.i];
      ui?.feed?.(`${pl.name} ist nicht mehr einzuholen!`, pl.color);
      a?.sfx('cheer', { x: T.x, vol: 0.7 });
      fx.confetti(T.x + (q.x0 + q.x1) / 2, BASE_Y + q.h * H + 2, T.z + (q.z0 + q.z1) / 2, 50);
    }
  }

  hud() {
    const s = this.state;
    let best = 0, lead = -1, tie = false;
    s.p.forEach((q, i) => { if (q.h > best) { best = q.h; lead = i; tie = false; } else if (q.h === best && best > 0) tie = true; });
    let info = '';
    if (s.t < 4) info = 'Lass den Block im richtigen Moment fallen!';
    else if (best > 0) info = tie ? `Gleichstand bei ${best} ${best === 1 ? 'Block' : 'Blöcken'}` : `${this.players[lead].name} führt mit ${best} ${best === 1 ? 'Block' : 'Blöcken'}`;
    return { timer: Math.max(0, DURATION - s.t), scores: s.p.map((q) => q.h), status: s.p.map((q) => (q.live || s.over ? '' : 'out')), info };
  }

  results() {
    const s = this.state;
    return Minigame.rankBy(s.p.map((q) => q.h * 100 + Math.round((q.x1 - q.x0) * (q.z1 - q.z0) * 10)));
  }

  finishText() {
    const places = this.results();
    const win = places.map((p, i) => (p === 1 ? i : -1)).filter((i) => i >= 0);
    if (win.length === 1) return `${this.players[win[0]].name} baut am höchsten!`;
    return 'Gleich hoch!';
  }

  dispose() {
    this.depthMat?.dispose();
  }
}
