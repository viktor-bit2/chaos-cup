// Heiße Bombe: hot potato in a circus ring at dusk. Touch someone to pass the bomb on –
// whoever holds it when the (hidden) fuse runs out is blown out of the ring. Last one standing wins.
import * as THREE from 'three';
import { Minigame } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, knock, steer, MOVE_DEFAULTS, BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { canvasTexture } from '../engine/materials.js';
import { clamp, TAU, damp, lerp } from '../engine/util.js';
import { buildFairground, CURB_R } from './bombe/fairground.js';

const DURATION = 120;
const RING_R = 10.2;            // max distance of a player's centre from the middle
const HEAD_Y = 2.38;            // bomb height above its carrier's feet
const BOMB_SCALE = 1.3;         // the bomb must read clearly from the high shared-screen camera
const DROP_TIME = 1.15;
const BOOM_PAUSE = 2.6;
const PASS_TIME = 0.22;
const GIVE_IMMUNE = 0.95;       // the giver can't get the bomb straight back (gives a short head start)
const CATCH_LOCK = 0.25;        // a new carrier can't pass it on instantly
const HEAT_TIME = 3.2;          // seconds of audible/visible warning before the bang
const CFG = {
  ...MOVE_DEFAULTS, speed: 6.5, accel: 62, jumpButton: null, dashButton: 'a',
  dashSpeed: 16.5, dashTime: 0.17, dashCooldown: 1.15, dashKnock: 8.5, knockLift: 2.2,
};
const G = -36;

// --------------------------------------------------------------------------------------------
// the cartoon bomb
function buildBomb() {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0x252b48, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08, emissive: 0xff2a10, emissiveIntensity: 0, sheen: 0.4, sheenColor: 0x6d7cff });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.44, 40, 28), bodyMat);
  body.castShadow = true;
  group.add(body);
  const brass = new THREE.MeshStandardMaterial({ color: 0xffc457, metalness: 1, roughness: 0.28 });
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.16, 24), brass);
  cap.position.set(0.02, 0.44, 0); cap.rotation.z = -0.12;
  group.add(cap);
  const capRim = new THREE.Mesh(new THREE.TorusGeometry(0.155, 0.03, 8, 24).rotateX(Math.PI / 2), brass);
  capRim.position.set(0.03, 0.52, 0); capRim.rotation.z = -0.12;
  group.add(capRim);
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.03, 0.5, 0), new THREE.Vector3(0.05, 0.66, 0.02), new THREE.Vector3(0.14, 0.78, 0.05),
    new THREE.Vector3(0.27, 0.78, 0.04), new THREE.Vector3(0.35, 0.68, 0.0),
  ]);
  const fuseGeo = new THREE.TubeGeometry(curve, 30, 0.032, 8, false);
  const fuse = new THREE.Mesh(fuseGeo, new THREE.MeshStandardMaterial({ color: 0xd7b98a, roughness: 0.9 }));
  group.add(fuse);
  const glowTex = canvasTexture('bombeGlow', 64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.2, 'rgba(255,220,150,0.8)'); gr.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  const spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(4, 2.6, 1.0), blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  spark.scale.setScalar(0.55);
  spark.renderOrder = 22;
  group.add(spark);
  // cute angry face (front = +z)
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0d0c16, roughness: 0.3 });
  const eyeGeo = new THREE.SphereGeometry(1, 16, 12);
  const face = new THREE.Group();
  group.add(face);
  const pupils = [], brows = [];
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(eyeGeo, white); e.scale.set(0.105, 0.13, 0.06); e.position.set(0.13 * s, 0.07, 0.4); e.rotation.y = 0.3 * s;
    const pu = new THREE.Mesh(eyeGeo, dark); pu.scale.set(0.055, 0.07, 0.03); pu.position.set(0.125 * s, 0.06, 0.448);
    const br = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.1, 4, 8).rotateZ(Math.PI / 2), white);
    br.position.set(0.13 * s, 0.22, 0.4); br.rotation.set(0, 0.3 * s, -0.4 * s);
    face.add(e, pu, br);
    pupils.push(pu); brows.push(br);
  }
  const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.016, 6, 16, Math.PI).rotateZ(Math.PI), white);
  mouth.position.set(0, -0.09, 0.425);
  face.add(mouth);
  const idx = fuseGeo.index.count;
  const sparkLocal = new THREE.Vector3();
  const setBurn = (k) => {
    k = clamp(k, 0, 0.94);
    const segs = Math.max(1, Math.round(30 * (1 - k)));
    fuseGeo.setDrawRange(0, Math.min(idx, segs * 8 * 6));
    curve.getPointAt(segs / 30, sparkLocal);
    spark.position.copy(sparkLocal);
  };
  setBurn(0);
  return { group, body, bodyMat, spark, sparkLocal, setBurn, face, pupils, brows, mouth };
}

