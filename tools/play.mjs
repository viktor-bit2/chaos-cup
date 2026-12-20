// Automated play test for the dev harness (src/dev/game.js).
// Usage: node tools/play.mjs "<url>" <outPrefix> [maxWallSec=120] [shotTimes=10,30] [w=1280] [h=800]
//   shotTimes are game-time seconds (state.t); a final screenshot is taken when the game is done.
import { createRequire } from 'module'; const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const [,, url, out = '/tmp/play', maxSec = '120', shotList = '10,30', w = '1280', h = '800'] = process.argv;
const shots = shotList.split(',').filter(Boolean).map(Number).sort((a, b) => a - b);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
const logs = [];
page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || m.type() === 'warning' || t.startsWith('[test]')) logs.push(`[${m.type()}] ${t}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack || ''}`));
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load' });
let shotIdx = 0, last = null, fpsSamples = [], statSamples = [];
while ((Date.now() - t0) / 1000 < +maxSec) {
  await page.waitForTimeout(500);
  let st;
  try {
    st = await page.evaluate(() => {
      const T = window.__test; const e = window.__engine;
      if (!T) return null;
      return { phase: T.phase, t: T.t, done: T.done, places: T.places, errors: T.errors.length, hud: T.hud, fps: e?.renderer?.adaptive?.fps, scale: e?.renderer?.adaptive?.scale, stats: e?.renderer?.post?.stats ? { ...e.renderer.post.stats } : null, snap: T.snapBytes, maxSnap: T.maxSnapBytes };
    });
  } catch (err) { logs.push('[evalerror] ' + err.message); break; }
  if (!st) continue;
  last = st;
  if (st.fps) fpsSamples.push(st.fps);
  if (st.stats) statSamples.push(st.stats);
  while (shotIdx < shots.length && st.t >= shots[shotIdx] && st.phase === 'play') {
    await page.screenshot({ path: `${out}-t${shots[shotIdx]}.png` });
    shotIdx++;
  }
  if (st.done) break;
}
await page.waitForTimeout(400);
await page.screenshot({ path: `${out}-end.png` });
const T = await page.evaluate(() => ({ errors: window.__test?.errors?.slice(0, 12), sfx: window.__test?.sfx, feed: window.__test?.feed?.slice(-8), rounds: window.__test?.rounds }));
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
console.log(logs.slice(-40).join('\n'));
console.log('---');
console.log('state:', JSON.stringify(last));
console.log('wall seconds:', ((Date.now() - t0) / 1000).toFixed(1), ' avg fps (swiftshader):', avg(fpsSamples).toFixed(1));
if (statSamples.length) console.log('draw calls avg/max:', avg(statSamples.map((s) => s.calls)).toFixed(0), Math.max(...statSamples.map((s) => s.calls)), ' triangles max:', Math.max(...statSamples.map((s) => s.triangles)));
console.log('errors:', JSON.stringify(T.errors));
console.log('sfx:', JSON.stringify(T.sfx));
console.log('feed:', JSON.stringify(T.feed), 'rounds:', T.rounds);
await browser.close();
