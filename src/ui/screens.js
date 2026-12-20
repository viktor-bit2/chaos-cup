// All menu screens and modals. Each factory returns { el, onMenu?, back?, start?, update?, destroy?, mounted?, autoFocus? }.
// Player names may come from other devices: they are only ever inserted via textContent (h(..., { text })).
import { COLORS, HATS, FACES, BOT_LEVELS, ROUND_OPTIONS } from '../config.js';
import { TIERS } from '../engine/quality.js';
import { h, colorHex, gameInfo, GAME_ICONS, MEDALS } from './ui.js';
import { cleanCode } from '../net/online.js';

// ------------------------------------------------------------------ small building blocks
export function seg(app, options, value, onChange) {
  const wrap = h('div', { class: 'seg' });
  const btns = options.map((o) => {
    const b = app.ui.btn(o.label, () => { btns.forEach((x) => x.classList.toggle('on', x === b)); onChange(o.value); });
    if (o.value === value) b.classList.add('on');
    return b;
  });
  wrap.append(...btns);
  return wrap;
}

export const optRow = (label, control) => h('div', { class: 'opt-row' }, h('label', { text: label }), control);

const canFullscreen = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
function toggleFullscreen() {
  const d = document;
  try {
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen)?.call(d);
    else { const e = d.documentElement; const p = (e.requestFullscreen || e.webkitRequestFullscreen)?.call(e); p?.catch?.(() => {}); }
  } catch (e) { /* not allowed (e.g. embedded frame) */ }
}

export const DEV_SHORT = (dev, solo) => dev === 'kbL' ? (solo ? '⌨️ Tastatur' : '⌨️ WASD') : dev === 'kbR' ? '⌨️ Pfeile' : dev?.startsWith('pad') ? `🎮 ${+dev.slice(3) + 1}` : dev === 'touch0' ? '👆 Touch' : dev === 'touch1' ? '👆 Touch 2' : dev === 'remote' ? '🌐 Online' : '';
const READY_KEY = (dev) => dev === 'kbL' ? 'Leertaste' : dev === 'kbR' ? 'Enter' : dev?.startsWith('pad') ? 'A' : 'Tippen';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ title
export function titleScreen(app) {
  const ui = app.ui;
  const touch = app.device.touch;
  const el = h('div', { class: 'scr' },
    h('div', { class: 'title-wrap' },
      h('div', { class: 'logo' }, h('span', { class: 'l1', text: 'CHAOS' }), h('span', { class: 'l2', text: 'CUP' })),
      h('div', { class: 'menu-col stagger' },
        ui.btn('🎮  Spielen', () => app.goLobby(ui.menuDev || (touch ? 'touch' : 'kbL')), 'big', { 'data-autofocus': '' }),
        app.net ? ui.btn('🌐  Online spielen', () => app.goOnline(), 'cyan') : null,
        ui.btn('⚙️  Einstellungen', () => app.openSettings(), 'ghost'))),
    canFullscreen() ? ui.btn('⛶', () => toggleFullscreen(), 'ghost corner-btn right', { 'aria-label': 'Vollbild' }) : null,
    h('div', { class: 'footer-hint', text: touch ? 'Bis zu 4 Spieler · Touch, Tastatur oder Controller' : 'Leertaste / Enter / Controller-A zum Starten · bis zu 4 Spieler' }));
  return { el, autoFocus: true };
}