function ringDecal(color, inner, outer) {
  const m = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  m.renderOrder = 4;
  return m;
}

export default class Bombe extends Minigame {
  static meta = {
    id: 'bombe', title: 'Heiße Bombe', music: 'bombe', duration: DURATION,
    howto: [
      'Wer die Bombe hat, muss sie loswerden: einfach jemanden berühren!',
      'Die Lunte ist geheim – piept die Bombe, wird es höchste Zeit.',
      'Wer beim Knall die Bombe hält, fliegt raus. Wer zuletzt übrig ist, gewinnt.',
    ],
    controls: { move: true, a: 'Sprinten', b: null },
  };

  initState() {
    const p = [];
    const off = this.n === 2 ? Math.PI / 2 : Math.PI / 4;
    for (let i = 0; i < this.n; i++) {
      const a = (i / this.n) * TAU + off;
      const m = makeMover(Math.cos(a) * 5.2, Math.sin(a) * 5.2, Math.atan2(-Math.cos(a), -Math.sin(a)));
      m.fly = 0;
      p.push(m);
    }
    return {
      t: 0, over: false, ev: [], p, out: [],
      h: -1, nx: -1, bs: 0, bx: 0, by: 30, bz: 0, heat: 0, fz: 0,
      st: 'drop', pt: 0, rnd: 1,
      _fuse: 0, _imm: p.map(() => 0), _lock: 0, _pass: null,
    };
  }

