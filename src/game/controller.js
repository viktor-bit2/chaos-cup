// Arcade character physics shared by the movement-based minigames.
// Player state is a plain JSON object (lives in the game state => trivially networked).
import { clamp } from '../engine/util.js';

export const MOVE_DEFAULTS = {
  speed: 6.6, accel: 60, airAccel: 20, friction: 45, airDrag: 0.4,
  gravity: -36, jumpVel: 12.5, maxFall: -48, jumpCut: 2.2,
  dashSpeed: 17, dashTime: 0.17, dashCooldown: 0.85, dashEnd: 0.45, // dashEnd: fraction of speed kept when a dash ends
  radius: 0.55, height: 1.4, stepUp: 0.4,
  coyote: 0.1, jumpBuffer: 0.13,
  jumpButton: 'a', dashButton: null, // which pad button triggers what (null = disabled)
  ice: 0,            // 0 = grippy, 1 = pure ice
  camYaw: 0,         // rotate stick input by camera yaw
  knock: 11, knockLift: 3.5, dashKnock: 12, restitution: 0.6,
};

export function makeMover(x, z, yaw = 0, y = 0) {
  return { x, y, z, vx: 0, vy: 0, vz: 0, yaw, gr: 1, gy: y, dash: 0, dcd: 0, stun: 0, kb: 0, coy: 0, jb: 0, alive: 1, anim: 'idle', inv: 0 };
}

// Returns a list of event names that happened this step: 'jump','land','dash','fall'
export function stepMover(p, inp, dt, world, cfg = MOVE_DEFAULTS, ev = []) {
  if (!p.alive) return ev;
  p.dcd = Math.max(0, p.dcd - dt);
  p.stun = Math.max(0, p.stun - dt);
  p.kb = Math.max(0, p.kb - dt);
  p.inv = Math.max(0, (p.inv || 0) - dt);

  const ctrl = p.stun > 0 ? 0 : p.kb > 0 ? 0.25 : 1;
  let mx = (inp?.x || 0), mz = (inp?.y || 0);
  if (cfg.camYaw) { const c = Math.cos(cfg.camYaw), s = Math.sin(cfg.camYaw); const rx = mx * c + mz * s, rz = -mx * s + mz * c; mx = rx; mz = rz; }
  let m = Math.hypot(mx, mz);
  if (m > 1) { mx /= m; mz /= m; m = 1; }
  mx *= ctrl; mz *= ctrl; m *= ctrl;
  if (m > 0.2 && p.dash <= 0) p.yaw = Math.atan2(mx, mz);

  const speed = cfg.speed * (p.speedMul || 1);
  const tx = mx * speed, tz = mz * speed;
  const pressed = (btn) => (btn === 'a' ? inp?.aP : btn === 'b' ? inp?.bP : false);
  const held = (btn) => (btn === 'a' ? inp?.a : btn === 'b' ? inp?.b : false);

  // dash
  if (cfg.dashButton && pressed(cfg.dashButton) && p.dcd <= 0 && ctrl === 1) {
    if (m > 0.2) p.yaw = Math.atan2(mx, mz);
    p.dash = cfg.dashTime; p.dcd = cfg.dashCooldown;
    p.vx = Math.sin(p.yaw) * cfg.dashSpeed; p.vz = Math.cos(p.yaw) * cfg.dashSpeed;
    ev.push('dash');
  }

  if (p.dash > 0) {
    p.dash -= dt;
    if (p.dash <= 0) { const k = cfg.dashEnd ?? 0.45; p.vx *= k; p.vz *= k; }
  } else if (p.gr) {
    const ice = cfg.ice;
    const rate = (m > 0.05 ? cfg.accel : cfg.friction) * (1 - ice * 0.9);
    const dvx = tx - p.vx, dvz = tz - p.vz;
    const dl = Math.hypot(dvx, dvz);
    const step = rate * dt;
    if (dl <= step) { p.vx = tx; p.vz = tz; } else { p.vx += (dvx / dl) * step; p.vz += (dvz / dl) * step; }
  } else {
    if (m > 0.05) {
      const dvx = tx - p.vx, dvz = tz - p.vz;
      const dl = Math.hypot(dvx, dvz), step = cfg.airAccel * dt;
      if (dl <= step) { p.vx = tx; p.vz = tz; } else { p.vx += (dvx / dl) * step; p.vz += (dvz / dl) * step; }
    }
    const d = Math.exp(-cfg.airDrag * dt); p.vx *= d; p.vz *= d;
  }

  // jump (buffer + coyote time + variable height)
  if (cfg.jumpButton) {
    if (pressed(cfg.jumpButton) && ctrl > 0) p.jb = cfg.jumpBuffer; else p.jb = Math.max(0, p.jb - dt);
    if (p.gr) p.coy = cfg.coyote; else p.coy = Math.max(0, p.coy - dt);
    if (p.jb > 0 && p.coy > 0) {
      p.vy = cfg.jumpVel * (p.jumpMul || 1); p.gr = 0; p.coy = 0; p.jb = 0; ev.push('jump');
    }
    if (!held(cfg.jumpButton) && p.vy > 0 && !p.gr) p.vy += cfg.gravity * cfg.jumpCut * dt * 0.5;
  }

  // integrate
  p.vy = Math.max(cfg.maxFall, p.vy + cfg.gravity * dt);
  p.x += p.vx * dt; p.z += p.vz * dt;
  const ny = p.y + p.vy * dt;
  const g = world.ground ? world.ground(p.x, p.z, p.y + cfg.stepUp, p) : 0;
  if (g !== null && g !== undefined && ny <= g && p.vy <= 0.01) {
    if (!p.gr) { ev.push('land'); p.landV = p.vy; }
    p.y = g; p.vy = 0; p.gr = 1; p.gy = g;
  } else {
    p.y = ny; p.gr = 0;
    p.gy = g ?? null;
  }
  if (world.collide) world.collide(p, cfg);
  if (world.killY !== undefined && p.y < world.killY) { p.alive = 0; ev.push('fall'); }

  const hs = Math.hypot(p.vx, p.vz);
  p.anim = !p.alive ? 'dead' : p.stun > 0 ? 'stun' : p.dash > 0 ? 'dash' : !p.gr ? (p.vy > 0 ? 'jump' : 'fall') : hs > 0.6 ? 'run' : 'idle';
  return ev;
}

