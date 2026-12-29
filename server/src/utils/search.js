'use strict';

/**
 * Google-style search backend.
 *
 * Sources (server-side only; keys never reach the frontend):
 *  1. Google Programmable Search (GOOGLE_SEARCH_API_KEY + GOOGLE_SEARCH_CX)
 *  2. Bing Web Search API v7 (BING_SEARCH_API_KEY)
 *  3. Public search pages parsed server-side: Bing web/news/images,
 *     DuckDuckGo HTML (web) + DuckDuckGo image JSON when not challenged.
 *  Videos reuse the Browse catalogue (YouTube API / InnerTube / HTML).
 *
 * No fake results: when every upstream fails the result list is empty
 * with an explanatory `note`. Results cached 5 minutes.
 */

const { getCatalogue } = require('./catalogue');

const TYPES = ['all', 'videos', 'images', 'news'];
const PAGE_SIZE = 10;
const CACHE_TTL_MS = Number(process.env.SEARCH_CACHE_TTL_MS) || 5 * 60 * 1000;
const cache = new Map();
const inflight = new Map();

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}
const stripTags = (s) => decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const safeUrl = (url) => {
  try {
    const u = new URL(decodeEntities(url));
    return /^https?:$/.test(u.protocol) && !u.username ? u.toString() : '';
  } catch { return ''; }
};

/** Bing wraps result links in /ck/a?...&u=a1<base64url>. Decode to real URL. */
function decodeBingRedirect(url) {
  try {
    const u = new URL(decodeEntities(url), 'https://www.bing.com');
    const enc = u.searchParams.get('u');
    if (u.pathname.startsWith('/ck/') && enc && enc.startsWith('a1')) {
      const b64 = enc.slice(2).replace(/-/g, '+').replace(/_/g, '/');
      return Buffer.from(b64, 'base64').toString('utf8');
    }
    return u.toString();
  } catch { return ''; }
}

/** DuckDuckGo wraps links in //duckduckgo.com/l/?uddg=<encoded>. */
function decodeDdgRedirect(url) {
  try {
    const u = new URL(decodeEntities(url), 'https://duckduckgo.com');
    return u.searchParams.get('uddg') || u.toString();
  } catch { return ''; }
}

function parseBingWeb(html) {
  const results = [];
  for (const m of String(html || '').matchAll(/<li class="b_algo"[^>]*>([\s\S]*?)<\/li>/g)) {
    const block = m[1];
    const link = block.match(/<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const url = safeUrl(decodeBingRedirect(link[1]));
    const title = stripTags(link[2]);
    if (!url || !title) continue;
    const snippet = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    results.push({
      type: 'web', title, url, site: hostOf(url),
      description: snippet ? stripTags(snippet[1]).slice(0, 300) : '',
    });
  }
  return results;
}

function parseDdgWeb(html) {
  const results = [];
  const re = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>(?:[\s\S]*?<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>)?/g;
  for (const m of String(html || '').matchAll(re)) {
    const url = safeUrl(decodeDdgRedirect(m[1]));
    const title = stripTags(m[2]);
    if (!url || !title) continue;
    results.push({
      type: 'web', title, url, site: hostOf(url),
      description: m[3] ? stripTags(m[3]).slice(0, 300) : '',
    });
  }
  return results;
}

function parseBingNews(html) {
  const results = [];
  const seen = new Set();
  const re = /<a([^>]*class="title"[^>]*)>([\s\S]*?)<\/a>/g;
  const snippets = [...String(html || '').matchAll(/class="snippet"[^>]*>([\s\S]*?)<\/div>/g)]
    .map((m) => stripTags(m[1]));
  let i = 0;
  for (const m of String(html || '').matchAll(re)) {
    const href = m[1].match(/href="([^"]+)"/);
    const author = m[1].match(/data-author="([^"]*)"/);
    const url = safeUrl(decodeBingRedirect(href ? href[1] : ''));
    const title = stripTags(m[2]);
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    results.push({
      type: 'news', title, url, site: author ? decodeEntities(author[1]) : hostOf(url),
      description: (snippets[i] || '').slice(0, 300),
    });
    i += 1;
  }
  return results;
}

