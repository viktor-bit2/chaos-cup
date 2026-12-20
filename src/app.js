// App: owns the persistent pieces (input, UI, audio, hub scene, the four characters) and runs the party flow:
// title → lobby (join + customise) → setup → [roulette | free pick] → minigame → results → standings … → podium.
import { COLORS, HATS, FACES, BOT_NAMES, BOT_LEVELS, MINIGAMES, READY_GAMES } from './config.js';
import { UI, h, colorHex } from './ui/ui.js';
import { InputManager, deviceHints, DEVICE_LABEL } from './input/input.js';
import { Character } from './game/character.js';
import { GameRunner } from './game/runner.js';
import { Party } from './game/party.js';
import { Hub } from './scenes/hub.js';
import { Settings } from './settings.js';
import * as S from './ui/screens.js';
import { Online, cleanCode } from './net/online.js';

// --------------------------------------------------------------------------------------------- audio guards
// The audio engine is optional (fails gracefully when unsupported) and must never break the game loop.
const NULL_LOOP = { set() {}, stop() {} };
class SilentAudio {
  init() {} unlock() {} get unlocked() { return false; } setVolumes() {} prepareSong() { return Promise.resolve(); }
  playSong() {} stopSong() {} songIntensity() {} duck() {} sfx() {} loop() { return NULL_LOOP; }
}
function safeAudio(a) {
  const warned = new Set();
  const wrap = (name, fallback) => (...args) => {
    try { const f = a[name]; return typeof f === 'function' ? f.apply(a, args) : fallback; } catch (e) {
      if (!warned.has(name)) { warned.add(name); console.warn('[audio]', name, e); }
      return fallback;
    }
  };
  return {
    impl: a,
    unlock: wrap('unlock'), setVolumes: wrap('setVolumes'), playSong: wrap('playSong'), stopSong: wrap('stopSong'),
    songIntensity: wrap('songIntensity'), duck: wrap('duck'), sfx: wrap('sfx'),
    prepareSong: (...x) => { try { return Promise.resolve(a.prepareSong?.(...x)).catch(() => {}); } catch (e) { return Promise.resolve(); } },
    loop: (...x) => {
      try {
        const l = a.loop?.(...x);
        if (!l) return NULL_LOOP;
        return { set: (o) => { try { l.set?.(o); } catch (e) { /* ignore */ } }, stop: (f) => { try { l.stop?.(f); } catch (e) { /* ignore */ } } };
      } catch (e) { return NULL_LOOP; }
    },
    get unlocked() { try { return !!a.unlocked; } catch (e) { return false; } },
  };
}

const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

export class App {
  constructor(engine) {
    this.engine = engine;
    this.device = engine.device;
    this.params = new URLSearchParams(location.search);
    this.fast = this.params.get('fast') === '1';
    this.speed = Math.max(0.25, Math.min(8, +(this.params.get('speed') || 1)));
    this.state = 'boot';
    this.flow = 0;
    this.timers = [];
    this.slots = [];          // local humans in the lobby: { name, color, hat, face, device, ready, cursor }
    this.players = null;      // party players (humans + bots), index = character index
    this.party = null;
    this.runner = null;
    this.gameId = null;
    this.paused = false;
    this.modCache = {};
    this.available = MINIGAMES.map((g) => g.id);
    this.net = null;          // online session (set up by the online module when available)
    this.curSong = null;
    this.wantSong = 'menu';
    this.fadeT = 1;
    this.snapCam = false;
    this.gameErrors = 0;
    // online
    this.netMe = null;        // client: our own profile { name, color, hat, face, ready, cursor }
    this.netDev = null;       // client: the local device that controls our player
    this.netDirty = false;    // host: flow needs publishing
    this.netFull = [];        // host: peers that could not get a seat
    this.clientKey = null;    // client: which host state we are showing
    this.gameKey = 0;         // seed of the current game (shared with clients)
    this.rouletteId = null;
    this.rouletteText = '';
  }