// ------------------------------------------------------------------ lobby (join + customise)
export function lobbyScreen(app) {
  const ui = app.ui;
  const touch = app.device.touch;
  const slotsEl = h('div', { class: 'slots' });
  const contBtn = ui.btn('Weiter ▶\uFE0E', () => app.lobbyContinue(), 'big');
  const touchBtn = touch ? ui.btn('👆 Spieler hinzufügen', () => app.joinTouch(), 'cyan') : null;
  const sub = h('div', { class: 'sub' });
  const el = h('div', { class: 'scr' },
    h('div', { class: 'lobby-top' }, app.net?.isHost ? codeBanner(app) : null, h('div', { class: 'panel-title', text: 'Wer spielt mit?' }), sub),
    slotsEl,
    h('div', { class: 'lobby-bar' }, ui.btn(app.net?.isHost ? '◀\uFE0E Raum schließen' : '◀\uFE0E Zurück', () => app.goTitle(), 'ghost'), touchBtn, contBtn));

  function render() {
    const solo = !app.input.kbRActive;
    const n = app.slots.length;
    const allReady = n > 0 && app.slots.every((p) => p.ready);
    sub.textContent = allReady ? 'Alle bereit – los geht\'s!'
      : app.net?.isHost ? (touch ? 'Online-Spieler treten mit dem Code bei · hier am iPad: auf ein freies Feld tippen' : 'Online-Spieler treten mit dem Code bei · hier: A, Leertaste oder Enter')
      : touch ? 'Tippt auf ein freies Feld (bis zu 2 Spieler pro iPad) · Controller: A drücken'
        : 'Controller: A · Tastatur: Leertaste (WASD) oder Enter (Pfeiltasten) · mit B / Shift wieder austreten';
    contBtn.disabled = n === 0;
    if (touchBtn) touchBtn.disabled = n >= 4 || app.slots.filter((p) => p.device?.startsWith('touch')).length >= 2;
    const cards = [];
    for (let i = 0; i < 4; i++) {
      const p = app.slots[i];
      if (!p) {
        cards.push(h('div', { class: 'slot empty', onclick: () => app.joinByClick() },
          h('div', { class: 'big', text: '＋' }),
          h('div', { class: 'hint', text: touch ? 'Tippen zum Mitspielen' : 'A / Leertaste / Enter' })));
        continue;
      }
      if (p.remote) { cards.push(remoteCard(p, false)); continue; }
      const isTouch = p.device?.startsWith('touch');
      const col = COLORS.find((c) => c.id === p.color) || COLORS[0];
      const vals = { color: col.name, hat: HATS.find((x) => x.id === p.hat)?.name || '', face: FACES.find((x) => x.id === p.face)?.name || '' };
      const row = (k, key, label) => h('div', { class: 'opt' + (!isTouch && p.cursor === k && !p.ready ? ' sel' : '') },
        h('button', { class: 'arr', type: 'button', text: '◀\uFE0E', onclick: (e) => { e.stopPropagation(); app.cycle(i, key, -1); } }),
        h('div', { class: 'v' }, vals[key], h('small', { text: label })),
        h('button', { class: 'arr', type: 'button', text: '▶\uFE0E', onclick: (e) => { e.stopPropagation(); app.cycle(i, key, 1); } }));
      cards.push(h('div', { class: 'slot joined' + (p.ready ? ' ready' : ''), vars: { pc: col.hex } },
        h('div', { class: 'head' },
          h('span', { class: 'name', text: p.name, title: 'Namen ändern', onclick: () => app.renamePlayer(i) }),
          h('span', { class: 'dev', text: DEV_SHORT(p.device, solo) }),
          h('button', { class: 'x', type: 'button', text: '✕', 'aria-label': 'Entfernen', onclick: () => app.leave(i) })),
        row(0, 'color', 'Farbe'), row(1, 'hat', 'Hut'), row(2, 'face', 'Gesicht'),
        h('div', { class: 'rdy', text: p.ready ? '✔ Bereit!' : `Bereit? (${READY_KEY(p.device)})`, onclick: () => app.toggleReady(i) })));
    }
    slotsEl.replaceChildren(...cards);
  }
  render();
  return { el, render, onMenu: (a, d) => app.lobbyMenu(a, d), back: () => app.goTitle() };
}

