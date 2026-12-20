// WebGL renderer wrapper: owns the canvas, quality tier, adaptive resolution and post pipeline.
import * as THREE from 'three';
import { TIERS, AdaptiveResolution } from './quality.js';
import { PostFX } from './post.js';

export class Renderer {
  constructor(canvas, tierName = 'high') {
    this.canvas = canvas;
    const gl = new THREE.WebGLRenderer({
      canvas, antialias: false, alpha: false, depth: true, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    gl.setPixelRatio(1);
    gl.outputColorSpace = THREE.SRGBColorSpace;
    gl.toneMapping = THREE.NoToneMapping;
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.info.autoReset = true;
    this.gl = gl;
    this.post = new PostFX(gl);
    this.adaptive = new AdaptiveResolution();
    this.tierName = null;
    this.autoTier = true;
    this.cssW = 1; this.cssH = 1;
    this.setTier(tierName);
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    window.visualViewport?.addEventListener('resize', this._onResize);
    this.resize();
  }

  get tier() { return TIERS[this.tierName]; }

  setTier(name) {
    if (!TIERS[name]) name = 'high';
    this.tierName = name;
    const t = TIERS[name];
    this.post.configure({ msaa: t.msaa, bloom: t.bloom, ao: t.ao });
    this.adaptive.reset(t.minScale, 1);
    this.adaptive.scale = 1;
    this.resize(true);
  }

  // Apply a scene's shadow settings according to tier.
  configureShadow(light) {
    const t = this.tier;
    light.shadow.mapSize.set(t.shadow, t.shadow);
    light.shadow.radius = t.shadowRadius;
    light.shadow.map?.dispose(); light.shadow.map = null;
  }

  resize(force = false) {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.tier.maxDpr);
    const s = this.adaptive.scale;
    const bw = Math.round(w * dpr * s), bh = Math.round(h * dpr * s);
    if (!force && bw === this.bufW && bh === this.bufH && w === this.cssW && h === this.cssH) return;
    this.cssW = w; this.cssH = h; this.bufW = bw; this.bufH = bh;
    this.gl.setSize(bw, bh, false);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.post.setSize(bw, bh);
    this.aspect = w / h;
    this.onResize?.(w, h);
  }

  // Called once per frame with the real frame delta (ms).
  monitor(dtMs) {
    if (this.adaptive.update(dtMs)) this.resize(true);
  }

  render(scene, camera, dt) {
    if (camera.aspect !== this.aspect && camera.isPerspectiveCamera) {
      camera.aspect = this.aspect; camera.updateProjectionMatrix();
    }
    this.post.render(scene, camera, dt);
  }

  // Compile all programs of a scene up front (avoids hitches when objects first appear).
  async precompile(scene, camera) {
    try {
      // programs depend on the output colour space of the current target: compile against our HDR target
      this.gl.setRenderTarget(this.post.sceneRT);
      if (this.gl.compileAsync) await this.gl.compileAsync(scene, camera);
      else this.gl.compile(scene, camera);
    } catch (e) { /* non-fatal */ }
    finally { this.gl.setRenderTarget(null); }
  }
}
