// Network transports with one presence-style API (each peer owns one small state object, latest wins):
//
//   const t = await openTransport(kind, code)   kind: 'claude' (Claude artifact room) | 'p2p' (WebRTC via
//                                               Trystero, website) | 'bc' (BroadcastChannel, same browser)
//   t.id                      our own logical peer id (random, travels inside the state)
//   t.set(patch)              merge into our state (null deletes a field) and share it with the room
//   t.peers                   Map<id, state> of everyone else in the room (whole objects, replaced on change)
//   t.onChange = () => {}     something in t.peers changed (joined / left / updated)
//   t.connected               best-effort connection flag
//   t.close()
//
// Everything received is untrusted data from other players: the session validates it before use.
export const APP_TAG = 'cc1';
const KEEPALIVE = 1.5;      // seconds between full-state resends (message transports)
const PEER_TIMEOUT = 20;    // seconds without any message before a peer counts as gone (shader compiles can stall a page)
const FLUSH_MS = 33;        // coalesce state patches to ~30 messages per second

export function randomId(n = 10) {
  const a = 'abcdefghijkmnopqrstuvwxyz23456789';
  const r = new Uint32Array(n);
  crypto.getRandomValues(r);
  let s = '';
  for (let i = 0; i < n; i++) s += a[r[i] % a.length];
  return s;
}

function mergeInto(obj, patch) {
  for (const k in patch) {
    if (patch[k] === null || patch[k] === undefined) delete obj[k];
    else obj[k] = patch[k];
  }
  return obj;
}

// ------------------------------------------------------------------------------- message-based transports
// A "wire" delivers messages between peers: { send(msg, to?), onMessage(fn(msg, from)), onLeave(fn(from)),
// onJoin(fn(from)), close() }. MsgTransport builds the presence model on top (patches + periodic full state).
class MsgTransport {
  constructor(wire, kind) {
    this.kind = kind;
    this.wire = wire;
    this.id = randomId();
    this.state = { k: APP_TAG, id: this.id };
    this.peers = new Map();
    this.meta = new Map();    // logical id -> { from, seen }
    this.byFrom = new Map();  // wire address -> logical id
    this.onChange = null;
    this.connected = true;
    this.dirty = null;
    this.flushTimer = 0;
    this.closed = false;
    wire.onMessage((msg, from) => this.receive(msg, from));
    wire.onJoin?.((from) => this.sendFull(from));
    wire.onLeave?.((from) => { const id = this.byFrom.get(from); if (id) this.drop(id); });
    this.tick = setInterval(() => this.housekeeping(), KEEPALIVE * 1000);
    this.sendFull();
  }

  set(patch) {
    if (this.closed) return;
    mergeInto(this.state, patch);
    this.dirty = Object.assign(this.dirty || {}, patch);
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flush(), FLUSH_MS);
  }

  flush() {
    this.flushTimer = 0;
    if (!this.dirty || this.closed) return;
    const p = this.dirty;
    this.dirty = null;
    this.wire.send({ k: APP_TAG, id: this.id, p });
  }

  sendFull(to) {
    if (this.closed) return;
    this.wire.send({ k: APP_TAG, id: this.id, s: this.state }, to);
  }

  receive(msg, from) {
    if (this.closed || !msg || typeof msg !== 'object' || msg.k !== APP_TAG || typeof msg.id !== 'string' || msg.id === this.id) return;
    if (msg.id.length > 24) return;
    const id = msg.id;
    if (msg.bye) { this.drop(id); return; }
    let m = this.meta.get(id);
    const isNew = !m;
    if (!m) { m = { from, seen: 0 }; this.meta.set(id, m); }
    m.from = from; m.seen = performance.now();
    if (from !== undefined) this.byFrom.set(from, id);
    if (msg.s && typeof msg.s === 'object') this.peers.set(id, { ...msg.s });
    else if (msg.p && typeof msg.p === 'object') this.peers.set(id, mergeInto({ ...(this.peers.get(id) || {}) }, msg.p));
    else if (isNew) this.peers.set(id, {});
    if (isNew) this.sendFull(from);   // make sure the newcomer knows us right away
    this.onChange?.();
  }

  drop(id) {
    const m = this.meta.get(id);
    if (!m) return;
    this.meta.delete(id);
    if (m.from !== undefined) this.byFrom.delete(m.from);
    this.peers.delete(id);
    this.onChange?.();
  }

  housekeeping() {
    if (this.closed) return;
    this.sendFull();
    const now = performance.now();
    const gap = now - (this.lastHk || now);
    this.lastHk = now;
    // we were stalled ourselves (loading, background tab): give everyone the benefit of the doubt
    if (gap > KEEPALIVE * 3000) { for (const m of this.meta.values()) m.seen = Math.max(m.seen, now - KEEPALIVE * 1000); return; }
    for (const [id, m] of this.meta) if (now - m.seen > PEER_TIMEOUT * 1000) this.drop(id);
  }

  close() {
    if (this.closed) return;
    try { this.wire.send({ k: APP_TAG, id: this.id, bye: 1 }); } catch (e) { /* ignore */ }
    this.closed = true;
    clearInterval(this.tick);
    clearTimeout(this.flushTimer);
    setTimeout(() => { try { this.wire.close(); } catch (e) { /* ignore */ } }, 120);
    this.peers.clear();
  }
}

