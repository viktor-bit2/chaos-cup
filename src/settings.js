// Persistent user settings (localStorage, failure-tolerant: private mode / sandboxed frames just keep defaults).
import { COLORS, HATS, FACES } from './config.js';

const KEY = 'chaoscup.v1';

const DEFAULT_PROFILES = [
  { name: 'Spieler 1', color: 'red', hat: 'crown', face: 'happy' },
  { name: 'Spieler 2', color: 'blue', hat: 'cap', face: 'cool' },
  { name: 'Spieler 3', color: 'green', hat: 'flower', face: 'cheeky' },
  { name: 'Spieler 4', color: 'yellow', hat: 'party', face: 'sleepy' },
];

export const DEFAULTS = {
  master: 0.9, music: 0.7, sfx: 0.9,
  quality: 'auto', shake: true, rumble: true, fps: false,
  profiles: DEFAULT_PROFILES,
  setup: { mode: 'cup', rounds: 5, total: 4, bot: 'medium', games: null },
  onlineName: '',
};

export class Settings {
  constructor() {
    this.data = structuredClone(DEFAULTS);
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && typeof d === 'object') {
          for (const k of Object.keys(DEFAULTS)) if (d[k] !== undefined && typeof d[k] === typeof DEFAULTS[k]) this.data[k] = d[k];
        }
      }
    } catch (e) { /* storage unavailable */ }
    this.sanitize();
  }

  sanitize() {
    const d = this.data;
    for (const k of ['master', 'music', 'sfx']) d[k] = Math.max(0, Math.min(1, Number(d[k]) || 0));
    if (!['auto', 'low', 'medium', 'high', 'ultra'].includes(d.quality)) d.quality = 'auto';
    if (!Array.isArray(d.profiles) || d.profiles.length !== 4) d.profiles = structuredClone(DEFAULT_PROFILES);
    d.profiles = d.profiles.map((p, i) => ({
      name: typeof p?.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 12) : DEFAULT_PROFILES[i].name,
      color: COLORS.some((c) => c.id === p?.color) ? p.color : DEFAULT_PROFILES[i].color,
      hat: HATS.some((c) => c.id === p?.hat) ? p.hat : DEFAULT_PROFILES[i].hat,
      face: FACES.some((c) => c.id === p?.face) ? p.face : DEFAULT_PROFILES[i].face,
    }));
    const s = d.setup && typeof d.setup === 'object' ? d.setup : {};
    d.setup = {
      mode: s.mode === 'free' ? 'free' : 'cup',
      rounds: [3, 5, 7, 10].includes(s.rounds) ? s.rounds : 5,
      total: [2, 3, 4].includes(s.total) ? s.total : 4,
      bot: ['easy', 'medium', 'hard'].includes(s.bot) ? s.bot : 'medium',
      games: Array.isArray(s.games) ? s.games.filter((g) => typeof g === 'string') : null,
    };
    if (typeof d.onlineName !== 'string') d.onlineName = '';
    d.onlineName = d.onlineName.slice(0, 12);
  }

  get(k) { return this.data[k]; }
  set(k, v) { this.data[k] = v; this.save(); }

  save() {
    clearTimeout(this._t);
    this._t = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* ignore */ } }, 150);
  }
}
