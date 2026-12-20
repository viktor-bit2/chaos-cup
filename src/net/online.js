// Online session: one host runs the whole party (lobby, setup, every minigame simulation); clients mirror
// the host's flow and send their inputs. Built on the presence-style transports in transport.js.
//
// Host state:   { h: 1, hn: hostName, fl: flow, sn: snapshot, sq: snapshotSeq }
// Client state: { c: 1, me: { n, c, h, f, r }, in: [x, y, a, b, ac, bc], ir: gameKey }
// The flow object is described in app.js (netFlow) and validated here before the client uses it.
import { openTransport, preferredKind } from './transport.js';
import { roundTrip } from './codec.js';
import { COLORS, HATS, FACES, MINIGAMES } from '../config.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const HOST_LOST_SEC = 15;
const JOIN_TIMEOUT_SEC = 14;

const COLOR_IDS = new Set(COLORS.map((c) => c.id));
const HAT_IDS = new Set(HATS.map((x) => x.id));
const FACE_IDS = new Set(FACES.map((x) => x.id));
const GAME_IDS = new Set(MINIGAMES.map((g) => g.id));
const STATES = new Set(['lobby', 'setup', 'roulette', 'game', 'standings', 'pick', 'podium', 'closed']);

export function makeCode() {
  const r = new Uint32Array(4);
  crypto.getRandomValues(r);
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[r[i] % CODE_CHARS.length];
  return s;
}
export function cleanCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z]/g, '').replace(/[IO]/g, '').slice(0, 4); }

// ------------------------------------------------------------------------------- validation helpers
export function cleanName(s, fallback = 'Gast') {
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '').trim().slice(0, 12);
  return t || fallback;
}
const num = (v, lo, hi, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const int = (v, lo, hi, d = 0) => Math.round(num(v, lo, hi, d));
const pick = (v, set, d) => (typeof v === 'string' && set.has(v) ? v : d);

export function cleanMe(me) {
  if (!me || typeof me !== 'object') return null;
  return { n: cleanName(me.n), c: pick(me.c, COLOR_IDS, COLORS[0].id), h: pick(me.h, HAT_IDS, 'none'), f: pick(me.f, FACE_IDS, FACES[0].id), r: !!me.r };
}

function cleanPlayers(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 4).map((p) => ({
    name: cleanName(p?.n, 'Spieler'),
    color: pick(p?.c, COLOR_IDS, COLORS[0].id),
    hat: pick(p?.h, HAT_IDS, 'none'),
    face: pick(p?.f, FACE_IDS, FACES[0].id),
    ready: !!p?.r,
    bot: !!p?.b,
    peer: typeof p?.p === 'string' ? p.p.slice(0, 24) : null,
    host: !!p?.hh,
  }));
}

const numArr = (a, n, lo, hi) => (Array.isArray(a) ? a.slice(0, n).map((v) => int(v, lo, hi)) : null);

export function cleanFlow(fl) {
  if (!fl || typeof fl !== 'object') return null;
  const out = {
    ep: int(fl.ep, 0, 1e9),
    st: pick(fl.st, STATES, 'lobby'),
    pl: cleanPlayers(fl.pl),
    full: Array.isArray(fl.full) ? fl.full.filter((x) => typeof x === 'string').slice(0, 16) : [],
    gid: pick(fl.gid, GAME_IDS, null),
    gk: int(fl.gk, 0, 2 ** 31),
    rt: typeof fl.rt === 'string' ? fl.rt.slice(0, 60) : '',
    pz: !!fl.pz,
    gains: numArr(fl.gains, 4, 0, 99),
  };
  if (fl.pm && typeof fl.pm === 'object') {
    out.pm = {
      mode: fl.pm.mode === 'free' ? 'free' : 'cup',
      rounds: int(fl.pm.rounds, 1, 30, 5),
      round: int(fl.pm.round, 0, 99),
      points: numArr(fl.pm.points, 4, 0, 9999) || [],
      wins: numArr(fl.pm.wins, 4, 0, 999) || [],
      games: Array.isArray(fl.pm.games) ? fl.pm.games.filter((g) => GAME_IDS.has(g)).slice(0, 10) : [],
      hist: Array.isArray(fl.pm.hist) ? fl.pm.hist.filter((g) => GAME_IDS.has(g)).slice(0, 99) : [],
    };
  }
  return out;
}

function cleanPad(a) {
  if (!Array.isArray(a)) return null;
  return { x: num(a[0], -1, 1), y: num(a[1], -1, 1), a: !!a[2], b: !!a[3], ac: int(a[4], 0, 1e9), bc: int(a[5], 0, 1e9) };
}

// ------------------------------------------------------------------------------- session
export class Online {
  constructor(app) {
    this.app = app;
    this.kind = preferredKind(app.params);
    this.t = null;
    this.role = null;
    this.code = null;
    this.flow = null;          // host: flow being published · client: latest validated host flow
    this.ep = 0;
    this.hostId = null;
    this.hostSeenAt = 0;
    this.joinedAt = 0;
    this.changed = false;
    this.snapSeq = 0;
    this.lastSq = -1;
    this.snaps = [];
    this.lastIn = '';
    this.readySent = new Set();
    this.gameKey = 0;
    this.link = null;
  }

  get active() { return !!this.t; }
  get isHost() { return this.role === 'host'; }
  get isClient() { return this.role === 'client'; }
  get myId() { return this.t?.id || null; }