  // ------------------------------------------------------------------------------------------- boot
  async init() {
    const progress = (k, text) => {
      const f = document.getElementById('loaderFill'); if (f) f.style.width = Math.round(k * 100) + '%';
      const t = document.getElementById('loaderText'); if (t && text) t.textContent = text;
    };
    progress(0.12, 'Lade Spiel …');
    this.settings = new Settings();
    this.input = new InputManager(document.getElementById('touch'));
    this.ui = new UI(this);
    this.audio = safeAudio(new SilentAudio());
    const audioP = this.createAudio();
    this.pickGames();

    progress(0.3, 'Baue die Party-Insel …');
    this.chars = this.settings.data.profiles.map((p) => new Character({ color: p.color, hat: p.hat, face: p.face, name: p.name }));
    this.chars.forEach((c, i) => { c._look = [this.settings.data.profiles[i].color, this.settings.data.profiles[i].hat, this.settings.data.profiles[i].face].join('|'); });
    // canvas textures (podium numbers etc.) need the bundled font to be ready
    try { await Promise.race([document.fonts.load('700 64px Fredoka'), new Promise((r) => setTimeout(r, 2500))]); } catch (e) { /* ignore */ }
    this.hub = new Hub(this);
    await this.hub.build();
    this.hub.attach(this.chars);
    this.engine.setScene(this.hub.scene);
    this.hub.update(0);
    this.engine.rig.update(0, true);

    progress(0.62, 'Wärme die Grafik auf …');
    await this.engine.renderer.precompile(this.hub.scene, this.engine.camera);
    progress(0.85, 'Stimme die Instrumente …');
    this.audio = await audioP;
    this.applyVolumes(); this.applyQuality(); this.applyMisc();
    try { const net = new Online(this); if (net.kind) this.net = net; } catch (e) { console.warn('[net] unavailable', e); }

    this.input.onMenu((a, d) => this.onMenu(a, d));
    this.input.onAny((k, d) => this.onAny(k, d));
    const unlock = () => this.audio.unlock();
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, unlock, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'game' && !this.paused && !this.net?.active) this.pause(); });

    // in-game pause button (above the touch layer)
    this.pauseBtn = h('button', { class: 'btn ghost corner-btn left', type: 'button', 'aria-label': 'Pause', style: 'position:fixed;z-index:30;display:none', onclick: () => this.togglePause() }, h('span', { class: 'icon-pause' }, h('i'), h('i')));
    document.body.appendChild(this.pauseBtn);

    this.engine.onFrame = (dt, realDt) => this.update(dt, realDt);
    progress(1, 'Los geht\'s!');
    this.audio.prepareSong('menu');
    const room = cleanCode(this.params.get('room'));
    if (this.params.get('demo') === '1') this.startDemo();
    else if (room.length === 4 && this.net) { this.goTitle(); this.netJoin(room); }
    else this.goTitle();
  }

  async createAudio() {
    try {
      const mod = await import('./audio/audio.js');
      const a = new mod.AudioEngine();
      await Promise.race([Promise.resolve(a.init?.()), new Promise((r) => setTimeout(r, 5000))]);
      return safeAudio(a);
    } catch (e) {
      console.warn('[audio] not available, running silent:', e?.message || e);
      return safeAudio(new SilentAudio());
    }
  }

  // Which minigames are part of this build (?games=all / ?games=a,b to test unfinished ones).
  pickGames() {
    const only = this.params.get('games');
    const all = MINIGAMES.map((g) => g.id);
    let list = only === 'all' ? all : only ? all.filter((id) => only.split(',').includes(id)) : READY_GAMES.filter((id) => all.includes(id));
    this.available = list.length ? list : ['sumo'];
  }

  loadGame(id) {
    if (!this.modCache[id]) this.modCache[id] = import(`./minigames/${id}.js`).catch((e) => { delete this.modCache[id]; throw e; });
    return this.modCache[id];
  }

  // ------------------------------------------------------------------------------------------- settings
  applyVolumes() { const d = this.settings.data; this.audio.setVolumes({ master: d.master, music: d.music, sfx: d.sfx }); }
  applyQuality() { this.engine.setTier(this.settings.data.quality); }
  applyMisc() {
    const d = this.settings.data;
    this.engine.rig.shakeScale = d.shake ? 1 : 0;
    this.input.rumbleEnabled = d.rumble;
    this.ui.showFps(d.fps);
  }
  openSettings(onClose) { this.ui.showModal(S.settingsModal(this, onClose)); }

  music(id) {
    this.wantSong = id;
    if (this.curSong === id) return;
    this.curSong = id;
    this.audio.playSong(id, { fade: 1 });
  }

  // ------------------------------------------------------------------------------------------- flow helpers
  setState(s) { this.state = s; this.flow++; this.timers.length = 0; this.netDirty = true; }
  later(sec, fn) { this.timers.push({ t: sec, fn, flow: this.flow }); }

  roster() { return this.players || this.slots; }

  hubSlots() {
    const list = this.roster();
    this.hub.setSlots([0, 1, 2, 3].map((i) => !!list[i]), [0, 1, 2, 3].map((i) => list[i]?.color));
  }

  applyLook(i, p = this.roster()[i]) {
    const c = this.chars[i];
    if (!c || !p) return;
    const key = [p.color, p.hat, p.face].join('|');
    if (c._look === key) return;
    const [oc, oh, of] = (c._look || '||').split('|');
    if (oc !== p.color) c.setColor(p.color);
    if (oh !== p.hat) c.setHat(p.hat);
    if (of !== p.face) c.setFace(p.face);
    c._look = key;
  }

  saveProfile(i) {
    const p = this.slots[i];
    if (!p || p.remote) return;
    i = Math.min(3, this.slots.filter((q) => !q.remote).indexOf(p));
    this.settings.data.profiles[i] = { name: p.name, color: p.color, hat: p.hat, face: p.face };
    this.settings.save();
  }

  tags(on) {
    const list = this.roster();
    this.ui.setTags(on ? list.map((p, i) => ({ char: this.chars[i], text: p.name, color: p.color, until: Infinity })) : []);
  }

  fadeIn() { this.fadeT = 0; this.engine.post.params.fade = 1; }

  // ------------------------------------------------------------------------------------------- screens
  goTitle() {
    if (this.net?.active) this.net.leave();
    this.slots = this.slots.filter((p) => !p.remote);
    this.netMe = null;
    this.clientKey = null;
    this.endParty();
    this.setState('title');
    this.hub.setMode('title');
    this.hubSlots();
    this.tags(false);
    this.music('menu');
    this.ui.show(S.titleScreen(this));
  }

  goLobby(dev) {
    this.endParty();
    this.setState('lobby');
    this.hub.setMode('lobby');
    this.hubSlots();
    this.tags(false);
    this.music('menu');
    this.lobbyT0 = performance.now();
    this.lobbyScr = S.lobbyScreen(this);
    this.ui.show(this.lobbyScr);
    if (dev && !this.slots.length) {
      const d = dev === 'touch' ? (this.device.touch ? 'touch0' : null) : dev;
      if (d) this.join(d);
    }
  }

  goSetup() {
    this.setState('setup');
    this.hub.setMode('setup');
    this.tags(false);
    this.ui.show(S.setupScreen(this));
  }

  // ------------------------------------------------------------------------------------------- lobby logic
  lobbyAny(kind, dev) {
    if (kind === 'gamepad') { this.ui.toast(`🎮 Controller ${+dev.slice(3) + 1} verbunden – A drücken zum Mitspielen`); return; }
    if (this.ui.modal || performance.now() - this.lobbyT0 < 250) return;
    if (!dev || dev.startsWith('touch')) return;
    const i = this.slots.findIndex((p) => p.device === dev);
    if (kind === 'a') { if (i >= 0) this.toggleReady(i); else this.join(dev); }
    else if (kind === 'b' && i >= 0) { if (this.slots[i].ready) this.toggleReady(i); else this.leave(i); }
  }

  lobbyMenu(action, dev) {
    if (action === 'confirm') return true;              // A / Space / Enter are handled by lobbyAny (join / ready)
    if (action === 'start') { this.lobbyContinue(); return true; }
    let d = dev;
    if (d === 'kbR' && !this.slots.some((p) => p.device === 'kbR')) d = 'kbL';
    else if (d === 'kbL' && !this.slots.some((p) => p.device === 'kbL')) d = 'kbR';
    const i = this.slots.findIndex((p) => p.device === d);
    if (i >= 0 && ['up', 'down', 'left', 'right'].includes(action)) {
      const p = this.slots[i];
      if (p.ready) return true;
      if (action === 'up' || action === 'down') { p.cursor = (p.cursor + (action === 'down' ? 1 : 2)) % 3; this.audio.sfx('hover', { vol: 0.4 }); this.lobbyChanged(); }
      else this.cycle(i, ['color', 'hat', 'face'][p.cursor], action === 'right' ? 1 : -1);
      return true;
    }
    if (action === 'back') {
      if (i >= 0 && !dev?.startsWith('kb')) return true; // controller B = un-ready / leave (lobbyAny)
      this.goTitle();
    }
    return true;
  }

  lobbyChanged() { this.lobbyScr?.render(); this.netDirty = true; }

  join(dev) {
    if (this.state !== 'lobby') return;
    if (this.slots.some((p) => p.device === dev)) return;
    if (this.slots.length >= 4) { this.ui.toast('Alle vier Plätze sind besetzt'); this.audio.sfx('error'); return; }
    const i = this.slots.length;
    const prof = this.settings.data.profiles[Math.min(3, this.slots.filter((q) => !q.remote).length)];
    const used = new Set(this.slots.map((p) => p.color));
    const color = used.has(prof.color) ? COLORS.find((c) => !used.has(c.id)).id : prof.color;
    this.slots.push({ name: prof.name, color, hat: prof.hat, face: prof.face, device: dev, ready: false, cursor: 0 });
    if (dev === 'kbR') this.input.kbRActive = true;
    this.applyLook(i);
    this.hubSlots();
    this.audio.sfx('join');
    this.input.rumble(dev, 0.5, 140);
    this.lobbyChanged();
  }

  joinTouch() {
    if (!this.slots.some((p) => p.device === 'touch0')) this.join('touch0');
    else if (!this.slots.some((p) => p.device === 'touch1')) this.join('touch1');
    else this.ui.toast('Maximal zwei Touch-Spieler pro Gerät');
  }

  joinByClick() {
    if (this.device.touch) this.joinTouch();
    else if (!this.slots.some((p) => p.device === 'kbL')) this.join('kbL');
    else if (!this.slots.some((p) => p.device === 'kbR')) this.join('kbR');
    else this.ui.toast('Weitere Spieler: Controller anschließen und A drücken');
  }

  leave(i) {
    if (!this.slots[i] || this.slots[i].remote) return;
    this.slots.splice(i, 1);
    this.input.kbRActive = this.slots.some((q) => q.device === 'kbR');
    this.slots.forEach((q, j) => this.applyLook(j));
    this.hubSlots();
    this.audio.sfx('leave');
    this.lobbyChanged();
  }

  cycle(i, key, dir) {
    const p = this.slots[i];
    if (!p || p.ready) return;
    if (key === 'color') {
      const used = new Set(this.slots.filter((q, j) => j !== i).map((q) => q.color));
      let k = COLORS.findIndex((c) => c.id === p.color);
      for (let n = 0; n < COLORS.length; n++) { k = (k + dir + COLORS.length) % COLORS.length; if (!used.has(COLORS[k].id)) break; }
      p.color = COLORS[k].id;
    } else {
      const list = key === 'hat' ? HATS : FACES;
      const k = list.findIndex((x) => x.id === p[key]);
      p[key] = list[(k + dir + list.length) % list.length].id;
    }
    this.applyLook(i);
    this.saveProfile(i);
    this.hubSlots();
    this.hub.cheer(i, 0.5);
    const pos = this.chars[i].root.position;
    this.engine.fx.sparkle(pos.x, pos.y + 1.2, pos.z, colorHex(p.color), 10);
    this.audio.sfx('pop', { vol: 0.55, pitch: dir > 0 ? 1.1 : 0.92 });
    this.lobbyChanged();
  }

  toggleReady(i) {
    const p = this.slots[i];
    if (!p) return;
    p.ready = !p.ready;
    this.audio.sfx(p.ready ? 'ready' : 'back');
    if (p.ready) { this.hub.cheer(i, 1.4); this.input.rumble(p.device, 0.4, 100); }
    this.lobbyChanged();
    if (this.slots.every((q) => q.ready)) this.later(this.fast ? 0.1 : 0.9, () => { if (this.slots.length && this.slots.every((q) => q.ready)) this.lobbyContinue(); });
  }

  renamePlayer(i) {
    const p = this.slots[i];
    if (!p) return;
    this.ui.showModal(S.nameModal(this, p.name, (v) => { p.name = v; this.saveProfile(i); this.lobbyChanged(); }));
  }

  lobbyContinue() {
    if (this.state !== 'lobby') return;
    if (!this.slots.length) { this.ui.toast('Erst mitmachen: A, Leertaste, Enter oder auf ein Feld tippen'); this.audio.sfx('error'); return; }
    this.slots.forEach((p) => { p.ready = false; });
    this.audio.sfx('swoosh');
    this.goSetup();
  }

  // ------------------------------------------------------------------------------------------- party
  startParty({ again = false } = {}) {
    const s = this.settings.data.setup;
    if (!(again && this.players)) {
      // touch players get contiguous zones (touch0 = left half, touch1 = right half)
      let tz = 0;
      for (const p of this.slots) if (p.device?.startsWith('touch')) p.device = 'touch' + tz++;
      const humans = this.slots.map((p) => ({ name: p.name, color: p.color, hat: p.hat, face: p.face, bot: false, skill: 0.5, device: p.remote ? null : p.device, local: !p.remote, peer: p.peer || null }));
      const total = Math.min(4, Math.max(s.total, humans.length, 2));
      const level = BOT_LEVELS.find((b) => b.id === s.bot) || BOT_LEVELS[1];
      const used = new Set(humans.map((p) => p.color));
      const names = shuffle(BOT_NAMES);
      const hats = shuffle(HATS.filter((x) => x.id !== 'none'));
      const bots = [];
      for (let i = humans.length; i < total; i++) {
        const color = COLORS.find((c) => !used.has(c.id)).id;
        used.add(color);
        bots.push({ name: names[i], color, hat: hats[i].id, face: FACES[(Math.random() * FACES.length) | 0].id, bot: true, skill: Math.max(0.05, Math.min(0.98, level.skill + (Math.random() - 0.5) * 0.12)), device: null, local: true });
      }
      this.players = [...humans, ...bots].map((p, idx) => ({ idx, ...p }));
    }
    const games = ((s.games && s.games.length ? s.games : this.available).filter((g) => this.available.includes(g)));
    this.party = new Party({ players: this.players, mode: s.mode, rounds: s.rounds, games: games.length ? games : this.available });
    this.players.forEach((p, i) => this.applyLook(i, p));
    this.hubSlots();
    this.audio.sfx('go');
    this.nextRound();
  }

  startDemo() {
    this.slots = [];
    const s = this.settings.data.setup;
    const saved = { ...s };
    Object.assign(s, { mode: 'cup', rounds: +(this.params.get('rounds') || 3), total: 4, bot: 'medium', games: null });
    this.startParty();
    Object.assign(s, saved);
  }

  endParty() {
    if (this.runner) { this.disposeRunner(); this.returnToHub(); }
    this.paused = false;
    this.pauseBtn && (this.pauseBtn.style.display = 'none');
    this.ui.closeModal();
    this.ui.hideResults();
    this.ui.clearOverlays();
    this.party = null;
    if (this.players) { this.players = null; this.slots.forEach((p, i) => this.applyLook(i, p)); }
  }

  quitParty() { this.goTitle(); }

  nextRound() {
    if (!this.party || this.net?.isClient) return;
    if (this.party.mode === 'cup') {
      if (this.party.over) { this.goPodium(); return; }
      this.goRoulette(this.party.nextGame());
    } else this.goPick();
  }

  goRoulette(id, forcedText) {
    this.setState('roulette');
    this.hub.setMode('roulette');
    this.tags(false);
    this.music('menu');
    const p = this.party;
    const text = forcedText || (p.mode === 'cup' ? (p.round + 1 === p.rounds ? `Finale! Runde ${p.round + 1} von ${p.rounds}` : `Runde ${p.round + 1} von ${p.rounds}`) : `Spiel ${p.round + 1}`);
    this.rouletteId = id;
    this.rouletteText = text;
    this.loadGame(id).catch(() => {});   // preload while the reel spins
    this.ui.show(S.rouletteScreen(this, id, text));
    this.audio.sfx('roulette');
  }

  onRouletteDone(id) { if (!this.net?.isClient) this.later(this.fast ? 0.2 : 1.5, () => this.playGame(id)); }

  goPick() {
    this.setState('pick');
    this.hub.setMode('pick');
    this.tags(false);
    this.music('menu');
    this.ui.show(S.pickScreen(this));
  }

  async playGame(id) {
    if (this.net?.isClient) return;
    const seed = (Math.random() * 2 ** 31) | 0;
    this.gameKey = seed;
    this.setState('loading');
    const flow = this.flow;
    this.gameId = id;
    this.ui.show(null);
    this.tags(false);
    this.ui.loading({ id });
    let runner = null;
    try {
      const mod = await this.loadGame(id);
      if (flow !== this.flow) return;
      for (const c of this.chars) c.removeFrom();
      const players = this.players.map((p) => ({ ...p }));
      const chars = players.map((p, i) => this.chars[i]);
      const link = this.net?.isHost ? this.net.hostLink(players, seed) : null;
      runner = new GameRunner(this, mod.default, { players, chars, seed, isHost: true, fast: this.fast, link });
      runner.maxSteps = Math.ceil(6 * this.speed);
      this.runner = runner;
      this.curSong = null; // the runner plays the game's own music
      await runner.load();
      if (flow !== this.flow) return;
      runner.onDone = (places) => this.onGameDone(places);
      this.ui.hideLoading();
      this.setState('game');
      this.paused = false;
      this.gameErrors = 0;
      this.pauseBtn.style.display = '';
      runner.start();
    } catch (e) {
      console.error('[game] failed to start', id, e);
      this.ui.hideLoading();
      if (runner) { this.runner = null; try { runner.dispose(); } catch (err) { /* ignore */ } }
      this.returnToHub();
      this.available = this.available.filter((g) => g !== id);
      if (this.party) this.party.games = this.party.games.filter((g) => g !== id);
      this.ui.toast('Dieses Spiel konnte nicht geladen werden – wir nehmen ein anderes.');
      if (this.party?.games.length) this.nextRound(); else this.goTitle();
    }
  }

  // GameRunner hooks ----------------------------------------------------------------------------
  localHintsFor() {
    const solo = !this.input.kbRActive;
    return (this.runner?.opts.players || this.players || []).filter((p) => !p.bot && p.local).map((p) => ({
      idx: p.idx, label: DEVICE_LABEL[p.device] || '', device: p.device,
      hints: p.device?.startsWith('touch') ? { move: 'linker Daumen', a: 'große Taste', b: 'kleine Taste' } : deviceHints(p.device, solo),
    }));
  }

  showTouchControls(controls) {
    const tps = (this.runner?.opts.players || []).filter((p) => p.local && !p.bot && p.device?.startsWith('touch')).sort((a, b) => a.device.localeCompare(b.device));
    if (!tps.length) return;
    this.input.touch.configure({ players: tps.length, move: controls?.move !== false, a: controls?.a || 'A', b: controls?.b || null, colors: tps.map((p) => colorHex(p.color)) });
    this.touchWanted = true;
    this.input.touch.setEnabled(!this.paused);
  }

  hideTouchControls() { this.touchWanted = false; this.input.touch.setEnabled(false); }

  onGameResults(places) {
    if (!this.party || !this.runner) return;
    const gains = this.party.apply(this.gameId, places);
    this.lastGains = gains;
    this.pauseBtn.style.display = 'none';
    const client = !!this.net?.isClient;
    this.ui.showResults(this.players, places, gains, client ? 'Gleich geht\'s weiter …' : this.device.touch ? 'Tippen zum Weiterspielen' : 'A / Leertaste: weiter');
    const el = this.ui.resultsEl;
    if (el && !client) { el.style.pointerEvents = 'auto'; el.addEventListener('pointerdown', () => { if (this.runner && this.runner.phaseT > 1.2) this.runner.finishResults(); }); }
    this.netDirty = true;
    this.audio.sfx('win', { vol: 0.8 });
    this.audio.sfx('applause', { vol: 0.45, delay: 0.3 });
  }

  onGameDone() {
    this.ui.hideResults();
    this.disposeRunner();
    this.returnToHub();
    if (this.net?.isClient) { this.clientWait('Gleich geht\'s weiter …', ''); return; }
    this.goStandings();
  }

  disposeRunner() {
    const r = this.runner;
    this.runner = null;
    if (r) { try { r.dispose(); } catch (e) { console.error(e); } }
    this.ui.hideResults();
    if (this.net?.isHost) this.net.endGame();
  }

  returnToHub() {
    this.pauseBtn.style.display = 'none';
    this.hideTouchControls();
    this.ui.clearOverlays();
    this.ui.hud.hide();
    this.engine.slowMo(1);
    this.engine.setScene(this.hub.scene);
    this.hub.applyPost();
    this.hub.attach(this.chars);
    this.hubSlots();
    this.chars.forEach((c) => { c.setExpression('normal'); c.setIndicator(false); });
    this.snapCam = true;
    this.fadeIn();
  }

  goStandings() {
    this.setState('standings');
    const st = this.party.standings();
    const points = [0, 0, 0, 0];
    st.forEach((s) => { points[s.i] = s.points; });
    this.hub.setMode('standings', { points, leader: st[0].points > 0 && (st.length < 2 || st[1].points < st[0].points) ? st[0].i : -1 });
    this.chars.forEach((c, i) => c.setExpression(st[0].i === i && st[0].points > 0 ? 'happy' : 'normal'));
    this.music('menu');
    this.tags(true);
    this.ui.show(S.standingsScreen(this, this.lastGains));
  }

  goPodium() {
    if (!this.party) { this.goTitle(); return; }
    this.setState('podium');
    const st = this.party.standings();
    const slots = [3, 3, 3, 3], places = [4, 4, 4, 4];
    st.forEach((s, k) => { slots[s.i] = Math.min(k, 3); places[s.i] = s.rank; });
    this.hub.setMode('podium', { slots, places });
    this.chars.forEach((c, i) => c.setExpression(places[i] === 1 ? 'happy' : places[i] >= 4 ? 'sad' : 'normal'));
    this.tags(false);
    this.curSong = null;
    this.audio.stopSong(0.4);
    this.audio.sfx('drumroll', { vol: 0.7 });
    this.later(this.fast ? 0.1 : 1.6, () => { this.audio.sfx('fanfare'); this.audio.sfx('cheer', { vol: 0.6 }); this.audio.sfx('applause', { vol: 0.5, delay: 0.4 }); this.engine.flash(0.35, 3); });
    this.later(this.fast ? 0.2 : 3.4, () => this.music('podium'));
    this.ui.show(S.podiumScreen(this));
  }

  // ------------------------------------------------------------------------------------------- online
  // Host: runs everything as usual; remote players sit in this.slots (device 'remote') and later in
  // this.players (local: false, peer). Every state change is published as a "flow" for the clients.
  // Client: mirrors the host's flow (lobby, roulette, game as a snapshot-interpolating runner, standings,
  // podium) and only controls its own player.
  goOnline() {
    if (!this.net) return;
    if (this.net.active) this.net.leave();
    this.endParty();
    this.setState('online');
    this.hub.setMode('title');
    this.hubSlots();
    this.tags(false);
    this.music('menu');
    this.ui.show(S.onlineScreen(this));
  }

  netError(e) {
    console.warn('[net]', e?.message || e);
    this.ui.toast(this.net?.kind === 'claude' ? 'Online ist in diesem Artifact gerade nicht verfügbar.' : 'Verbindung fehlgeschlagen – bitte Internet prüfen.', 4500);
    this.goOnline();
  }

  async netHost(dev) {
    if (this.netBusy || !this.net) return;
    this.netBusy = true;
    this.setState('netwait');
    this.ui.show(S.waitScreen(this, 'Raum wird erstellt …', ''));
    const flow = this.flow;
    try {
      await this.net.create(this.settings.data.profiles[0].name);
      if (flow !== this.flow) { this.net.leave(); return; }
      this.slots = [];
      this.netFull = [];
      this.goLobby(dev || (this.device.touch ? 'touch' : 'kbL'));
    } catch (e) { if (flow === this.flow) this.netError(e); } finally { this.netBusy = false; }
  }

  async netJoin(raw) {
    const code = cleanCode(raw);
    if (code.length !== 4 || this.netBusy || !this.net) return;
    this.netBusy = true;
    const dev = this.ui.menuDev;
    this.endParty();
    this.setState('netwait');
    this.hub.setMode('title');
    this.ui.show(S.waitScreen(this, `Verbinde mit ${code} …`, 'Suche den Raum'));
    const flow = this.flow;
    try {
      const prof = this.settings.data.profiles[0];
      this.netMe = { name: prof.name, color: prof.color, hat: prof.hat, face: prof.face, ready: false, cursor: 0 };
      this.netDev = dev && !dev.startsWith('touch') ? dev : (this.device.touch ? 'touch0' : 'kbL');
      this.clientKey = null;
      await this.net.join(code, this.netMe);
      if (flow !== this.flow) { this.net.leave(); return; }
    } catch (e) { if (flow === this.flow) this.netError(e); } finally { this.netBusy = false; }
  }

  netChanged() {
    if (this.net?.isHost) this.hostSyncRemote();
    else if (this.net?.isClient) this.clientFollow();
  }

  netLost(reason) {
    if (!this.net?.active) return;
    const msg = reason === 'host' ? 'Die Verbindung zum Host ist abgebrochen.' : reason === 'notfound' ? 'Kein Raum mit diesem Code gefunden.' : 'Der Host hat die Party beendet.';
    this.goTitle();
    this.ui.toast(msg, 4500);
  }

  buildFlow() {
    const st = { loading: 'game', title: 'closed', boot: 'closed', online: 'closed', netwait: 'closed' }[this.state] || this.state;
    const list = this.players || this.slots;
    const fl = {
      st,
      pl: list.map((p) => ({ n: p.name, c: p.color, h: p.hat, f: p.face, r: p.ready ? 1 : 0, b: p.bot ? 1 : 0, p: p.peer || null, hh: !p.peer && !p.bot ? 1 : 0 })),
      full: this.netFull,
      gid: st === 'roulette' ? this.rouletteId : st === 'game' ? this.gameId : null,
      gk: this.gameKey,
      rt: this.rouletteText || '',
      pz: !!this.paused,
      gains: this.lastGains || null,
    };
    if (this.party) fl.pm = this.party.toJSON();
    return fl;
  }

  hostSyncRemote() {
    const clients = this.net.clients();
    const ids = new Set(this.net.t ? this.net.t.peers.keys() : []);
    if (this.state === 'lobby' || this.state === 'setup') {
      let changed = false;
      for (let i = this.slots.length - 1; i >= 0; i--) {
        const p = this.slots[i];
        if (p.remote && !ids.has(p.peer)) { this.slots.splice(i, 1); changed = true; this.ui.toast(`${p.name} hat den Raum verlassen`); this.audio.sfx('leave'); }
      }
      const full = [];
      for (const c of clients) {
        let p = this.slots.find((q) => q.peer === c.id);
        if (!p) {
          if (this.state !== 'lobby' || this.slots.length >= 4) { full.push(c.id); continue; }
          p = { name: this.uniqueName(c.me.n, null), color: c.me.c, hat: c.me.h, face: c.me.f, device: 'remote', remote: true, peer: c.id, ready: false, cursor: 0 };
          this.slots.push(p);
          changed = true;
          this.audio.sfx('join');
          this.ui.toast(`🌐 ${p.name} ist dabei!`);
        }
        const used = new Set(this.slots.filter((q) => q !== p).map((q) => q.color));
        const color = !used.has(c.me.c) ? c.me.c : !used.has(p.color) ? p.color : COLORS.find((x) => !used.has(x.id)).id;
        const ready = this.state === 'lobby' && c.me.r;
        const name = this.uniqueName(c.me.n, p);
        if (p.name !== name || p.hat !== c.me.h || p.face !== c.me.f || p.color !== color || p.ready !== ready) {
          const i = this.slots.indexOf(p);
          if (ready && !p.ready) { this.hub.cheer(i, 1.4); this.audio.sfx('ready'); }
          Object.assign(p, { name, hat: c.me.h, face: c.me.f, color, ready });
          changed = true;
        }
      }
      if (full.join() !== this.netFull.join()) { this.netFull = full; this.netDirty = true; }
      if (changed && this.state === 'lobby') {
        this.slots.forEach((q, j) => this.applyLook(j));
        this.hubSlots();
        this.lobbyChanged();
        if (this.slots.length && this.slots.every((q) => q.ready)) this.later(this.fast ? 0.1 : 0.9, () => { if (this.state === 'lobby' && this.slots.length && this.slots.every((q) => q.ready)) this.lobbyContinue(); });
      } else if (changed) this.netDirty = true;
      return;
    }
    if (!this.players) return;
    for (const p of this.players) {
      if (!p.peer || p.bot || ids.has(p.peer)) continue;
      p.bot = true;
      p.skill = 0.5;
      const rp = this.runner?.opts.players[p.idx];
      if (rp) { rp.bot = true; rp.skill = 0.5; if (this.runner.phase === 'intro') this.runner.markReady(p.idx); }
      this.ui.toast(`${p.name} ist weg – ein Bot spielt weiter.`, 3500);
      this.netDirty = true;
    }
  }

  // two players with the same name get a number (only the host renames, for everyone)
  uniqueName(name, p) {
    const others = new Set(this.slots.filter((q) => q !== p).map((q) => q.name));
    if (!others.has(name)) return name;
    // default names just take the next free number ("Spieler 2"), custom ones get a suffix ("Anna 2")
    if (/^Spieler \d$/.test(name)) for (let k = 1; k < 10; k++) { const n = `Spieler ${k}`; if (!others.has(n)) return n; }
    for (let k = 2; k < 10; k++) { const n = `${name.slice(0, 10)} ${k}`; if (!others.has(n)) return n; }
    return name;
  }

  // client ------------------------------------------------------------------------------------
  clientPlayers(fl) {
    const myId = this.net.myId;
    return fl.pl.map((p, idx) => ({
      idx, name: p.name, color: p.color, hat: p.hat, face: p.face, bot: p.bot, skill: 0.5, ready: p.ready,
      peer: p.peer, local: !!myId && p.peer === myId, device: p.peer === myId ? this.netDev : null,
    }));
  }

  clientParty(fl, players) {
    const pm = fl.pm || { mode: 'cup', rounds: 1, round: 0, points: [], wins: [], games: [], hist: [] };
    const party = new Party({ players, mode: pm.mode, rounds: pm.rounds, games: pm.games.length ? pm.games : this.available });
    party.round = pm.round;
    party.points = players.map((p, i) => pm.points[i] || 0);
    party.wins = players.map((p, i) => pm.wins[i] || 0);
    party.history = pm.hist.map((id) => ({ id, places: [], gains: [] }));
    return party;
  }

  clientWait(title, text) {
    this.setState('netwait');
    this.hub.setMode('lobby');
    this.tags(false);
    this.music('menu');
    this.ui.show(S.waitScreen(this, title, text));
  }

  clientFollow() {
    const fl = this.net?.flow;
    if (!fl || this.netBusy) return;
    if (fl.st === 'closed') { this.netLost('closed'); return; }
    const round = fl.pm?.round ?? 0;
    const key = fl.st === 'roulette' ? `r:${fl.gid}:${round}` : fl.st === 'game' ? `g:${fl.gk}` : fl.st === 'standings' || fl.st === 'podium' ? `${fl.st}:${round}` : fl.st;
    const myId = this.net.myId;
    if (fl.st === 'lobby') {
      if (fl.ep === this.clientEp && this.state === 'netlobby') return;
      this.clientEp = fl.ep;
      this.players = this.clientPlayers(fl);
      this.players.forEach((p, i) => { if (!p.local) this.applyLook(i, p); else this.applyLook(i, { color: this.netMe.color, hat: this.netMe.hat, face: this.netMe.face }); });
      // the host may have changed our colour (taken by someone else)
      const mine = fl.pl.find((p) => p.peer === myId);
      if (mine && mine.color !== this.netMe.color && fl.pl.some((p) => p.peer !== myId && p.color === this.netMe.color)) { this.netMe.color = mine.color; this.net.setMe(this.netMe); }
      // ... or our name (two players called "Spieler 1"); not right after a rename of our own, the flow may still be older
      if (mine && mine.name && mine.name !== this.netMe.name && performance.now() - (this.netRenamedAt || 0) > 2500) this.netMe.name = mine.name;
      if (key !== this.clientKey || this.state !== 'netlobby') {
        this.clientKey = key;
        if (this.runner) { this.disposeRunner(); this.returnToHub(); }
        this.party = null;
        this.setState('netlobby');
        this.hub.setMode('lobby');
        this.tags(false);
        this.music('menu');
        this.lobbyScr = S.netLobbyScreen(this);
        this.ui.show(this.lobbyScr);
      } else this.lobbyScr?.render();
      this.hubSlots();
      return;
    }
    if (key === this.clientKey) {
      if (fl.pz !== this.clientPz) { this.clientPz = fl.pz; if (fl.pz && this.state === 'game') this.ui.toast('⏸ Der Host hat das Spiel pausiert', 3500); }
      return;
    }
    this.clientKey = key;
    if (this.netMe?.ready) { this.netMe.ready = false; this.net.setMe(this.netMe); }
    this.players = this.clientPlayers(fl);
    this.party = this.clientParty(fl, this.players);
    if (this.runner && fl.st !== 'game') { this.disposeRunner(); this.returnToHub(); }
    if (!this.runner) { this.players.forEach((p, i) => this.applyLook(i, p)); this.hubSlots(); }
    switch (fl.st) {
      case 'setup': this.clientWait('Gleich geht\'s los!', 'Der Host stellt das Turnier ein …'); break;
      case 'pick': this.clientWait('Was spielen wir?', 'Der Host wählt das nächste Spiel …'); break;
      case 'roulette': if (fl.gid) this.goRoulette(fl.gid, fl.rt); break;
      case 'game': if (fl.gid) this.clientPlayGame(fl.gid, fl.gk); break;
      case 'standings': this.lastGains = fl.gains; this.goStandings(); break;
      case 'podium': this.goPodium(); break;
      default: break;
    }
  }

  async clientPlayGame(id, gk) {
    if (this.runner) { this.disposeRunner(); this.returnToHub(); }
    this.setState('loading');
    const flow = this.flow;
    this.gameId = id;
    this.gameKey = gk;
    this.ui.show(null);
    this.tags(false);
    this.ui.loading({ id });
    let runner = null;
    try {
      const mod = await this.loadGame(id);
      if (flow !== this.flow) return;
      for (const c of this.chars) c.removeFrom();
      const players = this.players.map((p) => ({ ...p }));
      const chars = players.map((p, i) => this.chars[i]);
      const delay = this.net.kind === 'claude' ? 0.16 : 0.1;
      runner = new GameRunner(this, mod.default, { players, chars, seed: gk, isHost: false, fast: false, link: this.net.clientLink(gk), interpDelay: delay });
      this.runner = runner;
      this.curSong = null;
      await runner.load();
      if (flow !== this.flow) { if (this.runner === runner) this.disposeRunner(); else { try { runner.dispose(); } catch (e) { /* ignore */ } } return; }
      runner.onDone = () => this.onGameDone();
      this.ui.hideLoading();
      this.setState('game');
      this.gameErrors = 0;
      this.pauseBtn.style.display = '';
      runner.start();
    } catch (e) {
      console.error('[game] client failed to start', id, e);
      this.ui.hideLoading();
      if (this.runner === runner) this.disposeRunner();
      this.returnToHub();
      this.clientWait('Ups!', 'Dieses Spiel konnte hier nicht geladen werden – wir warten auf die nächste Runde.');
    }
  }

  netSaveMe() {
    const me = this.netMe, prof = this.settings.data.profiles[0];
    Object.assign(prof, { name: me.name, color: me.color, hat: me.hat, face: me.face });
    this.settings.save();
    this.net?.setMe(me);
  }

  netMyIndex() { const id = this.net?.myId; return this.net?.flow?.pl.findIndex((p) => p.peer === id) ?? -1; }

  netCycle(key, dir) {
    const me = this.netMe;
    if (!me || me.ready) return;
    const fl = this.net?.flow, myId = this.net?.myId;
    if (key === 'color') {
      const used = new Set((fl?.pl || []).filter((p) => p.peer !== myId).map((p) => p.color));
      let k = COLORS.findIndex((c) => c.id === me.color);
      for (let n = 0; n < COLORS.length; n++) { k = (k + dir + COLORS.length) % COLORS.length; if (!used.has(COLORS[k].id)) break; }
      me.color = COLORS[k].id;
    } else {
      const list = key === 'hat' ? HATS : FACES;
      const k = list.findIndex((x) => x.id === me[key]);
      me[key] = list[(k + dir + list.length) % list.length].id;
    }
    this.netSaveMe();
    const i = this.netMyIndex();
    if (i >= 0) {
      this.applyLook(i, me);
      this.hub.cheer(i, 0.5);
      const pos = this.chars[i].root.position;
      this.engine.fx.sparkle(pos.x, pos.y + 1.2, pos.z, colorHex(me.color), 10);
    }
    this.audio.sfx('pop', { vol: 0.55, pitch: dir > 0 ? 1.1 : 0.92 });
    this.lobbyScr?.render();
  }

  netToggleReady() {
    const me = this.netMe;
    if (!me) return;
    me.ready = !me.ready;
    this.net?.setMe(me);
    this.audio.sfx(me.ready ? 'ready' : 'back');
    const i = this.netMyIndex();
    if (me.ready && i >= 0) this.hub.cheer(i, 1.4);
    this.lobbyScr?.render();
  }

  netRename() {
    const me = this.netMe;
    if (!me) return;
    this.ui.showModal(S.nameModal(this, me.name, (v) => { me.name = v; this.netRenamedAt = performance.now(); this.netSaveMe(); this.lobbyScr?.render(); }));
  }

  netLobbyMenu(action) {
    const me = this.netMe;
    if (!me) return true;
    if (action === 'confirm' || action === 'start') { this.netToggleReady(); return true; }
    if (action === 'back') { if (me.ready) this.netToggleReady(); else this.goTitle(); return true; }
    if (me.ready) return true;
    if (action === 'up' || action === 'down') { me.cursor = (me.cursor + (action === 'down' ? 1 : 2)) % 3; this.audio.sfx('hover', { vol: 0.4 }); this.lobbyScr?.render(); return true; }
    if (action === 'left' || action === 'right') { this.netCycle(['color', 'hat', 'face'][me.cursor], action === 'right' ? 1 : -1); return true; }
    return true;
  }

  // ------------------------------------------------------------------------------------------- pause
  togglePause() { if (this.paused) this.resume(); else this.pause(); }

  pause() {
    if (this.net?.isClient) {
      if (this.state === 'game' && !this.ui.modal) this.ui.showModal(S.confirmModal(this, 'Online-Party verlassen?', 'Ein Bot spielt dann für dich weiter.', 'Verlassen', () => this.goTitle()));
      return;
    }
    if (this.state !== 'game' || !this.runner || this.paused) return;
    this.netDirty = true;
    if (this.runner.phase === 'results' || this.runner.done) return;
    this.paused = true;
    this.input.touch.setEnabled(false);
    this.audio.duck(0.55, 0.2);
    this.audio.sfx('click');
    this.ui.showModal(S.pauseModal(this));
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.netDirty = true;
    this.ui.closeModal();
    if (this.touchWanted) this.input.touch.setEnabled(true);
    this.audio.sfx('click');
  }

  skipGame() {
    this.paused = false;
    this.ui.closeModal();
    this.disposeRunner();
    this.returnToHub();
    if (this.party?.round > 0) this.goStandings();
    else this.nextRound();
  }

  // ------------------------------------------------------------------------------------------- input routing
  onMenu(action, dev) {
    if (this.state === 'game') {
      if (this.ui.modal) { this.ui.onMenu(action, dev); return; }
      if ((action === 'back' && dev?.startsWith('kb')) || action === 'start') this.togglePause();
      return;
    }
    if (this.state === 'loading') return;
    this.ui.menuDev = dev;
    try { this.ui.onMenu(action, dev); } finally { this.ui.menuDev = null; }
  }

  onAny(kind, dev) {
    if (this.state === 'lobby') this.lobbyAny(kind, dev);
    else if (kind === 'gamepad') this.ui.toast(`🎮 Controller ${+dev.slice(3) + 1} verbunden`);
  }

  // ------------------------------------------------------------------------------------------- frame
  update(dt, realDt) {
    this.input.update(realDt);
    if (this.net) { try { this.net.update(); } catch (e) { console.error('[net]', e); } }
    if (this.state === 'game') {
      if (this.runner && !this.paused) {
        try { this.runner.update(dt * this.speed, realDt * this.speed); this.gameErrors = 0; } catch (e) {
          console.error('[game] update failed', e);
          if (++this.gameErrors > 20) { this.ui.toast('Ups – in diesem Spiel ist ein Fehler aufgetreten.'); this.skipGame(); }
        }
      }
    } else if (this.state !== 'loading') {
      this.hub.update(dt);
      if (this.snapCam) { this.snapCam = false; this.engine.rig.update(0, true); }
    }
    for (let i = 0; i < this.timers.length; i++) {
      const tm = this.timers[i];
      tm.t -= realDt;
      if (tm.t <= 0) {
        this.timers.splice(i--, 1);
        if (tm.flow === this.flow) tm.fn();
        if (tm.flow !== this.flow) break;
      }
    }
    if (this.netDirty) {
      this.netDirty = false;
      if (this.net?.isHost) { try { this.net.setFlow(this.buildFlow()); } catch (e) { console.error('[net] flow', e); } }
    }
    if (this.fadeT < 1) {
      this.fadeT = Math.min(1, this.fadeT + realDt / 0.45);
      this.engine.post.params.fade = 1 - this.fadeT * this.fadeT;
    }
    this.ui.update(realDt);
  }
}
