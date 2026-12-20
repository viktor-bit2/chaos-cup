// Fairground / circus scenery for "Heiße Bombe": ring floor, padded curb, string lights, bunting,
// tents, big top, ferris wheel, searchlights and a cheering crowd of tiny Knubbels.
// Everything static is merged / instanced to keep the draw calls low.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { canvasTexture, noiseNormalMap } from '../../engine/materials.js';
import { TAU, rng } from '../../engine/util.js';

export const CURB_R = 11.25;   // centre radius of the padded ring curb
export const CURB_H = 0.62;

const V2 = THREE.Vector2, V3 = THREE.Vector3;

// ---------------------------------------------------------------------------------------------
// textures
function ringFloorTexture() {
  return canvasTexture('bombeRingFloor', 1024, (g, S) => {
    const c = S / 2;
    const r = rng(77);
    // sawdust base
    const base = g.createRadialGradient(c, c, 0, c, c, c);
    base.addColorStop(0, '#ffe2ad'); base.addColorStop(0.7, '#f3c486'); base.addColorStop(1, '#e2a764');
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    for (let i = 0; i < 14000; i++) {
      const a = r() * TAU, d = Math.sqrt(r()) * c;
      g.fillStyle = ['rgba(201,135,72,0.35)', 'rgba(255,240,205,0.45)', 'rgba(170,105,50,0.25)'][i % 3];
      const w = 1 + r() * 2.5;
      g.fillRect(c + Math.cos(a) * d, c + Math.sin(a) * d, w, w * 0.6);
    }
    // outer red band with gold piping
    g.lineWidth = S * 0.05; g.strokeStyle = '#c42538';
    g.beginPath(); g.arc(c, c, c * 0.955, 0, TAU); g.stroke();
    g.lineWidth = S * 0.006; g.strokeStyle = '#ffd25a';
    g.beginPath(); g.arc(c, c, c * 0.905, 0, TAU); g.stroke();
    // dashed blue circle
    g.setLineDash([S * 0.02, S * 0.016]); g.lineWidth = S * 0.008; g.strokeStyle = 'rgba(61,126,255,0.75)';
    g.beginPath(); g.arc(c, c, c * 0.64, 0, TAU); g.stroke();
    g.setLineDash([]);
    // stars around the middle circle
    const star = (x, y, ro, ri, rot, fill) => {
      g.beginPath();
      for (let k = 0; k < 10; k++) { const a = rot + (k / 10) * TAU, rr = k % 2 ? ri : ro; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
      g.closePath(); g.fillStyle = fill; g.fill();
    };
    for (let k = 0; k < 12; k++) { const a = (k / 12) * TAU; star(c + Math.cos(a) * c * 0.78, c + Math.sin(a) * c * 0.78, S * 0.018, S * 0.008, a, 'rgba(255,200,58,0.9)'); }
    // centre sunburst
    const R = c * 0.34, n = 16;
    for (let k = 0; k < n; k++) {
      g.beginPath(); g.moveTo(c, c);
      g.arc(c, c, R, (k / n) * TAU, ((k + 1) / n) * TAU); g.closePath();
      g.fillStyle = k % 2 ? '#fff3dc' : '#ff4b5c'; g.fill();
    }
    g.lineWidth = S * 0.014; g.strokeStyle = '#ffc83a'; g.beginPath(); g.arc(c, c, R, 0, TAU); g.stroke();
    g.lineWidth = S * 0.004; g.strokeStyle = '#b8741c'; g.beginPath(); g.arc(c, c, R + S * 0.009, 0, TAU); g.stroke();
    g.fillStyle = '#3d7eff'; g.beginPath(); g.arc(c, c, R * 0.3, 0, TAU); g.fill();
    star(c, c, R * 0.26, R * 0.11, -Math.PI / 2, '#ffd23f');
  }, { repeat: 1 });
}

function grassTexture() {
  return canvasTexture('bombeGrass', 256, (g, S) => {
    g.fillStyle = '#3f6b3c'; g.fillRect(0, 0, S, S);
    const r = rng(5);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = ['#4f7f45', '#35593a', '#5c8c4a', '#2f5034'][i % 4];
      g.fillRect(r() * S, r() * S, 1 + r() * 2, 2 + r() * 4);
    }
  });
}

