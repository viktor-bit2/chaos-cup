// Base class for all minigames.
//
// Contract (see docs/MINIGAMES.md):
//  - All gameplay lives in `this.state` (plain JSON). Only the host runs `step()`.
//  - Clients receive the state via snapshots and only call `render()` / `onEvent()`.
//  - `initState()` must be deterministic from `this.rand` (seeded) so static layouts match everywhere.
//  - One-shot effects (sounds, particles) are emitted with `this.emit(type, data)` and handled in `onEvent()`.
import * as THREE from 'three';
import { rng, lerp, lerpAngle } from '../engine/util.js';

export const NO_INPUT = Object.freeze({ x: 0, y: 0, a: false, b: false, aP: false, bP: false });

export class Minigame {
  static meta = {
    id: 'base', title: 'Minispiel', howto: ['Beschreibung'], controls: { move: true, a: 'Aktion', b: null },
    duration: 60, music: 'menu', camera: 'arena',
  };

  constructor(ctx) {
    this.ctx = ctx;
    this.engine = ctx.engine;
    this.audio = ctx.audio;
    this.players = ctx.players;         // [{ idx, name, color, hat, face, bot, skill }]
    this.chars = ctx.chars;             // persistent Character instances, same order as players
    this.n = ctx.players.length;
    this.isHost = ctx.isHost;
    this.seed = ctx.seed;
    this.rand = rng(ctx.seed);          // deterministic (layout)
    this.simRand = rng(ctx.seed ^ 0x5bd1e995); // host-only randomness during play
    this.scene = new THREE.Scene();
    this.state = null;
    this._evId = 0;
    this.time = 0;
    this.playing = false;                // true during 'play' phase (set by runner)
    this.phase = 'intro';
    this.arena = { x: 0, y: 0, z: 0, r: 10 }; // used by the default intro / results cameras
    this.celebrate = null;               // places array during the results phase (set by runner)
  }

  get meta() { return this.constructor.meta; }

  // ----- to override -------------------------------------------------------------------------
  async build() {}
  initState() { return { t: 0, over: false }; }
  step(dt, inputs) {}                    // eslint-disable-line no-unused-vars
  botInput(i, dt) { return NO_INPUT; }   // eslint-disable-line no-unused-vars
  render(dt) {}                          // eslint-disable-line no-unused-vars
  onEvent(type, data) {}                 // eslint-disable-line no-unused-vars
  onPhase(phase) {}                      // eslint-disable-line no-unused-vars
  hud() { return {}; }
  results() { return this.players.map(() => 1); }
  dispose() {}

  // ----- helpers ---------------------------------------------------------------------------------
  // Put the persistent characters into this game's scene. indicator: coloured ring under the feet.
  addChars({ indicator = true } = {}) {
    for (const c of this.chars) { c.addTo(this.scene); c.setVisible(true); c.setExpression('normal'); c.setIndicator(indicator); }
  }

  // Host: queue a one-shot event (delivered to every peer once, also locally right away).
  // Events stay in the state for ~1.2 s so that every client sees them in at least one snapshot.
  emit(type, data = null) {
    const s = this.state;
    if (!s.ev) s.ev = [];
    const id = ++this._evId;
    const now = s.t || 0;
    s.ev.push([id, type, data, now]);
    let cut = 0;
    while (cut < s.ev.length && (now - s.ev[cut][3] > 1.2 || s.ev.length - cut > 40)) cut++;
    if (cut) s.ev.splice(0, cut);
  }

  // Feed a mover state (see controller.js) into a Character for rendering.
  // During the results phase winners cheer towards the camera and the others are sad.
  syncChar(i, p, dt, anim) {
    const c = this.chars[i];
    if (!c) return;
    const st = c.state;
    st.x = p.x; st.y = p.y; st.z = p.z; st.yaw = p.yaw;
    st.vx = p.vx || 0; st.vy = p.vy || 0; st.vz = p.vz || 0;
    st.grounded = !!p.gr; st.groundY = p.gy ?? null;
    st.anim = anim || p.anim || 'idle';
    if (this.celebrate && p.alive !== 0 && st.grounded) {
      const cam = this.engine.camera.position;
      st.yaw = Math.atan2(cam.x - p.x, cam.z - p.z);
      st.vx = st.vz = 0;
      st.anim = this.celebrate[i] === 1 ? 'win' : 'lose';
    }
    c.update(dt, st);
  }