// ------------------------------------------------------------------ party setup
export function setupScreen(app) {
  const ui = app.ui;
  const s = app.settings.data.setup;
  const save = () => app.settings.save();
  const humans = app.slots.length;
  const totals = [2, 3, 4].filter((n) => n >= Math.max(2, humans));
  if (!totals.includes(s.total)) s.total = totals[totals.length - 1];
  const avail = app.available;
  let chosen = new Set((s.games && s.games.length ? s.games : avail).filter((g) => avail.includes(g)));
  if (!chosen.size) chosen = new Set(avail);

  const roundsRow = optRow('Runden', seg(app, ROUND_OPTIONS.map((r) => ({ label: String(r), value: r })), s.rounds, (v) => { s.rounds = v; save(); }));
  const botRow = optRow('Bot-Stärke', seg(app, BOT_LEVELS.map((b) => ({ label: b.name, value: b.id })), s.bot, (v) => { s.bot = v; save(); }));
  const totalNote = h('span', { class: 'muted', style: 'font-size:15px' });
  const updTotal = () => {
    const bots = s.total - humans;
    totalNote.textContent = bots > 0 ? `${plural(humans, 'Mensch', 'Menschen')} + ${plural(bots, 'Bot', 'Bots')}` : 'ohne Bots';
    botRow.style.display = bots > 0 ? '' : 'none';
  };
  const totalRow = optRow('Spieler', h('div', { style: 'display:flex;gap:12px;align-items:center;flex-wrap:wrap' },
    seg(app, totals.map((n) => ({ label: String(n), value: n })), s.total, (v) => { s.total = v; updTotal(); save(); }), totalNote));
  const modeRow = optRow('Modus', seg(app, [{ label: '🏆 Turnier', value: 'cup' }, { label: '🎯 Freie Wahl', value: 'free' }], s.mode, (v) => {
    s.mode = v; roundsRow.style.display = v === 'cup' ? '' : 'none'; save();
  }));
  roundsRow.style.display = s.mode === 'cup' ? '' : 'none';
  updTotal();

  const cards = avail.map((id) => {
    const g = gameInfo(id);
    const c = h('button', {
      class: 'gcard focusable' + (chosen.has(id) ? '' : ' off'), type: 'button', vars: { gc: g.color },
      onclick: () => {
        if (chosen.has(id)) { if (chosen.size <= 1) { ui.toast('Mindestens ein Spiel muss an sein'); return; } chosen.delete(id); } else chosen.add(id);
        c.classList.toggle('off', !chosen.has(id));
        app.audio.sfx(chosen.has(id) ? 'pop' : 'back', { vol: 0.5 });
        s.games = [...chosen]; save();
      },
    }, h('div', { class: 'ic', text: GAME_ICONS[id] }), h('div', { class: 'nm', text: g.title }), h('div', { class: 'ds', text: g.short }));
    return c;
  });
  const go = () => { s.games = [...chosen]; save(); app.startParty(); };
  const soon = avail.length < 10 ? h('div', { class: 'sub', style: 'margin-top:8px;font-size:14px', text: `${avail.length} von 10 Spielen sind in dieser Version schon dabei – weitere folgen.` }) : null;
  const el = h('div', { class: 'scr' },
    h('div', { class: 'panel wide stagger' },
      h('div', { class: 'panel-title', text: 'Party einstellen' }),
      modeRow, roundsRow, totalRow, botRow,
      h('h3', { style: 'margin:14px 0 8px', text: 'Spiele' }),
      h('div', { class: 'games' }, cards), soon,
      h('div', { style: 'display:flex;justify-content:center;gap:12px;margin-top:18px;flex-wrap:wrap' },
        ui.btn('◀\uFE0E Zurück', () => app.goLobby(), 'ghost'),
        ui.btn('Los geht\'s! ▶\uFE0E', go, 'big pink', { 'data-autofocus': '' }))));
  return { el, autoFocus: true, back: () => app.goLobby(), start: go };
}