function deckTexture() {
  return canvasTexture('bombeDeck', 512, (g, S) => {
    const r = rng(9);
    const rows = 8, h = S / rows;
    for (let y = 0; y < rows; y++) {
      let x = -r() * 200;
      while (x < S) {
        const w = 140 + r() * 160;
        const l = 38 + r() * 12;
        g.fillStyle = `hsl(${24 + r() * 8}, ${42 + r() * 10}%, ${l}%)`;
        g.fillRect(x, y * h, w, h);
        g.fillStyle = 'rgba(60,30,10,0.18)';
        for (let k = 0; k < 6; k++) g.fillRect(x + r() * w, y * h + r() * h, 20 + r() * 50, 1.5);
        g.fillStyle = 'rgba(30,15,5,0.55)'; g.fillRect(x, y * h, 3, h);
        x += w;
      }
      g.fillStyle = 'rgba(30,15,5,0.6)'; g.fillRect(0, y * h, S, 3);
    }
  });
}

// six stripe schemes in rows (for tents, merged into one draw call)
const TENT_SCHEMES = [['#ff4757', '#fff4e6'], ['#3d7eff', '#fff4e6'], ['#ffc83a', '#ff4757'], ['#2fcf6f', '#fff4e6'], ['#9d5cff', '#ffd84a'], ['#ff6fb8', '#fff4e6']];
function tentAtlas() {
  return canvasTexture('bombeTentAtlas', [256, 192], (g, W, H) => {
    const rh = H / TENT_SCHEMES.length;
    TENT_SCHEMES.forEach((sc, row) => {
      for (let i = 0; i < 8; i++) { g.fillStyle = sc[i % 2]; g.fillRect((i * W) / 8, row * rh, W / 8 + 1, rh); }
    });
  }, { mip: false });
}

// remap a geometry's uvs into one row of the stripe atlas (u repeats `rep` times)
function atlasUV(geo, row, rep) {
  const uv = geo.attributes.uv;
  const v = 1 - (row + 0.5) / TENT_SCHEMES.length; // canvas row 0 is at the top (flipY)
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rep, v);
  return geo;
}

// MeshBasicMaterial whose instances twinkle (per-instance phase via gl_InstanceID)
function twinkleMaterial(timeU, key, speed = 2.6) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = timeU;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vTw;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvTw = 0.72 + 0.28 * sin(uTime * ${speed.toFixed(2)} + float(gl_InstanceID) * 2.399);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTw;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTw;');
  };
  m.customProgramCacheKey = () => key;
  return m;
}

const BULB_COLORS = [[2.8, 2.1, 1.1], [2.9, 2.3, 0.55], [2.9, 0.75, 0.6], [0.8, 1.5, 3.2], [0.9, 2.7, 1.1], [2.9, 1.0, 2.1]];

