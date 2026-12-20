// Laser-Karussell: a neon disco platform floating above a synthwave grid. Laser beams sweep around the
// central emitter – jump over the cyan (low) ones, duck under the pink (high) ones. 3 lives each;
// falling off the platform costs a life too. Last one standing wins.
import { Minigame, NO_INPUT } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, steer, MOVE_DEFAULTS, BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { clamp, TAU } from '../engine/util.js';
import { buildDisco, PLAT_R, PILLAR_R, LOW_Y, HIGH_Y, BEAM_R0, BEAM_R1, BEAM_COLORS } from './laser/disco.js';

const DURATION = 75;
const LIVES = 3;
const HIT_W = 0.46;            // half width of a beam's hit zone (a bit slimmer than the body: forgiving)
const LOW_CLEAR = 0.42;        // feet above this height clear a low beam
const STAND_H = 1.38, DUCK_H = 0.8;
const CHARGE = 2.2;            // a new beam flickers harmlessly this long before it turns deadly
const ROTOR_ACC = 2.3;         // rad/s² – direction changes are smooth and readable
const TURBO = 1.28;
const CFG = { ...MOVE_DEFAULTS, speed: 6.2, accel: 58, jumpButton: 'a', dashButton: null, jumpBuffer: 0.16, coyote: 0.12 };
const G = -36;
const wrapPi = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);
const HEART = '❤️', LOST = '🖤';

export default class Laser extends Minigame {
  static meta = {
    id: 'laser', title: 'Laser-Karussell', music: 'laser', duration: DURATION,
    howto: [
      'Laser kreisen um die Mitte: über die blauen springen (A), unter den pinken ducken (B).',
      'Jeder Treffer kostet ein Leben – und wer vom Rand fällt, auch. Nach 3 Leben ist Schluss.',
      'Es wird immer schneller und die Richtung wechselt. Wer zuletzt übrig ist, gewinnt!',
    ],
    controls: { move: true, a: 'Springen', b: 'Ducken' },
  };

  // static layout + timeline (deterministic from the seed)
  layout() {
    const r = this.rand;
    const base = r() * TAU, mirror = r() < 0.5 ? -1 : 1;
    // all beams ride one rotor: gaps never change. Different types are always ≥ 90° apart.
    const slots = [[0, 0], [Math.PI, 1], [Math.PI / 2, 0], [Math.PI * 1.5, 1], [Math.PI / 4, 0], [Math.PI * 1.25, 1]];
    const on = [1.2, 12, 24, 35, 48, 58];
    this.beams = slots.map(([a, type], k) => ({ a: base + a * mirror, type, on: on[k] + (k ? (r() - 0.5) * 2 : 0) }));
    this.dir0 = r() < 0.5 ? 1 : -1;
    this.revs = [16, 28, 40, 51, 57, 67, 71.5].map((t) => t + (r() - 0.5) * 2.2);
    this.turbos = [[44, 47.5], [61, 64.5]].map(([a, b]) => { const o = (r() - 0.5) * 2; return [a + o, b + o]; });
  }

  dirAt(t) { let d = this.dir0; for (const rv of this.revs) if (t >= rv) d = -d; return d; }
  turboAt(t) { for (const [a, b] of this.turbos) if (t >= a && t < b) return true; return false; }
  targetW(t) { return this.dirAt(t) * (0.85 + 0.85 * Math.pow(clamp(t / DURATION, 0, 1), 1.15)) * (this.turboAt(t) ? TURBO : 1); }
  beamStr(k, t) {
    const on = this.beams[k].on;
    return t >= on ? 1 : t >= on - CHARGE ? Math.max(0.02, (t - (on - CHARGE)) / CHARGE) : 0;
  }

  initState() {
    this.layout();
    const p = [];
    for (let i = 0; i < this.n; i++) {
      const a = this.beams[0].a + ((i + 0.5) / this.n) * TAU;
      const m = makeMover(Math.cos(a) * 5, Math.sin(a) * 5, Math.atan2(-Math.cos(a), -Math.sin(a)));
      m.dk = 0; m.rs = 0; m.fly = 0;
      p.push(m);
    }
    return { t: 0, over: false, ev: [], p, rot: 0, w: 0, lives: p.map(() => LIVES), out: [], _ot: p.map(() => -1) };
  }

