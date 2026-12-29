// Server-side iframe-embedding check for the built-in Browser.
//
// We only READ the site's own embedding headers (X-Frame-Options /
// CSP frame-ancestors) so the UI can show a proper error screen
// instead of Chrome's blank "Refused to connect" page. Nothing here
// bypasses those restrictions: blocked sites are never framed, the
// user gets an Open External Browser button instead.

const dns = require('dns').promises;
const net = require('net');

const cache = new Map(); // url -> {at, result}
const CACHE_MS = 10 * 60 * 1000;

/** Client origins allowed to frame-check against CSP host lists. */
function clientOrigins() {
  return String(process.env.CLIENT_ORIGIN || '')
    .split(',').map((o) => o.trim()).filter(Boolean);
}

/**
 * Decide embeddability from response headers.
 * @returns {{embeddable: boolean|null, reason: string}}
 *   true = no restriction found, false = site forbids framing us,
 *   null = could not tell (caller may try, with a timeout fallback).
 */
function evaluateEmbedHeaders(headers, pageUrl, origins = clientOrigins()) {
  const get = (name) => {
    if (!headers) return '';
    if (typeof headers.get === 'function') return headers.get(name) || '';
    return headers[name] || headers[name.toLowerCase()] || '';
  };

  const xfo = String(get('x-frame-options')).trim().toUpperCase();
  if (xfo.includes('DENY')) return { embeddable: false, reason: 'x-frame-options-deny' };
  if (xfo.includes('SAMEORIGIN')) {
    // Only the site itself may frame it; we are a different origin.
    return { embeddable: false, reason: 'x-frame-options-sameorigin' };
  }

  const csp = String(get('content-security-policy'));
  const directive = csp.split(';').map((d) => d.trim())
    .find((d) => d.toLowerCase().startsWith('frame-ancestors'));
  if (directive) {
    const sources = directive.split(/\s+/).slice(1).map((s) => s.toLowerCase());
    if (sources.includes("'none'")) return { embeddable: false, reason: 'csp-frame-ancestors-none' };
    if (sources.includes('*') || sources.includes('https:')) {
      return { embeddable: true, reason: 'csp-allows' };
    }
    const allowed = sources.some((src) => origins.some((origin) => {
      try {
        const o = new URL(origin);
        return src === o.origin.toLowerCase()
          || src === o.hostname.toLowerCase()
          || (src.startsWith('*.') && o.hostname.endsWith(src.slice(1)));
      } catch { return false; }
    }));
    if (!allowed) return { embeddable: false, reason: 'csp-frame-ancestors-restricted' };
    return { embeddable: true, reason: 'csp-allows' };
  }

  void pageUrl;
  return { embeddable: true, reason: 'no-restriction' };
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
      || a >= 224;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return lower === '::1' || lower === '::'
      || lower.startsWith('fe8') || lower.startsWith('fe9')
      || lower.startsWith('fea') || lower.startsWith('feb')
      || lower.startsWith('fc') || lower.startsWith('fd')
      || lower.startsWith('::ffff:127.') || lower.startsWith('::ffff:10.')
      || lower.startsWith('::ffff:192.168.');
  }
  return true; // unparseable -> treat as unsafe
}

/** Validate a URL for the embed check (SSRF guard). Throws on unsafe. */
async function validateCheckUrl(raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { throw new Error('Invalid URL'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) URLs can be checked');
  if (u.username || u.password) throw new Error('URLs with credentials are not allowed');
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local addresses cannot be checked');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private addresses cannot be checked');
  } else {
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
      throw new Error('Host resolves to a private address');
    }
  }
  return u;
}

/**
 * Check whether `rawUrl` may be framed. Follows up to 5 redirects,
 * re-validating each hop. Network failure -> embeddable:null (unknown),
 * never a fake "allowed".
 */
async function checkEmbeddable(rawUrl, fetchImpl = fetch) {
  const key = String(rawUrl || '');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.result;

  // http pages cannot be framed by an https app (mixed content);
  // answer before DNS so this never depends on network reachability.
  try {
    const parsed = new URL(key);
    if (parsed.protocol === 'http:') {
      const host = parsed.hostname.toLowerCase();
      if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')
        || (net.isIP(host) && isPrivateIp(host))) throw new Error('Local addresses cannot be checked');
      const result = { embeddable: false, reason: 'insecure-http', url: parsed.toString() };
      cache.set(key, { at: Date.now(), result });
      return result;
    }
  } catch (err) {
    if (err.message.includes('cannot be checked')) throw err;
    /* fall through to full validation for the real error */
  }

  let url = await validateCheckUrl(key);

  let result = { embeddable: null, reason: 'unreachable', url: url.toString() };
  for (let hop = 0; hop <= 5; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let res;
    try {
      res = await fetchImpl(url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'user-agent': 'VibeRoomBrowser/1.0 (+embed-check)', accept: 'text/html' },
      });
    } catch {
      clearTimeout(timer);
      break; // unreachable / timeout -> unknown
    }
    clearTimeout(timer);
    try { await res.body?.cancel(); } catch { /* body already gone */ }

    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = await validateCheckUrl(new URL(res.headers.get('location'), url).toString());
      if (url.protocol === 'http:') {
        result = { embeddable: false, reason: 'insecure-http', url: url.toString() };
        break;
      }
      continue;
    }
    result = { ...evaluateEmbedHeaders(res.headers, url), url: url.toString(), status: res.status };
    break;
  }

  cache.set(key, { at: Date.now(), result });
  return result;
}

module.exports = { evaluateEmbedHeaders, isPrivateIp, validateCheckUrl, checkEmbeddable };
