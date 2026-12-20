// Instanced billboard particles (sparks, smoke, confetti, stars), 3D debris chunks and ground rings.
// All simulation on the CPU in typed arrays; one draw call per particle family.
import * as THREE from 'three';
import { TAU } from './util.js';

function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

const TEX = {};
function getTex(kind) {
  if (TEX[kind]) return TEX[kind];
  let t;
  if (kind === 'soft') t = canvasTex(64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.85)');
    gr.addColorStop(0.6, 'rgba(255,255,255,0.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  else if (kind === 'smoke') t = canvasTex(128, (g, s) => {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * TAU, r = s * (0.12 + 0.1 * Math.sin(i * 3.7));
      const x = s / 2 + Math.cos(a) * r * 0.8, y = s / 2 + Math.sin(a) * r * 0.8;
      const gr = g.createRadialGradient(x, y, 0, x, y, s * 0.3);
      gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }
  });
  else if (kind === 'star') t = canvasTex(64, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.15, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.beginPath(); g.ellipse(s / 2, s / 2, s * 0.48, s * 0.05, 0, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(s / 2, s / 2, s * 0.05, s * 0.48, 0, 0, TAU); g.fill();
  });
  else if (kind === 'rect') t = canvasTex(32, (g, s) => {
    g.fillStyle = '#fff'; const m = 3; g.beginPath(); g.roundRect(m, m * 2, s - m * 2, s - m * 4, 3); g.fill();
  });
  else if (kind === 'ring') t = canvasTex(128, (g, s) => {
    const gr = g.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.85, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, s, s);
  });
  TEX[kind] = t;
  return t;
}

const PVERT = /* glsl */`
attribute vec3 iPos; attribute vec4 iColor; attribute vec3 iSR;
varying vec2 vUv; varying vec4 vColor;
void main() {
  vUv = uv; vColor = iColor;
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
  float c = cos(iSR.z), s = sin(iSR.z);
  vec2 q = position.xy * iSR.xy;
  mv.xy += vec2(q.x * c - q.y * s, q.x * s + q.y * c);
  gl_Position = projectionMatrix * mv;
}`;
const PFRAG = /* glsl */`
uniform sampler2D map;
varying vec2 vUv; varying vec4 vColor;
void main() {
  vec4 t = texture2D(map, vUv);
  gl_FragColor = vec4(vColor.rgb * t.rgb, vColor.a * t.a);
  if (gl_FragColor.a < 0.004) discard;
}`;

