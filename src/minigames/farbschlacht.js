// Farbschlacht: push your paint roller over the playground and colour as much floor as possible.
// A = Farbbombe (hop that splats a big circle on landing and shoves the others away).
import * as THREE from 'three';
import { Minigame } from '../game/minigame.js';
import { makeMover, stepMover, collidePlayers, steer, knock, MOVE_DEFAULTS, BotBrain } from '../game/controller.js';
import { setupStage } from '../engine/environment.js';
import { canvasTexture, noiseNormalMap } from '../engine/materials.js';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { clamp, TAU, damp } from '../engine/util.js';
import { COLORS } from '../config.js';

const DURATION = 60;
const G = 28;                       // grid cells per side
const HALF = 7;                     // arena half size (m)
const CELL = (HALF * 2) / G;        // 0.5 m
const CELLS = G * G;
const BRUSH = 0.62;                 // roller paint radius
const MEGA_BRUSH = 1.2;
const ROLLER_OFF = 0.8;             // roller distance in front of the body
const BOMB_R = 1.85;
const BOMB_CD = 3.4;
const HOP_SPEED = 7.8, HOP_VY = 10.5;
const MEGA_TIME = 6;
const PAINT_PX = 256;               // paint canvas resolution
const WALL_H = 0.9;
const CFG = { ...MOVE_DEFAULTS, speed: 6.4, accel: 55, jumpButton: null, dashButton: null, knock: 9, knockLift: 3.2, dashKnock: 9, restitution: 0.7 };

const colorHex = (id) => (COLORS.find((c) => c.id === id) || COLORS[0]).hex;
const hash = (n) => { n = (n ^ 61) ^ (n >>> 16); n = (n + (n << 3)) | 0; n ^= n >>> 4; n = Math.imul(n, 0x27d4eb2d); n ^= n >>> 15; return (n >>> 0) / 4294967296; };

// ---------- geometry helpers (vertex coloured, merged decor) -----------------------------------
function tint(geo, color) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
function place(geo, x, y, z, rx = 0, ry = 0, rz = 0, s = 1) {
  const sc = Array.isArray(s) ? new THREE.Vector3(s[0], s[1], s[2]) : new THREE.Vector3(s, s, s);
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), sc);
  geo.applyMatrix4(m);
  return geo;
}

const FLOOR_VERT_COMMON = '#include <common>\nvarying vec3 vPW;';
const FLOOR_VERT_PROJ = '#include <project_vertex>\nvPW = (modelMatrix * vec4(transformed, 1.0)).xyz;';

export default class Farbschlacht extends Minigame {
  static meta = {
    id: 'farbschlacht', title: 'Farbschlacht', music: 'farbschlacht', duration: DURATION,
    howto: [
      'Schiebt eure Farbrolle über den Boden und färbt ihn in eurer Farbe!',
      'A: Farbbombe – ein Hüpfer, der beim Landen alles rundherum einfärbt und Gegner wegschubst.',
      'Schnappt euch die Farbeimer! Wer am Ende die meiste Fläche hat, gewinnt.',
    ],
    controls: { move: true, a: 'Farbbombe', b: null },
  };

  // ---------- state ---------------------------------------------------------------------------
  initState() {
    this.grid = new Uint8Array(CELLS);           // host: owner per cell (0 = free, i+1)
    this.gridChars = new Uint8Array(CELLS).fill(48);
    this.dec = new TextDecoder('latin1');
    this.counts = new Array(this.n).fill(0);
    this.dirty = false;
    const p = [];
    const starts = [[-1, -1], [1, 1], [1, -1], [-1, 1]];
    for (let i = 0; i < this.n; i++) {
      const [sx, sz] = starts[i];
      const m = makeMover(sx * (HALF - 2.2), sz * (HALF - 2.2), Math.atan2(-sx, -sz));
      m.cd = 1.2; m.bomb = 0; m.mega = 0;
      p.push(m);
    }
    return { t: 0, over: false, p, g: '0'.repeat(CELLS), c: new Array(this.n).fill(0), pu: null, ev: [], _nextPu: 7 + this.rand() * 3, _lead: -1, _leadT: 0, _leadSaid: -10 };
  }

  cellIndex(x, z) {
    const cx = Math.floor((x + HALF) / CELL), cz = Math.floor((z + HALF) / CELL);
    if (cx < 0 || cz < 0 || cx >= G || cz >= G) return -1;
    return cz * G + cx;
  }

  // Host: paint every cell whose centre lies within r of (x, z). Returns the number of changed cells.
  paint(i, x, z, r) {
    const code = i + 1, g = this.grid;
    const c0 = Math.max(0, Math.floor((x - r + HALF) / CELL)), c1 = Math.min(G - 1, Math.floor((x + r + HALF) / CELL));
    const r0 = Math.max(0, Math.floor((z - r + HALF) / CELL)), r1 = Math.min(G - 1, Math.floor((z + r + HALF) / CELL));
    const rr = r * r;
    let changed = 0;
    for (let cz = r0; cz <= r1; cz++) {
      const pz = -HALF + (cz + 0.5) * CELL;
      for (let cx = c0; cx <= c1; cx++) {
        const px = -HALF + (cx + 0.5) * CELL;
        if ((px - x) * (px - x) + (pz - z) * (pz - z) > rr) continue;
        const k = cz * G + cx, old = g[k];
        if (old === code) continue;
        if (old) this.counts[old - 1]--;
        g[k] = code; this.gridChars[k] = 48 + code; this.counts[i]++;
        changed++;
      }
    }
    if (changed) this.dirty = true;
    return changed;
  }