// BroadcastChannel wire: tabs/windows of the same browser (local tests, same-device play).
function bcWire(code) {
  const ch = new BroadcastChannel('chaoscup-' + code);
  const self = randomId(8);
  let onMsg = null;
  ch.onmessage = (e) => {
    const d = e.data;
    if (!d || d.from === self || (d.to && d.to !== self)) return;
    onMsg?.(d.msg, d.from);
  };
  return {
    send(msg, to) { ch.postMessage({ from: self, to: to || null, msg }); },
    onMessage(fn) { onMsg = fn; },
    close() { ch.close(); },
  };
}

// Trystero wire (WebRTC data channels, signalling over public Nostr relays). Works with both the
// classic tuple API and the newer object API of makeAction.
async function p2pWire(code) {
  const mod = await import('../../vendor/trystero.min.js');
  const cfg = { appId: 'chaos-cup-knubbel-party-v1' };
  // local test relay only (?relay=ws://localhost:PORT)
  const relay = new URLSearchParams(location.search).get('relay');
  if (relay && /^ws:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(relay)) cfg.relayConfig = { urls: [relay] };
  const room = await Promise.resolve(mod.joinRoom(cfg, 'room-' + code));
  const pid = (x) => (typeof x === 'string' ? x : x?.peerId);
  const act = room.makeAction('st');
  let send, listen;
  if (Array.isArray(act)) {
    send = (msg, to) => act[0](msg, to || null);
    listen = (fn) => act[1]((data, from) => fn(data, pid(from)));
  } else {
    send = (msg, to) => act.send(msg, to ? { target: to } : undefined);
    listen = (fn) => act.onMessage((data, info) => fn(data, pid(info)));
  }
  return {
    send(msg, to) { try { const r = send(msg, to); r?.catch?.(() => {}); } catch (e) { /* peer gone */ } },
    onMessage(fn) { listen(fn); },
    onJoin(fn) { room.onPeerJoin((x) => fn(pid(x))); },
    onLeave(fn) { room.onPeerLeave((x) => fn(pid(x))); },
    close() { try { room.leave(); } catch (e) { /* ignore */ } },
  };
}

// ------------------------------------------------------------------------------- Claude artifact room
// Presence-based: each page's presence carries its whole state, deflate-compressed and split into ≤1000
// character strings when large (presence: ≤4 KiB in all, strings ≤1 KiB). Events are not used (they are
// admin-only), so every viewer can take part.
const CHUNK = 1000, MAX_CHUNKS = 3;
const enc = new TextEncoder(), dec = new TextDecoder();
const canZip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function zip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function unzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x4000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000));
  return btoa(s);
}
function fromB64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export async function encodePresence(state) {
  const json = JSON.stringify(state);
  const bytes = enc.encode(json);
  const out = { k: APP_TAG };
  let n;
  if (bytes.length <= CHUNK) { out.z = 0; out.d0 = json; n = 1; }
  else if (canZip) {
    const b64 = toB64(await zip(bytes));
    n = Math.ceil(b64.length / CHUNK);
    if (n > MAX_CHUNKS) return null;
    out.z = 1;
    for (let i = 0; i < n; i++) out['d' + i] = b64.slice(i * CHUNK, (i + 1) * CHUNK);
  } else {
    // no compression available: plain JSON in chunks (must stay ASCII-safe per chunk byte limit)
    const b64 = toB64(bytes);
    n = Math.ceil(b64.length / CHUNK);
    if (n > MAX_CHUNKS) return null;
    out.z = 2;
    for (let i = 0; i < n; i++) out['d' + i] = b64.slice(i * CHUNK, (i + 1) * CHUNK);
  }
  out.n = n;
  for (let i = n; i < MAX_CHUNKS; i++) out['d' + i] = null;   // presence merges per field: clear old chunks
  return out;
}

