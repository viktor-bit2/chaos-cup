// Input: keyboard (two schemes), gamepads (Xbox/PS via Gamepad API) and touch, unified as virtual pads.
// A virtual pad state is { x, y, a, b, ac, bc } where ac/bc are monotonic press counters
// (robust edge detection across frames, fixed-step sims and the network).
import { TouchControls } from './touch.js';

const KB = {
  kbL: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'], a: ['Space', 'KeyF'], b: ['ShiftLeft', 'KeyG'], start: ['Escape'] },
  kbR: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'], a: ['Slash', 'Enter', 'NumpadEnter', 'Numpad0', 'Minus'], b: ['Period', 'ShiftRight', 'NumpadDecimal', 'Quote'], start: ['Backspace'] },
};
// When only one keyboard player exists, it may use everything.
const KB_SOLO = { up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], a: ['Space', 'KeyF', 'Enter', 'NumpadEnter', 'Slash', 'KeyJ'], b: ['ShiftLeft', 'ShiftRight', 'KeyG', 'KeyK', 'Period'], start: ['Escape'] };

export const DEVICE_LABEL = {
  kbL: 'Tastatur links', kbR: 'Tastatur rechts', touch0: 'Touch', touch1: 'Touch rechts',
  pad0: 'Controller 1', pad1: 'Controller 2', pad2: 'Controller 3', pad3: 'Controller 4',
};

export function deviceHints(dev, solo) {
  if (dev === 'kbL') return solo ? { move: 'WASD / Pfeile', a: 'Leertaste', b: 'Shift' } : { move: 'W A S D', a: 'Leertaste', b: 'Shift links' };
  if (dev === 'kbR') return { move: 'Pfeiltasten', a: '- (Minus) / Enter', b: '. (Punkt)' };
  if (dev?.startsWith('pad')) return { move: 'Stick / Steuerkreuz', a: 'A', b: 'B' };
  return { move: 'Joystick', a: 'A', b: 'B' };
}

function makePad() { return { x: 0, y: 0, a: false, b: false, ac: 0, bc: 0, start: false, sc: 0 }; }

