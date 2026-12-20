// Schnellzieher: Wild-West reaction duel. Wait for the signal, then press first - but not too early!
import * as THREE from 'three';
import { Minigame } from '../game/minigame.js';
import { setupStage } from '../engine/environment.js';
import { clamp, damp, TAU } from '../engine/util.js';
import { buildTown, makeGround } from './schnellzieher/town.js';
import { makeArch, makeSign, makeCrow, makeTumbleweed, makePistol, makeCorks, makeDust, BEAM_Y, ARCH_Z } from './schnellzieher/props.js';
import { COLORS } from '../config.js';

const ROUNDS = 5;
const READY = 2.2, REVEAL = 2.8, GRACE = 1.1, MAX_SIG = 2.5;
const SP = 2.6;
const NAMES = ['Rot', 'Blau', 'Grün', 'Gelb', 'Lila', 'Orange', 'Pink', 'Türkis'];

export default class Schnellzieher extends Minigame {
  static meta = {
    id: 'schnellzieher', title: 'Schnellzieher', music: 'schnellzieher', duration: 70,
    howto: ['Zielt auf die Dose und wartet – nicht schießen, bevor das Schild „JETZT!" zeigt!', 'Krähen, Steppenläufer und knarrende Türen sind nur Ablenkung: zu früh gedrückt ist verloren.', 'Wer nach dem Signal als Erster drückt, gewinnt die Runde. Fünf Runden, die meisten Siege zählen.'],
    controls: { move: false, a: 'Schießen', b: null },
  };

  initState() {
    this.xs = this.players.map((_, i) => (i - (this.n - 1) / 2) * SP);
    const z = () => -1;
    return {
      t: 0, over: false, ev: [], round: 0, ph: 0, pt: 0, sg: false, w: -1,
      sc: this.players.map(() => 0), rt: this.players.map(z), ft: this.players.map(() => 0),
      tot: this.players.map(() => 0), cnt: this.players.map(() => 0),
      _dur: 3, _fk: [], _bt: [], _bf: [], _first: -1, _lastRt: 0,
    };
  }

  lerpState(a, b, t) {
    const o = { ...b };
    o.t = a.t + (b.t - a.t) * t;
    o.pt = a.ph === b.ph && a.round === b.round ? a.pt + (b.pt - a.pt) * t : b.pt;
    return o;
  }

  // ------------------------------------------------------------------------------------------------
  async build() {
    const scene = this.scene, eng = this.engine;
    setupStage(eng, scene, 'sunset', { radius: 13, sunDir: [0.62, 0.34, 0.55], sunIntensity: 3.0, envIntensity: 1.0, fogNear: 45, fogFar: 190 });
    const ground = makeGround(); scene.add(ground);
    this.town = buildTown(scene, { particles: eng.tier.particles });
    this.addChars({ indicator: true });
    const hex = this.players.map((p) => new THREE.Color((COLORS.find((c) => c.id === p.color) || COLORS[0]).hex));
    this.arch = makeArch(scene, this.xs, hex);
    this.sign = makeSign(scene);
    this.crow = makeCrow(scene);
    this.weed = makeTumbleweed(scene);
    this.weed2 = makeTumbleweed(scene);
    this.corks = makeCorks(scene, this.n);
    this.dustFx = makeDust(scene, eng.tier.particles);
    this.pistols = this.chars.map((c, i) => { const p = makePistol(hex[i]); c.arms[1].pivot.add(p); return p; });
    this.canT = this.players.map(() => -1);    // render-side: time since the can was hit
    this.canW = this.players.map(() => 0);
    this.kick = this.players.map(() => 0);
    this.seen = this.players.map(() => false);
    this.lastRound = -1; this.lastPh = -1;
    this.sfxLoop = null;
    this.gust = 0; this.shakeSign = 0;
    this.camPush = 0;
    this.last = { x: 0 };
    this.arena = { x: 0, y: 1.5, z: 0, r: 8 };
    const pp = eng.post.params;
    pp.bloomStrength = 0.45; pp.bloomThreshold = 0.9; pp.exposure = 1.05; pp.saturation = 1.18; pp.contrast = 1.05; pp.vignette = 0.3;
    eng.rig.lambda = 3;
    this.frameCam(true);
    // pre-warm weed + first tumbleweed in the distance
    this.weed2.start(1, -3); this.weed2.t = 5;
  }

