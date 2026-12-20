// Sumo-Scholle: push each other off a melting, cracking ice floe into the arctic sea.
import * as THREE from 'three';
import { Minigame } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, steer, MOVE_DEFAULTS, BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { noiseNormalMap, gradientTexture } from '../engine/materials.js';
import { clamp, TAU, makeNoise2D, damp } from '../engine/util.js';

const WATER_Y = -0.85;
const DURATION = 75;
const RINGS = [3.3, 5.5, 7.6, 9.7];       // outer radius of each ring
const SECTORS = [1, 7, 10, 13];           // chunks per ring
const CRACK_TIME = 1.6;                   // seconds of shaking before a chunk sinks
const SINK_TIME = 2.2;

const CFG = { ...MOVE_DEFAULTS, ice: 0.55, speed: 6.4, jumpButton: null, dashButton: 'a', dashSpeed: 17.5, dashCooldown: 1.0, dashKnock: 11.5, knockLift: 3.2, accel: 55 };

const WATER_VERT = /* glsl */`
uniform float time;
varying vec3 vWorld;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float d = length(wp.xz);
  wp.y += (sin(wp.x * 0.35 + time * 1.1) * 0.12 + sin(wp.z * 0.42 - time * 0.9) * 0.1) * smoothstep(8.0, 30.0, d);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const WATER_FRAG = /* glsl */`
