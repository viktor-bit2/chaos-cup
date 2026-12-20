// "Knubbel" characters: glossy bean creatures with big eyes, arms, feet and hats,
// fully procedurally animated (squash & stretch, run cycle, expressions).
import * as THREE from 'three';
import { COLORS } from '../config.js';
import { Spring, damp, dampAngle, clamp, TAU } from '../engine/util.js';
import { contactShadowMaterial, canvasTexture } from '../engine/materials.js';

// ---------------------------------------------------------------------------------------------
// shared geometry / materials (created once, never disposed)
let G = null;
const shared = (o) => { o.userData.shared = true; return o; };

function taperedTube(curve, r0, r1, tubular = 16, radial = 10) {
  const geo = new THREE.TubeGeometry(curve, tubular, 1, radial, false);
  const pos = geo.attributes.position;
  const p = new THREE.Vector3();
  for (let i = 0; i <= tubular; i++) {
    const c = curve.getPointAt(i / tubular);
    const r = r0 + (r1 - r0) * (i / tubular);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      p.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(k, p.x, p.y, p.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function star5(outer = 1, inner = 0.45) {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TAU + Math.PI / 2, r = i % 2 ? inner : outer;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r); else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ExtrudeGeometry(s, { depth: 0.25, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 2 }).center();
}

function buildShared() {
  const profile = [
    [0.0, 0.1], [0.28, 0.105], [0.45, 0.16], [0.545, 0.3], [0.575, 0.5], [0.56, 0.74],
    [0.515, 0.96], [0.44, 1.14], [0.33, 1.28], [0.18, 1.365], [0.0, 1.395],
  ];
  const pts = new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(44);
  pts[0].x = 0; pts[pts.length - 1].x = 0;
  const body = new THREE.LatheGeometry(pts, 48);
  body.computeVertexNormals();
  body.userData.shared = true;

  G = {
    body,
    sphere: shared(new THREE.SphereGeometry(1, 24, 16)),
    sphereLo: shared(new THREE.SphereGeometry(1, 14, 10)),
    arm: shared(new THREE.CapsuleGeometry(0.085, 0.2, 6, 12)),
    brow: shared(new THREE.CapsuleGeometry(0.02, 0.095, 4, 8).rotateZ(Math.PI / 2)),
    smile: shared(new THREE.TorusGeometry(0.085, 0.021, 8, 20, Math.PI).rotateZ(Math.PI)),
    mouthO: shared(new THREE.CircleGeometry(0.07, 24)),
    happyEye: shared(new THREE.TorusGeometry(0.085, 0.024, 8, 18, Math.PI)),
    xBar: shared(new THREE.CapsuleGeometry(0.02, 0.15, 4, 8)),
    star: shared(star5(0.08, 0.035)),
    ring: shared(new THREE.RingGeometry(0.56, 0.68, 48).rotateX(-Math.PI / 2)),
  };
  G.mat = {
    eyeWhite: shared(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05 })),
    pupil: shared(new THREE.MeshPhysicalMaterial({ color: 0x14121f, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 })),
    highlight: shared(new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 3), fog: false })),
    dark: shared(new THREE.MeshStandardMaterial({ color: 0x241a2c, roughness: 0.5 })),
    mouth: shared(new THREE.MeshStandardMaterial({ color: 0x5a1426, roughness: 0.6, side: THREE.DoubleSide })),
    tongue: shared(new THREE.MeshStandardMaterial({ color: 0xff7c93, roughness: 0.5 })),
    gold: shared(new THREE.MeshStandardMaterial({ color: 0xffc94a, metalness: 1, roughness: 0.22, side: THREE.DoubleSide })),
    silver: shared(new THREE.MeshStandardMaterial({ color: 0xc8d0dc, metalness: 1, roughness: 0.3 })),
    black: shared(new THREE.MeshPhysicalMaterial({ color: 0x1a1a22, roughness: 0.35, clearcoat: 0.6 })),
    white: shared(new THREE.MeshStandardMaterial({ color: 0xfaf7f2, roughness: 0.85 })),
    red: shared(new THREE.MeshStandardMaterial({ color: 0xe0303f, roughness: 0.5 })),
    ivory: shared(new THREE.MeshStandardMaterial({ color: 0xf4ecd6, roughness: 0.55 })),
    leather: shared(new THREE.MeshStandardMaterial({ color: 0x8a5531, roughness: 0.7 })),
    leatherDark: shared(new THREE.MeshStandardMaterial({ color: 0x4a2a17, roughness: 0.7 })),
    green: shared(new THREE.MeshStandardMaterial({ color: 0x3fbf4f, roughness: 0.6 })),
    yellow: shared(new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.5 })),
    pinkPetal: shared(new THREE.MeshPhysicalMaterial({ color: 0xff8fc4, roughness: 0.45, sheen: 1, sheenColor: 0xffffff })),
    wizard: shared(new THREE.MeshStandardMaterial({ color: 0x3b2a9e, roughness: 0.75 })),
    starGlow: shared(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffe066, emissiveIntensity: 1.6 })),
    haloGlow: shared(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffe9a0, emissiveIntensity: 3.2 })),
    stunStar: shared(new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffd84a, emissiveIntensity: 2.5 })),
    gemRed: shared(new THREE.MeshPhysicalMaterial({ color: 0xff2040, roughness: 0.05, emissive: 0x500010, clearcoat: 1 })),
    gemBlue: shared(new THREE.MeshPhysicalMaterial({ color: 0x2f6bff, roughness: 0.05, emissive: 0x081850, clearcoat: 1 })),
  };
  const partyTex = canvasTexture('partyStripes', 128, (g, w, h) => {
    g.fillStyle = '#ff5c8a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ffe14d'; g.lineWidth = 14;
    for (let i = -h; i < w * 2; i += 36) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i - h, h); g.stroke(); }
    g.fillStyle = '#5cd6ff';
    for (let i = 0; i < 14; i++) { g.beginPath(); g.arc((i * 37) % w, (i * 53) % h, 5, 0, TAU); g.fill(); }
  });
  partyTex.userData.shared = true;
  G.mat.party = shared(new THREE.MeshStandardMaterial({ map: partyTex, roughness: 0.6 }));
  const propTex = canvasTexture('propStripes', 128, (g, w, h) => {
    const cols = ['#ff4757', '#ffc83a', '#3d7eff', '#2fcf6f'];
    for (let i = 0; i < 8; i++) { g.fillStyle = cols[i % 4]; g.fillRect((i * w) / 8, 0, w / 8 + 1, h); }
  });
  propTex.userData.shared = true;
  G.mat.propeller = shared(new THREE.MeshStandardMaterial({ map: propTex, roughness: 0.55 }));
  return G;
}

