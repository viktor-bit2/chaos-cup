// Sky dome, image-based lighting (PMREM from a procedural studio/sky scene) and the key/rim light rig.
import * as THREE from 'three';

const SKY_VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // at far plane
}`;

const SKY_FRAG = /* glsl */`
uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunColor;
uniform float sunSize; uniform float sunGlow; uniform float time; uniform float clouds; uniform vec3 cloudColor;
uniform float stars; uniform float horizonSharp; uniform float brightness;
varying vec3 vDir;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col;
  if (h > 0.0) col = mix(horizon, top, pow(clamp(h, 0.0, 1.0), horizonSharp));
  else col = mix(horizon, bottom, pow(clamp(-h * 2.5, 0.0, 1.0), 0.7));
  float sd = max(dot(d, normalize(sunDir)), 0.0);
  col += sunColor * (pow(sd, 6.0) * 0.25 * sunGlow + pow(sd, 48.0) * 0.6 * sunGlow);
  col += sunColor * smoothstep(1.0 - 0.0009 * sunSize, 1.0 - 0.0004 * sunSize, sd) * 12.0;
  if (stars > 0.0 && h > 0.0) {
    vec2 sp = d.xz / (h + 0.4) * 160.0;
    float s = h21(floor(sp));
    float tw = 0.6 + 0.4 * sin(time * 2.0 + s * 50.0);
    float st = smoothstep(0.996, 1.0, s) * tw * stars * smoothstep(0.0, 0.3, h);
    col += vec3(st) * 2.0;
  }
  if (clouds > 0.0 && h > 0.0) {
    vec2 uv = d.xz / (h + 0.12) * 1.2 + vec2(time * 0.006, time * 0.002);
    float n = fbm(uv);
    float c = smoothstep(0.52, 0.8, n) * clouds * smoothstep(0.0, 0.18, h);
    float lit = 0.75 + 0.5 * pow(sd, 3.0);
    col = mix(col, cloudColor * lit, c * 0.85);
  }
  gl_FragColor = vec4(col * brightness, 1.0);
}`;

export const SKY_PRESETS = {
  day: { top: '#2f7fe8', horizon: '#bfe4ff', bottom: '#8fb8d8', sun: '#fff1d6', sunDir: [0.45, 0.62, 0.35], sunSize: 1.4, sunGlow: 1.0, clouds: 0.55, cloud: '#ffffff', stars: 0, sharp: 0.55 },
  sunset: { top: '#3a4fb3', horizon: '#ffb070', bottom: '#d77c6c', sun: '#ffcf8a', sunDir: [0.75, 0.16, -0.62], sunSize: 2.2, sunGlow: 1.6, clouds: 0.45, cloud: '#ffd2b5', stars: 0, sharp: 0.45 },
  golden: { top: '#4b8fe0', horizon: '#ffe0b0', bottom: '#c8a58a', sun: '#ffe2a8', sunDir: [0.6, 0.32, 0.45], sunSize: 1.8, sunGlow: 1.3, clouds: 0.5, cloud: '#fff0e0', stars: 0, sharp: 0.5 },
  dusk: { top: '#1b1d5c', horizon: '#e0628c', bottom: '#5a2b5e', sun: '#ff9a7a', sunDir: [-0.6, 0.08, -0.7], sunSize: 2.5, sunGlow: 1.2, clouds: 0.25, cloud: '#ff9fb5', stars: 0.6, sharp: 0.4 },
  night: { top: '#05061a', horizon: '#26246b', bottom: '#0b0b24', sun: '#9fb4ff', sunDir: [0.3, 0.5, -0.6], sunSize: 0.0, sunGlow: 0.25, clouds: 0.0, cloud: '#555577', stars: 1.0, sharp: 0.5 },
  cave: { top: '#0c0a1a', horizon: '#241a3d', bottom: '#120d20', sun: '#7a6cff', sunDir: [0.2, 0.9, 0.1], sunSize: 0.0, sunGlow: 0.0, clouds: 0.0, cloud: '#000000', stars: 0.0, sharp: 0.5 },
  volcano: { top: '#1a0606', horizon: '#ff5a1f', bottom: '#3a0a02', sun: '#ff7a2a', sunDir: [0.0, -0.4, 0.3], sunSize: 0.0, sunGlow: 0.8, clouds: 0.0, cloud: '#000000', stars: 0.0, sharp: 0.35 },
  arctic: { top: '#3f6fd1', horizon: '#ffc9b0', bottom: '#2a4f7a', sun: '#ffd9b8', sunDir: [-0.7, 0.18, -0.6], sunSize: 2.0, sunGlow: 1.4, clouds: 0.35, cloud: '#ffe6e0', stars: 0, sharp: 0.5 },
  desert: { top: '#2b6bd6', horizon: '#ffd39a', bottom: '#d9a066', sun: '#fff0cc', sunDir: [-0.5, 0.35, -0.6], sunSize: 2.0, sunGlow: 1.4, clouds: 0.15, cloud: '#fff5ea', stars: 0, sharp: 0.6 },
  space: { top: '#040614', horizon: '#141a4a', bottom: '#030412', sun: '#b6a6ff', sunDir: [0.4, 0.3, -0.8], sunSize: 0.8, sunGlow: 0.6, clouds: 0.0, cloud: '#000000', stars: 1.0, sharp: 0.6 },
};

const col = (c) => new THREE.Color(c);

export function createSky(preset = 'day', overrides = {}) {
  const p = { ...SKY_PRESETS[preset] || SKY_PRESETS.day, ...overrides };
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: true,
    uniforms: {
      top: { value: col(p.top) }, horizon: { value: col(p.horizon) }, bottom: { value: col(p.bottom) },
      sunDir: { value: new THREE.Vector3(...p.sunDir).normalize() }, sunColor: { value: col(p.sun) },
      sunSize: { value: p.sunSize }, sunGlow: { value: p.sunGlow }, time: { value: 0 },
      clouds: { value: p.clouds }, cloudColor: { value: col(p.cloud) }, stars: { value: p.stars },
      horizonSharp: { value: p.sharp }, brightness: { value: p.brightness ?? 1.0 },
    },
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), mat);
  mesh.scale.setScalar(400);
  mesh.frustumCulled = false;
  mesh.renderOrder = 999; // drawn after opaque geometry: early-z skips covered pixels
  mesh.userData.preset = p;
  mesh.onBeforeRender = () => { mesh.position.copy(mesh.userData.followCam?.position || mesh.position); };
  return mesh;
}

// Builds a prefiltered environment map: sky + a few soft "studio" panels for lively reflections.
export function buildEnvironment(renderer, preset = 'day', opts = {}) {
  const p = { ...SKY_PRESETS[preset] || SKY_PRESETS.day, ...opts.sky };
  const envScene = new THREE.Scene();
  const sky = createSky(preset, { ...opts.sky, sunSize: 0, clouds: 0, stars: 0 });
  sky.scale.setScalar(50);
  sky.onBeforeRender = () => {};
  envScene.add(sky);
  const panelMat = (c, i) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide, fog: false });
  const sunDir = new THREE.Vector3(...p.sunDir).normalize();
  // big soft key panel in sun direction
  const key = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), panelMat(p.sun, opts.keyIntensity ?? 6));
  key.position.copy(sunDir).multiplyScalar(20); key.lookAt(0, 0, 0); key.scale.set(14, 10, 1);
  envScene.add(key);
  // overhead softbox
  const top = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), panelMat('#ffffff', opts.topIntensity ?? 2.2));
  top.position.set(0, 18, 0); top.rotation.x = Math.PI / 2; top.scale.set(16, 16, 1);
  envScene.add(top);
  // cool fill opposite to sun
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), panelMat(opts.fillColor || p.top, opts.fillIntensity ?? 1.6));
  fill.position.set(-sunDir.x * 20, 6, -sunDir.z * 20); fill.lookAt(0, 0, 0); fill.scale.set(18, 8, 1);
  envScene.add(fill);
  // warm ground bounce
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), panelMat(opts.groundColor || p.bottom, opts.groundIntensity ?? 0.8));
  ground.position.set(0, -10, 0); ground.rotation.x = -Math.PI / 2; ground.scale.set(60, 60, 1);
  envScene.add(ground);
  for (const extra of opts.panels || []) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), panelMat(extra.color, extra.intensity));
    m.position.set(...extra.pos); m.lookAt(0, 0, 0); m.scale.set(extra.w || 6, extra.h || 6, 1);
    envScene.add(m);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.03, 0.1, 100);
  pmrem.dispose();
  envScene.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  return rt.texture;
}

// Key light (with shadows), rim light and a gentle hemisphere fill.
export class LightRig {
  constructor(renderer, preset = 'day', opts = {}) {
    const p = { ...SKY_PRESETS[preset] || SKY_PRESETS.day, ...opts.sky };
    this.group = new THREE.Group();
    this.sunDir = new THREE.Vector3(...(opts.sunDir || p.sunDir)).normalize();
    const sun = new THREE.DirectionalLight(opts.sunColor || p.sun, opts.sunIntensity ?? 2.6);
    sun.castShadow = opts.shadows !== false;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    renderer.configureShadow(sun);
    this.sun = sun;
    this.group.add(sun, sun.target);
    const rim = new THREE.DirectionalLight(opts.rimColor || p.top, opts.rimIntensity ?? 0.9);
    this.rim = rim;
    this.group.add(rim, rim.target);
    const hemi = new THREE.HemisphereLight(opts.hemiSky || p.top, opts.hemiGround || p.bottom, opts.hemiIntensity ?? 0.35);
    this.hemi = hemi;
    this.group.add(hemi);
    this.fit(new THREE.Vector3(0, 0, 0), opts.radius || 12);
  }
  // Fit the shadow frustum tightly around the play area (sharper shadows).
  fit(center, radius) {
    const s = this.sun, d = this.sunDir;
    s.target.position.copy(center);
    s.position.copy(center).addScaledVector(d, radius * 2.5);
    const cam = s.shadow.camera;
    cam.left = -radius; cam.right = radius; cam.top = radius; cam.bottom = -radius;
    cam.near = 0.5; cam.far = radius * 5;
    cam.updateProjectionMatrix();
    this.rim.target.position.copy(center);
    this.rim.position.set(center.x - d.x * 10, center.y + 6, center.z - d.z * 10);
  }
}

// Convenience: full stage setup for a game scene.
export function setupStage(engine, scene, preset, opts = {}) {
  const sky = createSky(preset, opts.sky);
  sky.userData.followCam = engine.camera;
  scene.add(sky);
  // opts.envSky: colour overrides used only for the lighting environment (e.g. a cooler bounce than the visible sky)
  const env = buildEnvironment(engine.renderer.gl, preset, opts.envSky ? { ...opts, sky: { ...opts.sky, ...opts.envSky } } : opts);
  scene.environment = env;
  scene.environmentIntensity = opts.envIntensity ?? 0.9;
  const rig = new LightRig(engine.renderer, preset, opts);
  scene.add(rig.group);
  const p = sky.userData.preset;
  if (opts.fog !== false) scene.fog = new THREE.Fog(new THREE.Color(opts.fogColor || p.horizon), opts.fogNear ?? 40, opts.fogFar ?? 160);
  return { sky, env, rig };
}