class BillboardSystem {
  constructor(max, texKind, blending, flip = false) {
    this.max = max; this.n = 0; this.flip = flip;
    const F = (k) => new Float32Array(max * k);
    this.p = F(3); this.v = F(3); this.life = F(1); this.maxLife = F(1);
    this.s0 = F(1); this.s1 = F(1); this.c = F(3); this.a0 = F(1); this.a1 = F(1);
    this.rot = F(1); this.rotV = F(1); this.grav = F(1); this.drag = F(1); this.ph = F(1); this.phV = F(1); this.floor = F(1);
    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    geo.index = quad.index; geo.setAttribute('position', quad.attributes.position); geo.setAttribute('uv', quad.attributes.uv);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSR = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', this.aPos); geo.setAttribute('iColor', this.aCol); geo.setAttribute('iSR', this.aSR);
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      vertexShader: PVERT, fragmentShader: PFRAG, uniforms: { map: { value: getTex(texKind) } },
      transparent: true, depthWrite: false, blending: blending === 'add' ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = blending === 'add' ? 20 : 10;
  }
  spawn(o) {
    let i;
    if (this.n < this.max) i = this.n++;
    else i = Math.floor(Math.random() * this.max); // overwrite a random live particle
    const i3 = i * 3;
    this.p[i3] = o.x; this.p[i3 + 1] = o.y; this.p[i3 + 2] = o.z;
    this.v[i3] = o.vx; this.v[i3 + 1] = o.vy; this.v[i3 + 2] = o.vz;
    this.life[i] = this.maxLife[i] = o.life;
    this.s0[i] = o.s0; this.s1[i] = o.s1;
    this.c[i3] = o.r; this.c[i3 + 1] = o.g; this.c[i3 + 2] = o.b;
    this.a0[i] = o.a0; this.a1[i] = o.a1;
    this.rot[i] = o.rot; this.rotV[i] = o.rotV; this.grav[i] = o.grav; this.drag[i] = o.drag;
    this.ph[i] = Math.random() * TAU; this.phV[i] = o.phV || 0; this.floor[i] = o.floor ?? -1e9;
  }
  kill(i) {
    const j = --this.n;
    if (i === j) return;
    const c3 = (arr) => { arr[i * 3] = arr[j * 3]; arr[i * 3 + 1] = arr[j * 3 + 1]; arr[i * 3 + 2] = arr[j * 3 + 2]; };
    c3(this.p); c3(this.v); c3(this.c);
    for (const a of [this.life, this.maxLife, this.s0, this.s1, this.a0, this.a1, this.rot, this.rotV, this.grav, this.drag, this.ph, this.phV, this.floor]) a[i] = a[j];
  }
  update(dt) {
    const { p, v } = this;
    for (let i = 0; i < this.n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.kill(i); i--; continue; }
      const i3 = i * 3;
      const dr = Math.exp(-this.drag[i] * dt);
      v[i3] *= dr; v[i3 + 1] = v[i3 + 1] * dr + this.grav[i] * dt; v[i3 + 2] *= dr;
      p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
      if (p[i3 + 1] < this.floor[i]) { p[i3 + 1] = this.floor[i]; v[i3 + 1] *= -0.3; v[i3] *= 0.6; v[i3 + 2] *= 0.6; }
      this.rot[i] += this.rotV[i] * dt;
      this.ph[i] += this.phV[i] * dt;
    }
    const P = this.aPos.array, C = this.aCol.array, S = this.aSR.array;
    for (let i = 0; i < this.n; i++) {
      const t = 1 - this.life[i] / this.maxLife[i];
      const i3 = i * 3, i4 = i * 4;
      P[i3] = p[i3]; P[i3 + 1] = p[i3 + 1]; P[i3 + 2] = p[i3 + 2];
      let a = this.a0[i] + (this.a1[i] - this.a0[i]) * t;
      if (t < 0.08) a *= t / 0.08;
      let sz = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      let shade = 1, sx = sz;
      if (this.flip) { const f = Math.cos(this.ph[i]); sx = sz * Math.max(0.12, Math.abs(f)); shade = 0.55 + 0.45 * Math.abs(f); }
      C[i4] = this.c[i3] * shade; C[i4 + 1] = this.c[i3 + 1] * shade; C[i4 + 2] = this.c[i3 + 2] * shade; C[i4 + 3] = a;
      S[i3] = sx; S[i3 + 1] = this.flip ? sz * 0.6 : sz; S[i3 + 2] = this.rot[i];
    }
    this.mesh.geometry.instanceCount = this.n;
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSR.needsUpdate = true;
    this.aPos.clearUpdateRanges(); this.aPos.addUpdateRange(0, this.n * 3);
    this.aCol.clearUpdateRanges(); this.aCol.addUpdateRange(0, this.n * 4);
    this.aSR.clearUpdateRanges(); this.aSR.addUpdateRange(0, this.n * 3);
  }
  clear() { this.n = 0; this.mesh.geometry.instanceCount = 0; }
}

// Physical chunks (ice, rock, wood) as one InstancedMesh.
class DebrisSystem {
  constructor(max) {
    this.max = max; this.n = 0;
    const geo = new THREE.IcosahedronGeometry(0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.0, flatShading: true });
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.castShadow = false;
    this.items = [];
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._s = new THREE.Vector3(); this._p = new THREE.Vector3();
    this._c = new THREE.Color();
  }
  spawn(o) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push({ ...o, rx: Math.random() * TAU, ry: Math.random() * TAU, rz: 0 });
  }
  update(dt) {
    const items = this.items;
    for (let i = items.length - 1; i >= 0; i--) {
      const d = items[i];
      d.life -= dt;
      if (d.life <= 0) { items.splice(i, 1); continue; }
      d.vy += d.grav * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.y < d.floor + d.size * 0.4) {
        d.y = d.floor + d.size * 0.4;
        if (d.vy < 0) d.vy *= -0.35; d.vx *= 0.7; d.vz *= 0.7; d.spin *= 0.7;
      }
      d.rx += d.spin * dt; d.ry += d.spin * 0.7 * dt;
    }
    for (let i = 0; i < items.length; i++) {
      const d = items[i];
      const s = d.size * Math.min(1, d.life / 0.4);
      this._e.set(d.rx, d.ry, d.rz); this._q.setFromEuler(this._e);
      this._m.compose(this._p.set(d.x, d.y, d.z), this._q, this._s.set(s, s * 0.8, s));
      this.mesh.setMatrixAt(i, this._m);
      this.mesh.setColorAt(i, this._c.set(d.color));
    }
    this.mesh.count = items.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  clear() { this.items.length = 0; this.mesh.count = 0; }
}

