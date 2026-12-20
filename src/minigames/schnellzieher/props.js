// Schnellzieher: interactive props (arch with tin cans, flip sign, crow, tumbleweed, corks, pistols, dust).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { canvasTexture } from '../../engine/materials.js';
import { TAU, clamp, damp } from '../../engine/util.js';

export const BEAM_Y = 3.22, ARCH_Z = 1.9;
const rb = (w, h, d, r = 0.04) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
const std = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, ...o });
const mesh = (g, m, cast = true) => { const x = new THREE.Mesh(g, m); x.castShadow = cast; x.receiveShadow = true; return x; };

// ---- arch with one tin can per player ---------------------------------------------------------
export function makeArch(scene, xs, colors) {
  const wood = std(0xa8703c, { roughness: 0.8 }), dark = std(0x6a4226, { roughness: 0.85 });
  const half = Math.max(...xs.map(Math.abs)) + 1.7;
  const g = new THREE.Group();
  g.position.z = ARCH_Z;
  for (const s of [-1, 1]) {
    const post = mesh(rb(0.34, BEAM_Y, 0.34, 0.08), wood); post.position.set(s * half, BEAM_Y / 2, 0); g.add(post);
    const foot = mesh(rb(0.7, 0.18, 0.7, 0.06), dark); foot.position.set(s * half, 0.09, 0); g.add(foot);
    const brace = mesh(rb(0.16, 1.1, 0.16, 0.04), dark); brace.position.set(s * (half - 0.45), BEAM_Y - 0.5, 0); brace.rotation.z = s * 0.7; g.add(brace);
  }
  const beam = mesh(rb(half * 2 + 0.9, 0.3, 0.46, 0.08), wood); beam.position.y = BEAM_Y - 0.15; g.add(beam);
  const trim = mesh(rb(half * 2 + 0.95, 0.07, 0.5, 0.03), dark); trim.position.y = BEAM_Y - 0.33; g.add(trim);
  scene.add(g);
  // cans
  const canGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.42, 20);
  const rimGeo = new THREE.TorusGeometry(0.2, 0.025, 6, 20).rotateX(Math.PI / 2);
  const tin = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.6 });
  const cans = xs.map((x, i) => {
    const c = new THREE.Group();
    const body = mesh(canGeo, new THREE.MeshStandardMaterial({ color: colors[i], roughness: 0.35, metalness: 0.4 }));
    body.position.y = 0.21;
    const r1 = mesh(rimGeo, tin, false); r1.position.y = 0.42;
    const r2 = mesh(rimGeo, tin, false); r2.position.y = 0.01;
    const band = mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.1, 20), std(0xfff3d6, { roughness: 0.5 }), false); band.position.y = 0.22;
    c.add(body, r1, r2, band);
    c.position.set(x, BEAM_Y, ARCH_Z);
    scene.add(c);
    return c;
  });
  return { group: g, cans };
}