  async build() {
    const scene = this.scene;
    setupStage(this.engine, scene, 'dusk', {
      radius: 13.5, sunDir: [-0.42, 0.78, -0.46], sunColor: '#ffd7b0', sunIntensity: 2.5, envIntensity: 0.95,
      sky: { clouds: 0.35, stars: 0.7 }, envSky: { horizon: '#ffb48f', bottom: '#8a5a8a', top: '#4a5fc9' },
      fillColor: '#6c7dff', fillIntensity: 1.4, groundColor: '#c98a5a', fogNear: 55, fogFar: 175, rimIntensity: 1.1,
    });
    this.arena = { x: 0, y: 0, z: 0, r: 12.5 };
    this.fair = buildFairground(scene, { particles: this.engine.tier.particles });

    this.bomb = buildBomb();
    this.bomb.group.visible = false;
    scene.add(this.bomb.group);
    this.dropShadow = new THREE.Mesh(new THREE.CircleGeometry(0.55, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.dropShadow.renderOrder = 3;
    this.targetRing = ringDecal(0xff3b2a, 0.7, 0.95);
    this.heatRing = ringDecal(0xff5a1a, 0.95, 1.6);
    scene.add(this.dropShadow, this.targetRing, this.heatRing);

    this.addChars();
    this.engine.rig.frameArena(CURB_R + 0.4, { pitch: 0.86, fov: 36 });
    this.engine.rig.update(0, true);
    this.engine.rig.lambda = 3;
    const pp = this.engine.post.params;
    pp.exposure = 1.08; pp.bloomStrength = 0.7; pp.saturation = 1.12; pp.vignette = 0.36; pp.contrast = 1.05;

    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this.botOut = this.players.map(() => ({ x: 0, y: 0, a: false, b: false, aP: false, bP: false }));
    this.world = {
      ground: (x, z, maxY) => (0 <= maxY ? 0 : null),
      collide: (p) => {
        const r = Math.hypot(p.x, p.z);
        if (r <= RING_R) return;
        const nx = p.x / r, nz = p.z / r;
        p.x = nx * RING_R; p.z = nz * RING_R;
        const vn = p.vx * nx + p.vz * nz;
        if (vn > 0) { p.vx -= 1.55 * vn * nx; p.vz -= 1.55 * vn * nz; p._bonk = Math.max(p._bonk || 0, vn); }
      },
    };
    this.evBuf = [];
    this.holdK = this.players.map(() => 0);
    this.smokeT = this.players.map(() => 0);
    this.beepT = 0;
    this.sparkT = 0;
    this.fuseLoop = null;
    this.camPts = [];
    for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; this.camPts.push({ x: Math.cos(a) * (CURB_R + 0.3), y: 0, z: Math.sin(a) * (CURB_R + 0.3) }); }
    this.tmpV = new THREE.Vector3();
  }

  // ---------- simulation (host) -------------------------------------------------------------
  pickHolder() {
    const alive = [];
    this.state.p.forEach((p, i) => { if (p.alive) alive.push(i); });
    return alive.length ? alive[Math.floor(this.simRand() * alive.length)] : -1;
  }

  passTo(j) {
    const s = this.state, from = s.h;
    s._imm[from] = GIVE_IMMUNE;
    s.h = j; s._lock = CATCH_LOCK;
    s._pass = { from, to: j, t: 0 };
    this.emit('pass', { a: from, b: j });
  }

  explode() {
    const s = this.state, i = s.h, p = s.p[i];
    const ex = p.x, ez = p.z;
    p.alive = 0; p.fly = 1; p.gr = 0; p.gy = 0; p.dash = 0; p.anim = 'dead';
    s.out.push(i);
    let ox = p.x, oz = p.z, r = Math.hypot(ox, oz);
    if (r < 0.6) { const a = this.simRand() * TAU; ox = Math.cos(a); oz = Math.sin(a); } else { ox /= r; oz /= r; }
    const vy = 15, flight = (2 * vy) / -G;
    const dist = CURB_R + 3.0 + this.simRand() * 1.5 - Math.min(r, RING_R);
    p.vx = (ox * dist) / flight; p.vz = (oz * dist) / flight; p.vy = vy;
    // shock wave pushes the others away
    for (let j = 0; j < this.n; j++) {
      const q = s.p[j];
      if (j === i || !q.alive) continue;
      const dx = q.x - ex, dz = q.z - ez, d = Math.hypot(dx, dz);
      if (d < 4.5 && d > 1e-3) { knock(q, dx / d, dz / d, 4 + 9 * (1 - d / 4.5), 2.5); q.stun = Math.max(q.stun, 0.2); }
    }
    s.h = -1; s.bs = 0; s._pass = null; s.heat = 0;
    s.st = 'boom'; s.pt = 0;
    this.emit('boom', { i, x: ex, z: ez });
  }

  stepDead(p, i, dt) {
    if (!p.fly) return;
    p.vy += G * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.yaw += dt * 10;
    if (p.y <= 0 && p.vy < 0) {
      p.y = 0; p.vy = 0; p.vx = 0; p.vz = 0; p.fly = 0; p.gr = 1; p.anim = 'stun';
      this.emit('land', { i, x: p.x, z: p.z });
    }
  }

  step(dt, inputs) {
    const s = this.state;
    s.pt += dt;
    const ev = this.evBuf;
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      if (!p.alive) { this.stepDead(p, i, dt); continue; }
      p.speedMul = i === s.h ? 1.08 : 1;
      ev.length = 0;
      stepMover(p, inputs[i], dt, this.world, CFG, ev);
      for (const e of ev) if (e === 'dash') this.emit('dash', i);
      if (p._bonk > 5.5) this.emit('bonk', { i, x: p.x, z: p.z });
      p._bonk = 0;
      if (s._imm[i] > 0) s._imm[i] = Math.max(0, s._imm[i] - dt);
    }
    collidePlayers(s.p, CFG, (i, j, strength, att) => { if (att >= 0 || strength > 6) this.emit('hit', { i, j, a: att }); });

    switch (s.st) {
      case 'drop': {
        if (s.nx < 0 || !s.p[s.nx].alive) {
          s.nx = this.pickHolder();
          if (s.nx < 0) { s.over = true; break; }
          this.emit('newbomb', s.nx);
        }
        const q = s.p[s.nx];
        const k = clamp(s.pt / DROP_TIME, 0, 1);
        s.bs = 1; s.bx = q.x; s.bz = q.z; s.by = lerp(q.y + 17, q.y + HEAD_Y, k * k);
        s.heat = 0; s.fz = 0;
        if (k >= 1) {
          s.h = s.nx; s.nx = -1; s.st = 'live'; s.pt = 0; s.bs = 2;
          s._fuse = s.rnd === 1 ? 13 + this.simRand() * 5 : 10 + this.simRand() * 6.5;
          s._lock = CATCH_LOCK;
          this.emit('catch', s.h);
        }
        break;
      }
      case 'live': {
        s._fuse -= dt; s._lock -= dt;
        s.heat = clamp(1 - s._fuse / HEAT_TIME, 0, 1);
        s.fz = clamp(s.pt / 19, 0, 0.94);
        const holder = s.p[s.h];
        if (s._pass) {
          const ps = s._pass;
          ps.t += dt;
          const a = s.p[ps.from], b = s.p[ps.to];
          const k = clamp(ps.t / PASS_TIME, 0, 1);
          s.bx = lerp(a.x, b.x, k); s.bz = lerp(a.z, b.z, k);
          s.by = lerp(a.y, b.y, k) + HEAD_Y + Math.sin(k * Math.PI) * 1.4;
          s.bs = 3;
          if (k >= 1) { s._pass = null; s.bs = 2; }
        } else {
          s.bx = holder.x; s.by = holder.y + HEAD_Y; s.bz = holder.z; s.bs = 2;
          if (s._lock <= 0) {
            let best = -1, bd = CFG.radius * 2 + 0.25;
            for (let j = 0; j < this.n; j++) {
              const q = s.p[j];
              if (j === s.h || !q.alive || s._imm[j] > 0) continue;
              const d = Math.hypot(q.x - holder.x, q.z - holder.z);
              if (d < bd && Math.abs(q.y - holder.y) < 1.2) { bd = d; best = j; }
            }
            if (best >= 0) this.passTo(best);
          }
        }
        if (s._fuse <= 0 && !s._pass) this.explode();
        break;
      }
      case 'boom': {
        if (s.pt >= BOOM_PAUSE) {
          const alive = s.p.filter((p) => p.alive).length;
          if (alive <= 1) {
            s.over = true;
            const w = s.p.findIndex((p) => p.alive);
            if (w >= 0) this.emit('win', w);
          } else {
            s.st = 'drop'; s.pt = 0; s.rnd++; s.nx = -1; s.heat = 0; s.fz = 0;
          }
        }
        break;
      }
      default: break;
    }
    if (s.t >= DURATION) s.over = true;
  }