function parseBingImages(html) {
  const results = [];
  const seen = new Set();
  // Each result anchor carries an HTML-escaped JSON blob in `m="{...}"`.
  for (const m of String(html || '').matchAll(/class="iusc"[^>]*\sm="([^"]+)"/g)) {
    try {
      const data = JSON.parse(decodeEntities(m[1]));
      const image = safeUrl(data.murl || '');
      const page = safeUrl(data.purl || '');
      if (!image || seen.has(image)) continue;
      seen.add(image);
      results.push({
        type: 'image',
        title: stripTags(data.t || '') || hostOf(page || image),
        url: page || image,
        site: hostOf(page || image),
        description: '',
        thumbnail: safeUrl(data.turl || '') || image,
        image,
      });
    } catch { /* skip malformed blob */ }
  }
  return results;
}

function parseDdgImages(data) {
  return ((data && data.results) || [])
    .map((r) => ({
      type: 'image',
      title: stripTags(r.title || '') || hostOf(r.url || ''),
      url: safeUrl(r.url || ''),
      site: hostOf(r.url || ''),
      description: '',
      thumbnail: safeUrl(r.thumbnail || r.image || ''),
      image: safeUrl(r.image || ''),
    }))
    .filter((r) => r.image && r.url);
}

async function fetchText(url, { headers = {}, timeoutMs = 12000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', ...headers },
    });
    if (res.status === 429) { const e = new Error('Search provider rate limit'); e.status = 429; throw e; }
    if (!res.ok) throw new Error(`Upstream ${res.status}`);
    return await res.text();
  } finally { clearTimeout(timer); }
}

/** Official Google Programmable Search, when configured. */
async function viaGoogle(query, type, page) {
  const key = process.env.GOOGLE_SEARCH_API_KEY;
  const cx = process.env.GOOGLE_SEARCH_CX;
  if (!key || !cx) return null;
  const params = new URLSearchParams({
    key, cx, q: type === 'news' ? `${query} news` : query,
    num: String(PAGE_SIZE), start: String((page - 1) * PAGE_SIZE + 1),
  });
  if (type === 'images') params.set('searchType', 'image');
  const data = JSON.parse(await fetchText(`https://www.googleapis.com/customsearch/v1?${params}`));
  return (data.items || []).map((item) => ({
    type: type === 'images' ? 'image' : type === 'news' ? 'news' : 'web',
    title: item.title || '',
    url: safeUrl(item.link || ''),
    site: item.displayLink || hostOf(item.link || ''),
    description: String(item.snippet || '').slice(0, 300),
    thumbnail: item.image?.thumbnailLink || item.pagemap?.cse_thumbnail?.[0]?.src || '',
    image: item.image?.contextLink ? item.link : '',
  })).filter((r) => r.url && r.title);
}

/** Official Bing Search API v7, when configured. */
async function viaBingApi(query, type, page) {
  const key = process.env.BING_SEARCH_API_KEY;
  if (!key) return null;
  const endpoint = { all: 'search', images: 'images/search', news: 'news/search', videos: 'videos/search' }[type];
  const params = new URLSearchParams({
    q: query, count: String(PAGE_SIZE), offset: String((page - 1) * PAGE_SIZE), mkt: 'en-IN',
  });
  const data = JSON.parse(await fetchText(`https://api.bing.microsoft.com/v7.0/${endpoint}?${params}`, {
    headers: { 'Ocp-Apim-Subscription-Key': key },
  }));
  if (type === 'images') {
    return (data.value || []).map((v) => ({
      type: 'image', title: v.name || '', url: safeUrl(v.hostPageUrl || ''),
      site: hostOf(v.hostPageUrl || ''), description: '',
      thumbnail: safeUrl(v.thumbnailUrl || ''), image: safeUrl(v.contentUrl || ''),
    })).filter((r) => r.image);
  }
  if (type === 'news') {
    return (data.value || []).map((v) => ({
      type: 'news', title: v.name || '', url: safeUrl(v.url || ''),
      site: v.provider?.[0]?.name || hostOf(v.url || ''),
      description: String(v.description || '').slice(0, 300),
      thumbnail: safeUrl(v.image?.thumbnail?.contentUrl || ''),
    })).filter((r) => r.url);
  }
  if (type === 'videos') {
    return (data.value || []).map((v) => {
      const yt = String(v.contentUrl || '').match(/[?&]v=([A-Za-z0-9_-]{11})/);
      return {
        type: 'video', title: v.name || '', url: safeUrl(v.contentUrl || ''),
        site: v.publisher?.[0]?.name || hostOf(v.contentUrl || ''),
        description: String(v.description || '').slice(0, 300),
        thumbnail: safeUrl(v.thumbnailUrl || ''),
        videoId: yt ? yt[1] : null, sourceType: yt ? 'youtube' : null,
        duration: v.duration || '', channel: v.publisher?.[0]?.name || '',
      };
    }).filter((r) => r.url);
  }
  return (data.webPages?.value || []).map((v) => ({
    type: 'web', title: v.name || '', url: safeUrl(v.url || ''),
    site: hostOf(v.url || ''), description: String(v.snippet || '').slice(0, 300),
  })).filter((r) => r.url);
}

