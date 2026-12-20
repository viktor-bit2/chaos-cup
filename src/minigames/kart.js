// Turbo-Kart: shared-screen mini Grand Prix over three laps on a toy race track.
import * as THREE from 'three';
import { Minigame, NO_INPUT } from '../game/minigame.js';
import { BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { contactShadowMaterial } from '../engine/materials.js';
import { clamp, damp, wrapAngle, lerp } from '../engine/util.js';
import { COLORS } from '../config.js';
import { buildTrack, nearest, posAt, wrapIdx, LAYOUT, HW, CURB, WALL_IN } from './kart/track.js';
import { kartPaintGeometry, kartChromeGeometry, kartGlowGeometry, flameGeometry, wheelGeometry, WHEELS, SEAT, EXHAUST } from './kart/kartmodel.js';
import { buildScenery } from './kart/scenery.js';
import { SkidMarks } from './kart/skids.js';

const LAPS = 3;
const DURATION = 120;          // hard limit (s)
const GRACE = 15;              // others may finish this long after the winner
const VMAX = 9.6;             // top speed on asphalt (m/s)
const ACC = 15;                // engine acceleration
const BRAKE = 11, COAST = 4.5, RELEASE = 8;
const A_LAT = 9, A_LAT_GRASS = 5;   // grip limits (lateral acceleration)
const GRASS_MUL = 0.6;
const BOOST_MUL = 1.42, BOOST_ACC = 24, BOOST_T = 1.15, BOOST_COST = 1 / 3, REFILL = 0.032;
const PAD_T = 0.75, PAD_FILL = 0.25;
const KART_R = 0.88;
const WALL_LIM = WALL_IN - KART_R;
const RESPAWN_T = 2.0;         // seconds off-screen before a straggler is put back to the pack
const BOX_W = 46, BOX_H = 31;  // world-space box the camera can always show
const PADS = [{ s: 8, lat: 1.7 }, { s: 17.5, lat: -1.7 }, { s: 112.5, lat: 0 }, { s: 146, lat: 1.0 }];

const tmpV = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
const tmpM2 = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
const tmpE = new THREE.Euler();
const P0 = {}, P1 = {};

export default class TurboKart extends Minigame {
  static meta = {
    id: 'kart', title: 'Turbo-Kart', music: 'kart', duration: DURATION,
    howto: ['Drück den Stick in die Richtung, in die dein Kart fahren soll – loslassen bremst.', 'A zündet den Turbo! Die Leiste füllt sich langsam und auf leuchtenden Boost-Feldern.', 'Drei Runden – wer zuerst über die Ziellinie fährt, gewinnt!'],
    controls: { move: true, a: 'Turbo', b: null },
  };

  // ---------- deterministic layout ---------------------------------------------------------
  layout() {
    this.tr = buildTrack(LAYOUT);
    const tr = this.tr, L = tr.L;
    this.L = L;
    // start grid behind the line (2 columns, staggered)
    this.grid = [0, 1, 2, 3].map((k) => ({ s: L - 3.2 - 2.7 * k, lat: k % 2 ? 1.7 : -1.7 }));
    // racing line: elastic band relaxation inside the corridor
    const n = tr.n, pts = tr.pts, off = new Float32Array(n), LIM = HW - 1.05;
    const px = new Float32Array(n), pz = new Float32Array(n);
    for (let it = 0; it < 500; it++) {
      for (let i = 0; i < n; i++) { px[i] = pts[i].x + pts[i].nx * off[i]; pz[i] = pts[i].z + pts[i].nz * off[i]; }
      for (let i = 0; i < n; i++) {
        const a = wrapIdx(i - 3, n), b = wrapIdx(i + 3, n), p = pts[i];
        const mx = (px[a] + px[b]) / 2, mz = (pz[a] + pz[b]) / 2;
        const t = (mx - p.x) * p.nx + (mz - p.z) * p.nz;
        off[i] = clamp(off[i] + (t - off[i]) * 0.6, -LIM, LIM);
        px[i] = p.x + p.nx * off[i]; pz[i] = p.z + p.nz * off[i];
      }
    }
    this.line = off;
    // curvature of the racing line
    const kl = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = wrapIdx(i - 3, n), b = wrapIdx(i + 3, n);
      const ax = px[a], az = pz[a], bx = px[i], bz = pz[i], cx = px[b], cz = pz[b];
      const ab = Math.hypot(bx - ax, bz - az), bc = Math.hypot(cx - bx, cz - bz), ca = Math.hypot(ax - cx, az - cz);
      kl[i] = Math.abs((2 * ((bx - ax) * (cz - az) - (bz - az) * (cx - ax))) / Math.max(1e-6, ab * bc * ca));
    }
    for (let it = 0; it < 2; it++) { const c = kl.slice(); for (let i = 0; i < n; i++) kl[i] = (c[wrapIdx(i - 1, n)] + c[i] * 2 + c[wrapIdx(i + 1, n)]) / 4; }
    this.kLine = kl;
    // hairpin centre (for the trophy): arc centre of the 180° segment
    let best = 0, bi = 0;
    for (let i = 0; i < n; i++) if (-pts[i].ks > best) { best = -pts[i].ks; bi = i; }
    const r = 1 / Math.max(0.01, -pts[bi].k || best);
    this.hairpin = { x: pts[bi].x - pts[bi].nx * r, z: pts[bi].z - pts[bi].nz * r };
  }

  lineAt(s) {
    const n = this.tr.n, u = ((s / this.tr.ds) % n + n) % n, i = Math.floor(u), f = u - i;
    return this.line[i] * (1 - f) + this.line[(i + 1) % n] * f;
  }

  // Highest speed that still makes every corner within the next ~28 m (with braking).
  cornerSpeed(s0, aPlan) {
    const tr = this.tr;
    let v = 99;
    for (let d = 0; d <= 28; d += 1) {
      const kap = this.kLine[wrapIdx(Math.floor((s0 + d) / tr.ds), tr.n)];
      const vc = Math.sqrt(aPlan / Math.max(kap, 1e-3));
      v = Math.min(v, Math.sqrt(vc * vc + 2 * 8.5 * d));
    }
    return v;
  }

  initState() {
    this.layout();
    const order = this.rand.shuffle([...Array(this.n).keys()]);
    const k = [];
    for (let i = 0; i < this.n; i++) {
      const g = this.grid[order.indexOf(i)];
      const p = posAt(this.tr, g.s, g.lat, {});
      k.push({
        x: p.x, z: p.z, yaw: p.yaw, sp: 0, sk: 0, b: 0, tb: BOOST_COST, lap: -1, rank: 1, y: 0, rs: 0, of: 0,
        _vx: 0, _vz: 0, _vy: 0, _w: 0, _seg: -1, _s: g.s, _prog: g.s - this.L, _wcd: 0, _pad: [0, 0, 0, 0], _off: 0, _rb: 1, _stk: 0,
      });
    }
    return { t: 0, over: false, ev: [], k, out: [], ft: -1, fs: '1'.repeat(this.n), ll: 0 };
  }

  // ---------- visuals -------------------------------------------------------------------------
  async build() {
    const scene = this.scene, eng = this.engine;
    const { rig } = setupStage(eng, scene, 'day', {
      radius: 26, sunIntensity: 2.35, envIntensity: 0.62, sunDir: [0.42, 0.78, 0.3], fogNear: 95, fogFar: 300,
      envSky: { horizon: '#d8efff', bottom: '#9ccf7a' }, groundColor: '#8fd36a', rimIntensity: 0.7,
    });
    this.lightRig = rig;
    this.arena = { x: 0, y: 0, z: 0, r: 31 };
    this.scenery = buildScenery(this, this.tr, { pads: PADS, grid: this.grid, L: this.L, hairpinCenter: this.hairpin });

    // karts
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe8ecf4, metalness: 1, roughness: 0.18, envMapIntensity: 1.3, vertexColors: true });
    const paintMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, vertexColors: true });
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveIntensity: 2.2, vertexColors: true });
    // vertex colours feed the emissive through a tiny patch
    glowMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb;'); };
    glowMat.customProgramCacheKey = () => 'kartGlow';
    const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.6, 1.2), vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const chromeGeo = kartChromeGeometry(), glowGeo = kartGlowGeometry(), flameGeo = flameGeometry();
    const shadowMat = contactShadowMaterial(0.55);
    const shadowGeo = new THREE.PlaneGeometry(2.3, 3.0).rotateX(-Math.PI / 2);
    const ringGeo = new THREE.RingGeometry(1.32, 1.55, 40).rotateX(-Math.PI / 2);
    this.karts = [];
    for (let i = 0; i < this.n; i++) {
      const col = COLORS.find((c) => c.id === this.players[i].color) || COLORS[i];
      const g = new THREE.Group();
      const body = new THREE.Group();
      g.add(body);
      const paint = new THREE.Mesh(kartPaintGeometry(col.hex, col.dark), paintMat);
      paint.castShadow = true;
      const chr = new THREE.Mesh(chromeGeo, chrome); chr.castShadow = true;
      const glow = new THREE.Mesh(glowGeo, glowMat);
      const flame = new THREE.Mesh(flameGeo, flameMat); flame.visible = false;
      body.add(paint, chr, glow, flame);
      const sh = new THREE.Mesh(shadowGeo, shadowMat); sh.position.y = 0.025; sh.renderOrder = -1;
      const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(col.hex).multiplyScalar(1.3), transparent: true, opacity: 0.85, depthWrite: false, fog: false });
      const ring = new THREE.Mesh(ringGeo, ringMat); ring.position.y = 0.035;
      g.add(sh, ring);
      scene.add(g);
      this.karts.push({ g, body, flame, ring, ringMat, col, wheelSpin: 0, steer: 0, prevYaw: null, yawRate: 0, prevSp: 0, roll: 0, pitch: 0, bounce: 0,
        puffT: 0, dustT: 0, sparkT: 0, skidT: 0, skidOn: false, lastSkidS: 0, expr: 'focused', exprT: 0, hint: -1, lapFlash: 0, drop: 0, hitT: 0, wasOff: false });
    }
    // wheels for all karts: one instanced mesh
    this.wheels = new THREE.InstancedMesh(wheelGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, vertexColors: true }), this.n * 4);
    this.wheels.castShadow = true;
    this.wheels.frustumCulled = false;
    for (let i = 0; i < this.n; i++) for (let w = 0; w < 4; w++) this.wheels.setColorAt(i * 4 + w, new THREE.Color(this.karts[i].col.hex).lerp(new THREE.Color(0xffffff), 0.45));
    scene.add(this.wheels);
    this.skids = new SkidMarks(scene, 900);

    // characters sit in their karts
    this.addChars({ indicator: false });
    this.chars.forEach((c, i) => { this.karts[i].body.add(c.root); c.setExpression('focused'); });

    this.engine.post.params.bloomStrength = 0.36;
    this.engine.post.params.bloomThreshold = 1.0;
    this.engine.post.params.exposure = 1.0;
    this.engine.post.params.saturation = 1.16;
    this.engine.post.params.contrast = 1.1;
    this.engine.post.params.vignette = 0.28;
    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this.brains.forEach((b, i) => { b.mem.bias = (i - 1.5) * 0.45; b.mem.wob = 0; b.mem.wobT = 0; b.mem.mis = 0; b.mem.misA = 0; b.mem.stuck = 0; });
    this.engineLoops = null;
    this.cdT = 0;
    this.camInit = false;
    this.lastLeader = -1;
    this.render(0);
    this.frameCamera(true);
    eng.rig.update(0, true);
  }

  // ---------- simulation (host) -------------------------------------------------------------
  step(dt, inputs) {
    const s = this.state;
    if (s.over) return;
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const fin = s.out.includes(i);
      this.stepKart(i, fin ? this.cruiseInput(i) : (inputs[i] || NO_INPUT), dt, fin);
    }
    this.collideKarts();
    this.updateRace(dt);
    if (s.out.length >= n || (s.ft >= 0 && s.t - s.ft >= GRACE) || s.t >= DURATION) s.over = true;
  }

  stepKart(i, inp, dt, fin) {
    const s = this.state, k = s.k[i], tr = this.tr;
    k._wcd = Math.max(0, k._wcd - dt);
    for (let p = 0; p < 4; p++) k._pad[p] = Math.max(0, k._pad[p] - dt);
    k.rs = Math.max(0, k.rs - dt);
    // drop-in after a respawn
    if (k.y > 0 || k._vy > 0) {
      k._vy -= 32 * dt; k.y += k._vy * dt;
      if (k.y <= 0) { k.y = 0; k._vy = 0; this.emit('land', i); }
    }
    const nr = nearest(tr, k.x, k.z, k._seg);
    k._seg = nr.i;
    const al = Math.abs(nr.lat);
    const grass = al > HW + CURB * 0.8;
    // turbo meter + activation
    k.tb = Math.min(1, k.tb + REFILL * dt);
    if (inp.aP && k.b <= 0.15 && k.tb >= BOOST_COST - 1e-4 && k.y <= 0.01) {
      k.tb -= BOOST_COST; k.b = BOOST_T; this.emit('turbo', i);
    }
    k.b = Math.max(0, k.b - dt);
    // boost pads
    for (let p = 0; p < PADS.length; p++) {
      const pd = PADS[p];
      let ds = nr.s - pd.s; if (ds > this.L / 2) ds -= this.L; if (ds < -this.L / 2) ds += this.L;
      if (Math.abs(ds) < 1.6 && Math.abs(nr.lat - pd.lat) < 1.4 && k._pad[p] <= 0 && k.y <= 0.01) {
        k._pad[p] = 1.5; k.b = Math.max(k.b, PAD_T); k.tb = Math.min(1, k.tb + PAD_FILL); this.emit('pad', i);
      }
    }
    // steering: turn towards the stick direction (absolute, camera yaw = 0)
    const m = Math.hypot(inp.x, inp.y);
    let vx = k._vx, vz = k._vz;
    const spd0 = Math.hypot(vx, vz);
    let thr = 0, wT = 0, brake = !!inp.b;
    const air = k.y > 0.05;
    if (m > 0.2 && !air) {
      const want = Math.atan2(inp.x, inp.y);
      const d = wrapAngle(want - k.yaw);
      const wMax = Math.min(1.5 + spd0 * 0.45, Math.max(2.05, 27 / Math.max(1, spd0)));
      wT = clamp(d * 5.5, -wMax, wMax);
      thr = clamp((m - 0.25) / 0.5, 0, 1);
      const ad = Math.abs(d);
      if (ad > 0.95) thr *= clamp(1 - (ad - 0.95) / 1.25, 0.2, 1);
      if (ad > 2.3 && spd0 > 3) brake = true;
    }
    k._w += (wT - k._w) * (1 - Math.exp(-13 * dt));
    k.yaw = wrapAngle(k.yaw + k._w * dt);
    const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw), rx = -fz, rz = fx;
    let vf = vx * fx + vz * fz, vl = vx * rx + vz * rz;
    // lateral grip (capped => drift / slide)
    const grip = (grass ? A_LAT_GRASS : A_LAT) * (air ? 0 : 1);
    let dvl = -vl * (1 - Math.exp(-11 * dt));
    const cap = grip * dt;
    if (Math.abs(dvl) > cap) dvl = Math.sign(dvl) * cap;
    vl += dvl;
    // longitudinal
    let vmax = VMAX * (grass ? GRASS_MUL : 1) * k._rb * (this.players[i].bot ? 0.86 + 0.14 * (this.brains[i].skill) : 1) * (fin ? 0.62 : 1);
    if (k.b > 0) vmax *= grass ? 1.2 : BOOST_MUL;
    let a = 0;
    if (!air) {
      if (brake) a = -BRAKE * Math.sign(vf);
      else if (thr > 0) a = vf > vmax ? -(vf - vmax) * 2.2 : ACC * thr * (1 - Math.max(0, vf) / vmax) + (vf < 0 ? 6 : 0);
      else a = -(m > 0.2 ? COAST : RELEASE) * Math.sign(vf);
      if (vf > vmax && !brake) a = Math.min(a, -(vf - vmax) * 2.2);
      if (k.b > 0) a = Math.max(a, BOOST_ACC * (1 - vf / vmax));
      if (grass) a -= Math.sign(vf) * 1.5;
    }
    const nvf = vf + a * dt;
    vf = (vf > 0 && nvf < 0 && thr === 0) || (vf < 0 && nvf > 0 && thr === 0 && k.b <= 0) ? 0 : nvf;
    vx = vf * fx + vl * rx; vz = vf * fz + vl * rz;
    k.x += vx * dt; k.z += vz * dt;
    // barrier collision (slide along the track boundary)
    const n2 = nearest(tr, k.x, k.z, k._seg);
    k._seg = n2.i;
    if (Math.abs(n2.lat) > WALL_LIM) {
      const sg = Math.sign(n2.lat), p = tr.pts[n2.i];
      const over = Math.abs(n2.lat) - WALL_LIM;
      k.x -= p.nx * sg * over; k.z -= p.nz * sg * over;
      const vn = (vx * p.nx + vz * p.nz) * sg;
      if (vn > 0) {
        vx -= p.nx * sg * vn * 1.35; vz -= p.nz * sg * vn * 1.35;
        const fr = clamp(vn * 0.045, 0.02, 0.3);
        vx *= 1 - fr; vz *= 1 - fr;
        // turn the nose along the wall
        const tyaw = Math.atan2(p.tx * Math.sign(vx * p.tx + vz * p.tz || 1), p.tz * Math.sign(vx * p.tx + vz * p.tz || 1));
        k.yaw = wrapAngle(k.yaw + wrapAngle(tyaw - k.yaw) * clamp(vn * 0.05, 0, 0.35));
        if (vn > 1.6 && k._wcd <= 0) {
          k._wcd = 0.3;
          this.emit('wall', { i, x: Math.round((k.x + p.nx * sg * KART_R) * 10) / 10, z: Math.round((k.z + p.nz * sg * KART_R) * 10) / 10, v: Math.round(vn) });
        }
      }
    }
    k._vx = vx; k._vz = vz;
    k.sp = Math.hypot(vx, vz);
    k.sk = air ? 0 : clamp((Math.abs(vl) - 0.9) / 3.2, 0, 1);
    // stuck detection (bots use it)
    k._stk = k.sp < 1.2 ? k._stk + dt : 0;
    // progress / laps
    let dsn = n2.s - k._s;
    if (dsn < -this.L / 2) dsn += this.L; else if (dsn > this.L / 2) dsn -= this.L;
    k._s = n2.s;
    this.setProgress(i, k._prog + dsn);
  }

  setProgress(i, prog) {
    const s = this.state, k = s.k[i];
    k._prog = prog;
    const lap = Math.floor(prog / this.L);
    if (lap === k.lap) return;
    const up = lap > k.lap;
    k.lap = lap;
    if (!up || s.out.includes(i)) return;
    if (lap >= LAPS) {
      s.out.push(i);
      if (s.ft < 0) s.ft = s.t;
      this.emit('fin', { i, p: s.out.length });
    } else if (lap >= 1) {
      const last = lap === LAPS - 1;
      this.emit('lap', { i, l: lap + 1 });
      if (last && !s.ll) { s.ll = 1; this.emit('last', i); }
    }
  }

  collideKarts() {
    const s = this.state, n = this.n, D = KART_R * 2;
    for (let i = 0; i < n; i++) {
      const a = s.k[i];
      for (let j = i + 1; j < n; j++) {
        const b = s.k[j];
        if (a.rs > 0 || b.rs > 0 || a.y > 0.3 || b.y > 0.3) continue;
        const fi = s.out.includes(i), fj = s.out.includes(j);
        if (fi !== fj) continue;        // finished karts are ghosts for the racers
        const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
        if (d2 >= D * D) continue;
        const d = Math.sqrt(d2) || 1e-3, nx = dx / d, nz = dz / d, over = D - d;
        a.x -= nx * over / 2; a.z -= nz * over / 2; b.x += nx * over / 2; b.z += nz * over / 2;
        const vrel = (b._vx - a._vx) * nx + (b._vz - a._vz) * nz;
        if (vrel < 0) {
          const jimp = -(1.55) * vrel / 2 + 0.6;
          a._vx -= nx * jimp; a._vz -= nz * jimp; b._vx += nx * jimp; b._vz += nz * jimp;
          // a little spin
          const side = (a._vx * nz - a._vz * nx) > 0 ? 1 : -1;
          a._w += side * Math.min(2.5, -vrel * 0.35); b._w -= side * Math.min(2.5, -vrel * 0.35);
          if (-vrel > 2.2) this.emit('bump', { i, j, v: Math.round(-vrel), x: Math.round((a.x + b.x) * 5) / 10, z: Math.round((a.z + b.z) * 5) / 10 });
        }
      }
    }
  }

  updateRace(dt) {
    const s = this.state, n = this.n, L = this.L;
    const racing = [];
    for (let i = 0; i < n; i++) if (!s.out.includes(i)) racing.push(i);
    racing.sort((a, b) => s.k[b]._prog - s.k[a]._prog);
    // ranks: finishers in order, then by progress
    s.out.forEach((i, r) => { s.k[i].rank = r + 1; });
    racing.forEach((i, r) => { s.k[i].rank = s.out.length + r + 1; });
    if (!racing.length) { s.fs = '1'.repeat(n); return; }
    // rubber band: karts behind the leader get a little extra top speed
    const lead = s.k[racing[0]]._prog;
    for (const i of racing) s.k[i]._rb = 1 + clamp((lead - s.k[i]._prog) / 55, 0, 1) * 0.12;
    // which racers fit on one screen (leader first, then by progress)
    const fr = new Array(n).fill(false);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const i of racing) {
      const k = s.k[i];
      const nx0 = Math.min(x0, k.x), nx1 = Math.max(x1, k.x), nz0 = Math.min(z0, k.z), nz1 = Math.max(z1, k.z);
      if (nx1 - nx0 <= BOX_W && nz1 - nz0 <= BOX_H) { x0 = nx0; x1 = nx1; z0 = nz0; z1 = nz1; fr[i] = true; }
    }
    let fs = '';
    let tail = -1;
    for (const i of racing) if (fr[i]) tail = i;
    for (let i = 0; i < n; i++) {
      const k = s.k[i];
      const racingI = !s.out.includes(i);
      if (!racingI || fr[i]) { k._off = 0; } else k._off += dt;
      k.of = Math.min(1, k._off / RESPAWN_T);
      fs += fr[i] || !racingI ? '1' : '0';
      if (racingI && k._off >= RESPAWN_T && tail >= 0) this.respawn(i, tail);
    }
    s.fs = fs;
    void L;
  }

  // Put a straggler back behind the last kart that is still on screen.
  respawn(i, tail) {
    const s = this.state, k = s.k[i], t = s.k[tail], L = this.L;
    let sT = t._s - 5;
    // pick the free lateral slot
    let bestLat = 0, bestD = -1;
    for (const lat of [0, -2.2, 2.2, -1.1, 1.1]) {
      const p = posAt(this.tr, sT, lat, P0);
      let dmin = 99;
      for (let j = 0; j < this.n; j++) if (j !== i) dmin = Math.min(dmin, Math.hypot(s.k[j].x - p.x, s.k[j].z - p.z));
      if (dmin > bestD) { bestD = dmin; bestLat = lat; }
    }
    let dsn = ((sT - k._s) % L + L) % L;
    if (dsn > L / 2) dsn -= L;
    // never carry a kart over the finish line
    if (k._prog + dsn > LAPS * L - 2) { dsn = LAPS * L - 2 - k._prog; sT = k._s + dsn; }
    const p = posAt(this.tr, sT, bestLat, P0);
    k.x = p.x; k.z = p.z; k.yaw = p.yaw;
    const v = Math.max(4, Math.min(9, t.sp * 0.7));
    k._vx = p.tx * v; k._vz = p.tz * v; k._w = 0;
    k.y = 3.2; k._vy = 0; k.rs = 1.0; k._off = 0; k.of = 0; k.b = 0;
    k._seg = -1;
    const nr = nearest(this.tr, k.x, k.z, -1);
    k._seg = nr.i; k._s = nr.s;
    this.setProgress(i, k._prog + dsn);
    this.emit('respawn', i);
  }

  // Finished karts cruise along the racing line (victory lap).
  cruiseInput(i) {
    const k = this.state.k[i];
    const p = posAt(this.tr, k._s + 6, this.lineAt(k._s + 6), P1);
    const dx = p.x - k.x, dz = p.z - k.z, d = Math.hypot(dx, dz) || 1;
    return { x: dx / d * 0.8, y: dz / d * 0.8, a: false, b: false, aP: false, bP: false };
  }

  botInput(i, dt) {
    const s = this.state, k = s.k[i], b = this.brains[i], sk = b.skill, mem = b.mem;
    if (!k || s.out.includes(i)) return NO_INPUT;
    b.tick(dt);
    const spd = k.sp;
    const out = { x: 0, y: 0, a: false, b: false, aP: false, bP: false };
    // wobble (imprecision) as a slow random walk, bigger for weak bots
    mem.wobT -= dt;
    if (mem.wobT <= 0) { mem.wobT = 0.5 + this.simRand() * 0.8; mem.wobGoal = (this.simRand() - 0.5) * 2 * (1 - sk) * 1.8; }
    mem.wob = damp(mem.wob, mem.wobGoal || 0, 2, dt);
    // look ahead along the racing line
    const la = 3.2 + spd * (0.4 + (1 - sk) * 0.12);
    const sT = k._s + la;
    let lat = this.lineAt(sT) * (0.45 + 0.55 * sk) + mem.bias * (1 - sk * 0.5) + mem.wob;
    // overtaking: someone close ahead on our line -> go around
    for (let j = 0; j < this.n; j++) {
      if (j === i) continue;
      const o = s.k[j];
      let ds = o._s - k._s; if (ds < -this.L / 2) ds += this.L; if (ds > this.L / 2) ds -= this.L;
      if (ds > 0.5 && ds < 7) {
        const on = nearest(this.tr, o.x, o.z, o._seg >= 0 ? o._seg : -1, 14, P1);
        const myLat = this.lineAt(k._s + ds);
        if (Math.abs(on.lat - lat) < 1.8) lat += (on.lat > myLat ? -1 : 1) * (1.2 + sk * 0.8);
      }
    }
    lat = clamp(lat, -HW + 0.6, HW - 0.6);
    const tp = posAt(this.tr, sT, lat, P0);
    let dx = tp.x - k.x, dz = tp.z - k.z;
    // stuck against a wall: aim further down the track centre
    if (k._stk > 0.8) { const q = posAt(this.tr, k._s + 9, 0, P0); dx = q.x - k.x; dz = q.z - k.z; }
    // occasional blunders by weaker bots
    if (mem.mis > 0) { mem.mis -= dt; const c = Math.cos(mem.misA), sn = Math.sin(mem.misA); const nx = dx * c - dz * sn; dz = dx * sn + dz * c; dx = nx; }
    else if (this.simRand() < (1 - sk) * (1 - sk) * 0.35 * dt) { mem.mis = 0.35 + this.simRand() * 0.4; mem.misA = (this.simRand() < 0.5 ? -1 : 1) * (0.5 + this.simRand() * 0.5); }
    const d = Math.hypot(dx, dz) || 1;
    // speed control from the corner ahead
    const aPlan = A_LAT * (0.66 + 0.3 * sk);
    const vT = this.cornerSpeed(k._s + 1, aPlan) * (0.92 + 0.08 * sk);
    let mag = 1;
    if (spd > vT + 0.5) mag = 0.24;
    if (spd > vT + 2.6) out.b = true;
    out.x = (dx / d) * mag; out.y = (dz / d) * mag;
    // turbo on straights (good bots), randomly (weak bots)
    if (k.tb >= BOOST_COST && k.b <= 0 && k.y <= 0 && b.think <= 0.05) {
      const ahead = this.cornerSpeed(k._s + 3, aPlan);
      const good = ahead > VMAX * 1.25 && spd > 7;
      const p = good ? 0.25 + sk * 0.6 : (1 - sk) * 0.05;
      if (b.chance(p) && (k.tb > 0.9 || good)) { out.a = out.aP = true; }
    }
    return out;
  }

  // ---------- rendering (all peers) ---------------------------------------------------------
  onPhase(p) {
    if (p === 'countdown') this.cdT = 0;
    if (p === 'results') this.stopEngines(0.6);
  }

  startEngines() {
    if (this.engineLoops || !this.audio) return;
    this.engineLoops = this.players.map(() => this.audio.loop('engine', { vol: 0.08, pitch: 0.7 }));
  }

  stopEngines(fade = 0.2) {
    if (!this.engineLoops) return;
    for (const h of this.engineLoops) h?.stop(fade);
    this.engineLoops = [];
  }

  render(dt) {
    const s = this.state;
    if (!s) return;
    const t = this.time;
    this.scenery.update(dt, t);
    // start lights
    if (this.phase === 'countdown') {
      this.cdT += dt;
      const stepT = this.ctx.fast ? 0.3 : 0.85;
      this.scenery.uLit.value = Math.min(5, Math.floor(this.cdT / (stepT * 3) * 5 + 1));
      this.scenery.uGreen.value = 0;
    } else if (this.phase === 'play' || this.phase === 'finish' || this.phase === 'results') {
      this.scenery.uLit.value = 0; this.scenery.uGreen.value = 1;
    } else { this.scenery.uLit.value = 0; this.scenery.uGreen.value = 0; }
    if ((this.phase === 'countdown' || this.phase === 'play') && !this.engineLoops) this.startEngines();
    // crowd excitement
    const cheerGoal = this.phase === 'results' || s.out.length ? 1 : this.phase === 'play' ? 0.45 : 0.25;
    this.scenery.uCheer.value = damp(this.scenery.uCheer.value, Math.max(cheerGoal, this.cheerKick || 0), 3, dt);
    this.cheerKick = Math.max(0, (this.cheerKick || 0) - dt * 0.5);
    // the camera-side pillar of the start arch fades while a kart is close to the line, so it never hides one
    if (this.scenery.pillarFade) {
      const ln = this._linePos || (this._linePos = posAt(this.tr, 0, 0, {}));
      let near = false;
      if (this.phase !== 'intro') for (const k of s.k) if (Math.abs(k.x - ln.x) < 11 && Math.abs(k.z - ln.z) < 11) { near = true; break; }
      this._pillarA = damp(this._pillarA ?? 1, near ? 0.18 : 1, 7, dt);
      this.scenery.pillarFade(this._pillarA);
    }
    const fx = this.engine.fx;
    for (let i = 0; i < this.n; i++) this.renderKart(i, dt, fx);
    this.wheels.instanceMatrix.needsUpdate = true;
    this.skids.update(t);
    if (this.phase !== 'intro' && this.phase !== 'results') this.frameCamera(false);
    if (this.playing && s.ft >= 0) this.audio?.songIntensity(1);
  }

  renderKart(i, dt, fx) {
    const s = this.state, k = s.k[i], v = this.karts[i], c = this.chars[i];
    const g = v.g;
    g.position.set(k.x, k.y, k.z);
    g.rotation.y = k.yaw;
    // yaw rate / acceleration estimates (render side, smoothed)
    if (v.prevYaw === null) v.prevYaw = k.yaw;
    const dy = dt > 0 ? wrapAngle(k.yaw - v.prevYaw) / dt : 0;
    v.prevYaw = k.yaw;
    v.yawRate = damp(v.yawRate, clamp(dy, -4, 4), 10, dt);
    const acc = dt > 0 ? (k.sp - v.prevSp) / dt : 0;
    v.prevSp = k.sp;
    v.roll = damp(v.roll, clamp(-v.yawRate * k.sp * 0.006, -0.16, 0.16), 6, dt);
    v.pitch = damp(v.pitch, clamp(-acc * 0.006, -0.08, 0.08) + (k.b > 0 ? -0.05 : 0), 6, dt);
    const nr = nearest(this.tr, k.x, k.z, v.hint, 14, P1);
    v.hint = nr.i;
    const al = Math.abs(nr.lat);
    const grass = al > HW + CURB * 0.8, curb = !grass && al > HW - 0.1;
    const rough = (grass ? 0.035 : curb ? 0.03 : 0.006) * Math.min(1, k.sp / 6);
    v.bounce = rough * Math.sin(this.time * 38 + i * 1.7) + rough * 0.6 * Math.sin(this.time * 23 + i);
    v.body.position.y = v.bounce + (k.y > 0 ? 0 : 0);
    v.body.rotation.set(v.pitch + rough * Math.sin(this.time * 31 + i) * 0.6, 0, v.roll);
    // drop-in squash
    if (k.rs > 0) { const sq = 1 + Math.sin(k.rs * 9) * 0.08 * k.rs; v.body.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq)); } else v.body.scale.set(1, 1, 1);
    v.ring.visible = k.y < 1.5;
    v.ringMat.opacity = 0.55 + 0.35 * Math.sin(this.time * 4 + i) ** 2;
    // flames
    v.flame.visible = k.b > 0.02;
    if (v.flame.visible) { const f = 0.75 + Math.random() * 0.5; v.flame.scale.set(1, 1, f * (0.7 + Math.min(1, k.b) * 0.6)); }
    // wheels
    v.wheelSpin += (k.sp / 0.3) * dt;
    v.steer = damp(v.steer, clamp(v.yawRate * 0.22, -0.5, 0.5), 12, dt);
    g.updateMatrixWorld();
    for (let w = 0; w < 4; w++) {
      const wd = WHEELS[w];
      tmpE.set(v.wheelSpin * (0.32 / wd.r), wd.front ? v.steer : 0, 0, 'YXZ');
      tmpQ.setFromEuler(tmpE);
      tmpM.compose(tmpV.set(wd.x, wd.r + (v.bounce * 0.3), wd.z), tmpQ, tmpS.set(wd.w, wd.r, wd.r));
      tmpM2.multiplyMatrices(g.matrixWorld, tmpM);
      this.wheels.setMatrixAt(i * 4 + w, tmpM2);
    }
    // driver
    const fin = s.out.includes(i);
    let anim = 'drive';
    let lyaw = clamp(v.yawRate * 0.12, -0.35, 0.35);
    if (this.celebrate) {
      anim = this.celebrate[i] === 1 ? 'win' : 'lose';
      const cam = this.engine.camera.position;
      lyaw = wrapAngle(Math.atan2(cam.x - k.x, cam.z - k.z) - k.yaw);
    } else if (fin && s.out.indexOf(i) === 0) anim = 'win';
    v.exprT = Math.max(0, v.exprT - dt);
    if (!this.celebrate) {
      let e = v.exprT > 0 ? v.expr : 'focused';
      if (v.exprT <= 0) {
        if (fin) e = s.out.indexOf(i) < 2 ? 'happy' : 'normal';
        else if (k.b > 0) e = 'happy';
        else if (k.rank === 1 && this.playing) e = 'happy';
      }
      c.setExpression(e);
    }
    const cs = c.state;
    cs.x = SEAT.x; cs.y = SEAT.y; cs.z = SEAT.z; cs.yaw = lyaw;
    cs.vx = 0; cs.vy = 0; cs.vz = 0; cs.grounded = true; cs.groundY = null; cs.anim = anim;
    c.update(dt, cs);
    // ---- particles & marks (purely visual, every peer) ----
    if (k.y > 0.05) return;
    const yawS = Math.sin(k.yaw), yawC = Math.cos(k.yaw);
    const wx = (lx, lz) => k.x + lx * yawC + lz * yawS;
    const wz = (lx, lz) => k.z - lx * yawS + lz * yawC;
    // exhaust puffs while accelerating, flames sparks while boosting
    v.puffT -= dt;
    if (v.puffT <= 0 && this.phase !== 'intro') {
      v.puffT = k.b > 0 ? 0.035 : (acc > 1 && k.sp < 11 ? 0.11 : 0.3);
      for (const e of EXHAUST) {
        const ex = wx(e.x, e.z - 0.15), ez = wz(e.x, e.z - 0.15);
        if (k.b > 0) fx.burst('spark', ex, e.y + 0.05, ez, { count: 2, color: [0xffb347, 0xff6a2a, 0xfff1a8], speed: [0.5, 2], up: 0.6, size: [0.12, 0.26], life: [0.15, 0.35], gravity: 1, drag: 2, dir: { x: -yawS * 4, y: 0, z: -yawC * 4 } });
        else fx.burst('smoke', ex, e.y + 0.05, ez, { count: 1, color: 0xd8dce6, speed: [0.2, 0.6], up: 0.8, size: [0.12, 0.2], sizeEnd: 0.5, life: [0.4, 0.7], alpha: 0.5, gravity: 0.6, drag: 2.5, intensity: 1 });
      }
    }
    // dust off track
    if (grass && k.sp > 3) {
      v.dustT -= dt;
      if (v.dustT <= 0) { v.dustT = 0.06; fx.dust(wx(0, -0.8), 0, wz(0, -0.8), 2, 0xb9a77a, 0.9); }
    }
    // skid marks + skid sound
    const skidding = k.sk > 0.35 && !grass && k.sp > 4;
    if (skidding) {
      const travelled = Math.hypot(k.x - (v.lsx ?? k.x), k.z - (v.lsz ?? k.z));
      if (!v.skidOn || travelled > 0.32) {
        for (const w of [2, 3]) { const wd = WHEELS[w]; this.skids.add(wx(wd.x, wd.z), wz(wd.x, wd.z), k.yaw, Math.min(1, k.sk * 1.3), this.time); }
        v.lsx = k.x; v.lsz = k.z;
      }
      v.skidT -= dt;
      if (!v.skidOn && v.skidT <= 0) { this.audio?.sfx('skid', { x: k.x, vol: 0.25 + k.sk * 0.3 }); v.skidT = 0.6; }
      if (Math.random() < 0.3) fx.burst('smoke', wx(0, -0.7), 0.15, wz(0, -0.7), { count: 1, color: 0xe6e6ec, speed: [0.3, 1], up: 0.5, size: [0.25, 0.4], sizeEnd: 1.1, life: [0.4, 0.8], alpha: 0.35, gravity: 0.3, drag: 2, intensity: 1 });
    }
    v.skidOn = skidding;
    // engine sound
    const h = this.engineLoops?.[i];
    if (h) h.set({ pitch: 0.62 + Math.min(1.5, k.sp / VMAX) * 0.85 + (k.b > 0 ? 0.25 : 0), vol: (this.players[i].bot ? 0.05 : 0.09) + Math.min(1, k.sp / VMAX) * 0.05 });
  }

  frameCamera(snap) {
    const s = this.state, rig = this.engine.rig;
    const pts = this._camPts || (this._camPts = []);
    pts.length = 0;
    const pool = this._camPool || (this._camPool = Array.from({ length: 16 }, () => ({ x: 0, y: 0, z: 0 })));
    let pi = 0;
    const add = (x, y, z) => { const p = pool[pi++]; p.x = x; p.y = y; p.z = z; pts.push(p); };
    const racingAll = s.out.length >= this.n;
    for (let i = 0; i < this.n; i++) {
      const k = s.k[i];
      const fin = s.out.includes(i);
      if (!racingAll && fin) continue;
      if (s.fs[i] === '0') continue;
      add(k.x, 0, k.z);
      add(k.x + (k._vx ?? 0) * 0, 0, k.z);
      const ld = Math.min(6, k.sp * 0.45);
      add(k.x + Math.sin(k.yaw) * ld, 0, k.z + Math.cos(k.yaw) * ld);
    }
    if (!pts.length) for (let i = 0; i < this.n; i++) add(s.k[i].x, 0, s.k[i].z);
    if (this.phase === 'countdown' || this.phase === 'loading' || (this.phase === 'play' && s.t < 1.2)) {
      const a = posAt(this.tr, 2.5, 0, P0);
      add(a.x, 4, a.z);
    }
    const portrait = this.engine.camera.aspect < 1;
    rig.lambda = snap ? 50 : 3.5;
    rig.frame(pts, { yaw: 0, pitch: portrait ? 0.98 : 0.9, fov: portrait ? 44 : 36, margin: 3.2, minDist: portrait ? 30 : 25, maxDist: 160, pad: 0.04, padTop: 0.14 });
    // keep the sun's shadow frustum on the action
    if (typeof rig.goalPos?.distanceTo !== 'function') return;   // headless host in netsim
    const tg = rig.goalTarget;
    const dist = rig.goalPos.distanceTo(tg);
    this.lightRig.fit(tmpV.set(tg.x, 0, tg.z), clamp(dist * 0.62, 18, 46));
  }

  resultsCamera(t) {
    const places = this.celebrate;
    if (!places) return;
    const pts = [];
    this.state.k.forEach((k, i) => { if (places[i] === 1) pts.push({ x: k.x, y: k.y + 1.2, z: k.z }); });
    if (!pts.length) return;
    if (this._resYaw === undefined) this._resYaw = 0.35;
    this.engine.rig.lambda = 2.5;
    this.engine.rig.frame(pts, { yaw: this._resYaw + Math.sin(t * 0.4) * 0.2, pitch: 0.42, fov: 34, margin: 2.2, minDist: 6, maxDist: 20, pad: 0.12, padTop: 0.1 });
  }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio, ui = this.ctx.app?.ui;
    const P = this.players;
    switch (type) {
      case 'turbo': {
        const k = s.k[d], v = this.karts[d];
        a?.sfx('boost', { x: k.x, vol: 0.8 });
        const bx = k.x - Math.sin(k.yaw) * 1.4, bz = k.z - Math.cos(k.yaw) * 1.4;
        fx.burst('spark', bx, 0.5, bz, { count: 16, color: [0xffd04a, 0xff7a2a, 0xffffff], speed: [2, 6], up: 1, size: [0.15, 0.32], life: [0.2, 0.5], gravity: -2, intensity: 3 });
        fx.ring(k.x, 0.08, k.z, 0xffc46a, 3.2, 0.45);
        v.expr = 'happy'; v.exprT = 1.2;
        this.ctx.app?.input?.rumble?.(P[d].device, 0.5, 160);
        break;
      }
      case 'pad': {
        const k = s.k[d];
        a?.sfx('powerup', { x: k.x, vol: 0.45, pitch: 1.2 });
        a?.sfx('whoosh', { x: k.x, vol: 0.5 });
        fx.burst('star', k.x, 0.6, k.z, { count: 8, color: [0x5ff0ff, 0xffffff, 0xffe066], speed: [2, 4.5], up: 2, size: [0.25, 0.45], life: [0.3, 0.6], intensity: 3 });
        break;
      }
      case 'wall': {
        fx.burst('spark', d.x, 0.45, d.z, { count: 6 + Math.min(14, d.v * 2), color: [0xffd27a, 0xffffff, 0xff9a3c], speed: [2, 5 + d.v * 0.4], up: 2, size: [0.08, 0.18], life: [0.2, 0.5], gravity: -12, intensity: 3 });
        a?.sfx(d.v > 5 ? 'thud' : 'bump', { x: d.x, vol: clamp(0.2 + d.v * 0.06, 0.2, 0.8) });
        if (d.v > 6) { this.engine.rig.shake(0.18); const v = this.karts[d.i]; v.expr = 'dizzy'; v.exprT = 0.9; this.ctx.app?.input?.rumble?.(P[d.i].device, 0.6, 120); }
        break;
      }
      case 'bump': {
        fx.burst('star', d.x, 0.9, d.z, { count: 5 + Math.min(8, d.v), color: 0xffffff, speed: [2, 5], size: [0.2, 0.4], life: [0.25, 0.5], intensity: 2.5 });
        a?.sfx('bump', { x: d.x, vol: clamp(0.3 + d.v * 0.07, 0.3, 1) });
        if (d.v > 5) this.engine.rig.shake(0.15);
        for (const i of [d.i, d.j]) { const v = this.karts[i]; v.expr = d.v > 5 ? 'angry' : 'surprised'; v.exprT = 0.7; this.ctx.app?.input?.rumble?.(P[i].device, 0.45, 100); }
        break;
      }
      case 'lap': {
        const k = s.k[d.i];
        const last = d.l === LAPS;
        a?.sfx(last ? 'whistle' : 'tick', { x: k.x, vol: last ? 0.35 : 0.6 });
        ui?.floatText(k.x, 2.4, k.z, last ? 'Letzte Runde!' : `Runde ${d.l}`, P[d.i].color);
        break;
      }
      case 'last': {
        ui?.feed(`${P[d].name}: Letzte Runde!`, P[d].color);
        this.cheerKick = 0.8;
        break;
      }
      case 'fin': {
        const k = s.k[d.i];
        const line = posAt(this.tr, 0, 0, P0);
        fx.confetti(line.x, 5.5, line.z, d.p === 1 ? 140 : 50);
        a?.sfx(d.p === 1 ? 'fanfare' : 'cheer', { x: k.x, vol: d.p === 1 ? 0.8 : 0.6 });
        if (d.p === 1) { a?.sfx('cheer', { vol: 0.7 }); this.engine.flash(0.25); }
        ui?.feed(d.p === 1 ? `${P[d.i].name} gewinnt das Rennen!` : `${P[d.i].name} ist im Ziel (${d.p}.)`, P[d.i].color);
        ui?.floatText(k.x, 2.6, k.z, `${d.p}.`, P[d.i].color);
        const v = this.karts[d.i]; v.expr = d.p === 1 ? 'happy' : 'normal'; v.exprT = 3;
        this.cheerKick = 1;
        this.ctx.app?.input?.rumble?.(P[d.i].device, 0.8, 300);
        break;
      }
      case 'respawn': {
        const k = s.k[d];
        fx.smokePuff(k.x, 1.0, k.z, 8, 0xffffff, 0.8);
        fx.burst('star', k.x, 2.5, k.z, { count: 8, color: P[d].color ? new THREE.Color(this.karts[d].col.hex).getHex() : 0xffffff, speed: [1, 3], size: [0.25, 0.45], life: [0.3, 0.6], intensity: 2.5 });
        a?.sfx('pop', { x: k.x, vol: 0.6 });
        const v = this.karts[d]; v.expr = 'surprised'; v.exprT = 1.2;
        break;
      }
      case 'land': {
        const k = s.k[d];
        fx.dust(k.x, 0, k.z, 8, 0xe8e2d6, 1.1);
        fx.ring(k.x, 0.06, k.z, 0xffffff, 2.6, 0.4);
        a?.sfx('land', { x: k.x, vol: 0.6 });
        break;
      }
      default: break;
    }
  }

  hud() {
    const s = this.state;
    const scores = s.k.map((k, i) => {
      const fp = s.out.indexOf(i);
      if (fp >= 0) return `Ziel ${fp + 1}.`;
      return `${k.rank}. · R${clamp(k.lap + 1, 1, LAPS)}/${LAPS}`;
    });
    let lead = -1;
    for (const k of s.k) lead = Math.max(lead, k.lap);
    let info = '';
    if (s.out.length) info = 'Gleich ist Schluss!';
    else if (lead >= LAPS - 1) info = 'Letzte Runde!';
    else info = `Runde ${clamp(lead + 1, 1, LAPS)}/${LAPS}`;
    const h = { scores, info, bars: s.k.map((k) => k.tb) };
    if (s.ft >= 0) h.timer = Math.max(0, GRACE - (s.t - s.ft));
    else if (s.t > DURATION - 15) h.timer = Math.max(0, DURATION - s.t);
    return h;
  }

  finishText() {
    const s = this.state;
    if (s.out.length) return `${this.players[s.out[0]].name} gewinnt!`;
    return 'Zeit um!';
  }

  results() {
    const s = this.state;
    const score = s.k.map((k, i) => {
      const fp = s.out.indexOf(i);
      return fp >= 0 ? 1e6 - fp : k._prog ?? 0;
    });
    return Minigame.rankBy(score);
  }

  dispose() {
    this.stopEngines(0.1);
    this.skids?.dispose();
  }
}