// ------------------------------------------------------------------ game roulette
export function rouletteScreen(app, id, roundText) {
  const pool = app.party?.games?.length > 1 ? app.party.games : app.available.length > 1 ? app.available : [id];
  const items = [];
  let prev = null;
  for (let k = 0; k < 24; k++) {
    let g = pool[(Math.random() * pool.length) | 0];
    if (pool.length > 1) while (g === prev || (k === 23 && g === id)) g = pool[(Math.random() * pool.length) | 0];
    items.push(g); prev = g;
  }
  items.push(id);
  const strip = h('div', { class: 'strip' }, items.map((g) => h('div', { class: 'item' }, h('span', { class: 'ic', text: GAME_ICONS[g] }), h('span', { text: gameInfo(g)?.title || g }))));
  const pick = h('div', { class: 'pick', text: 'Das nächste Spiel ist …' });
  const el = h('div', { class: 'scr roul' }, h('div', { class: 'roulette' }, h('div', { class: 'round', text: roundText }), h('div', { class: 'reel' }, strip), pick));
  const T = app.fast ? 0.6 : 3.1;
  let t = 0, last = -1, done = false, H = 0;
  return {
    el,
    update(dt) {
      if (done) return;
      if (!H) H = strip.firstChild?.getBoundingClientRect().height || 170;
      t += dt;
      const k = Math.min(1, t / T);
      const e = 1 - Math.pow(1 - k, 3.4);
      const pos = e * (items.length - 1);
      strip.style.transform = `translate3d(0, ${(-pos * H).toFixed(1)}px, 0)`;
      const idx = Math.round(pos);
      if (idx !== last) { last = idx; app.audio.sfx('tick', { vol: 0.55, pitch: 0.85 + k * 0.4 }); }
      if (k >= 1) {
        done = true;
        pick.textContent = gameInfo(id)?.short || '';
        pick.style.color = '#fff';
        app.audio.sfx('pop'); app.audio.sfx('cheer', { vol: 0.35 });
        app.onRouletteDone(id);
      }
    },
    onMenu: () => true,
  };
}

// ------------------------------------------------------------------ standings after each game
export function standingsScreen(app, gains) {
  const ui = app.ui, party = app.party;
  const st = party.standings();
  const max = Math.max(1, ...st.map((s) => s.points));
  const over = party.over;
  const rows = st.map((s) => {
    const p = party.players[s.i];
    const g = gains?.[s.i] || 0;
    const bar = h('div', { class: 'bar', style: { width: `${((s.points - g) / max) * 100}%` } });
    const pt = h('div', { class: 'pt', text: String(s.points - g) });
    const row = h('div', { class: 'row', vars: { pc: colorHex(p.color) } },
      bar, h('div', { class: 'rk', text: s.rank <= 3 ? MEDALS[s.rank - 1] : s.rank + '.' }),
      h('div', { class: 'nm' }, h('span', { class: 'swatch', style: { background: colorHex(p.color) } }), p.name),
      pt, g > 0 ? h('div', { class: 'gain', text: '+' + g }) : null);
    return { row, bar, pt, s };
  });
  const title = over ? 'Endstand' : 'Zwischenstand';
  const subText = party.mode === 'cup' ? `Runde ${party.round} von ${party.rounds}` : `${party.round} ${party.round === 1 ? 'Spiel' : 'Spiele'} gespielt`;
  const next = () => app.nextRound();
  const client = !!app.net?.isClient;
  const buttons = client ? [h('div', { class: 'sub', text: '⏳ Der Host geht gleich weiter …' })] : party.mode === 'cup'
    ? [ui.btn(over ? '🏆 Zur Siegerehrung' : 'Weiter ▶\uFE0E', next, 'big', { 'data-autofocus': '' })]
    : [ui.btn('Nächstes Spiel ▶\uFE0E', next, 'big', { 'data-autofocus': '' }), ui.btn('🏁 Beenden', () => app.goPodium(), 'ghost')];
  const panel = h('div', { class: 'standings panel' },
    h('div', { class: 'panel-title', style: 'font-size:clamp(24px,3.6vw,36px);margin:0', text: title }),
    h('div', { class: 'sub', style: 'margin-bottom:6px', text: subText }),
    rows.map((r) => r.row),
    h('div', { style: 'display:flex;justify-content:center;gap:10px;margin-top:14px;flex-wrap:wrap' }, buttons));
  const el = h('div', { class: 'scr' }, panel);
  let t = 0, grown = false, auto = party.mode === 'cup' && !client ? (app.fast ? 1.2 : 12) : Infinity;
  return {
    el, autoFocus: true, start: client ? null : next,
    update(dt) {
      t += dt;
      if (!grown && t > 0.55) {
        grown = true;
        for (const r of rows) { r.bar.style.width = `${(r.s.points / max) * 100}%`; r.pt.textContent = String(r.s.points); }
        if (gains?.some((g) => g > 0)) app.audio.sfx('point', { vol: 0.7 });
      }
      if (t > auto) { auto = Infinity; next(); }
    },
  };
}

