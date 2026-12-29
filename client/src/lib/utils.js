export const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/$/, '');

export const AVATAR_COLORS = [
  '#a855f7', '#ec4899', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#6366f1', '#f43f5e', '#14b8a6',
];

export async function api(path, { method = 'GET', body, token } = {}) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('Cannot reach the server. Check your connection and try again.');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const msg = data?.error || data?.message || `Request failed (${res.status})`;
    const err = new Error(typeof msg === 'string' ? msg : 'Request failed');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data || {};
}

export const idOf = (v) => (v && typeof v === 'object' ? v.id ?? v._id : v);

export function normalizeUser(u) {
  if (!u) return null;
  return {
    id: idOf(u.id ?? u._id ?? u),
    username: u.username || u.name || 'User',
    email: u.email || '',
    avatarColor: u.avatarColor || '#a855f7',
  };
}

export function normalizeParticipant(p) {
  const base = p?.user && typeof p.user === 'object' ? { ...p.user, ...p } : p || {};
  return {
    id: idOf(base.id ?? base._id ?? base.userId ?? base.user),
    username: base.username || base.name || 'Guest',
    avatarColor: base.avatarColor || '#a855f7',
    online: Boolean(base.online ?? base.isOnline ?? false),
  };
}

export function normalizePlayback(pb) {
  if (!pb) return null;
  const p = pb.playback && typeof pb.playback === 'object' ? pb.playback : pb;
  const videoId = p.videoId || null;
  const url = p.url || null;
  if (!videoId && !url) return null;
  let sourceType = String(p.sourceType || '').toLowerCase();
  if (sourceType.includes('you') || (!sourceType && videoId)) sourceType = 'youtube';
  else if (!['youtube', 'direct'].includes(sourceType)) sourceType = videoId && !url ? 'youtube' : 'direct';
  return {
    sourceType,
    videoId,
    url,
    title: p.title || (sourceType === 'youtube' ? 'YouTube video' : 'Video'),
    position: Number(p.position) || 0,
    playing: Boolean(p.playing),
    updatedAt: p.updatedAt ?? null,
  };
}

/** Expected position right now, accounting for time since the last update. */
export function expectedPosition(pb) {
  if (!pb) return 0;
  let pos = Number(pb.position) || 0;
  if (pb.playing && pb.updatedAt) {
    const t = typeof pb.updatedAt === 'number' ? pb.updatedAt : Date.parse(pb.updatedAt);
    if (!Number.isNaN(t)) pos += Math.max(0, (Date.now() - t) / 1000);
  }
  return pos;
}

export function normalizeRoom(r) {
  if (!r) return null;
  const room = r.room && typeof r.room === 'object' ? r.room : r;
  return {
    id: idOf(room.id ?? room._id),
    code: room.code || '',
    name: room.name || 'Untitled room',
    ownerId: idOf(room.ownerId ?? room.owner),
    participants: Array.isArray(room.participants) ? room.participants.map(normalizeParticipant) : [],
    playback: normalizePlayback(room.playback),
    controlMode: room.controlMode === 'owner' ? 'owner' : 'everyone',
    closed: Boolean(room.closed),
    createdAt: room.createdAt || null,
    updatedAt: room.updatedAt || null,
  };
}

let msgSeq = 0;
export function normalizeMessage(m) {
  if (!m) return null;
  if (typeof m === 'string') {
    return { id: `sys-${Date.now()}-${msgSeq++}`, system: true, text: m, createdAt: new Date().toISOString() };
  }
  const msg = m.message && typeof m.message === 'object' ? m.message : m;
  const sender = msg.user || msg.sender || msg.author || {};
  const system = Boolean(msg.system || msg.type === 'system');
  return {
    id: idOf(msg.id ?? msg._id) ?? `m-${Date.now()}-${msgSeq++}`,
    system,
    text: msg.text ?? msg.content ?? msg.message ?? '',
    userId: idOf(msg.userId ?? sender.id ?? sender._id ?? msg.senderId),
    username: msg.username || sender.username || sender.name || (system ? '' : 'Guest'),
    avatarColor: msg.avatarColor || sender.avatarColor || '#a855f7',
    createdAt: msg.createdAt || msg.timestamp || msg.time || new Date().toISOString(),
  };
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
/** Parse a YouTube URL / bare ID, or a direct mp4/webm URL. Returns playback seed or null. */
export function parseVideoInput(raw) {
  const input = String(raw || '').trim();
  if (!input) return null;
  if (YT_ID.test(input)) return { sourceType: 'youtube', videoId: input, url: null };
  let u;
  try { u = new URL(input); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') {
    const id = u.pathname.split('/').filter(Boolean)[0];
    if (id && YT_ID.test(id)) return { sourceType: 'youtube', videoId: id, url: null };
    return null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = u.searchParams.get('v');
    if (v && YT_ID.test(v)) return { sourceType: 'youtube', videoId: v, url: null };
    const parts = u.pathname.split('/').filter(Boolean);
    if (['shorts', 'embed', 'live', 'v'].includes(parts[0]) && parts[1] && YT_ID.test(parts[1])) {
      return { sourceType: 'youtube', videoId: parts[1], url: null };
    }
    return null;
  }
  if (/\.(mp4|webm)(\?|#|$)/i.test(u.pathname + u.search)) {
    return { sourceType: 'direct', videoId: null, url: input };
  }
  return null;
}

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

export function fmtClock(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export const initials = (name) =>
  String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