async function viaPublicPages(query, type, page) {
  const first = (page - 1) * PAGE_SIZE + 1;
  const q = encodeURIComponent(query);
  if (type === 'images') {
    const html = await fetchText(`https://www.bing.com/images/search?q=${q}&first=${first}`);
    const results = parseBingImages(html);
    if (results.length) return { results, source: 'bing-images' };
    throw new Error('No image results parsed');
  }
  if (type === 'news') {
    const html = await fetchText(`https://www.bing.com/news/search?q=${q}&first=${first}`);
    const results = parseBingNews(html);
    if (results.length) return { results, source: 'bing-news' };
    throw new Error('No news results parsed');
  }
  // Web: Bing first (reliable), DuckDuckGo HTML as fallback.
  try {
    const html = await fetchText(`https://www.bing.com/search?q=${q}&first=${first}`);
    const results = parseBingWeb(html);
    if (results.length) return { results, source: 'bing' };
  } catch { /* fall through */ }
  const html = await fetchText(`https://html.duckduckgo.com/html/?q=${q}`);
  const results = parseDdgWeb(html);
  if (results.length) return { results: results.slice(0, PAGE_SIZE), source: 'duckduckgo' };
  throw new Error('No web results parsed');
}

async function viaVideos(query, page) {
  const apiResults = await viaBingApi(query, 'videos', page).catch(() => null);
  if (apiResults && apiResults.length) return { results: apiResults, source: 'bing-api' };
  const { videos, source } = await getCatalogue({ category: 'trending', query });
  if (source === 'demo') {
    // Demo catalogue is not a search result — never present it as one.
    return { results: [], source: 'unavailable', note: 'Video search is unavailable right now. Try again in a moment.' };
  }
  const start = (page - 1) * PAGE_SIZE;
  return {
    results: videos.slice(start, start + PAGE_SIZE).map((v) => ({ type: 'video', site: 'YouTube', ...v })),
    source,
    hasNext: videos.length > start + PAGE_SIZE,
  };
}

async function runSearch({ query, type, page }) {
  if (type === 'videos') return viaVideos(query, page);
  for (const attempt of [viaGoogle, viaBingApi]) {
    try {
      const results = await attempt(query, type, page);
      if (results && results.length) {
        return { results, source: attempt === viaGoogle ? 'google-api' : 'bing-api' };
      }
    } catch (err) {
      if (err.status === 429) throw err;
    }
  }
  return viaPublicPages(query, type, page);
}

/**
 * Search with cache + in-flight dedupe. Never fabricates results:
 * upstream failure -> empty list with a note.
 */
async function search({ query, type = 'all', page = 1 } = {}) {
  const q = String(query || '').trim().slice(0, 160);
  const t = TYPES.includes(type) ? type : 'all';
  const p = Math.min(Math.max(1, Number(page) || 1), 10);
  if (!q) return { results: [], source: 'none', type: t, query: q, page: p, hasNext: false };
  const key = `${t}|${p}|${q.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...hit.value, cached: true };
  if (inflight.has(key)) return inflight.get(key);
  const promise = (async () => {
    try {
      const { results, source, note, hasNext } = await runSearch({ query: q, type: t, page: p });
      const value = {
        results: results.slice(0, PAGE_SIZE), source, type: t, query: q, page: p,
        hasNext: hasNext !== undefined ? hasNext : results.length >= PAGE_SIZE,
        ...(note ? { note } : {}), cached: false,
      };
      if (value.results.length) cache.set(key, { at: Date.now(), value });
      return value;
    } catch (err) {
      return {
        results: [], source: 'unavailable', type: t, query: q, page: p, hasNext: false,
        note: err.status === 429
          ? 'Search is rate-limited right now. Wait a minute and try again.'
          : 'Search could not reach its provider right now. Try again in a moment.',
        cached: false,
      };
    } finally { inflight.delete(key); }
  })();
  inflight.set(key, promise);
  return promise;
}

function clearSearchCache() { cache.clear(); inflight.clear(); }

module.exports = {
  TYPES, PAGE_SIZE, search, clearSearchCache,
  parseBingWeb, parseDdgWeb, parseBingNews, parseBingImages, parseDdgImages,
  decodeBingRedirect, decodeDdgRedirect,
};