  frameCam(snap) {
    const w = this.xs[this.n - 1] + 2.4, pts = [];
    for (const x of [-w, w]) { pts.push({ x, y: 0, z: 1.0 }, { x, y: 1.9, z: 1.0 }); }
    pts.push({ x: 0, y: 6.1, z: 1.6 });
    this.engine.rig.frame(pts, { yaw: 0, pitch: 0.14, fov: 40, margin: 0.3, minDist: 9, maxDist: 30, pad: 0.05, padTop: 0.08 });
    if (snap) this.engine.rig.update(0, true);
  }

  introCamera(t) {
    const w = this.xs[this.n - 1] + 2.6, pts = [];
    for (const x of [-w, w]) pts.push({ x, y: 0, z: 1.0 }, { x, y: 2.2, z: 1.0 });
    pts.push({ x: 0, y: 6.0, z: 1.6 });
    this.engine.rig.frame(pts, { yaw: Math.sin(t * 0.35) * 0.5, pitch: 0.12, fov: 40, margin: 0.2, minDist: 9, maxDist: 34, pad: 0.05, padTop: 0.08 });
  }

  // ------------------------------------------------------------------------------------------------
  // host simulation
  step(dt, inputs) {
    const s = this.state;
    if (s.over) return;
    s.pt += dt;
    for (let i = 0; i < this.n; i++) if (inputs[i]?.aP) this.press(i);
    if (s.ph === 0) {
      if (s.pt >= READY) {
        s.ph = 1; s.pt = 0;
        s._dur = 2 + this.simRand() * 4;
        const nf = clamp(Math.floor((s._dur - 0.8) / 1.5), 0, 3);
        const kinds = [0, 1, 2, 3].sort(() => this.simRand() - 0.5);
        s._fk = [];
        for (let k = 0; k < nf; k++) {
          const lo = 0.6 + k * (s._dur - 1.5) / nf, hi = lo + (s._dur - 1.5) / nf * 0.8;
          s._fk.push([lo + this.simRand() * (hi - lo), kinds[k]]);
        }
        s._bf = this.players.map((p, i) => {
          if (!p.bot) return -1;
          const sk = p.skill ?? 0.5;
          const ch = sk < 0.4 ? 0.16 : sk < 0.7 ? 0.05 : 0.012;
          if (this.simRand() > ch) return -1;
          return s._fk.length && this.simRand() < 0.7 ? s._fk[Math.floor(this.simRand() * s._fk.length)][0] + 0.3 : 0.8 + this.simRand() * (s._dur - 1.0);
        });
        this.emit('tens', null);
      }
    } else if (s.ph === 1) {
      while (s._fk.length && s.pt >= s._fk[0][0]) { this.emit('fake', s._fk[0][1]); s._fk.shift(); }
      if (s.pt >= s._dur) {
        s.ph = 2; s.pt = 0; s.sg = true; s._first = -1;
        s._bt = this.players.map((p) => {
          const sk = p.skill ?? 0.5;
          return 0.6 - sk * 0.44 + this.simRand() * (0.2 - sk * 0.14);
        });
        this.emit('sig', null);
      } else if (s.ft.every((f, i) => f)) { this.toReveal(); }
    } else if (s.ph === 2) {
      const open = s.rt.some((r, i) => r < 0 && !s.ft[i]);
      if (!open || (s._first >= 0 && s.pt - s._first >= GRACE) || s.pt >= MAX_SIG) this.toReveal();
    } else if (s.ph === 3) {
      if (s.pt >= REVEAL) this.nextRound();
    }
  }