  // ---------- visuals -------------------------------------------------------------------------
  async build() {
    const scene = this.scene;
    const { rig } = setupStage(this.engine, scene, 'day', {
      radius: 11.5, sunDir: [0.42, 0.82, 0.38], sunIntensity: 3.0, envIntensity: 0.95, fogNear: 55, fogFar: 190,
      envSky: { horizon: '#e9f4ff', bottom: '#a8d08a' }, groundColor: '#9fd47a', hemiIntensity: 0.4,
    });
    this.rig = rig;
    this.arena = { x: 0, y: 0, z: 0, r: 10 };
    this.paintColors = this.players.map((p) => colorHex(p.color));

    // ---- paint canvas (shared by host & clients, driven by the grid string) ----
    const cv = document.createElement('canvas');
    cv.width = cv.height = PAINT_PX;
    this.pctx = cv.getContext('2d');
    this.paintTex = new THREE.CanvasTexture(cv);
    this.paintTex.colorSpace = THREE.SRGBColorSpace;
    this.paintTex.generateMipmaps = false;
    this.paintTex.minFilter = THREE.LinearFilter;
    this.paintTex.magFilter = THREE.LinearFilter;
    this.paintTex.wrapS = this.paintTex.wrapT = THREE.ClampToEdgeWrapping;
    this.lastG = '0'.repeat(CELLS);
    this.stampSeq = 0;

    // ---- floor ----
    const tiles = canvasTexture('farbTiles', 512, (g, w) => {
      const n = 14, s = w / n;
      g.fillStyle = '#e9e5dc'; g.fillRect(0, 0, w, w);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
        const v = 244 - ((x * 7 + y * 13) % 5) * 2;
        g.fillStyle = `rgb(${v},${v - 2},${v - 7})`;
        g.beginPath();
        if (g.roundRect) g.roundRect(x * s + 1.6, y * s + 1.6, s - 3.2, s - 3.2, 5); else g.rect(x * s + 1.6, y * s + 1.6, s - 3.2, s - 3.2);
        g.fill();
      }
    });
    const floorMat = new THREE.MeshPhysicalMaterial({ map: tiles, roughness: 0.62, clearcoat: 0.25, clearcoatRoughness: 0.4, normalMap: noiseNormalMap({ scale: 24, strength: 0.6, seed: 31 }), normalScale: new THREE.Vector2(0.25, 0.25) });
    const paintTex = this.paintTex;
    floorMat.customProgramCacheKey = () => 'farbFloor';
    floorMat.onBeforeCompile = (sh) => {
      sh.uniforms.paintMap = { value: paintTex };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', FLOOR_VERT_COMMON).replace('#include <project_vertex>', FLOOR_VERT_PROJ);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D paintMap;\nvarying vec3 vPW;')
        .replace('#include <map_fragment>', `#include <map_fragment>
  vec2 puv = vec2((vPW.x + ${HALF.toFixed(2)}) / ${(2 * HALF).toFixed(2)}, 1.0 - (vPW.z + ${HALF.toFixed(2)}) / ${(2 * HALF).toFixed(2)});
  vec4 pcol = texture2D(paintMap, puv);
  float paintCov = smoothstep(0.34, 0.6, pcol.a);
  diffuseColor.rgb = mix(diffuseColor.rgb, pcol.rgb * 0.92, paintCov);`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, 0.2, paintCov);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    float pe = 1.3 / ${PAINT_PX.toFixed(1)};
    float ax = texture2D(paintMap, puv + vec2(pe, 0.0)).a - texture2D(paintMap, puv - vec2(pe, 0.0)).a;
    float az = texture2D(paintMap, puv - vec2(0.0, pe)).a - texture2D(paintMap, puv + vec2(0.0, pe)).a;
    vec3 pn = normalize(vec3(-ax * 1.5, 1.0, -az * 1.5));
    vec3 pnv = normalize((viewMatrix * vec4(pn, 0.0)).xyz);
    float edgeK = clamp((abs(ax) + abs(az)) * 3.0 + paintCov, 0.0, 1.0);
    normal = normalize(mix(normal, pnv, edgeK));
  }`)
        .replace('#include <clearcoat_normal_fragment_begin>', `#include <clearcoat_normal_fragment_begin>
#ifdef USE_CLEARCOAT
  clearcoatNormal = normalize(mix(clearcoatNormal, normal, paintCov));
#endif`)
        .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_CLEARCOAT
  material.clearcoat = mix(material.clearcoat, 1.0, paintCov);
  material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.05, paintCov);