uniform float time; uniform vec3 deep; uniform vec3 shallow; uniform vec3 skyTop; uniform vec3 skyHor;
uniform vec3 sunDir; uniform vec3 sunCol; uniform float floeR;
varying vec3 vWorld;
#include <fog_pars_fragment>
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }
float height(vec2 p) {
  float h = 0.0;
  h += sin(dot(p, vec2(0.8, 0.6)) * 1.3 + time * 1.6) * 0.5;
  h += sin(dot(p, vec2(-0.5, 0.85)) * 1.9 + time * 1.9) * 0.35;
  h += sin(dot(p, vec2(0.95, -0.3)) * 3.1 + time * 2.6) * 0.18;
  h += (vn(p * 1.6 + time * 0.35) - 0.5) * 0.6;
  h += (vn(p * 4.1 - time * 0.5) - 0.5) * 0.25;
  return h;
}
void main() {
  vec2 p = vWorld.xz;
  float e = 0.08;
  float h0 = height(p);
  float hx = height(p + vec2(e, 0.0)), hz = height(p + vec2(0.0, e));
  float dist = length(p);
  float detail = mix(0.11, 0.045, smoothstep(10.0, 60.0, dist));
  vec3 N = normalize(vec3(-(hx - h0) / e * detail, 1.0, -(hz - h0) / e * detail));
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 R = reflect(-V, N);
  vec3 refl = mix(skyHor, skyTop, pow(clamp(R.y, 0.0, 1.0), 0.6));
  float depthMix = smoothstep(floeR - 1.0, floeR + 14.0, dist);
  vec3 base = mix(shallow, deep, depthMix);
  base *= 0.85 + 0.3 * h0 * 0.5;
  vec3 col = mix(base, refl, clamp(fres, 0.0, 1.0));
  float spec = pow(max(dot(R, normalize(sunDir)), 0.0), 220.0);
  col += sunCol * spec * 7.0;
  // foam around the floe edge
  float edge = max(dist - floeR, 0.0);
  float foamN = vn(p * 1.7 + vec2(time * 0.25, -time * 0.2)) * 0.6 + vn(p * 4.3 - vec2(time * 0.4, time * 0.3)) * 0.4;
  float band = exp(-edge * 3.2);
  float foam = band * smoothstep(0.5, 0.68, foamN + band * 0.3);
  foam += exp(-edge * 9.0) * 0.45;
  col = mix(col, vec3(0.82, 0.92, 0.98), clamp(foam, 0.0, 1.0) * 0.6);
  gl_FragColor = vec4(col, 1.0);
  #include <fog_fragment>
}`;

const SNOW_VERT = /* glsl */`
uniform float time; uniform float size;
attribute float seed;
varying float vA;
void main() {
  vec3 p = position;
  float fall = mod(p.y - time * (0.9 + seed * 0.8), 22.0);
  p.y = fall - 4.0;
  p.x += sin(time * 0.7 + seed * 30.0) * 0.6;
  p.z += cos(time * 0.5 + seed * 20.0) * 0.6;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = min(size * (0.5 + seed * 0.8) * (34.0 / -mv.z), size * 1.6);
  vA = smoothstep(0.0, 2.0, fall) * smoothstep(22.0, 18.0, fall) * smoothstep(4.0, 12.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const SNOW_FRAG = /* glsl */`
varying float vA;
void main() { vec2 c = gl_PointCoord - 0.5; float d = length(c); float a = smoothstep(0.5, 0.1, d) * vA * 0.85; if (a < 0.01) discard; gl_FragColor = vec4(vec3(1.2), a); }`;

export default class Sumo extends Minigame {
  static meta = {
    id: 'sumo', title: 'Sumo-Scholle', music: 'sumo',
    howto: ['Rempelt die anderen ins eiskalte Wasser!', 'Die Scholle schmilzt und bricht Stück für Stück weg.', 'Wer zuletzt noch steht, gewinnt.'],
    controls: { move: true, a: 'Rempeln', b: null },
    duration: DURATION,
  };

  // ---------- deterministic layout ---------------------------------------------------------
  layout() {
    const noises = RINGS.map((_, i) => makeNoise2D(this.seed + i * 17));
    this.ringR = (k, a) => {           // boundary radius k (0 = centre .. 4 = outer edge) at angle a
      if (k === 0) return 0;
      const base = RINGS[k - 1];
      const n = noises[k - 1];
      return base + (n(Math.cos(a) * 1.7 + 5, Math.sin(a) * 1.7 + 5) - 0.5) * (k === 4 ? 1.3 : 0.7);
    };
    this.sectors = SECTORS.map((count, ring) => {
      const off = this.rand() * TAU;
      const bounds = [];
      for (let i = 0; i < count; i++) bounds.push(off + ((i + (this.rand() - 0.5) * 0.35) / count) * TAU);
      return bounds;
    });
    this.chunks = [];
    for (let ring = 0; ring < RINGS.length; ring++) {
      const b = this.sectors[ring];
      const count = SECTORS[ring];
      for (let s = 0; s < count; s++) {
        const a0 = b[s], a1 = s + 1 < count ? b[s + 1] : b[0] + TAU;
        this.chunks.push({ ring, a0, a1 });
      }
    }
  }

  chunkAt(x, z) {
    const r = Math.hypot(x, z);
    let a = Math.atan2(z, x);
    let ring = -1;
    for (let k = 1; k <= 4; k++) { if (r < this.ringR(k, a)) { ring = k - 1; break; } }
    if (ring < 0) return -1;
    let base = 0;
    for (let k = 0; k < ring; k++) base += SECTORS[k];
    const count = SECTORS[ring];
    if (count === 1) return base;
    const b = this.sectors[ring];
    // angle relative to first boundary
    let rel = a - b[0];
    rel = ((rel % TAU) + TAU) % TAU;
    for (let s = count - 1; s >= 0; s--) {
      let bs = b[s] - b[0]; bs = ((bs % TAU) + TAU) % TAU;
      if (rel >= bs) return base + s;
    }
    return base;
  }

  initState() {
    this.layout();
    const p = [];
    for (let i = 0; i < this.n; i++) {
      const a = (i / this.n) * TAU + Math.PI / 4;
      const m = makeMover(Math.cos(a) * 4.3, Math.sin(a) * 4.3, Math.atan2(-Math.cos(a), -Math.sin(a)));
      p.push(m);
    }
    // crack schedule: outer rings first, random order inside a ring
    const order = [];
    let idx = 0;
    const byRing = SECTORS.map((c) => { const arr = []; for (let i = 0; i < c; i++) arr.push(idx++); return arr; });
    const startTimes = [56, 36, 20, 7];
    const span = [0, 15, 14, 12];
    for (let ring = 3; ring >= 1; ring--) {
      const list = this.rand.shuffle(byRing[ring].slice());
      list.forEach((ci, k) => order.push([ci, startTimes[ring] + (k / list.length) * span[ring]]));
    }
    return { t: 0, over: false, p, cs: this.chunks.map(() => -1), _sched: order, out: [], ev: [], floeR: RINGS[3] };
  }

  // ---------- visuals -------------------------------------------------------------------------
  async build() {
    const scene = this.scene;
    const { rig, sky } = setupStage(this.engine, scene, 'arctic', { radius: 11, fogNear: 60, fogFar: 260, sunIntensity: 2.8, envIntensity: 0.7, sunDir: [-0.5, 0.78, -0.42],
      envSky: { horizon: '#d6ecff', bottom: '#8fc1ea', sun: '#fff4e6' }, fillColor: '#6fa8ff', groundColor: '#bfe0ff' });
    this.arena = { x: 0, y: 0, z: 0, r: 10 };
    this.rig = rig;
    const pr = sky.userData.preset;
    // water
    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
        time: { value: 0 }, deep: { value: new THREE.Color('#0b3a6e') }, shallow: { value: new THREE.Color('#2fa6c9') },
        skyTop: { value: new THREE.Color(pr.top) }, skyHor: { value: new THREE.Color(pr.horizon) },
        sunDir: { value: new THREE.Vector3(...pr.sunDir).normalize() }, sunCol: { value: new THREE.Color(pr.sun) }, floeR: { value: RINGS[3] },
      }]),
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(600, 600, 96, 96).rotateX(-Math.PI / 2), this.waterMat);
    water.position.y = WATER_Y;
    scene.add(water);

    // floe chunks
    const snowBase = new THREE.MeshStandardMaterial({ color: 0xd9eaff, roughness: 0.78, normalMap: noiseNormalMap({ scale: 10, strength: 1.6, seed: 11 }), normalScale: new THREE.Vector2(0.55, 0.55) });
    snowBase.normalMap.repeat.set(0.22, 0.22);
    const snowCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSnowW;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvSnowW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vSnowW;
