// Turbo-Kart: the cute toy kart model. Paint parts are merged per kart with baked vertex colours
// (one draw call), chrome / lights are shared, wheels of all karts live in one InstancedMesh.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';

const _c = new THREE.Color();

// Non-indexed geometry with position/normal/color only (so that everything merges).
export function prep(g, color = 0xffffff, keepUv = false) {
  let geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && !(keepUv && k === 'uv')) geo.deleteAttribute(k);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  _c.set(color);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
export const merge = (list) => mergeGeometries(list, false);

const rbox = (w, h, d, r, x, y, z, seg = 3) => new RoundedBoxGeometry(w, h, d, seg, r).translate(x, y, z);

// Wheel layout (local kart space, +z forward)
export const WHEELS = [
  { x: -0.74, z: 0.74, r: 0.27, w: 0.26, front: true },
  { x: 0.74, z: 0.74, r: 0.27, w: 0.26, front: true },
  { x: -0.76, z: -0.7, r: 0.32, w: 0.32, front: false },
  { x: 0.76, z: -0.7, r: 0.32, w: 0.32, front: false },
];
export const SEAT = { x: 0, y: 0.1, z: -0.22 };      // character root position in the kart
export const EXHAUST = [{ x: -0.2, y: 0.52, z: -1.3 }, { x: 0.2, y: 0.52, z: -1.3 }];

function tireGeometry() {
  // lathe a rounded rectangle cross-section around the axle (y axis), then turn the axle to x
  const R = 1, W = 1, ri = 0.5, rr = 0.24;
  const pts = [];
  pts.push(new THREE.Vector2(ri, -W / 2));
  const corner = (cx, cy, a0) => { for (let k = 0; k <= 4; k++) { const a = a0 + (k / 4) * (Math.PI / 2); pts.push(new THREE.Vector2(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr)); } };
  corner(R - rr, -W / 2 + rr, -Math.PI / 2);
  corner(R - rr, W / 2 - rr, 0);
  pts.push(new THREE.Vector2(ri, W / 2));
  const g = new THREE.LatheGeometry(pts, 18);
  g.rotateZ(Math.PI / 2);
  return g;
}

// One unit wheel (radius 1, width 1) with tyre (dark) and rim/hub (white -> tinted per instance).
export function wheelGeometry() {
  const tire = prep(tireGeometry(), 0x26262e);
  const rimA = prep(new THREE.CylinderGeometry(0.56, 0.56, 0.9, 16).rotateZ(Math.PI / 2), 0xffffff);
  const hub = prep(new THREE.SphereGeometry(0.3, 12, 8).scale(0.6, 1, 1).translate(0.45, 0, 0), 0xffffff);
  const hub2 = prep(new THREE.SphereGeometry(0.3, 12, 8).scale(0.6, 1, 1).translate(-0.45, 0, 0), 0xffffff);
  // tread blocks so the spin is readable
  const blocks = [];
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    blocks.push(prep(new THREE.BoxGeometry(0.62, 0.12, 0.22).translate(0, 1.0, 0).rotateX(a), 0x1a1a20));
  }
  return merge([tire, rimA, hub, hub2, ...blocks]);
}