// Flat expanding rings / splats lying on a surface.
class RingSystem {
  constructor(max) {
    this.pool = []; this.live = [];
    this.group = new THREE.Group();
    this.geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < max; i++) {
      const m = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ map: getTex('ring'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      m.visible = false; m.renderOrder = 15;
      this.group.add(m); this.pool.push(m);
    }
  }
  spawn(x, y, z, color, size, life, additive = true) {
    const m = this.pool.pop() || this.live.shift()?.m;
    if (!m) return;
    m.material.color.set(color);
    m.material.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
    m.position.set(x, y, z); m.visible = true;
    this.live.push({ m, t: 0, life, size });
  }
  update(dt) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const r = this.live[i];
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) { r.m.visible = false; this.pool.push(r.m); this.live.splice(i, 1); continue; }
      const s = r.size * (0.2 + 0.8 * (1 - (1 - k) ** 3));
      r.m.scale.set(s, 1, s);
      r.m.material.opacity = (1 - k) * (1 - k);
    }
  }
  clear() { for (const r of this.live) { r.m.visible = false; this.pool.push(r.m); } this.live.length = 0; }
}

const _c = new THREE.Color();
const rand = (a, b) => a + Math.random() * (b - a);
const rv = (v) => (Array.isArray(v) ? rand(v[0], v[1]) : v);

export class FX {
  constructor(scale = 1) {
    this.scale = scale;
    this.group = new THREE.Group();
    this.sparks = new BillboardSystem(Math.round(1400 * Math.max(0.5, scale)), 'soft', 'add');
    this.stars = new BillboardSystem(400, 'star', 'add');
    this.smoke = new BillboardSystem(Math.round(500 * Math.max(0.5, scale)), 'smoke', 'normal');
    this.confettiSys = new BillboardSystem(Math.round(900 * Math.max(0.5, scale)), 'rect', 'normal', true);
    this.debrisSys = new DebrisSystem(220);
    this.rings = new RingSystem(24);
    this.group.add(this.smoke.mesh, this.confettiSys.mesh, this.sparks.mesh, this.stars.mesh, this.debrisSys.mesh, this.rings.group);
  }
  attach(scene) { scene.add(this.group); }
  clear() { this.sparks.clear(); this.stars.clear(); this.smoke.clear(); this.confettiSys.clear(); this.debrisSys.clear(); this.rings.clear(); }
  update(dt) {
    this.sparks.update(dt); this.stars.update(dt); this.smoke.update(dt); this.confettiSys.update(dt); this.debrisSys.update(dt); this.rings.update(dt);
  }
  n(count) { return Math.max(1, Math.round(count * this.scale)); }