// ------------------------------------------------------------------ free mode: pick the next game
export function pickScreen(app) {
  const ui = app.ui, party = app.party;
  const cards = party.games.map((id) => {
    const g = gameInfo(id);
    const n = party.played(id);
    return h('button', { class: 'gcard focusable' + (n ? ' played' : ''), type: 'button', vars: { gc: g.color }, onclick: () => app.playGame(id) },
      h('div', { class: 'ic', text: GAME_ICONS[id] }), h('div', { class: 'nm', text: g.title }), h('div', { class: 'ds', text: n ? `${n}× gespielt` : g.short }));
  });
  const el = h('div', { class: 'scr' },
    h('div', { class: 'panel wide stagger' },
      h('div', { class: 'panel-title', text: party.round ? `Spiel ${party.round + 1}: Was spielen wir?` : 'Was spielen wir zuerst?' }),
      h('div', { class: 'games' }, cards),
      h('div', { style: 'display:flex;justify-content:center;gap:12px;margin-top:18px;flex-wrap:wrap' },
        ui.btn('🎲 Zufall', () => app.goRoulette(party.nextGame()), 'cyan', { 'data-autofocus': '' }),
        party.round > 0 ? ui.btn('🏁 Party beenden', () => app.goPodium(), 'ghost') : ui.btn('◀\uFE0E Zurück', () => app.goSetup(), 'ghost'))));
  return { el, autoFocus: true, back: () => (party.round > 0 ? null : app.goSetup()) };
}

