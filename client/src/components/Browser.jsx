import { useCallback, useEffect, useRef, useState } from 'react';
import { classifyBrowserInput, embedReasonText, isBlockedHost, siteLabel } from '../lib/browser';
import { api } from '../lib/utils';
import { WatchInRoomSheet } from './Browse';
import Search from './Search';

const HOME = { kind: 'home', label: 'viberoom://home' };
const SHORTCUTS = [
  { label: '🔥 Trending videos', action: { kind: 'search', query: '' } },
  { label: '🎵 Music', action: { kind: 'search', query: 'music videos' } },
  { label: '🎬 Movie trailers', action: { kind: 'search', query: 'movie trailers' } },
  { label: '📚 Wikipedia', action: { kind: 'page', url: 'https://en.wikipedia.org' } },
  { label: '🎞️ Internet Archive', action: { kind: 'page', url: 'https://archive.org' } },
];

/**
 * Built-in browser: address/search bar, back/forward/refresh/home,
 * sandboxed iframe for sites that allow embedding, friendly blocked
 * error + Open in Browser, YouTube/direct videos convert to
 * Watch Together. Words search the existing video catalogue.
 * onSelectVideo (in-room) plays immediately; otherwise a room sheet.
 */
export default function Browser({ token, notify, onOpenRoom, onSelectVideo = null }) {
  const [history, setHistory] = useState([HOME]);
  const [index, setIndex] = useState(0);
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(false);
  // Page embed state: checking | loading | ready | blocked
  const [pageState, setPageState] = useState('checking');
  const [blockReason, setBlockReason] = useState('known-blocker');
  const [selected, setSelected] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const loadTimer = useRef(null);
  const current = history[index];

  const go = useCallback((entry) => {
    setHistory((h) => [...h.slice(0, index + 1), entry]);
    setIndex(index + 1);
  }, [index]);

  useEffect(() => {
    setAddress(current.kind === 'page' ? current.url
      : current.kind === 'search' ? current.query
      : current.kind === 'video' ? (current.video.url || `https://www.youtube.com/watch?v=${current.video.videoId}`)
      : '');
    clearTimeout(loadTimer.current);
    if (current.kind !== 'page') { setLoading(false); return undefined; }

    // Known blockers: error screen immediately, never frame them.
    if (isBlockedHost(current.url)) {
      setBlockReason('known-blocker');
      setPageState('blocked');
      setLoading(false);
      return undefined;
    }

    // Ask the server to read the site's embedding headers first, so a
    // refused page becomes our dark error screen, not Chrome's blank
    // "Refused to connect" page. Unknown -> try framing with a timeout.
    let cancelled = false;
    setPageState('checking');
    setLoading(true);
    api(`/api/browser/check?url=${encodeURIComponent(current.url)}`, { token })
      .then((r) => {
        if (cancelled) return;
        if (r.embeddable === false) {
          setBlockReason(r.reason || 'blocked');
          setPageState('blocked');
          setLoading(false);
        } else {
          setPageState('loading');
          loadTimer.current = setTimeout(() => {
            setBlockReason('timeout');
            setPageState('blocked');
            setLoading(false);
          }, 7000);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setPageState('loading');
        loadTimer.current = setTimeout(() => {
          setBlockReason('timeout');
          setPageState('blocked');
          setLoading(false);
        }, 7000);
      });
    return () => { cancelled = true; clearTimeout(loadTimer.current); };
  }, [current, token, reloadKey]);

  function submit(e) {
    e.preventDefault();
    const c = classifyBrowserInput(address);
    if (c.kind === 'invalid') { notify('Enter a website, video link, or search words.', 'error'); return; }
    if (c.kind === 'youtube-home') {
      go({ kind: 'search', query: c.query });
      notify('YouTube opened as video search — pick one and Watch Together ▶', 'info');
      return;
    }
    if (c.kind === 'video') { go({ kind: 'video', video: c.video }); return; }
    go(c);
  }

  function watch(video) {
    if (onSelectVideo) onSelectVideo(video);
    else setSelected(video);
  }

  const btn = 'icon-btn !h-10 !w-10 shrink-0 text-base';

  return (
    <section aria-label="Built-in browser" className="animate-fade-up">
      <div className="glass overflow-hidden rounded-3xl shadow-card bg-[#100a20]/85">
        {/* browser chrome */}
        <div className="flex items-center gap-2 border-b border-white/10 bg-black/40 px-3 py-2.5">
          <span className="hidden gap-1.5 sm:flex" aria-hidden="true">
            <i className="h-3 w-3 rounded-full bg-red-400/80" /><i className="h-3 w-3 rounded-full bg-amber-400/80" /><i className="h-3 w-3 rounded-full bg-green-400/80" />
          </span>
          <button type="button" className={btn} disabled={index === 0} onClick={() => setIndex(index - 1)} aria-label="Back">←</button>
          <button type="button" className={btn} disabled={index >= history.length - 1} onClick={() => setIndex(index + 1)} aria-label="Forward">→</button>
          <button type="button" className={btn} onClick={() => setReloadKey((k) => k + 1)} aria-label="Refresh">↻</button>
          <button type="button" className={btn} onClick={() => go(HOME)} aria-label="Browser home">🏠</button>
          <form onSubmit={submit} className="min-w-0 flex-1" role="search">
            <label className="sr-only" htmlFor="browser-address">Website or search</label>
            <input
              id="browser-address"
              className="input !rounded-full !py-2.5"
              value={address}
              maxLength={2048}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Search the web, videos, or type a website…"
              autoComplete="off" autoCapitalize="off" spellCheck="false"
            />
          </form>
          <button type="button" className="btn-primary shrink-0 !rounded-full !px-4 !py-2.5" onClick={submit}>Go</button>
        </div>
        {loading && <div className="h-1 animate-pulse bg-gradient-to-r from-violet-500 to-fuchsia-500" aria-label="Loading" />}

        <div className="min-h-[55vh]">
          {current.kind === 'home' && (
            <div className="p-6 sm:p-10">
              <h2 className="font-display text-3xl font-extrabold">🌐 VibeRoom <span className="gradient-text">Browser</span></h2>
              <p className="mt-2 max-w-xl text-sm text-zinc-400">
                Search videos, paste a YouTube or .mp4/.webm link, or open a website.
                Video links become Watch Together — synced for everyone in your room.
                Sites like Netflix block embedding; those get an Open in Browser option.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                {SHORTCUTS.map((s) => (
                  <button key={s.label} type="button" className="btn-ghost !rounded-full" onClick={() => go(s.action)}>{s.label}</button>
                ))}
              </div>
            </div>
          )}

          {current.kind === 'search' && (
            <div className="p-4 sm:p-6">
              <Search
                key={current.query}
                token={token}
                notify={notify}
                onOpenRoom={onOpenRoom}
                onSelectVideo={onSelectVideo}
                onOpenPage={(url) => go({ kind: 'page', url })}
                initialQuery={current.query}
                initialType="videos"
                compact
              />
            </div>
          )}

          {current.kind === 'video' && (
            <div className="mx-auto max-w-2xl p-6 text-center sm:p-10">
              {current.video.thumbnail
                ? <img src={current.video.thumbnail} alt="" className="aspect-video w-full rounded-3xl object-cover shadow-card" />
                : <div className="grid aspect-video place-items-center rounded-3xl bg-black/50 text-6xl" aria-hidden="true">🎬</div>}
              <h3 className="mt-5 line-clamp-2 font-display text-xl font-bold">{current.video.title}</h3>
              <p className="mt-1 text-sm text-zinc-400">Ready to watch in sync with your room.</p>
              <button type="button" className="btn-primary mt-5 !px-8 !py-3.5 text-base" onClick={() => watch(current.video)}>
                ▶ Watch Together
              </button>
            </div>
          )}

          {current.kind === 'page' && pageState === 'blocked' && (
            <div className="grid min-h-[55vh] place-items-center bg-[#0b0618] p-6 text-center sm:p-10" role="alert">
              <div className="w-full max-w-md animate-fade-up">
                <div className="mx-auto grid h-20 w-20 place-items-center rounded-3xl bg-violet-500/15 text-4xl shadow-glow" aria-hidden="true">🚫</div>
                <h3 className="mt-5 font-display text-2xl font-extrabold">
                  {siteLabel(current.url)} can’t open inside VibeRoom
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">{embedReasonText(blockReason)}</p>
                <p className="mt-2 truncate text-xs text-zinc-600">{current.url}</p>
                <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
                  <a className="btn-primary !px-6 !py-3.5" href={current.url} target="_blank" rel="noopener noreferrer">
                    Open External Browser ↗
                  </a>
                  <button type="button" className="btn-ghost !px-6 !py-3.5"
                    onClick={() => go({ kind: 'search', query: siteLabel(current.url).replace(/\.(com|in|org|net|io|co).*$/, '') })}>
                    🔍 Search videos instead
                  </button>
                </div>
                <div className="mt-3 flex justify-center gap-2">
                  <button type="button" className="btn-ghost !py-2 text-sm" disabled={index === 0} onClick={() => setIndex(index - 1)}>← Back</button>
                  <button type="button" className="btn-ghost !py-2 text-sm" onClick={() => setReloadKey((k) => k + 1)}>↻ Try again</button>
                </div>
              </div>
            </div>
          )}

          {current.kind === 'page' && pageState !== 'blocked' && (
            <div className="relative bg-[#0b0618]">
              {pageState !== 'ready' && (
                <div className="absolute inset-0 z-10 grid min-h-[55vh] place-items-center bg-[#0b0618] p-6 text-center" aria-live="polite">
                  <div>
                    <div className="mx-auto h-12 w-12 animate-spin rounded-full border-4 border-violet-500/25 border-t-violet-400" aria-hidden="true" />
                    <p className="mt-4 font-display font-bold">Opening {siteLabel(current.url)}…</p>
                    <p className="mt-1 text-sm text-zinc-500">Checking the site allows in-app browsing</p>
                  </div>
                </div>
              )}
              {pageState === 'loading' || pageState === 'ready' ? (
                <iframe
                  key={`${current.url}-${reloadKey}`}
                  title="Built-in browser page"
                  src={current.url}
                  className={`h-[65vh] w-full bg-[#0b0618] transition-opacity duration-300 ${pageState === 'ready' ? 'opacity-100' : 'opacity-0'}`}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
                  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                  referrerPolicy="strict-origin-when-cross-origin"
                  onLoad={() => { setLoading(false); clearTimeout(loadTimer.current); setPageState('ready'); }}
                />
              ) : <div className="min-h-[55vh]" />}
              <p className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-xs text-zinc-500">
                <span className="min-w-0 flex-1 truncate">{current.url}</span>
                <button type="button" className="font-bold text-zinc-400 hover:text-zinc-200"
                  onClick={() => { setBlockReason('unreachable'); setPageState('blocked'); }}>
                  Page not showing?
                </button>
                <a className="font-bold text-purple-300 hover:text-purple-200" href={current.url} target="_blank" rel="noopener noreferrer">Open External Browser ↗</a>
              </p>
            </div>
          )}
        </div>
      </div>

      {selected && !onSelectVideo && (
        <WatchInRoomSheet token={token} video={selected} notify={notify}
          onClose={() => setSelected(null)} onOpenRoom={onOpenRoom} />
      )}
    </section>
  );
}
