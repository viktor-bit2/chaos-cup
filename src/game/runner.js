// GameRunner: drives one minigame through intro -> countdown -> play -> finish -> results,
// runs the fixed-step simulation on the host and snapshot interpolation on clients.
import { EdgeTracker } from '../input/input.js';
import { NO_INPUT } from './minigame.js';
import { SIM_HZ, NET_HZ } from '../config.js';

const STEP = 1 / SIM_HZ;
const INTERP_DELAY = 0.11; // seconds of buffering on clients

export class GameRunner {
  constructor(app, Game, opts) {
    this.app = app;
    this.engine = app.engine;
    this.ui = app.ui;
    this.audio = app.audio;
    this.input = app.input;
    this.Game = Game;
    this.opts = opts;           // { players, chars, seed, isHost, link, fast }
    this.isHost = opts.isHost !== false;
    this.link = opts.link || null;
    this.edges = new EdgeTracker();
    this.remoteEdges = new EdgeTracker();
    this.phase = 'loading';
    this.phaseT = 0;
    this.acc = 0;
    this.ready = new Set();
    this.netAcc = 0;
    this.snapBuf = [];
    this.lastEvId = 0;
    this.done = false;
    this.onDone = null;
    this.places = null;
    this.paused = false;
    this.unsub = [];
    this.interpDelay = opts.interpDelay ?? INTERP_DELAY;
  }

  async load() {
    const { players, chars, seed, fast } = this.opts;
    const game = new this.Game({ engine: this.engine, audio: this.audio, players, chars, seed, isHost: this.isHost, fast, app: this.app });
    this.game = game;
    this.engine.post.resetParams();
    this.engine.rig.lambda = 4;
    game.state = game.initState();
    if (!game.state.ev) game.state.ev = [];
    await game.build();
    this.engine.setScene(game.scene);
    await this.engine.renderer.precompile(game.scene, this.engine.camera);
    this.audio?.prepareSong?.(game.meta.music);
  }

  start() {
    const humans = this.opts.players.filter((p) => !p.bot);
    this.unsub.push(this.input.onAny((kind, dev) => {
      if (kind !== 'a') return;
      if (dev === 'kbR' && !this.input.kbRActive) dev = 'kbL';
      if (this.phase === 'intro') {
        const pi = this.opts.players.findIndex((p) => p.device === dev && p.local);
        if (pi >= 0) this.markReady(pi);
      } else if (this.phase === 'results' && this.isHost && this.phaseT > 1.2) {
        this.finishResults();
      }
    }));
    // touch devices: tapping the intro card readies all local touch players
    this.ui.onIntroTap = () => {
      for (const p of this.opts.players) if (p.local && !p.bot) this.markReady(p.idx);
    };
    if (this.link) this.link.onReady = (pi) => this.markReady(pi);
    this.setPhase(this.opts.fast ? 'countdown' : 'intro');
    if (this.phase === 'intro') {
      // start the cinematic intro orbit from a snapped position
      this.game.render(0);
      this.game.introCamera(0);
      this.engine.rig.update(0, true);
    }
  }

  markReady(pi) {
    if (this.phase !== 'intro' || this.ready.has(pi)) return;
    this.ready.add(pi);
    this.ui.setIntroReady(pi, true);
    this.audio?.sfx('ready');
    if (!this.isHost && this.link) this.link.sendReady(pi);
  }

  setPhase(p) {
    this.phase = p;
    this.phaseT = 0;
    const g = this.game;
    g.phase = p;
    g.playing = p === 'play';
    g.onPhase(p);
    const meta = g.meta;
    switch (p) {
      case 'intro':
        this.ui.showIntro(meta, this.opts.players, this.app.localHintsFor(meta));
        for (const pl of this.opts.players) if (pl.bot) this.markReady(pl.idx);
        this.audio?.playSong(meta.music, { intro: true });
        break;
      case 'countdown':
        this.ui.hideIntro();
        this.ui.hud.show(this.opts.players, meta);
        this.app.showTouchControls(meta.controls);
        this.lastCount = 4;
        if (this.opts.fast) this.audio?.playSong(meta.music);
        break;
      case 'play':
        this.ui.countdownText('LOS!', true);
        this.audio?.sfx('go');
        this.audio?.songIntensity(0);
        break;
      case 'finish':
        this.ui.banner(g.finishText?.() || 'ENDE!', 'finish');
        this.audio?.sfx('whistle');
        this.engine.slowMo(0.3);
        this.app.hideTouchControls();
        break;
      case 'results': {
        this.engine.slowMo(1);
        this.places = this.isHost ? g.results() : (g.state.places || g.results());
        if (this.isHost) g.state.places = this.places;
        g.celebrate = this.places;
        this.opts.chars.forEach((c, i) => c.setExpression(this.places[i] === 1 ? 'happy' : 'sad'));
        this.ui.hud.hide();
        this.app.onGameResults?.(this.places);
        break;
      }
      default: break;
    }
  }

  finishResults() {
    if (this.done) return;
    this.done = true;
    this.cleanup();
    this.onDone?.(this.places || this.game.results());
  }

  collectInputs(dt) {
    const inputs = new Array(this.opts.players.length);
    const remote = this.link?.remoteInputs?.() || null;
    for (const p of this.opts.players) {
      if (p.bot) inputs[p.idx] = this.game.botInput(p.idx, dt) || NO_INPUT;
      else if (p.local) inputs[p.idx] = this.edges.read(p.device, this.input.pad(p.device));
      else if (remote && remote[p.idx]) inputs[p.idx] = this.remoteEdges.read('r' + p.idx, remote[p.idx]);
      else inputs[p.idx] = NO_INPUT;
    }
    return inputs;
  }