// ------------------------------------------------------------------ podium / ceremony
export function podiumScreen(app) {
  const ui = app.ui, party = app.party;
  const st = party.standings();
  const winners = st.filter((s) => s.rank === 1).map((s) => party.players[s.i]);
  const champ = h('div', { class: 'champ', style: 'visibility:hidden' });
  champ.append('🏆 ', winners.map((p) => p.name).join(' & '));
  const sub2 = h('div', { class: 'sub2', style: 'visibility:hidden', text: winners.length > 1 ? 'teilen sich den Chaos Cup!' : 'gewinnt den Chaos Cup!' });
  const table = h('div', { style: 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-bottom:10px' },
    st.map((s) => { const p = party.players[s.i]; return h('div', { style: `background:rgba(23,16,64,.8);border-radius:14px;padding:5px 12px;font-weight:700;box-shadow:inset 0 0 0 3px ${colorHex(p.color)}` }, `${s.rank}. `, h('span', { text: p.name }), ` · ${s.points} P`); }));
  const bar = h('div', { class: 'lobby-bar', style: 'flex-direction:column;align-items:center;visibility:hidden' },
    table,
    h('div', { style: 'display:flex;gap:12px;justify-content:center;flex-wrap:wrap' },
      app.net?.isClient ? null : ui.btn('🔁 Nochmal', () => app.startParty({ again: true }), 'big', { 'data-autofocus': '' }),
      ui.btn(app.net?.isClient ? '🏠 Party verlassen' : '🏠 Hauptmenü', () => app.goTitle(), app.net?.isClient ? 'big' : 'ghost')));
  const el = h('div', { class: 'scr' }, h('div', { class: 'podium-ui' }, champ, sub2), bar);
  let t = 0, shown = 0;
  return {
    el,
    update(dt) {
      t += dt;
      if (shown === 0 && t > (app.fast ? 0.2 : 1.7)) { shown = 1; champ.style.visibility = ''; sub2.style.visibility = ''; }
      if (shown === 1 && t > (app.fast ? 0.4 : 3.2)) { shown = 2; bar.style.visibility = ''; bar.classList.add('anim-in'); ui.focusFirst(); }
    },
    onMenu: (a) => shown < 2 || undefined,
    back: () => app.goTitle(),
  };
}

// ------------------------------------------------------------------ online
const lookName = (list, id) => list.find((x) => x.id === id)?.name || '';

export function codeBanner(app) {
  const code = app.net?.code || '';
  return h('div', { class: 'code-banner' }, h('span', { text: '🌐 Raum-Code' }), h('b', { text: code }));
}

// read-only card of a player on another device (host lobby and client lobby)
function remoteCard(p, isHostPlayer) {
  const col = COLORS.find((c) => c.id === p.color) || COLORS[0];
  return h('div', { class: 'slot joined remote' + (p.ready ? ' ready' : ''), vars: { pc: col.hex } },
    h('div', { class: 'head' }, h('span', { class: 'name', text: p.name }), h('span', { class: 'dev', text: isHostPlayer ? '👑 Host' : '🌐 Online' })),
    h('div', { class: 'look' },
      h('div', { text: col.name }), h('div', { text: lookName(HATS, p.hat) }), h('div', { text: lookName(FACES, p.face) })),
    h('div', { class: 'rdy', text: p.ready ? '✔ Bereit!' : '… wählt noch' }));
}

export function onlineScreen(app) {
  const ui = app.ui;
  const prof = app.settings.data.profiles[0];
  const nameEl = h('b', { text: prof.name });
  const input = h('input', { type: 'text', class: 'code-input', maxlength: '4', placeholder: 'CODE', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Raum-Code' });
  const joinBtn = ui.btn('Beitreten ▶\uFE0E', () => { if (input.value.length === 4) app.netJoin(input.value); }, 'big');
  joinBtn.disabled = true;
  input.addEventListener('input', () => { const v = cleanCode(input.value); if (v !== input.value) input.value = v; joinBtn.disabled = v.length !== 4; });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (input.value.length === 4) app.netJoin(input.value); } else if (e.key === 'Escape') { e.preventDefault(); input.blur(); }
  });
  const rename = () => ui.showModal(nameModal(app, prof.name, (v) => { prof.name = v; app.settings.save(); nameEl.textContent = v; }));
  const note = app.net?.kind === 'claude'
    ? 'Mitspielen kann, wer dieses Artifact gerade geöffnet hat (z. B. du auf iPad und MacBook oder Freunde, mit denen du es teilst).'
    : 'Schick deinen Freunden den Code: Sie öffnen dieselbe Seite, wählen „Online spielen“ und tippen ihn ein.';
  const panel = h('div', { class: 'panel mid stagger online-panel', style: 'text-align:center' },
    h('div', { class: 'panel-title', text: '🌐 Online spielen' }),
    h('div', { class: 'sub' }, 'Du spielst als ', nameEl, ' ', h('button', { class: 'arr', type: 'button', text: '✏️', 'aria-label': 'Namen ändern', onclick: rename })),
    h('div', { class: 'menu-col', style: 'margin:16px auto 10px' }, ui.btn('🏠  Raum erstellen', () => app.netHost(ui.menuDev), 'big cyan', { 'data-autofocus': '' })),
    h('div', { class: 'sub', style: 'margin:8px 0 6px', text: '… oder einem Raum beitreten:' }),
    h('div', { class: 'code-row' }, input, joinBtn),
    h('div', { class: 'sub', style: 'font-size:14px;margin-top:12px', text: note }),
    h('div', { style: 'display:flex;justify-content:center;margin-top:12px' }, ui.btn('◀\uFE0E Zurück', () => app.goTitle(), 'ghost')));
  return { el: h('div', { class: 'scr' }, panel), autoFocus: true, back: () => app.goTitle() };
}