// Paint geometry for one kart (baked colours).
export function kartPaintGeometry(hex, darkHex) {
  const col = new THREE.Color(hex);
  const light = col.clone().lerp(new THREE.Color(0xffffff), 0.55);
  const parts = [
    // main tub
    prep(rbox(1.16, 0.44, 1.5, 0.2, 0, 0.42, -0.12), col),
    // nose (bulbous)
    prep(new THREE.SphereGeometry(0.5, 22, 14).scale(0.98, 0.52, 0.95).translate(0, 0.36, 0.72), col),
    // white racing stripe over the nose
    prep(new THREE.SphereGeometry(0.505, 22, 14, -0.22, 0.44, 0, Math.PI).rotateX(-Math.PI / 2).scale(0.98, 0.52, 0.95).translate(0, 0.362, 0.72), 0xffffff),
    // cockpit rim (around the driver)
    prep(new THREE.TorusGeometry(0.47, 0.085, 8, 26).rotateX(Math.PI / 2).scale(1.05, 1, 1.12).translate(0, 0.64, -0.2), light),
    // side pods
    prep(rbox(0.3, 0.26, 0.86, 0.12, -0.66, 0.3, -0.0), 0xffffff),
    prep(rbox(0.3, 0.26, 0.86, 0.12, 0.66, 0.3, -0.0), 0xffffff),
    prep(rbox(0.31, 0.08, 0.6, 0.04, -0.67, 0.36, -0.0), darkHex),
    prep(rbox(0.31, 0.08, 0.6, 0.04, 0.67, 0.36, -0.0), darkHex),
    // floor pan and bumpers
    prep(rbox(1.24, 0.1, 2.15, 0.05, 0, 0.17, -0.02), 0x2e2f3a),
    prep(rbox(1.36, 0.14, 0.16, 0.07, 0, 0.24, 1.2), 0x34353f),
    prep(rbox(1.62, 0.16, 0.18, 0.08, 0, 0.27, -1.2), 0x34353f),
    // seat back
    prep(rbox(0.78, 0.62, 0.18, 0.09, 0, 0.82, -0.68).rotateX(0), 0x2a2b36),
    // rear wing + end plates
    prep(rbox(1.34, 0.07, 0.36, 0.035, 0, 1.08, -1.08), col),
    prep(rbox(0.06, 0.26, 0.42, 0.03, -0.67, 1.04, -1.08), 0xffffff),
    prep(rbox(0.06, 0.26, 0.42, 0.03, 0.67, 1.04, -1.08), 0xffffff),
    // steering wheel
    prep(new THREE.TorusGeometry(0.19, 0.035, 6, 18).rotateX(-0.9).translate(0, 0.86, 0.28), 0x22232c),
    // engine cover
    prep(rbox(0.62, 0.3, 0.42, 0.1, 0, 0.5, -0.98), darkHex),
  ];
  return merge(parts);
}

export function kartChromeGeometry() {
  const parts = [];
  for (const e of EXHAUST) {
    parts.push(prep(new THREE.CylinderGeometry(0.075, 0.06, 0.4, 12, 1, true).rotateX(Math.PI / 2 + 0.25).translate(e.x, e.y - 0.02, e.z + 0.18)));
    parts.push(prep(new THREE.TorusGeometry(0.07, 0.022, 6, 12).rotateX(0.25).translate(e.x, e.y + 0.03, e.z)));
  }
  // wing struts
  parts.push(prep(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 6).translate(-0.3, 0.86, -1.06)));
  parts.push(prep(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 6).translate(0.3, 0.86, -1.06)));
  // steering column
  parts.push(prep(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 6).rotateX(0.75).translate(0, 0.7, 0.42)));
  // axles
  parts.push(prep(new THREE.CylinderGeometry(0.04, 0.04, 1.5, 6).rotateZ(Math.PI / 2).translate(0, 0.3, -0.7)));
  return merge(parts);
}

export function kartGlowGeometry() {
  const parts = [];
  for (const sx of [-1, 1]) {
    parts.push(prep(new THREE.SphereGeometry(0.1, 12, 8).scale(1, 0.8, 0.6).translate(sx * 0.3, 0.45, 1.13), 0xfff4c8));
    parts.push(prep(rbox(0.18, 0.08, 0.04, 0.02, sx * 0.55, 0.3, -1.29), 0xff2a2a));
  }
  return merge(parts);
}

export function flameGeometry() {
  const parts = [];
  for (const e of EXHAUST) {
    parts.push(prep(new THREE.ConeGeometry(0.13, 0.9, 10, 1, true).rotateX(-Math.PI / 2).translate(e.x, e.y + 0.03, e.z - 0.45), 0xff7a1a));
    parts.push(prep(new THREE.ConeGeometry(0.07, 0.55, 8, 1, true).rotateX(-Math.PI / 2).translate(e.x, e.y + 0.03, e.z - 0.27), 0xfff0a0));
  }
  const g = merge(parts);
  return g;
}
