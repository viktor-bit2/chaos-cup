// Engine: renderer + camera rig + effects + frame loop. One instance for the whole app.
import * as THREE from 'three';
import { Renderer } from './renderer.js';
import { CameraRig } from './camera.js';
import { FX } from './particles.js';
import { detectDevice, defaultTier, TIERS } from './quality.js';
import { damp } from './util.js';

export class Engine {
  constructor(canvas, { tier } = {}) {
    this.device = detectDevice();
    const tierName = tier && tier !== 'auto' ? tier : defaultTier(this.device);
    this.renderer = new Renderer(canvas, tierName);
    this.renderer.adaptive.enabled = true;
    this.camera = new THREE.PerspectiveCamera(40, this.renderer.aspect, 0.1, 600);
    this.rig = new CameraRig(this.camera);
    this.fx = new FX(TIERS[tierName].particles);
    this.scene = new THREE.Scene();
    this.timeScale = 1;
    this.targetTimeScale = 1;
    this.time = 0;
    this.frame = 0;
    this.running = false;
    this.paused = false;
    this.onFrame = null;   // (dt, realDt) => void, game logic
    this.onAfterRender = null;
    this.lastT = 0;
    this.hidden = false;
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden;
      this.lastT = performance.now();
    });
  }

  get tier() { return this.renderer.tier; }
  get post() { return this.renderer.post; }

  setTier(name) {
    const tierName = name && name !== 'auto' ? name : defaultTier(this.device);
    this.renderer.setTier(tierName);
    this.fx.scale = TIERS[tierName].particles;
  }

  setScene(scene) {
    this.fx.clear();
    this.fx.attach(scene);
    this.scene = scene;
  }

  // Free GPU resources of a scene that is no longer used.
  disposeScene(scene) {
    if (!scene) return;
    const mats = new Set(), geos = new Set(), texs = new Set();
    const visit = (o) => {
      if (o === this.fx.group || o.userData.keep) return; // skip whole subtree (persistent objects)
      if (o.geometry && !o.geometry.userData?.shared) geos.add(o.geometry);
      const m = o.material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => mats.add(mm));
      for (const c of o.children) visit(c);
    };
    visit(scene);
    // detach persistent objects so they can be re-parented into the next scene
    for (const c of [...scene.children]) if (c.userData.keep) scene.remove(c);
    for (const m of mats) {
      if (m.userData?.shared) continue;
      for (const k in m) { const v = m[k]; if (v && v.isTexture && !v.userData?.shared) texs.add(v); }
      m.dispose();
    }
    for (const g of geos) if (!g.userData?.shared) g.dispose();
    for (const t of texs) t.dispose();
    if (scene.environment && !scene.environment.userData?.shared) scene.environment.dispose();
    scene.remove(this.fx.group);
  }

  // White (or tinted) screen flash that fades out by itself.
  flash(amount = 0.6, decay = 4) { const p = this.post.params; p.flash = Math.max(p.flash, amount); p.flashDecay = decay; }

  slowMo(scale, duration = 0) {
    this.targetTimeScale = scale;
    this.timeScale = scale;
    if (duration > 0) { clearTimeout(this._smTimer); this._smTimer = setTimeout(() => { this.targetTimeScale = 1; }, duration * 1000); }
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastT = performance.now();
    const loop = (t) => {
      if (!this.running) return;
      requestAnimationFrame(loop);
      let realMs = t - this.lastT;
      this.lastT = t;
      if (realMs <= 0) return;
      if (this.hidden) return;
      this.renderer.monitor(realMs);
      const realDt = Math.min(realMs / 1000, 1 / 20);
      this.timeScale = damp(this.timeScale, this.targetTimeScale, 3, realDt);
      const dt = realDt * this.timeScale;
      this.time += dt;
      this.frame++;
      this.onFrame?.(dt, realDt);
      this.fx.update(dt);
      this.rig.update(realDt);
      this.renderer.render(this.scene, this.camera, realDt);
      this.onAfterRender?.(dt, realDt);
    };
    requestAnimationFrame(loop);
  }

  stop() { this.running = false; }

  // Project a world position to CSS pixels (for name tags & UI anchors). Returns null if behind camera.
  toScreen(v, out = { x: 0, y: 0, visible: true }) {
    _p.copy(v).project(this.camera);
    out.visible = _p.z < 1;
    out.x = (_p.x * 0.5 + 0.5) * this.renderer.cssW;
    out.y = (-_p.y * 0.5 + 0.5) * this.renderer.cssH;
    return out;
  }
}
const _p = new THREE.Vector3();
