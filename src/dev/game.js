// Dev harness: runs a single minigame with bots (and optional keyboard players) without the menus.
//   index.html?dev=game&id=sumo                 4 bots
//   &n=3            number of players (2..4)
//   &humans=1       first player(s) controlled by keyboard (kbL, then kbR)
//   &skill=0.55     bot skill (0..1)            &seed=123   fixed seed
//   &fast=1         skip intro, short countdown/results
//   &speed=3        run simulation faster (for automated tests)
//   &netsim=1       run a host + a client copy (snapshots go through the network codec with latency);
//                   only the client is rendered => verifies the game works for remote players
//   &loop=1         start the next round with a new seed when finished (soak test)
//   &lag=80         simulated one-way latency in ms for netsim (default 70)
import { COLORS, HATS, FACES, BOT_NAMES } from '../config.js';
import { Character } from '../game/character.js';
import { GameRunner } from '../game/runner.js';
import { InputManager, deviceHints } from '../input/input.js';
import { roundTrip } from '../net/codec.js';

const T = (window.__test = { phase: 'loading', t: 0, places: null, done: false, rounds: 0, errors: [], sfx: {}, feed: [], snapBytes: 0, maxSnapBytes: 0 });
window.addEventListener('error', (e) => T.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => T.errors.push('rejection: ' + (e.reason?.stack || e.reason)));
const origErr = console.error.bind(console);
console.error = (...a) => { T.errors.push(a.map((x) => (x?.stack || String(x))).join(' ')); origErr(...a); };

// ---------- tiny dev UI (the real one lives in src/ui) -----------------------------------------
function makeDevUI(root) {
  root.innerHTML = `<div id="devhud" style="position:absolute;left:0;right:0;top:0;display:flex;gap:10px;justify-content:center;padding:10px;font:600 16px Fredoka,system-ui;pointer-events:none"></div>
  <div id="devtimer" style="position:absolute;right:16px;top:10px;font:700 28px Fredoka,system-ui;color:#fff;text-shadow:0 2px 0 #000a"></div>
  <div id="devinfo" style="position:absolute;left:50%;top:58px;transform:translateX(-50%);font:600 18px Fredoka,system-ui;color:#fff;text-shadow:0 2px 0 #000a"></div>
  <div id="devbanner" style="position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font:700 64px Fredoka,system-ui;color:#ffc83a;text-shadow:0 4px 0 #a3185c;pointer-events:none"></div>
  <div id="devfeed" style="position:absolute;left:16px;bottom:16px;display:grid;gap:4px;font:600 15px Fredoka,system-ui;color:#fff;text-shadow:0 2px 0 #000a"></div>
  <div id="devfloat" style="position:absolute;inset:0;pointer-events:none"></div>`;
  const $ = (id) => root.querySelector('#' + id);
  const colorOf = (c) => COLORS.find((x) => x.id === c)?.hex || c || '#fff';
  let bannerTimer = 0;
  const floats = [];
  const ui = {
    onIntroTap: null,
    showIntro(meta) { $('devbanner').textContent = meta.title; },
    setIntroReady() {},
    hideIntro() { $('devbanner').textContent = ''; },
    countdownText(t) { $('devbanner').textContent = t; clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { $('devbanner').textContent = ''; }, 700); },
    banner(t) { $('devbanner').textContent = t; clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { $('devbanner').textContent = ''; }, 2200); },
    feed(text, color) { T.feed.push(text); const d = document.createElement('div'); d.textContent = text; d.style.color = colorOf(color); $('devfeed').appendChild(d); setTimeout(() => d.remove(), 3500); },
    floatText(x, y, z, text, color) { const d = document.createElement('div'); d.textContent = text; Object.assign(d.style, { position: 'absolute', font: '700 22px Fredoka,system-ui', color: colorOf(color), textShadow: '0 2px 0 #000a', transform: 'translate(-50%,-50%)' }); $('devfloat').appendChild(d); floats.push({ d, x, y, z, t: 0 }); },
    tick(dt, engine) {
      for (let i = floats.length - 1; i >= 0; i--) {
        const f = floats[i]; f.t += dt;
        const s = engine.toScreen({ x: f.x, y: f.y + f.t * 1.2, z: f.z });
        f.d.style.left = s.x + 'px'; f.d.style.top = s.y + 'px'; f.d.style.opacity = String(Math.max(0, 1 - f.t / 1.2));
        if (f.t > 1.2) { f.d.remove(); floats.splice(i, 1); }
      }
    },
    hud: {
      players: null,
      show(players) { this.players = players; $('devhud').innerHTML = players.map((p) => `<div data-i="${p.idx}" style="background:${colorOf(p.color)};color:#1b1446;border-radius:12px;padding:4px 12px;min-width:90px;text-align:center"><span class="n">${p.name}</span> <b class="s"></b></div>`).join(''); },
      update(h) {
        if (!this.players) return;
        $('devtimer').textContent = h.timer !== undefined ? Math.ceil(h.timer) : '';
        $('devinfo').textContent = h.info || '';
        const els = $('devhud').children;
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          el.querySelector('.s').textContent = h.scores ? h.scores[i] ?? '' : '';
          el.style.opacity = h.status && h.status[i] === 'out' ? 0.35 : 1;
        }
      },
      hide() { this.players = null; $('devhud').innerHTML = ''; $('devtimer').textContent = ''; $('devinfo').textContent = ''; },
    },
  };
  return ui;
}