  // ---------- bots (host) ---------------------------------------------------------------------
  botInput(i, dt) {
    const s = this.state, p = s.p[i], b = this.brains[i];
    if (!p.alive) return null;
    const rethink = b.tick(dt);
    const out = this.botOut[i];
    out.x = 0; out.y = 0; out.a = out.aP = out.b = out.bP = false;
    if (s.st === 'live' && s.h === i) return this.botChase(i, p, b, out, rethink);
    const threat = s.st === 'live' ? s.h : s.st === 'drop' ? s.nx : -1;
    if (threat === i) return this.botChase(i, p, b, out, rethink, true);
    if (threat >= 0) return this.botFlee(i, p, b, out, threat, rethink);
    // pause between rounds: drift to a personal spot
    const a = b.mem.homeA ?? (b.mem.homeA = this.simRand() * TAU);
    const v = steer(p, Math.cos(a) * 4.5, Math.sin(a) * 4.5, 1.5);
    out.x = v.x * 0.6; out.y = v.y * 0.6;
    return out;
  }

  botChase(i, p, b, out, rethink, soon = false) {
    const s = this.state, skill = b.skill;
    if (rethink || b.mem.tgt === undefined || b.mem.tgt < 0 || !s.p[b.mem.tgt]?.alive || s._imm[b.mem.tgt] > 0) {
      let best = -1, bs = 1e9;
      for (let j = 0; j < this.n; j++) {
        const q = s.p[j];
        if (j === i || !q.alive) continue;
        let d = Math.hypot(q.x - p.x, q.z - p.z);
        if (s._imm[j] > 0) d += 7;
        d -= skill * Math.max(0, Math.hypot(q.x, q.z) - 6.5) * 0.9;     // cornered players are easy prey
        d += this.simRand() * (1.6 - skill);
        if (j === b.mem.tgt) d -= 1.2;                                      // stick with the current prey
        if (d < bs) { bs = d; best = j; }
      }
      b.mem.tgt = best;
    }
    if (b.mem.tgt < 0) return out;
    const q = s.p[b.mem.tgt];
    const d = Math.hypot(q.x - p.x, q.z - p.z) || 1e-6;
    const lead = clamp(d / (CFG.speed * 1.08), 0, 1.1) * (0.2 + 0.8 * skill);
    let ax = q.x + q.vx * lead, az = q.z + q.vz * lead;
    const ar = Math.hypot(ax, az);
    if (ar > RING_R - 0.3) { ax *= (RING_R - 0.3) / ar; az *= (RING_R - 0.3) / ar; }
    const v = steer(p, ax, az, 0.3);
    const urgency = soon ? 0.75 : 1;
    if (!soon && d < 3.5 && d > 0.9 && p.dcd <= 0 && b.chance(0.025 + skill * 0.11 + s.heat * 0.12)) {
      const vx = ax - p.x, vz = az - p.z, vl = Math.hypot(vx, vz) || 1;
      out.a = out.aP = true; out.x = vx / vl; out.y = vz / vl;
      return out;
    }
    const noise = (1 - skill) * 0.5;
    out.x = clamp(v.x * urgency + (this.simRand() - 0.5) * noise, -1, 1);
    out.y = clamp(v.y * urgency + (this.simRand() - 0.5) * noise, -1, 1);
    return out;
  }