  press(i) {
    const s = this.state;
    if (s.ft[i] || s.rt[i] >= 0) return;
    if (s.ph === 1 || (s.ph === 0 && s.pt > 0.9)) {
      s.ft[i] = 1;
      this.emit('fault', i);
    } else if (s.ph === 2) {
      const ms = Math.max(60, Math.round(s.pt * 1000));
      s.rt[i] = ms; s.tot[i] += ms; s.cnt[i]++;
      if (s._first < 0) { s._first = s.pt; s.w = i; s.sc[i]++; }
      this.emit('press', [i, ms, s.w === i ? 1 : 0]);
    }
  }

  toReveal() {
    const s = this.state;
    s.ph = 3; s.pt = 0;
    this.emit('rev', s.w);
  }

  nextRound() {
    const s = this.state;
    s.round++;
    if (s.round >= ROUNDS) { s.over = true; return; }
    s.ph = 0; s.pt = 0; s.sg = false; s.w = -1; s._first = -1;
    s.rt = this.players.map(() => -1); s.ft = this.players.map(() => 0);
    this.emit('ready', s.round);
  }

  botInput(i) {
    const s = this.state;
    const o = { x: 0, y: 0, a: false, b: false, aP: false, bP: false };
    if (s.ph === 1 && s._bf[i] >= 0 && s.pt >= s._bf[i] && !s.ft[i]) { o.aP = true; s._bf[i] = -1; }
    else if (s.ph === 2 && s.rt[i] < 0 && !s.ft[i] && s._bt[i] !== undefined && s.pt >= s._bt[i]) o.aP = true;
    return o;
  }

  // ------------------------------------------------------------------------------------------------
  // events (all peers)
  onEvent(type, d) {
    const ui = this.ctx.app?.ui, S = this.state;
    const pl = (i) => this.players[i];
    const head = (i) => [this.xs[i], 2.3, 0];
    switch (type) {
      case 'ready': this.audio?.sfx('whoosh', { vol: 0.35 }); break;
      case 'tens': break;
      case 'fake':
        if (d === 0) { this.crow.start([this.sign.group.position.x + (this.rand() - 0.5) * 2.0, this.sign.top + 0.2, ARCH_Z]); this.audio?.sfx('whoosh', { vol: 0.5, pitch: 1.3 }); }
        else if (d === 1) { const dir = this.fakeDir = -(this.fakeDir || -1); this.weed.start(dir, 4.0); this.audio?.sfx('wind', { vol: 0.6 }); this.gust = 1; }
        else if (d === 2) { const dd = this.town.doors; dd.vel += 7.5 * (Math.random() < 0.5 ? 1 : -1); this.audio?.sfx('wobble', { vol: 0.7, pitch: 0.7 }); }
        else { this.sign.twitch = 1; this.audio?.sfx('tick', { vol: 0.9, pitch: 0.8 }); }
        break;
      case 'sig':
        this.audio?.sfx('gong', { vol: 1.0 });
        this.engine.flash(0.45, 5);
        this.engine.rig.shake(0.18);
        ui?.floatText(0, 6.4, ARCH_Z, 'JETZT!', '#7dff8a', { size: 64, dur: 1.2, rise: 0.6 });
        ui?.feed('JETZT!', '#7dff8a');
        break;
      case 'fault': {
        const i = d;
        this.audio?.sfx('error', { x: this.xs[i], vol: 0.9 });
        ui?.floatText(...head(i), 'Zu früh!', pl(i).color, { dur: 1.4 });
        ui?.feed(`${pl(i).name} hat zu früh gedrückt!`, pl(i).color);
        this.kick[i] = -1;
        this.ctx.app?.input?.rumble?.(pl(i).device, 0.6, 200);
        break;
      }
      case 'press': {
        const [i, ms, first] = d;
        this.audio?.sfx('shoot', { x: this.xs[i], vol: 0.8, pitch: first ? 1.1 : 0.9 });
        this.kick[i] = 1;
        ui?.floatText(...head(i), `${ms} ms`, pl(i).color, { dur: 1.6, rise: 1.2 });
        if (first) {
          ui?.feed(`${pl(i).name} war am schnellsten: ${ms} ms!`, pl(i).color);
          this.engine.rig.shake(0.12);
        }
        this.ctx.app?.input?.rumble?.(pl(i).device, first ? 0.9 : 0.4, 120);
        break;
      }
      case 'rev': {
        if (d >= 0) { this.audio?.sfx('point', { vol: 0.7, x: this.xs[d] }); ui?.floatText(this.xs[d], 3.0, 0, '+1', pl(d).color, { size: 46 }); }
        else this.audio?.sfx('lose', { vol: 0.5 });
        break;
      }
      default: break;
    }
  }

