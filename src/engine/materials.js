// Procedural textures (generated once on a canvas, cached) and material factories.
import * as THREE from 'three';
import { makeNoise2D, rng } from './util.js';

const cache = new Map();
const key = (...a) => a.join('|');

function toTexture(canvas, { srgb = true, repeat = 1, mip = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = mip;
  t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  return t;
}

// Tileable fbm height field -> normal map
export function noiseNormalMap({ size = 256, scale = 6, octaves = 4, strength = 2.2, seed = 3, ridged = false } = {}) {
  const k = key('nn', size, scale, octaves, strength, seed, ridged);
  if (cache.has(k)) return cache.get(k);
  const n = makeNoise2D(seed);
  const h = new Float32Array(size * size);
  // tileable noise by blending 4 offset samples
  const tile = (x, y, f) => {
    const s = size;
    const a = n(x * f, y * f), b = n((x - s) * f, y * f), c = n(x * f, (y - s) * f), d = n((x - s) * f, (y - s) * f);
    const u = x / s, v = y / s;
    return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let amp = 1, f = scale / size, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      let v = tile(x, y, f);
      if (ridged) v = 1 - Math.abs(v * 2 - 1);
      sum += v * amp; norm += amp; amp *= 0.5; f *= 2;
    }
    h[y * size + x] = sum / norm;
  }
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
    const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
    let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
    const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len; nz /= len;
    const i = (y * size + x) * 4;
    img.data[i] = (nx * 0.5 + 0.5) * 255; img.data[i + 1] = (ny * 0.5 + 0.5) * 255; img.data[i + 2] = (nz * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = toTexture(c, { srgb: false });
  cache.set(k, t);
  return t;
}

// Tileable grayscale noise (roughness variation, dirt, sand grain)
export function noiseTexture({ size = 256, scale = 8, octaves = 4, seed = 5, lo = 0, hi = 255, contrast = 1 } = {}) {
  const k = key('nt', size, scale, octaves, seed, lo, hi, contrast);
  if (cache.has(k)) return cache.get(k);
  const n = makeNoise2D(seed);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); const img = g.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let amp = 1, f = scale / size, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      const s = size, u = x / s, v = y / s;
      const a = n(x * f, y * f), b = n((x - s) * f, y * f), cc = n(x * f, (y - s) * f), d = n((x - s) * f, (y - s) * f);
      sum += (a * (1 - u) * (1 - v) + b * u * (1 - v) + cc * (1 - u) * v + d * u * v) * amp; norm += amp; amp *= 0.5; f *= 2;
    }
    let v = sum / norm; v = (v - 0.5) * contrast + 0.5; v = Math.max(0, Math.min(1, v));
    const val = lo + (hi - lo) * v; const i = (y * size + x) * 4;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = val; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = toTexture(c, { srgb: false });
  cache.set(k, t);
  return t;
}

// Draw-your-own canvas texture helper (cached by id)
export function canvasTexture(id, size, draw, opts = {}) {
  const k = key('cv', id, size);
  if (cache.has(k)) return cache.get(k);
  const c = document.createElement('canvas');
  c.width = Array.isArray(size) ? size[0] : size; c.height = Array.isArray(size) ? size[1] : size;
  draw(c.getContext('2d'), c.width, c.height);
  const t = toTexture(c, opts);
  cache.set(k, t);
  return t;
}

export function checkerTexture(a = '#ffffff', b = '#222222', cells = 8, size = 256) {
  return canvasTexture(`checker${a}${b}${cells}`, size, (g, w) => {
    const s = w / cells;
    for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) { g.fillStyle = (x + y) % 2 ? b : a; g.fillRect(x * s, y * s, s, s); }
  });
}

export function stripeTexture(colors, size = 128, vertical = false) {
  return canvasTexture(`stripe${colors.join()}${vertical}`, size, (g, w, h) => {
    const n = colors.length, s = (vertical ? w : h) / n;
    colors.forEach((c, i) => { g.fillStyle = c; vertical ? g.fillRect(i * s, 0, s + 1, h) : g.fillRect(0, i * s, w, s + 1); });
  });
}

// Vertical gradient (for emissive strips, water depth, etc.)
export function gradientTexture(stops, size = 256) {
  return canvasTexture(`grad${stops.map((s) => s.join(':')).join()}`, [4, size], (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    for (const [o, c] of stops) gr.addColorStop(o, c);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }, { mip: false });
}

// --- material factories ---------------------------------------------------------------------
export function toyMaterial(color, o = {}) {
  return new THREE.MeshStandardMaterial({
    color, roughness: o.roughness ?? 0.42, metalness: o.metalness ?? 0.0,
    emissive: o.emissive ?? 0x000000, emissiveIntensity: o.emissiveIntensity ?? 1,
    map: o.map ?? null, normalMap: o.normalMap ?? null, flatShading: o.flat ?? false,
    envMapIntensity: o.env ?? 1,
  });
}

export function glossyMaterial(color, o = {}) {
  return new THREE.MeshPhysicalMaterial({
    color, roughness: o.roughness ?? 0.3, metalness: o.metalness ?? 0.0,
    clearcoat: o.clearcoat ?? 0.8, clearcoatRoughness: o.clearcoatRoughness ?? 0.15,
    emissive: o.emissive ?? 0x000000, emissiveIntensity: o.emissiveIntensity ?? 1,
    sheen: o.sheen ?? 0, sheenColor: o.sheenColor ?? 0xffffff, sheenRoughness: o.sheenRoughness ?? 0.5,
    iridescence: o.iridescence ?? 0, transparent: !!o.transparent, opacity: o.opacity ?? 1,
    normalMap: o.normalMap ?? null, map: o.map ?? null,
  });
}

export function metalMaterial(color, o = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: o.roughness ?? 0.25, metalness: 1.0, envMapIntensity: o.env ?? 1.2 });
}

// Bright unlit-ish emissive (neon, lava, lasers) — emissive > 1 drives the bloom
export function glowMaterial(color, intensity = 3, o = {}) {
  return new THREE.MeshStandardMaterial({
    color: o.base ?? 0x000000, emissive: color, emissiveIntensity: intensity, roughness: o.roughness ?? 0.5,
    toneMapped: true, transparent: !!o.transparent, opacity: o.opacity ?? 1, depthWrite: o.depthWrite ?? true,
  });
}

// Soft round contact shadow decal for characters/objects (cheap AO on the ground)
let shadowTex = null;
export function contactShadowMaterial(opacity = 0.5) {
  if (!shadowTex) {
    shadowTex = canvasTexture('contactShadow', 128, (g, s) => {
      const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(0, 0, s, s);
    }, { mip: true });
    shadowTex.wrapS = shadowTex.wrapT = THREE.ClampToEdgeWrapping;
  }
  return new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity, depthWrite: false, color: 0x000000, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
}

export function seeded(seed) { return rng(seed); }
