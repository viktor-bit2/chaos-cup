// Camera rig: smooth framing of a set of points, cinematic moves and trauma-based screen shake.
import * as THREE from 'three';
import { damp, clamp, makeNoise2D } from './util.js';

const noise = makeNoise2D(7);
const _box = new THREE.Box3();
const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _c = new THREE.Vector3();

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.target = new THREE.Vector3(0, 0, 0);   // smoothed look-at point
    this.goalTarget = new THREE.Vector3();
    this.pos = new THREE.Vector3(0, 10, 14);
    this.goalPos = new THREE.Vector3(0, 10, 14);
    this.trauma = 0;
    this.time = 0;
    this.lambda = 4;           // follow stiffness
    this.fovGoal = camera.fov;
    this.shakeOffset = new THREE.Vector3();
    this.roll = 0;
  }

  set(pos, target, fov) {
    this.pos.copy(pos); this.goalPos.copy(pos);
    this.target.copy(target); this.goalTarget.copy(target);
    if (fov) { this.camera.fov = fov; this.fovGoal = fov; this.camera.updateProjectionMatrix(); }
    this.apply();
  }

  goal(pos, target, fov) {
    this.goalPos.copy(pos); this.goalTarget.copy(target);
    if (fov) this.fovGoal = fov;
  }

  // Frame a list of points ({x,y,z}) seen from a given yaw/pitch so that all of them fit on screen.
  // margin: world-space radius around each point; pad: screen fraction kept free at the borders;
  // padTop: extra screen fraction kept free at the top (HUD). Exact for perspective, re-centres the view.
  // padTop / padLeft / padRight reserve screen space (NDC units, 2 = whole screen) for UI panels.
  frame(points, { yaw = 0, pitch = 0.9, minDist = 8, maxDist = 60, margin = 1.5, offset = null, fov, pad = 0.05, padTop = 0.07, padLeft = 0, padRight = 0 } = {}) {
    if (!points.length) return;
    const cam = this.camera;
    if (fov) this.fovGoal = fov;
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.fovGoal) / 2), tanH = tanV * cam.aspect;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const fx = -Math.sin(yaw) * cp, fy = -sp, fz = -Math.cos(yaw) * cp;           // view direction
    let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl; // right
    const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;                     // up
    const kx = 1 - pad - (padLeft + padRight) * 0.5, ky = 1 - pad - padTop * 0.5, y0 = -padTop * 0.5, xc = (padLeft - padRight) * 0.5;
    _box.makeEmpty();
    for (const p of points) _box.expandByPoint(_v.set(p.x, p.y, p.z));
    const c = _box.getCenter(_c);
    let D = minDist;
    for (let iter = 0; iter < 4; iter++) {
      D = minDist;
      for (const p of points) {
        const vx = p.x - c.x, vy = p.y - c.y, vz = p.z - c.z;
        const x = vx * rx + vz * rz, y = vx * ux + vy * uy + vz * uz, z = vx * fx + vy * fy + vz * fz;
        D = Math.max(D, (Math.abs(x) + margin) / (tanH * kx) - z, (Math.abs(y) + margin) / (tanV * ky) - z);
      }
      D = Math.min(D, maxDist);
      let x0 = Infinity, x1 = -Infinity, ya = Infinity, yb = -Infinity;
      for (const p of points) {
        const vx = p.x - c.x, vy = p.y - c.y, vz = p.z - c.z;
        const z = Math.max(0.5, D + vx * fx + vy * fy + vz * fz);
        const sx = (vx * rx + vz * rz) / (z * tanH), sy = (vx * ux + vy * uy + vz * uz) / (z * tanV);
        const mx = margin / (z * tanH), my = margin / (z * tanV);
        x0 = Math.min(x0, sx - mx); x1 = Math.max(x1, sx + mx); ya = Math.min(ya, sy - my); yb = Math.max(yb, sy + my);
      }
      const dx = (x0 + x1) / 2 - xc, dy = (ya + yb) / 2 - y0;
      if (Math.abs(dx) < 0.004 && Math.abs(dy) < 0.004) break;
      const wx = dx * D * tanH, wy = dy * D * tanV;
      c.x += rx * wx + ux * wy; c.y += uy * wy; c.z += rz * wx + uz * wy;
    }
    if (offset) c.add(offset);
    this.goalTarget.copy(c);
    this.goalPos.set(c.x - fx * D, c.y - fy * D, c.z - fz * D);
  }

  // Simple fixed framing for a circular arena of radius r.
  frameArena(r, { yaw = 0, pitch = 0.95, center = new THREE.Vector3(), fov = 40, height = 0, pad, padTop } = {}) {
    const pts = [];
    for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; pts.push({ x: center.x + Math.cos(a) * r, y: center.y, z: center.z + Math.sin(a) * r }); }
    if (height) pts.push({ x: center.x, y: center.y + height, z: center.z });
    this.frame(pts, { yaw, pitch, margin: 0, fov, minDist: 4, maxDist: 200, pad, padTop });
  }

  shake(amount) { this.trauma = Math.min(1, this.trauma + amount * (this.shakeScale ?? 1)); }

  update(dt, snap = false) {
    this.time += dt;
    const k = snap ? 1e3 : this.lambda;
    this.pos.x = damp(this.pos.x, this.goalPos.x, k, dt);
    this.pos.y = damp(this.pos.y, this.goalPos.y, k, dt);
    this.pos.z = damp(this.pos.z, this.goalPos.z, k, dt);
    this.target.x = damp(this.target.x, this.goalTarget.x, k, dt);
    this.target.y = damp(this.target.y, this.goalTarget.y, k, dt);
    this.target.z = damp(this.target.z, this.goalTarget.z, k, dt);
    if (Math.abs(this.camera.fov - this.fovGoal) > 0.01) {
      this.camera.fov = damp(this.camera.fov, this.fovGoal, 3, dt);
      this.camera.updateProjectionMatrix();
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const s = this.trauma * this.trauma;
    const t = this.time * 28;
    this.shakeOffset.set((noise(t, 1.3) - 0.5) * 2, (noise(t, 7.1) - 0.5) * 2, (noise(t, 13.7) - 0.5) * 2).multiplyScalar(s * 0.6);
    this.roll = (noise(t, 21.1) - 0.5) * 2 * s * 0.05;
    this.apply();
  }

  apply() {
    const c = this.camera;
    c.position.copy(this.pos).add(this.shakeOffset);
    c.up.set(Math.sin(this.roll), Math.cos(this.roll), 0);
    c.lookAt(_v.copy(this.target).addScaledVector(this.shakeOffset, 0.5));
  }
}