export async function decodePresence(p) {
  if (!p || p.k !== APP_TAG) return null;
  const n = p.n | 0;
  if (n < 1 || n > MAX_CHUNKS) return null;
  let str = '';
  for (let i = 0; i < n; i++) { const c = p['d' + i]; if (typeof c !== 'string') return null; str += c; }
  if (p.z === 0) return JSON.parse(str);
  if (p.z === 1) return JSON.parse(dec.decode(await unzip(fromB64(str))));
  if (p.z === 2) return JSON.parse(dec.decode(fromB64(str)));
  return null;
}

class ClaudeTransport {
  constructor(named) {
    this.kind = 'claude';
    this.room = named;
    this.id = randomId();
    this.state = { k: APP_TAG, id: this.id };
    this.peers = new Map();      // logical id -> state
    this.byPeer = new Map();     // platform peer label -> { id, pres, seq, done }
    this.onChange = null;
    this.connected = true;
    this.closed = false;
    this.encoding = false;
    this.again = false;
    this.warned = false;
    this.unsub = [];
    this.unsub.push(named.onPeers((ch) => this.peersChanged(ch), (e) => { console.warn('[net] room error', e?.code); this.connected = false; this.onChange?.(); }));
    this.unsub.push(named.onConnection((c) => { this.connected = !!c; this.onChange?.(); }));
    this.push();
  }

  set(patch) {
    if (this.closed) return;
    mergeInto(this.state, patch);
    this.push();
  }

  async push() {
    if (this.encoding) { this.again = true; return; }
    this.encoding = true;
    try {
      do {
        this.again = false;
        const pres = await encodePresence(this.state);
        if (this.closed) return;
        if (!pres) { if (!this.warned) { this.warned = true; console.warn('[net] state too large for room presence'); } continue; }
        await this.room.presence(pres).catch((e) => { if (!this.warned) { this.warned = true; console.warn('[net] presence', e?.code || e); } });
      } while (this.again && !this.closed);
    } finally { this.encoding = false; }
  }

  peersChanged(ch) {
    if (this.closed) return;
    let changed = false;
    for (const p of ch.left || []) {
      if (p.sameTab) continue;
      const e = this.byPeer.get(p.peer);
      if (e) { this.byPeer.delete(p.peer); if (e.id) this.peers.delete(e.id); changed = true; }
    }
    for (const p of [...(ch.joined || []), ...(ch.updated || [])]) {
      if (p.sameTab || p.kind !== 'viewer') continue;
      let e = this.byPeer.get(p.peer);
      if (!e) { e = { id: null, pres: null, seq: 0, done: 0 }; this.byPeer.set(p.peer, e); }
      if (e.pres === p.presence) continue;
      e.pres = p.presence;
      const seq = ++e.seq;
      decodePresence(p.presence).then((st) => {
        if (this.closed || !st || typeof st !== 'object' || seq < e.done || this.byPeer.get(p.peer) !== e) return;
        e.done = seq;
        if (typeof st.id !== 'string' || st.id.length > 24 || st.id === this.id) return;
        if (e.id && e.id !== st.id) this.peers.delete(e.id);
        e.id = st.id;
        this.peers.set(st.id, st);
        this.onChange?.();
      }).catch(() => {});
    }
    if (changed) this.onChange?.();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const u of this.unsub) { try { u(); } catch (e) { /* ignore */ } }
    this.room.leave?.().catch?.(() => {});
    this.peers.clear();
  }
}

// ------------------------------------------------------------------------------- factory
let claudeRoomP = null;
// The Claude room namespace (null when this page is not a Claude artifact or the room is unavailable).
export function claudeRoom(timeoutMs = 0) {
  if (!claudeRoomP) {
    claudeRoomP = (async () => {
      try { return (window.claude && typeof window.claude.use === 'function') ? await window.claude.use('room') : null; } catch (e) { return null; }
    })();
  }
  if (!timeoutMs) return claudeRoomP;
  return Promise.race([claudeRoomP, new Promise((r) => setTimeout(() => r(undefined), timeoutMs))]);
}

// Which transport this page can use: 'claude' inside a Claude artifact, 'p2p' on the website.
export function preferredKind(params) {
  const forced = params?.get('net');
  if (forced === 'bc' || forced === 'p2p' || forced === 'claude') return forced;
  if (window.claude && typeof window.claude.use === 'function') return 'claude';
  return typeof RTCPeerConnection === 'function' ? 'p2p' : null;
}

export async function openTransport(kind, code) {
  if (kind === 'bc') return new MsgTransport(bcWire(code), 'bc');
  if (kind === 'p2p') return new MsgTransport(await p2pWire(code), 'p2p');
  if (kind === 'claude') {
    const room = await claudeRoom(15000);
    if (!room) throw new Error('room-unavailable');
    const named = await room.join('cc-' + code.toLowerCase());
    return new ClaudeTransport(named);
  }
  throw new Error('no-transport');
}