  update(dt, realDt) {
    if (this.done) return;
    const g = this.game;
    this.phaseT += realDt;
    if (this.isHost) this.hostUpdate(dt, realDt);
    else this.clientUpdate(dt, realDt);
    g.time += dt;
    g.render(dt);
    if (this.phase === 'intro') g.introCamera(this.phaseT);
    else if (this.phase === 'results') g.resultsCamera(this.phaseT);
    if (this.phase === 'countdown' || this.phase === 'play' || this.phase === 'finish') this.ui.hud.update(g.hud(), this.opts.players);
  }

  processEvents() {
    const ev = this.game.state.ev;
    if (!ev) return;
    for (const e of ev) {
      if (e[0] > this.lastEvId) { this.lastEvId = e[0]; try { this.game.onEvent(e[1], e[2]); } catch (err) { console.error(err); } }
    }
  }

  hostUpdate(dt, realDt) {
    const g = this.game;
    const fast = this.opts.fast;
    switch (this.phase) {
      case 'intro': {
        const humans = this.opts.players.filter((p) => !p.bot);
        const allReady = humans.every((p) => this.ready.has(p.idx));
        if ((allReady && this.phaseT > 1.2) || this.phaseT > 14) this.setPhase('countdown');
        break;
      }
      case 'countdown': {
        const left = 3 - Math.floor(this.phaseT / (fast ? 0.3 : 0.85));
        if (left !== this.lastCount && left > 0) { this.lastCount = left; this.ui.countdownText(String(left)); this.audio?.sfx('count'); }
        if (left <= 0) this.setPhase('play');
        break;
      }
      case 'play': {
        this.acc += dt;
        let steps = 0;
        const maxSteps = this.maxSteps || 6;
        while (this.acc >= STEP && steps < maxSteps) {
          const inputs = this.collectInputs(STEP);
          g.step(STEP, inputs);
          g.state.t = (g.state.t || 0) + STEP;
          this.acc -= STEP; steps++;
          if (g.state.over) break;
        }
        if (steps >= maxSteps) this.acc = 0;
        this.processEvents();
        if (g.state.over) this.setPhase('finish');
        break;
      }
      case 'finish':
        this.processEvents();
        if (this.phaseT > (fast ? 0.5 : 2.4)) this.setPhase('results');
        break;
      case 'results':
        if (this.phaseT > (fast ? 0.5 : 7)) this.finishResults();
        break;
      default: break;
    }
    // network snapshots
    if (this.link) {
      this.netAcc += realDt;
      if (this.netAcc >= 1 / NET_HZ) {
        this.netAcc = 0;
        this.link.sendSnapshot({ ph: this.phase, pt: this.phaseT, st: g.state, rd: [...this.ready] });
      }
    }
  }

  clientUpdate(dt, realDt) {
    const g = this.game;
    // push local inputs to host
    if (this.link) {
      this.netAcc += realDt;
      if (this.netAcc >= 1 / NET_HZ) {
        this.netAcc = 0;
        for (const p of this.opts.players) if (p.local && !p.bot) this.link.sendInput(p.idx, this.input.pad(p.device));
      }
      const snaps = this.link.takeSnapshots?.() || [];
      for (const s of snaps) this.snapBuf.push(s);
    }
    if (!this.snapBuf.length) return;
    // interpolate
    const now = performance.now() / 1000;
    const renderT = now - this.interpDelay;
    while (this.snapBuf.length > 2 && this.snapBuf[1].time <= renderT) this.snapBuf.shift();
    const a = this.snapBuf[0], b = this.snapBuf[1];
    let snap = a;
    if (b && b.time > a.time) {
      const t = Math.max(0, Math.min(1, (renderT - a.time) / (b.time - a.time)));
      g.state = g.lerpState(a.data.st, b.data.st, t);
      snap = t > 0.5 ? b : a;
      g.state.ev = b.data.st.ev;
    } else {
      g.state = a.data.st;
    }
    this.processEvents();
    const d = snap.data;
    if (d.rd) for (const pi of d.rd) if (!this.ready.has(pi)) { this.ready.add(pi); this.ui.setIntroReady(pi, true); }
    if (d.ph !== this.phase) {
      const prev = this.phase;
      this.setPhase(d.ph);
      if (d.ph === 'countdown' && prev === 'intro') this.lastCount = 4;
    }
    if (this.phase === 'countdown') {
      const left = 3 - Math.floor(d.pt / 0.85);
      if (left !== this.lastCount && left > 0) { this.lastCount = left; this.ui.countdownText(String(left)); this.audio?.sfx('count'); }
    }
    if (this.phase === 'results' && d.ph === 'results' && d.pt > 6.8) this.finishResults();
  }

  cleanup() {
    for (const u of this.unsub) u();
    this.unsub = [];
    this.ui.onIntroTap = null;
    this.ui.hideIntro();
    this.ui.hud.hide();
    this.app.hideTouchControls();
    if (this.link) this.link.onReady = null;
  }

  dispose() {
    this.cleanup();
    try { this.game.dispose(); } catch (e) { console.error(e); }
    for (const c of this.opts.chars) c.removeFrom();
    this.engine.disposeScene(this.game.scene);
  }
}
