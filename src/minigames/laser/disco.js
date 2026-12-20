// Scenery for "Laser-Karussell": a neon disco platform floating high above a synthwave grid at night.
// Floor glow (grid, disco tiles, ball specks, beam telegraphs) is one shader; static parts are merged.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { canvasTexture } from '../../engine/materials.js';
import { TAU, rng } from '../../engine/util.js';

export const PLAT_R = 9.6;
export const PILLAR_R = 0.9;
export const LOW_Y = 0.45, HIGH_Y = 1.22;
export const BEAM_R0 = 0.75, BEAM_R1 = 11.8;
export const BEAM_COLORS = [new THREE.Color(0.15, 0.95, 1.0), new THREE.Color(1.0, 0.22, 0.82)];
const MAX_BEAMS = 6;
const BEAT = 2.133; // ~128 bpm

// ---------------------------------------------------------------------------------------------
function floorMaterial(U) {
  const m = new THREE.MeshStandardMaterial({ color: 0x17123a, metalness: 0.4, roughness: 0.3, emissive: 0xffffff });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', /* glsl */`#include <common>
        varying vec3 vWp;
        uniform float uTime; uniform vec4 uBeam[${MAX_BEAMS}]; uniform float uBeamA[${MAX_BEAMS}]; uniform float uDir; uniform float uFlash;
        float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`)
      .replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
        {
          vec2 p = vWp.xz;
          float r = length(p);
          float ang = atan(p.y, p.x);
          vec3 glow = vec3(0.07, 0.04, 0.2) * (0.4 + 0.6 * smoothstep(4.0, 9.6, r));
          // neon grid: rings every 1.2 m + 24 radial spokes
          float fr = r / 1.2;
          float ringL = 1.0 - smoothstep(0.0, 1.4, abs(fract(fr + 0.5) - 0.5) / max(fwidth(fr), 1e-4));
          float sect = 6.2831853 / 24.0;
          float fa = ang / sect;
          float wa = (abs(dFdx(p.x)) + abs(dFdy(p.x)) + abs(dFdx(p.y)) + abs(dFdy(p.y))) * 0.5 / max(r, 0.5) / sect;
          float radL = (1.0 - smoothstep(0.0, 1.4, abs(fract(fa + 0.5) - 0.5) / max(wa, 1e-4))) * smoothstep(1.3, 2.1, r);
          vec3 gridCol = mix(vec3(0.3, 0.26, 1.0), vec3(0.75, 0.32, 1.0), smoothstep(3.0, 9.0, r));
          glow += gridCol * max(ringL, radL) * 0.5;
          // disco tiles lighting up on the beat
          float beat = floor(uTime * ${BEAT.toFixed(3)});
          vec2 cell = vec2(floor(fr), floor(fa));
          float h = hash21(cell + beat * 0.137);
          float lit = step(0.8, h) * smoothstep(1.3, 2.2, r);
          vec3 tileCol = h > 0.9 ? vec3(0.2, 0.36, 1.0) : vec3(0.62, 0.22, 1.0);
          glow += tileCol * lit * (0.12 + 0.16 * (1.0 - fract(uTime * ${BEAT.toFixed(3)})));
          // beat ring travelling outwards
          float rp = fract(uTime * ${(BEAT / 2).toFixed(4)});
          glow += vec3(0.5, 0.35, 1.0) * exp(-pow((r - rp * 10.0) * 2.5, 2.0)) * (1.0 - rp) * 0.3;
          // disco-ball light specks drifting over the floor
          {
            // a sparse, rigidly rotating field of soft reflections: rings of ~equal-area cells, about a third
            // of them hold one jittered speck of random size / tint that twinkles (constant cost per pixel)
            float ringW = 1.45;
            float ri = floor(r / ringW);
            float nSec = max(5.0, floor(6.2831853 * (ri + 0.5) * ringW / 2.3));
            float sa = (ang + uTime * 0.2) / 6.2831853 * nSec;
            vec2 id = vec2(ri, mod(floor(sa), nSec));
            float hs = hash21(id + vec2(3.7, 11.1));
            if (hs > 0.64 && r > 1.5) {
              vec2 jit = vec2(hash21(id + 1.7), hash21(id + 5.3)) - 0.5;
              vec2 q = vec2((fract(r / ringW) - 0.5 - jit.x * 0.4) * ringW, (fract(sa) - 0.5 - jit.y * 0.4) * 6.2831853 * r / nSec);
              float sz = 0.06 + 0.1 * hash21(id + 9.2);
              float d2 = dot(q, q) / (sz * sz);
              float tw = 0.5 + 0.5 * sin(uTime * (1.3 + 2.4 * hash21(id + 2.9)) + hs * 40.0);
              float th = hash21(id + 4.4);
              vec3 sc = th < 0.5 ? vec3(1.0, 0.95, 1.0) : th < 0.75 ? vec3(0.72, 0.9, 1.0) : vec3(1.0, 0.78, 0.96);
              glow += sc * (exp(-d2) + 0.18 * exp(-d2 * 0.12)) * (0.18 + 0.55 * tw * tw) * smoothstep(9.5, 9.0, r);
            }
          }
          // beams: hot line under the beam + a fading wedge where it is heading (telegraph)
          for (int k = 0; k < ${MAX_BEAMS}; k++) {
            vec4 b = uBeam[k];
            if (b.w < 0.001) continue;
            float along = dot(p, b.xy);
            if (along < 0.0) continue;
            float perp = abs(p.x * b.y - p.y * b.x);
            vec3 col = b.z < 0.5 ? vec3(0.15, 0.95, 1.0) : vec3(1.0, 0.22, 0.82);
            float on = smoothstep(0.7, 1.3, along) * (1.0 - smoothstep(9.6, 10.2, along));
            glow += col * exp(-perp * perp * (b.z < 0.5 ? 22.0 : 5.0)) * on * b.w * (b.z < 0.5 ? 2.0 : 1.0);
            float d = mod((ang - uBeamA[k]) * uDir + 3.14159265, 6.2831853) - 3.14159265;
            float wedge = step(0.0, d) * (1.0 - smoothstep(0.0, 0.6, d));
            glow += col * wedge * wedge * 0.32 * min(b.w, 1.0) * on;
          }
          glow *= 1.0 + uFlash;
          totalEmissiveRadiance = glow;
        }`);
  };
  m.customProgramCacheKey = () => 'laserFloor';
  return m;
}

function beamMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: color.clone() }, uI: { value: 0 }, uLive: { value: 1 }, uTime: { value: 0 } },
    vertexShader: /* glsl */`varying vec3 vN; varying vec3 vV; varying float vL;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vL = uv.y; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */`uniform vec3 uColor; uniform float uI; uniform float uLive; uniform float uTime;
      varying vec3 vN; varying vec3 vV; varying float vL;
      void main() {
        float ndv = abs(dot(normalize(vN), normalize(vV)));
        float core = smoothstep(0.84, 0.99, ndv);
        float halo = pow(ndv, 2.2);
        float fade = smoothstep(1.0, 0.8, vL) * smoothstep(0.0, 0.03, vL);
        float dash = mix(step(0.45, fract(vL * 30.0 - uTime * 5.0)), 1.0, uLive);
        float flick = 0.9 + 0.1 * sin(uTime * 73.0 + vL * 50.0);
        vec3 c = (uColor * halo * 1.4 + uColor * core * 1.2 + vec3(1.0) * core * 2.4 * uLive) * uI * fade * dash * flick;
        gl_FragColor = vec4(c, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
}

function columnMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(1, 1, 1) }, uA: { value: 0 } },
    vertexShader: /* glsl */`varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */`uniform vec3 uColor; uniform float uA; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() { float e = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.5); float v = (1.0 - vUv.y);
        gl_FragColor = vec4(uColor * (0.35 + e * 1.6) * v * v * uA, 1.0); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
}

