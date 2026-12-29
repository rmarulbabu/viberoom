// Pure helpers for the built-in Browser (no imports, unit-testable).

export const BLOCKED_HOSTS = [
  'netflix.com', 'primevideo.com', 'amazon.com', 'amazon.in', 'hotstar.com',
  'disneyplus.com', 'hulu.com', 'max.com', 'jiocinema.com', 'zee5.com',
  'sonyliv.com', 'google.com', 'facebook.com', 'instagram.com', 'x.com',
  'twitter.com', 'bing.com', 'duckduckgo.com',
];

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const hostOf = (u) => u.hostname.toLowerCase().replace(/^www\.|^m\./, '');

export function isBlockedHost(url) {
  try {
    const host = hostOf(new URL(url));
    return BLOCKED_HOSTS.some((b) => host === b || host.endsWith(`.${b}`));
  } catch { return false; }
}

/**
 * Classify address-bar input:
 * {kind:'video', video:{sourceType,videoId,url,title,thumbnail}}
 * {kind:'youtube-home', query} | {kind:'page', url} | {kind:'search', query} | {kind:'invalid'}
 */
export function classifyBrowserInput(raw) {
  const input = String(raw || '').trim();
  if (!input) return { kind: 'invalid' };
  if (YT_ID.test(input)) return videoEntry(input);

  let u = null;
  try { u = new URL(input); } catch { /* maybe bare domain */ }
  if (!u && /^[a-z0-9-]+(\.[a-z0-9-]+)+([/?#]\S*)?$/i.test(input)) {
    try { u = new URL(`https://${input}`); } catch { u = null; }
  }
  if (!u) return { kind: 'search', query: input.slice(0, 120) };
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return { kind: 'invalid' };

  const host = hostOf(u);
  if (host === 'youtu.be') {
    const id = u.pathname.split('/').filter(Boolean)[0];
    return id && YT_ID.test(id) ? videoEntry(id) : { kind: 'youtube-home', query: '' };
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = u.searchParams.get('v');
    if (v && YT_ID.test(v)) return videoEntry(v);
    const parts = u.pathname.split('/').filter(Boolean);
    if (['shorts', 'embed', 'live', 'v'].includes(parts[0]) && parts[1] && YT_ID.test(parts[1])) {
      return videoEntry(parts[1]);
    }
    return { kind: 'youtube-home', query: u.searchParams.get('search_query') || '' };
  }
  if (/\.(mp4|webm)(\?|#|$)/i.test(u.pathname + u.search)) {
    return {
      kind: 'video',
      video: {
        sourceType: 'direct', videoId: null, url: u.toString(),
        title: decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || 'Video'),
        thumbnail: '',
      },
    };
  }
  return { kind: 'page', url: u.toString() };
}

function videoEntry(videoId) {
  return {
    kind: 'video',
    video: {
      sourceType: 'youtube', videoId, url: null, title: 'YouTube video',
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    },
  };
}
