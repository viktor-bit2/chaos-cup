// Scripted end-to-end test of the full app (menus, lobby, party flow).
// Usage: node tools/flow.mjs "<url>" <outPrefix> <w>x<h> step step ...
//   steps: w1.5 (wait s) | kSpace / kd / kArrowRight (press key) | sname (screenshot) | ustate (wait until app.state === state, 90 s max)
//          cText (click the first button/element whose text contains Text) | q<css selector> (click/tap it) | ejs (evaluate js, prints result) | t (tap center via touch)
import { createRequire } from 'module'; const require = createRequire(import.meta.url); const { chromium } = require('playwright');
const [,, url, out = '/tmp/flow', size = '1280x800', ...steps] = process.argv;
const [w, h] = size.split('x').map(Number);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const touch = process.env.TOUCH === '1';
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: touch, isMobile: false });
const logs = [];
page.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${t}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${(e.stack || '').split('\n').slice(0, 4).join('\n')}`));
const t0 = Date.now();
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__app && window.__app.state !== 'boot', null, { timeout: 60000 });
const state = () => page.evaluate(() => window.__app?.state);
for (const st of steps) {
  const c = st[0], arg = st.slice(1);
  try {
    if (c === 'w') await page.waitForTimeout(+arg * 1000);
    else if (c === 'k') { await page.keyboard.press(arg); await page.waitForTimeout(120); }
    else if (c === 's') { await page.screenshot({ path: `${out}-${arg}.png` }); console.log(`shot ${arg} @${((Date.now() - t0) / 1000).toFixed(1)}s state=${await state()}`); }
    else if (c === 'u') { await page.waitForFunction((s) => window.__app?.state === s, arg, { timeout: +(process.env.UWAIT || 90) * 1000, polling: 200 }); console.log(`state ${arg} @${((Date.now() - t0) / 1000).toFixed(1)}s`); }
    else if (c === 'c') {
      const el = page.locator('button, .slot, .gcard, .rdy').filter({ hasText: arg }).first();
      if (touch) await el.tap(); else await el.click();
      await page.waitForTimeout(150);
    } else if (c === 'q') { const el = page.locator(arg).first(); if (touch) await el.tap(); else await el.click(); await page.waitForTimeout(150); }
    else if (c === 't') { if (touch) await page.touchscreen.tap(w / 2, h * 0.45); else await page.mouse.click(w / 2, h * 0.45); await page.waitForTimeout(150); }
    else if (c === 'e') console.log('eval', arg, '=>', JSON.stringify(await page.evaluate(arg)));
  } catch (e) { console.log(`STEP FAILED ${st}: ${e.message.split('\n')[0]}`); break; }
}
const info = await page.evaluate(() => {
  const e = window.__engine, a = window.__app;
  return { state: a?.state, fps: e?.renderer?.adaptive?.fps, scale: e?.renderer?.adaptive?.scale, stats: e?.renderer?.post?.stats, party: a?.party?.toJSON?.(), available: a?.available };
});
console.log(logs.slice(-30).join('\n'));
console.log('--- final', JSON.stringify(info));
await browser.close();
