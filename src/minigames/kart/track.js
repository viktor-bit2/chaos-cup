// Turbo-Kart track geometry: a closed centreline built from straights and exact arcs
// ("turtle" segments), sampled every ~1 m. Pure math, no THREE – shared by sim, bots and visuals.

export const HW = 4.0;        // half width of the asphalt
export const CURB = 0.9;      // curb width outside the asphalt edge
export const WALL = 6.7;      // lateral offset of the barrier line (centre of the barrier)
export const WALL_IN = 6.25;  // inner face of the barrier (karts collide with this)

// Layout (screen: x right, z towards the camera). Driving clockwise on screen.
// ['S', len] straight, ['A', radius, deg] arc (+ = right turn, - = left turn)
export const LAYOUT = {
  start: { x: -17, z: -17.5, dir: 0 },   // dir: heading angle in the x/z plane (0 = +x)
  segs: [
    ['S', 37.9],            // start/finish straight
    ['A', 9.5, 90],         // T1 sweeping right
    ['S', 2.0],
    ['A', 11, 34], ['A', 11, -34],   // S-bend
    ['S', 1.7],
    ['A', 8.2, 90],         // T2
    ['S', 4.4],
    ['A', 7.2, 90],         // T3 into the hairpin
    ['S', 3.2],
    ['A', 7.6, -180],       // T4 hairpin (left)
    ['S', 3.2],
    ['A', 7.2, 90],         // T5
    ['S', 1.0],
    ['A', 8.2, 90],         // T6
    ['S', 0.5],
    ['A', 30, -14], ['A', 30, 14],   // gentle kink on the back side
    ['S', 1.0],
    ['A', 9.5, 90],         // T7 onto the straight
  ],
};

// Walk the segments; returns a list of points every `step` metres plus the closure error.
function walk(layout, step) {
  let x = layout.start.x, z = layout.start.z, a = layout.start.dir;
  const raw = [{ x, z, a, k: 0 }];
  for (const sg of layout.segs) {
    if (sg[0] === 'S') {
      const n = Math.max(1, Math.ceil(sg[1] / step));
      for (let i = 1; i <= n; i++) raw.push({ x: x + Math.cos(a) * sg[1] * i / n, z: z + Math.sin(a) * sg[1] * i / n, a, k: 0 });
      x += Math.cos(a) * sg[1]; z += Math.sin(a) * sg[1];
    } else {
      const R = sg[1], th = sg[2] * Math.PI / 180, sgn = Math.sign(th);
      const cx = x + Math.cos(a + sgn * Math.PI / 2) * R, cz = z + Math.sin(a + sgn * Math.PI / 2) * R;
      const len = Math.abs(th) * R, n = Math.max(2, Math.ceil(len / step));
      const a0 = a - sgn * Math.PI / 2;
      for (let i = 1; i <= n; i++) {
        const ang = a0 + th * i / n;
        raw.push({ x: cx + Math.cos(ang) * R, z: cz + Math.sin(ang) * R, a: a + th * i / n, k: sgn / R });
      }
      a += th;
      x = cx + Math.cos(a - sgn * Math.PI / 2) * R; z = cz + Math.sin(a - sgn * Math.PI / 2) * R;
    }
  }
  return { raw, err: Math.hypot(x - layout.start.x, z - layout.start.z), end: { x, z, a } };
}

// Build the sampled track: pts[i] = { x, z, tx, tz, nx, nz, s, k } with uniform spacing ds.
export function buildTrack(layout = LAYOUT) {
  const { raw } = walk(layout, 0.25);
  // close the loop exactly: distribute the (tiny) closure error along the path
  const last = raw[raw.length - 1], first = raw[0];
  const ex = last.x - first.x, ez = last.z - first.z;
  raw.pop();
  const m = raw.length;
  for (let i = 0; i < m; i++) { raw[i].x -= ex * i / m; raw[i].z -= ez * i / m; }
  // cumulative length
  const cum = [0];
  for (let i = 1; i <= m; i++) { const p = raw[i - 1], q = raw[i % m]; cum.push(cum[i - 1] + Math.hypot(q.x - p.x, q.z - p.z)); }
  const L = cum[m];
  const n = Math.round(L);
  const ds = L / n;
  const pts = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    while (cum[j + 1] < s) j++;
    const p = raw[j], q = raw[(j + 1) % m];
    const f = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    pts.push({ x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f, s, k: q.k });
  }
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    let tx = b.x - a.x, tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const p = pts[i]; p.tx = tx; p.tz = tz; p.nx = -tz; p.nz = tx;   // n = driver's right
  }
  // smoothed curvature (for bots / racing line)
  for (let i = 0; i < n; i++) { let s = 0; for (let d = -3; d <= 3; d++) s += pts[(i + d + n) % n].k; pts[i].ks = s / 7; }
  return { pts, n, L, ds };
}

export const wrapIdx = (i, n) => ((i % n) + n) % n;

// Closest point on the centreline near index `hint` (window search). Returns {i, f, s, lat}.
const _near = { i: 0, f: 0, s: 0, lat: 0 };
export function nearest(tr, x, z, hint = -1, win = 14, out = _near) {
  const { pts, n } = tr;
  let bi = 0, bd = Infinity;
  if (hint < 0) { for (let i = 0; i < n; i++) { const p = pts[i]; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; bi = i; } } }
  else for (let o = -win; o <= win; o++) { const i = wrapIdx(hint + o, n); const p = pts[i]; const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; bi = i; } }
  // project onto the segment towards the neighbour on the right side of the point
  const p = pts[bi];
  const along = (x - p.x) * p.tx + (z - p.z) * p.tz;
  let i0 = bi; let f = along / tr.ds;
  if (f < 0) { i0 = wrapIdx(bi - 1, n); f += 1; }
  f = Math.max(0, Math.min(1, f));
  const a = pts[i0], b = pts[wrapIdx(i0 + 1, n)];
  const cx = a.x + (b.x - a.x) * f, cz = a.z + (b.z - a.z) * f;
  const nx = a.nx + (b.nx - a.nx) * f, nz = a.nz + (b.nz - a.nz) * f;
  out.i = bi; out.f = f; out.s = (i0 + f) * tr.ds; out.lat = (x - cx) * nx + (z - cz) * nz;
  out.i0 = i0;
  return out;
}

// World position at distance s along the track and lateral offset lat.
export function posAt(tr, s, lat, out = {}) {
  const { pts, n, ds } = tr;
  const u = ((s / ds) % n + n) % n;
  const i0 = Math.floor(u), f = u - i0;
  const a = pts[i0], b = pts[(i0 + 1) % n];
  const tx = a.tx + (b.tx - a.tx) * f, tz = a.tz + (b.tz - a.tz) * f;
  const l = Math.hypot(tx, tz) || 1;
  out.x = a.x + (b.x - a.x) * f - (tz / l) * lat;
  out.z = a.z + (b.z - a.z) * f + (tx / l) * lat;
  out.tx = tx / l; out.tz = tz / l;
  out.yaw = Math.atan2(out.tx, out.tz);
  return out;
}

// Closure info for design tooling.
export function layoutClosure(layout = LAYOUT) { const w = walk(layout, 0.5); return { err: w.err, end: w.end }; }