  async build() {
    const scene = this.scene;
    setupStage(this.engine, scene, 'night', {
      radius: 12, sunDir: [0.3, 0.88, 0.38], sunColor: '#d4dcff', sunIntensity: 2.3, envIntensity: 1.0,
      envSky: { top: '#2a3a9a', horizon: '#ff5ad8', bottom: '#3a1f6e', sun: '#a6e4ff' },
      fillColor: '#7d5cff', fillIntensity: 1.4, groundColor: '#5a2a8a', rimIntensity: 1.6,
      fogColor: '#170f3a', fogNear: 70, fogFar: 300,
    });
    this.arena = { x: 0, y: 0, z: 0, r: 10.5 };
    this.disco = buildDisco(scene, this.beams, { particles: this.engine.tier.particles });
    this.addChars();
    this.engine.rig.frameArena(PLAT_R + 0.4, { pitch: 0.92, fov: 36 });
    this.engine.rig.update(0, true);
    this.engine.rig.lambda = 3.5;
    const pp = this.engine.post.params;
    pp.exposure = 1.04; pp.bloomStrength = 0.95; pp.saturation = 1.14; pp.contrast = 1.06; pp.vignette = 0.42;

    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this.botOut = this.players.map(() => ({ x: 0, y: 0, a: false, b: false, aP: false, bP: false }));
    this.world = {
      ground: (x, z, maxY) => (maxY >= 0 && x * x + z * z <= (PLAT_R + 0.2) * (PLAT_R + 0.2) ? 0 : null),
      collide: (p) => {
        const r = Math.hypot(p.x, p.z), min = PILLAR_R + 0.5;
        if (r >= min || p.y < -1) return;
        const nx = r > 1e-4 ? p.x / r : 1, nz = r > 1e-4 ? p.z / r : 0;
        p.x = nx * min; p.z = nz * min;
        const vn = p.vx * nx + p.vz * nz;
        if (vn < 0) { p.vx -= 1.4 * vn * nx; p.vz -= 1.4 * vn * nz; }
      },
    };
    this.evBuf = [];
    this.camPts = [];
    this.camBuf = [];
    for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; this.camPts.push({ x: Math.cos(a) * (PLAT_R + 0.5), y: 0, z: Math.sin(a) * (PLAT_R + 0.5) }); }
    this.sparkT = this.beams.map((_, k) => k * 0.013);
    this.dodgeT = new Float32Array(this.beams.length * 4);
    this.happyT = new Float32Array(4);
    this.indOn = this.players.map(() => true);
    this.lastT = 0;
    this.hum = null;
    this.intense = false;
  }

  // ---------- simulation (host) -------------------------------------------------------------
  step(dt, inputs) {
    const s = this.state, t = s.t;
    const wT = this.targetW(t);
    s.w += clamp(wT - s.w, -ROTOR_ACC * dt, ROTOR_ACC * dt);
    s.rot = wrapPi(s.rot + s.w * dt);
    const ev = this.evBuf;
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      if (!p.alive) { this.stepDead(p, dt); continue; }
      if (p.rs > 0) { p.rs -= dt; if (p.rs <= 0) this.respawn(i); continue; }
      const inp = inputs[i] || NO_INPUT;
      if (inp.bP && !p.gr && p.vy > -15) p.vy = -15;          // B in the air: fast fall
      p.dk = inp.b && p.gr && p.stun <= 0 ? 1 : 0;
      p.speedMul = p.dk ? 0.45 : 1;
      ev.length = 0;
      stepMover(p, inp, dt, this.world, CFG, ev);
      if (!p.gr) p.dk = 0;
      if (p.dk) p.anim = 'duck';
      for (const e of ev) if (e === 'jump') this.emit('j', i);
      if (p.y < -6) this.fellOff(i);
    }
    collidePlayers(s.p, CFG, (i, j, st) => { if (st > 5) this.emit('bump', { i, j }); });

    for (let k = 0; k < this.beams.length; k++) {
      const B = this.beams[k];
      if (t < B.on) continue;
      const th = s.rot + B.a, cx = Math.cos(th), cz = Math.sin(th);
      for (let i = 0; i < this.n; i++) {
        const p = s.p[i];
        if (!p.alive || p.rs > 0 || p.inv > 0 || p.y < -0.8) continue;
        const along = p.x * cx + p.z * cz;
        if (along < BEAM_R0 || along > BEAM_R1 || Math.abs(p.x * cz - p.z * cx) > HIT_W) continue;
        const h = p.dk ? DUCK_H : STAND_H;
        const hit = B.type === 0 ? p.y < LOW_CLEAR : p.y + h > HIGH_Y - 0.1 && p.y < HIGH_Y + 0.12;
        if (hit) this.zap(i, k, cx, cz);
      }
    }

    let alive = 0, last = -1;
    for (let i = 0; i < this.n; i++) if (s.p[i].alive) { alive++; last = i; }
    if (!s.over && (this.n > 1 ? alive <= 1 : alive === 0)) {
      s.over = true;
      if (alive === 1) this.emit('win', last);
    }
    if (t >= DURATION) s.over = true;
  }

  zap(i, k, cx, cz) {
    const s = this.state, p = s.p[i], sg = Math.sign(s.w) || 1;
    const tx = -cz * sg, tz = cx * sg;              // the beam's sweep direction at the player
    s.lives[i] = Math.max(0, s.lives[i] - 1);
    const d = { i, k: this.beams[k].type, x: p.x, y: p.y + (this.beams[k].type ? HIGH_Y : LOW_Y), z: p.z };
    if (s.lives[i] > 0) {
      const r = Math.hypot(p.x, p.z) || 1, inward = r > PLAT_R - 2.6 ? 2.6 : 0;
      p.vx = tx * 4.2 - (p.x / r) * inward; p.vz = tz * 4.2 - (p.z / r) * inward;
      p.vy = Math.max(p.vy, 6.5); p.gr = 0; p.dk = 0;
      p.kb = 0.35; p.stun = 0.4; p.inv = 1.7;
    } else {
      this.eliminate(i, true, tx, tz);
      d.o = 1;
    }
    this.emit('zap', d);
  }

  eliminate(i, fly, tx = 0, tz = 0) {
    const s = this.state, p = s.p[i];
    p.alive = 0; p.dk = 0; p.anim = 'dead'; p.rs = 0;
    s.out.push(i); s._ot[i] = s.t;
    if (fly) {
      const r = Math.hypot(p.x, p.z) || 1;
      p.fly = 1; p.gr = 0;
      p.vx = tx * 6 + (p.x / r) * 6.5; p.vz = tz * 6 + (p.z / r) * 6.5; p.vy = 13;
    } else { p.fly = 0; p.y = -40; p.vx = p.vy = p.vz = 0; }
  }

  stepDead(p, dt) {
    if (!p.fly) return;
    p.vy += G * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.yaw += dt * 9;
    if (p.y < -30) { p.fly = 0; p.y = -40; p.vx = p.vy = p.vz = 0; }
  }

  fellOff(i) {
    const s = this.state, p = s.p[i];
    s.lives[i] = Math.max(0, s.lives[i] - 1);
    const last = s.lives[i] === 0;
    this.emit('fall', { i, x: p.x, z: p.z, o: last ? 1 : 0 });
    if (!last) { p.rs = 1.3; p.y = -40; p.vx = p.vy = p.vz = 0; p.gr = 0; p.dk = 0; p.stun = 0; p.kb = 0; }
    else this.eliminate(i, false);
  }

  // time until beam k reaches the polar point (phi, r): [start, end] of the overlap (Infinity if it never comes)
  arrival(k, phi, r, out) {
    const s = this.state, aw = Math.abs(s.w), sg = Math.sign(s.w) || 1;
    const half = Math.asin(Math.min(1, (HIT_W + 0.08) / Math.max(r, HIT_W + 0.08)));
    let d = wrapPi(phi - (s.rot + this.beams[k].a)) * sg;
    if (Math.abs(d) <= half) { out[0] = 0; out[1] = aw > 0.02 ? (d + half) / aw : 0.5; return out; }
    if (d < 0) d += TAU;
    if (aw < 0.03) { out[0] = out[1] = Infinity; return out; }
    out[0] = (d - half) / aw; out[1] = (d + half) / aw;
    return out;
  }

  safeSpot(i) {
    const s = this.state, tmp = [0, 0];
    let best = null, bestS = -1e9;
    for (let c = 0; c < 16; c++) {
      const a = (c / 16) * TAU + this.simRand() * 0.2, rr = 4.6 + this.simRand() * 1.2;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      let tmin = 3.5;
      for (let k = 0; k < this.beams.length; k++) {
        const ar = this.arrival(k, a, rr, tmp);
        if (s.t + ar[0] + 0.3 < this.beams[k].on) continue;
        tmin = Math.min(tmin, ar[0]);
      }
      let crowd = 3;
      for (let j = 0; j < this.n; j++) {
        const q = s.p[j];
        if (j === i || !q.alive || q.rs > 0) continue;
        crowd = Math.min(crowd, Math.hypot(q.x - x, q.z - z));
      }
      const sc = tmin + crowd * 0.45;
      if (sc > bestS) { bestS = sc; best = { x, z }; }
    }
    return best;
  }

  respawn(i) {
    const p = this.state.p[i], spot = this.safeSpot(i);
    p.x = spot.x; p.z = spot.z; p.y = 3.2; p.vx = p.vy = p.vz = 0; p.gr = 0;
    p.inv = 2.2; p.stun = 0; p.kb = 0; p.rs = 0; p.dk = 0;
    p.yaw = Math.atan2(-p.x, -p.z);
    this.emit('spawn', { i, x: p.x, z: p.z });
  }

  // ---------- bots (host) ---------------------------------------------------------------------
  botInput(i, dt) {
    const s = this.state, p = s.p[i];
    if (!p.alive || p.rs > 0) return null;
    const b = this.brains[i], out = this.botOut[i], m = b.mem;
    out.x = out.y = 0; out.a = out.aP = out.b = out.bP = false;
    const rethink = b.tick(dt);
    const r = Math.hypot(p.x, p.z) || 1e-6, phi = Math.atan2(p.z, p.x);
    // where to stand: a comfortable band, away from the others and the edge
    if (m.ga === undefined || (rethink && b.chance(0.18))) {
      m.gr = 3.7 + this.simRand() * 2.3 + (1 - b.skill) * this.simRand() * 2.4;
      let bestS = -1;
      for (let c = 0; c < 4; c++) {                          // a few candidates near me: pick the least crowded one
        const a = phi + (this.simRand() - 0.5) * 2.4, cx = Math.cos(a) * m.gr, cz = Math.sin(a) * m.gr;
        let sc = 9;
        for (let j = 0; j < this.n; j++) {
          const q = s.p[j];
          if (j !== i && q.alive && q.rs <= 0) sc = Math.min(sc, Math.hypot(q.x - cx, q.z - cz));
        }
        if (sc > bestS) { bestS = sc; m.ga = a; }
      }
    }
    let gx = Math.cos(m.ga) * m.gr, gz = Math.sin(m.ga) * m.gr;
    for (let j = 0; j < this.n; j++) {
      const q = s.p[j];
      if (j === i || !q.alive || q.rs > 0) continue;
      const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz);
      if (d < 2.8 && d > 1e-3) { gx += (dx / d) * (2.8 - d) * 1.5; gz += (dz / d) * (2.8 - d) * 1.5; }
    }
    const v = steer(p, gx, gz, 1.0);
    out.x = v.x * 0.6; out.y = v.y * 0.6;
    if (r > PLAT_R - 1.8) { out.x -= (p.x / r) * 0.9; out.y -= (p.z / r) * 0.9; }

    // beams: when will the next low / high one reach me?
    if (!m.beam) { m.beam = this.beams.map(() => ({ armed: true, err: 0, fail: false })); m.tmp = [0, 0]; }
    let tL = Infinity, eL = Infinity, tH = Infinity, eH = Infinity;
    for (let k = 0; k < this.beams.length; k++) {
      const B = this.beams[k], mb = m.beam[k];
      const [ta, te] = this.arrival(k, phi, r, m.tmp);
      if (ta === Infinity || s.t + ta < B.on) continue;      // still harmless when it gets here
      if (ta > 1.2) { mb.armed = true; continue; }
      if (mb.armed) {                                         // a new pass: decide how well we handle it
        mb.armed = false;
        mb.fail = b.chance(0.012 + 0.2 * Math.pow(1 - b.skill, 1.6));
        mb.err = (this.simRand() - 0.5) * 0.28 * (1 - b.skill) + (this.simRand() - 0.5) * 0.04;
      }
      if (mb.fail) continue;
      const tt = ta - mb.err;
      if (B.type === 0) { if (tt < tL) { tL = tt; eL = te; } } else if (tt < tH) { tH = tt; eH = te; }
    }
    const jumpNow = tL <= 0.16 && eL > 0.02;
    const duckNow = tH <= 0.3 && eH > -0.02;
    if (p.gr) {
      if (duckNow && (!jumpNow || tH <= tL)) out.b = true;
      else if (jumpNow) { out.a = out.aP = true; m.short = tH < 0.85; }
    } else {
      out.a = !m.short && p.vy > 0;
      if (tH < 0.5 && tL > 0.6) out.b = true;                // fast fall to duck in time
    }
    if (out.b && p.gr) { out.x *= 0.5; out.y *= 0.5; }
    out.bP = out.b && !m.prevB;
    m.prevB = out.b;
    return out;
  }

  // ---------- rendering (all peers) -------------------------------------------------------
  render(dt) {
    const s = this.state, t = this.time, fx = this.engine.fx, D = this.disco;
    const dir = Math.sign(s.w) || this.dir0;
    let live = 0;
    for (let i = 0; i < this.dodgeT.length; i++) this.dodgeT[i] -= dt;
    for (let k = 0; k < this.beams.length; k++) {
      const B = this.beams[k], str = this.beamStr(k, s.t), th = s.rot + B.a;
      D.setBeam(k, th, str);
      if (str < 1) continue;
      live++;
      // a live beam brushing right under the feet / over the head of a dodging player throws a few sparks
      const cx = Math.cos(th), cz = Math.sin(th), low = B.type === 0;
      for (let i = 0; i < this.n && this.playing; i++) {
        const p = s.p[i], slot = k * 4 + i;
        if (!p.alive || p.rs > 0 || p.inv > 0 || this.dodgeT[slot] > 0) continue;
        if (p.x * cx + p.z * cz < 1.4 || Math.abs(p.x * cz - p.z * cx) > 0.3) continue;
        if (low ? p.y < LOW_CLEAR + 0.08 : !(p.anim === 'duck' || p.y > HIGH_Y + 0.2)) continue;
        this.dodgeT[slot] = 0.45;
        this.happyT[i] = 0.8;
        const c = BEAM_COLORS[B.type].getHex(), sg = dir;
        fx.burst('spark', p.x, low ? LOW_Y : HIGH_Y, p.z, { count: 5, color: [c, 0xffffff], speed: [1.5, 3.5], up: 0.8, size: [0.07, 0.13], sizeEnd: 0.01, life: [0.2, 0.4], gravity: -6, drag: 2, intensity: 3, dir: { x: -cz * sg * 2.5, y: 0, z: cx * sg * 2.5 } });
      }
      // sparks where the beam leaves the platform
      this.sparkT[k] -= dt;
      if (this.sparkT[k] <= 0) {
        this.sparkT[k] = 0.06 / Math.max(0.4, this.engine.tier.particles);
        const c = BEAM_COLORS[B.type];
        fx.burst('spark', Math.cos(th) * PLAT_R, B.type ? HIGH_Y : LOW_Y, Math.sin(th) * PLAT_R, { count: 2, color: [c.getHex(), 0xffffff], speed: [1.5, 4], up: 1.5, size: [0.06, 0.13], sizeEnd: 0.01, life: [0.2, 0.45], gravity: -9, drag: 1, intensity: 3 });
      }
    }
    D.update(dt, t, dir);

    for (let i = 0; i < this.n; i++) {
      const p = s.p[i], c = this.chars[i];
      const hidden = p.rs > 0.02 || p.y < -20 || (!p.alive && p.fly < 0.5);
      if (hidden) { c.setVisible(false); continue; }
      const blink = !this.celebrate && p.alive && p.inv > 0.05 && Math.floor(t * 14) % 2 === 0;
      c.setVisible(!blink);
      const ind = !!p.alive;
      if (ind !== this.indOn[i]) { this.indOn[i] = ind; c.setIndicator(ind); }
      if (p.alive) {
        this.syncChar(i, p, dt);
        this.happyT[i] -= dt;
        if (!this.celebrate) c.setExpression(p.stun > 0 ? 'dizzy' : p.inv > 0 ? 'sad' : this.happyT[i] > 0 ? 'happy' : this.beamNear(p, s) ? 'surprised' : 'focused');
      } else {
        const st = c.state;
        st.x = p.x; st.y = p.y; st.z = p.z; st.yaw = p.yaw; st.vx = 0; st.vz = 0; st.vy = p.vy;
        st.grounded = false; st.groundY = null; st.anim = 'dead';
        c.update(dt, st);
        c.setExpression('dizzy');
      }
    }

    // schedule cues (deterministic from the clock → identical on every peer)
    const t0 = this.lastT, t1 = s.t;
    if (this.playing && t1 > t0) {
      for (const B of this.beams) if (B.on > 2 && t0 < B.on && t1 >= B.on) { this.audio?.sfx('powerup', { vol: 0.7 }); D.flash(0.8); }
      for (const rv of this.revs) {
        if (t0 < rv - 1.1 && t1 >= rv - 1.1) this.audio?.sfx('tick', { vol: 0.6 });
        if (t0 < rv && t1 >= rv) { this.audio?.sfx('swoosh', { vol: 0.8 }); D.flash(1); }
      }
      for (const [a] of this.turbos) if (t0 < a && t1 >= a) { this.audio?.sfx('rise', { vol: 0.8 }); D.flash(1.2); this.engine.rig.shake(0.2); }
    }
    this.lastT = t1;
    if (this.playing && !this.intense && s.t > 44) { this.intense = true; this.audio?.songIntensity(1); }
    const humOn = this.playing && live > 0;
    if (humOn && !this.hum) this.hum = this.audio?.loop('laser', { vol: 0.15 }) || null;
    if (this.hum) this.hum.set({ vol: 0.1 + live * 0.04, pitch: 0.8 + Math.abs(s.w) * 0.25 });
    if (!humOn && this.hum) { this.hum.stop(); this.hum = null; }

    // camera: the whole platform
    const pts = this.camBuf;
    pts.length = 0;
    for (const c of this.camPts) pts.push(c);
    for (const p of s.p) if (p.alive && p.rs <= 0 && p.y > -3) pts.push(p);
    this.engine.rig.frame(pts, { pitch: 0.92, fov: 36, margin: 0.4, minDist: 12 });
  }

  // render helper: is a live beam about to sweep over this player (< 0.5 s)? -> wide-eyed face
  beamNear(p, s) {
    const aw = Math.abs(s.w), sg = Math.sign(s.w) || 1;
    if (aw < 0.05 || p.x * p.x + p.z * p.z < 1.5) return false;
    const phi = Math.atan2(p.z, p.x);
    for (let k = 0; k < this.beams.length; k++) {
      if (s.t < this.beams[k].on) continue;
      const d = wrapPi(phi - (s.rot + this.beams[k].a)) * sg;
      if (d > 0 && d < aw * 0.5) return true;
    }
    return false;
  }

  onPhase(phase) {
    if ((phase === 'finish' || phase === 'results') && this.hum) { this.hum.stop(); this.hum = null; }
  }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio, ui = this.ctx.app?.ui;
    switch (type) {
      case 'j': {
        const p = s.p[d];
        if (p) { fx.dust(p.x, p.y, p.z, 3, 0x9b8cff, 0.6); a?.sfx('jump', { x: p.x, vol: 0.45 }); }
        break;
      }
      case 'bump': {
        const p = s.p[d.i];
        a?.sfx('bump', { x: p.x, vol: 0.45 });
        break;
      }
      case 'zap': {
        const c = BEAM_COLORS[d.k].getHex();
        fx.burst('spark', d.x, d.y, d.z, { count: d.o ? 40 : 22, color: [c, 0xffffff], speed: [3, d.o ? 11 : 7], up: 2.5, size: [0.1, 0.22], sizeEnd: 0.01, life: [0.3, 0.7], gravity: -10, drag: 1.2, intensity: 3.5 });
        fx.burst('star', d.x, d.y + 0.3, d.z, { count: 6, color: 0xffffff, speed: [1.5, 3.5], size: [0.25, 0.4], life: [0.3, 0.55], intensity: 2.5 });
        fx.ring(d.x, 0.05, d.z, c, d.o ? 5 : 3, 0.5);
        this.engine.flash(d.o ? 0.35 : 0.15, 5);
        this.engine.rig.shake(d.o ? 0.55 : 0.3);
        a?.sfx('zap', { x: d.x, vol: 0.9 });
        this.ctx.app?.input?.rumble?.(this.players[d.i]?.device, d.o ? 1 : 0.7, d.o ? 300 : 160);
        if (d.o) {
          a?.sfx('explosion', { x: d.x, vol: 0.55 });
          a?.sfx('fallout', { x: d.x, vol: 0.6, delay: 0.15 });
          fx.smokePuff(d.x, d.y, d.z, 8, 0x5a4a8a, 1);
          this.engine.slowMo(0.45, 0.45);
          ui?.feed?.(`${this.players[d.i].name} ist raus!`, this.players[d.i].color);
        } else {
          fx.smokePuff(d.x, d.y + 0.2, d.z, 3, 0x6a5a9a, 0.45);
          ui?.floatText?.(d.x, d.y + 1.4, d.z, '-1 ❤️', this.players[d.i].color);
        }
        break;
      }
      case 'fall': {
        a?.sfx('fallout', { x: d.x, vol: 0.8 });
        fx.burst('spark', d.x, -0.4, d.z, { count: 14, color: [0x7c5cff, 0xff4fd8], speed: [1, 4], up: 2, size: [0.08, 0.16], life: [0.3, 0.6], gravity: -6, intensity: 3 });
        ui?.feed?.(d.o ? `${this.players[d.i].name} ist abgestürzt und raus!` : `${this.players[d.i].name} ist abgestürzt!`, this.players[d.i].color);
        if (d.o) a?.sfx('lose', { vol: 0.4 });
        break;
      }
      case 'spawn': {
        this.disco.column(d.x, d.z, 0xbfa8ff);
        fx.burst('star', d.x, 1.2, d.z, { count: 12, color: [0xffffff, 0xbfa8ff], speed: [1, 3], size: [0.2, 0.4], life: [0.4, 0.8], gravity: 0, intensity: 2.6 });
        fx.ring(d.x, 0.05, d.z, 0xbfa8ff, 2.5, 0.6);
        a?.sfx('powerup', { x: d.x, vol: 0.55, pitch: 1.3 });
        break;
      }
      case 'win': {
        const p = s.p[d];
        fx.confetti(p.x, 3, p.z, 110, undefined, { up: 5 });
        a?.sfx('applause', { vol: 0.8 });
        break;
      }
      default: break;
    }
  }

  infoText(t) {
    if (t < 4) return 'Blau: springen! · Pink: ducken!';
    for (const B of this.beams) if (B.on > 2 && t >= B.on - CHARGE && t < B.on + 0.6) return B.type ? 'Neuer Laser – ducken!' : 'Neuer Laser – springen!';
    for (const [a, b] of this.turbos) if (t >= a - 1.2 && t < b) return 'TURBO!';
    for (const rv of this.revs) if (t >= rv - 1.2 && t < rv + 0.7) return 'Richtungswechsel!';
    if (DURATION - t < 8) return 'Durchhalten!';
    return '';
  }

  hud() {
    const s = this.state;
    return {
      timer: Math.max(0, DURATION - s.t),
      scores: s.p.map((p, i) => (p.alive ? HEART.repeat(s.lives[i]) + LOST.repeat(LIVES - s.lives[i]) : `${this.n - s.out.indexOf(i)}.`)),
      status: s.p.map((p) => (p.alive ? '' : 'out')),
      info: this.infoText(s.t),
    };
  }

  finishText() {
    const s = this.state;
    const alive = s.p.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
    if (alive.length === 1) return `${this.players[alive[0]].name} gewinnt!`;
    if (alive.length === 0) return 'Alle erwischt!';
    return 'Zeit um!';
  }

  results() {
    const s = this.state;
    return Minigame.rankBy(s.p.map((p, i) => (p.alive ? 1000 + s.lives[i] : s._ot[i])), true);
  }

  dispose() {
    if (this.hum) { this.hum.stop(); this.hum = null; }
    this.disco?.dispose();
    for (const c of this.chars) { c.setVisible(true); c.setIndicator(true); }
  }
}