float sh21(vec2 p) { p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
float snoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(sh21(i), sh21(i + vec2(1, 0)), u.x), mix(sh21(i + vec2(0, 1)), sh21(i + vec2(1, 1)), u.x), u.y); }`)
        .replace('#include <color_fragment>', `#include <color_fragment>
{ float n = snoise(vSnowW.xz * 0.45) * 0.65 + snoise(vSnowW.xz * 1.7) * 0.35;
  diffuseColor.rgb *= mix(vec3(0.74, 0.84, 0.97), vec3(1.0), smoothstep(0.25, 0.75, n)); }`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{ vec3 Vs = normalize(cameraPosition - vSnowW);
  vec2 cell = floor(vSnowW.xz * 22.0);
  float h = sh21(cell + floor(Vs.xz * 9.0) * 17.0);
  vec2 f = fract(vSnowW.xz * 22.0) - 0.5;
  float glint = smoothstep(0.9965, 1.0, h) * smoothstep(0.32, 0.0, length(f));
  totalEmissiveRadiance += vec3(0.85, 0.93, 1.0) * glint * 9.0; }`);
    };
    const makeSnowMat = () => {
      const m = snowBase.clone();
      m.customProgramCacheKey = () => 'sumoSnow';
      m.onBeforeCompile = snowCompile;
      return m;
    };
    const iceTex = gradientTexture([[0, '#f4feff'], [0.1, '#8fe6ff'], [0.45, '#20a8e0'], [1, '#0b4f9e']]);
    const iceMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: iceTex, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.06, emissive: 0x0a6a9a, emissiveIntensity: 0.45, envMapIntensity: 0.7, normalMap: noiseNormalMap({ scale: 5, strength: 2.5, seed: 4, ridged: true }) });
    this.chunkMeshes = [];
    const pts = (ring, a0, a1) => {
      const out = [];
      const seg = Math.max(6, Math.round((a1 - a0) * 9));
      if (ring === 0) {
        for (let i = 0; i < 48; i++) { const a = (i / 48) * TAU; const r = this.ringR(1, a); out.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
        return out;
      }
      for (let i = 0; i <= seg; i++) { const a = a0 + ((a1 - a0) * i) / seg; const r = this.ringR(ring + 1, a); out.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
      for (let i = seg; i >= 0; i--) { const a = a0 + ((a1 - a0) * i) / seg; const r = this.ringR(ring, a); out.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
      return out;
    };
    for (const ch of this.chunks) {
      const shape = new THREE.Shape(pts(ch.ring, ch.a0, ch.a1).map((v) => new THREE.Vector2(v.x, -v.y)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.1, bevelSegments: 2, curveSegments: 4 });
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, -1.14, 0);
      // UVs for the side gradient (material 1): v by depth. Caps keep their world-space UVs.
      const uv = geo.attributes.uv, pos = geo.attributes.position;
      for (const gr of geo.groups) {
        if (gr.materialIndex !== 1) continue;
        for (let i = gr.start; i < gr.start + gr.count; i++) uv.setXY(i, 0.5, 1 - clamp(-pos.getY(i) / 1.3, 0, 1));
      }
      geo.computeBoundingSphere();
      const m = new THREE.Mesh(geo, [makeSnowMat(), iceMat]);
      m.castShadow = true; m.receiveShadow = true;
      const cx = Math.cos((ch.a0 + ch.a1) / 2), cz = Math.sin((ch.a0 + ch.a1) / 2);
      const rMid = ch.ring === 0 ? 0 : (RINGS[ch.ring - 1] + RINGS[ch.ring]) / 2;
      ch.cx = cx * rMid; ch.cz = cz * rMid;
      m.userData.base = new THREE.Vector3();
      this.scene.add(m);
      this.chunkMeshes.push(m);
    }
    // icebergs & mountains
    const bergMat = new THREE.MeshStandardMaterial({ color: 0xeaf6ff, roughness: 0.55, flatShading: true });
    const bergBlue = new THREE.MeshStandardMaterial({ color: 0x9fd8f5, roughness: 0.3, flatShading: true, emissive: 0x0a2a48, emissiveIntensity: 0.4 });
    const r = this.rand;
    for (let i = 0; i < 11; i++) {
      const g = new THREE.IcosahedronGeometry(1, 1);
      const pos = g.attributes.position;
      for (let k = 0; k < pos.count; k++) { const v = new THREE.Vector3().fromBufferAttribute(pos, k); v.multiplyScalar(0.75 + r() * 0.5); v.y *= 0.9 + r() * 0.7; pos.setXYZ(k, v.x, v.y, v.z); }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, i % 3 === 0 ? bergBlue : bergMat);
      const a = (i / 11) * TAU + r() * 0.4, d = 30 + r() * 45;
      const s = 2.5 + r() * 6;
      m.scale.set(s * (1 + r() * 0.6), s * (0.7 + r() * 0.9), s);
      m.position.set(Math.cos(a) * d, WATER_Y - s * 0.2, Math.sin(a) * d);
      m.rotation.y = r() * TAU;
      m.castShadow = false; m.receiveShadow = false;
      scene.add(m);
    }
    const mtnMat = new THREE.MeshStandardMaterial({ color: 0xdfe9f7, roughness: 0.9, flatShading: true });
    for (let i = 0; i < 9; i++) {
      const g = new THREE.ConeGeometry(1, 1, 7, 3);
      const pos = g.attributes.position;
      for (let k = 0; k < pos.count; k++) { if (pos.getY(k) > -0.49) { pos.setX(k, pos.getX(k) * (0.8 + r() * 0.4)); pos.setZ(k, pos.getZ(k) * (0.8 + r() * 0.4)); } }
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mtnMat);
      const a = (i / 9) * TAU + r(), d = 170 + r() * 60, s = 40 + r() * 50;
      m.scale.set(s, s * (0.6 + r() * 0.5), s);
      m.position.set(Math.cos(a) * d, WATER_Y + m.scale.y * 0.45, Math.sin(a) * d);
      scene.add(m);
    }
    // snowfall
    const N = Math.round(520 * this.engine.tier.particles);
    const sg = new THREE.BufferGeometry();
    const sp = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { sp[i * 3] = (r() - 0.5) * 50; sp[i * 3 + 1] = r() * 22; sp[i * 3 + 2] = (r() - 0.5) * 50; seed[i] = r(); }
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    this.snowMat = new THREE.ShaderMaterial({ vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false, uniforms: { time: { value: 0 }, size: { value: 3.2 * (this.engine.renderer.bufH / Math.max(1, this.engine.renderer.cssH)) } } });
    const snow = new THREE.Points(sg, this.snowMat); snow.frustumCulled = false;
    scene.add(snow);

    this.addChars();
    this.engine.rig.frameArena(9.9, { pitch: 0.82, fov: 36 });
    this.engine.rig.update(0, true);
    this.engine.rig.lambda = 2.5;
    this.engine.post.params.bloomStrength = 0.32;
    this.engine.post.params.exposure = 0.88;
    this.engine.post.params.contrast = 1.08;
    this.engine.post.params.saturation = 1.12;
    this.engine.post.params.vignette = 0.32;
    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this.world = { ground: (x, z, maxY) => this.groundAt(x, z, maxY), killY: -1.2 };
    this.swimPos = this.players.map(() => null);
  }

  chunkState(ci, t) {
    const cs = this.state.cs[ci];
    if (cs < 0) return { phase: 0, k: 0 };
    const e = t - cs;
    if (e < CRACK_TIME) return { phase: 1, k: e / CRACK_TIME };
    return { phase: 2, k: Math.min(1, (e - CRACK_TIME) / SINK_TIME) };
  }

  groundAt(x, z, maxY) {
    const ci = this.chunkAt(x, z);
    if (ci < 0) return null;
    const st = this.chunkState(ci, this.state.t);
    if (st.phase === 2) return null;
    return 0 <= maxY ? 0 : null;
  }

  // ---------- simulation (host) -------------------------------------------------------------
  step(dt, inputs) {
    const s = this.state;
    // crack schedule
    for (const [ci, t0] of s._sched) {
      if (s.cs[ci] < 0 && s.t >= t0) { s.cs[ci] = s.t; this.emit('crack', ci); }
    }
    for (let ci = 0; ci < s.cs.length; ci++) {
      if (s.cs[ci] >= 0 && s.t - s.cs[ci] >= CRACK_TIME && !(s._sunk && s._sunk[ci])) { (s._sunk ||= [])[ci] = 1; this.emit('sink', ci); }
    }
    const ev = [];
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      if (!p.alive) continue;
      ev.length = 0;
      stepMover(p, inputs[i], dt, this.world, CFG, ev);
      for (const e of ev) {
        if (e === 'dash') this.emit('dash', i);
        if (e === 'fall') { s.out.push(i); this.emit('fall', { i, x: p.x, z: p.z }); }
      }
      // chunk under player is cracking: little shake
    }
    collidePlayers(s.p, CFG, (i, j, strength, att) => this.emit('hit', { i, j, s: Math.round(strength), a: att }));
    const alive = s.p.filter((p) => p.alive).length;
    // effective floe radius for the water foam
    let maxR = RINGS[0];
    for (let ring = 3; ring >= 1; ring--) {
      let base = 0; for (let k = 0; k < ring; k++) base += SECTORS[k];
      let any = false;
      for (let c = 0; c < SECTORS[ring]; c++) if (s.cs[base + c] < 0 || s.t - s.cs[base + c] < CRACK_TIME) { any = true; break; }
      if (any) { maxR = RINGS[ring]; break; }
    }
    s.floeR = maxR;
    if (alive <= 1 && this.n > 1) s.over = true;
    if (alive === 0) s.over = true;
    if (s.t >= DURATION) s.over = true;
  }

  botInput(i, dt) {
    const s = this.state, p = s.p[i], b = this.brains[i];
    if (!p.alive) return null;
    const skill = b.skill;
    const rethink = b.tick(dt);
    const out = { x: 0, y: 0, a: false, b: false, aP: false, bP: false };
    const r = Math.hypot(p.x, p.z) || 1e-6;
    const safeR = this.safeRadius();
    // (re)pick a target: the nearest opponent, with some randomness
    if (rethink || b.mem.target === undefined || !s.p[b.mem.target]?.alive) {
      let best = -1, bd = 1e9;
      for (let j = 0; j < this.n; j++) {
        if (j === i || !s.p[j].alive) continue;
        const d = Math.hypot(s.p[j].x - p.x, s.p[j].z - p.z) + this.simRand() * 3;
        if (d < bd) { bd = d; best = j; }
      }
      b.mem.target = best;
    }
    const chunk = this.chunkAt(p.x, p.z);
    const cracking = chunk >= 0 && s.cs[chunk] >= 0;
    const outV = (p.vx * p.x + p.vz * p.z) / r;          // speed away from the centre
    const margin = 1.6 + skill * 1.2 + (outV > 3 ? 1.5 : 0);
    let gx = 0, gz = 0;
    if (cracking || r > safeR - margin) {
      // back to a personal spot near the centre (so bots don't all clump together)
      const a = b.mem.homeA ?? (b.mem.homeA = this.simRand() * TAU);
      const v = steer(p, Math.cos(a) * 1.4, Math.sin(a) * 1.4, 0.8);
      gx = v.x; gz = v.y;
    } else if (b.mem.target >= 0) {
      const t = s.p[b.mem.target];
      const tr = Math.hypot(t.x, t.z) || 1e-6;
      const ox = t.x / tr, oz = t.z / tr;               // target's outward direction
      const d = Math.hypot(t.x - p.x, t.z - p.z) || 1e-6;
      // approach from the inner side, then shove outward
      const sx = t.x - ox * 1.7, sz = t.z - oz * 1.7;
      const v = Math.hypot(sx - p.x, sz - p.z) > 0.9 && d > 1.3 ? steer(p, sx, sz, 0.6) : steer(p, t.x, t.z, 0.3);
      gx = v.x; gz = v.y;
      if (d < 3.4 && d > 0.9 && p.dcd <= 0 && b.chance(0.05 + skill * 0.16)) {
        const dx = (t.x - p.x) / d, dz = (t.z - p.z) / d;
        const align = dx * ox + dz * oz;                 // > 0: the hit pushes them towards the water
        const reach = CFG.dashSpeed * CFG.dashTime + 2.0;
        const ex = p.x + dx * reach, ez = p.z + dz * reach;
        const safe = Math.hypot(ex, ez) < safeR - 0.4 || b.chance((1 - skill) * 0.2);
        if ((align > 0.25 || skill < 0.35) && safe) { out.a = out.aP = true; out.x = dx; out.y = dz; return out; }
      }
      // sidestep an incoming dash
      if (t.dash > 0 && d < 3.2 && b.chance(skill * 0.5)) { gx = -v.y; gz = v.x; }
    }
    const noise = (1 - skill) * 0.35;
    out.x = clamp(gx + (this.simRand() - 0.5) * noise, -1, 1);
    out.y = clamp(gz + (this.simRand() - 0.5) * noise, -1, 1);
    return out;
  }

  safeRadius() {
    const s = this.state;
    return s.floeR - 0.2;
  }

  // ---------- rendering (all peers) -------------------------------------------------------
  render(dt) {
    const s = this.state;
    const t = s.t;
    this.waterMat.uniforms.time.value += dt;
    this.waterMat.uniforms.floeR.value = damp(this.waterMat.uniforms.floeR.value, s.floeR + 0.4, 2, dt);
    this.snowMat.uniforms.time.value += dt;
    // chunks
    for (let ci = 0; ci < this.chunkMeshes.length; ci++) {
      const m = this.chunkMeshes[ci];
      const st = this.chunkState(ci, t);
      const ch = this.chunks[ci];
      const snow = m.material[0];
      if (st.phase === 0) { m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.visible = true; snow.emissive.setRGB(0, 0, 0); continue; }
      if (st.phase === 1) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 18);
        snow.emissive.setRGB(0.05 + pulse * 0.1, 0.25 + pulse * 0.3, 0.55 + pulse * 0.45).multiplyScalar(0.35 + st.k * 0.5);
        const a = st.k * 0.06;
        m.position.set(Math.sin(t * 40 + ci) * a * 0.6, -st.k * 0.08, Math.cos(t * 37 + ci) * a * 0.6);
        m.rotation.set(Math.sin(t * 31 + ci) * a * 0.25, 0, Math.cos(t * 29 + ci) * a * 0.25);
        m.visible = true;
      } else {
        const k = st.k;
        m.visible = k < 1;
        // tilt outward and sink
        const l = Math.hypot(ch.cx, ch.cz) || 1, dx = ch.cx / l, dz = ch.cz / l;
        m.position.set(dx * k * 1.2, -k * k * 3.2, dz * k * 1.2);
        m.rotation.set(dz * k * 0.6, 0, -dx * k * 0.6);
      }
    }
    // characters
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      const c = this.chars[i];
      if (p.alive) { this.syncChar(i, p, dt); continue; }
      // floating in the water, a bit sad
      if (!this.swimPos[i]) this.swimPos[i] = { x: p.x, z: p.z, t: 0 };
      const sw = this.swimPos[i];
      sw.t += dt;
      const sink = Math.max(0, 1 - sw.t * 1.5);
      c.state.x = sw.x; c.state.z = sw.z;
      c.state.y = WATER_Y - 0.55 - sink * 1.5 + Math.sin(this.time * 2.2 + i) * 0.06;
      c.state.vx = c.state.vz = c.state.vy = 0; c.state.grounded = true; c.state.groundY = null;
      c.state.anim = 'swim';
      c.update(dt, c.state);
    }
    // camera: keep living players framed
    const pts = [];
    for (const p of s.p) if (p.alive) pts.push(p);
    const R = Math.max(4.5, s.floeR + 0.2);
    for (let k = 0; k < 8; k++) { const a = (k / 8) * TAU; pts.push({ x: Math.cos(a) * R, y: 0, z: Math.sin(a) * R }); }
    this.engine.rig.frame(pts, { pitch: 0.82, fov: 36, margin: 0.5, minDist: 11 });
    // music intensity
    if (this.playing && DURATION - t < 15) this.audio?.songIntensity(1);
  }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio;
    switch (type) {
      case 'dash': {
        const p = s.p[d];
        fx.dust(p.x, 0, p.z, 5, 0xffffff, 0.8);
        a?.sfx('dash', { x: p.x });
        break;
      }
      case 'hit': {
        const p1 = s.p[d.i], p2 = s.p[d.j];
        const x = (p1.x + p2.x) / 2, z = (p1.z + p2.z) / 2;
        fx.burst('star', x, 1, z, { count: d.a >= 0 ? 10 : 4, color: 0xffffff, speed: [2, 5], size: [0.25, 0.45], life: [0.25, 0.5], intensity: 2.5 });
        if (d.a >= 0) { this.engine.rig.shake(0.35); a?.sfx('bump', { x, vol: 1 }); this.ctx.app?.input?.rumble?.(this.players[d.a === d.i ? d.j : d.i]?.device, 0.7, 140); }
        else a?.sfx('boing', { x, vol: 0.5 });
        break;
      }
      case 'crack': {
        const ch = this.chunks[d];
        a?.sfx('crack', { x: ch.cx, vol: 0.7 });
        fx.burst('spark', ch.cx, 0.1, ch.cz, { count: 8, color: 0xbfefff, speed: [1, 3], up: 2, size: [0.1, 0.2], life: [0.4, 0.8], gravity: -8, intensity: 1.5 });
        break;
      }
      case 'sink': {
        const ch = this.chunks[d];
        fx.debris(ch.cx, 0.2, ch.cz, { count: 6, color: [0xeaf8ff, 0xa8e2ff], size: [0.2, 0.45], speed: [1, 3], floor: WATER_Y - 0.3 });
        fx.splash(ch.cx, WATER_Y, ch.cz, 0xd9f4ff, 1.2);
        a?.sfx('splashBig', { x: ch.cx, vol: 0.6 });
        break;
      }
      case 'fall': {
        fx.splash(d.x, WATER_Y + 0.05, d.z, 0xd9f4ff, 1.4);
        fx.burst('spark', d.x, WATER_Y, d.z, { count: 20, color: 0xffffff, speed: [3, 7], up: 7, spread: 0.3, size: [0.15, 0.3], life: [0.6, 1.1], gravity: -16, intensity: 1.2 });
        this.engine.rig.shake(0.25);
        a?.sfx('splash', { x: d.x });
        a?.sfx('fallout', { x: d.x, vol: 0.8 });
        this.ctx.app?.ui?.feed(`${this.players[d.i].name} ist baden gegangen!`, this.players[d.i].color);
        break;
      }
      default: break;
    }
  }

  hud() {
    const s = this.state;
    return {
      timer: Math.max(0, DURATION - s.t),
      status: s.p.map((p) => (p.alive ? '' : 'out')),
      scores: s.p.map((p, i) => (p.alive ? '' : `${this.n - s.out.indexOf(i)}.`)),
    };
  }

  finishText() {
    const s = this.state;
    const alive = s.p.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
    if (alive.length === 1) return `${this.players[alive[0]].name} gewinnt!`;
    return 'Zeit um!';
  }

  results() {
    const s = this.state;
    const survivors = s.p.map((p, i) => (p.alive ? i : -1)).filter((i) => i >= 0);
    return Minigame.rankByElimination(this.n, s.out, survivors);
  }
}
