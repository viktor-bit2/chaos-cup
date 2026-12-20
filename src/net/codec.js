// Snapshot encoding shared by all network transports.
// - keys starting with "_" are host-only scratch data and are never sent
// - a few pure physics internals of movers are dropped as well
// - floats are rounded to 3 decimals (keeps snapshots small: the Claude room presence limit is 4 KiB)
const HOST_ONLY = new Set(['coy', 'jb', 'landV']);

function replacer(k, v) {
  if (k && (k.charCodeAt(0) === 95 /* _ */ || HOST_ONLY.has(k))) return undefined;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return 0;
    if (Number.isInteger(v)) return v;
    return Math.round(v * 1000) / 1000;
  }
  return v;
}

export function encodeState(obj) { return JSON.stringify(obj, replacer); }
export function decodeState(str) { return JSON.parse(str); }
// Deep copy through the codec (what a client would see).
export function roundTrip(obj) { return JSON.parse(JSON.stringify(obj, replacer)); }