  // Generic burst. dir: optional {x,y,z} bias; spread 0..1 (1 = full sphere)
  burst(kind, x, y, z, o = {}) {
    const sys = kind === 'smoke' ? this.smoke : kind === 'star' ? this.stars : this.sparks;
    const count = this.n(o.count ?? 16);
    const colors = Array.isArray(o.color) ? o.color : [o.color ?? 0xffffff];
    const intensity = o.intensity ?? (kind === 'smoke' ? 1 : 2.2);
    for (let i = 0; i < count; i++) {
      _c.set(colors[i % colors.length]);
      const th = Math.random() * TAU;
      const up = o.up ?? 0.6;
      const phi = Math.acos(1 - Math.random() * (1 + (o.spread ?? 1)));
      const sp = rv(o.speed ?? [2, 6]);
      let dx = Math.sin(phi) * Math.cos(th), dy = Math.cos(phi), dz = Math.sin(phi) * Math.sin(th);
      if (o.flat) { dy = Math.abs(dy) * 0.25; }
      sys.spawn({
        x: x + rv(o.jitter ?? 0) * (Math.random() - 0.5), y: y + rv(o.jitterY ?? 0) * Math.random(), z: z + rv(o.jitter ?? 0) * (Math.random() - 0.5),
        vx: dx * sp + (o.dir?.x || 0), vy: dy * sp * (o.vyScale ?? 1) + up + (o.dir?.y || 0), vz: dz * sp + (o.dir?.z || 0),
        life: rv(o.life ?? [0.4, 0.9]), s0: rv(o.size ?? [0.15, 0.35]), s1: rv(o.sizeEnd ?? 0.02),
        r: _c.r * intensity, g: _c.g * intensity, b: _c.b * intensity,
        a0: o.alpha ?? 1, a1: o.alphaEnd ?? 0, rot: Math.random() * TAU, rotV: rand(-2, 2),
        grav: o.gravity ?? -6, drag: o.drag ?? 1.2, floor: o.floor,
      });
    }
  }
  // Soft dust puff at feet
  dust(x, y, z, count = 6, color = 0xe8e2d6, scale = 1) {
    this.burst('smoke', x, y + 0.1, z, { count, color, speed: [0.6 * scale, 1.8 * scale], up: 0.4, flat: true, size: [0.35 * scale, 0.6 * scale], sizeEnd: 1.1 * scale, life: [0.45, 0.8], alpha: 0.55, gravity: 0.4, drag: 3, intensity: 1 });
  }
  smokePuff(x, y, z, count = 10, color = 0x666677, scale = 1) {
    this.burst('smoke', x, y, z, { count, color, speed: [0.5, 2.5], up: 1.2, size: [0.6 * scale, 1.0 * scale], sizeEnd: 2.4 * scale, life: [0.9, 1.8], alpha: 0.7, gravity: 0.8, drag: 1.5, intensity: 1 });
  }
  sparkle(x, y, z, color = 0xffe680, count = 10) {
    this.burst('star', x, y, z, { count, color, speed: [1, 3.5], up: 1, size: [0.25, 0.5], sizeEnd: 0, life: [0.35, 0.7], gravity: -2, drag: 2, intensity: 3 });
  }
  explosion(x, y, z, scale = 1) {
    this.burst('spark', x, y, z, { count: 40, color: [0xffdd66, 0xff8833, 0xffffff], speed: [4 * scale, 12 * scale], up: 2, size: [0.25, 0.6], sizeEnd: 0.02, life: [0.4, 0.9], gravity: -10, drag: 1.5, intensity: 4 });
    this.burst('smoke', x, y, z, { count: 14, color: [0xffaa55, 0x553322], speed: [1, 4 * scale], up: 2, size: [1.0 * scale, 1.6 * scale], sizeEnd: 3.5 * scale, life: [0.7, 1.4], alpha: 0.85, gravity: 1.5, drag: 2.5, intensity: 1.3 });
    this.rings.spawn(x, y + 0.05, z, 0xffaa55, 7 * scale, 0.5);
  }
  splash(x, y, z, color = 0xbfe8ff, scale = 1) {
    this.burst('spark', x, y, z, { count: 30, color: [color, 0xffffff], speed: [2, 6 * scale], up: 5 * scale, spread: 0.4, size: [0.12, 0.28], sizeEnd: 0.05, life: [0.5, 1.0], gravity: -14, drag: 0.6, intensity: 1.3 });
    this.rings.spawn(x, y + 0.02, z, 0xffffff, 4 * scale, 0.9);
  }
  confetti(x, y, z, count = 80, colors = [0xff4d5a, 0xffd23f, 0x3d8bff, 0x3ccf6e, 0xff6bc1, 0xa66bff], o = {}) {
    const n = this.n(count);
    for (let i = 0; i < n; i++) {
      _c.set(colors[i % colors.length]);
      const th = Math.random() * TAU, sp = rand(o.speedMin ?? 3, o.speedMax ?? 9);
      const phi = Math.acos(1 - Math.random() * (o.spread ?? 0.6));
      this.confettiSys.spawn({
        x, y, z, vx: Math.sin(phi) * Math.cos(th) * sp, vy: Math.cos(phi) * sp + (o.up ?? 2), vz: Math.sin(phi) * Math.sin(th) * sp,
        life: rand(2.5, 4.5), s0: rand(0.16, 0.26), s1: rand(0.14, 0.22), r: _c.r * 1.1, g: _c.g * 1.1, b: _c.b * 1.1,
        a0: 1, a1: 0.9, rot: Math.random() * TAU, rotV: rand(-5, 5), grav: -5, drag: 1.6, phV: rand(6, 14), floor: o.floor,
      });
    }
  }
  debris(x, y, z, o = {}) {
    const count = this.n(o.count ?? 8);
    const colors = Array.isArray(o.color) ? o.color : [o.color ?? 0xffffff];
    for (let i = 0; i < count; i++) {
      const th = Math.random() * TAU, sp = rv(o.speed ?? [2, 5]);
      this.debrisSys.spawn({
        x: x + (Math.random() - 0.5) * (o.jitter ?? 0.5), y, z: z + (Math.random() - 0.5) * (o.jitter ?? 0.5),
        vx: Math.cos(th) * sp, vy: rv(o.up ?? [3, 6]), vz: Math.sin(th) * sp,
        size: rv(o.size ?? [0.15, 0.35]), color: colors[i % colors.length], life: rv(o.life ?? [1.2, 2.2]),
        grav: o.gravity ?? -18, floor: o.floor ?? -100, spin: rand(4, 10),
      });
    }
  }
  ring(x, y, z, color = 0xffffff, size = 3, life = 0.6) { this.rings.spawn(x, y, z, color, size, life); }
}
