// Quality tiers + device detection + adaptive resolution controller.
// The game renders into an offscreen HDR target whose size = canvas CSS size * dpr * scale.
// The adaptive controller nudges `scale` to keep the frame time under budget.

export const TIERS = {
  ultra: { name: 'Ultra', maxDpr: 2.0, minScale: 0.7, msaa: 4, shadow: 2048, shadowRadius: 3, bloom: true, ao: true, particles: 1.0, segments: 1.0, water: 2 },
  high: { name: 'Hoch', maxDpr: 1.6, minScale: 0.65, msaa: 4, shadow: 2048, shadowRadius: 2.5, bloom: true, ao: true, particles: 0.85, segments: 0.85, water: 2 },
  medium: { name: 'Mittel', maxDpr: 1.25, minScale: 0.6, msaa: 2, shadow: 1024, shadowRadius: 2, bloom: true, ao: false, particles: 0.6, segments: 0.7, water: 1 },
  low: { name: 'Niedrig', maxDpr: 1.0, minScale: 0.55, msaa: 0, shadow: 1024, shadowRadius: 1.5, bloom: false, ao: false, particles: 0.4, segments: 0.55, water: 1 },
};
export const TIER_ORDER = ['low', 'medium', 'high', 'ultra'];

export function detectDevice() {
  const ua = navigator.userAgent || '';
  const touch = (navigator.maxTouchPoints || 0) > 1;
  const isIPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch);
  const isIPhone = /iPhone|iPod/.test(ua);
  const isAndroid = /Android/.test(ua);
  const isMac = /Macintosh/.test(ua) && !touch;
  const mobile = isIPad || isIPhone || isAndroid;
  return { isIPad, isIPhone, isAndroid, isMac, mobile, touch: touch || 'ontouchstart' in window };
}

export function defaultTier(device) {
  if (device.isIPhone || device.isAndroid) return 'medium';
  if (device.isIPad) return 'high';
  return 'ultra';
}

// Adaptive resolution: watches smoothed frame time; lowers/raises render scale with hysteresis.
export class AdaptiveResolution {
  constructor() {
    this.scale = 1;
    this.minScale = 0.6;
    this.maxScale = 1;
    this.target = 1000 / 60;
    this.avg = this.target;
    this.cooldown = 1.5;
    this.enabled = true;
    this.samples = 0;
    this.ceiling = 1;      // temporary upper bound after a downscale (prevents oscillation)
    this.ceilingTimer = 0;
    this.fps = 60;
  }
  reset(minScale, maxScale = 1) {
    this.minScale = minScale; this.maxScale = maxScale;
    this.scale = Math.min(this.scale, maxScale);
    this.avg = this.target; this.cooldown = 1.5; this.samples = 0;
    this.ceiling = maxScale; this.ceilingTimer = 0;
  }
  // dtMs: real frame delta in ms. Returns true when scale changed.
  update(dtMs) {
    if (dtMs > 250) return false; // tab switch / hitch: ignore
    this.fps += (1000 / Math.max(1, dtMs) - this.fps) * 0.05;
    if (!this.enabled) return false;
    this.samples++;
    this.avg += (dtMs - this.avg) * 0.05;
    this.cooldown -= dtMs / 1000;
    if (this.ceilingTimer > 0) { this.ceilingTimer -= dtMs / 1000; if (this.ceilingTimer <= 0) this.ceiling = this.maxScale; }
    if (this.cooldown > 0 || this.samples < 30) return false;
    // vsync quantizes at 16.7/33.3ms: anything clearly above the 60fps budget means we miss frames.
    if (this.avg > this.target * 1.18 && this.scale > this.minScale) {
      const prev = this.scale;
      this.scale = Math.max(this.minScale, this.scale - (this.avg > this.target * 1.6 ? 0.15 : 0.08));
      this.ceiling = Math.max(this.scale, prev - 0.03); this.ceilingTimer = 25;
      this.cooldown = 1.2; this.avg = this.target;
      return true;
    }
    const cap = Math.min(this.maxScale, this.ceiling);
    if (this.avg < this.target * 1.04 && this.scale < cap) {
      this.scale = Math.min(cap, this.scale + 0.05);
      this.cooldown = 3.0;
      return true;
    }
    return false;
  }
}