// client lobby: everyone from the host's list, our own card is editable
export function netLobbyScreen(app) {
  const ui = app.ui;
  const slotsEl = h('div', { class: 'slots' });
  const sub = h('div', { class: 'sub' });
  const el = h('div', { class: 'scr' },
    h('div', { class: 'lobby-top' }, codeBanner(app), h('div', { class: 'panel-title', text: 'Online-Lobby' }), sub),
    slotsEl,
    h('div', { class: 'lobby-bar' }, ui.btn('◀\uFE0E Verlassen', () => app.goTitle(), 'ghost')));
  function render() {
    const fl = app.net?.flow;
    const list = fl?.pl || [];
    const myId = app.net?.myId;
    const me = app.netMe;
    const full = fl?.full?.includes(myId);
    sub.textContent = full ? 'Der Raum ist voll (4 Spieler) – du schaust zu.'
      : !list.some((p) => p.peer === myId) ? 'Verbinde …'
        : me.ready ? 'Bereit! Der Host startet, sobald alle bereit sind.' : 'Such dir Farbe, Hut und Gesicht aus und drück „Bereit“.';
    const cards = [];
    for (let i = 0; i < 4; i++) {
      const p = list[i];
      if (!p) { cards.push(h('div', { class: 'slot empty' }, h('div', { class: 'big', text: '＋' }), h('div', { class: 'hint', text: 'frei' }))); continue; }
      if (p.peer !== myId) { cards.push(remoteCard(p, p.host)); continue; }
      const col = COLORS.find((c) => c.id === me.color) || COLORS[0];
      const vals = { color: col.name, hat: lookName(HATS, me.hat), face: lookName(FACES, me.face) };
      const touch = app.device.touch;
      const row = (k, key, label) => h('div', { class: 'opt' + (!touch && me.cursor === k && !me.ready ? ' sel' : '') },
        h('button', { class: 'arr', type: 'button', text: '◀\uFE0E', onclick: (e) => { e.stopPropagation(); app.netCycle(key, -1); } }),
        h('div', { class: 'v' }, vals[key], h('small', { text: label })),
        h('button', { class: 'arr', type: 'button', text: '▶\uFE0E', onclick: (e) => { e.stopPropagation(); app.netCycle(key, 1); } }));
      cards.push(h('div', { class: 'slot joined' + (me.ready ? ' ready' : ''), vars: { pc: col.hex } },
        h('div', { class: 'head' },
          h('span', { class: 'name', text: me.name, title: 'Namen ändern', onclick: () => app.netRename() }),
          h('span', { class: 'dev', text: '⭐ Du' })),
        row(0, 'color', 'Farbe'), row(1, 'hat', 'Hut'), row(2, 'face', 'Gesicht'),
        h('div', { class: 'rdy', text: me.ready ? '✔ Bereit!' : `Bereit? (${touch ? 'Tippen' : 'A / Leertaste'})`, onclick: () => app.netToggleReady() })));
    }
    slotsEl.replaceChildren(...cards);
  }
  render();
  return { el, render, onMenu: (a, d) => app.netLobbyMenu(a, d), back: () => app.goTitle() };
}

export function waitScreen(app, title, text) {
  const ui = app.ui;
  const panel = h('div', { class: 'panel mid', style: 'text-align:center' },
    h('div', { class: 'panel-title', text: title }),
    text ? h('div', { class: 'sub', text }) : null,
    h('div', { class: 'wait-dots' }, h('i'), h('i'), h('i')),
    h('div', { style: 'display:flex;justify-content:center;margin-top:14px' }, ui.btn('◀\uFE0E Verlassen', () => app.goTitle(), 'ghost')));
  return { el: h('div', { class: 'scr' }, panel), back: () => app.goTitle() };
}

// ------------------------------------------------------------------ modals
function modalShell(content, onBackdrop) {
  return h('div', { class: 'scr' }, h('div', { class: 'pause-bg', onclick: onBackdrop || null }), content);
}