// ---------------------------------------------------------------------------------------------
export function buildFairground(scene, { particles = 1 } = {}) {
  const r = rng(4242);
  const timeU = { value: 0 };
  const anim = [];             // per-frame updaters (dt, t)
  const disposables = [];

  // --- ring floor
  const floorTex = ringFloorTexture();
  floorTex.anisotropy = 8;
  const floorNormal = noiseNormalMap({ scale: 22, strength: 1.2, seed: 31 });
  floorNormal.repeat.set(5, 5);
  const floorMat = new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.92, normalMap: floorNormal, normalScale: new V2(0.35, 0.35) });
  const floor = new THREE.Mesh(new THREE.CircleGeometry(CURB_R + 0.05, 128).rotateX(-Math.PI / 2), floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  // --- padded curb (lathe of a rounded profile) with red/white stripes + gold piping
  const prof = [];
  const r0 = CURB_R - 0.42, r1 = CURB_R + 0.42, rr = 0.2;
  prof.push(new V2(r0 + 0.02, -0.02), new V2(r0, 0.05));
  for (let k = 0; k <= 6; k++) { const a = Math.PI - (k / 6) * (Math.PI / 2); prof.push(new V2(r0 + rr + Math.cos(a) * rr, CURB_H - rr + Math.sin(a) * rr)); }
  for (let k = 1; k <= 6; k++) { const a = Math.PI / 2 - (k / 6) * (Math.PI / 2); prof.push(new V2(r1 - rr + Math.cos(a) * rr, CURB_H - rr + Math.sin(a) * rr)); }
  prof.push(new V2(r1, 0.05), new V2(r1 + 0.02, -0.02));
  const curbGeo = new THREE.LatheGeometry(prof.reverse(), 192);
  const stripe = canvasTexture('bombeCurbStripe', [256, 16], (g, W, H) => {
    for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#fff4e6' : '#ff3b4f'; g.fillRect((i * W) / 4, 0, W / 4 + 1, H); }
  }).clone();
  stripe.needsUpdate = true; stripe.repeat.set(18, 1); stripe.wrapS = THREE.RepeatWrapping;
  disposables.push(stripe);
  const curbMat = new THREE.MeshPhysicalMaterial({ map: stripe, roughness: 0.42, clearcoat: 0.7, clearcoatRoughness: 0.22, sheen: 0.3 });
  const curb = new THREE.Mesh(curbGeo, curbMat);
  curb.castShadow = true; curb.receiveShadow = true;
  scene.add(curb);
  const gold = new THREE.MeshStandardMaterial({ color: 0xffc94a, metalness: 1, roughness: 0.25 });
  const piping = mergeGeometries([
    new THREE.TorusGeometry(r0 + 0.06, 0.045, 8, 192).rotateX(Math.PI / 2).translate(0, CURB_H - 0.08, 0),
    new THREE.TorusGeometry(r1 - 0.06, 0.045, 8, 192).rotateX(Math.PI / 2).translate(0, CURB_H - 0.08, 0),
  ]);
  scene.add(new THREE.Mesh(piping, gold));

  // --- surroundings: wooden deck ring + grass
  const deckTex = deckTexture(); deckTex.repeat.set(5, 5);
  const deck = new THREE.Mesh(new THREE.RingGeometry(CURB_R + 0.4, 19.5, 128, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.85, color: 0xd9c2a8 }));
  deck.position.y = -0.01; deck.receiveShadow = true;
  // planar uv for the ring (RingGeometry already uses planar uvs scaled to its radius)
  scene.add(deck);
  const grassTex = grassTexture(); grassTex.repeat.set(36, 36);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(170, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.95, color: 0x9fb59a }));
  ground.position.y = -0.03;
  scene.add(ground);

  // --- poles + string lights + bunting (back half: the camera looks from +z)
  const poleAngles = [];
  for (let k = 0; k < 7; k++) poleAngles.push(Math.PI + ((k + 0.5) / 7) * Math.PI);
  const poleR = 13.4, poleH = 5.6;
  const poleGeos = [], ballGeos = [];
  const poleStripe = [];
  const tops = poleAngles.map((a) => new V3(Math.cos(a) * poleR, poleH, Math.sin(a) * poleR));
  for (const t of tops) {
    poleGeos.push(new THREE.CylinderGeometry(0.11, 0.14, poleH, 12).translate(t.x, poleH / 2, t.z));
    ballGeos.push(new THREE.SphereGeometry(0.22, 16, 12).translate(t.x, poleH + 0.18, t.z));
    poleStripe.push(new THREE.CylinderGeometry(0.2, 0.2, 0.45, 14).translate(t.x, 0.22, t.z));
  }
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xfff1e0, roughness: 0.5 });
  const poles = new THREE.Mesh(mergeGeometries(poleGeos), poleMat); poles.castShadow = true;
  const balls = new THREE.Mesh(mergeGeometries([...ballGeos, ...poleStripe]), gold);
  scene.add(poles, balls);

  // strings: catenaries between neighbouring poles + radial strings towards the tents
  const strings = [];
  for (let k = 0; k < tops.length - 1; k++) strings.push([tops[k], tops[k + 1], 1.1]);
  for (let k = 0; k < tops.length; k += 2) {
    const a = poleAngles[k], far = new V3(Math.cos(a) * 25, 7.5, Math.sin(a) * 25);
    strings.push([tops[k], far, 1.6]);
  }
  // two long strings over the back of the ring (high enough not to block the view)
  strings.push([tops[1], tops[5], 2.2]);
  const catPoint = (a, b, sag, t, out) => out.lerpVectors(a, b, t).setY(a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t));
  const wireGeos = [];
  const bulbPos = [];
  const flagPos = [];
  for (const [a, b, sag] of strings) {
    const pts = [];
    for (let i = 0; i <= 24; i++) pts.push(catPoint(a, b, sag, i / 24, new V3()));
    wireGeos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, 0.018, 4, false));
    const len = a.distanceTo(b);
    const nb = Math.floor(len / 0.62);
    for (let i = 1; i < nb; i++) bulbPos.push(catPoint(a, b, sag, i / nb, new V3()).add(new V3(0, -0.09, 0)));
    // bunting on a lower, saggier copy of the neighbour strings
    if (sag < 1.5) {
      const a2 = a.clone().setY(a.y - 1.2), b2 = b.clone().setY(b.y - 1.2);
      const p2 = [];
      for (let i = 0; i <= 24; i++) p2.push(catPoint(a2, b2, sag * 1.4, i / 24, new V3()));
      wireGeos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p2), 32, 0.014, 4, false));
      const nf = Math.floor(len / 0.5);
      for (let i = 1; i < nf; i++) {
        const p = catPoint(a2, b2, sag * 1.4, i / nf, new V3());
        flagPos.push({ p, yaw: Math.atan2(b.x - a.x, b.z - a.z) });
      }
    }
  }
  scene.add(new THREE.Mesh(mergeGeometries(wireGeos), new THREE.MeshBasicMaterial({ color: 0x2a1c22 })));

  const bulbMat = twinkleMaterial(timeU, 'bombeBulbs');
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.085, 8, 6), bulbMat, bulbPos.length);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  bulbPos.forEach((p, i) => {
    m4.makeTranslation(p.x, p.y, p.z); bulbs.setMatrixAt(i, m4);
    const c = BULB_COLORS[i % BULB_COLORS.length]; bulbs.setColorAt(i, col.setRGB(c[0], c[1], c[2]));
  });
  scene.add(bulbs);

  const flagGeo = new THREE.BufferGeometry();
  flagGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.19, 0, 0, 0.19, 0, 0, 0, -0.42, 0], 3));
  flagGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  flagGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0.5, 0], 2));
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65, side: THREE.DoubleSide });
  const flags = new THREE.InstancedMesh(flagGeo, flagMat, flagPos.length);
  const flagCols = ['#ff4757', '#ffc83a', '#3d7eff', '#2fcf6f', '#ff6fb8', '#9d5cff'];
  const q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new V3(1, 1, 1);
  flagPos.forEach((f, i) => { flags.setColorAt(i, col.set(flagCols[i % flagCols.length])); f.ph = r() * TAU; });
  const updateFlags = (t) => {
    flagPos.forEach((f, i) => {
      e.set(Math.sin(t * 2.3 + f.ph) * 0.25, f.yaw + Math.PI / 2, 0);
      q.setFromEuler(e);
      m4.compose(f.p, q, sc); flags.setMatrixAt(i, m4);
    });
    flags.instanceMatrix.needsUpdate = true;
  };
  updateFlags(0);
  scene.add(flags);
  anim.push((dt, t) => updateFlags(t));

  // --- tents (one draw call via the stripe atlas)
  const atlas = tentAtlas();
  const tentGeos = [];
  const trimGeos = [];
  const tentSpots = [];
  const tentAngles = [-0.28, -0.62, -1.0, -1.38, -1.82, -2.2, -2.55, -2.88];
  tentAngles.forEach((a0, k) => {
    const a = a0 + (r() - 0.5) * 0.12, d = 24 + r() * 8;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const rad = 2.4 + r() * 1.2, h = 2.2 + r() * 0.8, rh = 2.2 + r() * 1.2;
    const row = k % TENT_SCHEMES.length;
    tentGeos.push(atlasUV(new THREE.CylinderGeometry(rad, rad, h, 24, 1, true).translate(x, h / 2, z), row, 8));
    tentGeos.push(atlasUV(new THREE.ConeGeometry(rad * 1.15, rh, 24, 1, true).translate(x, h + rh / 2, z), (row + 2) % TENT_SCHEMES.length, 8));
    trimGeos.push(new THREE.TorusGeometry(rad * 1.12, 0.07, 6, 24).rotateX(Math.PI / 2).translate(x, h + 0.02, z));
    trimGeos.push(new THREE.CylinderGeometry(0.04, 0.04, 1.2, 6).translate(x, h + rh + 0.5, z));
    tentSpots.push({ x, z, top: h + rh + 1.0, row });
  });
  // big top
  const bt = { x: 2, z: -46, rad: 11, h: 5.5, rh: 10 };
  tentGeos.push(atlasUV(new THREE.CylinderGeometry(bt.rad, bt.rad, bt.h, 48, 1, true).translate(bt.x, bt.h / 2, bt.z), 0, 24));
  tentGeos.push(atlasUV(new THREE.ConeGeometry(bt.rad * 1.12, bt.rh, 48, 1, true).translate(bt.x, bt.h + bt.rh / 2, bt.z), 2, 24));
  tentGeos.push(atlasUV(new THREE.CylinderGeometry(2.2, 2.2, 2.2, 24, 1, true).translate(bt.x, bt.h + bt.rh - 0.4, bt.z), 1, 6));
  tentGeos.push(atlasUV(new THREE.ConeGeometry(2.6, 3.2, 24, 1, true).translate(bt.x, bt.h + bt.rh + 2.2, bt.z), 0, 6));
  trimGeos.push(new THREE.TorusGeometry(bt.rad * 1.1, 0.16, 8, 48).rotateX(Math.PI / 2).translate(bt.x, bt.h + 0.05, bt.z));
  trimGeos.push(new THREE.CylinderGeometry(0.07, 0.07, 3, 6).translate(bt.x, bt.h + bt.rh + 4.8, bt.z));
  tentSpots.push({ x: bt.x, z: bt.z, top: bt.h + bt.rh + 6, row: 0, big: true });
  const tentMat = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.75, side: THREE.DoubleSide });
  const tents = new THREE.Mesh(mergeGeometries(tentGeos), tentMat);
  scene.add(tents, new THREE.Mesh(mergeGeometries(trimGeos), gold));
  // pennants on top of the tents (instanced, waving)
  const penGeo = new THREE.BufferGeometry();
  penGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.5, 0, 1.1, -0.25, 0], 3));
  penGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  const pens = new THREE.InstancedMesh(penGeo, flagMat, tentSpots.length);
  tentSpots.forEach((s, i) => pens.setColorAt(i, col.set(flagCols[(i * 2 + 1) % flagCols.length])));
  const penScale = new V3();
  anim.push((dt, t) => {
    tentSpots.forEach((s, i) => {
      e.set(0, 0.6 + Math.sin(t * 3 + i) * 0.35, Math.sin(t * 5.3 + i * 2) * 0.1); q.setFromEuler(e);
      const k = s.big ? 2.2 : 1;
      m4.compose(penScale.set(s.x, s.top, s.z), q, sc.set(k, k, k)); pens.setMatrixAt(i, m4);
    });
    sc.set(1, 1, 1);
    pens.instanceMatrix.needsUpdate = true;
  });
  scene.add(pens);
  // bulbs along the big top's eaves and tent rims
  const rimBulbs = [];
  for (let i = 0; i < 64; i++) { const a = (i / 64) * TAU; rimBulbs.push(new V3(bt.x + Math.cos(a) * bt.rad * 1.12, bt.h + 0.05, bt.z + Math.sin(a) * bt.rad * 1.12)); }
  for (let l = 0; l < 6; l++) {
    const a = Math.PI * 0.5 + (l - 2.5) * 0.42;   // slopes facing the arena
    for (let i = 0; i < 18; i++) { const k = i / 18; rimBulbs.push(new V3(bt.x + Math.cos(a) * bt.rad * 1.12 * (1 - k), bt.h + bt.rh * k, bt.z + Math.sin(a) * bt.rad * 1.12 * (1 - k))); }
  }
  const rimInst = new THREE.InstancedMesh(new THREE.SphereGeometry(0.14, 8, 6), bulbMat, rimBulbs.length);
  rimBulbs.forEach((p, i) => { m4.makeTranslation(p.x, p.y, p.z); rimInst.setMatrixAt(i, m4); const c = BULB_COLORS[(i * 5) % BULB_COLORS.length]; rimInst.setColorAt(i, col.setRGB(c[0], c[1], c[2])); });
  scene.add(rimInst);

  // --- ferris wheel
  const fw = new THREE.Group();
  fw.position.set(-40, 21, -52);
  fw.rotation.y = 0.5;
  const wheel = new THREE.Group();
  fw.add(wheel);
  const WR = 15, spokes = 18;
  const frameGeos = [
    new THREE.TorusGeometry(WR, 0.22, 8, 96).translate(0, 0, 0.9), new THREE.TorusGeometry(WR, 0.22, 8, 96).translate(0, 0, -0.9),
    new THREE.TorusGeometry(WR * 0.55, 0.14, 6, 64).translate(0, 0, 0.9), new THREE.TorusGeometry(WR * 0.55, 0.14, 6, 64).translate(0, 0, -0.9),
    new THREE.CylinderGeometry(1.0, 1.0, 2.4, 20).rotateX(Math.PI / 2),
  ];
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * TAU;
    for (const zz of [0.9, -0.9]) frameGeos.push(new THREE.CylinderGeometry(0.08, 0.08, WR, 5).translate(0, WR / 2, 0).rotateZ(a).translate(0, 0, zz));
  }
  const fwMat = new THREE.MeshStandardMaterial({ color: 0xfff4f0, roughness: 0.4, metalness: 0.3 });
  wheel.add(new THREE.Mesh(mergeGeometries(frameGeos), fwMat));
  const legs = [];
  for (const s of [-1, 1]) for (const zz of [2.2, -2.2]) {
    const leg = new THREE.CylinderGeometry(0.35, 0.45, 23.5, 8);
    leg.translate(0, -11.5, 0).rotateZ(s * 0.32).translate(0, 0, zz);
    legs.push(leg);
  }
  fw.add(new THREE.Mesh(mergeGeometries(legs), new THREE.MeshStandardMaterial({ color: 0xd8476b, roughness: 0.5 })));
  const fwBulbPos = [];
  for (let i = 0; i < 96; i++) { const a = (i / 96) * TAU; fwBulbPos.push(new V3(Math.cos(a) * (WR + 0.3), Math.sin(a) * (WR + 0.3), 0.9)); }
  for (let i = 0; i < spokes; i++) for (let k = 1; k <= 5; k++) { const a = (i / spokes) * TAU; fwBulbPos.push(new V3(-Math.sin(a) * WR * k / 5.6, Math.cos(a) * WR * k / 5.6, 1.05)); }
  const fwBulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.2, 8, 6), twinkleMaterial(timeU, 'bombeBulbsFast', 4.5), fwBulbPos.length);
  fwBulbPos.forEach((p, i) => { m4.makeTranslation(p.x, p.y, p.z); fwBulbs.setMatrixAt(i, m4); const c = BULB_COLORS[(i >> 2) % BULB_COLORS.length]; fwBulbs.setColorAt(i, col.setRGB(c[0], c[1], c[2])); });
  wheel.add(fwBulbs);
  const gondGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.9, 0.75, 1.3, 12).translate(0, -1.6, 0),
    new THREE.ConeGeometry(1.05, 0.6, 12).translate(0, -0.7, 0),
    new THREE.CylinderGeometry(0.05, 0.05, 1.0, 4).translate(0, -0.3, 0),
  ]);
  const gond = new THREE.InstancedMesh(gondGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }), spokes);
  for (let i = 0; i < spokes; i++) gond.setColorAt(i, col.set(flagCols[i % flagCols.length]));
  fw.add(gond);
  const gp = new V3();
  anim.push((dt, t) => {
    const rot = t * 0.07;
    wheel.rotation.z = rot;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * TAU + rot;
      m4.makeTranslation(gp.set(-Math.sin(a) * WR, Math.cos(a) * WR, 0)); gond.setMatrixAt(i, m4);
    }
    gond.instanceMatrix.needsUpdate = true;
  });
  scene.add(fw);

  // --- searchlights sweeping the sky behind the big top
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(1.0, 0.85, 0.65) }, strength: { value: 0.22 } },
    vertexShader: /* glsl */`varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */`uniform vec3 color; uniform float strength; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() { float edge = pow(abs(dot(normalize(vN), normalize(vV))), 2.0); float a = pow(vUv.y, 1.6) * edge * strength; gl_FragColor = vec4(color * a, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const beamGeo = new THREE.CylinderGeometry(7, 0.4, 90, 24, 1, true).translate(0, 45, 0);
  // CylinderGeometry has uv.y = 1 at the top: flip so the beam is bright at its source and fades upwards
  const buv = beamGeo.attributes.uv; for (let i = 0; i < buv.count; i++) buv.setY(i, 1 - buv.getY(i));
  const lights = [];
  for (const [x, z, ph] of [[-18, -60, 0], [22, -58, 2.1]]) {
    const b = new THREE.Mesh(beamGeo, beamMat);
    b.position.set(x, 0, z);
    b.renderOrder = 5;
    scene.add(b);
    lights.push({ b, ph });
  }
  anim.push((dt, t) => { for (const l of lights) { l.b.rotation.z = Math.sin(t * 0.35 + l.ph) * 0.45; l.b.rotation.x = -0.25 + Math.cos(t * 0.27 + l.ph) * 0.15; } });

  // --- crowd of tiny Knubbels around the back half
  const crowd = buildCrowd(scene, r);
  anim.push((dt, t) => crowd.update(dt, t));

  const update = (dt, t) => { timeU.value = t; for (const f of anim) f(dt, t); };
  return { update, cheer: (k) => crowd.cheer(k), floorMat, dispose: () => disposables.forEach((d) => d.dispose()) };
}

// ---------------------------------------------------------------------------------------------
function buildCrowd(scene, r) {
  const prof = [[0.0, 0.1], [0.3, 0.11], [0.5, 0.3], [0.56, 0.6], [0.5, 0.95], [0.36, 1.2], [0.18, 1.35], [0.0, 1.38]];
  const pts = new THREE.SplineCurve(prof.map(([x, y]) => new V2(x, y))).getPoints(12);
  pts[0].x = 0; pts[pts.length - 1].x = 0;
  const bodyGeo = new THREE.LatheGeometry(pts, 12);
  const eyeGeo = new THREE.SphereGeometry(1, 8, 6);
  const members = [];
  const palette = ['#ff4757', '#3d7eff', '#2fcf6f', '#ffc83a', '#9d5cff', '#ff8a3d', '#ff6fb8', '#1fd3c3', '#a0e05a', '#ffa3c4'];
  // groups on the deck behind the poles and at the sides
  for (let i = 0; i < 46; i++) {
    const a = Math.PI * 0.98 + r() * Math.PI * 1.04;
    const d = 15.2 + r() * 3.6;
    members.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, s: 0.62 + r() * 0.25, c: palette[Math.floor(r() * palette.length)], ph: r() * TAU, sp: 5 + r() * 4 });
  }
  const n = members.length;
  const bodies = new THREE.InstancedMesh(bodyGeo, new THREE.MeshStandardMaterial({ roughness: 0.45, color: 0xffffff }), n);
  const whites = new THREE.InstancedMesh(eyeGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 }), n * 2);
  const pupils = new THREE.InstancedMesh(eyeGeo, new THREE.MeshStandardMaterial({ color: 0x15121f, roughness: 0.2 }), n * 2);
  const col = new THREE.Color();
  members.forEach((m, i) => { bodies.setColorAt(i, col.set(m.c)); m.yaw = Math.atan2(-m.x, -m.z); });
  bodies.castShadow = false;
  scene.add(bodies, whites, pupils);
  let excite = 0;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new V3(), s = new V3(), off = new V3();
  const update = (dt, t) => {
    excite = Math.max(0, excite - dt * 0.6);
    members.forEach((m, i) => {
      const jump = Math.abs(Math.sin(t * m.sp + m.ph)) * (0.05 + excite * 0.45);
      const sq = 1 + Math.sin(t * m.sp * 2 + m.ph) * 0.04 * (1 + excite * 2);
      e.set(0, m.yaw + Math.sin(t * 0.7 + m.ph) * 0.2, Math.sin(t * 1.3 + m.ph) * 0.05); q.setFromEuler(e);
      p.set(m.x, jump, m.z);
      m4.compose(p, q, s.set(m.s / Math.sqrt(sq), m.s * sq, m.s / Math.sqrt(sq))); bodies.setMatrixAt(i, m4);
      for (let k = 0; k < 2; k++) {
        const side = k ? 1 : -1;
        off.set(0.17 * side, 0.98 * sq, 0.42).multiplyScalar(m.s).applyQuaternion(q).add(p);
        m4.compose(off, q, s.set(0.15 * m.s, 0.18 * m.s, 0.09 * m.s)); whites.setMatrixAt(i * 2 + k, m4);
        off.set(0.17 * side, 0.98 * sq, 0.49).multiplyScalar(m.s).applyQuaternion(q).add(p);
        m4.compose(off, q, s.set(0.08 * m.s, 0.1 * m.s, 0.05 * m.s)); pupils.setMatrixAt(i * 2 + k, m4);
      }
    });
    bodies.instanceMatrix.needsUpdate = true; whites.instanceMatrix.needsUpdate = true; pupils.instanceMatrix.needsUpdate = true;
  };
  update(0, 0);
  return { update, cheer: (k = 1) => { excite = Math.min(1.5, excite + k); } };
}