// ---------------------------------------------------------------------------------------------
export function buildDisco(scene, beams, { particles = 1 } = {}) {
  const r = rng(9001);
  const U = { uTime: { value: 0 }, uBeam: { value: Array.from({ length: MAX_BEAMS }, () => new THREE.Vector4()) }, uBeamA: { value: new Array(MAX_BEAMS).fill(0) }, uDir: { value: 1 }, uFlash: { value: 0 } };
  const anim = [];

  // --- platform: glossy floor + glowing edge + side band + underside
  const floor = new THREE.Mesh(new THREE.CircleGeometry(PLAT_R, 128).rotateX(-Math.PI / 2), floorMaterial(U));
  floor.receiveShadow = true;
  scene.add(floor);

  const edgeGeo = new THREE.RingGeometry(PLAT_R - 0.3, PLAT_R, 160, 1).rotateX(-Math.PI / 2).translate(0, 0.006, 0);
  {
    const pos = edgeGeo.attributes.position, cols = [];
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const a = Math.atan2(pos.getZ(i), pos.getX(i));
      const k = 0.5 + 0.5 * Math.sin(a * 3);
      c.setRGB(0.3 + 1.9 * k, 1.6 - 1.2 * k, 2.4 - 0.5 * k);
      cols.push(c.r, c.g, c.b);
    }
    edgeGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  }
  const edge = new THREE.Mesh(edgeGeo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }));
  scene.add(edge);

  const sideTex = canvasTexture('laserSide', [64, 64], (g, W, H) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#3fe9ff'; g.fillRect(0, 2, W, 4);
    g.fillStyle = '#ff4fd8'; g.fillRect(0, H - 9, W, 3);
    g.fillStyle = '#7c5cff'; g.fillRect(W * 0.2, 20, W * 0.6, 3); g.fillRect(W * 0.35, 32, W * 0.3, 2);
  }).clone();
  sideTex.needsUpdate = true; sideTex.wrapS = THREE.RepeatWrapping; sideTex.repeat.set(36, 1);
  const metal = new THREE.MeshStandardMaterial({ color: 0x1a1336, metalness: 0.65, roughness: 0.32, emissive: 0xffffff, emissiveMap: sideTex, emissiveIntensity: 1.7 });
  const side = new THREE.Mesh(new THREE.CylinderGeometry(PLAT_R, PLAT_R - 0.22, 0.6, 128, 1, true).translate(0, -0.3, 0), metal);
  scene.add(side);
  const underTex = canvasTexture('laserUnder', [8, 128], (g, W, H) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    for (const [y, c] of [[0.18, '#ff4fd8'], [0.45, '#7c5cff'], [0.72, '#3fe9ff']]) { g.fillStyle = c; g.fillRect(0, H * y, W, 3); }
  });
  const underMat = new THREE.MeshStandardMaterial({ color: 0x140f2c, metalness: 0.6, roughness: 0.4, emissive: 0xffffff, emissiveMap: underTex, emissiveIntensity: 1.5 });
  const underProf = [[0.0, -4.6], [0.7, -4.4], [1.5, -3.7], [4.0, -2.7], [PLAT_R * 0.78, -1.45], [PLAT_R - 0.22, -0.6]].map(([x, y]) => new THREE.Vector2(x, y));
  scene.add(new THREE.Mesh(new THREE.LatheGeometry(underProf, 96), underMat));

  // --- central emitter pillar with rotor rings and a disco ball on top
  const pillarTex = canvasTexture('laserPillar', [128, 32], (g, W, H) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#7c5cff' : '#3fe9ff'; g.fillRect(i * (W / 8) + 6, 4, 2, H - 8); }
  });
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x2a1f58, metalness: 0.8, roughness: 0.26, emissive: 0xffffff, emissiveMap: pillarTex, emissiveIntensity: 1.6 });
  const pProf = [[1.3, 0.0], [1.24, 0.12], [0.95, 0.2], [PILLAR_R - 0.04, 0.3], [PILLAR_R - 0.04, 1.58], [1.0, 1.64], [1.0, 1.74], [0.72, 1.86], [0.2, 1.92], [0.12, 2.0], [0.1, 2.12], [0.0, 2.14]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const pillar = new THREE.Mesh(new THREE.LatheGeometry(pProf, 48), pillarMat);
  pillar.castShadow = true;
  scene.add(pillar);
  const ringGeo = [];
  for (const [y, c] of [[LOW_Y, BEAM_COLORS[0]], [HIGH_Y, BEAM_COLORS[1]]]) {
    const g = new THREE.TorusGeometry(PILLAR_R + 0.02, 0.07, 10, 64).rotateX(Math.PI / 2).translate(0, y, 0);
    const n = g.attributes.position.count, cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { cols[i * 3] = c.r * 2.4; cols[i * 3 + 1] = c.g * 2.4; cols[i * 3 + 2] = c.b * 2.4; }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    ringGeo.push(g);
  }
  const ringMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
  scene.add(new THREE.Mesh(mergeGeometries(ringGeo), ringMat));

  const nozzleGeo = new THREE.CylinderGeometry(0.12, 0.17, 0.4, 14).rotateZ(-Math.PI / 2).translate(0.2, 0, 0);
  const nozzles = new THREE.InstancedMesh(nozzleGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), MAX_BEAMS);
  nozzles.frustumCulled = false;
  for (let k = 0; k < MAX_BEAMS; k++) { nozzles.setMatrixAt(k, new THREE.Matrix4().makeScale(0, 0, 0)); nozzles.setColorAt(k, new THREE.Color(1, 1, 1)); }
  scene.add(nozzles);

  const ballMat = new THREE.MeshStandardMaterial({ color: 0xd9ddff, metalness: 1, roughness: 0.12, flatShading: true, envMapIntensity: 1.6 });
  ballMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
      {
        vec3 Vd = normalize(vViewPosition);
        vec3 Rf = reflect(-Vd, normal);
        float sp = pow(max(dot(Rf, normalize(vec3(0.5, 0.7, 0.4))), 0.0), 70.0)
                 + pow(max(dot(Rf, normalize(vec3(-0.6, 0.5, 0.5))), 0.0), 70.0)
                 + pow(max(dot(Rf, normalize(vec3(0.1, -0.2, 0.95))), 0.0), 110.0);
        totalEmissiveRadiance += vec3(1.0, 0.95, 1.0) * sp * 7.0 + vec3(0.18, 0.12, 0.35);
      }`);
  };
  ballMat.customProgramCacheKey = () => 'laserBall';
  const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 3), ballMat);
  ball.position.set(0, 2.72, 0);
  ball.castShadow = true;
  scene.add(ball);

  // --- beams (one tube per beam, additive glow shader)
  const beamLen = BEAM_R1 - BEAM_R0;
  const beamGeo = new THREE.CylinderGeometry(0.17, 0.17, beamLen, 16, 1, true).rotateZ(-Math.PI / 2).translate(BEAM_R0 + beamLen / 2, 0, 0);
  const beamObjs = beams.map((b) => {
    const mat = beamMaterial(BEAM_COLORS[b.type]);
    const mesh = new THREE.Mesh(beamGeo, mat);
    mesh.position.y = b.type ? HIGH_Y : LOW_Y;
    mesh.renderOrder = 10;
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
    return { mesh, mat, theta: 0, str: 0, type: b.type };
  });

  // --- synthwave grid far below
  const gridMat = new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime },
    vertexShader: /* glsl */`varying vec3 vWp; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */`uniform float uTime; varying vec3 vWp;
      void main() {
        vec2 g = vWp.xz / 7.0 + vec2(0.0, uTime * 0.18);
        vec2 l = abs(fract(g - 0.5) - 0.5) / max(fwidth(g), vec2(1e-4));
        float line = 1.0 - min(min(l.x, l.y), 1.0);
        float dist = length(vWp.xz);
        float fade = exp(-dist * 0.0075);
        vec3 col = mix(vec3(1.0, 0.25, 0.85), vec3(0.35, 0.3, 1.0), smoothstep(30.0, 220.0, dist));
        gl_FragColor = vec4(col * line * 0.75 * fade + vec3(0.03, 0.012, 0.08) * (0.4 + fade), 1.0);
      }`,
    fog: false,
  });
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(1100, 1100).rotateX(-Math.PI / 2), gridMat);
  grid.position.y = -36;
  scene.add(grid);

  // --- striped synthwave sun behind a ring of glowing mountains
  const sunMat = new THREE.ShaderMaterial({
    uniforms: {},
    vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`varying vec2 vUv;
      void main() {
        float y = vUv.y;
        if (y < 0.55) { float s = fract(y * 16.0); if (s < mix(0.55, 0.05, y / 0.55)) discard; }
        vec3 c = mix(vec3(1.0, 0.18, 0.62), vec3(1.0, 0.86, 0.3), smoothstep(0.1, 0.95, y));
        gl_FragColor = vec4(c * 1.7, 1.0);
      }`,
    fog: false,
  });
  const sun = new THREE.Mesh(new THREE.CircleGeometry(75, 64), sunMat);
  sun.position.set(0, 26, -470);
  scene.add(sun);
  {
    const N = 200, R = 360, pos = [], col = [], idx = [];
    const ph = [r() * TAU, r() * TAU, r() * TAU];
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * TAU;
      const h = 10 + 22 * Math.abs(Math.sin(a * 3 + ph[0]) * 0.6 + Math.sin(a * 7 + ph[1]) * 0.3 + Math.sin(a * 17 + ph[2]) * 0.15) + (i % 2) * 6;
      const x = Math.cos(a) * R, z = Math.sin(a) * R;
      pos.push(x, -36, z, x, -36 + h + 20, z);
      col.push(0.03, 0.015, 0.08, 1.4, 0.3, 1.1);
      if (i < N) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    const mg = new THREE.BufferGeometry();
    mg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    mg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    mg.setIndex(idx);
    scene.add(new THREE.Mesh(mg, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide })));
  }

  // --- holographic dashed rings around the platform
  const dashTex = canvasTexture('laserDash', [64, 4], (g, W, H) => { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.fillStyle = '#fff'; g.fillRect(0, 0, W * 0.55, H); });
  const holo = [];
  for (const [R, y, c, rep, sp] of [[12.4, -0.7, [0.25, 0.95, 1.3], 70, 0.05], [14.3, -2.1, [1.15, 0.26, 0.95], 54, -0.035]]) {
    const tex = dashTex.clone(); tex.needsUpdate = true; tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(rep, 1);
    const m = new THREE.Mesh(new THREE.TorusGeometry(R, 0.06, 6, 200), new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(...c), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    m.rotation.x = Math.PI / 2; m.position.y = y;
    scene.add(m);
    holo.push({ m, sp });
  }

  // --- glowing crystals floating around (below the platform level, never in the way)
  const nCr = Math.max(6, Math.round(12 * particles));
  // faceted neon gems: flat facet shading from screen-space derivatives + a bright rim (reads as 3D, not as flat decals)
  const gemMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`varying vec3 vC; varying vec3 vVp;
      void main() {
        vC = instanceColor;
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vVp = mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`varying vec3 vC; varying vec3 vVp;
      void main() {
        vec3 n = normalize(cross(dFdx(vVp), dFdy(vVp)));
        vec3 v = normalize(-vVp);
        float facet = max(dot(n, normalize(vec3(0.35, 0.85, 0.4))), 0.0);
        float rim = pow(1.0 - abs(dot(n, v)), 2.5);
        gl_FragColor = vec4(vC * (0.22 + 0.95 * facet) + mix(vC, vec3(1.0), 0.5) * rim * 0.9, 1.0);
      }`,
    fog: false,
  });
  const crystals = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.75, 0).scale(0.8, 1.25, 0.8), gemMat, nCr);
  const crData = [];
  const col = new THREE.Color();
  for (let i = 0; i < nCr; i++) {
    const a = (i / nCr) * TAU + r() * 0.3, d = 13.5 + r() * 5;
    crData.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, y: -2.5 - r() * 4, s: 0.6 + r() * 0.8, ph: r() * TAU, sp: 0.5 + r() * 0.8 });
    col.setRGB(...(i % 3 === 0 ? [0.25, 1.1, 1.5] : i % 3 === 1 ? [1.45, 0.3, 1.15] : [0.75, 0.45, 1.6]));
    crystals.setColorAt(i, col);
  }
  crystals.frustumCulled = false;
  scene.add(crystals);

  // --- spawn columns (pool)
  const colGeo = new THREE.CylinderGeometry(0.8, 0.8, 7, 24, 1, true).translate(0, 3.5, 0);
  const columns = [];
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(colGeo, columnMaterial());
    m.visible = false; m.renderOrder = 11;
    scene.add(m);
    columns.push({ m, t: 0, life: 0 });
  }

  // --- per-frame update
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  let flash = 0;
  const update = (dt, t, dir) => {
    U.uTime.value = t;
    U.uDir.value = dir;
    flash = Math.max(0, flash - dt * 3);
    U.uFlash.value = flash;
    ringMat.color.setScalar(1 + flash * 1.5);
    ball.rotation.y = t * 0.9;
    ball.rotation.x = Math.sin(t * 0.4) * 0.1;
    for (const h of holo) h.m.rotation.z = t * h.sp;
    crData.forEach((c, i) => {
      e.set(t * c.sp, t * c.sp * 1.3 + c.ph, 0); q.setFromEuler(e);
      m4.compose(v.set(c.x, c.y + Math.sin(t * 0.8 + c.ph) * 0.6, c.z), q, sc.setScalar(c.s));
      crystals.setMatrixAt(i, m4);
    });
    crystals.instanceMatrix.needsUpdate = true;
    // beams + nozzles
    beamObjs.forEach((b, k) => {
      const uv = U.uBeam.value[k];
      if (b.str <= 0) { b.mesh.visible = false; uv.set(0, 0, 0, 0); m4.makeScale(0, 0, 0); nozzles.setMatrixAt(k, m4); return; }
      const live = b.str >= 1;
      const inten = live ? 1 : (0.25 + 0.3 * b.str) * (0.6 + 0.4 * (Math.sin(t * 30) > 0 ? 1 : 0));
      b.mesh.visible = true;
      b.mesh.rotation.y = -b.theta;
      b.mat.uniforms.uI.value = inten;
      b.mat.uniforms.uLive.value = live ? 1 : 0;
      b.mat.uniforms.uTime.value = t;
      uv.set(Math.cos(b.theta), Math.sin(b.theta), b.type, live ? 1 : inten * 0.6);
      U.uBeamA.value[k] = Math.atan2(Math.sin(b.theta), Math.cos(b.theta));
      e.set(0, -b.theta, 0); q.setFromEuler(e);
      const s = live ? 1 : 0.4 + 0.6 * b.str;
      m4.compose(v.set(Math.cos(b.theta) * (PILLAR_R - 0.05), b.type ? HIGH_Y : LOW_Y, Math.sin(b.theta) * (PILLAR_R - 0.05)), q, sc.setScalar(s));
      nozzles.setMatrixAt(k, m4);
      col.copy(BEAM_COLORS[b.type]).multiplyScalar(live ? 2.6 : 1.2);
      nozzles.setColorAt(k, col);
    });
    nozzles.instanceMatrix.needsUpdate = true;
    if (nozzles.instanceColor) nozzles.instanceColor.needsUpdate = true;
    for (const c of columns) {
      if (c.life <= 0) continue;
      c.t += dt;
      const k = c.t / c.life;
      if (k >= 1) { c.life = 0; c.m.visible = false; continue; }
      c.m.material.uniforms.uA.value = Math.sin(k * Math.PI) * 1.2;
      c.m.scale.set(1 - k * 0.5, 1, 1 - k * 0.5);
    }
  };
  update(0, 0, 1);

  return {
    update,
    setBeam(k, theta, strength) { const b = beamObjs[k]; b.theta = theta; b.str = strength; },
    flash(k = 1) { flash = Math.min(1.5, flash + k); },
    column(x, z, color) {
      const c = columns.find((o) => o.life <= 0) || columns[0];
      c.t = 0; c.life = 0.8; c.m.visible = true; c.m.position.set(x, 0, z);
      c.m.material.uniforms.uColor.value.set(color);
    },
    dispose() { sideTex.dispose(); for (const h of holo) h.m.material.map.dispose(); },
  };
}
