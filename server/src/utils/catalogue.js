'use strict';

/**
 * Browse & Discover catalogue.
 *
 * Sources, in order:
 *  1. Official YouTube Data API v3 search, when YOUTUBE_API_KEY is set.
 *  2. Public YouTube search-results page parsing (no key needed) — only
 *     metadata + official embed IDs are used; playback stays in the
 *     official YouTube embed, respecting embed permissions.
 *  3. Built-in demo catalogue (embeddable Creative Commons / official
 *     videos) when the network fetch fails, or when
 *     VIBEROOM_BROWSE_SOURCE=demo forces it.
 *
 * Results are cached in memory (default 10 minutes) per query/category.
 */

const CATEGORIES = {
  trending: { label: 'Trending', query: 'trending videos today' },
  movies: { label: 'Movies', query: 'official movie trailers' },
  music: { label: 'Music', query: 'official music videos trending' },
  entertainment: { label: 'Entertainment', query: 'entertainment videos trending' },
};

const CACHE_TTL_MS = Number(process.env.BROWSE_CACHE_TTL_MS) || 10 * 60 * 1000;
const cache = new Map(); // key -> {at, value}
const inflight = new Map(); // key -> Promise

function thumb(videoId) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function makeVideo({ videoId, title, description = '', channel = '', duration = '', views = '', published = '', category = '' }) {
  return {
    videoId,
    title: title || 'Video',
    description: String(description || '').slice(0, 300),
    channel,
    duration,
    views,
    published,
    category,
    thumbnail: thumb(videoId),
    url: `https://www.youtube.com/watch?v=${videoId}`,
    sourceType: 'youtube',
  };
}

// Demo catalogue: officially embeddable videos (Blender Foundation open
// movies + well-known official uploads). Used only as an offline fallback.
const DEMO_CATALOGUE = [
  ['aqz-KE-bpKQ', 'Big Buck Bunny — full open movie', 'A giant rabbit takes revenge on three bullying rodents in this Blender Foundation open movie.', 'Blender', '10:34', 'movies'],
  ['eRsGy_F2vJw', 'Sintel — official trailer', 'A lonely young woman searches for the dragon she once befriended. Blender open movie.', 'Blender', '0:52', 'movies'],
  ['R6MlUcmOul8', 'Tears of Steel — full open movie', 'Scientists in Amsterdam try to rewrite history to save the future from robots.', 'Blender', '12:14', 'movies'],
  ['YE7VzlLtp-4', 'Big Buck Bunny — Blender open movie', 'The classic open-source animated short, free to watch and share.', 'Blender', '9:56', 'entertainment'],
  ['WhWc3b3KhnY', 'Sintel — full open movie', 'The complete fantasy short film from the Blender Institute.', 'Blender', '14:48', 'movies'],
  ['1La4QzGeaaQ', 'Cosmos Laundromat — first cycle', 'A man meets a mysterious salesman who offers him a new life. Blender open movie.', 'Blender', '12:10', 'entertainment'],
  ['dQw4w9WgXcQ', 'Rick Astley — Never Gonna Give You Up', 'The official music video. You know the words.', 'Rick Astley', '3:33', 'music'],
  ['jfKfPfyJRdk', 'lofi hip hop radio — beats to relax/study to', 'The famous always-on lofi stream, perfect room background music.', 'Lofi Girl', 'LIVE', 'music'],
  ['5qap5aO4i9A', 'lofi hip hop radio — classic stream', 'Chill beats stream from Lofi Girl.', 'Lofi Girl', 'LIVE', 'music'],
  ['LXb3EKWsInQ', 'Costa Rica in 4K 60fps HDR', 'Stunning nature footage — great for testing sync and picture quality.', 'Jacob + Katie Schwarz', '5:14', 'entertainment'],
  ['aqz-KE-bpKQ', 'Big Buck Bunny — trending pick', 'Trending in the demo catalogue right now.', 'Blender', '10:34', 'trending'],
  ['eRsGy_F2vJw', 'Sintel trailer — trending pick', 'Trending in the demo catalogue right now.', 'Blender', '0:52', 'trending'],
].map(([videoId, title, description, channel, duration, category]) =>
  makeVideo({ videoId, title, description, channel, duration, category }));