#endif`);
    };
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2), floorMat);
    floor.receiveShadow = true;
    scene.add(floor);
    // floor slab (gives the arena some thickness above the lawn)
    const slabMat = new THREE.MeshStandardMaterial({ color: 0xd9d2c4, roughness: 0.8 });
    const slab = new THREE.Mesh(new RoundedBoxGeometry(HALF * 2 + 2.6, 0.6, HALF * 2 + 2.6, 3, 0.18), slabMat);
    slab.position.y = -0.31; slab.receiveShadow = true;
    scene.add(slab);

    this.buildWalls();
    this.buildScenery();
    this.buildRollers();
    this.buildPowerup();

    this.addChars();
    this.cam = { pitch: 0.98, fov: 36 };
    this.frameCam(true);
    this.engine.rig.lambda = 3;
    const pp = this.engine.post.params;
    pp.exposure = 1.02; pp.bloomStrength = 0.45; pp.saturation = 1.12; pp.contrast = 1.05; pp.vignette = 0.28;
    this.brains = this.players.map((p) => new BotBrain(this.simRand, p.skill ?? 0.5));
    this.world = {
      ground: () => 0,
      collide: (p) => {
        const lim = HALF - CFG.radius;
        if (p.x < -lim) { p.x = -lim; if (p.vx < 0) p.vx *= -0.3; }
        if (p.x > lim) { p.x = lim; if (p.vx > 0) p.vx *= -0.3; }
        if (p.z < -lim) { p.z = -lim; if (p.vz < 0) p.vz *= -0.3; }
        if (p.z > lim) { p.z = lim; if (p.vz > 0) p.vz *= -0.3; }
      },
    };
    this.trailT = this.players.map(() => 0);
  }

  buildWalls() {
    const palette = ['#ff5d8f', '#ffc83a', '#2fd6ff', '#9d5cff', '#3ddc84', '#ff8a3d'];
    const geos = [];
    const seg = 7, len = (HALF * 2) / seg, off = HALF + 0.34;
    let ci = 0;
    for (let side = 0; side < 4; side++) {
      for (let k = 0; k < seg; k++) {
        const t = -HALF + (k + 0.5) * len;
        const g = new RoundedBoxGeometry(len - 0.08, WALL_H, 0.62, 3, 0.2);
        const col = palette[ci++ % palette.length];
        const [x, z, ry] = side === 0 ? [t, -off, 0] : side === 1 ? [t, off, 0] : side === 2 ? [-off, t, Math.PI / 2] : [off, t, Math.PI / 2];
        geos.push(place(tint(g, col), x, WALL_H / 2, z, 0, ry));
        // white cushion seam on the inner face
        const seam = new RoundedBoxGeometry(len - 0.5, 0.1, 0.66, 2, 0.04);
        geos.push(place(tint(seam, '#ffffff'), x, WALL_H * 0.45, z, 0, ry));
      }
    }
    // corner posts with balls
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const post = new THREE.CylinderGeometry(0.52, 0.58, 1.3, 24);
      geos.push(place(tint(post, '#ffffff'), sx * off, 0.65, sz * off));
      const ball = new THREE.SphereGeometry(0.5, 24, 16);
      geos.push(place(tint(ball, palette[(sx + 2 + sz) & 3]), sx * off, 1.62, sz * off));
    }
    const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.25 });
    const walls = new THREE.Mesh(mergeGeometries(geos), mat);
    walls.castShadow = true; walls.receiveShadow = true;
    this.scene.add(walls);
  }

  buildScenery() {
    const scene = this.scene, r = this.rand;
    // lawn
    const lawnMat = new THREE.MeshStandardMaterial({ color: 0x7fcf5a, roughness: 0.95, normalMap: noiseNormalMap({ scale: 18, strength: 1.2, seed: 8 }), normalScale: new THREE.Vector2(0.5, 0.5) });
    lawnMat.normalMap.repeat.set(10, 10);
    const lawn = new THREE.Mesh(new THREE.CircleGeometry(160, 64).rotateX(-Math.PI / 2), lawnMat);
    lawn.position.y = -0.6; lawn.receiveShadow = true;
    scene.add(lawn);

    const decor = [];
    const paints = ['#ff4757', '#3d7eff', '#2fcf6f', '#ffc83a', '#9d5cff', '#ff6fb8', '#1fd3c3', '#ff8a3d'];
    // paint splats on the lawn
    for (let i = 0; i < 26; i++) {
      const a = r() * TAU, d = HALF + 3.2 + r() * 9;
      const col = paints[i % paints.length];
      const n = 3 + ((r() * 3) | 0);
      const cx = Math.cos(a) * d, cz = Math.sin(a) * d;
      const blob = new THREE.CircleGeometry(0.6 + r() * 0.9, 18).rotateX(-Math.PI / 2);
      decor.push(place(tint(blob, col), cx, -0.585, cz));
      for (let k = 0; k < n; k++) {
        const dd = new THREE.CircleGeometry(0.12 + r() * 0.22, 12).rotateX(-Math.PI / 2);
        const aa = r() * TAU, rr = 0.9 + r() * 1.4;
        decor.push(place(tint(dd, col), cx + Math.cos(aa) * rr, -0.583, cz + Math.sin(aa) * rr));
      }
    }
    // giant paint buckets with drips
    const buckets = [[-HALF - 3.6, -HALF + 1.5, '#ff4fa0'], [HALF + 3.8, -HALF + 3.0, '#2fd6ff'], [-HALF - 3.4, HALF - 2.5, '#ffc83a'], [HALF + 3.5, HALF - 1.2, '#3ddc84'], [-3.5, -HALF - 4.2, '#9d5cff'], [4.5, -HALF - 4.6, '#ff8a3d']];
    for (const [x, z, col] of buckets) {
      const s = 0.85 + r() * 0.4;
      const tilt = (r() - 0.5) * 0.12;
      const body = new THREE.CylinderGeometry(0.95 * s, 0.8 * s, 1.5 * s, 28, 1, true);
      decor.push(place(tint(body, '#f4f4f8'), x, -0.6 + 0.75 * s, z, tilt, 0, tilt));
      const bottom = new THREE.CircleGeometry(0.8 * s, 28).rotateX(Math.PI / 2);
      decor.push(place(tint(bottom, '#dcdce4'), x, -0.6 + 0.01, z));
      const band = new THREE.CylinderGeometry(0.965 * s, 0.93 * s, 0.38 * s, 28, 1, true);
      decor.push(place(tint(band, col), x, -0.6 + 1.0 * s, z, tilt, 0, tilt));
      const paintTop = new THREE.CircleGeometry(0.9 * s, 28).rotateX(-Math.PI / 2);
      decor.push(place(tint(paintTop, col), x, -0.6 + 1.42 * s, z, tilt, 0, tilt));
      const rim = new THREE.TorusGeometry(0.95 * s, 0.06 * s, 8, 28).rotateX(Math.PI / 2);
      decor.push(place(tint(rim, '#c9ccd6'), x, -0.6 + 1.5 * s, z, tilt, 0, tilt));
      for (let k = 0; k < 4; k++) {
        const a = r() * TAU, len = 0.4 + r() * 0.6;
        const drip = new THREE.CapsuleGeometry(0.09 * s, len * s, 4, 8);
        decor.push(place(tint(drip, col), x + Math.cos(a) * 0.93 * s, -0.6 + (1.5 - len * 0.5 - 0.08) * s, z + Math.sin(a) * 0.93 * s));
      }
      const puddle = new THREE.CircleGeometry(1.4 * s, 20).rotateX(-Math.PI / 2);
      decor.push(place(tint(puddle, col), x + 0.6, -0.584, z + 0.4));
    }
    // giant brushes leaning on the buckets
    for (const [x, z, col] of [buckets[0], buckets[3]]) {
      const ang = 0.5;
      const handle = new THREE.CylinderGeometry(0.09, 0.11, 2.6, 12);
      decor.push(place(tint(handle, '#c98a4b'), x + 0.2, 1.0, z, 0, 0, ang));
      const ferrule = new THREE.CylinderGeometry(0.2, 0.17, 0.35, 16);
      decor.push(place(tint(ferrule, '#c9ccd6'), x + 0.2 - Math.sin(ang) * 1.38, 1.0 - Math.cos(ang) * 1.38, z, 0, 0, ang));
      const bristle = new THREE.CylinderGeometry(0.24, 0.2, 0.5, 16);
      decor.push(place(tint(bristle, col), x + 0.2 - Math.sin(ang) * 1.78, 1.0 - Math.cos(ang) * 1.78, z, 0, 0, ang));
    }
    // bunting between poles behind the far wall
    const poles = [[-HALF - 1.6, -HALF - 2.2], [0, -HALF - 2.6], [HALF + 1.6, -HALF - 2.2]];
    for (const [x, z] of poles) {
      decor.push(place(tint(new THREE.CylinderGeometry(0.08, 0.1, 4.2, 10), '#ffffff'), x, 1.5, z));
      decor.push(place(tint(new THREE.SphereGeometry(0.16, 12, 8), '#ffc83a'), x, 3.65, z));
    }
    for (let k = 0; k < poles.length - 1; k++) {
      const [x0, z0] = poles[k], [x1, z1] = poles[k + 1];
      const flags = 9;
      for (let f = 0; f < flags; f++) {
        const t = (f + 0.5) / flags;
        const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
        const sag = Math.sin(t * Math.PI) * 0.6;
        const tri = new THREE.BufferGeometry();
        tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.22, 0, 0, 0.22, 0, 0, 0, -0.5, 0], 3));
        tri.computeVertexNormals();
        decor.push(place(tint(tri, paints[(f + k * 3) % paints.length]), x, 3.45 - sag, z, 0, Math.atan2(z1 - z0, x1 - x0) * -1));
      }
    }
    const decorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide });
    const decorMesh = new THREE.Mesh(mergeGeometries(decor), decorMat);
    decorMesh.castShadow = true; decorMesh.receiveShadow = true;
    scene.add(decorMesh);

    // lollipop trees (instanced)
    const trees = [];
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * TAU + r() * 0.2;
      const d = HALF + 7 + r() * 16;
      trees.push([Math.cos(a) * d, Math.sin(a) * d, 1.1 + r() * 1.2]);
    }
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 2.2, 10).translate(0, 1.1, 0);
    const crownGeo = new THREE.IcosahedronGeometry(1, 2);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x9a6a46, roughness: 0.8 }), trees.length);
    const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ roughness: 0.55 }), trees.length * 2);
    const crownCols = ['#5fd35b', '#3fbf6f', '#8fe04f', '#ff9ccf', '#ffd24f', '#57d7c8'];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    let ci = 0;
    trees.forEach(([x, z, s], i) => {
      m4.compose(v.set(x, -0.6, z), q.identity(), sc.set(s, s, s)); trunks.setMatrixAt(i, m4);
      const col = new THREE.Color(crownCols[(r() * crownCols.length) | 0]);
      m4.compose(v.set(x, -0.6 + 2.6 * s, z), q.identity(), sc.set(1.25 * s, 1.15 * s, 1.25 * s)); crowns.setMatrixAt(ci, m4); crowns.setColorAt(ci++, col);
      m4.compose(v.set(x + 0.55 * s, -0.6 + 2.0 * s, z + 0.3 * s), q.identity(), sc.set(0.8 * s, 0.75 * s, 0.8 * s)); crowns.setMatrixAt(ci, m4); crowns.setColorAt(ci++, col.clone().offsetHSL(0, 0, -0.06));
    });
    trunks.castShadow = crowns.castShadow = true;
    scene.add(trunks, crowns);

    // rolling hills far away
    const hills = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU + r() * 0.3, d = 90 + r() * 40;
      const h = new THREE.SphereGeometry(1, 24, 12);
      hills.push(place(tint(h, i % 2 ? '#8ed46a' : '#74c25a'), Math.cos(a) * d, -6, Math.sin(a) * d, 0, 0, 0, [26 + r() * 18, 10 + r() * 10, 22 + r() * 14]));
    }
    scene.add(new THREE.Mesh(mergeGeometries(hills), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })));
  }

  buildRollers() {
    this.rollers = [];
    const handleGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 8);
    const frameGeo = new THREE.TorusGeometry(0.5, 0.03, 6, 20, Math.PI);
    const rollGeo = new THREE.CylinderGeometry(0.2, 0.2, 1.12, 24).rotateZ(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.215, 0.215, 0.07, 20).rotateZ(Math.PI / 2);
    const metal = new THREE.MeshStandardMaterial({ color: 0xf2f2f6, roughness: 0.3, metalness: 0.2 });
    for (let i = 0; i < this.n; i++) {
      const g = new THREE.Group();
      const handle = new THREE.Mesh(handleGeo, metal);
      // from the hands (0, 0.62, 0.38) to the frame top (0, 0.42, ROLLER_OFF - 0.08)
      const a = new THREE.Vector3(0, 0.66, 0.36), b = new THREE.Vector3(0, 0.47, ROLLER_OFF - 0.1);
      handle.position.copy(a).add(b).multiplyScalar(0.5);
      handle.scale.y = a.distanceTo(b);
      handle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      const frame = new THREE.Mesh(frameGeo, metal);
      frame.position.set(0, 0.2, ROLLER_OFF); frame.scale.set(1.18, 0.55, 1);
      const paintMat = new THREE.MeshPhysicalMaterial({ color: this.paintColors[i], roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 });
      const roll = new THREE.Mesh(rollGeo, paintMat);
      roll.position.set(0, 0.2, ROLLER_OFF);
      const capL = new THREE.Mesh(capGeo, metal); capL.position.set(-0.59, 0.2, ROLLER_OFF);
      const capR = new THREE.Mesh(capGeo, metal); capR.position.set(0.59, 0.2, ROLLER_OFF);
      roll.castShadow = true; handle.castShadow = true;
      const widthGroup = new THREE.Group();
      widthGroup.add(frame, roll, capL, capR);
      g.add(handle, widthGroup);
      this.scene.add(g);
      this.rollers.push({ g, roll, widthGroup, spin: 0, width: 1, lastX: 0, lastZ: 0 });
    }
  }

  buildPowerup() {
    const g = new THREE.Group();
    const s = 0.55;
    const bucketMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.5 * s, 0.4 * s, 0.8 * s, 24), bucketMat);
    const rainbow = canvasTexture('farbRainbow', [256, 8], (c, w, h) => {
      const gr = c.createLinearGradient(0, 0, w, 0);
      ['#ff4757', '#ff8a3d', '#ffc83a', '#2fcf6f', '#2fd6ff', '#3d7eff', '#9d5cff', '#ff4757'].forEach((col, k, arr) => gr.addColorStop(k / (arr.length - 1), col));
      c.fillStyle = gr; c.fillRect(0, 0, w, h);
    });
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.512 * s, 0.47 * s, 0.26 * s, 24, 1, true), new THREE.MeshStandardMaterial({ map: rainbow, emissive: 0xffffff, emissiveMap: rainbow, emissiveIntensity: 0.9, roughness: 0.3 }));
    band.position.y = 0.12 * s;
    const top = new THREE.Mesh(new THREE.CircleGeometry(0.46 * s, 24).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: rainbow, emissive: 0xffffff, emissiveMap: rainbow, emissiveIntensity: 1.6, roughness: 0.2 }));
    top.position.y = 0.39 * s;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.42 * s, 0.03 * s, 6, 20, Math.PI), new THREE.MeshStandardMaterial({ color: 0x9aa0b4, metalness: 0.8, roughness: 0.3 }));
    handle.position.y = 0.38 * s;
    g.add(body, band, top, handle);
    body.castShadow = true;
    // glow ring on the floor
    const ringTex = canvasTexture('farbPuRing', 128, (c, w) => {
      const gr = c.createRadialGradient(w / 2, w / 2, w * 0.18, w / 2, w / 2, w / 2);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = gr; c.fillRect(0, 0, w, w);
    });
    const ring = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: ringTex, color: new THREE.Color(1.6, 1.3, 2.0), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    ring.position.y = 0.02;
    this.pu = { g, ring, t: 0, vis: 0 };
    g.visible = false; ring.visible = false;
    this.scene.add(g, ring);
  }

  frameCam(snap = false) {
    const pts = [];
    const e = HALF + 0.75;
    for (const [x, z] of [[-e, -e], [e, -e], [-e, e], [e, e]]) pts.push({ x, y: 0, z }, { x, y: WALL_H, z });
    this.engine.rig.frame(pts, { pitch: this.cam.pitch, fov: this.cam.fov, margin: 0.1, minDist: 10, pad: 0.03, padTop: 0.08 });
    if (snap) this.engine.rig.update(0, true);
  }

  // ---------- simulation (host) -------------------------------------------------------------
  step(dt, inputs) {
    const s = this.state;
    const ev = [];
    for (let i = 0; i < this.n; i++) {
      const p = s.p[i], inp = inputs[i];
      p.cd = Math.max(0, p.cd - dt);
      p.mega = Math.max(0, p.mega - dt);
      // Farbbombe: hop
      if (inp?.aP && p.cd <= 0 && p.gr && p.stun <= 0) {
        let dx = inp.x || 0, dz = inp.y || 0;
        const m = Math.hypot(dx, dz);
        if (m > 0.2) { dx /= m; dz /= m; } else { dx = Math.sin(p.yaw); dz = Math.cos(p.yaw); }
        p.yaw = Math.atan2(dx, dz);
        p.vx = dx * HOP_SPEED; p.vz = dz * HOP_SPEED; p.vy = HOP_VY; p.gr = 0;
        p.bomb = 1; p.cd = BOMB_CD;
        this.emit('hop', i);
      }
      ev.length = 0;
      if (p.mega > 0) p.speedMul = 1.12; else if (p.speedMul) delete p.speedMul;
      stepMover(p, inp, dt, this.world, CFG, ev);
      for (const e of ev) {
        if (e === 'land' && p.bomb) {
          p.bomb = 0;
          this.paint(i, p.x, p.z, BOMB_R);
          this.emit('splat', { i, x: +p.x.toFixed(2), z: +p.z.toFixed(2) });
          for (let j = 0; j < this.n; j++) {
            if (j === i) continue;
            const q = s.p[j];
            const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
            if (d < BOMB_R + 0.5) {
              const nx = d > 1e-3 ? dx / d : 1, nz = d > 1e-3 ? dz / d : 0;
              knock(q, nx, nz, 9.5 * (1.2 - d / (BOMB_R + 0.5) * 0.5), 3.4, true);
              q.stun = Math.max(q.stun, 0.35);
            }
          }
        }
      }
      // roller paints while on the ground
      if (p.gr && !p.bomb) {
        const fx = p.x + Math.sin(p.yaw) * ROLLER_OFF, fz = p.z + Math.cos(p.yaw) * ROLLER_OFF;
        const r = p.mega > 0 ? MEGA_BRUSH : BRUSH;
        this.paint(i, fx, fz, r);
        if (p.mega > 0) this.paint(i, p.x, p.z, 0.75);
      }
    }
    collidePlayers(s.p, CFG, (i, j, strength) => { if (strength > 5) this.emit('bump', { i, j }); });

    // power-ups
    if (s.pu) {
      for (let i = 0; i < this.n; i++) {
        const p = s.p[i];
        if (Math.hypot(p.x - s.pu.x, p.z - s.pu.z) < 1.05 && p.y < 1.2) {
          p.mega = MEGA_TIME;
          this.paint(i, s.pu.x, s.pu.z, 1.4);
          this.emit('mega', { i, x: s.pu.x, z: s.pu.z });
          s.pu = null; s._nextPu = s.t + 8 + this.simRand() * 6;
          break;
        }
      }
    } else if (s.t >= s._nextPu && s.t < DURATION - 4) {
      // spawn where the paint is least "settled": try a few spots, prefer away from players
      let best = null, bs = -1e9;
      for (let k = 0; k < 8; k++) {
        const x = (this.simRand() * 2 - 1) * (HALF - 1.6), z = (this.simRand() * 2 - 1) * (HALF - 1.6);
        let md = 1e9; for (const p of s.p) md = Math.min(md, Math.hypot(p.x - x, p.z - z));
        const sc = Math.min(md, 6) + this.simRand() * 2;
        if (sc > bs) { bs = sc; best = { x: +x.toFixed(2), z: +z.toFixed(2) }; }
      }
      s.pu = best;
      this.emit('pu', best);
    }

    if (this.dirty) { s.g = this.dec.decode(this.gridChars); s.c = this.counts.slice(); this.dirty = false; }

    // leader announcements
    let lead = -1, lc = -1, tie = false;
    for (let i = 0; i < this.n; i++) { if (this.counts[i] > lc) { lc = this.counts[i]; lead = i; tie = false; } else if (this.counts[i] === lc) tie = true; }
    if (tie || lc < 20) lead = -1;
    if (lead !== s._lead) { s._lead = lead; s._leadT = 0; } else s._leadT += dt;
    if (lead >= 0 && s._leadT > 1.2 && s._leadSaid !== lead && s.t - (s._leadSaidT || -10) > 5) {
      s._leadSaid = lead; s._leadSaidT = s.t;
      this.emit('lead', lead);
    }
    if (s.t >= DURATION) s.over = true;
  }

  // ---------- bots ------------------------------------------------------------------------------
  botInput(i, dt) {
    const s = this.state, p = s.p[i], b = this.brains[i];
    const skill = b.skill, own = i + 1;
    const rethink = b.tick(dt);
    const out = { x: 0, y: 0, a: false, b: false, aP: false, bP: false };
    const goal = b.mem.goal;
    const atGoal = goal && Math.hypot(goal.x - p.x, goal.z - p.z) < 0.9;
    b.mem.age = (b.mem.age || 0) + dt;
    if (!goal || atGoal || b.mem.age > 2.6 - skill * 0.8 || (rethink && b.chance(0.25))) {
      b.mem.goal = this.pickGoal(i, skill);
      b.mem.age = 0;
    }
    // power-ups are worth a detour
    if (s.pu) {
      const d = Math.hypot(s.pu.x - p.x, s.pu.z - p.z);
      if (d < 3 + skill * 7) b.mem.goal = { x: s.pu.x, z: s.pu.z };
    }
    const g = b.mem.goal;
    let v = steer(p, g.x, g.z, 0.5);
    // a gentle weave makes the roller cover more ground
    const weave = Math.sin(b.t * (2.2 + (i % 2) * 0.7) + i) * 0.35 * skill;
    v = { x: v.x - v.y * weave, y: v.y + v.x * weave };
    // bomb: when the landing zone is worth it
    if (p.cd <= 0 && p.gr && p.stun <= 0 && rethink) {
      let dx = Math.sin(p.yaw), dz = Math.cos(p.yaw);
      const m = Math.hypot(v.x, v.y);
      if (m > 0.2) { dx = v.x / m; dz = v.y / m; }
      const reach = HOP_SPEED * (2 * HOP_VY / -CFG.gravity);
      const lx = p.x + dx * reach, lz = p.z + dz * reach;
      if (Math.abs(lx) < HALF - 0.8 && Math.abs(lz) < HALF - 0.8) {
        const gain = this.areaGain(own, lx, lz, BOMB_R);
        let foes = 0; for (let j = 0; j < this.n; j++) if (j !== i && Math.hypot(s.p[j].x - lx, s.p[j].z - lz) < BOMB_R) foes++;
        const want = 12 + skill * 14 - foes * 8;
        if (gain > want || b.chance((1 - skill) * 0.08)) { out.a = out.aP = true; out.x = dx; out.y = dz; return out; }
      }
    }
    const noise = (1 - skill) * 0.4;
    out.x = clamp(v.x + (this.simRand() - 0.5) * noise, -1, 1);
    out.y = clamp(v.y + (this.simRand() - 0.5) * noise, -1, 1);
    return out;
  }

  // Number of cells within r of (x, z) not owned by `own` (enemy cells count a bit more).
  areaGain(own, x, z, r) {
    let gain = 0;
    const step = CELL;
    for (let dz = -r; dz <= r; dz += step) for (let dx = -r; dx <= r; dx += step) {
      if (dx * dx + dz * dz > r * r) continue;
      const k = this.cellIndex(x + dx, z + dz);
      if (k < 0) continue;
      const o = this.grid[k];
      if (o !== own) gain += o === 0 ? 1 : 1.3;
    }
    return gain;
  }

  pickGoal(i, skill) {
    const s = this.state, p = s.p[i], own = i + 1;
    const tries = 8 + Math.round(skill * 16);
    let best = null, bs = -1e9;
    for (let k = 0; k < tries; k++) {
      const x = (this.simRand() * 2 - 1) * (HALF - 0.7), z = (this.simRand() * 2 - 1) * (HALF - 0.7);
      const gain = this.areaGain(own, x, z, 1.5);
      const d = Math.hypot(x - p.x, z - p.z);
      let crowd = 0;
      for (let j = 0; j < this.n; j++) {
        if (j === i) continue;
        const dj = Math.hypot(s.p[j].x - x, s.p[j].z - z);
        if (dj < 3.2) crowd += (3.2 - dj) * 1.8;
      }
      const sc = gain * (0.7 + skill * 0.6) - d * (0.45 + skill * 0.25) - crowd + this.simRand() * (1 - skill) * 8;
      if (sc > bs) { bs = sc; best = { x, z }; }
    }
    return best || { x: 0, z: 0 };
  }

  // ---------- rendering (all peers) -------------------------------------------------------
  stampCell(k, code) {
    const ctx = this.pctx, S = PAINT_PX;
    const cx = k % G, cz = (k / G) | 0;
    const h1 = hash(k * 92821 + code * 31 + this.stampSeq * 7), h2 = hash(k * 4271 + code * 977 + this.stampSeq), h3 = hash(k * 131 + this.stampSeq * 17 + code);
    const px = ((cx + 0.5) / G + (h2 - 0.5) * 0.25 / G) * S, py = ((cz + 0.5) / G + (h3 - 0.5) * 0.25 / G) * S;
    const r = ((0.34 + h1 * 0.1) / (2 * HALF)) * S;
    ctx.fillStyle = this.paintColors[code - 1];
    ctx.beginPath(); ctx.arc(px, py, r, 0, TAU); ctx.fill();
  }

  // big organic splat shape (purely visual, the grid already holds the cells)
  stampSplat(i, x, z, R) {
    const ctx = this.pctx, S = PAINT_PX;
    const toPx = (v) => ((v + HALF) / (2 * HALF)) * S;
    const cx = toPx(x), cy = toPx(z), rp = (R / (2 * HALF)) * S;
    ctx.fillStyle = this.paintColors[i];
    ctx.beginPath();
    const n = 26, ph = Math.random() * TAU;
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * TAU;
      const w = 0.9 + 0.07 * Math.sin(a * 5 + ph) + 0.05 * Math.sin(a * 9 + ph * 2);
      const xx = cx + Math.cos(a) * rp * w, yy = cy + Math.sin(a) * rp * w;
      if (k === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
    }
    ctx.closePath(); ctx.fill();
    for (let k = 0; k < 9; k++) {
      const a = Math.random() * TAU, d = rp * (0.85 + Math.random() * 0.25), rr = rp * (0.05 + Math.random() * 0.08);
      ctx.beginPath(); ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rr, 0, TAU); ctx.fill();
    }
  }

  syncPaint() {
    const g = this.state.g;
    if (!g || g === this.lastG) return;
    const old = this.lastG;
    let stamped = false;
    this.stampSeq++;
    for (let k = 0; k < CELLS; k++) {
      const c = g.charCodeAt(k);
      if (c !== old.charCodeAt(k) && c > 48) { this.stampCell(k, c - 48); stamped = true; }
    }
    this.lastG = g;
    if (stamped) this.paintTex.needsUpdate = true;
  }

  render(dt) {
    const s = this.state;
    const fx = this.engine.fx;
    // the paint canvas is uploaded at most ~30x per second (the host changes the grid every tick)
    this.paintAcc = (this.paintAcc || 0) + dt;
    if (this.paintAcc >= 1 / 32 || this.splatPending) {
      this.paintAcc = 0;
      this.syncPaint();
      if (this.splatPending) { this.paintTex.needsUpdate = true; this.splatPending = false; }
    }

    for (let i = 0; i < this.n; i++) {
      const p = s.p[i];
      const moving = Math.hypot(p.vx, p.vz) > 0.6;
      const anim = p.stun > 0 ? 'stun' : !p.gr ? (p.vy > 0 ? 'jump' : 'fall') : moving ? 'push' : 'aim';
      this.syncChar(i, p, dt, anim);
      const c = this.chars[i];
      // roller follows the (smoothed) character
      const R = this.rollers[i];
      R.g.position.copy(c.root.position);
      R.g.rotation.y = c.yaw;
      const wantW = p.mega > 0 ? MEGA_BRUSH / BRUSH : 1;
      R.width = damp(R.width, wantW, 10, dt);
      R.widthGroup.scale.set(R.width, 1, 1);
      const dist = Math.hypot(p.x - R.lastX, p.z - R.lastZ);
      R.lastX = p.x; R.lastZ = p.z;
      if (dist < 2) R.spin += dist / 0.2;
      R.roll.rotation.x = R.spin;
      R.g.visible = !this.celebrate;
      // paint droplets behind the roller
      if (p.gr && moving && !this.celebrate) {
        this.trailT[i] -= dt;
        if (this.trailT[i] <= 0) {
          this.trailT[i] = 0.09 / this.engine.tier.particles;
          const rx = p.x + Math.sin(p.yaw) * ROLLER_OFF, rz = p.z + Math.cos(p.yaw) * ROLLER_OFF;
          fx.burst('smoke', rx, 0.12, rz, { count: 1, color: this.paintColors[i], speed: [0.5, 1.5], up: 2.2, size: [0.07, 0.12], sizeEnd: 0.05, life: [0.3, 0.5], alpha: 1, alphaEnd: 1, gravity: -14, drag: 1, intensity: 1, floor: 0.02 });
        }
      }
    }
    // power-up
    const pu = this.pu;
    if (s.pu && !this.celebrate) {
      pu.vis = Math.min(1, pu.vis + dt * 3);
      pu.t += dt;
      pu.g.visible = pu.ring.visible = true;
      const sc = (1 - Math.pow(1 - pu.vis, 3)) * 1.0;
      pu.g.position.set(s.pu.x, 0.75 + Math.sin(pu.t * 3) * 0.15, s.pu.z);
      pu.g.rotation.set(0.25, pu.t * 2.2, 0);
      pu.g.scale.setScalar(sc * 1.6);
      pu.ring.position.set(s.pu.x, 0.03, s.pu.z);
      pu.ring.scale.setScalar(0.8 + Math.sin(pu.t * 4) * 0.12);
      if (Math.random() < dt * 6) fx.sparkle(s.pu.x + (Math.random() - 0.5) * 0.8, 0.8 + Math.random() * 0.6, s.pu.z + (Math.random() - 0.5) * 0.8, [0xff6fb8, 0xffc83a, 0x2fd6ff][(Math.random() * 3) | 0], 1);
    } else { pu.vis = 0; pu.g.visible = pu.ring.visible = false; }

    this.frameCam();
    if (this.playing && DURATION - s.t < 12) this.audio?.songIntensity(1);
  }

  onEvent(type, d) {
    const fx = this.engine.fx, s = this.state, a = this.audio;
    switch (type) {
      case 'hop': {
        const p = s.p[d];
        fx.dust(p.x, 0, p.z, 6, 0xffffff, 0.8);
        a?.sfx('jump', { x: p.x, vol: 0.8 });
        a?.sfx('whoosh', { x: p.x, vol: 0.5 });
        break;
      }
      case 'splat': {
        const col = this.paintColors[d.i];
        this.stampSplat(d.i, d.x, d.z, BOMB_R * 0.96);
        this.splatPending = true;
        fx.burst('smoke', d.x, 0.2, d.z, { count: 26, color: col, speed: [3, 7.5], up: 4, spread: 0.5, size: [0.12, 0.26], sizeEnd: 0.08, life: [0.5, 0.9], alpha: 1, alphaEnd: 1, gravity: -18, drag: 0.6, intensity: 1, floor: 0.03 });
        fx.debris(d.x, 0.3, d.z, { count: 10, color: [col], size: [0.14, 0.3], speed: [2, 5.5], up: [3, 7], floor: 0, life: [0.6, 1.1] });
        fx.ring(d.x, 0.05, d.z, 0xffffff, BOMB_R * 2.4, 0.45);
        this.engine.rig.shake(0.22);
        a?.sfx('splat', { x: d.x, vol: 1 });
        a?.sfx('paint', { x: d.x, vol: 0.6 });
        break;
      }
      case 'bump': {
        const p1 = s.p[d.i], p2 = s.p[d.j];
        fx.burst('star', (p1.x + p2.x) / 2, 0.9, (p1.z + p2.z) / 2, { count: 5, color: 0xffffff, speed: [2, 4], size: [0.2, 0.35], life: [0.2, 0.4], intensity: 2 });
        a?.sfx('boing', { x: p1.x, vol: 0.45 });
        break;
      }
      case 'pu': {
        fx.sparkle(d.x, 1, d.z, 0xffffff, 14);
        fx.ring(d.x, 0.05, d.z, 0xffe680, 3, 0.5);
        a?.sfx('pop', { x: d.x, vol: 0.8 });
        break;
      }
      case 'mega': {
        const col = this.paintColors[d.i];
        fx.burst('star', d.x, 1, d.z, { count: 16, color: [col, 0xffffff], speed: [2, 6], size: [0.25, 0.5], life: [0.4, 0.8], intensity: 2.4 });
        fx.confetti(d.x, 0.6, d.z, 40);
        a?.sfx('powerup', { x: d.x });
        this.ctx.app?.ui?.floatText(d.x, 2.2, d.z, 'MEGA-ROLLE!', this.players[d.i].color);
        this.ctx.app?.ui?.feed(`${this.players[d.i].name} hat die Mega-Rolle!`, this.players[d.i].color);
        break;
      }
      case 'lead':
        this.ctx.app?.ui?.feed(`${this.players[d].name} führt!`, this.players[d].color);
        break;
      default: break;
    }
  }

  hud() {
    const s = this.state;
    const c = s.c || [];
    return {
      timer: Math.max(0, DURATION - s.t),
      scores: this.players.map((_, i) => `${Math.round(((c[i] || 0) / CELLS) * 100)}%`),
      bars: this.players.map((_, i) => clamp((c[i] || 0) / CELLS, 0, 1)),
      info: DURATION - s.t < 10 && DURATION - s.t > 0 ? 'Endspurt!' : '',
    };
  }

  finishText() {
    const c = this.state.c || [];
    let best = -1, bi = -1, tie = false;
    c.forEach((v, i) => { if (v > best) { best = v; bi = i; tie = false; } else if (v === best) tie = true; });
    if (bi < 0 || tie) return 'Unentschieden!';
    return `${this.players[bi].name} gewinnt!`;
  }

  results() {
    return Minigame.rankBy(this.counts.slice());
  }

  dispose() {
    this.paintTex?.dispose();
  }
}