export function settingsModal(app, onClose) {
  const ui = app.ui, d = app.settings.data;
  const save = () => app.settings.save();
  const close = () => { ui.closeModal(); onClose?.(); };
  const vol = (label, key) => optRow(label, h('input', {
    type: 'range', class: 'focusable', min: 0, max: 100, step: 5, value: String(Math.round(d[key] * 100)), 'aria-label': label,
    oninput: (e) => { d[key] = e.target.value / 100; app.applyVolumes(); save(); },
    onchange: () => app.audio.sfx(key === 'music' ? 'pop' : 'coin', { vol: 0.6 }),
  }));
  const onoff = (label, key) => optRow(label, seg(app, [{ label: 'An', value: true }, { label: 'Aus', value: false }], d[key], (v) => { d[key] = v; app.applyMisc(); save(); }));
  const tierName = TIERS[app.engine.tier]?.name || app.engine.tier;
  const panel = h('div', { class: 'panel mid stagger', style: 'position:relative' },
    h('div', { class: 'panel-title', text: 'Einstellungen' }),
    vol('Lautstärke', 'master'), vol('Musik', 'music'), vol('Effekte', 'sfx'),
    optRow('Grafik', seg(app, [{ label: 'Auto', value: 'auto' }, { label: 'Niedrig', value: 'low' }, { label: 'Mittel', value: 'medium' }, { label: 'Hoch', value: 'high' }, { label: 'Ultra', value: 'ultra' }], d.quality, (v) => { d.quality = v; app.applyQuality(); save(); })),
    onoff('Kamera-Wackeln', 'shake'), onoff('Controller-Vibration', 'rumble'), onoff('FPS anzeigen', 'fps'),
    h('div', { class: 'sub', style: 'font-size:14px;margin-top:6px', text: `Aktive Grafikstufe: ${tierName} · Auflösung passt sich automatisch an, damit es flüssig bleibt.` }),
    h('div', { style: 'display:flex;justify-content:center;margin-top:14px' }, ui.btn('Fertig', close, 'big', { 'data-autofocus': '' })));
  return { el: modalShell(panel, close), back: close, start: close };
}

export function pauseModal(app) {
  const ui = app.ui;
  const panel = h('div', { class: 'panel mid stagger', style: 'position:relative;text-align:center' },
    h('div', { class: 'panel-title', text: 'Pause' }),
    h('div', { class: 'sub', text: `${gameInfo(app.gameId)?.title || ''}` }),
    h('div', { class: 'menu-col', style: 'margin:16px auto 4px' },
      ui.btn('▶\uFE0E  Weiter', () => app.resume(), 'big', { 'data-autofocus': '' }),
      ui.btn('⏭  Spiel überspringen', () => app.skipGame(), 'ghost'),
      ui.btn('⚙️  Einstellungen', () => ui.showModal(settingsModal(app, () => ui.showModal(pauseModal(app)))), 'ghost'),
      ui.btn('🏠  Party beenden', () => ui.showModal(confirmModal(app, 'Party wirklich beenden?', 'Der Punktestand geht verloren.', 'Ja, beenden', () => app.quitParty(), () => ui.showModal(pauseModal(app)))), 'pink')));
  return { el: modalShell(panel), back: () => app.resume(), start: () => app.resume() };
}

export function confirmModal(app, title, text, yesLabel, onYes, onNo) {
  const ui = app.ui;
  const no = () => { ui.closeModal(); onNo?.(); };
  const panel = h('div', { class: 'panel mid', style: 'position:relative;text-align:center' },
    h('div', { class: 'panel-title', text: title }),
    text ? h('div', { class: 'sub', text }) : null,
    h('div', { style: 'display:flex;justify-content:center;gap:12px;margin-top:18px;flex-wrap:wrap' },
      ui.btn('Abbrechen', no, 'ghost', { 'data-autofocus': '' }),
      ui.btn(yesLabel, () => { ui.closeModal(); onYes(); }, 'pink')));
  return { el: modalShell(panel, no), back: no };
}

export function nameModal(app, current, onDone) {
  const ui = app.ui;
  const input = h('input', { type: 'text', maxlength: '12', value: current, autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false', enterkeyhint: 'done' });
  const ok = () => { const v = input.value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 12); ui.closeModal(); if (v) onDone(v); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } else if (e.key === 'Escape') { e.preventDefault(); ui.closeModal(); } });
  const panel = h('div', { class: 'panel mid', style: 'position:relative;text-align:center;width:min(420px,92vw)' },
    h('div', { class: 'panel-title', text: 'Dein Name' }), input,
    h('div', { style: 'display:flex;justify-content:center;gap:12px;margin-top:16px' }, ui.btn('Abbrechen', () => ui.closeModal(), 'ghost'), ui.btn('OK', ok, 'big')));
  return { el: modalShell(panel, () => ui.closeModal()), back: () => ui.closeModal(), mounted: () => { input.focus(); input.select(); } };
}