export class InputManager {
  constructor(touchRoot) {
    this.keys = new Set();
    this.pads = { kbL: makePad(), kbR: makePad(), pad0: makePad(), pad1: makePad(), pad2: makePad(), pad3: makePad(), touch0: makePad(), touch1: makePad() };
    this.prev = {};
    for (const k in this.pads) this.prev[k] = { a: false, b: false, start: false, up: false, down: false, left: false, right: false };
    this.kbRActive = false;      // true when a second keyboard player has joined
    this.menuListeners = new Set();
    this.anyListeners = new Set();
    this.gamepadsSeen = new Set();
    this.lastDevice = 'kbL';
    this.touch = new TouchControls(touchRoot, this);
    this.navRepeat = {};

    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Tab', 'Quote'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.lastKey = e.code;
      this.lastDevice = KB.kbR.a.includes(e.code) || KB.kbR.up.includes(e.code) || KB.kbR.down.includes(e.code) || KB.kbR.left.includes(e.code) || KB.kbR.right.includes(e.code) ? (this.kbRActive ? 'kbR' : 'kbL') : 'kbL';
      this.handleKeyNav(e.code);
    }, { passive: false });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('gamepadconnected', (e) => { this.gamepadsSeen.add(e.gamepad.index); this.emitAny('gamepad', 'pad' + e.gamepad.index); });
  }

  onMenu(fn) { this.menuListeners.add(fn); return () => this.menuListeners.delete(fn); }
  onAny(fn) { this.anyListeners.add(fn); return () => this.anyListeners.delete(fn); }
  emitMenu(action, dev) { for (const f of [...this.menuListeners]) f(action, dev); }
  emitAny(kind, dev) { for (const f of [...this.anyListeners]) f(kind, dev); }

  handleKeyNav(code) {
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', Enter: 'confirm', NumpadEnter: 'confirm', Space: 'confirm', Escape: 'back', Backspace: 'back' };
    const act = map[code];
    const dev = KB.kbL.up.concat(KB.kbL.down, KB.kbL.left, KB.kbL.right, KB.kbL.a, KB.kbL.b).includes(code) ? 'kbL'
      : KB.kbR.up.concat(KB.kbR.down, KB.kbR.left, KB.kbR.right, KB.kbR.a, KB.kbR.b).includes(code) ? 'kbR' : 'kbL';
    if (act) this.emitMenu(act, dev);
    // join / press detection for lobby
    if (KB.kbL.a.includes(code)) this.emitAny('a', 'kbL');
    else if (KB.kbR.a.includes(code)) this.emitAny('a', 'kbR');
    if (KB.kbL.b.includes(code)) this.emitAny('b', 'kbL');
    else if (KB.kbR.b.includes(code)) this.emitAny('b', 'kbR');
  }

  anyKey(list) { for (const k of list) if (this.keys.has(k)) return true; return false; }

  // Call once per rendered frame.
  update(dt) {
    // keyboards
    const solo = !this.kbRActive;
    this.fillKeyboard('kbL', solo ? KB_SOLO : KB.kbL);
    if (!solo) this.fillKeyboard('kbR', KB.kbR);
    else { const p = this.pads.kbR; p.x = p.y = 0; p.a = p.b = false; }
    // gamepads
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    for (let i = 0; i < 4; i++) {
      const gp = gps[i];
      const pad = this.pads['pad' + i];
      if (!gp || !gp.connected) { pad.x = pad.y = 0; pad.a = pad.b = false; continue; }
      let x = gp.axes[0] || 0, y = gp.axes[1] || 0;
      const m = Math.hypot(x, y);
      if (m < 0.22) { x = 0; y = 0; } else { const k = Math.min(1, (m - 0.22) / 0.7) / m; x *= k; y *= k; }
      const btn = (n) => !!(gp.buttons[n] && (gp.buttons[n].pressed || gp.buttons[n].value > 0.5));
      if (btn(14)) x = -1; if (btn(15)) x = 1; if (btn(12)) y = -1; if (btn(13)) y = 1;
      pad.x = x; pad.y = y;
      this.setButtons('pad' + i, btn(0) || btn(3), btn(1) || btn(2), btn(9) || btn(8));
      // menu nav from gamepad (with repeat)
      const pv = this.prev['pad' + i];
      const dirs = { up: y < -0.6, down: y > 0.6, left: x < -0.6, right: x > 0.6 };
      for (const d in dirs) {
        const key = 'pad' + i + d;
        if (dirs[d] && !pv[d]) { this.emitMenu(d, 'pad' + i); this.navRepeat[key] = 0.42; }
        else if (dirs[d]) { this.navRepeat[key] -= dt; if (this.navRepeat[key] <= 0) { this.emitMenu(d, 'pad' + i); this.navRepeat[key] = 0.12; } }
        pv[d] = dirs[d];
      }
    }
    this.touch.update(dt);
  }

  fillKeyboard(id, map) {
    const p = this.pads[id];
    let x = (this.anyKey(map.right) ? 1 : 0) - (this.anyKey(map.left) ? 1 : 0);
    let y = (this.anyKey(map.down) ? 1 : 0) - (this.anyKey(map.up) ? 1 : 0);
    if (x && y) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
    p.x = x; p.y = y;
    this.setButtons(id, this.anyKey(map.a), this.anyKey(map.b), this.anyKey(map.start));
  }

  // Used by keyboard/gamepad/touch: updates held state + press counters, fires menu events for pads.
  setButtons(id, a, b, start) {
    const p = this.pads[id], pv = this.prev[id];
    if (a && !pv.a) { p.ac++; if (id.startsWith('pad') || id.startsWith('touch')) { this.emitAny('a', id); if (id.startsWith('pad')) this.emitMenu('confirm', id); } this.lastDevice = id; }
    if (b && !pv.b) { p.bc++; if (id.startsWith('pad') || id.startsWith('touch')) { this.emitAny('b', id); if (id.startsWith('pad')) this.emitMenu('back', id); } }
    if (start && !pv.start) { p.sc++; if (id.startsWith('pad')) this.emitMenu('start', id); }
    p.a = a; p.b = b; p.start = start;
    pv.a = a; pv.b = b; pv.start = start;
  }

  pad(id) { return this.pads[id] || makePad(); }

  connectedGamepads() {
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    const out = [];
    for (let i = 0; i < 4; i++) if (gps[i] && gps[i].connected) out.push('pad' + i);
    return out;
  }

  rumble(dev, strength = 0.6, ms = 120) {
    if (!dev?.startsWith('pad') || this.rumbleEnabled === false) return;
    const gp = (navigator.getGamepads ? navigator.getGamepads() : [])[+dev.slice(3)];
    try { gp?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength * 0.6 }); } catch (e) { /* ignore */ }
  }
}

// Converts device press counters into per-tick edge flags for the simulation.
export class EdgeTracker {
  constructor() { this.last = new Map(); }
  read(key, pad) {
    let l = this.last.get(key);
    if (!l) { l = { ac: pad.ac, bc: pad.bc }; this.last.set(key, l); }
    const out = { x: pad.x, y: pad.y, a: pad.a, b: pad.b, aP: pad.ac !== l.ac, bP: pad.bc !== l.bc };
    l.ac = pad.ac; l.bc = pad.bc;
    return out;
  }
  reset() { this.last.clear(); }
}