function demoResults({ category = 'trending', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  let list = DEMO_CATALOGUE;
  if (q) {
    list = list.filter((v) =>
      `${v.title} ${v.description} ${v.channel} ${v.category}`.toLowerCase().includes(q));
    if (!list.length) list = DEMO_CATALOGUE; // never show an empty demo grid
  } else if (category && CATEGORIES[category]) {
    const inCategory = list.filter((v) => v.category === category);
    const rest = list.filter((v) => v.category !== category);
    list = [...inCategory, ...rest];
  }
  // De-dupe by videoId, keep first occurrence.
  const seen = new Set();
  return list.filter((v) => (seen.has(v.videoId) ? false : seen.add(v.videoId)));
}

/** Decode a JSON string fragment captured from the page, safely. */
function decodeJsonString(raw) {
  if (!raw) return '';
  try { return JSON.parse(`"${raw}"`); } catch { return raw; }
}

function firstMatch(chunk, re) {
  const m = chunk.match(re);
  return m ? decodeJsonString(m[1]) : '';
}

/**
 * Parse a YouTube search-results HTML page into catalogue videos.
 * Extracts only public metadata (id, title, snippet, channel, duration).
 */
function parseYouTubeResults(html, { limit = 24, category = '' } = {}) {
  const results = [];
  const seen = new Set();
  const parts = String(html || '').split('"videoRenderer":{');
  for (let i = 1; i < parts.length && results.length < limit; i += 1) {
    const chunk = parts[i].slice(0, 9000);
    const videoId = firstMatch(chunk, /"videoId":"([A-Za-z0-9_-]{6,20})"/);
    if (!videoId || seen.has(videoId)) continue;
    const title =
      firstMatch(chunk, /"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/) ||
      firstMatch(chunk, /"title":\{"simpleText":"((?:[^"\\]|\\.)*)"/);
    if (!title) continue;
    // Description snippet runs (may be several text runs).
    let description = '';
    const snippet = chunk.match(/"detailedMetadataSnippets":\[\{"snippetText":\{"runs":\[(.*?)\]\}/s)
      || chunk.match(/"descriptionSnippet":\{"runs":\[(.*?)\]\}/s);
    if (snippet) {
      description = [...snippet[1].matchAll(/"text":"((?:[^"\\]|\\.)*)"/g)]
        .map((m) => decodeJsonString(m[1])).join('');
    }
    const channel =
      firstMatch(chunk, /"ownerText":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/) ||
      firstMatch(chunk, /"longBylineText":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/) ||
      firstMatch(chunk, /"shortBylineText":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/);
    const duration = firstMatch(chunk, /"lengthText":\{"accessibility":\{"accessibilityData":\{"label":"(?:[^"\\]|\\.)*"\}\},"simpleText":"((?:[^"\\]|\\.)*)"/)
      || firstMatch(chunk, /"lengthText":\{"simpleText":"((?:[^"\\]|\\.)*)"/);
    const views = firstMatch(chunk, /"viewCountText":\{"simpleText":"((?:[^"\\]|\\.)*)"/)
      || firstMatch(chunk, /"shortViewCountText":\{"accessibility":\{"accessibilityData":\{"label":"((?:[^"\\]|\\.)*)"/)
      || firstMatch(chunk, /"shortViewCountText":\{"simpleText":"((?:[^"\\]|\\.)*)"/);
    const published = firstMatch(chunk, /"publishedTimeText":\{"simpleText":"((?:[^"\\]|\\.)*)"/);
    seen.add(videoId);
    results.push(makeVideo({ videoId, title, description, channel, duration, views, published, category }));
  }
  return results;
}

async function fetchText(url, { timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!res.ok) throw new Error(`Upstream ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** Official YouTube Data API v3 search (only when a key is configured). */
async function fetchViaApi(query, { limit = 24, category = '' } = {}) {
  const key = process.env.YOUTUBE_API_KEY;
  const params = new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true',
    maxResults: String(Math.min(limit, 50)), q: query, key,
  });
  const text = await fetchText(`https://www.googleapis.com/youtube/v3/search?${params}`);
  const data = JSON.parse(text);
  return (data.items || [])
    .filter((item) => item.id && item.id.videoId)
    .map((item) => makeVideo({
      videoId: item.id.videoId,
      title: item.snippet?.title || 'Video',
      description: item.snippet?.description || '',
      channel: item.snippet?.channelTitle || '',
      published: item.snippet?.publishedAt ? String(item.snippet.publishedAt).slice(0, 10) : '',
      category,
    }));
}

/** Walk an InnerTube JSON response collecting videoRenderer entries. */
function parseInnerTube(data, { limit = 24, category = '' } = {}) {
  const results = [];
  const seen = new Set();
  const runsText = (node) => (node?.runs || []).map((r) => r.text || '').join('');
  const walk = (node) => {
    if (!node || typeof node !== 'object' || results.length >= limit) return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const v = node.videoRenderer;
    if (v && v.videoId && !seen.has(v.videoId)) {
      const title = runsText(v.title) || v.title?.simpleText || '';
      if (title) {
        seen.add(v.videoId);
        results.push(makeVideo({
          videoId: v.videoId,
          title,
          description: runsText(v.detailedMetadataSnippets?.[0]?.snippetText)
            || runsText(v.descriptionSnippet),
          channel: runsText(v.ownerText) || runsText(v.longBylineText) || runsText(v.shortBylineText),
          duration: v.lengthText?.simpleText || '',
          views: v.viewCountText?.simpleText || v.shortViewCountText?.simpleText || '',
          published: v.publishedTimeText?.simpleText || '',
          category,
        }));
      }
    }
    Object.values(node).forEach(walk);
  };
  walk(data);
  return results;
}

/**
 * YouTube's public web search endpoint (InnerTube) — the same JSON the
 * youtube.com search page loads. No API key; metadata + embed IDs only.
 */
async function fetchViaInnerTube(query, opts) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0' },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: '2.20241201.00.00', hl: 'en', gl: 'IN' } },
        query,
      }),
    });
    if (!res.ok) throw new Error(`Upstream ${res.status}`);
    return parseInnerTube(await res.json(), opts);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLive(query, opts) {
  if (process.env.YOUTUBE_API_KEY) {
    const videos = await fetchViaApi(query, opts);
    if (videos.length) return { videos, source: 'youtube-api' };
  }
  try {
    const videos = await fetchViaInnerTube(query, opts);
    if (videos.length) return { videos, source: 'youtube' };
  } catch { /* fall through to HTML parsing */ }
  const html = await fetchText(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`);
  const videos = parseYouTubeResults(html, opts);
  if (!videos.length) throw new Error('No catalogue results parsed');
  return { videos, source: 'youtube' };
}

/**
 * Get catalogue videos for a category or a free-text search.
 * Never throws: falls back to the demo catalogue with source 'demo'.
 */
async function getCatalogue({ category = 'trending', query = '' } = {}) {
  const cat = CATEGORIES[category] ? category : 'trending';
  const q = String(query || '').trim().slice(0, 120);
  const effectiveQuery = q || CATEGORIES[cat].query;
  const key = `${cat}|${effectiveQuery.toLowerCase()}`;

  if (process.env.VIBEROOM_BROWSE_SOURCE === 'demo') {
    return { videos: demoResults({ category: cat, query: q }), source: 'demo', category: cat, query: q, cached: false };
  }

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    return { ...hit.value, cached: true };
  }
  if (inflight.has(key)) return inflight.get(key);

  const promise = (async () => {
    try {
      const { videos, source } = await fetchLive(effectiveQuery, { category: cat });
      const value = { videos, source, category: cat, query: q, cached: false };
      cache.set(key, { at: Date.now(), value });
      return value;
    } catch {
      // Offline / blocked upstream: serve demo catalogue, clearly labelled.
      return { videos: demoResults({ category: cat, query: q }), source: 'demo', category: cat, query: q, cached: false };
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}

function clearCatalogueCache() {
  cache.clear();
  inflight.clear();
}

module.exports = {
  CATEGORIES,
  DEMO_CATALOGUE,
  demoResults,
  parseYouTubeResults,
  parseInnerTube,
  getCatalogue,
  clearCatalogueCache,
};
