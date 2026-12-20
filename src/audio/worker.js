// Audio worker: renders songs and SFX off the main thread and transfers the PCM back.
import { renderSong } from './render.js';
import { SONGS } from './songs.js';
import { buildSfx } from './sfx.js';

function transferList(arrays) {
  const set = new Set();
  for (const a of arrays) if (a && a.buffer) set.add(a.buffer);
  return [...set];
}

self.onmessage = (e) => {
  const m = e.data || {};
  if (m.cmd === 'ping') { self.postMessage({ cmd: 'pong' }); return; }
  if (m.cmd === 'sfx') {
    for (const full of m.names) {
      try {
        const [name, mode] = full.split('@');
        const vars = buildSfx(name, m.sr, mode === 'loop');
        if (!vars) continue;
        self.postMessage({ cmd: 'sfx', name: full, vars }, transferList(vars.flat()));
      } catch (err) { self.postMessage({ cmd: 'error', name: full, msg: String((err && err.stack) || err) }); }
    }
    return;
  }
  if (m.cmd === 'song') {
    try {
      const def = SONGS[m.id];
      if (!def) throw new Error('unknown song ' + m.id);
      const gen = renderSong(def, m.sr, { budget: 1e9 });
      let r;
      do { r = gen.next(); } while (!r.done);
      const v = r.value;
      const arrs = [...v.main, ...(v.intense || [])];
      self.postMessage({ cmd: 'song', id: m.id, main: v.main, intense: v.intense, loopLen: v.loopLen, stats: v.stats }, transferList(arrs));
    } catch (err) { self.postMessage({ cmd: 'error', id: m.id, msg: String((err && err.stack) || err) }); }
  }
};
