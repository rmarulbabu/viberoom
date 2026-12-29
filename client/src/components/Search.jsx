import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/utils';
import { Spinner, Skeleton, ErrorBanner } from './ui';
import { WatchInRoomSheet } from './Browse';

export const SEARCH_TABS = [
  { id: 'all', label: 'All' },
  { id: 'videos', label: 'Videos' },
  { id: 'images', label: 'Images' },
  { id: 'news', label: 'News' },
];

/**
 * Google-style search: big bar, All/Videos/Images/News tabs, real result
 * cards from /api/search, pagination. Video results get Watch Together
 * (room sheet, or immediate in-room via onSelectVideo). Web/news results
 * open in the built-in browser when onOpenPage is given, else externally.
 */
export default function Search({
  token, notify, onOpenRoom, onSelectVideo = null, onOpenPage = null,
  initialQuery = '', initialType = 'all', compact = false,
}) {
  const [query, setQuery] = useState(initialQuery);
  const [submitted, setSubmitted] = useState(initialQuery);
  const [type, setType] = useState(initialType);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const inputRef = useRef(null);
  const seq = useRef(0);

  const load = useCallback(async (q, t, p) => {
    if (!q.trim()) { setData(null); return; }
    const id = ++seq.current;
    setError('');
    setData(null);
    try {
      const params = new URLSearchParams({ q: q.trim(), type: t, page: String(p) });
      const res = await api(`/api/search?${params}`, { token });
      if (id !== seq.current) return;
      setData(res);
    } catch (err) {
      if (id !== seq.current) return;
      setData({ results: [], hasNext: false });
      setError(err.message);
    }
  }, [token]);

  useEffect(() => { load(submitted, type, page); }, [submitted, type, page, load]);
  useEffect(() => { if (!compact) inputRef.current?.focus(); }, [compact]);

  function submit(e) {
    e.preventDefault();
    setPage(1);
    setSubmitted(query.trim());
  }
  function pickTab(id) { setType(id); setPage(1); }

  function watch(video) {
    const v = {
      sourceType: video.sourceType || (video.videoId ? 'youtube' : 'direct'),
      videoId: video.videoId || null,
      url: video.sourceType === 'direct' ? video.url : null,
      title: video.title,
      thumbnail: video.thumbnail || '',
      channel: video.channel || video.site || '',
      duration: video.duration || '',
    };
    if (onSelectVideo) onSelectVideo(v);
    else setSelected(v);
  }

  const results = data?.results || [];
  const searched = Boolean(submitted.trim());

  return (
    <section aria-label="VibeRoom Search" className={compact ? '' : 'animate-fade-up'}>
      {!compact && (
        <div className={`text-center ${searched ? 'py-2' : 'py-10 sm:py-16'}`}>
          <h2 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
            Vibe<span className="gradient-text">Room</span>{' '}
            <span className="text-zinc-300">Search</span>
          </h2>
          {!searched && (
            <p className="mx-auto mt-3 max-w-xl text-sm text-zinc-400">
              Search websites, videos, images and news — then watch any video together, in sync.
            </p>
          )}
        </div>
      )}

      <form onSubmit={submit} role="search" className={`mx-auto flex w-full max-w-2xl gap-2 ${compact ? '' : 'mt-5'}`}>
        <label className="sr-only" htmlFor="vibe-search">Search the web and videos</label>
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden="true">🔍</span>
          <input
            id="vibe-search"
            ref={inputRef}
            className="input !rounded-full !py-3.5 !pl-11 !pr-11 shadow-card"
            value={query}
            maxLength={160}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search websites, videos, images, news…"
            autoComplete="off"
          />
          {query && (
            <button type="button" aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full px-2 py-1 text-zinc-500 hover:text-white"
              onClick={() => { setQuery(''); setSubmitted(''); setPage(1); }}>
              ✕
            </button>
          )}
        </div>
        <button type="submit" className="btn-primary shrink-0 !rounded-full !px-6">Search</button>
      </form>

      {searched && (
        <div className="mx-auto mt-5 flex w-full max-w-3xl gap-1 border-b border-white/10" role="tablist" aria-label="Search categories">
          {SEARCH_TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={type === t.id}
              onClick={() => pickTab(t.id)}
              className={`rounded-t-xl px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-4 focus:ring-purple-500/25 ${
                type === t.id
                  ? 'border-b-2 border-fuchsia-400 text-fuchsia-300'
                  : 'text-zinc-400 hover:text-white'
              }`}>
              {t.label}
            </button>
          ))}
          {data?.source && data.source !== 'none' && (
            <span className="ml-auto hidden self-center text-[11px] text-zinc-600 sm:block">
              via {data.source}
            </span>
          )}
        </div>
      )}

      <div className="mx-auto mt-4 w-full max-w-3xl"><ErrorBanner>{error}</ErrorBanner></div>
      {data?.note && (
        <p className="mx-auto mt-4 w-full max-w-3xl rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200" role="alert">
          {data.note}
        </p>
      )}

      {searched && data === null ? (
        <div className="mx-auto mt-6 w-full max-w-3xl space-y-4" aria-label="Searching">
          <p className="flex items-center gap-2 text-sm text-zinc-400">
            <Spinner className="h-4 w-4 text-purple-300" /> Searching {type === 'all' ? 'the web' : type} for “{submitted}”…
          </p>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-full" /></div>
          ))}
        </div>
      ) : searched && results.length === 0 ? (
        <div className="glass mx-auto mt-6 w-full max-w-3xl rounded-3xl border-dashed p-10 text-center">
          <div className="text-4xl" aria-hidden="true">🔍</div>
          <p className="mt-3 font-display text-lg font-bold">No results for “{submitted}”</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">
            Try different words, or another tab above.
          </p>
          <button type="button" className="btn-ghost mt-5" onClick={() => load(submitted, type, page)}>↻ Try again</button>
        </div>
      ) : searched ? (
        <>
          {type === 'images' ? (
            <ul className="mx-auto mt-6 grid w-full max-w-5xl grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {results.map((r, i) => (
                <li key={`${r.image}-${i}`} className="animate-fade-up" style={{ animationDelay: `${Math.min(i, 11) * 40}ms` }}>
                  <a href={r.url} target="_blank" rel="noopener noreferrer"
                    className="glass group block overflow-hidden rounded-2xl bg-[#120b22]/70 transition hover:border-purple-400/50">
                    <img src={r.thumbnail || r.image} alt={r.title} loading="lazy"
                      className="aspect-[4/3] w-full object-cover transition group-hover:scale-105"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    <span className="block p-3">
                      <span className="line-clamp-2 block text-xs font-semibold">{r.title}</span>
                      <span className="mt-1 block truncate text-[11px] text-zinc-500">{r.site}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="mx-auto mt-2 w-full max-w-3xl divide-y divide-white/[0.06]">
              {results.map((r, i) => (
                <li key={`${r.url}-${i}`} className="animate-fade-up py-4" style={{ animationDelay: `${Math.min(i, 11) * 40}ms` }}>
                  <div className="flex gap-4">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-xs text-zinc-400">
                        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-purple-500/20 text-[11px]" aria-hidden="true">
                          {r.type === 'video' ? '▶' : r.type === 'news' ? '📰' : '🌐'}
                        </span>
                        <span className="truncate font-semibold text-zinc-300">{r.site || r.channel}</span>
                        <span className="truncate text-zinc-600">{r.url}</span>
                      </p>
                      {onOpenPage && r.type !== 'video' ? (
                        <button type="button" onClick={() => onOpenPage(r.url)}
                          className="mt-1.5 block text-left font-display text-lg font-bold leading-snug text-purple-200 hover:underline">
                          {r.title}
                        </button>
                      ) : (
                        <a href={r.url} target="_blank" rel="noopener noreferrer"
                          className="mt-1.5 block font-display text-lg font-bold leading-snug text-purple-200 hover:underline">
                          {r.title}
                        </a>
                      )}
                      {r.description && (
                        <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-zinc-400">{r.description}</p>
                      )}
                      <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-500">
                        {r.channel && <span>{r.channel}</span>}
                        {r.duration && <span>· {r.duration}</span>}
                        {r.views && <span>· {r.views}</span>}
                        {r.published && <span>· {r.published}</span>}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {(r.videoId || r.sourceType === 'direct') && (
                          <button type="button" className="btn-primary !px-4 !py-2 text-sm" onClick={() => watch(r)}>
                            ▶ Watch Together
                          </button>
                        )}
                        <a href={r.url} target="_blank" rel="noopener noreferrer" className="btn-ghost !px-4 !py-2 text-sm">
                          Open ↗
                        </a>
                      </div>
                    </div>
                    {r.thumbnail && (
                      <img src={r.thumbnail} alt="" loading="lazy"
                        className="hidden aspect-video w-36 shrink-0 rounded-2xl object-cover sm:block"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <nav className="mx-auto mt-6 flex w-full max-w-3xl items-center justify-center gap-3" aria-label="Search pages">
            <button type="button" className="btn-ghost !rounded-full" disabled={page <= 1}
              onClick={() => setPage(page - 1)}>← Previous</button>
            <span className="text-sm font-semibold text-zinc-400">Page {page}</span>
            <button type="button" className="btn-ghost !rounded-full" disabled={!data.hasNext}
              onClick={() => setPage(page + 1)}>Next →</button>
          </nav>
        </>
      ) : !compact ? (
        <div className="mx-auto mt-8 flex max-w-2xl flex-wrap justify-center gap-2">
          {['Tamil songs', 'Movie trailers', 'Lofi music', 'Chennai news', 'Space videos'].map((s) => (
            <button key={s} type="button" className="btn-ghost !rounded-full"
              onClick={() => { setQuery(s); setPage(1); setSubmitted(s); }}>
              🔍 {s}
            </button>
          ))}
        </div>
      ) : null}

      {selected && !onSelectVideo && (
        <WatchInRoomSheet token={token} video={selected} notify={notify}
          onClose={() => setSelected(null)} onOpenRoom={onOpenRoom} />
      )}
    </section>
  );
}