// Pairwise body collisions with bounce; dashing bodies knock others back hard.
// onHit(i, j, strength, attacker) is called for noticeable impacts (attacker = index of the dasher or -1).
export function collidePlayers(ps, cfg = MOVE_DEFAULTS, onHit) {
  const n = ps.length;
  for (let i = 0; i < n; i++) {
    const a = ps[i];
    if (!a || !a.alive) continue;
    for (let j = i + 1; j < n; j++) {
      const b = ps[j];
      if (!b || !b.alive) continue;
      if (Math.abs(a.y - b.y) > cfg.height * 0.85) continue;
      let dx = b.x - a.x, dz = b.z - a.z;
      let d = Math.hypot(dx, dz);
      const minD = cfg.radius * 2;
      if (d >= minD) continue;
      if (d < 1e-5) { dx = 1; dz = 0; d = 1e-5; }
      const nx = dx / d, nz = dz / d;
      const overlap = minD - d;
      a.x -= nx * overlap * 0.5; a.z -= nz * overlap * 0.5;
      b.x += nx * overlap * 0.5; b.z += nz * overlap * 0.5;
      const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (rv >= 0) continue;
      const aDash = a.dash > 0 && !(b.inv > 0), bDash = b.dash > 0 && !(a.inv > 0);
      let strength = -rv;
      if (aDash || bDash) {
        // a dash hit replaces the victim's velocity (no stacking with the elastic bounce)
        if (aDash) { knock(b, nx, nz, cfg.dashKnock, cfg.knockLift, true); a.dash = 0; a.vx *= 0.25; a.vz *= 0.25; }
        if (bDash) { knock(a, -nx, -nz, cfg.dashKnock, cfg.knockLift, true); b.dash = 0; b.vx *= 0.25; b.vz *= 0.25; }
        strength += 10;
      } else {
        const jimp = -(1 + cfg.restitution) * rv * 0.5;
        a.vx -= jimp * nx; a.vz -= jimp * nz;
        b.vx += jimp * nx; b.vz += jimp * nz;
        if (strength > 4) { a.kb = Math.max(a.kb, 0.15); b.kb = Math.max(b.kb, 0.15); }
      }
      if (onHit && strength > 3) onHit(i, j, strength, aDash ? i : bDash ? j : -1);
    }
  }
}

// Knock a mover away along (nx, nz). replace=true sets the horizontal velocity instead of adding to it.
export function knock(p, nx, nz, force, lift = 0, replace = false) {
  if (replace) { p.vx = nx * force + p.vx * 0.15; p.vz = nz * force + p.vz * 0.15; }
  else { p.vx += nx * force; p.vz += nz * force; }
  if (lift > 0) { p.vy = Math.max(p.vy, lift); p.gr = 0; }
  p.dash = 0;
  p.kb = Math.max(p.kb, 0.3 + force * 0.012);
}

// --- bot steering helpers --------------------------------------------------------------------
export function steer(p, tx, tz, slowRadius = 0.6) {
  const dx = tx - p.x, dz = tz - p.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return { x: 0, y: 0 };
  const k = clamp(d / slowRadius, 0, 1) / d;
  return { x: dx * k, y: dz * k };
}

// Simple bot "brain" timing: reaction delays and aim noise scaled by skill (0..1)
export class BotBrain {
  constructor(rand, skill = 0.5) {
    this.r = rand; this.skill = skill; this.t = 0; this.think = 0; this.goal = { x: 0, z: 0 }; this.mem = {};
  }
  tick(dt) { this.t += dt; this.think -= dt; if (this.think <= 0) { this.think = (0.45 - this.skill * 0.3) * (0.6 + this.r() * 0.8); return true; } return false; }
  reaction() { return (0.42 - this.skill * 0.28) * (0.7 + this.r() * 0.6); }
  chance(p) { return this.r() < p; }
}
