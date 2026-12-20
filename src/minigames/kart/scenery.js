// Turbo-Kart scenery: sunny toy Grand Prix. Ground, asphalt ribbon (with painted lines, start grid,
// checkers and glowing boost pads in one shader), curbs, padded barriers, start/finish arch with start
// lights, grandstands with a bouncing crowd, bunting, flags, tyre stacks, trees, hills and balloons.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/BufferGeometryUtils.js';
import { prep, merge } from './kartmodel.js';
import { HW, CURB, WALL, posAt, nearest } from './track.js';

const NOISE = /* glsl */`
float kh21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float kvn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(kh21(i), kh21(i + vec2(1, 0)), u.x), mix(kh21(i + vec2(0, 1)), kh21(i + vec2(1, 1)), u.x), u.y); }
`;

// Inject world position + uv varyings and custom colour / emissive code into a standard material.
export function patch(mat, key, o = {}) {
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, o.uniforms || {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec2 vTr;\n${o.vertHead || ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vertBegin || ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vTr = uv;
        #ifdef USE_INSTANCING
          vW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vW = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec2 vTr;\n${NOISE}\n${o.fragHead || ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${o.color || ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.rough || ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${o.emissive || ''}`);
  };
  return mat;
}

const rbox = (w, h, d, r, x, y, z, seg = 2) => new RoundedBoxGeometry(w, h, d, seg, r).translate(x, y, z);

// Ribbon along the track between lateral offsets (profile = [[lat, y], ...]); uv = (lat, s).
function ribbon(tr, i0, i1, profile, closed) {
  const { pts, n, ds } = tr;
  const rows = [];
  if (closed) { for (let i = 0; i <= n; i++) rows.push(i); } else { for (let i = i0; i <= i1; i++) rows.push(i); }
  const cols = profile.length;
  const pos = new Float32Array(rows.length * cols * 3), uv = new Float32Array(rows.length * cols * 2);
  rows.forEach((ii, r) => {
    const p = pts[((ii % n) + n) % n];
    const s = ii * ds;
    for (let c = 0; c < cols; c++) {
      const [lat, y] = profile[c];
      const k = (r * cols + c);
      pos[k * 3] = p.x + p.nx * lat; pos[k * 3 + 1] = y; pos[k * 3 + 2] = p.z + p.nz * lat;
      uv[k * 2] = lat; uv[k * 2 + 1] = s;
    }
  });
  const idx = [];
  for (let r = 0; r < rows.length - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildScenery(game, tr, opts) {
  const scene = game.scene, rand = game.rand;
  const { pads, grid, L } = opts;
  const uTime = { value: 0 };
  const uCheer = { value: 0.4 };
  const handles = { uTime, uCheer };

  // ---------- ground ----------------------------------------------------------------------------
  {
    const g = new THREE.PlaneGeometry(460, 460, 1, 1).rotateX(-Math.PI / 2);
    const m = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), 'kartGround', {
      color: /* glsl */`
        vec2 p = vW.xz;
        float n1 = kvn(p * 0.045 + 3.0), n2 = kvn(p * 0.21 + 11.0), n3 = kvn(p * 1.3);
        float venue = 1.0 - smoothstep(48.0, 62.0, max(abs(p.x) * 0.8, abs(p.y) * 1.15));
        float stripe = smoothstep(-0.12, 0.12, sin(p.x * 0.5236 + p.y * 0.0)) * venue;
        vec3 gA = vec3(0.30, 0.62, 0.17), gB = vec3(0.40, 0.75, 0.22);
        vec3 col = mix(gA, gB, 0.35 + stripe * 0.55);
        col = mix(col, vec3(0.55, 0.72, 0.24), smoothstep(0.55, 0.85, n1) * 0.45);
        col *= 0.9 + n2 * 0.14 + n3 * 0.06;
        // tiny flowers in the meadow
        vec2 fc = floor(p * 1.6); vec2 ff = fract(p * 1.6) - 0.5;
        float fh = kh21(fc);
        float flower = step(0.965, fh) * smoothstep(0.2, 0.08, length(ff)) * (1.0 - venue * 0.7);
        vec3 fcol = fh > 0.988 ? vec3(1.0, 0.85, 0.2) : (fh > 0.977 ? vec3(1.0, 0.55, 0.75) : vec3(1.0));
        col = mix(col, fcol, flower);
        diffuseColor.rgb = col;`,
    });
    const ground = new THREE.Mesh(g, m);
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // ---------- asphalt (+ lines, grid, checkers, boost pads) -----------------------------------
  {
    const prof = [];
    const E = HW + 0.2;
    for (let c = 0; c <= 6; c++) prof.push([-E + (2 * E * c) / 6, 0.02]);
    const g = ribbon(tr, 0, 0, prof, true);
    // pad + grid data as uniforms
    const padData = pads.map((p) => new THREE.Vector3(p.s, p.lat, 0));
    while (padData.length < 4) padData.push(new THREE.Vector3(-100, 0, 0));
    const gridData = grid.map((g2) => new THREE.Vector2(g2.s, g2.lat));
    while (gridData.length < 4) gridData.push(new THREE.Vector2(-100, 0));
    const m = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 }), 'kartAsphalt', {
      uniforms: { uTime, uPads: { value: padData }, uGrid: { value: gridData }, uL: { value: L } },
      fragHead: /* glsl */`uniform float uTime; uniform vec3 uPads[4]; uniform vec2 uGrid[4]; uniform float uL;
        float boxLine(vec2 q, vec2 h, float w) { vec2 d = abs(q) - h; float o = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); return 1.0 - smoothstep(w * 0.5 - 0.02, w * 0.5 + 0.02, abs(o)); }`,
      color: /* glsl */`
        float lat = vTr.x, s = vTr.y;
        vec2 p = vW.xz;
        float g = kvn(p * 7.0) * 0.25 + kvn(p * 1.9) * 0.4 + kvn(p * 0.31) * 0.35;
        vec3 col = mix(vec3(0.17, 0.18, 0.23), vec3(0.27, 0.285, 0.34), g);
        col += step(0.96, kh21(floor(p * 16.0))) * 0.02;
        // rubbered-in driving lane
        col *= 1.0 - 0.1 * exp(-lat * lat * 0.18);
        float e = abs(lat);
        // white edge lines
        float ln = smoothstep(${(HW - 0.42).toFixed(2)}, ${(HW - 0.38).toFixed(2)}, e) - smoothstep(${(HW - 0.2).toFixed(2)}, ${(HW - 0.16).toFixed(2)}, e);
        col = mix(col, vec3(0.93, 0.94, 0.96), ln);
        // start / finish checkers
        if (s < 1.6 && e < ${(HW - 0.4).toFixed(2)}) {
          vec2 q = floor(vec2(lat + 10.0, s) / 0.4);
          col = mix(vec3(0.06, 0.06, 0.08), vec3(0.97), mod(q.x + q.y, 2.0));
        }
        // start grid boxes
        for (int k = 0; k < 4; k++) {
          vec2 gq = vec2(lat - uGrid[k].y, s - uGrid[k].x);
          float b = boxLine(gq, vec2(0.95, 1.05), 0.12) * step(-0.9, gq.y);
          col = mix(col, vec3(0.95), b * 0.9);
        }
        // boost pad base plates
        for (int k = 0; k < 4; k++) {
          vec2 q = vec2(lat - uPads[k].y, s - uPads[k].x);
          float inside = step(abs(q.x), 1.15) * step(abs(q.y), 1.5);
          col = mix(col, vec3(0.05, 0.08, 0.22), inside);
        }
        diffuseColor.rgb = col;`,
      emissive: /* glsl */`
        {
          float lat2 = vTr.x, s2 = vTr.y;
          for (int k = 0; k < 4; k++) {
            vec2 q = vec2(lat2 - uPads[k].y, s2 - uPads[k].x);
            float inside = step(abs(q.x), 1.1) * step(abs(q.y), 1.45);
            float chev = fract(q.y * 0.75 - abs(q.x) * 0.55 - uTime * 2.2);
            float c = smoothstep(0.0, 0.08, chev) * (1.0 - smoothstep(0.32, 0.42, chev));
            float rim = (1.0 - smoothstep(0.0, 0.08, 1.12 - abs(q.x))) + (1.0 - smoothstep(0.0, 0.08, 1.47 - abs(q.y)));
            vec3 glow = mix(vec3(0.1, 0.9, 1.6), vec3(1.6, 1.4, 0.3), c) * (0.35 + c * 1.6) + vec3(0.3, 1.2, 2.0) * clamp(rim, 0.0, 1.0);
            totalEmissiveRadiance += glow * inside * 1.6;
          }
        }`,
    });
    const asphalt = new THREE.Mesh(g, m);
    asphalt.receiveShadow = true;
    scene.add(asphalt);
  }

  // ---------- curbs (in corners) --------------------------------------------------------------
  {
    const { pts, n } = tr;
    const parts = [];
    const curvy = pts.map((p) => Math.abs(p.ks) > 1 / 26);
    // runs of curvy samples (extend by 2 each side)
    const flag = new Array(n).fill(false);
    for (let i = 0; i < n; i++) if (curvy[i]) for (let d = -2; d <= 2; d++) flag[(i + d + n) % n] = true;
    let start = -1;
    for (let k = 0; k <= n; k++) {
      const on = k < n && flag[k];
      if (on && start < 0) start = k;
      if (!on && start >= 0) { parts.push([start, k]); start = -1; }
    }
    const geos = [];
    for (const [a, b] of parts) {
      for (const side of [-1, 1]) {
        const l0 = HW - 0.12, l1 = HW + CURB;
        const prof = [[l0, 0.018], [l0 + 0.18, 0.07], [l1 - 0.22, 0.075], [l1, 0.025]].map(([l, y]) => [l * side, y]);
        if (side < 0) prof.reverse();
        geos.push(ribbon(tr, a, b, prof, false));
      }
    }
    if (geos.length) {
      const g = merge(geos.map((x) => x.toNonIndexed()));
      g.computeVertexNormals();
      const m = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 }), 'kartCurb', {
        color: /* glsl */`
          float b = step(0.5, fract(vTr.y / 2.2));
          diffuseColor.rgb = mix(vec3(0.92, 0.1, 0.14), vec3(0.97, 0.97, 0.98), b);`,
      });
      const curbs = new THREE.Mesh(g, m);
      curbs.receiveShadow = true;
      scene.add(curbs);
    }
  }

  // ---------- padded barriers ---------------------------------------------------------------
  {
    const geos = [];
    const bw = 0.27, bh = 0.78, br = 0.12;
    const prof0 = [];
    // rounded rectangle cross-section (lat offset, height), from inner bottom over the top to outer bottom
    prof0.push([-bw, 0.0]);
    for (let k = 0; k <= 3; k++) { const a = Math.PI - (k / 3) * (Math.PI / 2); prof0.push([-bw + br + Math.cos(a) * br, bh - br + Math.sin(a) * br]); }
    for (let k = 0; k <= 3; k++) { const a = Math.PI / 2 - (k / 3) * (Math.PI / 2); prof0.push([bw - br + Math.cos(a) * br, bh - br + Math.sin(a) * br]); }
    prof0.push([bw, 0.0]);
    for (const side of [-1, 1]) {
      // lat runs from left to right (outer->inner on the left side, inner->outer on the right side)
      const pr = prof0.map(([l, y]) => [side * (WALL + l), y]);
      if (side < 0) pr.reverse();
      geos.push(ribbon(tr, 0, 0, pr, true));
    }
    const g = merge(geos);
    g.computeVertexNormals();
    const m = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42 }), 'kartBarrier', {
      color: /* glsl */`
        float f = fract(vTr.y / 4.4);
        vec3 col = f < 0.5 ? vec3(0.93, 0.13, 0.16) : vec3(0.97, 0.97, 0.99);
        float seam = smoothstep(0.0, 0.012, f) * smoothstep(0.0, 0.012, abs(f - 0.5)) * smoothstep(1.0, 0.988, f);
        col *= 0.55 + 0.45 * seam;
        diffuseColor.rgb = col;`,
    });
    const bar = new THREE.Mesh(g, m);
    bar.castShadow = true; bar.receiveShadow = true;
    scene.add(bar);
  }

  // ---------- start/finish arch + start lights -----------------------------------------------
  const line = posAt(tr, 0, 0);
  {
    const A = new THREE.Group();
    A.position.set(line.x, 0, line.z);
    A.rotation.y = line.yaw;   // local +z = driving direction, local x = -lateral
    scene.add(A);
    const span = WALL + 0.75, H = 5.0;
    const white = [], red = [], dark = [], nearW = [], nearR = [];
    // the pillar on the camera side (world +z) is kept apart so it can fade while karts pass behind it
    const sNear = Math.sin(line.yaw) > 0 ? -1 : 1;
    for (const sx of [-1, 1]) {
      const W = sx === sNear ? nearW : white, R = sx === sNear ? nearR : red;
      W.push(prep(rbox(0.9, H, 0.9, 0.2, sx * span, H / 2, 0)));
      R.push(prep(rbox(1.15, 0.5, 1.15, 0.18, sx * span, 0.25, 0), 0xffffff));
      R.push(prep(new THREE.SphereGeometry(0.34, 14, 10).translate(sx * span, H + 1.05, 0), 0xffffff));
    }
    white.push(prep(rbox(span * 2 + 1.2, 1.1, 1.0, 0.25, 0, H + 0.4, 0)));
    // light housing under the beam
    dark.push(prep(rbox(3.4, 0.62, 0.5, 0.16, 0, H - 0.45, 0.0)));
    const mWhite = new THREE.MeshStandardMaterial({ color: 0xf4f6fb, roughness: 0.4, vertexColors: true });
    const mRed = new THREE.MeshPhysicalMaterial({ color: 0xff3048, roughness: 0.3, clearcoat: 1, vertexColors: true });
    const mDark = new THREE.MeshStandardMaterial({ color: 0x2a2c38, roughness: 0.5, vertexColors: true });
    const mw = new THREE.Mesh(merge(white), mWhite); mw.castShadow = true; A.add(mw);
    const mr = new THREE.Mesh(merge(red), mRed); mr.castShadow = true; A.add(mr);
    A.add(new THREE.Mesh(merge(dark), mDark));
    const fW = mWhite.clone(), fR = mRed.clone();
    fW.transparent = fR.transparent = true;
    const nw = new THREE.Mesh(merge(nearW), fW), nr = new THREE.Mesh(merge(nearR), fR);
    nw.castShadow = nr.castShadow = true;
    A.add(nw, nr);
    handles.pillarFade = (a) => { fW.opacity = fR.opacity = a; fW.depthWrite = fR.depthWrite = a > 0.98; nw.visible = nr.visible = a > 0.02; };
    // checker banner on both faces of the beam
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 128;
    const c2 = cv.getContext('2d');
    for (let x = 0; x < 64; x++) for (let y = 0; y < 2; y++) { c2.fillStyle = (x + y) % 2 ? '#15151c' : '#ffffff'; c2.fillRect(x * 16, y * 16, 16, 16); c2.fillRect(x * 16, 96 + y * 16, 16, 16); }
    c2.fillStyle = '#ffcc2e'; c2.fillRect(0, 32, 1024, 64);
    c2.font = 'bold 54px Fredoka, Arial Rounded MT Bold, Arial, sans-serif'; c2.textAlign = 'center'; c2.textBaseline = 'middle';
    c2.fillStyle = '#d4153a'; c2.fillText('START  ★  CHAOS CUP  ★  ZIEL', 512, 66);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const bMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.18 });
    for (const sz of [-1, 1]) {
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(span * 2 + 0.8, 0.95), bMat);
      pl.position.set(0, H + 0.4, sz * 0.51);
      if (sz < 0) pl.rotation.y = Math.PI;
      A.add(pl);
    }
    // start lamps (5): lit count + green via uniforms
    const lamps = [];
    for (let k = 0; k < 5; k++) {
      const g = new THREE.SphereGeometry(0.2, 14, 10);
      for (const sz of [-1, 1]) {
        const gg = g.clone().scale(1, 1, 0.5).translate(-1.24 + k * 0.62, H - 0.45, sz * 0.24);
        const n = gg.attributes.position.count;
        gg.setAttribute('lamp', new THREE.BufferAttribute(new Float32Array(n).fill(k), 1));
        lamps.push(gg);
      }
    }
    const lampGeo = merge(lamps.map((x) => { x.deleteAttribute('uv'); return x; }));
    const uLit = { value: 0 }, uGreen = { value: 0 };
    handles.uLit = uLit; handles.uGreen = uGreen;
    const lampMat = patch(new THREE.MeshStandardMaterial({ color: 0x222228, roughness: 0.3 }), 'kartLamp', {
      uniforms: { uLit, uGreen },
      vertHead: 'attribute float lamp; varying float vLamp;',
      vertBegin: 'vLamp = lamp;',
      fragHead: 'uniform float uLit; uniform float uGreen; varying float vLamp;',
      emissive: /* glsl */`
        float on = step(vLamp + 0.5, uLit);
        vec3 lc = mix(vec3(3.2, 0.15, 0.1), vec3(0.2, 3.4, 0.6), uGreen);
        totalEmissiveRadiance += lc * max(on, uGreen);`,
    });
    A.add(new THREE.Mesh(lampGeo, lampMat));
    handles.arch = A;
  }

  // ---------- grandstands with crowd (outer side of the start straight) ---------------------
  {
    // the straight runs along +x at z = line.z; the stands sit behind its outer (left, -z) barrier
    const z0 = line.z - WALL - 1.7;
    const blocks = [[-23.5, -7.2], [-2.8, 15.5]];
    const conc = [], seats = [], roofW = [], roofR = [];
    const crowdM = [];
    const rows = 5, depth = 1.15, rise = 0.62;
    const seatCols = [0x3d7eff, 0xffc83a, 0xff4757, 0x2fcf6f];
    blocks.forEach(([xa, xb], bi) => {
      const w = xb - xa, cx = (xa + xb) / 2;
      for (let r = 0; r < rows; r++) {
        const h = 0.5 + rise * (r + 1);
        conc.push(prep(new THREE.BoxGeometry(w, h, depth).translate(cx, h / 2, z0 - depth * (r + 0.5)), 0xdfe3ec));
        seats.push(prep(rbox(w - 0.4, 0.22, 0.42, 0.08, cx, h + 0.11, z0 - depth * (r + 0.5) - 0.18), seatCols[(r + bi) % 4]));
      }
      // back wall + side walls
      const backH = 0.5 + rise * rows + 2.6;
      conc.push(prep(new THREE.BoxGeometry(w + 0.6, backH, 0.35).translate(cx, backH / 2, z0 - depth * rows - 0.2), 0xc9cedb));
      for (const sx of [xa - 0.15, xb + 0.15]) conc.push(prep(new THREE.BoxGeometry(0.3, 0.5 + rise * rows + 0.4, depth * rows + 0.4).translate(sx, (0.5 + rise * rows + 0.4) / 2, z0 - depth * rows / 2), 0xc9cedb));
      // roof (striped canopy) on thin posts
      const roofY = backH + 0.1;
      for (let k = 0; k <= Math.round(w / 6); k++) {
        const px = xa + 0.3 + (w - 0.6) * k / Math.round(w / 6);
        roofW.push(prep(new THREE.CylinderGeometry(0.09, 0.09, roofY, 8).translate(px, roofY / 2, z0 - 0.15), 0xffffff));
      }
      const segs = Math.round(w / 1.4);
      for (let k = 0; k < segs; k++) {
        const px = xa + (w / segs) * (k + 0.5);
        const gR = new THREE.BoxGeometry(w / segs, 0.14, depth * rows + 1.4).rotateX(-0.12).translate(px, roofY + 0.45, z0 - depth * rows / 2 + 0.2);
        (k % 2 ? roofW : roofR).push(prep(gR, 0xffffff));
        // scalloped valance
        const sc = new THREE.CircleGeometry(w / segs / 2, 10, Math.PI, Math.PI).translate(px, roofY - 0.05, z0 + 0.62);
        (k % 2 ? roofR : roofW).push(prep(sc, 0xffffff));
      }
      // crowd
      for (let r = 0; r < rows; r++) {
        const h = 0.5 + rise * (r + 1);
        const nPer = Math.floor((w - 0.8) / 0.62);
        for (let k = 0; k < nPer; k++) {
          if (rand() < 0.14) continue;
          crowdM.push([xa + 0.5 + k * 0.62 + (rand() - 0.5) * 0.16, h + 0.22, z0 - depth * (r + 0.5) - 0.05 + (rand() - 0.5) * 0.1, 0.85 + rand() * 0.3]);
        }
      }
    });
    const mConc = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, vertexColors: true });
    const mSeat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.35, clearcoat: 0.6, vertexColors: true });
    const mRoofW = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.6, vertexColors: true, side: THREE.DoubleSide });
    const mRoofR = new THREE.MeshStandardMaterial({ color: 0xff3a55, roughness: 0.6, vertexColors: true, side: THREE.DoubleSide });
    const st1 = new THREE.Mesh(merge(conc), mConc); st1.castShadow = true; st1.receiveShadow = true; scene.add(st1);
    const st2 = new THREE.Mesh(merge(seats), mSeat); st2.receiveShadow = true; scene.add(st2);
    const st3 = new THREE.Mesh(merge(roofW), mRoofW); st3.castShadow = true; scene.add(st3);
    const st4 = new THREE.Mesh(merge(roofR), mRoofR); st4.castShadow = true; scene.add(st4);
    // crowd blobs (instanced, bouncing in the vertex shader)
    const body = prep(new THREE.SphereGeometry(0.27, 12, 9).scale(1, 1.25, 0.95), 0xffffff);
    const eyes = [-1, 1].map((sx) => prep(new THREE.SphereGeometry(0.045, 6, 5).translate(sx * 0.09, 0.12, 0.24), 0x111111));
    const arms = [-1, 1].map((sx) => prep(new THREE.CapsuleGeometry(0.06, 0.22, 3, 6).rotateZ(sx * 0.5).translate(sx * 0.3, 0.12, 0), 0xffffff));
    const cg = merge([body, ...eyes, ...arms]);
    const cm = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, vertexColors: true }), 'kartCrowd', {
      uniforms: { uTime, uCheer },
      vertHead: 'uniform float uTime; uniform float uCheer;',
      vertBegin: /* glsl */`
        {
          vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          float ph = ip.x * 1.73 + ip.z * 2.1;
          float sp = 5.0 + fract(ph * 0.37) * 4.0;
          float hop = abs(sin(uTime * sp + ph)) * (0.05 + 0.22 * uCheer);
          float armUp = step(0.1, position.y) * step(0.2, abs(position.x)) * uCheer;
          transformed.y += hop + armUp * (0.12 + 0.1 * sin(uTime * 12.0 + ph));
          transformed.x *= 1.0 + 0.05 * sin(uTime * sp * 2.0 + ph);
        }`,
    });
    const crowd = new THREE.InstancedMesh(cg, cm, crowdM.length);
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), cc = new THREE.Color();
    const crowdCols = ['#ff4757', '#3d7eff', '#2fcf6f', '#ffc83a', '#9d5cff', '#ff8a3d', '#ff6fb8', '#1fd3c3', '#ffffff', '#ffe066'];
    crowdM.forEach(([x, y, z, s], k) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (rand() - 0.5) * 0.5);
      mtx.compose(ps.set(x, y, z), q, sc.set(s, s, s));
      crowd.setMatrixAt(k, mtx);
      crowd.setColorAt(k, cc.set(crowdCols[Math.floor(rand() * crowdCols.length)]));
    });
    crowd.instanceMatrix.needsUpdate = true;
    if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
    crowd.frustumCulled = false;
    scene.add(crowd);
    handles.standZ = z0;
  }

  // ---------- trees (instanced, outside the barriers / in the infield) ------------------------
  const keepOut = (x, z, r) => {
    const nr = nearest(tr, x, z, -1);
    if (Math.abs(nr.lat) < WALL + r) return true;
    if (z < line.z - WALL - 0.5 && z > line.z - WALL - 10 && x > -26 && x < 18) return true; // stands
    return false;
  };
  {
    const spots = [];
    let tries = 0;
    while (spots.length < 78 && tries < 4000) {
      tries++;
      const x = (rand() - 0.5) * 120, z = (rand() - 0.5) * 92;
      const s = 0.7 + rand() * 0.8;
      const inside = Math.abs(x) < 36 && Math.abs(z) < 25;
      if (inside && rand() < 0.4) continue;
      // keep the camera side (+z) free near the track so nothing hides the karts
      const nr = nearest(tr, x, z, -1);
      if (Math.abs(nr.lat) < WALL + 1.6 + s * 1.4) continue;
      if (keepOut(x, z, 1.6 + s)) continue;
      if (z > 0 && z < 34 && Math.abs(x) < 40 && Math.abs(nr.lat) < WALL + 4.0 + s * 3) continue;
      if (spots.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 9)) continue;
      spots.push([x, z, s]);
    }
    let canopy = new THREE.IcosahedronGeometry(1, 2);
    canopy.deleteAttribute('normal'); canopy.deleteAttribute('uv');
    canopy = mergeVertices(canopy);
    const p = canopy.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      const k = 1 + Math.sin(v.x * 5.1 + v.y * 3.3) * 0.07 + Math.sin(v.z * 4.3 - v.y * 2.1) * 0.06;
      v.multiplyScalar(k); v.y *= 0.92;
      p.setXYZ(i, v.x, v.y, v.z);
    }
    canopy.computeVertexNormals();
    const cGeo = merge([prep(canopy.clone().translate(0, 2.6, 0)), prep(canopy.clone().scale(0.68, 0.68, 0.68).translate(0.55, 3.35, 0.2)), prep(canopy.clone().scale(0.6, 0.6, 0.6).translate(-0.5, 3.15, -0.3))]);
    const tGeo = prep(new THREE.CylinderGeometry(0.16, 0.26, 2.0, 8).translate(0, 1.0, 0), 0x8a5a36);
    const cMat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, vertexColors: true }), 'kartTree', {
      color: 'diffuseColor.rgb *= mix(vec3(0.62, 0.78, 0.6), vec3(1.12, 1.1, 0.88), smoothstep(1.4, 4.2, vW.y));',
    });
    const tMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, vertexColors: true });
    const can = new THREE.InstancedMesh(cGeo, cMat, spots.length);
    const trk = new THREE.InstancedMesh(tGeo, tMat, spots.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), cc = new THREE.Color();
    const greens = ['#46b83c', '#5cc94a', '#3aa845', '#7bcf3e', '#2f9e52', '#8fd14f'];
    spots.forEach(([x, z, s], k) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * Math.PI * 2);
      m4.compose(ps.set(x, 0, z), q, sc.set(s, s * (0.9 + rand() * 0.25), s));
      can.setMatrixAt(k, m4); trk.setMatrixAt(k, m4);
      can.setColorAt(k, cc.set(greens[Math.floor(rand() * greens.length)]));
    });
    can.castShadow = true; trk.castShadow = true; can.receiveShadow = true;
    scene.add(can, trk);
  }

  // ---------- tyre stacks at the outside of the big corners --------------------------------
  {
    const tg = prep(new THREE.TorusGeometry(0.34, 0.15, 8, 16).rotateX(Math.PI / 2));
    const stacks = [];
    const { pts, n } = tr;
    for (let i = 0; i < n; i += 2) {
      const p = pts[i];
      if (Math.abs(p.ks) < 1 / 9.5) continue;
      const side = -Math.sign(p.ks);                 // outside of the corner
      const lat = side * (WALL + 0.75);
      const x = p.x + p.nx * lat, z = p.z + p.nz * lat;
      const nr = nearest(tr, x, z, i);
      if (Math.abs(nr.lat) < WALL + 0.45) continue;
      if (stacks.some(([a, b]) => (a - x) ** 2 + (b - z) ** 2 < 0.62)) continue;
      stacks.push([x, z]);
    }
    const count = stacks.length * 3;
    const tm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
    const tyres = new THREE.InstancedMesh(tg, tm, count);
    const m4 = new THREE.Matrix4(), cc = new THREE.Color();
    const tc = ['#25252d', '#25252d', '#f2f2f2', '#ff3b4e', '#25252d', '#3d7eff'];
    let k = 0;
    stacks.forEach(([x, z], si) => {
      for (let h = 0; h < 3; h++) {
        m4.makeTranslation(x, 0.15 + h * 0.29, z);
        tyres.setMatrixAt(k, m4);
        tyres.setColorAt(k, cc.set(tc[(si + h * 2) % tc.length]));
        k++;
      }
    });
    tyres.castShadow = true; tyres.receiveShadow = true;
    scene.add(tyres);
  }

  // ---------- bunting + flags -----------------------------------------------------------------
  {
    const parts = [];
    const cols = [0xff4757, 0xffc83a, 0x3d7eff, 0x2fcf6f, 0xff6fb8, 0xffffff, 0x9d5cff, 0xff8a3d];
    const string = (ax, ay, az, bx, by, bz, sag) => {
      const len = Math.hypot(bx - ax, bz - az), cnt = Math.floor(len / 0.7);
      for (let k = 0; k < cnt; k++) {
        const t = (k + 0.5) / cnt;
        const x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = ay + (by - ay) * t - Math.sin(t * Math.PI) * sag;
        const g = new THREE.BufferGeometry();
        const dx = (bx - ax) / len * 0.24, dz = (bz - az) / len * 0.24;
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([x - dx, y, z - dz, x + dx, y, z + dz, x, y - 0.5, z]), 3));
        g.computeVertexNormals();
        parts.push(prep(g, cols[k % cols.length]));
      }
    };
    const z0 = line.z - WALL - 1.7;
    // along the stand fronts and across the arch
    string(-23.5, 4.6, z0 + 0.7, -7.6, 4.6, z0 + 0.7, 0.5);
    string(-2.5, 4.6, z0 + 0.7, 15.5, 4.6, z0 + 0.7, 0.55);
    const a0 = posAt(tr, 0.0, -(WALL + 0.75)), a1 = posAt(tr, 0.0, WALL + 0.75);
    string(a0.x - 0.6, 5.8, a0.z, a0.x - 4, 2.2, a0.z - 3.5, 0.3);
    string(a1.x - 0.6, 5.8, a1.z, a1.x - 4.5, 2.2, a1.z + 3, 0.3);
    string(a0.x + 0.6, 5.8, a0.z, a0.x + 4, 2.2, a0.z - 3.5, 0.3);
    string(a1.x + 0.6, 5.8, a1.z, a1.x + 4.5, 2.2, a1.z + 3, 0.3);
    // flags on poles around the venue
    const flagSpots = [[-36, -18], [-36, 6], [-30, 26], [-12, 27], [12, 27], [30, 26], [38, 4], [38, -18], [26, -30], [-28, -30]];   // none in the infield: tall poles would hide karts from the high camera
    const poles = [];
    flagSpots.forEach(([x, z], k) => {
      if (keepOut(x, z, 0.4)) return;
      const h = 6.2 + (k % 3) * 0.8;
      poles.push(prep(new THREE.CylinderGeometry(0.06, 0.08, h, 6).translate(x, h / 2, z), 0xf0f0f0));
      poles.push(prep(new THREE.SphereGeometry(0.14, 8, 6).translate(x, h + 0.08, z), 0xffd24a));
      const fg = new THREE.PlaneGeometry(1.7, 1.05, 8, 1).translate(0.85, 0, 0);
      const pp = fg.attributes.position;
      const wv = new Float32Array(pp.count);
      for (let i = 0; i < pp.count; i++) wv[i] = pp.getX(i) / 1.7;
      fg.translate(x, h - 0.6, z);
      fg.setAttribute('wave', new THREE.BufferAttribute(wv, 1));
      const g2 = prep(fg, cols[k % cols.length]);
      g2.setAttribute('wave', new THREE.BufferAttribute(wv, 1));
      parts.push(g2);
    });
    // bunting pieces have no wave attribute: add zeros so everything merges
    for (const g of parts) if (!g.attributes.wave) g.setAttribute('wave', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(-1), 1));
    const fm = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, vertexColors: true, side: THREE.DoubleSide }), 'kartFlags', {
      uniforms: { uTime },
      vertHead: 'uniform float uTime; attribute float wave;',
      vertBegin: /* glsl */`
        if (wave >= 0.0) {
          float ph = position.x * 0.31 + position.z * 0.27;
          transformed.z += sin(uTime * 7.0 - wave * 5.0 + ph) * 0.18 * wave;
          transformed.y += sin(uTime * 5.0 - wave * 4.0 + ph) * 0.05 * wave;
        } else {
          transformed.x += sin(uTime * 3.0 + position.x * 0.8) * 0.03;
          transformed.z += cos(uTime * 2.6 + position.z * 0.8) * 0.03;
        }`,
    });
    scene.add(new THREE.Mesh(merge(parts), fm));
    const pm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, vertexColors: true });
    const pl = new THREE.Mesh(merge(poles), pm); pl.castShadow = true; scene.add(pl);
  }

  // ---------- hairpin trophy, hills and balloons --------------------------------------------
  {
    const hp = opts.hairpinCenter;
    const prof = [[0, 0], [1.0, 0], [1.0, 0.5], [0.75, 0.6], [0.3, 0.75], [0.18, 1.2], [0.3, 1.5], [0.9, 1.75], [1.1, 2.6], [1.05, 2.9], [0, 2.95]].map(([x, y]) => new THREE.Vector2(x, y));
    const cup = new THREE.LatheGeometry(prof, 24);
    const handlesG = [-1, 1].map((sx) => new THREE.TorusGeometry(0.42, 0.09, 8, 16, Math.PI * 1.2).rotateZ(sx > 0 ? -Math.PI * 0.6 : Math.PI * 0.4).translate(sx * 1.0, 2.25, 0));
    const tg = merge([prep(cup), ...handlesG.map((g) => prep(g))]);
    const gold = new THREE.MeshStandardMaterial({ color: 0xffc93a, metalness: 1, roughness: 0.22, envMapIntensity: 1.4, vertexColors: true });
    const trophy = new THREE.Mesh(tg, gold);
    trophy.position.set(hp.x, 0.7, hp.z); trophy.scale.setScalar(0.85);
    trophy.castShadow = true;
    scene.add(trophy);
    const ped = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.7, 1.7, 2, 0.15), new THREE.MeshStandardMaterial({ color: 0x7a4dff, roughness: 0.4 }));
    ped.position.set(hp.x, 0.35, hp.z); ped.castShadow = true; ped.receiveShadow = true;
    scene.add(ped);
    handles.trophy = trophy;

    const hills = [];
    for (let k = 0; k < 22; k++) {
      const a = (k / 22) * Math.PI * 2 + rand() * 0.2;
      const d = 105 + rand() * 55;
      const s = 18 + rand() * 26;
      hills.push(prep(new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(s * (1.2 + rand()), s * (0.35 + rand() * 0.3), s).translate(Math.cos(a) * d, -1, Math.sin(a) * d), rand() < 0.5 ? 0x6fbf55 : 0x86c95e));
    }
    const hm = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, vertexColors: true });
    scene.add(new THREE.Mesh(merge(hills), hm));

    const balloons = [];
    const bcols = [[0xff4757, 0xffc83a], [0x3d7eff, 0xffffff], [0x2fcf6f, 0xff6fb8]];
    for (let k = 0; k < 3; k++) {
      const env = new THREE.SphereGeometry(2.2, 16, 12);
      const pp = env.attributes.position;
      const col = new Float32Array(pp.count * 3);
      const ca = new THREE.Color(bcols[k][0]), cb = new THREE.Color(bcols[k][1]);
      for (let i = 0; i < pp.count; i++) {
        const y = pp.getY(i);
        if (y < 0) { const f = 1 + y / 2.2 * 0.45; pp.setX(i, pp.getX(i) * f); pp.setZ(i, pp.getZ(i) * f); }
        const seg = Math.floor(((Math.atan2(pp.getZ(i), pp.getX(i)) + Math.PI) / (Math.PI * 2)) * 8 + 0.0001) % 2;
        const c = seg ? ca : cb;
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      env.computeVertexNormals();
      for (const key of Object.keys(env.attributes)) if (key !== 'position' && key !== 'normal') env.deleteAttribute(key);
      env.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const basket = prep(rbox(0.8, 0.6, 0.8, 0.1, 0, -3.2, 0), 0x9a6a3e);
      const g = merge([env.toNonIndexed(), basket]);
      const b = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, vertexColors: true }));
      const a = -0.9 + k * 0.9;
      b.position.set(Math.sin(a) * 70, 20 + k * 5, -60 - k * 14);
      b.userData.base = b.position.clone();
      b.userData.ph = k * 2.1;
      scene.add(b);
      balloons.push(b);
    }
    handles.balloons = balloons;
  }

  handles.update = (dt, t) => {
    uTime.value = t;
    for (const b of handles.balloons) {
      const base = b.userData.base;
      b.position.set(base.x + Math.sin(t * 0.05 + b.userData.ph) * 6, base.y + Math.sin(t * 0.4 + b.userData.ph) * 0.8, base.z);
      b.rotation.y = t * 0.05 + b.userData.ph;
    }
    if (handles.trophy) handles.trophy.rotation.y = t * 0.6;
  };
  return handles;
}
