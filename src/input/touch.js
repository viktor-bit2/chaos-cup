// On-screen touch controls for iPad / phones: floating joystick + A/B buttons, one or two players
// (screen split in halves). Writes into InputManager pads 'touch0' / 'touch1'.

export class TouchControls {
  constructor(root, input) {
    this.root = root;
    this.input = input;
    this.cfg = { players: 0, move: true, a: 'A', b: null, colors: [] };
    this.zones = [];
    this.pointers = new Map(); // pointerId -> { zone, kind: 'stick'|'a'|'b', ... }
    this.enabled = false;
    this.root.addEventListener('pointerdown', (e) => this.down(e), { passive: false });
    this.root.addEventListener('pointermove', (e) => this.move(e), { passive: false });
    this.root.addEventListener('pointerup', (e) => this.up(e));
    this.root.addEventListener('pointercancel', (e) => this.up(e));
    this.root.addEventListener('lostpointercapture', (e) => this.up(e));
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => this.layout());
  }

  // players: number of touch players on this device (0 hides everything)
  configure({ players = 1, move = true, a = 'A', b = null, colors = [] } = {}) {
    this.cfg = { players, move, a, b, colors };
    this.pointers.clear();
    this.root.innerHTML = '';
    this.zones = [];
    for (let i = 0; i < players; i++) {
      const z = {
        i, stick: { active: false, id: -1, ox: 0, oy: 0, x: 0, y: 0 }, a: false, b: false, aId: -1, bId: -1,
        el: document.createElement('div'),
      };
      z.el.className = 'tz' + (players > 1 ? ' split' : '');
      const color = colors[i] || '#ffffff';
      z.el.style.setProperty('--pc', color);
      z.el.innerHTML = `
        ${move ? `<div class="t-stick"><div class="t-base"></div><div class="t-knob"></div></div><div class="t-stick-hint"></div>` : ''}
        <div class="t-btn t-a"><span>${a || 'A'}</span></div>
        ${b ? `<div class="t-btn t-b"><span>${b}</span></div>` : ''}
        ${players > 1 ? `<div class="t-tag">Spieler ${i + 1}</div>` : ''}`;
      this.root.appendChild(z.el);
      z.stickEl = z.el.querySelector('.t-stick');
      z.knobEl = z.el.querySelector('.t-knob');
      z.hintEl = z.el.querySelector('.t-stick-hint');
      z.aEl = z.el.querySelector('.t-a');
      z.bEl = z.el.querySelector('.t-b');
      this.zones.push(z);
    }
    this.layout();
  }

  setEnabled(on) {
    this.enabled = on && this.cfg.players > 0;
    this.root.classList.toggle('active', this.enabled);
    this.root.style.display = this.enabled ? '' : 'none';
    if (!on) this.releaseAll();
  }

  layout() {
    const W = window.innerWidth, H = window.innerHeight;
    const n = this.zones.length;
    const small = Math.min(W / Math.max(1, n), H) < 520;
    for (const z of this.zones) {
      const x0 = n > 1 ? (z.i * W) / n : 0, w = n > 1 ? W / n : W;
      z.rect = { x0, w, H };
      const aSize = small ? 84 : 100, bSize = small ? 66 : 78;
      const pad = 26;
      z.aR = aSize / 2; z.bR = bSize / 2;
      z.aX = x0 + w - pad - aSize / 2 - (n > 1 ? 8 : 18); z.aY = H - pad - aSize / 2 - 14;
      z.bX = z.aX - aSize * 0.62 - bSize * 0.55; z.bY = z.aY - aSize * 0.72;
      if (!this.cfg.move) { z.aX = x0 + w - pad - aSize / 2 - 30; }
      Object.assign(z.aEl.style, { width: aSize + 'px', height: aSize + 'px', left: z.aX - aSize / 2 + 'px', top: z.aY - aSize / 2 + 'px' });
      if (z.bEl) Object.assign(z.bEl.style, { width: bSize + 'px', height: bSize + 'px', left: z.bX - bSize / 2 + 'px', top: z.bY - bSize / 2 + 'px' });
      z.stickR = small ? 54 : 64;
      z.homeX = x0 + (n > 1 ? 90 : 120); z.homeY = H - (small ? 110 : 130);
      if (z.hintEl) Object.assign(z.hintEl.style, { left: z.homeX - z.stickR + 'px', top: z.homeY - z.stickR + 'px', width: z.stickR * 2 + 'px', height: z.stickR * 2 + 'px' });
      const tag = z.el.querySelector('.t-tag');
      if (tag) Object.assign(tag.style, { left: x0 + 14 + 'px' });
    }
  }

  zoneAt(x) {
    const n = this.zones.length;
    if (!n) return null;
    return this.zones[Math.min(n - 1, Math.floor((x / window.innerWidth) * n))];
  }

  down(e) {
    if (!this.enabled) return;
    e.preventDefault();
    const z = this.zoneAt(e.clientX);
    if (!z) return;
    try { this.root.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const x = e.clientX, y = e.clientY;
    const dA = Math.hypot(x - z.aX, y - z.aY), dB = z.bEl ? Math.hypot(x - z.bX, y - z.bY) : 1e9;
    if (dB < z.bR * 1.35 && dB < dA) { z.b = true; z.bId = e.pointerId; this.pointers.set(e.pointerId, { z, kind: 'b' }); z.bEl.classList.add('on'); return; }
    if (dA < z.aR * 1.45) { z.a = true; z.aId = e.pointerId; this.pointers.set(e.pointerId, { z, kind: 'a' }); z.aEl.classList.add('on'); return; }
    if (this.cfg.move && !z.stick.active && x < z.rect.x0 + z.rect.w * 0.62) {
      const s = z.stick;
      s.active = true; s.id = e.pointerId; s.ox = x; s.oy = y; s.x = 0; s.y = 0;
      this.pointers.set(e.pointerId, { z, kind: 'stick' });
      z.stickEl.classList.add('on');
      z.stickEl.style.left = x + 'px'; z.stickEl.style.top = y + 'px';
      z.knobEl.style.transform = 'translate(-50%,-50%)';
      return;
    }
    // anywhere else: acts as A in one-button games, otherwise as the right-hand button area
    if (!this.cfg.move || x > z.rect.x0 + z.rect.w * 0.5) {
      z.a = true; z.aId = e.pointerId; this.pointers.set(e.pointerId, { z, kind: 'a' }); z.aEl.classList.add('on');
    }
  }

  move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p || p.kind !== 'stick') return;
    e.preventDefault();
    const z = p.z, s = z.stick;
    let dx = e.clientX - s.ox, dy = e.clientY - s.oy;
    const R = z.stickR;
    const d = Math.hypot(dx, dy);
    if (d > R) {
      // drag the base along when the thumb goes far (keeps it responsive)
      const over = d - R;
      s.ox += (dx / d) * over; s.oy += (dy / d) * over;
      dx = e.clientX - s.ox; dy = e.clientY - s.oy;
      z.stickEl.style.left = s.ox + 'px'; z.stickEl.style.top = s.oy + 'px';
    }
    const m = Math.min(1, Math.hypot(dx, dy) / R);
    const dead = 0.12;
    const k = m < dead ? 0 : (m - dead) / (1 - dead) / Math.max(1e-6, Math.hypot(dx, dy) / R);
    s.x = (dx / R) * k; s.y = (dy / R) * k;
    z.knobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  }

  up(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    const z = p.z;
    if (p.kind === 'stick') { z.stick.active = false; z.stick.x = z.stick.y = 0; z.stickEl.classList.remove('on'); }
    else if (p.kind === 'a') { if (z.aId === e.pointerId) { z.a = false; z.aEl.classList.remove('on'); } }
    else if (p.kind === 'b') { if (z.bId === e.pointerId) { z.b = false; z.bEl?.classList.remove('on'); } }
  }

  releaseAll() {
    for (const z of this.zones) { z.a = z.b = false; z.stick.active = false; z.stick.x = z.stick.y = 0; z.aEl?.classList.remove('on'); z.bEl?.classList.remove('on'); z.stickEl?.classList.remove('on'); }
    this.pointers.clear();
  }

  update() {
    for (const z of this.zones) {
      const id = 'touch' + z.i;
      const pad = this.input.pads[id];
      pad.x = z.stick.x; pad.y = z.stick.y;
      this.input.setButtons(id, z.a, z.b, false);
    }
  }
}
