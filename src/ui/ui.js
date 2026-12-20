// DOM user interface: screens, focus navigation (keyboard / gamepad), in-game overlays
// (intro card, HUD, countdown, banners, feed, floating texts, name tags, results) and toasts.
// Player names can come from other people (online): always inserted as text, never as HTML.
import * as THREE from 'three';
import { COLORS, MINIGAMES, PLACE_POINTS } from '../config.js';

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const k in props) {
    const v = props[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') { if (typeof v === 'string') el.style.cssText = v; else Object.assign(el.style, v); }
    else if (k === 'vars') { for (const n in v) el.style.setProperty('--' + n, v[n]); }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v; // trusted static markup only
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

export const colorHex = (c) => COLORS.find((x) => x.id === c)?.hex || c || '#ffffff';
export const gameInfo = (id) => MINIGAMES.find((g) => g.id === id);
export const GAME_ICONS = { sumo: '🧊', bodenlos: '🍬', farbschlacht: '🎨', juwelen: '💎', bombe: '💣', laser: '🔦', turmbau: '🧱', schnellzieher: '🤠', kart: '🏎️', lava: '🌋' };
export const MEDALS = ['🥇', '🥈', '🥉', '4.'];
const DEVICE_ICON = (dev, p) => (p?.bot ? '🤖' : p?.remote ? '🌐' : !dev ? '' : dev.startsWith('pad') ? '🎮' : dev.startsWith('touch') ? '👆' : '⌨️');
export { DEVICE_ICON };

export class UI {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('ui');
    this.root.innerHTML = '';
    const layer = (cls) => { const d = h('div', { class: cls }); this.root.appendChild(d); return d; };
    this.screenLayer = layer('layer-screen');
    this.tagLayer = layer('tags');
    this.floatLayer = layer('floats');
    this.hudLayer = layer('layer-hud');
    this.feedEl = layer('feed');
    this.overlayLayer = layer('layer-overlay');
    this.modalLayer = layer('layer-modal');
    this.toastEl = layer('toast-wrap');
    for (const el of [this.screenLayer, this.hudLayer, this.overlayLayer, this.modalLayer]) Object.assign(el.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    this.screen = null;
    this.modal = null;
    this.focused = null;
    this.onIntroTap = null;
    this.floats = [];
    this.tags = [];
    this.fpsOn = false;
    this.fpsEl = null;
    this.fpsT = 0;
    this.hud = new Hud(this);
    // keyboard/gamepad focus ring only while navigating with them
    window.addEventListener('pointerdown', () => document.body.classList.remove('kbnav'), true);
  }

  // ------------------------------------------------------------------ screens
  show(screen) {
    const old = this.screen;
    if (old) {
      old.destroy?.();
      const el = old.el;
      el.classList.add('anim-out');
      setTimeout(() => el.remove(), 230);
    }
    this.screen = screen;
    this.focused = null;
    if (screen) {
      screen.el.classList.add('anim-in');
      this.screenLayer.appendChild(screen.el);
      screen.mounted?.();
      if (document.body.classList.contains('kbnav') || screen.autoFocus) this.focusFirst();
    }
  }

  showModal(modal) {
    this.closeModal();
    this.modal = modal;
    if (modal) {
      this.modalLayer.appendChild(modal.el);
      modal.mounted?.();
      this.focused = null;
      this.focusFirst();
    }
  }

  closeModal() {
    if (!this.modal) return;
    this.modal.destroy?.();
    this.modal.el.remove();
    this.modal = null;
    this.focused = null;
    if (document.body.classList.contains('kbnav')) this.focusFirst();
  }

  layerRoot() { return this.modal ? this.modal.el : this.screen ? this.screen.el : null; }

  focusables() {
    const root = this.layerRoot();
    if (!root) return [];
    return [...root.querySelectorAll('.focusable')].filter((e) => !e.disabled && e.offsetParent !== null && !e.closest('.anim-out'));
  }

  setFocus(el) {
    if (this.focused) this.focused.classList.remove('focus');
    this.focused = el;
    if (el) {
      el.classList.add('focus');
      el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      this.app.audio?.sfx('hover', { vol: 0.35 });
    }
  }

  focusFirst() {
    const els = this.focusables();
    const pref = els.find((e) => e.dataset.autofocus !== undefined) || els[0];
    if (pref) { if (this.focused) this.focused.classList.remove('focus'); this.focused = pref; pref.classList.add('focus'); }
  }

  moveFocus(dir) {
    const els = this.focusables();
    if (!els.length) return;
    const cur = this.focused && els.includes(this.focused) ? this.focused : null;
    if (!cur) { this.setFocus(els[0]); return; }
    if (cur.type === 'range' && (dir === 'left' || dir === 'right')) {
      const step = +(cur.step || 1) * (dir === 'left' ? -1 : 1) * 5;
      cur.value = String(Math.max(+cur.min, Math.min(+cur.max, +cur.value + step)));
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const r0 = cur.getBoundingClientRect();
    const cx = r0.left + r0.width / 2, cy = r0.top + r0.height / 2;
    let best = null, bs = Infinity;
    for (const e of els) {
      if (e === cur) continue;
      const r = e.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const dx = x - cx, dy = y - cy;
      let main, cross;
      if (dir === 'up') { main = -dy; cross = Math.abs(dx); } else if (dir === 'down') { main = dy; cross = Math.abs(dx); }
      else if (dir === 'left') { main = -dx; cross = Math.abs(dy); } else { main = dx; cross = Math.abs(dy); }
      if (main <= 4) continue;
      const score = main + cross * 2.4;
      if (score < bs) { bs = score; best = e; }
    }
    if (best) this.setFocus(best);
  }

  // Menu input from keyboard / gamepads (touch & mouse use normal clicks).
  onMenu(action, dev) {
    const target = this.modal || this.screen;
    if (!target) return;
    if (['up', 'down', 'left', 'right', 'confirm'].includes(action)) document.body.classList.add('kbnav');
    if (target.onMenu && target.onMenu(action, dev)) return;
    if (action === 'up' || action === 'down' || action === 'left' || action === 'right') this.moveFocus(action);
    else if (action === 'confirm') {
      const f = this.focused && this.focusables().includes(this.focused) ? this.focused : null;
      if (f) { f.classList.add('pressed'); setTimeout(() => f.classList.remove('pressed'), 120); f.click(); }
      else this.focusFirst();
    } else if (action === 'back') target.back?.();
    else if (action === 'start') (target.start || target.back)?.call(target);
  }

  // ------------------------------------------------------------------ helpers
  btn(label, onClick, cls = '', props = {}) {
    return h('button', {
      class: 'btn focusable ' + cls, type: 'button', ...props,
      onclick: (e) => { this.app.audio?.unlock?.(); this.app.audio?.sfx('click', { vol: 0.6 }); onClick?.(e); },
    }, label);
  }

  toast(text, ms = 2600) {
    const d = h('div', { class: 'toast', text });
    this.toastEl.appendChild(d);
    setTimeout(() => { d.classList.add('anim-out'); setTimeout(() => d.remove(), 250); }, ms);
  }

  loading(info) {
    this.hideLoading();
    const g = info ? gameInfo(info.id) : null;
    const tips = [
      'Tipp: Mit Rempeln (A) schubst du andere weg – aber pass auf die Kante auf!',
      'Tipp: Auf dem iPad können zwei Leute gleichzeitig spielen – jeder auf seiner Bildschirmhälfte.',
      'Tipp: Xbox-Controller einfach einschalten und A drücken, um beizutreten.',
      'Tipp: Für jeden Sieg gibt es 3 Punkte, für Platz 2 zwei und für Platz 3 einen.',
      'Tipp: Esc oder die Menütaste pausiert das Spiel.',
      'Tipp: In den Einstellungen kannst du die Grafikqualität anpassen.',
    ];
    const el = h('div', { class: 'loading-ov', vars: { gc: g?.color || '#fff' } },
      h('div', {},
        h('div', { class: 'ic', text: g ? GAME_ICONS[g.id] : '🎉' }),
        h('div', { class: 't', text: g ? g.title : 'Lade …' }),
        h('div', { class: 'spin' }),
        h('div', { class: 'tip', text: tips[(Math.random() * tips.length) | 0] })));
    this.loadingEl = el;
    this.modalLayer.appendChild(el);
  }

  hideLoading() {
    if (!this.loadingEl) return;
    const el = this.loadingEl; this.loadingEl = null;
    el.style.transition = 'opacity 0.35s'; el.style.opacity = '0';
    setTimeout(() => el.remove(), 380);
  }

  // ------------------------------------------------------------------ in-game overlays (runner API)
  showIntro(meta, players, hints) {
    this.hideIntro();
    const g = gameInfo(meta.id) || { color: '#ffc83a' };
    const list = h('ul', {}, meta.howto.map((t, i) => h('li', { 'data-n': String(i + 1), text: t })));
    const ctrls = h('div', { class: 'ctrls' });
    this.introRows = {};
    for (const p of players) {
      if (p.bot) continue;
      const hi = hints.find((x) => x.idx === p.idx);
      const row = h('div', { class: 'pl', vars: { pc: colorHex(p.color) } },
        h('span', { class: 'st', text: '…' }),
        h('b', { text: p.name }), ' ', h('span', { style: 'opacity:.75', text: hi?.label || (p.remote ? 'online' : '') }), h('br'),
        hi ? this.controlText(meta, hi.hints) : h('span', { style: 'opacity:.7', text: 'spielt auf einem anderen Gerät' }));
      ctrls.appendChild(row);
      this.introRows[p.idx] = row;
    }
    const anyTouch = hints.some((x) => x.device?.startsWith('touch'));
    const foot = anyTouch ? 'Tippe hier, wenn ihr bereit seid!' : 'Drücke A / Leertaste, wenn du bereit bist!';
    const el = h('div', { class: 'intro', vars: { gc: g.color }, onpointerdown: () => this.onIntroTap?.() },
      h('div', { class: 'gt' }, h('span', { class: 'ic', text: GAME_ICONS[meta.id] || '🎲' }), h('h1', { text: meta.title })),
      list, ctrls, h('div', { class: 'foot', text: foot }));
    this.introEl = el;
    this.overlayLayer.appendChild(el);
  }

  controlText(meta, hi) {
    const c = meta.controls || {};
    const parts = [];
    if (c.move) parts.push(`Bewegen: ${hi.move}`);
    if (c.a) parts.push(`${c.a}: ${hi.a}`);
    if (c.b) parts.push(`${c.b}: ${hi.b}`);
    return h('span', { text: parts.join(' · ') });
  }

  setIntroReady(i, on) {
    const row = this.introRows?.[i];
    if (!row) return;
    row.classList.toggle('ready', !!on);
    row.querySelector('.st').textContent = on ? 'BEREIT ✓' : '…';
  }

  hideIntro() {
    if (!this.introEl) return;
    const el = this.introEl; this.introEl = null;
    el.classList.add('anim-out');
    setTimeout(() => el.remove(), 230);
  }

  countdownText(text, big) {
    this.cdEl?.remove();
    const el = h('div', { class: 'countdown' + (big ? ' go' : ''), text });
    this.cdEl = el;
    this.overlayLayer.appendChild(el);
    setTimeout(() => { if (this.cdEl === el) { el.remove(); this.cdEl = null; } }, 820);
  }

  banner(text, style = '') {
    this.bannerEl?.remove();
    const el = h('div', { class: 'banner ' + style, text });
    this.bannerEl = el;
    this.overlayLayer.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => { el.remove(); if (this.bannerEl === el) this.bannerEl = null; }, 300); }, 2100);
  }

  feed(text, color) {
    const d = h('div', { vars: { pc: colorHex(color) }, text });
    this.feedEl.appendChild(d);
    while (this.feedEl.children.length > 4) this.feedEl.firstChild.remove();
    setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 300); }, 3200);
  }

  floatText(x, y, z, text, color, opts = {}) {
    if (this.floats.length > 24) { const f = this.floats.shift(); f.el.remove(); }
    const el = h('div', { vars: { fc: colorHex(color) }, text });
    if (opts.size) el.style.fontSize = opts.size + 'px';
    this.floatLayer.appendChild(el);
    this.floats.push({ el, x, y, z, t: 0, dur: opts.dur || 1.1, rise: opts.rise ?? 1.4 });
  }

  // name tags above characters: list of { char, text, color, until } (until = seconds to show; Infinity = always)
  setTags(list) {
    for (const t of this.tags) t.el.remove();
    this.tags = list.map((t) => {
      const el = h('div', { vars: { pc: colorHex(t.color) }, text: t.text });
      this.tagLayer.appendChild(el);
      return { ...t, el, t: 0 };
    });
  }

  clearOverlays() {
    this.hideIntro();
    this.cdEl?.remove(); this.cdEl = null;
    this.bannerEl?.remove(); this.bannerEl = null;
    this.feedEl.innerHTML = '';
    for (const f of this.floats) f.el.remove();
    this.floats = [];
    this.setTags([]);
    this.hideResults();
    this.hud.hide();
  }

  showResults(players, places, gains, footText) {
    this.hideResults();
    const order = players.map((p, i) => i).sort((a, b) => places[a] - places[b]);
    const el = h('div', { class: 'results' },
      order.map((i, k) => h('div', { class: 'row' + (places[i] === 1 ? ' first' : ''), vars: { pc: colorHex(players[i].color) }, style: { animationDelay: 0.12 * k + 's' } },
        h('div', { class: 'pl', text: MEDALS[places[i] - 1] || places[i] + '.' }),
        h('div', { class: 'nm' }, h('span', { class: 'swatch', style: { background: colorHex(players[i].color) } }), players[i].name),
        h('div', { class: 'pts', text: gains ? '+' + gains[i] : '' }))),
      footText ? h('div', { class: 'foot', text: footText }) : null);
    this.resultsEl = el;
    this.overlayLayer.appendChild(el);
  }

  hideResults() {
    if (!this.resultsEl) return;
    const el = this.resultsEl; this.resultsEl = null;
    el.classList.add('anim-out');
    setTimeout(() => el.remove(), 230);
  }

  showFps(on) {
    this.fpsOn = on;
    if (on && !this.fpsEl) { this.fpsEl = h('div', { class: 'fps' }); this.root.appendChild(this.fpsEl); }
    if (!on && this.fpsEl) { this.fpsEl.remove(); this.fpsEl = null; }
  }

  // ------------------------------------------------------------------ per frame
  update(dt) {
    const eng = this.app.engine;
    this.screen?.update?.(dt);
    this.modal?.update?.(dt);
    // floating texts
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.t += dt;
      const k = f.t / f.dur;
      const s = eng.toScreen(_v.set(f.x, f.y + f.rise * (1 - (1 - k) * (1 - k)), f.z));
      const sc = k < 0.15 ? 0.5 + (k / 0.15) * 0.7 : k < 0.3 ? 1.2 - ((k - 0.15) / 0.15) * 0.2 : 1;
      f.el.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -50%) scale(${sc})`;
      f.el.style.opacity = String(k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.3));
      if (k >= 1 || !s.visible) { f.el.remove(); this.floats.splice(i, 1); }
    }
    // name tags
    for (const t of this.tags) {
      t.t += dt;
      const c = t.char;
      const vis = c.visible && c.root.parent && t.t < t.until;
      if (!vis) { t.el.style.opacity = '0'; continue; }
      const p = c.root.getWorldPosition(_v);
      p.y += 1.95;
      const s = eng.toScreen(p);
      t.el.style.opacity = s.visible ? (t.t > t.until - 0.5 ? String(Math.max(0, (t.until - t.t) / 0.5)) : '1') : '0';
      t.el.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
    }
    if (this.fpsEl) {
      this.fpsT -= dt;
      if (this.fpsT <= 0) {
        this.fpsT = 0.5;
        const r = eng.renderer;
        this.fpsEl.textContent = `${r.adaptive.fps.toFixed(0)} fps · ${(r.adaptive.scale * 100).toFixed(0)}% · ${r.tier.name}\n${r.bufW}×${r.bufH} · ${r.post.stats?.calls ?? 0} draws`;
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
class Hud {
  constructor(ui) { this.ui = ui; this.el = null; this.cards = []; this.last = {}; }

  show(players, meta) {
    this.hide();
    const mk = (p) => {
      const c = h('div', { class: 'pc', vars: { pc: colorHex(p.color) } }, h('span', { class: 'n', text: p.name }), h('span', { class: 's' }), h('div', { class: 'bar' }, h('i')));
      return c;
    };
    this.cards = players.map(mk);
    const half = Math.ceil(players.length / 2);
    this.timerEl = h('div', { class: 'timer' });
    this.infoEl = h('div', { class: 'info' });
    this.infoEl.style.display = 'none';
    this.el = h('div', { class: 'hud' },
      h('div', { class: 'grp l' }, this.cards.slice(0, half)),
      h('div', { class: 'mid' }, this.timerEl, this.infoEl),
      h('div', { class: 'grp r' }, this.cards.slice(half)));
    this.ui.hudLayer.appendChild(this.el);
    this.last = { scores: [], status: [], timer: null, info: null, bars: [] };
  }

  update(hud) {
    if (!this.el || !hud) return;
    const L = this.last;
    if (hud.timer !== undefined && hud.timer !== null) {
      const sec = Math.max(0, Math.ceil(hud.timer));
      if (sec !== L.timer) {
        L.timer = sec;
        this.timerEl.textContent = sec >= 60 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : String(sec);
        this.timerEl.classList.toggle('low', sec <= 5 && sec > 0);
        if (sec <= 5 && sec > 0 && this.ui.app.runner?.phase === 'play') this.ui.app.audio?.sfx('tick', { vol: 0.5 });
      }
      this.timerEl.style.display = '';
    } else this.timerEl.style.display = 'none';
    const info = hud.info || '';
    if (info !== L.info) { L.info = info; this.infoEl.textContent = info; this.infoEl.style.display = info ? '' : 'none'; }
    for (let i = 0; i < this.cards.length; i++) {
      const c = this.cards[i];
      const sc = hud.scores ? String(hud.scores[i] ?? '') : '';
      if (sc !== L.scores[i]) {
        if (L.scores[i] !== undefined && sc !== '') { c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
        L.scores[i] = sc; c.querySelector('.s').textContent = sc;
      }
      const st = hud.status ? hud.status[i] || '' : '';
      if (st !== L.status[i]) { L.status[i] = st; c.classList.toggle('out', st === 'out'); }
      const b = hud.bars ? hud.bars[i] : null;
      if (b !== L.bars[i]) { L.bars[i] = b; const bar = c.querySelector('.bar'); bar.style.display = b === null || b === undefined ? 'none' : ''; if (b !== null && b !== undefined) bar.firstChild.style.width = Math.round(Math.max(0, Math.min(1, b)) * 100) + '%'; }
    }
  }

  hide() { this.el?.remove(); this.el = null; this.cards = []; }
}

const _v = new THREE.Vector3();
export { PLACE_POINTS };