  botFlee(i, p, b, out, h, rethink) {
    const s = this.state, skill = b.skill, H = s.p[h];
    // the bot reacts to where it *saw* the carrier a moment ago (reaction time by skill)
    if (b.mem.seenT === undefined || b.t - b.mem.seenT > b.mem.react) {
      b.mem.hx = H.x + H.vx * 0.35 * skill; b.mem.hz = H.z + H.vz * 0.35 * skill;
      b.mem.seenT = b.t; b.mem.react = b.reaction() * 0.8;
    }
    const hx = b.mem.hx, hz = b.mem.hz;
    const dH = Math.hypot(p.x - hx, p.z - hz) || 1e-6;
    if (rethink || b.mem.dir === undefined || dH < 4.5) {
      let best = 0, bestS = -1e9;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * TAU, cx = Math.cos(a), cz = Math.sin(a);
        const tx = p.x + cx * 2.8, tz = p.z + cz * 2.8;
        const tr = Math.hypot(tx, tz);
        const wall = Math.max(0, tr - (RING_R - 1.6));
        const dist = Math.hypot(tx - hx, tz - hz);
        let crowd = 0;
        for (let j = 0; j < this.n; j++) {
          if (j === i || j === h || !s.p[j].alive) continue;
          const dd = Math.hypot(tx - s.p[j].x, tz - s.p[j].z);
          if (dd < 2.4) crowd += 2.4 - dd;
        }
        const keep = b.mem.dir !== undefined ? Math.cos(a - b.mem.dir) * 0.6 : 0;   // smooth decisions
        const sc = dist - wall * (2 + skill * 2.5) - crowd * 0.6 + keep + (this.simRand() - 0.5) * (1.6 - skill);
        if (sc > bestS) { bestS = sc; best = a; }
      }
      b.mem.dir = best;
    }
    const urgency = clamp(1.45 - dH / 7.5, 0.2, 1);
    const close = dH < 2.8;
    if (close && p.dcd <= 0 && b.chance(0.015 + skill * 0.08 + (H.dash > 0 ? skill * 0.35 : 0))) {
      out.a = out.aP = true; out.x = Math.cos(b.mem.dir); out.y = Math.sin(b.mem.dir);
      return out;
    }
    const noise = (1 - skill) * 0.4;
    out.x = clamp(Math.cos(b.mem.dir) * urgency + (this.simRand() - 0.5) * noise, -1, 1);
    out.y = clamp(Math.sin(b.mem.dir) * urgency + (this.simRand() - 0.5) * noise, -1, 1);
    return out;
  }

  // ---------- rendering (all peers) -------------------------------------------------------
  render(dt) {
    const s = this.state, t = this.time;
    this.fair.update(dt, t);
    const holder = s.st === 'live' ? s.h : -1;
    const dropK = s.st === 'drop' ? clamp(s.pt / DROP_TIME, 0, 1) : 0;

    for (let i = 0; i < this.n; i++) {
      const p = s.p[i], c = this.chars[i];
      if (p.alive) {
        this.syncChar(i, p, dt);
        c.setIndicator(true);
        if (!this.celebrate) {
          let expr = 'normal';
          if (i === holder) expr = s.heat > 0.45 ? 'surprised' : 'focused';
          else if (holder >= 0) { const H = s.p[holder]; if (Math.hypot(H.x - p.x, H.z - p.z) < 3) expr = 'surprised'; }
          if (s.st === 'boom' && s.pt < 2) expr = 'happy';
          c.setExpression(expr);
        }
      } else {
        c.setIndicator(false);
        const st = c.state;
        st.x = p.x; st.y = p.y; st.z = p.z; st.yaw = p.yaw; st.vx = 0; st.vz = 0; st.vy = p.vy;
        st.grounded = !p.fly; st.groundY = 0; st.anim = p.fly ? 'dead' : 'stun';
        c.update(dt, st);
        c.root.rotation.x = p.fly ? Math.sin(t * 9 + i) * 0.9 : damp(c.root.rotation.x, 0, 10, dt);
        this.smokeT[i] -= dt;
        if (this.smokeT[i] <= 0) {
          this.smokeT[i] = p.fly ? 0.05 : 0.7 + Math.random() * 0.6;
          this.engine.fx.burst('smoke', p.x, p.y + (p.fly ? 0.8 : 1.5), p.z, { count: p.fly ? 2 : 1, color: 0x3a3540, speed: [0.2, 0.6], up: 1.2, size: [0.35, 0.55], sizeEnd: 1.1, life: [0.8, 1.4], alpha: 0.55, gravity: 0.6, drag: 1.5, intensity: 1 });
        }
      }
      // arms up while carrying the bomb
      const holding = (i === s.h && (s.bs === 2 || s.bs === 3)) || (s.st === 'drop' && s.nx === i && dropK > 0.8);
      this.holdK[i] = damp(this.holdK[i], holding && p.alive ? 1 : 0, 14, dt);
      const k = this.holdK[i];
      if (k > 0.01) {
        const [aL, aR] = c.arms;
        aL.pivot.rotation.z = lerp(aL.pivot.rotation.z, -2.85, k); aR.pivot.rotation.z = lerp(aR.pivot.rotation.z, 2.85, k);
        aL.pivot.rotation.x = lerp(aL.pivot.rotation.x, -0.25, k); aR.pivot.rotation.x = lerp(aR.pivot.rotation.x, -0.25, k);
      }
    }

    this.renderBomb(dt, t, dropK);

    // camera: the whole ring (+ anybody still inside)
    const pts = this.camPts.slice();
    for (const p of s.p) if (p.alive) pts.push(p);
    this.engine.rig.frame(pts, { pitch: 0.86, fov: 36, margin: 0.4, minDist: 12 });
    if (this.playing && s.p.filter((p) => p.alive).length === 2) this.audio?.songIntensity(1);
  }

  renderBomb(dt, t, dropK) {
    const s = this.state, B = this.bomb, fx = this.engine.fx;
    const visible = s.bs !== 0 && !this.celebrate;
    B.group.visible = visible;
    let bx = s.bx, by = s.by, bz = s.bz;
    if (visible && s.bs === 2 && s.h >= 0) {
      const c = this.chars[s.h].root.position;
      bx = c.x; by = c.y + HEAD_Y + Math.sin(t * 7) * 0.04; bz = c.z;
    }
    const heat = s.heat;
    if (visible) {
      B.group.position.set(bx, by, bz);
      const cam = this.engine.camera.position;
      const shake = heat * heat * 0.12;
      B.group.rotation.set(
        (s.bs === 1 ? t * 9 : Math.sin(t * 3.1) * 0.08) + (Math.random() - 0.5) * shake,
        Math.atan2(cam.x - bx, cam.z - bz),
        Math.sin(t * 2.3) * 0.1 + (Math.random() - 0.5) * shake,
      );
      const pulse = heat > 0 ? 0.5 + 0.5 * Math.sin(t * (9 + heat * 32)) : 0;
      B.group.scale.setScalar(BOMB_SCALE * (1 + heat * 0.24 + pulse * heat * 0.12));
      B.bodyMat.emissiveIntensity = heat * (0.4 + pulse * 2.2);
      B.setBurn(s.fz);
      B.spark.scale.setScalar(0.45 + Math.random() * 0.25 + heat * 0.3);
      for (const br of B.brows) br.visible = heat > 0.25 || s.bs === 1;
      B.mouth.rotation.z = heat > 0.5 ? Math.PI : 0;
      B.mouth.position.y = heat > 0.5 ? -0.13 : -0.09;
      // fuse sparks
      this.sparkT -= dt;
      if (this.sparkT <= 0) {
        this.sparkT = 0.045;
        const w = B.group.localToWorld(this.tmpV.copy(B.sparkLocal));
        fx.burst('spark', w.x, w.y, w.z, { count: 2, color: [0xffd27a, 0xff8a3d], speed: [1, 3], up: 1.5, size: [0.06, 0.12], sizeEnd: 0.01, life: [0.2, 0.45], gravity: -6, drag: 1, intensity: 3 });
      }
    }
    // drop telegraph: shadow + red target ring under the next carrier
    if (s.st === 'drop' && s.nx >= 0) {
      const q = s.p[s.nx];
      this.dropShadow.position.set(q.x, 0.02, q.z);
      this.dropShadow.scale.setScalar(0.5 + dropK * 0.8);
      this.dropShadow.material.opacity = 0.15 + dropK * 0.4;
      this.targetRing.position.set(q.x, 0.03, q.z);
      this.targetRing.material.opacity = 0.5 + 0.5 * Math.sin(t * 16);
      this.targetRing.scale.setScalar(1.6 - dropK * 0.6);
    } else {
      this.dropShadow.material.opacity = 0;
      this.targetRing.material.opacity = 0;
    }
    // heat ring under the carrier
    if (s.st === 'live' && s.h >= 0 && !this.celebrate) {
      const c = this.chars[s.h].root.position;
      this.heatRing.position.set(c.x, 0.035, c.z);
      this.heatRing.material.opacity = (0.15 + heat * 0.85) * (0.6 + 0.4 * Math.sin(t * (6 + heat * 26)));
      this.heatRing.scale.setScalar(1 + heat * 0.5);
    } else this.heatRing.material.opacity = 0;

    // fuse loop + accelerating beeps
    const live = s.st === 'live' && this.playing;
    if (live && !this.fuseLoop) this.fuseLoop = this.audio?.loop('fuse', { vol: 0.3 }) || null;
    if (this.fuseLoop) this.fuseLoop.set({ vol: 0.25 + heat * 0.45, pitch: 1 + heat * 0.6 });
    if (!live && this.fuseLoop) { this.fuseLoop.stop(); this.fuseLoop = null; }
    if (live && heat > 0) {
      this.beepT -= dt;
      if (this.beepT <= 0) {
        this.audio?.sfx('beep', { x: bx, vol: 0.55 + heat * 0.45, pitch: 1 + heat * 0.35 });
        this.beepT = lerp(0.5, 0.085, heat);
      }
    } else this.beepT = 0;
  }

  onPhase(phase) {
    if (phase === 'finish' || phase === 'results') {
      if (this.fuseLoop) { this.fuseLoop.stop(); this.fuseLoop = null; }
    }
  }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio, ui = this.ctx.app?.ui;
    switch (type) {
      case 'dash': {
        const p = s.p[d];
        fx.dust(p.x, 0, p.z, 5, 0xf3d2a0, 0.8);
        a?.sfx('dash', { x: p.x, vol: 0.7 });
        break;
      }
      case 'hit': {
        const p1 = s.p[d.i], p2 = s.p[d.j];
        const x = (p1.x + p2.x) / 2, z = (p1.z + p2.z) / 2;
        fx.burst('star', x, 1, z, { count: d.a >= 0 ? 8 : 3, color: 0xffffff, speed: [2, 5], size: [0.25, 0.45], life: [0.25, 0.5], intensity: 2.5 });
        if (d.a >= 0) { this.engine.rig.shake(0.25); a?.sfx('bump', { x }); this.ctx.app?.input?.rumble?.(this.players[d.a === d.i ? d.j : d.i]?.device, 0.6, 120); }
        else a?.sfx('boing', { x, vol: 0.4 });
        break;
      }
      case 'bonk': {
        fx.dust(d.x, 0.2, d.z, 4, 0xffffff, 0.7);
        a?.sfx('boing', { x: d.x, vol: 0.5, pitch: 0.8 });
        break;
      }
      case 'newbomb': {
        a?.sfx('fallout', { vol: 0.8 });
        break;
      }
      case 'catch': {
        const p = s.p[d];
        fx.burst('star', p.x, HEAD_Y, p.z, { count: 10, color: [0xffd23f, 0xff6a3d], speed: [2, 4], size: [0.25, 0.4], life: [0.3, 0.6], intensity: 2.5 });
        fx.dust(p.x, 0, p.z, 8, 0xf3d2a0, 1);
        this.engine.rig.shake(0.2);
        a?.sfx('thud', { x: p.x, vol: 0.7 });
        a?.sfx('boing', { x: p.x, vol: 0.6, pitch: 1.2 });
        ui?.floatText?.(p.x, HEAD_Y + 0.8, p.z, '💣!', this.players[d].color);
        this.chars[d]?.setExpression('surprised');
        break;
      }
      case 'pass': {
        const g = s.p[d.a], r = s.p[d.b];
        fx.burst('star', (g.x + r.x) / 2, HEAD_Y, (g.z + r.z) / 2, { count: 6, color: 0xffe08a, speed: [1.5, 3], size: [0.2, 0.35], life: [0.25, 0.45], intensity: 2.2 });
        a?.sfx('pop', { x: r.x, vol: 0.8 });
        a?.sfx('whoosh', { x: r.x, vol: 0.5 });
        ui?.floatText?.(r.x, HEAD_Y + 0.9, r.z, '!', this.players[d.b].color);
        this.ctx.app?.input?.rumble?.(this.players[d.b]?.device, 0.4, 90);
        break;
      }
      case 'boom': {
        const y = HEAD_Y;
        fx.explosion(d.x, y, d.z, 1.6);
        fx.burst('spark', d.x, y, d.z, { count: 30, color: [0xffe066, 0xff7a2f, 0xffffff], speed: [6, 14], up: 3, size: [0.15, 0.35], life: [0.4, 0.9], gravity: -12, intensity: 4 });
        fx.smokePuff(d.x, y, d.z, 14, 0x403844, 1.6);
        fx.confetti(d.x, y, d.z, 60, undefined, { speedMax: 11, up: 4 });
        fx.ring(d.x, 0.05, d.z, 0xffaa55, 10, 0.55);
        this.engine.flash(0.5, 3.5);
        this.engine.rig.shake(0.85);
        this.engine.slowMo(0.4, 0.55);
        a?.sfx('explosion', { x: d.x, vol: 1 });
        a?.sfx('cheer', { vol: 0.5 });
        this.fair.cheer(1.3);
        for (const pl of this.players) this.ctx.app?.input?.rumble?.(pl.device, pl.idx === d.i ? 1 : 0.5, 350);
        ui?.feed?.(`${this.players[d.i].name} ist explodiert!`, this.players[d.i].color);
        break;
      }
      case 'land': {
        fx.dust(d.x, 0, d.z, 8, 0xd9c2a8, 1.1);
        fx.burst('star', d.x, 1.2, d.z, { count: 6, color: 0xffe066, speed: [1, 3], size: [0.2, 0.35], life: [0.3, 0.6], intensity: 2.2 });
        a?.sfx('thud', { x: d.x, vol: 0.6 });
        break;
      }
      case 'win': {
        const p = s.p[d];
        fx.confetti(p.x, 3, p.z, 120, undefined, { up: 5 });
        this.fair.cheer(1.5);
        a?.sfx('applause', { vol: 0.8 });
        break;
      }
      default: break;
    }
  }

  hud() {
    const s = this.state;
    return {
      info: s.st === 'drop' ? 'Achtung – neue Bombe!' : '',
      status: s.p.map((p) => (p.alive ? '' : 'out')),
      scores: s.p.map((p, i) => (!p.alive ? `${this.n - s.out.indexOf(i)}.` : (i === s.h && s.st === 'live') || (s.st === 'drop' && i === s.nx) ? '💣' : '')),
    };
  }

  finishText() {
    const s = this.state;
    const alive = s.p.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
    if (alive.length === 1) return `${this.players[alive[0]].name} überlebt!`;
    return 'Zeit um!';
  }

  results() {
    const s = this.state;
    const survivors = s.p.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
    return Minigame.rankByElimination(this.n, s.out, survivors);
  }

  lerpState(a, b, t) {
    const s = super.lerpState(a, b, t);
    s.h = b.h; s.nx = b.nx; s.bs = b.bs; s.st = b.st; s.rnd = b.rnd;
    if (a.bs !== b.bs || a.st !== b.st) { s.bx = b.bx; s.by = b.by; s.bz = b.bz; s.pt = b.pt; }
    for (let i = 0; i < s.p.length; i++) if (b.p[i]) s.p[i].fly = b.p[i].fly;
    return s;
  }

  dispose() {
    if (this.fuseLoop) { this.fuseLoop.stop(); this.fuseLoop = null; }
    this.fair?.dispose();
    for (const c of this.chars) {
      c.root.rotation.x = 0; c.root.rotation.z = 0;
      c.setIndicator(true);
    }
  }
}