// ---- flip sign: "WARTE..." (red) / "JETZT!" (green) ------------------------------------------
function signFace(id, text, bg, fg) {
  return canvasTexture(id, [512, 200], (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,255,255,0.28)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(14, 14, w - 28, h - 28);
    g.fillStyle = fg; g.font = `700 ${text.length > 6 ? 84 : 112}px Fredoka, 'Arial Rounded MT Bold', sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 8; g.shadowOffsetY = 5;
    g.fillText(text, w / 2, h / 2 + 8);
  });
}
export function makeSign(scene, y = 5.0) {
  const g = new THREE.Group();
  g.position.set(0, y, ARCH_Z);
  const wood = std(0x7a4a28), dark = std(0x4a2e1a);
  const W = 3.3, H = 1.5;
  for (const s of [-1, 1]) {
    const bar = mesh(rb(0.16, H, 0.2, 0.05), wood); bar.position.set(s * (W / 2 - 0.08), 0, 0); g.add(bar);
    const sl = y - H / 2 - BEAM_Y + 0.1; const strut = mesh(rb(0.14, sl, 0.14, 0.04), dark); strut.position.set(s * 1.2, -H / 2 - sl / 2 + 0.05, -0.02); g.add(strut);
  }
  for (const s of [-1, 1]) { const bar = mesh(rb(W, 0.16, 0.2, 0.05), wood); bar.position.set(0, s * (H / 2 - 0.08), 0); g.add(bar); }
  const flap = new THREE.Group(); g.add(flap);
  const fw = W - 0.34, fh = H - 0.34;
  const front = mesh(new THREE.PlaneGeometry(fw, fh), new THREE.MeshStandardMaterial({ map: signFace('szWarte', 'WARTE…', '#c0402c', '#fff0c8'), roughness: 0.55, emissive: 0xff5030, emissiveMap: signFace('szWarte', 'WARTE…', '#c0402c', '#fff0c8'), emissiveIntensity: 0.25 }), false);
  front.position.z = 0.03;
  const gMap = signFace('szJetzt', 'JETZT!', '#26b04a', '#ffffff');
  const back = mesh(new THREE.PlaneGeometry(fw, fh), new THREE.MeshStandardMaterial({ map: gMap, roughness: 0.5, emissive: 0xffffff, emissiveMap: gMap, emissiveIntensity: 0.9 }), false);
  back.position.z = -0.03; back.rotation.x = Math.PI;
  const core = mesh(new THREE.BoxGeometry(fw, fh, 0.05), dark, false);
  flap.add(core, front, back);
  // marquee bulbs around the frame
  const bulbGeo = new THREE.SphereGeometry(0.07, 8, 6);
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffa030, emissiveIntensity: 1.0 });
  const bulbs = [];
  const nx = 11, ny = 4;
  const add = (x, yy) => { const b = new THREE.Mesh(bulbGeo, bulbMat); b.position.set(x, yy, 0.12); g.add(b); bulbs.push(b); };
  for (let k = 0; k < nx; k++) { const x = -W / 2 + 0.1 + (W - 0.2) * k / (nx - 1); add(x, H / 2 + 0.02); add(x, -H / 2 - 0.02); }
  for (let k = 1; k < ny; k++) { const yy = -H / 2 + H * k / ny; add(-W / 2 - 0.0, yy); add(W / 2, yy); }
  scene.add(g);
  const sign = { group: g, flap, flip: 0, bulbMat, bulbs, top: y + H / 2 + 0.12, twitch: 0, W, H };
  sign.update = (dt, t, target, mode) => {
    // target 0 = WARTE, 1 = JETZT ; mode 0 tension, 1 signal
    sign.flip = damp(sign.flip, target, target > sign.flip ? 26 : 8, dt);
    sign.twitch = Math.max(0, sign.twitch - dt * 3);
    flap.rotation.x = sign.flip * Math.PI + Math.sin(sign.twitch * 22) * 0.35 * sign.twitch;
    if (mode) { bulbMat.emissive.setRGB(0.3, 1.0, 0.35); bulbMat.emissiveIntensity = 2.6 + Math.sin(t * 40) * 0.8; }
    else { bulbMat.emissive.setRGB(1.0, 0.62, 0.2); bulbMat.emissiveIntensity = 1.2 + Math.sin(t * 3) * 0.25; }
  };
  return sign;
}

// ---- crow ---------------------------------------------------------------------------------------
export function makeCrow(scene) {
  const g = new THREE.Group();
  const black = std(0x23202c, { roughness: 0.45 });
  const body = mesh(new THREE.SphereGeometry(0.28, 14, 10), black, false); body.scale.set(0.8, 0.75, 1.15);
  const head = mesh(new THREE.SphereGeometry(0.17, 12, 10), black, false); head.position.set(0, 0.2, 0.28);
  const beak = mesh(new THREE.ConeGeometry(0.06, 0.2, 8), std(0xffb020), false); beak.rotation.x = Math.PI / 2; beak.position.set(0, 0.18, 0.5);
  const eyeM = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pupM = new THREE.MeshBasicMaterial({ color: 0x111111 });
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), eyeM); e.position.set(s * 0.1, 0.25, 0.4);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 5), pupM); p.position.set(s * 0.11, 0.25, 0.44);
    g.add(e, p);
  }
  const tail = mesh(rb(0.22, 0.04, 0.42, 0.02), black, false); tail.position.set(0, 0.0, -0.4); tail.rotation.x = 0.25;
  const wings = [-1, 1].map((s) => {
    const w = new THREE.Group(); w.position.set(s * 0.2, 0.08, 0.02);
    const m = mesh(rb(0.7, 0.04, 0.34, 0.02), black, false); m.position.x = s * 0.35; w.add(m); g.add(w); return w;
  });
  g.add(body, head, beak, tail);
  g.visible = false;
  scene.add(g);
  const c = { group: g, t: -1, perch: [0, 0, 0] };
  const P0 = new THREE.Vector3(-13, 9, 4), P3 = new THREE.Vector3(14, 11, -2);
  c.start = (perch) => { c.t = 0; c.perch = perch; };
  c.update = (dt) => {
    if (c.t < 0) { g.visible = false; return; }
    c.t += dt; const t = c.t;
    const IN = 1.5, STAY = 1.5, OUT = 1.3;
    g.visible = true;
    const pp = c.perch;
    if (t < IN) {
      const u = t / IN, e = 1 - (1 - u) * (1 - u);
      g.position.set(P0.x + (pp[0] - P0.x) * e, P0.y + (pp[1] - P0.y) * e + Math.sin(u * Math.PI) * 1.0 * (1 - u), P0.z + (pp[2] - P0.z) * e);
      g.rotation.set(-0.3 * (1 - u), Math.atan2(pp[0] - P0.x, pp[2] - P0.z), 0);
      const f = Math.sin(t * 30) * (1 - u * 0.6);
      wings[0].rotation.z = f * 0.9; wings[1].rotation.z = -f * 0.9;
    } else if (t < IN + STAY) {
      const u = t - IN;
      g.position.set(pp[0], pp[1] + Math.abs(Math.sin(u * 5)) * 0.04, pp[2]);
      g.rotation.set(0, 0.2 + Math.sin(u * 3) * 0.5, 0);
      wings[0].rotation.z = -0.9; wings[1].rotation.z = 0.9;
    } else if (t < IN + STAY + OUT) {
      const u = (t - IN - STAY) / OUT, e = u * u;
      g.position.set(pp[0] + (P3.x - pp[0]) * e, pp[1] + (P3.y - pp[1]) * e + Math.sin(u * 3) * 0.2, pp[2] + (P3.z - pp[2]) * e);
      g.rotation.set(-0.3, Math.atan2(P3.x - pp[0], P3.z - pp[2]), 0);
      const f = Math.sin(t * 34);
      wings[0].rotation.z = f * 0.9; wings[1].rotation.z = -f * 0.9;
    } else { c.t = -1; g.visible = false; }
  };
  return c;
}

// ---- tumbleweed ---------------------------------------------------------------------------------
export function makeTumbleweed(scene) {
  const g = new THREE.Group();
  const wm = new THREE.MeshStandardMaterial({ color: 0xb08850, roughness: 0.9, wireframe: true });
  const a = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), wm);
  const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), wm); b.rotation.set(0.7, 0.3, 1.1);
  const c = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 0), wm); c.rotation.set(1.7, 0.9, 0.2);
  a.castShadow = true;
  g.add(a, b, c); g.visible = false; scene.add(g);
  const tw = { group: g, t: -1, dir: 1, z: 4.2, spin: 0 };
  tw.start = (dir, z = 4.2) => { tw.t = 0; tw.dir = dir; tw.z = z; };
  tw.update = (dt, dust) => {
    if (tw.t < 0) { g.visible = false; return; }
    tw.t += dt; g.visible = true;
    const sp = 5.2, x = -16 * tw.dir + tw.dir * sp * tw.t;
    if (Math.abs(x) > 17) { tw.t = -1; g.visible = false; return; }
    tw.spin += dt * sp / 0.55 * tw.dir;
    g.position.set(x, 0.55 + Math.abs(Math.sin(tw.t * 2.6)) * 0.35, tw.z);
    g.rotation.set(0.2, 0, -tw.spin);
    if (dust && Math.random() < dt * 14) dust(x, 0.1, tw.z);
  };
  return tw;
}

// ---- pistol (child of the right arm pivot) ------------------------------------------------------
export function makePistol(color) {
  const g = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: 0xc9ced8, roughness: 0.28, metalness: 0.8 });
  const grip = std(0x7a4a28, { roughness: 0.6 });
  const barrel = mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.34, 10), steel, false); barrel.position.set(0, -0.42, 0.04);
  const cork = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 10), std(0xd9a46a), false); cork.position.set(0, -0.6, 0.04);
  const body = mesh(rb(0.09, 0.16, 0.1, 0.03), steel, false); body.position.set(0, -0.3, 0.04);
  const handle = mesh(rb(0.075, 0.17, 0.09, 0.03), grip, false); handle.position.set(0, -0.2, -0.0); handle.rotation.x = -0.35;
  const dot = mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.6 }), false); dot.position.set(0.05, -0.3, 0.04);
  g.add(barrel, cork, body, handle, dot);
  return g;
}

// ---- cork projectile pool -----------------------------------------------------------------------
export function makeCorks(scene, n) {
  const geo = new THREE.CylinderGeometry(0.06, 0.07, 0.11, 10);
  const mat = std(0xdeaa6c, { roughness: 0.8 });
  const out = [];
  for (let i = 0; i < n; i++) { const m = mesh(geo, mat, false); m.visible = false; scene.add(m); out.push({ m, t: -1, from: new THREE.Vector3(), to: new THREE.Vector3() }); }
  return out;
}

// ---- dust motes + sparkling air -----------------------------------------------------------------
export function makeDust(scene, particles = 1) {
  const N = Math.round(150 * particles);
  const pos = new Float32Array(N * 3), seed = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 30; pos[i * 3 + 1] = 0.3 + Math.random() * 7; pos[i * 3 + 2] = -4 + Math.random() * 14; seed[i] = Math.random() * TAU; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color: 0xffe2b0, size: 0.07, transparent: true, opacity: 0.7, depthWrite: false, sizeAttenuation: true });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false;
  scene.add(pts);
  return {
    pts,
    update(dt, t, gust = 0) {
      const a = geo.attributes.position.array;
      for (let i = 0; i < N; i++) {
        a[i * 3] += (0.35 + gust * 3.0 + Math.sin(t * 0.7 + seed[i]) * 0.15) * dt;
        a[i * 3 + 1] += Math.sin(t * 0.9 + seed[i] * 3) * 0.12 * dt;
        if (a[i * 3] > 15) a[i * 3] -= 30;
      }
      geo.attributes.position.needsUpdate = true;
    },
  };
}
export { clamp };
