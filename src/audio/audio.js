// AudioEngine: procedural music + SFX for Chaos Cup (Web Audio, no audio files, no network).
// Heavy synthesis runs in a module worker (src/audio/worker.js); if workers are unavailable it
// falls back to time-sliced rendering on the main thread (never blocks a frame for long).
import { SFX, LOOP_NAMES, buildSfx } from './sfx.js';

export const SONG_IDS = ['menu', 'sumo', 'bodenlos', 'farbschlacht', 'juwelen', 'bombe', 'laser', 'turmbau', 'schnellzieher', 'kart', 'lava', 'podium'];
const SONG_SET = new Set(SONG_IDS);
const PRIORITY_SFX = ['click', 'hover', 'back', 'join', 'leave', 'ready', 'count', 'go', 'whistle', 'jump', 'land', 'step', 'bump', 'dash',
  'pop', 'tick', 'point', 'swoosh', 'roulette', 'win', 'lose', 'error', 'boing', 'whoosh', 'splash', 'fallout'];
const MAX_VOICES = 28;
const MAX_SONGS = 3;          // decoded songs kept in memory (menu is pinned)
const MUSIC_BASE = 0.75, SFX_BASE = 1.0;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : +v || 0);
const nowMs = () => performance.now();

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.sr = 44100;
    this._unlocked = false;
    this.vol = { master: 1, music: 0.8, sfx: 0.9 };
    this.songs = new Map();       // id -> { main, intense, stats, used }
    this.songJobs = new Map();    // id -> { promise, resolve }
    this.cur = null;              // playing song
    this.wantSong = null; this.wantIntro = false; this.wantFade = 0.8;
    this.intensity = 0;
    this.sfxBufs = new Map();     // name -> AudioBuffer[]
    this.loopBufs = new Map();    // name -> AudioBuffer
    this.voices = [];
    this.lastPlay = new Map();
    this.loops = new Set();
    this.warned = new Set();
    this.worker = null; this._workerOk = null;
    this._mainQ = Promise.resolve();
    this._initPromise = null;
    this.report = { songs: {}, worker: null, errors: [] };
    this.counts = { sfx: 0, loops: 0, songs: 0 };
    if (typeof window !== 'undefined') window.__audioEngine = this;   // debug hook
  }

  // ------------------------------------------------------------------------------------------
  init() {
    if (!this._initPromise) this._initPromise = this._init().catch((e) => { this.report.errors.push(String(e)); console.warn('[audio] init failed', e); });
    return this._initPromise;
  }

  async _init() {
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) { console.warn('[audio] Web Audio not available'); return; }
    try { this.ctx = new AC({ latencyHint: 'interactive' }); } catch { this.ctx = new AC(); }
    const ctx = this.ctx;
    this.sr = Math.min(48000, ctx.sampleRate || 44100);

    // ---- graph: music -> introFilter -> duck -> musicGain -> master -> comp -> limiter -> out
    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 2.5; comp.attack.value = 0.006; comp.release.value = 0.2;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -2.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.1;
    this.master.connect(comp); comp.connect(lim); lim.connect(ctx.destination);
    this.musicG = ctx.createGain(); this.musicG.connect(this.master);
    this.duckG = ctx.createGain(); this.duckG.connect(this.musicG);
    this.introF = ctx.createBiquadFilter(); this.introF.type = 'lowpass'; this.introF.frequency.value = 20000; this.introF.Q.value = 0.6;
    this.introF.connect(this.duckG);
    this.musicIn = this.introF;
    this.sfxG = ctx.createGain(); this.sfxG.connect(this.master);
    this._applyVolumes(true);

    // ---- unlock / interruption / visibility handling
    const gesture = () => { if (this.ctx && this.ctx.state !== 'running' && !document.hidden) this.unlock(); };
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'mousedown', 'keydown', 'click']) window.addEventListener(ev, gesture, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) { if (this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }
      else if (this._unlocked) this.ctx.resume().catch(() => {});
    });
    window.addEventListener('pageshow', () => { if (this._unlocked && !document.hidden) this.ctx?.resume().catch(() => {}); });
    ctx.onstatechange = () => { if (ctx.state === 'running') this._unlocked = true; };
    if (ctx.state === 'running') this._unlocked = true;

    this._startWorker();
  }

  unlock() {
    const ctx = this.ctx;
    if (!ctx) { this.init(); return; }
    try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch { /* ignore */ }
    if (ctx.state !== 'running') ctx.resume().then(() => { if (ctx.state === 'running') this._unlocked = true; }).catch(() => {});
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate), s = ctx.createBufferSource();
      s.buffer = b; s.connect(ctx.destination); s.start(0);
    } catch { /* ignore */ }
    if (ctx.state === 'running') this._unlocked = true;
  }

  get unlocked() { return this._unlocked; }

  setVolumes({ master, music, sfx } = {}) {
    if (master != null) this.vol.master = clamp01(master);
    if (music != null) this.vol.music = clamp01(music);
    if (sfx != null) this.vol.sfx = clamp01(sfx);
    this._applyVolumes();
  }

  _applyVolumes(immediate = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, c = (v) => v * v;
    const set = (p, v) => { if (immediate) p.value = v; else p.setTargetAtTime(v, t, 0.03); };
    set(this.master.gain, c(this.vol.master));
    set(this.musicG.gain, c(this.vol.music) * MUSIC_BASE);
    set(this.sfxG.gain, c(this.vol.sfx) * SFX_BASE);
  }

  // ------------------------------------------------------------------------------------------
  // worker / rendering
  _startWorker() {
    let w;
    try { w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); }
    catch (e) { this._workerFailed('construct: ' + e.message); return; }
    this.worker = w;
    w.onmessage = (e) => this._onWorker(e.data);
    w.onerror = (e) => { e.preventDefault?.(); this._workerFailed('error: ' + (e.message || 'load failed')); };
    w.onmessageerror = () => this._workerFailed('messageerror');
    w.postMessage({ cmd: 'ping' });
    this._pingTimer = setTimeout(() => { if (this._workerOk !== true) this._workerFailed('timeout'); }, 5000);
    const names = [...PRIORITY_SFX, ...Object.keys(SFX).filter((n) => !PRIORITY_SFX.includes(n))];
    names.push('drumroll@loop');
    w.postMessage({ cmd: 'sfx', names, sr: this.sr });
  }

  _workerFailed(why) {
    if (this._workerOk === false) return;
    this._workerOk = false;
    this.report.worker = 'failed: ' + why;
    clearTimeout(this._pingTimer);
    try { this.worker?.terminate(); } catch { /* ignore */ }
    this.worker = null;
    // re-dispatch pending songs on the main thread; SFX are built lazily/idle there
    for (const id of this.songJobs.keys()) if (!this.songs.has(id)) this._renderSongMain(id);
    this._idleSfx();
  }

  _onWorker(m) {
    if (!m) return;
    if (m.cmd === 'pong') { this._workerOk = true; this.report.worker = 'ok'; clearTimeout(this._pingTimer); return; }
    if (m.cmd === 'sfx') { this._storeSfx(m.name, m.vars); return; }
    if (m.cmd === 'song') { this._onSongData(m.id, m); return; }
    if (m.cmd === 'error') {
      this.report.errors.push(m.msg);
      console.warn('[audio] worker error', m.id || m.name || '', m.msg);
      if (m.id && this.songJobs.has(m.id) && !this.songs.has(m.id)) this._renderSongMain(m.id);
    }
  }

  _buf(L, R) {
    const ctx = this.ctx, b = ctx.createBuffer(R ? 2 : 1, L.length, this.sr);
    if (b.copyToChannel) { b.copyToChannel(L, 0); if (R) b.copyToChannel(R, 1); }
    else { b.getChannelData(0).set(L); if (R) b.getChannelData(1).set(R); }
    return b;
  }

  _storeSfx(full, vars) {
    if (!this.ctx || !vars) return;
    const [name, mode] = full.split('@');
    const bufs = vars.map(([L, R]) => this._buf(L, R));
    if (mode === 'loop') this.loopBufs.set(name, bufs[0]);
    else { this.sfxBufs.set(name, bufs); if (SFX[name]?.loop && !SFX[name].loopFn) this.loopBufs.set(name, bufs[0]); }
  }

  _ensureSfx(name) {
    let b = this.sfxBufs.get(name);
    if (!b) { const t = nowMs(); this._storeSfx(name, buildSfx(name, this.sr)); b = this.sfxBufs.get(name); this.report.syncSfx = (this.report.syncSfx || 0) + (nowMs() - t); }
    return b;
  }

  _ensureLoop(name) {
    let b = this.loopBufs.get(name);
    if (!b) {
      const spec = SFX[name];
      if (!spec) return null;
      if (spec.loopFn) this._storeSfx(name + '@loop', buildSfx(name, this.sr, true));
      else this._ensureSfx(name);
      b = this.loopBufs.get(name);
    }
    return b;
  }

  // main-thread fallback: build the SFX in small idle slices
  _idleSfx() {
    const names = [...PRIORITY_SFX, ...Object.keys(SFX)].filter((n, i, a) => a.indexOf(n) === i);
    let i = 0;
    const step = () => {
      if (!this.ctx) return;
      const t = nowMs();
      while (i < names.length && nowMs() - t < 6) { const n = names[i++]; if (!this.sfxBufs.has(n)) this._storeSfx(n, buildSfx(n, this.sr)); }
      if (i < names.length) setTimeout(step, 30);
    };
    setTimeout(step, 50);
  }

  prepareSong(id) {
    if (!SONG_SET.has(id)) { this._warn('song:' + id, 'unknown song ' + id); return Promise.resolve(false); }
    const have = this.songs.get(id);
    if (have) { have.used = nowMs(); return Promise.resolve(true); }
    const job = this.songJobs.get(id);
    if (job) return job.promise;
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    this.songJobs.set(id, { promise, resolve, t0: nowMs() });
    this.init().then(() => {
      if (!this.ctx) { resolve(false); this.songJobs.delete(id); return; }
      if (this.worker && this._workerOk !== false) this.worker.postMessage({ cmd: 'song', id, sr: this.sr });
      else this._renderSongMain(id);
    });
    return promise;
  }

  _renderSongMain(id) {
    if (this._mainBusy?.has(id)) return;
    (this._mainBusy ||= new Set()).add(id);
    this._mainQ = this._mainQ.then(async () => {
      try {
        const [{ renderSong }, { SONGS }] = await Promise.all([import('./render.js'), import('./songs.js')]);
        const gen = renderSong(SONGS[id], this.sr, { budget: 5 });
        const res = await new Promise((resolve, reject) => {
          const step = () => {
            try {
              const t = nowMs(); let r;
              do { r = gen.next(); } while (!r.done && nowMs() - t < 5);
              if (r.done) resolve(r.value); else setTimeout(step, 4);
            } catch (e) { reject(e); }
          };
          step();
        });
        this._onSongData(id, { main: res.main, intense: res.intense, stats: res.stats, loopLen: res.loopLen });
      } catch (e) {
        this.report.errors.push(String(e && e.stack || e));
        console.warn('[audio] song render failed', id, e);
        const job = this.songJobs.get(id);
        if (job) { job.resolve(false); this.songJobs.delete(id); }
      } finally { this._mainBusy.delete(id); }
    });
  }

  _onSongData(id, m) {
    const job = this.songJobs.get(id);
    if (!this.ctx || this.songs.has(id)) { job?.resolve(true); this.songJobs.delete(id); return; }
    const s = {
      main: this._buf(m.main[0], m.main[1]),
      intense: m.intense ? this._buf(m.intense[0], m.intense[1]) : null,
      stats: m.stats, used: nowMs(),
    };
    this.songs.set(id, s);
    this.report.songs[id] = { ...m.stats, waitMs: job ? Math.round(nowMs() - job.t0) : 0 };
    this._evictSongs();
    if (job) { job.resolve(true); this.songJobs.delete(id); }
    if (this.wantSong === id && (!this.cur || this.cur.id !== id)) this._startSong(id, this.wantIntro, this.wantFade);
  }

  // keep at most MAX_SONGS decoded songs (menu pinned; the playing/wanted song is never evicted)
  _evictSongs() {
    const evictable = [...this.songs.entries()].filter(([id]) => id !== 'menu' && id !== this.cur?.id && id !== this.wantSong)
      .sort((a, b) => a[1].used - b[1].used);
    while (this.songs.size > MAX_SONGS && evictable.length) this.songs.delete(evictable.shift()[0]);
  }

  // ------------------------------------------------------------------------------------------
  // music
  playSong(id, { intro = false, fade = 0.8 } = {}) {
    if (!SONG_SET.has(id)) { this._warn('song:' + id, 'unknown song ' + id); return; }
    if (this.cur && this.cur.id === id) { this._setIntro(!!intro); this.wantSong = id; return; }
    this.wantSong = id; this.wantIntro = intro; this.wantFade = fade;
    this.intensity = 0;
    if (!this.ctx) { this.init().then(() => { if (this.wantSong === id) this.playSong(id, { intro: this.wantIntro, fade }); }); return; }
    if (this.songs.has(id)) this._startSong(id, intro, fade);
    else this.prepareSong(id);
  }

  _startSong(id, intro, fade) {
    const ctx = this.ctx, s = this.songs.get(id);
    if (!ctx || !s) return;
    const t = ctx.currentTime + 0.04;
    const old = this.cur;
    if (old) this._fadeOutSong(old, fade, t);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(1, t + Math.max(0.02, old ? fade : Math.min(fade, 0.25)));
    gain.connect(this.musicIn);
    const src = ctx.createBufferSource(); src.buffer = s.main; src.loop = true; src.connect(gain);
    let isrc = null, igain = null;
    if (s.intense) {
      igain = ctx.createGain(); igain.gain.value = this.intensity;
      isrc = ctx.createBufferSource(); isrc.buffer = s.intense; isrc.loop = true;
      isrc.connect(igain); igain.connect(gain);
    }
    src.start(t); isrc?.start(t);
    this.counts.songs++;
    this.cur = { id, src, isrc, gain, igain };
    s.used = nowMs();
    this._setIntro(intro, true);
  }

  _fadeOutSong(song, fade, t = this.ctx.currentTime) {
    const g = song.gain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + Math.max(0.02, fade));
    const end = t + Math.max(0.02, fade) + 0.05;
    try { song.src.stop(end); song.isrc?.stop(end); } catch { /* ignore */ }
    setTimeout(() => { try { song.gain.disconnect(); } catch { /* ignore */ } }, (end - this.ctx.currentTime) * 1000 + 200);
  }

  stopSong(fade = 0.8) {
    this.wantSong = null;
    if (!this.ctx || !this.cur) return;
    this._fadeOutSong(this.cur, fade);
    this.cur = null;
  }

  // intro = muffled (low-pass) preview while the game intro card shows; opens on songIntensity()
  _setIntro(on, immediate = false) {
    this.wantIntro = on;
    if (!this.ctx) return;
    const f = this.introF.frequency, t = this.ctx.currentTime;
    f.cancelScheduledValues(t);
    if (on) { if (immediate) f.setValueAtTime(850, t); else f.setTargetAtTime(850, t, 0.08); }
    else { f.setValueAtTime(Math.max(40, f.value), t); f.setTargetAtTime(20000, t, 0.22); }
  }

  songIntensity(level) {
    this.intensity = Math.max(0, Math.min(1, +level || 0));
    this._setIntro(false);
    const ig = this.cur?.igain;
    if (ig) { const t = this.ctx.currentTime; ig.gain.cancelScheduledValues(t); ig.gain.setValueAtTime(ig.gain.value, t); ig.gain.setTargetAtTime(this.intensity, t, 0.35); }
  }

  duck(amount = 0.5, seconds = 1) {
    if (!this.ctx) return;
    const g = this.duckG.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.setTargetAtTime(Math.max(0, 1 - amount), t, 0.04);
    g.setTargetAtTime(1, t + Math.max(0.05, seconds), 0.3);
  }

  // ------------------------------------------------------------------------------------------
  // sound effects
  sfx(name, { x = 0, vol = 1, pitch = 1, delay = 0 } = {}) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const spec = SFX[name];
    if (!spec) { this._warn('sfx:' + name, 'unknown sfx ' + name); return; }
    const t = ctx.currentTime + Math.max(0, delay || 0);
    const last = this.lastPlay.get(name);
    if (last !== undefined && t - last < (spec.gap ?? 0.03)) return;
    this.lastPlay.set(name, t);
    const bufs = this._ensureSfx(name);
    if (!bufs || !bufs.length) return;
    const buf = bufs[(Math.random() * bufs.length) | 0];
    // voice limiting
    const now = ctx.currentTime;
    this.voices = this.voices.filter((v) => v.end > now);
    const same = this.voices.filter((v) => v.name === name);
    if (same.length >= (spec.max ?? 6)) this._steal(same[0]);
    if (this.voices.length >= MAX_VOICES) this._steal(this.voices[0]);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const pv = spec.pv ?? 0.04;
    const rate = Math.max(0.25, Math.min(4, (pitch || 1) * (1 + (Math.random() * 2 - 1) * pv)));
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = Math.max(0, (vol ?? 1) * (spec.vol ?? 1));
    src.connect(g);
    const pan = Math.max(-1, Math.min(1, (x || 0) / 14)) * 0.6;
    if (pan !== 0 && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); p.connect(this.sfxG); }
    else g.connect(this.sfxG);
    src.start(t);
    this.counts.sfx++;
    this.voices.push({ src, g, name, end: t + buf.duration / rate + 0.05 });
  }

  _steal(v) {
    const t = this.ctx.currentTime;
    try { v.g.gain.cancelScheduledValues(t); v.g.gain.setTargetAtTime(0, t, 0.006); v.src.stop(t + 0.04); } catch { /* ignore */ }
    v.end = 0;
    this.voices = this.voices.filter((x) => x !== v);
  }

  loop(name, { vol = 1, pitch = 1 } = {}) {
    const ctx = this.ctx;
    const inert = { set() {}, stop() {} };
    if (!ctx) return inert;
    const spec = SFX[name];
    if (!spec || !LOOP_NAMES.includes(name)) { this._warn('loop:' + name, 'unknown loop ' + name); return inert; }
    const buf = this._ensureLoop(name);
    if (!buf) return inert;
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    src.playbackRate.value = Math.max(0.25, Math.min(4, pitch || 1));
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(g); g.connect(this.sfxG);
    const t = ctx.currentTime;
    src.start(t, Math.random() * buf.duration * 0.9);
    const base = spec.vol ?? 1;
    g.gain.setTargetAtTime(Math.max(0, vol) * base, t, 0.03);
    let stopped = false;
    const h = {
      set: ({ vol: v, pitch: p } = {}) => {
        if (stopped) return;
        const tt = ctx.currentTime;
        if (v != null) g.gain.setTargetAtTime(Math.max(0, v) * base, tt, 0.04);
        if (p != null) src.playbackRate.setTargetAtTime(Math.max(0.25, Math.min(4, p)), tt, 0.04);
      },
      stop: (fade = 0.15) => {
        if (stopped) return;
        stopped = true; this.loops.delete(h);
        const tt = ctx.currentTime;
        g.gain.cancelScheduledValues(tt);
        g.gain.setValueAtTime(g.gain.value, tt);
        g.gain.setTargetAtTime(0, tt, Math.max(0.005, fade / 3));
        try { src.stop(tt + Math.max(0.02, fade) + 0.1); } catch { /* ignore */ }
      },
    };
    this.loops.add(h);
    this.counts.loops++;
    return h;
  }

  // safety net for scene changes: stop every running loop
  stopLoops(fade = 0.2) { for (const h of [...this.loops]) h.stop(fade); }

  _warn(key, msg) { if (this.warned.has(key)) return; this.warned.add(key); console.warn('[audio] ' + msg); }
}