  // ------------------------------------------------------------------------------------------------
  render(dt) {
    const s = this.state, eng = this.engine;
    if (!s) return;
    const T = this.time;
    const play = this.phase !== 'loading';
    // new round => reset render-side state
    if (s.ph === 0 && (this.lastPh !== 0 || s.round !== this.lastRound)) {
      for (let i = 0; i < this.n; i++) { this.canT[i] = -1; this.seen[i] = false; this.kick[i] = 0; }
    }
    if (this.lastPh !== s.ph && s.ph === 1 && this.audio) { this.sfxLoop?.stop(); this.sfxLoop = this.audio.loop('tension', { vol: 0.35 }); }
    if (this.lastPh !== s.ph && s.ph !== 1) { this.sfxLoop?.stop(); this.sfxLoop = null; }
    this.lastPh = s.ph; this.lastRound = s.round;

    // sign
    this.sign.update(dt, T, s.sg ? 1 : 0, s.sg ? 1 : 0);
    // town: doors
    const dd = this.town.doors;
    dd.vel += (-dd.ang * 55 - dd.vel * 2.2) * dt; dd.ang += dd.vel * dt;
    dd.ang = clamp(dd.ang, -1.1, 1.1);
    dd.leaves[0].rotation.y = dd.ang; dd.leaves[1].rotation.y = -dd.ang;
    this.town.rotor.rotation.z = T * 0.9;
    this.gust = damp(this.gust, 0, 0.7, dt);
    this.crow.update(dt);
    const dust = (x, y, z) => eng.fx.dust(x, y, z, 2, 0xdcc49a, 0.7);
    this.weed.update(dt, dust); this.weed2.update(dt, dust);
    this.dustFx.update(dt, T, this.gust);

    // players, cans, corks
    const win = s.ph === 3 ? s.w : -1;
    const anyWin = s.ph === 3;
    for (let i = 0; i < this.n; i++) {
      const c = this.chars[i], x = this.xs[i];
      let anim = 'aim', expr = s.ph >= 1 ? 'focused' : 'normal';
      if (s.ft[i]) { anim = 'stun'; }
      else if (s.ph === 3) {
        if (win === i) { anim = 'win'; } else if (s.rt[i] >= 0) { anim = 'cheer'; expr = 'happy'; } else if (win >= 0) { anim = 'lose'; } 
      }
      c.setExpression(expr);
      this.syncChar(i, { x, y: 0, z: 0, yaw: 0, gr: true, gy: 0, alive: 1 }, dt, anim);
      const pistol = this.pistols[i];
      const aiming = anim === 'aim' && !this.celebrate;
      pistol.visible = !this.celebrate && anim !== 'win' && anim !== 'cheer';
      // arm override: aim up at the can
      this.kick[i] = this.kick[i] > 0 ? Math.max(0, this.kick[i] - dt * 4.5) : this.kick[i] < 0 ? Math.min(0, this.kick[i] + dt * 2) : 0;
      if (aiming || anim === 'lose') {
        const piv = c.arms[1].pivot;
        const pitch = aiming ? -2.25 - Math.max(0, this.kick[i]) * 0.5 + Math.sin(T * 1.7 + i) * 0.015 : -1.2;
        piv.rotation.set(pitch, 0, 0.06);
      } else if (anim === 'stun') pistol.visible = false;
      // can
      const can = this.arch.cans[i];
      const pressed = s.rt[i] >= 0 && s.ph >= 2;
      if (pressed && !this.seen[i]) { this.seen[i] = true; this.canT[i] = 0; this.canW[i] = s.w === i ? 1 : 0.55; this.fireCork(i); }
      if (this.canT[i] >= 0) this.canT[i] += dt;
      // pop-up in ready phase
      let sc = 1;
      if (s.ph === 0) { const u = clamp(s.pt / 0.6 - i * 0.12, 0, 1); sc = u < 1 ? Math.sin(u * Math.PI * 0.5) * 1.15 : 1; if (u >= 1) sc = 1; }
      if (this.canT[i] >= 0) {
        const t = this.canT[i] - 0.12, k = this.canW[i];
        if (t < 0) { can.position.set(x, BEAM_Y, ARCH_Z); can.rotation.set(0, 0, 0); }
        else {
          const vy = 6.5 * k, y = vy * t - 8 * t * t;
          can.position.set(x + t * 0.8 * (i % 2 ? 1 : -1), Math.max(BEAM_Y + y, 0.2), ARCH_Z - t * 2.6);
          can.rotation.set(-t * 7, t * 3, t * 5 * (i % 2 ? 1 : -1));
        }
      } else { can.position.set(x, BEAM_Y, ARCH_Z); can.rotation.set(0, 0, s.ft[i] ? Math.sin(T * 30) * 0.05 : 0); }
      can.scale.setScalar(Math.max(0.001, sc));
      can.visible = sc > 0.01;
    }
    for (let i = 0; i < this.n; i++) {
      const k = this.corks[i];
      if (k.t < 0) { k.m.visible = false; continue; }
      k.t += dt;
      const u = k.t / 0.13;
      if (u >= 1) { k.t = -1; k.m.visible = false; eng.fx.burst('spark', k.to.x, k.to.y, k.to.z, { count: 8, color: 0xffe9a0, speed: [2, 5], size: [0.1, 0.18], life: [0.2, 0.4] }); this.audio?.sfx('thud', { x: k.to.x, vol: 0.5, pitch: 1.6 }); continue; }
      k.m.visible = true;
      k.m.position.lerpVectors(k.from, k.to, u);
      k.m.rotation.set(Math.PI / 2 - 0.4, 0, u * 12);
    }
    // sign position shake etc
    this.frameCam(false);
    const cp = eng.post.params;
    cp.saturation = 1.18;
  }

