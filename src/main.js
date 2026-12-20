// Boot: create engine, then hand over to the app (or a dev scene).
import { Engine } from './engine/engine.js';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('game');
const engine = new Engine(canvas, { tier: params.get('q') || 'auto' });
window.__engine = engine;
const loader = document.getElementById('loader');

async function boot() {
  const dev = params.get('dev');
  if (dev) {
    const mod = await import(`./dev/${dev}.js`);
    await mod.run(engine, params);
  } else {
    const { App } = await import('./app.js');
    const app = new App(engine);
    window.__app = app;
    await app.init();
  }
  engine.start();
  loader.classList.add('done');
}
boot().catch((e) => {
  console.error(e);
  document.getElementById('loaderText').textContent = 'Fehler beim Laden: ' + e.message;
});