  // Camera while the intro card is shown: slow low orbit around the arena. Override for custom shots.
  introCamera(t) {
    const a = this.arena, pts = [];
    for (let k = 0; k < 8; k++) { const an = (k / 8) * Math.PI * 2; pts.push({ x: a.x + Math.cos(an) * a.r * 0.85, y: a.y, z: a.z + Math.sin(an) * a.r * 0.85 }); }
    this.engine.rig.frame(pts, { yaw: 0.6 + t * 0.09, pitch: 0.4, fov: 42, margin: 0, pad: 0, padTop: 0, minDist: 6, maxDist: 120 });
  }

  // Camera during the results: close-up of the winner(s).
  resultsCamera(t) {
    const places = this.celebrate;
    if (!places) return;
    const pts = [];
    this.chars.forEach((c, i) => { if (places[i] === 1 && c.visible) pts.push({ x: c.root.position.x, y: c.root.position.y + 0.8, z: c.root.position.z }); });
    if (!pts.length) return;
    if (this._resYaw === undefined) { const cp = this.engine.camera.position, tg = this.engine.rig.target; this._resYaw = Math.atan2(cp.x - tg.x, cp.z - tg.z); }
    this.engine.rig.frame(pts, { yaw: this._resYaw + Math.sin(t * 0.4) * 0.15, pitch: 0.28, fov: 34, margin: 1.3, minDist: 4.5, maxDist: 16, pad: 0.12, padTop: 0.1 });
  }

  // Ranks players by a score (higher is better by default). Returns place numbers (1-based, ties share).
  static rankBy(scores, higherIsBetter = true) {
    const idx = scores.map((s, i) => i);
    idx.sort((a, b) => (higherIsBetter ? scores[b] - scores[a] : scores[a] - scores[b]));
    const places = new Array(scores.length);
    let place = 1;
    for (let k = 0; k < idx.length; k++) {
      if (k > 0 && scores[idx[k]] !== scores[idx[k - 1]]) place = k + 1;
      places[idx[k]] = place;
    }
    return places;
  }

  // Elimination order -> places. `outOrder` lists player indices in the order they were eliminated.
  static rankByElimination(n, outOrder, survivors = []) {
    const places = new Array(n).fill(1);
    // survivors share 1st place
    let place = survivors.length + 1;
    for (let k = outOrder.length - 1; k >= 0; k--) {
      places[outOrder[k]] = place; place++;
    }
    for (const s of survivors) places[s] = 1;
    return places;
  }

  // Client-side interpolation between two snapshots of the state. Default: deep lerp of numbers;
  // keys named yaw/rot/ang are lerped as angles; arrays of different length and non-numbers take `b`.
  lerpState(a, b, t) { return deepLerp(a, b, t, ''); }
}

const ANGLE_KEYS = new Set(['yaw', 'rot', 'ang', 'ry', 'rz', 'rx', 'spin']);
const NOLERP_KEYS = new Set(['ev', 'over', 'phase', 'ph', 'rank', 'out', 'alive', 'id', 'seq', 'lap', 'score', 'gems', 'lives', 'turn', 'round']);

export function deepLerp(a, b, t, key) {
  if (typeof b === 'number') {
    if (typeof a !== 'number') return b;
    if (ANGLE_KEYS.has(key)) return lerpAngle(a, b, t);
    if (Math.abs(b - a) > 25) return b; // teleport / wrap: snap
    return lerp(a, b, t);
  }
  if (Array.isArray(b)) {
    if (!Array.isArray(a) || a.length !== b.length || NOLERP_KEYS.has(key)) return b;
    const out = new Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = deepLerp(a[i], b[i], t, key);
    return out;
  }
  if (b && typeof b === 'object') {
    if (!a || typeof a !== 'object' || NOLERP_KEYS.has(key)) return b;
    const out = {};
    for (const k in b) out[k] = NOLERP_KEYS.has(k) ? b[k] : deepLerp(a[k], b[k], t, k);
    return out;
  }
  return b;
}