  fireCork(i) {
    const k = this.corks[i], x = this.xs[i];
    k.t = 0; k.from.set(x + 0.52, 2.0, 0.75); k.to.set(x, BEAM_Y + 0.25, ARCH_Z);
  }

  // ------------------------------------------------------------------------------------------------
  hud() {
    const s = this.state;
    return { info: `Runde ${Math.min(ROUNDS, s.round + 1)} / ${ROUNDS}`, scores: s.sc.map((v) => v) };
  }

  results() {
    const s = this.state;
    const score = s.sc.map((v, i) => v * 100000 - (s.cnt[i] ? Math.round(s.tot[i] / s.cnt[i]) : 9999));
    return Minigame.rankBy(score);
  }

  finishText() {
    const s = this.state, best = Math.max(...s.sc);
    const ws = s.sc.map((v, i) => (v === best ? i : -1)).filter((i) => i >= 0);
    if (best === 0) return 'Keiner war schnell genug!';
    if (ws.length === 1) return `${this.players[ws[0]].name} ist der Schnellste!`;
    // tie-break by average reaction time
    const avg = (i) => (s.cnt[i] ? s.tot[i] / s.cnt[i] : 9999);
    ws.sort((a, b) => avg(a) - avg(b));
    return `${this.players[ws[0]].name} ist der Schnellste!`;
  }

  dispose() { this.sfxLoop?.stop(); this.sfxLoop = null; }
}