function stubAudio() {
  return {
    prepareSong() {}, playSong() {}, songIntensity() {}, stopSong() {},
    sfx(name) { T.sfx[name] = (T.sfx[name] || 0) + 1; },
    loop(name) { T.sfx[name + '(loop)'] = (T.sfx[name + '(loop)'] || 0) + 1; return { set() {}, stop() {} }; },
  };
}

// latency-simulating loopback link pair
function makeLinkPair(lagMs) {
  const q = [];
  const mk = () => ({ snaps: [], inputs: {}, onReady: null, peer: null,
    sendSnapshot(d) { const data = roundTrip(d); const bytes = JSON.stringify(data).length; T.snapBytes = bytes; T.maxSnapBytes = Math.max(T.maxSnapBytes, bytes); q.push({ at: performance.now() + lagMs + Math.random() * 20, fn: () => this.peer.snaps.push({ time: performance.now() / 1000, data }) }); },
    takeSnapshots() { const s = this.snaps; this.snaps = []; return s; },
    sendInput(pi, pad) { const c = { ...pad }; q.push({ at: performance.now() + lagMs, fn: () => { this.peer.inputs[pi] = c; } }); },
    remoteInputs() { return this.inputs; },
    sendReady(pi) { q.push({ at: performance.now() + lagMs, fn: () => this.peer.onReady?.(pi) }); },
  });
  const a = mk(), b = mk(); a.peer = b; b.peer = a;
  const pump = () => { const now = performance.now(); for (let i = 0; i < q.length;) { if (q[i].at <= now) { q[i].fn(); q.splice(i, 1); } else i++; } };
  return { host: a, client: b, pump };
}

