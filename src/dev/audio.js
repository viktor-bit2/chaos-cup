// Dev page: index.html?dev=audio  – audition songs/SFX and build a full render report (window.__audioReport).
//   &report=1  render every song + SFX, analyse levels/NaN/silence/loop seams, exercise the API.
import { AudioEngine, SONG_IDS } from '../audio/audio.js';
import { SFX, LOOP_NAMES } from '../audio/sfx.js';

const db = (g) => (g > 1e-9 ? +(20 * Math.log10(g)).toFixed(1) : -180);

function analyse(buf, other = null) {
  let peak = 0, sum = 0, nan = 0, n = 0, seam = 0;
  const chs = [];
  for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  const och = other ? [0, 1].map((c) => other.getChannelData(Math.min(c, other.numberOfChannels - 1))) : null;
  chs.forEach((d, c) => {
    for (let i = 0; i < d.length; i++) {
      const x = d[i] + (och ? och[c][i] : 0);
      if (!(x === x)) { nan++; continue; }
      const a = x < 0 ? -x : x; if (a > peak) peak = a;
      sum += x * x; n++;
    }
    seam = Math.max(seam, Math.abs(d[0] - d[d.length - 1]));
  });
  const rms = Math.sqrt(sum / Math.max(1, n));
  return { sec: +buf.duration.toFixed(2), peakDb: db(peak), rmsDb: db(rms), nan, silent: rms < 1e-4, seam: +seam.toFixed(4) };
}

export async function run(engine, params) {
  try { engine.renderer?.domElement && (engine.renderer.domElement.style.visibility = 'hidden'); } catch { /* ignore */ }
  const audio = new AudioEngine();
  window.__audio = audio;
  await audio.init();
  const ui = document.getElementById('ui') || document.body;
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;inset:0;overflow:auto;padding:16px;font:14px system-ui;color:#fff;background:#1b1530;z-index:50;pointer-events:auto';
  ui.appendChild(panel);
  const h = (tag, text, attrs = {}) => { const e = document.createElement(tag); if (text != null) e.textContent = text; Object.assign(e, attrs); return e; };
  const status = h('pre', 'audio: initialising…'); status.style.cssText = 'white-space:pre-wrap;font-size:12px;opacity:.85';
  panel.append(h('h2', 'Chaos Cup – Audio'), status);
  const row = (title) => { const d = h('div'); d.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin:8px 0'; panel.append(h('h3', title), d); return d; };
  const btn = (parent, label, fn) => { const b = h('button', label); b.style.cssText = 'padding:8px 12px;border-radius:10px;border:0;background:#ffcf3f;color:#222;font-weight:700'; b.onclick = () => { audio.unlock(); fn(); }; parent.append(b); return b; };
  const songs = row('Songs');
  for (const id of SONG_IDS) btn(songs, id, () => audio.playSong(id));
  const ctl = row('Steuerung');
  btn(ctl, 'Intro (dumpf)', () => { const id = audio.cur?.id || 'menu'; audio.stopSong(0.1); setTimeout(() => audio.playSong(id, { intro: true }), 150); });
  btn(ctl, 'Intensität 1', () => audio.songIntensity(1));
  btn(ctl, 'Intensität 0', () => audio.songIntensity(0));
  btn(ctl, 'Ducken', () => audio.duck(0.6, 1.2));
  btn(ctl, 'Stop', () => audio.stopSong());
  const sfxRow = row('Effekte');
  for (const name of Object.keys(SFX)) btn(sfxRow, name, () => audio.sfx(name, { x: (Math.random() - 0.5) * 20 }));
  const loopRow = row('Loops');
  const handles = {};
  for (const name of LOOP_NAMES) btn(loopRow, name, () => { if (handles[name]) { handles[name].stop(); handles[name] = null; } else handles[name] = audio.loop(name, { vol: 0.8 }); });

  const report = { worker: null, songs: {}, sfx: {}, api: [], errors: audio.report.errors, done: false };
  window.__audioReport = report;
  const upd = () => { status.textContent = `ctx=${audio.ctx?.state} sr=${audio.sr} worker=${audio.report.worker} unlocked=${audio.unlocked}\n` + JSON.stringify(audio.report.songs); };
  setInterval(upd, 500);
  if (params.get('report') !== '1') return;

  const T0 = performance.now();
  // API smoke test (must never throw, even before songs exist)
  const tryApi = (label, fn) => { try { fn(); report.api.push([label, 'ok']); } catch (e) { report.api.push([label, 'THROW ' + e.message]); } };
  tryApi('setVolumes', () => audio.setVolumes({ master: 0.9, music: 0.7, sfx: 0.9 }));
  tryApi('sfx unknown', () => audio.sfx('doesNotExist'));
  tryApi('loop unknown', () => audio.loop('nope').stop());
  tryApi('playSong early', () => audio.playSong('menu', { intro: true }));
  tryApi('duck', () => audio.duck(0.5, 0.5));
  for (const id of SONG_IDS) {
    const t = performance.now();
    const ok = await audio.prepareSong(id);
    const s = audio.songs.get(id);
    report.songs[id] = { ok, wallMs: Math.round(performance.now() - t), ...(audio.report.songs[id] || {}) };
    if (s) {
      report.songs[id].main = analyse(s.main);
      if (s.intense) { report.songs[id].intense = analyse(s.intense); report.songs[id].sum = analyse(s.main, s.intense); }
    }
  }
  tryApi('songIntensity', () => audio.songIntensity(1));
  tryApi('playSong switch', () => audio.playSong('podium', { fade: 0.3 }));
  for (const name of Object.keys(SFX)) {
    const t = performance.now();
    const bufs = audio._ensureSfx(name);
    report.sfx[name] = { ms: +(performance.now() - t).toFixed(1), vars: bufs?.length || 0, ...(bufs ? analyse(bufs[0]) : { missing: true }) };
    tryApi('sfx ' + name, () => audio.sfx(name, { x: 3, vol: 0.2 }));
  }
  for (const name of LOOP_NAMES) tryApi('loop ' + name, () => { const l = audio.loop(name, { vol: 0.2 }); l.set({ vol: 0.3, pitch: 1.2 }); l.stop(0.05); });
  tryApi('stopLoops', () => audio.stopLoops());
  tryApi('stopSong', () => audio.stopSong(0.2));
  report.worker = audio.report.worker;
  report.syncSfxMs = Math.round(audio.report.syncSfx || 0);
  report.totalMs = Math.round(performance.now() - T0);
  report.done = true;
  upd();
}
