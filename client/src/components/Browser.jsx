import { useCallback, useEffect, useRef, useState } from 'react';
import { classifyBrowserInput, isBlockedHost } from '../lib/browser';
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
  const [blocked, setBlocked] = useState(false);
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
    setBlocked(current.kind === 'page' && isBlockedHost(current.url));
    setLoading(current.kind === 'page');
    clearTimeout(loadTimer.current);
    if (current.kind === 'page' && !isBlockedHost(current.url)) {
      loadTimer.current = setTimeout(() => setBlocked(true), 9000);
    }
    // 'search' entries render the Google-style Search component below.
    return () => clearTimeout(loadTimer.current);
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

          {current.kind === 'page' && (
            <div>
              {blocked && (
                <div className="flex flex-wrap items-center gap-3 border-b border-amber-400/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" role="alert">
                  <span className="min-w-0 flex-1">🚫 This site blocks opening inside other apps, so it may stay blank here.</span>
                  <a className="btn-primary shrink-0 !py-2" href={current.url} target="_blank" rel="noopener noreferrer">Open in Browser ↗</a>
                </div>
              )}
              <iframe
                key={`${current.url}-${reloadKey}`}
                title="Built-in browser page"
                src={current.url}
                className="h-[65vh] w-full bg-white"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                referrerPolicy="strict-origin-when-cross-origin"
                onLoad={() => { setLoading(false); clearTimeout(loadTimer.current); }}
              />
              <p className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-xs text-zinc-500">
                <span className="min-w-0 flex-1 truncate">{current.url} · Page blank? The site may block embedding.</span>
                <a className="font-bold text-purple-300 hover:text-purple-200" href={current.url} target="_blank" rel="noopener noreferrer">Open in Browser ↗</a>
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
