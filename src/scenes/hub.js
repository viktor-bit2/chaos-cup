// The hub: a floating party island with a stage, the giant Chaos Cup trophy, floating mini-islands
// (teasers of the minigames), balloons and party lights. Used for the title screen, the lobby,
// the standings between games and the final podium ceremony.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { setupStage } from '../engine/environment.js';
import { noiseNormalMap, canvasTexture } from '../engine/materials.js';
import { rng, TAU, damp, clamp, makeNoise2D } from '../engine/util.js';
import { COLORS } from '../config.js';

const SPOTS = [-3.3, -1.1, 1.1, 3.3].map((x) => new THREE.Vector3(x, 0.62, 1.3));
const PODIUM_POS = [new THREE.Vector3(0, 0.62, -0.9), new THREE.Vector3(-2.0, 0.62, -0.7), new THREE.Vector3(2.0, 0.62, -0.7), new THREE.Vector3(4.1, 0.62, 0.9)];
const PODIUM_H = [1.5, 1.0, 0.62, 0];
const _v = new THREE.Vector3();
const _c = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();

function lathe(profile, seg = 48) { return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), seg); }

function islandGeometry(r, depth, seed, seg = 40) {
  // top cap (grass) + rocky underside with noise
  const n = makeNoise2D(seed);
  // lathe profiles run bottom -> top along the outside (three.js derives outward normals from that order)
  const top = lathe([[r * 0.99, -0.18], [r * 1.02, 0], [r * 1.0, 0.15], [r * 0.95, 0.25], [0, 0.25]], seg);
  const prof = [[0, -depth], [r * 0.16, -depth * 0.92], [r * 0.36, -depth * 0.76], [r * 0.56, -depth * 0.6], [r * 0.7, -depth * 0.45], [r * 0.88, -depth * 0.32], [r * 0.86, -depth * 0.2], [r * 0.95, -0.4], [r * 0.99, -0.12]];
  const under = lathe(prof, seg);
  const pos = under.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (y > -0.2) continue;
    const a = Math.atan2(z, x);
    const k = 1 + (n(Math.cos(a) * 2 + 3, y * 0.35 + 3) - 0.5) * 0.35;
    pos.setX(i, x * k); pos.setZ(i, z * k);
  }
  under.computeVertexNormals();
  // vertex colours: earthy gradient
  const col = new Float32Array(pos.count * 3);
  const c1 = new THREE.Color('#b9785a'), c2 = new THREE.Color('#6b3f5e'), c3 = new THREE.Color('#3b2a55');
  for (let i = 0; i < pos.count; i++) {
    const t = clamp(-pos.getY(i) / depth, 0, 1);
    _c.copy(c1).lerp(c2, Math.min(1, t * 1.6));
    if (t > 0.6) _c.lerp(c3, (t - 0.6) / 0.4);
    col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b;
  }
  under.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return { top, under };
}

export class Hub {
  constructor(app) {
    this.app = app;
    this.engine = app.engine;
    this.scene = new THREE.Scene();
    this.mode = 'title';
    this.t = 0;
    this.chars = [];
    this.actors = [];      // per char: { pos, from, to, hopT, anim, animT, yaw, visible }
    this.slotsOn = [false, false, false, false];
    this.slotColors = ['red', 'blue', 'green', 'yellow'];
    this.points = [0, 0, 0, 0];
    this.pillarH = [0, 0, 0, 0];
    this.podiumK = 0;
    this.built = false;
    this.camYaw = 0;
  }