// Body vertex colours: belly patch, soft vertical gradient
function paintBody(geo, colorDef) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const base = new THREE.Color(colorDef.hex), belly = new THREE.Color(colorDef.belly), dark = new THREE.Color(colorDef.dark);
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.abs(Math.atan2(x, z));
    const d = Math.sqrt((a / 0.95) ** 2 + ((y - 0.5) / 0.36) ** 2);
    const b = clamp((1.0 - d) / 0.12, 0, 1);
    c.copy(base);
    // bottom darker, top slightly lighter
    const g = clamp((y - 0.1) / 1.2, 0, 1);
    c.lerp(dark, (1 - g) ** 3 * 0.55);
    c.lerp(belly, b * 0.92);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  void nor;
}

// Soft-toy body material: physical + fresnel rim glow (fake subsurface)
function makeBodyMaterial(colorDef) {
  const m = new THREE.MeshPhysicalMaterial({
    roughness: 0.36, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.28,
    sheen: 0.5, sheenRoughness: 0.45, sheenColor: new THREE.Color(colorDef.belly),
  });
  const u = m.userData;
  u.rimColor = { value: new THREE.Color(colorDef.belly).multiplyScalar(0.5) };
  u.rimPower = { value: 2.6 };
  u.baseCol = { value: new THREE.Color(colorDef.hex) };
  u.bellyCol = { value: new THREE.Color(colorDef.belly) };
  u.darkCol = { value: new THREE.Color(colorDef.dark) };
  u.flash = { value: 0 };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { rimColor: u.rimColor, rimPower: u.rimPower, baseCol: u.baseCol, bellyCol: u.bellyCol, darkCol: u.darkCol, flash: u.flash });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLocal = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 rimColor; uniform float rimPower; uniform vec3 baseCol; uniform vec3 bellyCol; uniform vec3 darkCol; uniform float flash; varying vec3 vLocal;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          float a = abs(atan(vLocal.x, vLocal.z));
          float d = length(vec2(a / 0.82, (vLocal.y - 0.5) / 0.31));
          float belly = 1.0 - smoothstep(0.84, 1.0, d);
          float g = clamp((vLocal.y - 0.1) / 1.25, 0.0, 1.0);
          vec3 c = mix(baseCol, darkCol, pow(1.0 - g, 3.0) * 0.45);
          c = mix(c, baseCol * 1.06, smoothstep(0.75, 1.0, g) * 0.5);
          c = mix(c, bellyCol, belly * 0.9);
          diffuseColor.rgb = c;
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 vd = normalize(vViewPosition); float rim = pow(1.0 - clamp(abs(dot(normal, vd)), 0.0, 1.0), rimPower);
          totalEmissiveRadiance += rimColor * rim + vec3(flash); }`);
  };
  m.customProgramCacheKey = () => 'knubbelBody2';
  return m;
}

function limbMaterial(colorDef, darker = false) {
  const c = new THREE.Color(colorDef.hex);
  if (darker) c.lerp(new THREE.Color(colorDef.dark), 0.7);
  return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.38, clearcoat: 0.4, clearcoatRoughness: 0.3, sheen: 0.4, sheenColor: new THREE.Color(colorDef.belly) });
}

// ---------------------------------------------------------------------------------------------
// hats (built in "hat socket" space: origin ~ top of head, the head dome centre is at y=-0.36)
function mesh(geo, mat, shadow = true) { const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; return m; }

function buildHat(id, colorDef, mats) {
  const g = new THREE.Group();
  const M = G.mat;
  const dome = (frac, mat, r = 0.455) => {
    const m = mesh(new THREE.SphereGeometry(r, 32, 12, 0, TAU, 0, Math.PI * frac), mat);
    m.position.y = -0.36; return m;
  };
  switch (id) {
    case 'crown': {
      const geo = new THREE.CylinderGeometry(0.25, 0.23, 0.2, 40, 2, true);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y > 0.05) { const a = Math.atan2(pos.getZ(i), pos.getX(i)); const k = Math.pow(Math.cos(a * 5) * 0.5 + 0.5, 1.5); pos.setY(i, y + k * 0.13 - 0.03); }
      }
      geo.computeVertexNormals();
      const band = mesh(geo, M.gold); band.position.y = 0.02;
      g.add(band);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        const gem = mesh(G.sphereLo, i % 2 ? M.gemBlue : M.gemRed, false);
        gem.scale.setScalar(0.04); gem.position.set(Math.cos(a) * 0.25, 0.0, Math.sin(a) * 0.25);
        const tip = mesh(G.sphereLo, M.gold, false); tip.scale.setScalar(0.028); tip.position.set(Math.cos(a) * 0.25, 0.22, Math.sin(a) * 0.25);
        g.add(gem, tip);
      }
      g.rotation.z = 0.14; g.position.y = 0.02;
      break;
    }
    case 'party': {
      const cone = mesh(new THREE.ConeGeometry(0.2, 0.5, 28, 1, true), M.party); cone.position.y = 0.24;
      cone.material.side = THREE.DoubleSide;
      const pom = mesh(G.sphere, M.white); pom.scale.setScalar(0.075); pom.position.y = 0.5;
      const rim = mesh(new THREE.TorusGeometry(0.2, 0.035, 8, 24), M.white); rim.rotation.x = Math.PI / 2; rim.position.y = 0.0;
      g.add(cone, pom, rim); g.rotation.set(0.1, 0, -0.22); g.position.set(0.04, -0.02, 0);
      break;
    }
    case 'tophat': {
      const body = mesh(new THREE.CylinderGeometry(0.2, 0.19, 0.38, 32), M.black); body.position.y = 0.2;
      const brim = mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.03, 40), M.black); brim.position.y = 0.01;
      const band = mesh(new THREE.CylinderGeometry(0.203, 0.198, 0.07, 32), M.red); band.position.y = 0.06;
      g.add(body, brim, band); g.rotation.z = -0.1;
      break;
    }
    case 'cap': {
      const capMat = M.white;
      g.add(dome(0.36, capMat, 0.49));
      const stripe = mesh(new THREE.TorusGeometry(0.455, 0.03, 8, 40), mats.hatColor); stripe.rotation.x = Math.PI / 2; stripe.position.y = -0.2;
      g.add(stripe);
      const visor = mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.025, 28, 1, false, -Math.PI / 2, Math.PI), mats.hatColor);
      visor.position.set(0, -0.12, 0.2); visor.rotation.x = 0.18; visor.scale.set(1, 1, 1.05);
      const btn = mesh(G.sphereLo, mats.hatColor); btn.scale.setScalar(0.04); btn.position.y = 0.13;
      g.add(visor, btn);
      break;
    }
    case 'viking': {
      g.add(dome(0.42, M.silver, 0.5));
      const band = mesh(new THREE.TorusGeometry(0.468, 0.035, 8, 40), M.leather); band.rotation.x = Math.PI / 2; band.position.y = -0.18;
      g.add(band);
      for (const s of [-1, 1]) {
        const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0.3 * s, -0.08, 0), new THREE.Vector3(0.5 * s, 0.02, 0), new THREE.Vector3(0.6 * s, 0.22, 0.02), new THREE.Vector3(0.58 * s, 0.42, 0.06)]);
        g.add(mesh(taperedTube(curve, 0.085, 0.01, 16, 10), M.ivory));
      }
      break;
    }
    case 'headphones': {
      const band = mesh(new THREE.TorusGeometry(0.5, 0.035, 8, 36, Math.PI), M.black); band.position.y = -0.36;
      g.add(band);
      for (const s of [-1, 1]) {
        const cup = mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 24), M.black); cup.rotation.z = Math.PI / 2; cup.position.set(0.5 * s, -0.4, 0);
        const ring = mesh(new THREE.TorusGeometry(0.1, 0.022, 8, 24), mats.glow, false); ring.rotation.y = Math.PI / 2; ring.position.set(0.565 * s, -0.4, 0);
        g.add(cup, ring);
      }
      break;
    }
    case 'flower': {
      const center = mesh(G.sphere, M.yellow); center.scale.set(0.075, 0.05, 0.075); center.position.y = 0.06;
      g.add(center);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        const p = mesh(G.sphere, M.pinkPetal); p.scale.set(0.1, 0.03, 0.06);
        p.position.set(Math.cos(a) * 0.1, 0.05, Math.sin(a) * 0.1); p.rotation.y = -a; p.rotation.z = 0.25;
        g.add(p);
      }
      const leaf = mesh(G.sphere, M.green); leaf.scale.set(0.09, 0.02, 0.04); leaf.position.set(0.1, 0.0, 0.1); leaf.rotation.y = -0.8;
      g.add(leaf); g.rotation.z = 0.2; g.position.x = 0.12;
      break;
    }
    case 'wizard': {
      const brim = mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 40), M.wizard); brim.position.y = 0.0;
      const cg = new THREE.ConeGeometry(0.26, 0.75, 28, 10, true);
      const pos = cg.attributes.position;
      for (let i = 0; i < pos.count; i++) { const t = (pos.getY(i) + 0.375) / 0.75; pos.setX(i, pos.getX(i) + t * t * 0.22); pos.setY(i, pos.getY(i) - t * t * 0.08); }
      cg.computeVertexNormals();
      const cone = mesh(cg, M.wizard); cone.position.y = 0.37; cone.material.side = THREE.DoubleSide;
      g.add(brim, cone);
      for (let i = 0; i < 4; i++) {
        const s = mesh(G.star, M.starGlow, false); s.scale.setScalar(0.32 + (i % 2) * 0.12);
        const a = i * 1.7 + 0.4, h = 0.12 + i * 0.13, r = 0.24 - h * 0.28;
        s.position.set(Math.sin(a) * r + h * h * 0.3, h + 0.04, Math.cos(a) * r); s.lookAt(s.position.x * 3, s.position.y, s.position.z * 3);
        g.add(s);
      }
      g.rotation.z = -0.08;
      break;
    }
    case 'propeller': {
      g.add(dome(0.33, M.propeller, 0.49));
      const pole = mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.1, 8), M.silver); pole.position.y = 0.13;
      const prop = new THREE.Group(); prop.position.y = 0.18; prop.userData.spin = 16;
      for (const s of [-1, 1]) {
        const blade = mesh(G.sphere, s > 0 ? M.red : M.yellow); blade.scale.set(0.17, 0.012, 0.045); blade.position.x = 0.15 * s; blade.rotation.x = 0.3 * s;
        prop.add(blade);
      }
      const hub = mesh(G.sphereLo, M.silver); hub.scale.setScalar(0.03); prop.add(hub);
      g.add(pole, prop); g.userData.spinner = prop;
      break;
    }
    case 'halo': {
      const ring = mesh(new THREE.TorusGeometry(0.24, 0.032, 12, 40), M.haloGlow, false); ring.rotation.x = Math.PI / 2; ring.position.y = 0.3;
      g.add(ring); g.userData.floater = ring;
      break;
    }
    case 'bunny': {
      for (const s of [-1, 1]) {
        const ear = new THREE.Group(); ear.position.set(0.15 * s, -0.02, 0); ear.rotation.z = -0.22 * s;
        const outer = mesh(G.sphere, mats.limb); outer.scale.set(0.095, 0.3, 0.06); outer.position.y = 0.27;
        const inner = mesh(G.sphere, G.mat.pinkPetal, false); inner.scale.set(0.055, 0.22, 0.03); inner.position.set(0, 0.27, 0.035);
        ear.add(outer, inner); g.add(ear);
        (g.userData.ears ||= []).push(ear);
      }
      break;
    }
    case 'cowboy': {
      const crown = new THREE.CylinderGeometry(0.21, 0.25, 0.27, 28, 3);
      const pos = crown.attributes.position;
      for (let i = 0; i < pos.count; i++) { if (pos.getY(i) > 0.1) { const x = pos.getX(i); pos.setY(i, pos.getY(i) - Math.max(0, 0.05 - Math.abs(x) * 0.3)); } }
      crown.computeVertexNormals();
      const cm = mesh(crown, M.leather); cm.position.y = 0.15;
      const brimPts = [new THREE.Vector2(0.0, 0), new THREE.Vector2(0.25, 0), new THREE.Vector2(0.4, 0.02), new THREE.Vector2(0.5, 0.1), new THREE.Vector2(0.53, 0.14)];
      const brim = mesh(new THREE.LatheGeometry(brimPts, 40), M.leather); brim.material.side = THREE.DoubleSide; brim.position.y = 0.0;
      const band = mesh(new THREE.CylinderGeometry(0.248, 0.252, 0.05, 28), M.leatherDark); band.position.y = 0.04;
      g.add(cm, brim, band); g.rotation.z = 0.08;
      break;
    }
    case 'chef': {
      const base = mesh(new THREE.CylinderGeometry(0.25, 0.23, 0.22, 28), M.white); base.position.y = 0.09;
      g.add(base);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        const puff = mesh(G.sphere, M.white); puff.scale.setScalar(0.14); puff.position.set(Math.cos(a) * 0.15, 0.28, Math.sin(a) * 0.15);
        g.add(puff);
      }
      const top = mesh(G.sphere, M.white); top.scale.setScalar(0.17); top.position.y = 0.33; g.add(top);
      break;
    }
    case 'beanie': {
      g.add(dome(0.4, mats.hatColor, 0.5));
      const cuff = mesh(new THREE.TorusGeometry(0.43, 0.065, 10, 40), mats.hatDark); cuff.rotation.x = Math.PI / 2; cuff.position.y = -0.17;
      const pom = mesh(G.sphere, M.white); pom.scale.setScalar(0.1); pom.position.y = 0.12;
      g.add(cuff, pom);
      break;
    }
    default: break;
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
export const ANIM = { idle: 0, run: 1, jump: 2, fall: 3, dash: 4, stun: 5, dead: 6, win: 7, lose: 8, cheer: 9, hold: 10, drive: 11, aim: 12, push: 13, swim: 14, duck: 15 };
export const ANIM_NAMES = Object.keys(ANIM);

export class Character {
  constructor({ color = 'red', hat = 'none', face = 'happy', name = '' } = {}) {
    if (!G) buildShared();
    this.colorDef = COLORS.find((c) => c.id === color) || COLORS[0];
    this.name = name;
    this.root = new THREE.Group();
    this.root.userData.keep = true;
    this.lean = new THREE.Group();
    this.squash = new THREE.Group();
    this.root.add(this.lean);
    this.lean.add(this.squash);

    this.bodyMat = makeBodyMaterial(this.colorDef);
    this.body = mesh(G.body, this.bodyMat);
    this.body.receiveShadow = true;
    this.squash.add(this.body);
    this.limbMat = limbMaterial(this.colorDef);
    this.footMat = limbMaterial(this.colorDef, true);
    this.hatMats = {
      hatColor: new THREE.MeshStandardMaterial({ color: this.colorDef.hex, roughness: 0.6 }),
      hatDark: new THREE.MeshStandardMaterial({ color: this.colorDef.dark, roughness: 0.7 }),
      glow: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: this.colorDef.hex, emissiveIntensity: 2.5 }),
      limb: this.limbMat,
    };

    // face
    this.face = new THREE.Group();
    this.squash.add(this.face);
    this.eyes = [];
    for (const s of [-1, 1]) {
      const eye = new THREE.Group();
      eye.position.set(0.175 * s, 1.0, 0.43);
      eye.rotation.y = 0.32 * s;
      const white = mesh(G.sphere, G.mat.eyeWhite, false); white.scale.set(0.158, 0.185, 0.1);
      const pupil = mesh(G.sphere, G.mat.pupil, false); pupil.scale.set(0.085, 0.1, 0.05); pupil.position.z = 0.068;
      const hl = mesh(G.sphereLo, G.mat.highlight, false); hl.scale.setScalar(0.026); hl.position.set(-0.03, 0.04, 0.1);
      const hl2 = mesh(G.sphereLo, G.mat.highlight, false); hl2.scale.setScalar(0.012); hl2.position.set(0.025, -0.03, 0.1);
      const lid = mesh(new THREE.SphereGeometry(1, 20, 10, 0, TAU, 0, Math.PI * 0.5), this.limbMat, false);
      lid.scale.set(0.166, 0.193, 0.11); lid.rotation.x = -0.9; lid.visible = false;
      const happy = mesh(G.happyEye, G.mat.dark, false); happy.position.z = 0.08; happy.visible = false;
      const x1 = mesh(G.xBar, G.mat.dark, false); x1.rotation.z = Math.PI / 4; x1.position.z = 0.09; x1.visible = false;
      const x2 = mesh(G.xBar, G.mat.dark, false); x2.rotation.z = -Math.PI / 4; x2.position.z = 0.09; x2.visible = false;
      const open = new THREE.Group(); open.add(white, pupil, hl, hl2, lid);
      eye.add(open, happy, x1, x2);
      const brow = mesh(G.brow, G.mat.dark, false); brow.position.set(0.175 * s, 1.215, 0.45); brow.rotation.y = 0.32 * s;
      this.face.add(eye, brow);
      this.eyes.push({ eye, open, white, pupil, lid, happy, x1, x2, brow, side: s });
    }
    this.smile = mesh(G.smile, G.mat.dark, false); this.smile.position.set(0, 0.84, 0.535); this.smile.rotation.x = -0.25;
    this.mouthO = new THREE.Group();
    const mo = mesh(G.mouthO, G.mat.mouth, false); const tongue = mesh(G.mouthO, G.mat.tongue, false);
    tongue.scale.set(0.6, 0.4, 1); tongue.position.set(0, -0.03, 0.002);
    this.mouthO.add(mo, tongue); this.mouthO.position.set(0, 0.8, 0.553); this.mouthO.rotation.x = -0.28; this.mouthO.visible = false;
    this.face.add(this.smile, this.mouthO);

    // arms
    this.arms = [];
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group(); pivot.position.set(0.5 * s, 0.62, 0.02);
      const arm = mesh(G.arm, this.limbMat); arm.position.y = -0.15;
      pivot.add(arm); this.squash.add(pivot);
      this.arms.push({ pivot, side: s });
    }
    // feet (not squashed: stay planted)
    this.feet = [];
    for (const s of [-1, 1]) {
      const f = mesh(G.sphere, this.footMat); f.scale.set(0.16, 0.1, 0.22);
      f.position.set(0.22 * s, 0.08, 0.05);
      this.lean.add(f);
      this.feet.push({ mesh: f, side: s });
    }

    // hat socket
    this.hatSocket = new THREE.Group(); this.hatSocket.position.set(0, 1.33, 0);
    this.squash.add(this.hatSocket);
    this.hat = null;
    this.hatSpringX = new Spring(0, 90, 7); this.hatSpringZ = new Spring(0, 90, 7);

    // stun stars
    this.stunGroup = new THREE.Group(); this.stunGroup.position.y = 1.62; this.stunGroup.visible = false;
    for (let i = 0; i < 3; i++) { const st = mesh(G.star, G.mat.stunStar, false); const a = (i / 3) * TAU; st.position.set(Math.cos(a) * 0.38, 0, Math.sin(a) * 0.38); this.stunGroup.add(st); }
    this.squash.add(this.stunGroup);

    // contact shadow (lives outside the root: stays on the ground)
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2), contactShadowMaterial(0.45));
    this.shadow.renderOrder = 2;
    this.shadow.userData.keep = true;
    // player colour ring at the feet (readability in busy arenas)
    this.ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(this.colorDef.hex).multiplyScalar(1.25), transparent: true, opacity: 0.9, depthWrite: false, fog: false });
    this.ring = new THREE.Mesh(G.ring, this.ringMat);
    this.ring.position.y = 0.006;
    this.ring.renderOrder = 3;
    this.ring.visible = false;
    this.shadow.add(this.ring);

    // animation state
    this.sy = new Spring(1, 260, 13);
    this.phase = Math.random() * TAU;
    this.runAmt = 0;
    this.yaw = 0;
    this.prevYaw = 0;
    this.turn = 0;
    this.grounded = true;
    this.prevVy = 0;
    this.blinkT = 1 + Math.random() * 3;
    this.blink = 0;
    this.time = Math.random() * 10;
    this.anim = 'idle';
    this.animT = 0;
    this.look = new THREE.Vector2();
    this.lookGoal = new THREE.Vector2();
    this.lookTimer = 0;
    this.expression = 'normal';
    this.armL = 0; this.armR = 0; this.raise = 0; this.leanX = 0; this.leanZ = 0; this.hop = 0;
    this.visible = true;
    this.state = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, grounded: true, groundY: 0, anim: 'idle' };

    this.setHat(hat);
    this.setFace(face);
  }

  addTo(scene) { scene.add(this.root); scene.add(this.shadow); }
  removeFrom() { this.root.parent?.remove(this.root); this.shadow.parent?.remove(this.shadow); }

  setColor(id) {
    const def = COLORS.find((c) => c.id === id);
    if (!def || def === this.colorDef) return;
    this.colorDef = def;
    const u = this.bodyMat.userData;
    this.bodyMat.sheenColor.set(def.belly);
    u.rimColor.value.set(def.belly).multiplyScalar(0.5);
    u.baseCol.value.set(def.hex); u.bellyCol.value.set(def.belly); u.darkCol.value.set(def.dark);
    const lc = new THREE.Color(def.hex);
    this.limbMat.color.copy(lc); this.limbMat.sheenColor.set(def.belly);
    this.footMat.color.copy(lc).lerp(new THREE.Color(def.dark), 0.7);
    this.hatMats.hatColor.color.set(def.hex); this.hatMats.hatDark.color.set(def.dark); this.hatMats.glow.emissive.set(def.hex);
    this.ringMat.color.set(def.hex).multiplyScalar(1.25);
  }

  setHat(id) {
    if (this.hat) { this.hatSocket.remove(this.hat); this.hat.traverse((o) => { if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); }); }
    this.hatId = id;
    this.hat = buildHat(id, this.colorDef, this.hatMats);
    this.hatSocket.add(this.hat);
  }

  setFace(id) {
    this.faceId = id;
    const lid = id === 'cool' ? 0.45 : id === 'sleepy' ? 0.62 : 0;
    this.lidAmount = lid;
    this.browBase = id === 'cheeky' ? 0.25 : id === 'cool' ? -0.08 : 0;
  }

  setVisible(v) { this.visible = v; this.root.visible = v; this.shadow.visible = v; }

  // Coloured ring under the feet (on by default in arena games via Minigame.addChars).
  setIndicator(on) { this.ring.visible = !!on; }

  // Set the expression: normal | happy | dizzy | angry | sad | surprised | focused
  setExpression(e) { this.expression = e; }

  // Main per-frame update. st: {x,y,z,yaw,vx,vy,vz,grounded,groundY,anim}
  update(dt, st = this.state) {
    this.time += dt;
    const r = this.root;
    r.position.set(st.x, st.y, st.z);
    if (st.anim !== this.anim) { this.anim = st.anim; this.animT = 0; }
    this.animT += dt;
    const anim = this.anim;

    // yaw smoothing + turn rate (for banking)
    const prevYaw = this.yaw;
    this.yaw = dampAngle(this.yaw, st.yaw, anim === 'dash' ? 30 : 14, dt);
    this.turn = damp(this.turn, dt > 0 ? (((this.yaw - prevYaw + Math.PI * 3) % TAU) - Math.PI) / dt : 0, 8, dt);
    r.rotation.y = this.yaw;

    const speed = Math.hypot(st.vx, st.vz);
    const moving = anim === 'run' || anim === 'push' || (anim === 'idle' && speed > 0.5);
    this.runAmt = damp(this.runAmt, moving ? clamp(speed / 6, 0.25, 1.2) : 0, 10, dt);

    // landing / jump detection (works for networked states too)
    if (st.grounded && !this.grounded) {
      const impact = clamp(-this.prevVy / 14, 0.1, 1);
      this.sy.vel -= 5 + impact * 9;
    } else if (!st.grounded && this.grounded && st.vy > 1.5) {
      this.sy.vel += 6;
    }
    this.grounded = st.grounded;
    this.prevVy = st.vy;

    // squash & stretch target
    let syTarget = 1;
    if (!st.grounded) syTarget = 1 + clamp(Math.abs(st.vy) / 30, 0, 0.18);
    if (anim === 'dash') syTarget = 0.86;
    if (anim === 'lose') syTarget = 0.9;
    if (anim === 'duck') syTarget = 0.62;
    if (anim === 'idle') syTarget = 1 + Math.sin(this.time * 2.2) * 0.018;
    this.sy.target = syTarget;
    const sy = clamp(this.sy.update(dt), 0.5, 1.5);
    const sxz = 1 / Math.sqrt(sy);
    this.squash.scale.set(sxz, sy, anim === 'dash' ? sxz * 1.18 : sxz);

    // run cycle
    this.phase += dt * (5 + speed * 1.9);
    const ph = this.phase, ra = this.runAmt;
    let bob = Math.abs(Math.sin(ph)) * 0.09 * ra;
    let leanX = ra * 0.16, leanZ = clamp(-this.turn * 0.05, -0.25, 0.25) + Math.sin(ph) * 0.045 * ra;
    let armSwing = Math.sin(ph) * 0.9 * ra, raise = 0.22, armFwd = 0;
    let footA = ra;
    let hop = 0;
    let expr = this.expression;

    switch (anim) {
      case 'jump': case 'fall':
        raise = anim === 'fall' && st.vy < -6 ? 2.2 + Math.sin(this.time * 22) * 0.35 : 1.15; armSwing = 0; footA = 0; leanX = 0.05;
        if (expr === 'normal' && st.vy < -8) expr = 'surprised';
        break;
      case 'dash': leanX = 0.5; raise = 0.35; armSwing = 0; armFwd = -1.2; footA = 0.3; expr = expr === 'normal' ? 'angry' : expr; break;
      case 'stun': leanX = Math.sin(this.time * 5) * 0.12; leanZ = Math.cos(this.time * 5) * 0.12; raise = 0.5; armSwing = Math.sin(this.time * 9) * 0.4; expr = 'dizzy'; break;
      case 'win': case 'cheer':
        hop = Math.abs(Math.sin(this.animT * 7)) * (anim === 'win' ? 0.45 : 0.25);
        raise = 2.4 + Math.sin(this.animT * 14) * 0.3; armSwing = 0; footA = 0; leanX = -0.05; expr = 'happy';
        break;
      case 'lose': leanX = 0.28; raise = 0.05; armSwing = Math.sin(this.time * 1.5) * 0.08; expr = 'sad'; footA = 0; break;
      case 'hold': raise = 2.6; armSwing = 0; armFwd = 0.3; break;
      case 'drive': raise = 0.6; armFwd = 1.3; armSwing = Math.sin(this.time * 3) * 0.08; footA = 0; leanX = 0.05; break;
      case 'aim': raise = 0.3; armFwd = 0; armSwing = 0; footA = 0; break;
      case 'push': leanX = 0.42; armFwd = 1.4; raise = 0.4; break;
      case 'swim': bob = Math.sin(this.time * 3) * 0.06; raise = 1.4 + Math.sin(this.time * 6) * 0.4; armSwing = 0; footA = 0; leanX = 0; expr = expr === 'normal' ? 'sad' : expr; break;
      case 'duck': raise = 0.1; footA = 0; leanX = 0.12; break;
      case 'dead': raise = 2.8; armSwing = Math.sin(this.time * 20) * 0.3; expr = 'dizzy'; break;
      default: break;
    }
    if (!st.grounded && anim !== 'dead' && anim !== 'jump' && anim !== 'fall' && anim !== 'dash' && anim !== 'drive') { raise = Math.max(raise, 1.0); footA = 0; }

    this.leanX = damp(this.leanX, leanX, 10, dt);
    this.leanZ = damp(this.leanZ, leanZ, 10, dt);
    this.raise = damp(this.raise, raise, 12, dt);
    this.hop = damp(this.hop, hop, 20, dt);
    this.lean.rotation.set(this.leanX, 0, this.leanZ);
    this.squash.position.y = bob + this.hop;

    // arms
    const [aL, aR] = this.arms;
    aL.pivot.rotation.set(armSwing - armFwd, 0, -(this.raise));
    aR.pivot.rotation.set(-armSwing - armFwd, 0, this.raise);
    if (anim === 'aim') { aR.pivot.rotation.set(-1.45, 0, 0.1); }
    if (anim === 'win' || anim === 'cheer') { aL.pivot.rotation.x = Math.sin(this.animT * 14) * 0.3; aR.pivot.rotation.x = -Math.sin(this.animT * 14) * 0.3; }

    // feet stepping
    for (const f of this.feet) {
      const p = ph + (f.side > 0 ? Math.PI : 0);
      const lift = Math.max(0, Math.sin(p)) * 0.13 * footA;
      f.mesh.position.set(0.22 * f.side, 0.08 + lift + this.hop * 0.8, 0.05 + Math.cos(p) * 0.2 * footA);
      f.mesh.rotation.x = -Math.cos(p) * 0.5 * footA;
      f.mesh.visible = anim !== 'drive';
    }

    // hat wobble
    this.hatSpringX.target = -this.leanX * 0.6 - st.vy * 0.01; this.hatSpringZ.target = -this.leanZ * 0.8;
    this.hatSpringX.kick(this.sy.vel * 0.02);
    this.hatSocket.rotation.set(clamp(this.hatSpringX.update(dt), -0.5, 0.5), 0, clamp(this.hatSpringZ.update(dt), -0.5, 0.5));
    if (this.hat?.userData.spinner) this.hat.userData.spinner.rotation.y += dt * (16 + speed * 4);
    if (this.hat?.userData.floater) this.hat.userData.floater.position.y = 0.3 + Math.sin(this.time * 2.5) * 0.03;
    if (this.hat?.userData.ears) this.hat.userData.ears.forEach((e, i) => { e.rotation.x = -this.leanX * 0.8 - this.hop * 0.8 + Math.sin(this.time * 3 + i) * 0.05; });

    // eyes: blink + look
    this.blinkT -= dt;
    if (this.blinkT < 0) { this.blink = 0.12; this.blinkT = 1.5 + Math.random() * 3.5; }
    this.blink = Math.max(0, this.blink - dt);
    const blinkScale = this.blink > 0 ? 0.12 : 1;
    this.lookTimer -= dt;
    if (this.lookTimer < 0) {
      this.lookTimer = 0.8 + Math.random() * 2.2;
      if (moving) this.lookGoal.set(0, 0); else this.lookGoal.set((Math.random() - 0.5) * 0.06, (Math.random() - 0.5) * 0.04);
    }
    this.look.x = damp(this.look.x, this.lookGoal.x - clamp(this.turn * 0.01, -0.03, 0.03), 12, dt);
    this.look.y = damp(this.look.y, this.lookGoal.y, 12, dt);

    const showOpen = expr !== 'happy' && expr !== 'dizzy';
    for (const e of this.eyes) {
      e.open.visible = showOpen; e.happy.visible = expr === 'happy';
      e.x1.visible = e.x2.visible = expr === 'dizzy';
      const surprised = expr === 'surprised';
      e.open.scale.set(surprised ? 1.18 : 1, (surprised ? 1.18 : 1) * blinkScale, 1);
      e.pupil.position.set(this.look.x, this.look.y, 0.068);
      e.pupil.scale.set(surprised ? 0.06 : 0.085, surprised ? 0.07 : 0.1, 0.05);
      const lid = expr === 'angry' ? 0.35 : expr === 'sad' ? 0.3 : this.lidAmount;
      e.lid.visible = lid > 0.01;
      e.lid.rotation.x = -Math.PI / 2 + lid * Math.PI;
      let browRot = this.browBase * (e.side > 0 ? 1 : 0), browY = 1.215;
      if (expr === 'angry' || expr === 'focused') { browRot = -0.45; browY = 1.19; }
      else if (expr === 'sad') { browRot = 0.42; browY = 1.21; }
      else if (expr === 'surprised' || expr === 'happy') { browY = 1.26; }
      e.brow.rotation.z = browRot * e.side * -1;
      e.brow.position.y = browY;
    }
    const openMouth = expr === 'surprised' || expr === 'happy' || anim === 'win' || anim === 'cheer' || (anim === 'fall' && st.vy < -6);
    this.smile.visible = !openMouth;
    this.mouthO.visible = openMouth;
    this.smile.rotation.z = expr === 'sad' ? Math.PI : 0;
    this.smile.position.y = expr === 'sad' ? 0.78 : 0.84;
    if (openMouth) this.mouthO.scale.set(expr === 'surprised' ? 0.75 : 1.1, expr === 'surprised' ? 1.1 : 0.85, 1);

    // stun stars
    this.stunGroup.visible = anim === 'stun' || expr === 'dizzy';
    if (this.stunGroup.visible) { this.stunGroup.rotation.y += dt * 5; this.stunGroup.children.forEach((s, i) => { s.rotation.y += dt * 4; s.position.y = Math.sin(this.time * 6 + i * 2) * 0.05; }); }

    // contact shadow
    const gy = st.groundY;
    if (gy === null || gy === undefined || !this.visible) this.shadow.visible = false;
    else {
      const h = Math.max(0, st.y - gy);
      this.shadow.visible = this.visible && h < 8;
      this.shadow.position.set(st.x, gy + 0.03, st.z);
      const k = clamp(1 - h / 6, 0.25, 1);
      this.shadow.scale.setScalar(0.9 + (1 - k) * 0.5);
      this.shadow.material.opacity = 0.42 * k;
    }
  }

  dispose() {
    this.removeFrom();
    this.bodyMat.dispose(); this.limbMat.dispose(); this.footMat.dispose();
    for (const k in this.hatMats) if (k !== 'limb') this.hatMats[k].dispose();
    this.shadow.geometry.dispose(); this.shadow.material.dispose(); this.ringMat.dispose();
  }
}