  async open(role, code) {
    this.leave();
    const t = await openTransport(this.kind, code);
    this.t = t;
    this.role = role;
    this.code = code;
    this.ep = 0;
    this.flow = null;
    this.hostId = null;
    this.hostSeenAt = 0;
    this.joinedAt = performance.now();
    this.lastSq = -1;
    this.snaps = [];
    this.readySent.clear();
    t.onChange = () => { this.changed = true; };
    t.set(role === 'host' ? { h: 1 } : { c: 1 });
    return t;
  }

  async create(hostName) {
    await this.open('host', makeCode());
    this.t.set({ hn: cleanName(hostName) });
  }

  async join(code, me) {
    await this.open('client', code);
    this.setMe(me);
  }

  leave() {
    if (!this.t) return;
    try { if (this.role === 'host') this.t.set({ fl: { ep: this.ep + 1, st: 'closed', pl: [] } }); } catch (e) { /* ignore */ }
    const t = this.t;
    this.t = null;
    this.role = null;
    this.code = null;
    this.flow = null;
    setTimeout(() => t.close(), 150);
  }

  // ------------------------------------------------------------------ host side
  // Valid client states: [{ id, me }] in join order (Map insertion order).
  clients() {
    const out = [];
    if (!this.t) return out;
    for (const [id, st] of this.t.peers) {
      if (!st || st.c !== 1) continue;
      const me = cleanMe(st.me);
      if (me) out.push({ id, me });
    }
    return out;
  }

  setFlow(fl) {
    if (!this.isHost) return;
    this.flow = { ...fl, ep: ++this.ep };
    this.t.set({ fl: roundTrip(this.flow) });
  }

  // runner link (host): snapshots out, remote inputs + intro-ready in
  hostLink(players, gameKey) {
    this.gameKey = gameKey;
    this.readySent.clear();
    const self = this;
    const byPeer = new Map(players.filter((p) => p.peer && !p.local).map((p) => [p.peer, p.idx]));
    this.link = {
      onReady: null,
      sendSnapshot(d) { if (self.t && self.isHost) self.t.set({ sn: roundTrip({ ...d, gk: self.gameKey }), sq: ++self.snapSeq }); },
      remoteInputs() {
        const out = [];
        if (!self.t) return out;
        for (const [peer, idx] of byPeer) {
          const st = self.t.peers.get(peer);
          const pad = st && cleanPad(st.in);
          if (pad) out[idx] = pad;
        }
        return out;
      },
      peerOf: byPeer,
    };
    return this.link;
  }

  endGame() {
    this.link = null;
    if (this.isHost && this.t) this.t.set({ sn: null, sq: null });
  }

  // ------------------------------------------------------------------ client side
  setMe(me) {
    if (!this.t) return;
    this.t.set({ me: { n: cleanName(me.name), c: me.color, h: me.hat, f: me.face, r: !!me.ready } });
  }

  hostState() { return this.hostId ? this.t?.peers.get(this.hostId) || null : null; }

  clientLink(gameKey) {
    this.gameKey = gameKey;
    this.snaps = [];
    this.lastSq = -1;
    this.lastIn = '';
    const self = this;
    this.link = {
      takeSnapshots() { const s = self.snaps; self.snaps = []; return s; },
      sendInput(pi, pad) {
        if (!self.t) return;
        const a = [Math.round(pad.x * 100) / 100, Math.round(pad.y * 100) / 100, pad.a ? 1 : 0, pad.b ? 1 : 0, pad.ac | 0, pad.bc | 0];
        const key = a.join(',');
        if (key === self.lastIn) return;
        self.lastIn = key;
        self.t.set({ in: a });
      },
      sendReady() { self.t?.set({ ir: self.gameKey }); },
    };
    return this.link;
  }

  // ------------------------------------------------------------------ per frame
  update() {
    if (!this.t) return;
    const now = performance.now();
    // a long frame gap means this page was stalled (loading a game, background tab): restart the clocks
    if (now - (this.lastUpdate || now) > 2000) { this.hostSeenAt = now; this.joinedAt = Math.max(this.joinedAt, now - 4000); }
    this.lastUpdate = now;
    if (this.changed) {
      this.changed = false;
      if (this.isClient) this.clientPoll(now);
      this.app.netChanged?.();
    }
    if (this.isHost && this.link?.onReady) {
      for (const [peer, idx] of this.link.peerOf) {
        const st = this.t.peers.get(peer);
        if (st && st.ir === this.gameKey && !this.readySent.has(idx)) { this.readySent.add(idx); this.link.onReady(idx); }
      }
    }
    if (this.isClient) {
      if (this.hostId && this.t.peers.has(this.hostId)) this.hostSeenAt = now;
      if (this.hostId && now - this.hostSeenAt > HOST_LOST_SEC * 1000) this.app.netLost?.('host');
      else if (!this.hostId && now - this.joinedAt > JOIN_TIMEOUT_SEC * 1000) this.app.netLost?.('notfound');
    }
  }

  clientPoll(now) {
    if (!this.hostId || !this.t.peers.has(this.hostId)) {
      this.hostId = null;
      for (const [id, st] of this.t.peers) if (st?.h === 1 && st.fl) { this.hostId = id; this.hostSeenAt = now; break; }
      if (!this.hostId) return;
    }
    const st = this.t.peers.get(this.hostId);
    const fl = cleanFlow(st.fl);
    if (fl && (!this.flow || fl.ep !== this.flow.ep)) this.flow = fl;
    if (typeof st.sq === 'number' && st.sq !== this.lastSq && st.sn && typeof st.sn === 'object' && st.sn.gk === this.gameKey && st.sn.st && typeof st.sn.st === 'object') {
      this.lastSq = st.sq;
      if (this.link) {
        this.snaps.push({ time: now / 1000, data: st.sn });
        if (this.snaps.length > 30) this.snaps.splice(0, this.snaps.length - 30);
      }
    }
  }
}