export async function run(engine, params) {
  const id = params.get('id') || 'sumo';
  const n = Math.max(1, Math.min(4, +(params.get('n') || 4)));
  const humans = +(params.get('humans') || 0);
  const skill = +(params.get('skill') || 0.55);
  const fast = params.get('fast') === '1';
  const speed = +(params.get('speed') || 1);
  const netsim = params.get('netsim') === '1';
  const loop = params.get('loop') === '1';
  const lag = +(params.get('lag') || 70);
  let seed = params.get('seed') ? +params.get('seed') : (Math.random() * 1e9) | 0;

  const input = new InputManager(document.getElementById('touch'));
  if (humans >= 2) input.kbRActive = true;
  const ui = makeDevUI(document.getElementById('ui'));
  let audio = stubAudio();
  if (params.get('audio') === '1') {
    try { const mod = await import('../audio/audio.js'); audio = new mod.AudioEngine(); await audio.init?.(); window.addEventListener('pointerdown', () => audio.unlock?.(), { once: true }); } catch (e) { console.warn('audio module not available', e.message); }
  }
  const mod = await import(`../minigames/${id}.js`);
  const Game = mod.default;

  const makePlayers = () => Array.from({ length: n }, (_, i) => ({
    idx: i, name: i < humans ? `Spieler ${i + 1}` : BOT_NAMES[i], color: COLORS[i].id, hat: HATS[(i * 4 + 1) % HATS.length].id, face: FACES[i % FACES.length].id,
    bot: i >= humans, skill, device: i < humans ? (i === 0 ? 'kbL' : 'kbR') : null, local: true,
  }));
  const makeChars = (players) => players.map((p) => new Character({ color: p.color, hat: p.hat, face: p.face, name: p.name }));
  const charsA = makeChars(makePlayers());
  const charsB = netsim ? makeChars(makePlayers()) : null;

  const nullFn = () => {};
  const nullObj = new Proxy({}, { get: (t, k) => (k in t ? t[k] : nullFn), set: (t, k, v) => { t[k] = v; return true; } });

  const baseApp = (eng, au) => ({
    engine: eng, ui, audio: au, input,
    localHintsFor: () => [],
    showTouchControls: nullFn, hideTouchControls: nullFn, onGameResults: nullFn,
  });

  let runners = [];
  async function startRound() {
    T.phase = 'loading'; T.done = false; T.places = null;
    const players = makePlayers();
    if (!netsim) {
      const app = baseApp(engine, audio);
      const r = new GameRunner(app, Game, { players, chars: charsA, seed, isHost: true, fast });
      r.maxSteps = Math.ceil(6 * speed);
      await r.load();
      r.onDone = (places) => finish(places);
      r.start();
      runners = [r]; window.__runners = runners;
    } else {
      const link = makeLinkPair(lag);
      // host: invisible (no fx/camera/scene switching), client: rendered
      const hostEngine = new Proxy(engine, { get(t, k) { if (k === 'fx' || k === 'rig') return nullObj; if (k === 'setScene') return nullFn; const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
      const hostApp = baseApp(hostEngine, null);
      hostApp.ui = { ...ui, hud: { show: nullFn, update: nullFn, hide: nullFn }, feed: nullFn, floatText: nullFn, banner: nullFn, countdownText: nullFn, showIntro: nullFn, hideIntro: nullFn, setIntroReady: nullFn };
      const host = new GameRunner(hostApp, Game, { players, chars: charsA, seed, isHost: true, fast, link: link.host });
      host.maxSteps = Math.ceil(6 * speed);
      const clientPlayers = players.map((p) => ({ ...p, local: false }));
      const client = new GameRunner(baseApp(engine, audio), Game, { players: clientPlayers, chars: charsB, seed, isHost: false, fast, link: link.client });
      await host.load();
      await client.load();
      host.onDone = () => {};
      client.onDone = (places) => finish(places);
      host.start(); client.start();
      runners = [host, client];
      runners.pump = link.pump;
    }
  }
  async function finish(places) {
    T.places = places; T.done = true; T.rounds++;
    console.log('[test] results', JSON.stringify(places), 'sfx', JSON.stringify(T.sfx));
    if (loop) {
      for (const r of runners) r.dispose();
      runners = [];
      seed = (seed * 1103515245 + 12345) % 2147483647;
      await startRound();
    } else {
      runners.forEach((r) => { r.done = true; });
    }
  }

  engine.onFrame = (dt, realDt) => {
    input.update(realDt);
    runners.pump?.();
    for (const r of runners) {
      if (r.done && !loop) { r.game.time += dt; r.game.render(dt); continue; }
      r.update(dt * speed, realDt * speed);
    }
    const main = runners[runners.length - 1];
    if (main) { T.phase = main.phase; T.t = main.game.state?.t || 0; T.hud = main.game.hud?.(); }
    ui.tick(realDt, engine);
  };
  await startRound();
}