  async build() {
    const scene = this.scene;
    const { rig } = setupStage(this.engine, scene, 'day', {
      radius: 11, sunIntensity: 2.9, envIntensity: 0.9, fogNear: 70, fogFar: 300, sunDir: [0.55, 0.75, 0.55],
      sky: { horizon: '#ffd6ec', top: '#3f7dff', bottom: '#c3a6ff', clouds: 0.5 },
    });
    this.rig = rig;
    const r = rng(1234);

    // ---- main island
    const { top, under } = islandGeometry(9.2, 9, 5, 72);
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x6bd65a, roughness: 0.82, normalMap: noiseNormalMap({ scale: 12, strength: 1.3, seed: 8 }), normalScale: new THREE.Vector2(0.5, 0.5) });
    grassMat.normalMap.repeat.set(3, 3);
    const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, normalMap: noiseNormalMap({ scale: 6, strength: 2.5, seed: 3, ridged: true }) });
    const g1 = new THREE.Mesh(top, grassMat); g1.receiveShadow = true;
    const g2 = new THREE.Mesh(under, rockMat);
    scene.add(g1, g2);

    // grass tufts + flowers (instanced)
    const tuftGeo = new THREE.ConeGeometry(0.07, 0.32, 4); tuftGeo.translate(0, 0.16, 0);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0x4fbf45, roughness: 0.8 });
    const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, 420);
    const flowerGeo = new THREE.IcosahedronGeometry(0.11, 0);
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    const flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, 90);
    const fcols = ['#ff6fb8', '#ffd23f', '#ffffff', '#9d5cff', '#ff8a3d'];
    let ti = 0, fi = 0;
    while (ti < tufts.count || fi < flowers.count) {
      const a = r() * TAU, d = 5.6 + r() * 3.3;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (ti < tufts.count) {
        _q.setFromAxisAngle(_v.set(r() - 0.5, 0, r() - 0.5).normalize(), r() * 0.4);
        _m.compose(_s.set(x, 0.24, z), _q, _v.set(1, 0.7 + r() * 0.8, 1)); tufts.setMatrixAt(ti++, _m);
      }
      if (fi < flowers.count && r() < 0.25) {
        _m.compose(_s.set(x + 0.2, 0.32, z), _q.identity(), _v.setScalar(0.8 + r() * 0.6)); flowers.setMatrixAt(fi, _m);
        flowers.setColorAt(fi++, _c.set(fcols[(r() * fcols.length) | 0]));
      }
    }
    scene.add(tufts, flowers);

    // ---- stage
    const stageTex = canvasTexture('hubStage', 512, (g, w) => {
      const cx = w / 2;
      const rings = ['#ff4fa0', '#ffc83a', '#2fd6ff', '#9d5cff', '#ff8a3d', '#2fcf6f', '#ff4fa0'];
      for (let i = 0; i < rings.length; i++) {
        g.fillStyle = rings[i];
        g.beginPath(); g.arc(cx, cx, cx * (1 - i / rings.length), 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,0.9)';
        g.beginPath(); g.arc(cx, cx, cx * (1 - i / rings.length) - 6, 0, TAU); g.arc(cx, cx, cx * (1 - i / rings.length) - 10, 0, TAU, true); g.fill();
      }
      // star in the middle
      g.fillStyle = '#ffffff'; g.beginPath();
      for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k / 10) * TAU, rr = k % 2 ? 22 : 52; g.lineTo(cx + Math.cos(a) * rr, cx + Math.sin(a) * rr); }
      g.fill();
    }, { mip: true });
    const stageTop = new THREE.CircleGeometry(5.15, 72).rotateX(-Math.PI / 2);
    stageTop.translate(0, 0.621, 0);
    // planar uv for the circle are already 0..1
    const stageMat = new THREE.MeshPhysicalMaterial({ map: stageTex, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.15 });
    const stage = new THREE.Mesh(stageTop, stageMat); stage.receiveShadow = true;
    const rim = new THREE.Mesh(lathe([[5.25, 0.1], [5.4, 0.2], [5.42, 0.45], [5.3, 0.6], [5.05, 0.62]], 72), new THREE.MeshPhysicalMaterial({ color: 0x2a1f6e, roughness: 0.3, clearcoat: 1 }));
    rim.receiveShadow = true; rim.castShadow = true;
    scene.add(stage, rim);
    // bulbs around the stage
    this.bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }), 56);
    for (let i = 0; i < 56; i++) {
      const a = (i / 56) * TAU;
      _m.makeTranslation(Math.cos(a) * 5.36, 0.5, Math.sin(a) * 5.36); this.bulbs.setMatrixAt(i, _m);
      this.bulbs.setColorAt(i, _c.setRGB(1, 1, 1));
    }
    scene.add(this.bulbs);
    // player spot decals
    this.spotMats = [];
    this.spotRings = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.8, 40).rotateX(-Math.PI / 2), m);
      ring.position.copy(SPOTS[i]).add(_v.set(0, 0.012, 0));
      ring.renderOrder = 1;
      scene.add(ring);
      this.spotMats.push(m); this.spotRings.push(ring);
    }

    // ---- trophy on a pedestal
    const trophy = new THREE.Group();
    const gold = new THREE.MeshStandardMaterial({ color: 0xffc93c, metalness: 1, roughness: 0.2, envMapIntensity: 1.4 });
    const ped = new THREE.Mesh(new RoundedBoxGeometry(2.4, 1.4, 2.4, 4, 0.18), new THREE.MeshPhysicalMaterial({ color: 0x6a3df0, roughness: 0.35, clearcoat: 1 }));
    ped.position.y = 0.7; ped.castShadow = true; ped.receiveShadow = true;
    const cup = new THREE.Group();
    const cupGeo = lathe([[0, 0], [0.9, 0], [0.95, 0.12], [0.5, 0.25], [0.22, 0.45], [0.18, 1.0], [0.3, 1.15], [0.95, 1.4], [1.25, 2.0], [1.32, 2.7], [1.36, 2.82], [1.22, 2.84], [1.15, 2.72], [1.0, 2.1], [0, 1.9]], 48);
    const cupMesh = new THREE.Mesh(cupGeo, gold); cupMesh.castShadow = true;
    const handleGeo = new THREE.TorusGeometry(0.55, 0.1, 10, 24, Math.PI * 1.2);
    for (const s of [-1, 1]) { const hm = new THREE.Mesh(handleGeo, gold); hm.position.set(1.25 * s, 2.15, 0); hm.rotation.z = s > 0 ? -Math.PI * 0.6 : Math.PI * 1.6; hm.castShadow = true; cup.add(hm); }
    const starShape = new THREE.Shape();
    for (let k = 0; k < 10; k++) { const a = Math.PI / 2 + (k / 10) * TAU, rr = k % 2 ? 0.22 : 0.5; k ? starShape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : starShape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    const star = new THREE.Mesh(new THREE.ExtrudeGeometry(starShape, { depth: 0.14, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 2 }), new THREE.MeshStandardMaterial({ color: 0xffe066, emissive: 0xffc23a, emissiveIntensity: 1.8, roughness: 0.3 }));
    star.position.set(0, 3.45, -0.07);
    this.star = star;
    cup.add(cupMesh, star);
    cup.position.y = 1.4;
    cup.scale.setScalar(1.15);
    trophy.add(ped, cup);
    trophy.position.set(0, 0.25, -6.6);
    scene.add(trophy);
    this.trophy = cup;

    // ---- podium (hidden until the ceremony)
    this.podium = new THREE.Group();
    const stepCols = ['#ffc93c', '#c8d4e6', '#e0915a'];
    const numTex = (n, col) => canvasTexture('podNum' + n, 256, (g, w) => { g.fillStyle = col; g.fillRect(0, 0, w, w); g.fillStyle = '#ffffff'; g.font = '700 170px Fredoka, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), w / 2, w / 2 + 10); });
    for (let k = 0; k < 3; k++) {
      const hgt = PODIUM_H[k];
      const box = new THREE.Mesh(new RoundedBoxGeometry(1.9, hgt, 1.9, 4, 0.12), [
        new THREE.MeshPhysicalMaterial({ color: stepCols[k], roughness: 0.3, clearcoat: 1, metalness: k === 0 ? 0.3 : 0.1 }),
      ][0]);
      box.position.set(PODIUM_POS[k].x, 0.62 + hgt / 2, PODIUM_POS[k].z);
      box.castShadow = true; box.receiveShadow = true;
      const label = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: numTex(k + 1, stepCols[k]), transparent: false }));
      label.position.set(PODIUM_POS[k].x, 0.62 + hgt / 2, PODIUM_POS[k].z + 0.951);
      this.podium.add(box, label);
    }
    this.podium.visible = false;
    scene.add(this.podium);

    // ---- standings pillars
    this.pillars = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.66, 1, 40, 1), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1 }));
      m.position.copy(SPOTS[i]);
      m.castShadow = true; m.receiveShadow = true;
      m.visible = false;
      scene.add(m);
      this.pillars.push(m);
    }

    // ---- floating mini islands with game teasers
    this.floaters = [];
    const props = [this.propIce(), this.propLava(), this.propGems(), this.propBomb(), this.propBlocks(), this.propCactus(), this.propHex(), this.propPaint()];
    for (let k = 0; k < props.length; k++) {
      const a = Math.PI * 0.18 + (k / props.length) * TAU * 0.92 + r() * 0.2;
      const d = 16 + r() * 6, rr = 1.6 + r() * 0.8;
      const isl = islandGeometry(rr, rr * 1.6, 40 + k, 24);
      const grp = new THREE.Group();
      const topMat = k === 0 ? new THREE.MeshStandardMaterial({ color: 0xeef7ff, roughness: 0.7 }) : k === 1 ? new THREE.MeshStandardMaterial({ color: 0x3a2b3a, roughness: 0.8 }) : k === 5 ? new THREE.MeshStandardMaterial({ color: 0xf0c27a, roughness: 0.9 }) : grassMat;
      grp.add(new THREE.Mesh(isl.top, topMat), new THREE.Mesh(isl.under, rockMat));
      const p = props[k]; p.position.y = 0.25; grp.add(p);
      grp.position.set(Math.cos(a) * d, -1.5 + r() * 5, Math.sin(a) * d - 3);
      grp.rotation.y = r() * TAU;
      scene.add(grp);
      this.floaters.push({ grp, y0: grp.position.y, ph: r() * TAU, sp: 0.4 + r() * 0.3 });
    }

    // ---- balloons
    const bGeo = mergeGeometries([new THREE.SphereGeometry(0.5, 20, 14).scale(1, 1.18, 1), new THREE.ConeGeometry(0.1, 0.16, 8).rotateX(Math.PI).translate(0, -0.62, 0)]);
    const bMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1, sheen: 0.3 });
    this.balloons = new THREE.InstancedMesh(bGeo, bMat, 34);
    this.balloonData = [];
    const bcols = COLORS.map((c) => c.hex);
    for (let i = 0; i < this.balloons.count; i++) {
      const a = r() * TAU, d = 11 + r() * 22;
      this.balloonData.push({ x: Math.cos(a) * d, z: Math.sin(a) * d - 4, y: -12 + r() * 36, sp: 0.5 + r() * 0.7, ph: r() * TAU, s: 0.8 + r() * 0.6 });
      this.balloons.setColorAt(i, _c.set(bcols[i % bcols.length]));
    }
    this.balloons.frustumCulled = false;
    scene.add(this.balloons);

    // ---- party light beams
    const beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { color: { value: new THREE.Color(1, 1, 1) } },
      vertexShader: 'varying float vH; varying vec3 vN; varying vec3 vV; void main(){ vH = position.y; vec4 wp = modelMatrix * vec4(position,1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - wp.xyz); gl_Position = projectionMatrix * viewMatrix * wp; }',
      fragmentShader: 'uniform vec3 color; varying float vH; varying vec3 vN; varying vec3 vV; void main(){ float k = clamp(vH / 14.0, 0.0, 1.0); float f = pow(abs(dot(vN, vV)), 1.5); gl_FragColor = vec4(color * (1.0 - k) * (1.0 - k) * f * 0.22, 1.0); }',
    });
    this.beams = [];
    const beamGeo = new THREE.CylinderGeometry(2.2, 0.18, 14, 24, 1, true); beamGeo.translate(0, 7, 0);
    const beamCols = ['#ff4fa0', '#2fd6ff', '#ffc83a', '#9d5cff'];
    for (let k = 0; k < 4; k++) {
      const m = new THREE.Mesh(beamGeo, beamMat.clone());
      m.material.uniforms.color.value.set(beamCols[k]);
      const a = Math.PI * 0.25 + (k / 4) * TAU;
      m.position.set(Math.cos(a) * 6.2, 0.4, Math.sin(a) * 6.2 - 0.5);
      m.renderOrder = 5;
      scene.add(m);
      this.beams.push({ m, a, ph: k * 1.7 });
    }

    this.applyPost();
    this.built = true;
  }

  // Post-processing look of the hub (re-applied whenever we come back from a minigame).
  applyPost() {
    const post = this.engine.post;
    post.resetParams();
    post.params.bloomStrength = 0.6;
    post.params.saturation = 1.12;
    post.params.vignette = 0.3;
  }

  // ------------------------------------------------------------------ props
  propIce() {
    const g = new THREE.Group();
    const m = new THREE.MeshPhysicalMaterial({ color: 0xbfeaff, roughness: 0.1, clearcoat: 1, transmission: 0, emissive: 0x1a6aa0, emissiveIntensity: 0.3 });
    for (let i = 0; i < 4; i++) { const b = new THREE.Mesh(new RoundedBoxGeometry(0.7 + i * 0.1, 0.5 + (i % 2) * 0.4, 0.6, 3, 0.12), m); b.position.set((i - 1.5) * 0.55, 0.3, (i % 2) * 0.4 - 0.2); b.rotation.y = i; g.add(b); }
    return g;
  }
  propLava() {
    const g = new THREE.Group();
    const pool = new THREE.Mesh(new THREE.CircleGeometry(0.9, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xff5a1f, emissive: 0xff4a10, emissiveIntensity: 2.2 }));
    pool.position.y = 0.03; g.add(pool);
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), new THREE.MeshStandardMaterial({ color: 0x2b2030, roughness: 0.8, flatShading: true }));
    rock.position.set(0.9, 0.35, 0.2); g.add(rock);
    return g;
  }
  propGems() {
    const g = new THREE.Group();
    const cols = [0x3ee6c4, 0xff4fd8, 0x6aa8ff];
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.3 + (i % 3) * 0.1, 0), new THREE.MeshStandardMaterial({ color: cols[i % 3], emissive: cols[i % 3], emissiveIntensity: 1.2, roughness: 0.15, metalness: 0.2, flatShading: true }));
      m.scale.y = 1.7; m.position.set(Math.cos(i * 1.3) * 0.5, 0.45, Math.sin(i * 1.3) * 0.5); m.rotation.set(0.2 * i, i, 0.15 * (i - 2)); g.add(m);
    }
    return g;
  }
  propBomb() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.6, 28, 18), new THREE.MeshPhysicalMaterial({ color: 0x23223a, roughness: 0.25, clearcoat: 1 }));
    body.position.y = 0.6; g.add(body);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.2, 16), new THREE.MeshStandardMaterial({ color: 0x8a8fa8, metalness: 0.8, roughness: 0.3 }));
    cap.position.y = 1.22; g.add(cap);
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 0.8) }));
    spark.position.set(0.12, 1.42, 0); g.add(spark);
    this.bombSpark = spark;
    return g;
  }
  propBlocks() {
    const g = new THREE.Group();
    const cols = [0xff4757, 0xffc83a, 0x3d7eff, 0x2fcf6f, 0x9d5cff];
    for (let i = 0; i < 5; i++) { const b = new THREE.Mesh(new RoundedBoxGeometry(0.9 - i * 0.08, 0.34, 0.9 - i * 0.08, 3, 0.06), new THREE.MeshPhysicalMaterial({ color: cols[i], roughness: 0.35, clearcoat: 0.8 })); b.position.y = 0.17 + i * 0.34; b.rotation.y = i * 0.25; g.add(b); }
    return g;
  }
  propCactus() {
    const g = new THREE.Group();
    const m = new THREE.MeshStandardMaterial({ color: 0x3fae4f, roughness: 0.6 });
    const trunk = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.2, 6, 12), m); trunk.position.y = 0.8; g.add(trunk);
    for (const s of [-1, 1]) { const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.5, 6, 10), m); arm.position.set(0.36 * s, 0.95 + (s > 0 ? 0.2 : 0), 0); g.add(arm); const j = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.22, 6, 10), m); j.rotation.z = Math.PI / 2; j.position.set(0.22 * s, 0.7 + (s > 0 ? 0.2 : 0), 0); g.add(j); }
    return g;
  }
  propHex() {
    const g = new THREE.Group();
    const cols = [0xff8fc4, 0xffd36b, 0x8fe3ff, 0xb48cff];
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; const t = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.22, 6), new THREE.MeshPhysicalMaterial({ color: cols[i % 4], roughness: 0.25, clearcoat: 1 })); t.position.set(Math.cos(a) * 0.8, 0.12 + (i % 2) * 0.12, Math.sin(a) * 0.8); g.add(t); }
    return g;
  }
  propPaint() {
    const g = new THREE.Group();
    const cols = [0xff4fa0, 0x2fd6ff, 0xffc83a];
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.26, 0.5, 20), new THREE.MeshStandardMaterial({ color: 0xdfe6f0, metalness: 0.6, roughness: 0.35 }));
      b.position.set((i - 1) * 0.75, 0.25, 0); g.add(b);
      const p = new THREE.Mesh(new THREE.CircleGeometry(0.27, 20).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: cols[i], roughness: 0.15, clearcoat: 1 }));
      p.position.set((i - 1) * 0.75, 0.47, 0); g.add(p);
      const s = new THREE.Mesh(new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: cols[i], roughness: 0.15, clearcoat: 1 }));
      s.position.set((i - 1) * 0.75 + 0.2, 0.01 + i * 0.002, 0.6); s.scale.set(1, 1, 0.7); g.add(s);
    }
    return g;
  }

  // ------------------------------------------------------------------ characters & modes
  // chars: the four persistent Characters (slot order). on: which slots are visible.
  attach(chars) {
    this.chars = chars;
    if (!this.actors.length) this.actors = chars.map((c, i) => ({ pos: SPOTS[i].clone(), from: SPOTS[i].clone(), to: SPOTS[i].clone(), hopT: 1, anim: 'idle', animUntil: 0, yaw: 0 }));
    chars.forEach((c, i) => {
      c.addTo(this.scene);
      c.setIndicator(false);
      c.setExpression('normal');
      const a = this.actors[i];
      a.pos.copy(this.homeOf(i)); a.from.copy(a.pos); a.to.copy(a.pos); a.hopT = 1;
      c.root.position.copy(a.pos);
      c.setVisible(this.slotsOn[i]);
    });
  }

  homeOf(i) {
    if (this.mode === 'podium') {
      // 4th place steps aside first, then 3rd, 2nd and the winner hop onto the podium
      const k = this.podiumSlot?.[i] ?? 3;
      const at = [2.6, 2.0, 1.5, 0.9][k];
      if ((this.modeT || 0) < at) return SPOTS[i].clone();
      return PODIUM_POS[k].clone().add(_v.set(0, PODIUM_H[k], 0));
    }
    if (this.mode === 'standings') return SPOTS[i].clone().add(_v.set(0, this.pillarH[i], 0));
    return SPOTS[i].clone();
  }

  setSlots(on, colors) {
    for (let i = 0; i < 4; i++) {
      const was = this.slotsOn[i];
      this.slotsOn[i] = !!on[i];
      if (colors?.[i]) this.slotColors[i] = colors[i];
      const c = this.chars[i];
      if (!c) continue;
      if (on[i] && !was) { c.setVisible(true); this.pop(i); }
      else if (!on[i] && was) { c.setVisible(false); this.engine.fx.smokePuff(SPOTS[i].x, 1, SPOTS[i].z, 8, 0xffffff, 0.7); }
    }
  }

  pop(i) {
    const a = this.actors[i];
    if (!a) return;
    const p = this.chars[i]?.root.position || SPOTS[i];
    this.engine.fx.confetti(p.x, p.y + 1.5, p.z, 46, undefined, { spread: 0.5, speedMin: 2, speedMax: 6 });
    this.engine.fx.sparkle(p.x, p.y + 1, p.z, 0xffffff, 12);
    this.cheer(i, 1.6);
  }

  cheer(i, dur = 1.5, anim = 'cheer') { const a = this.actors[i]; if (a) { a.anim = anim; a.animUntil = this.t + dur; } }

  hopTo(i, target) {
    const a = this.actors[i];
    a.from.copy(this.chars[i].root.position); a.to.copy(target); a.hopT = 0;
  }

  setMode(mode, data = {}) {
    this.mode = mode;
    this.modeT = 0;
    this.podium.visible = mode === 'podium';
    for (const p of this.pillars) p.visible = mode === 'standings';
    if (mode === 'standings') {
      this.points = data.points || this.points;
      const max = Math.max(1, ...this.points);
      this.pillarGoal = this.points.map((p) => 0.15 + (p / max) * 2.4);
      if (!this.pillarAnim) this.pillarH = this.pillarH.map((h) => h || 0.15);
      this.pillarAnim = true;
      this.pillars.forEach((m, i) => m.material.color.set(COLORS.find((c) => c.id === this.slotColors[i])?.hex || '#fff'));
      this.leader = data.leader ?? -1;
    } else { this.pillarAnim = false; this.pillarH = [0, 0, 0, 0]; }
    if (mode === 'podium') {
      this.podiumSlot = data.slots; // char index -> podium position 0..3
      this.podiumK = 0;
      this.podium.scale.y = 0.001;
      this.celebrate = data.places || null;
    }
    if (this.chars.length) for (let i = 0; i < 4; i++) if (this.chars[i]) this.hopTo(i, this.homeOf(i));
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    if (!this.built) return;
    this.t += dt;
    this.modeT = (this.modeT || 0) + dt;
    const t = this.t;
    // trophy & props
    this.trophy.rotation.y += dt * 0.35;
    this.star.material.emissiveIntensity = 1.6 + Math.sin(t * 3) * 0.4;
    if (Math.random() < dt * 1.2) { const tp = this.trophy.getWorldPosition(_v); this.engine.fx.sparkle(tp.x + (Math.random() - 0.5) * 2.4, tp.y + 1 + Math.random() * 2.6, tp.z + 0.6, 0xfff0a0, 3); }
    for (const f of this.floaters) { f.grp.position.y = f.y0 + Math.sin(t * f.sp + f.ph) * 0.35; f.grp.rotation.y += dt * 0.05; }
    if (this.bombSpark) { const k = 0.7 + Math.random() * 0.6; this.bombSpark.scale.setScalar(k); }
    // balloons
    for (let i = 0; i < this.balloonData.length; i++) {
      const b = this.balloonData[i];
      b.y += b.sp * dt;
      if (b.y > 26) b.y = -12;
      _q.setFromAxisAngle(_v.set(0, 0, 1), Math.sin(t * 0.8 + b.ph) * 0.12);
      _m.compose(_s.set(b.x + Math.sin(t * 0.5 + b.ph) * 0.4, b.y, b.z), _q, _v.setScalar(b.s));
      this.balloons.setMatrixAt(i, _m);
    }
    this.balloons.instanceMatrix.needsUpdate = true;
    // bulbs chase
    for (let i = 0; i < 56; i++) {
      const on = (Math.floor(t * 8) + i) % 4 === 0 || this.mode === 'podium' && (Math.floor(t * 12) + i) % 2 === 0;
      const col = COLORS[(i >> 1) % COLORS.length].hex;
      _c.set(col).multiplyScalar(on ? 3.2 : 0.7);
      this.bulbs.setColorAt(i, _c);
    }
    this.bulbs.instanceColor.needsUpdate = true;
    // beams sweep
    for (const b of this.beams) {
      b.m.rotation.z = Math.sin(t * 0.6 + b.ph) * 0.45;
      b.m.rotation.x = Math.cos(t * 0.45 + b.ph) * 0.35;
      b.m.visible = this.mode !== 'lobby';
    }
    // spot rings
    for (let i = 0; i < 4; i++) {
      const m = this.spotMats[i];
      if (this.slotsOn[i]) { m.color.set(COLORS.find((c) => c.id === this.slotColors[i])?.hex || '#fff').multiplyScalar(1.6); m.opacity = 0.85; }
      else { m.color.setRGB(1, 1, 1); m.opacity = 0.25 + 0.25 * (0.5 + 0.5 * Math.sin(t * 3 + i)); }
      this.spotRings[i].visible = this.mode === 'lobby' || this.mode === 'title';
    }
    // pillars
    if (this.mode === 'standings' && this.pillarGoal) {
      for (let i = 0; i < 4; i++) {
        this.pillarH[i] = damp(this.pillarH[i], this.modeT > 0.4 ? this.pillarGoal[i] : 0.15, 3, dt);
        const p = this.pillars[i];
        p.scale.y = this.pillarH[i]; p.position.y = 0.62 + this.pillarH[i] / 2;
        p.visible = this.slotsOn[i];
      }
    }
    if (this.mode === 'podium') {
      this.podiumK = damp(this.podiumK, this.modeT > 0.3 ? 1 : 0, 3, dt);
      this.podium.scale.y = Math.max(0.001, this.podiumK);
      if (this.modeT > 1.2 && Math.random() < dt * 2.5) {
        const x = (Math.random() - 0.5) * 9, z = (Math.random() - 0.5) * 3;
        this.engine.fx.confetti(x, 7 + Math.random() * 2, z, 30, undefined, { spread: 1.4, speedMin: 1, speedMax: 3, up: 0 });
      }
    }
    // characters
    const cam = this.engine.camera.position;
    for (let i = 0; i < this.chars.length; i++) {
      const c = this.chars[i], a = this.actors[i];
      if (!c || !a) continue;
      const home = this.homeOf(i);
      if (a.hopT >= 1 && a.to.distanceToSquared(home) > 0.0004) { if (a.to.distanceToSquared(home) > 0.09) this.hopTo(i, home); else { a.to.copy(home); a.pos.copy(home); } }
      let anim = a.animUntil > t ? a.anim : 'idle';
      const st = c.state;
      if (a.hopT < 1) {
        a.hopT = Math.min(1, a.hopT + dt / 0.55);
        const k = a.hopT;
        a.pos.lerpVectors(a.from, a.to, k);
        a.pos.y += Math.sin(k * Math.PI) * (0.8 + Math.abs(a.to.y - a.from.y) * 0.6);
        anim = 'jump';
        st.grounded = a.hopT >= 1; st.vy = a.hopT < 0.5 ? 4 : -4;
      } else { a.pos.copy(a.to); st.grounded = true; st.vy = 0; }
      if (this.mode === 'podium' && this.celebrate && a.hopT >= 1 && this.modeT > 1) anim = this.celebrate[i] === 1 ? 'win' : this.celebrate[i] <= 3 ? 'cheer' : 'lose';
      if (this.mode === 'standings' && a.hopT >= 1 && this.modeT > 1.2 && i === this.leader) anim = 'win';
      st.x = a.pos.x; st.y = a.pos.y; st.z = a.pos.z;
      st.yaw = Math.atan2(cam.x - a.pos.x, cam.z - a.pos.z) * 0.85;
      st.vx = st.vz = 0; st.groundY = a.to.y; st.anim = anim;
      c.update(dt, st);
    }
    this.updateCamera(dt);
  }

  updateCamera(dt) {
    const rig = this.engine.rig, t = this.t;
    const aspect = this.engine.camera.aspect;
    const portrait = aspect < 0.9;
    const pts = [];
    switch (this.mode) {
      case 'title': {
        for (const s of SPOTS) pts.push({ x: s.x, y: 0.6, z: s.z }, { x: s.x, y: 2.3, z: s.z });
        pts.push({ x: 0, y: 5.6, z: -6.6 }, { x: 0, y: -2.2, z: 2 }, { x: 0, y: 7.5, z: 1 });
        rig.frame(pts, { yaw: Math.sin(t * 0.08) * 0.32, pitch: 0.2, fov: 40, margin: 0.5, minDist: 9, maxDist: 40, pad: 0.04, padTop: 0.02 });
        break;
      }
      case 'lobby': {
        for (const s of SPOTS) pts.push({ x: s.x, y: 0.6, z: s.z }, { x: s.x, y: 2.4, z: s.z });
        pts.push({ x: 0, y: portrait ? -5.5 : -3.6, z: SPOTS[0].z });
        rig.frame(pts, { yaw: Math.sin(t * 0.1) * 0.05, pitch: 0.14, fov: 36, margin: 0.4, minDist: 7, maxDist: 40, pad: 0.03, padTop: 0.16 });
        break;
      }
      case 'standings': {
        for (let i = 0; i < 4; i++) if (this.slotsOn[i]) { const p = this.homeOf(i); pts.push({ x: p.x, y: p.y, z: p.z }, { x: p.x, y: p.y + 2.2, z: p.z }); }
        if (!pts.length) pts.push({ x: 0, y: 1, z: 0 });
        if (portrait || aspect < 1.25) pts.push({ x: 0, y: -4.5, z: SPOTS[0].z });
        rig.frame(pts, { yaw: 0.05, pitch: 0.16, fov: 36, margin: 0.4, minDist: 7, maxDist: 40, pad: 0.04, padTop: 0.05, padRight: portrait || aspect < 1.25 ? 0 : 0.74 });
        break;
      }
      case 'podium': {
        for (const p of PODIUM_POS) pts.push({ x: p.x, y: 0.6, z: p.z }, { x: p.x, y: 3.9, z: p.z });
        pts.push({ x: 0, y: -1.2, z: 1 });
        rig.frame(pts, { yaw: Math.sin(t * 0.25) * 0.12, pitch: 0.12, fov: 38, margin: 0.4, minDist: 7, maxDist: 40, pad: 0.05, padTop: 0.2 });
        break;
      }
      case 'roulette': {
        // players in the lower half (the reel UI sits on top), trophy rising behind them
        for (let i = 0; i < 4; i++) if (this.slotsOn[i]) { const p = SPOTS[i]; pts.push({ x: p.x, y: 0.6, z: p.z }, { x: p.x, y: 2.3, z: p.z }); }
        pts.push({ x: 0, y: 0.6, z: -6.6 });
        rig.frame(pts, { yaw: Math.sin(t * 0.22) * 0.12, pitch: 0.2, fov: 40, margin: 0.5, minDist: 8, maxDist: 40, pad: 0.05, padTop: portrait ? 0.5 : 0.44 });
        break;
      }
      default: { // setup / online / settings / pick
        pts.push({ x: -9, y: 0, z: -6 }, { x: 9, y: 0, z: 4 }, { x: 0, y: 6, z: -6.6 });
        rig.frame(pts, { yaw: 0.7 + t * 0.03, pitch: 0.3, fov: 40, margin: 0.5, minDist: 10, maxDist: 60, pad: 0, padTop: 0 });
        break;
      }
    }
    rig.lambda = 2.2;
  }
}
