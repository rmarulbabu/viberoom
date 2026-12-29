import { useCallback, useEffect, useRef, useState } from 'react';
import { api, normalizeRoom } from '../lib/utils';
import { Spinner, Skeleton, ErrorBanner } from './ui';

export const BROWSE_CATEGORIES = [
  { id: 'trending', label: '🔥 Trending' },
  { id: 'movies', label: '🎬 Movies' },
  { id: 'music', label: '🎵 Music' },
  { id: 'entertainment', label: '🎭 Entertainment' },
];

/**
 * Browse & Discover: thumbnail grid + search + categories.
 *
 * Modes:
 * - Page mode (default): selecting a video opens a "watch in room" sheet —
 *   pick one of your rooms or create a new one; the video is set on that
 *   room (synced for everyone) and you are taken into the room.
 * - In-room mode (`onSelectVideo` given): selecting hands the video to the
 *   room player immediately.
 */
export default function Browse({
  token,
  notify,
  onOpenRoom,
  onSelectVideo = null,
  initialQuery = '',
  autoFocusSearch = false,
  compact = false,
}) {
  const [category, setCategory] = useState('trending');
  const [query, setQuery] = useState(initialQuery);
  const [submittedQuery, setSubmittedQuery] = useState(initialQuery);
  const [videos, setVideos] = useState(null);
  const [source, setSource] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const searchRef = useRef(null);
  const requestSeq = useRef(0);

  const load = useCallback(async (cat, q) => {
    const seq = ++requestSeq.current;
    setError('');
    setVideos(null);
    try {
      const params = new URLSearchParams({ category: cat });
      if (q.trim()) params.set('q', q.trim());
      const data = await api(`/api/browse?${params.toString()}`, { token });
      if (seq !== requestSeq.current) return; // stale response
      setVideos(Array.isArray(data.videos) ? data.videos : []);
      setSource(data.source || '');
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setVideos([]);
      setError(err.message);
    }
  }, [token]);

  useEffect(() => { load(category, submittedQuery); }, [category, submittedQuery, load]);
  useEffect(() => { if (autoFocusSearch) searchRef.current?.focus(); }, [autoFocusSearch]);

  function submitSearch(e) {
    e.preventDefault();
    setSubmittedQuery(query.trim());
  }

  function pickCategory(id) {
    setCategory(id);
    setQuery('');
    setSubmittedQuery('');
  }

  function choose(video) {
    if (onSelectVideo) {
      onSelectVideo(video);
      return;
    }
    setSelected(video);
  }

  return (
    <section aria-label="Browse and discover videos">
      <div className={compact ? '' : 'animate-fade-up'}>
        <p className="text-sm font-semibold uppercase tracking-[.2em] text-purple-300/80">Browse &amp; Discover</p>
        <h2 className={`mt-2 font-display font-extrabold tracking-tight ${compact ? 'text-2xl' : 'text-4xl sm:text-5xl'}`}>
          Find something <span className="gradient-text">to watch together</span>
        </h2>
        <p className="mt-2 max-w-2xl text-sm text-zinc-400">
          Search or pick a category, tap a video, and it starts in your room — synced for everyone.
          YouTube links and direct .mp4 / .webm URLs still work inside the room too.
        </p>
      </div>

      <form onSubmit={submitSearch} className="mt-6 flex gap-2" role="search">
        <label className="sr-only" htmlFor="browse-search">Search videos by title</label>
        <input
          id="browse-search"
          ref={searchRef}
          className="input !rounded-2xl !py-3.5"
          value={query}
          maxLength={120}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search videos… e.g. Tamil songs, movie trailer, lofi"
          autoComplete="off"
        />
        <button type="submit" className="btn-primary shrink-0 !rounded-2xl">🔍 Search</button>
        {submittedQuery && (
          <button
            type="button"
            className="btn-ghost shrink-0 !rounded-2xl"
            onClick={() => { setQuery(''); setSubmittedQuery(''); }}
          >
            Clear
          </button>
        )}
      </form>

      <div className="nice-scroll mt-4 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Video categories">
        {BROWSE_CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={category === c.id && !submittedQuery}
            onClick={() => pickCategory(c.id)}
            className={`shrink-0 rounded-full px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-4 focus:ring-purple-500/25 ${
              category === c.id && !submittedQuery
                ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-glow'
                : 'border border-white/10 bg-white/[0.05] text-zinc-300 hover:bg-white/10'
            }`}
          >
            {c.label}
          </button>
        ))}
        {submittedQuery && (
          <span className="shrink-0 rounded-full bg-purple-500/15 px-4 py-2.5 text-sm font-semibold text-purple-200">
            Results for “{submittedQuery}”
          </span>
        )}
      </div>

      {source === 'demo' && videos && videos.length > 0 && (
        <p className="mt-4 rounded-xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
          Showing the built-in demo catalogue — the live catalogue could not be reached just now.
          Everything here still plays in sync in your room.
        </p>
      )}
      <div className="mt-4"><ErrorBanner>{error}</ErrorBanner></div>

      {videos === null ? (
        <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="Loading videos">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="space-y-3">
              <Skeleton className="aspect-video w-full" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-3 w-3/5" />
            </div>
          ))}
        </div>
      ) : videos.length === 0 ? (
        <div className="glass mt-6 rounded-3xl border-dashed p-10 text-center">
          <div className="text-4xl" aria-hidden="true">🎞️</div>
          <p className="mt-3 font-display text-lg font-bold">No videos found</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">
            Try a different search, or pick a category above.
          </p>
          <button type="button" className="btn-ghost mt-5" onClick={() => load(category, submittedQuery)}>
            ↻ Try again
          </button>
        </div>
      ) : (
        <ul className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {videos.map((video, i) => (
            <li key={video.videoId} className="animate-fade-up" style={{ animationDelay: `${Math.min(i, 11) * 50}ms` }}>
              <button
                type="button"
                onClick={() => choose(video)}
                className="glass group block w-full overflow-hidden rounded-3xl text-left shadow-card transition bg-[#120b22]/70
                  hover:-translate-y-1 hover:border-purple-400/50 hover:shadow-glow focus:outline-none focus:ring-4 focus:ring-purple-500/25"
                aria-label={`Watch ${video.title} in a room`}
              >
                <span className="relative block aspect-video overflow-hidden bg-black/60">
                  <img
                    src={video.thumbnail}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                  />
                  <span className="absolute inset-0 grid place-items-center bg-black/0 transition group-hover:bg-black/35">
                    <span className="grid h-14 w-14 scale-75 place-items-center rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-600 text-xl text-white opacity-0 shadow-glow transition group-hover:scale-100 group-hover:opacity-100" aria-hidden="true">▶</span>
                  </span>
                  {video.duration && (
                    <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                      {video.duration}
                    </span>
                  )}
                </span>
                <span className="block p-4">
                  <span className="line-clamp-2 block font-display text-[15px] font-bold leading-snug group-hover:text-purple-200">
                    {video.title}
                  </span>
                  {video.description && (
                    <span className="mt-1.5 line-clamp-2 block text-xs leading-relaxed text-zinc-400">
                      {video.description}
                    </span>
                  )}
                  <span className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-zinc-500">
                    {video.channel && <span className="font-semibold text-zinc-400">{video.channel}</span>}
                    {video.views && <span>· {video.views}</span>}
                    {video.published && <span>· {video.published}</span>}
                  </span>
                  <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-purple-500/15 px-3 py-1.5 text-xs font-bold text-purple-200">
                    ▶ Watch in room
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && !onSelectVideo && (
        <WatchInRoomSheet
          token={token}
          video={selected}
          notify={notify}
          onClose={() => setSelected(null)}
          onOpenRoom={onOpenRoom}
        />
      )}
    </section>
  );
}

export function WatchInRoomSheet({ token, video, notify, onClose, onOpenRoom }) {
  const [rooms, setRooms] = useState(null);
  const [roomsError, setRoomsError] = useState('');
  const [newRoomName, setNewRoomName] = useState('');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api('/api/rooms/mine', { token })
      .then((data) => {
        if (!cancelled) setRooms((data.rooms || []).map(normalizeRoom).filter(Boolean));
      })
      .catch((err) => {
        if (!cancelled) { setRooms([]); setRoomsError(err.message); }
      });
    return () => { cancelled = true; };
  }, [token]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function startInRoom(room) {
    setError('');
    setBusyId(room.id);
    try {
      await api(`/api/rooms/${room.id}/playback`, {
        method: 'POST',
        token,
        body: {
          playback: {
            sourceType: video.sourceType || 'youtube',
            videoId: video.videoId || null,
            url: video.url || null,
            title: video.title.slice(0, 120),
            position: 0,
            playing: true,
          },
        },
      });
      notify(`Now playing in “${room.name}”: ${video.title}`, 'success');
      onClose();
      onOpenRoom(room.id, room.code);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId('');
    }
  }

  async function createAndStart(e) {
    e.preventDefault();
    const name = newRoomName.trim() || `${video.title.slice(0, 40)} watch party`;
    setError('');
    setBusyId('new');
    try {
      const data = await api('/api/rooms', { method: 'POST', token, body: { name } });
      const room = normalizeRoom(data.room || data);
      if (!room?.id) throw new Error('Room created but the server response was incomplete.');
      await startInRoom(room);
    } catch (err) {
      setError(err.message);
      setBusyId('');
    }
  }

  return (
    <div className="fixed inset-0 z-[80] grid place-items-end bg-black/70 p-0 backdrop-blur-sm animate-fade-in sm:place-items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label={`Watch ${video.title} in a room`}
        className="glass max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl p-6 shadow-card animate-scale-in bg-[#140d26]/95 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex gap-4">
          <img src={video.thumbnail} alt="" className="aspect-video w-32 shrink-0 rounded-2xl object-cover sm:w-40" />
          <div className="min-w-0">
            <h3 className="line-clamp-3 font-display text-base font-bold leading-snug">{video.title}</h3>
            {video.channel && <p className="mt-1 text-xs text-zinc-400">{video.channel}{video.duration ? ` · ${video.duration}` : ''}</p>}
            <p className="mt-2 text-xs leading-relaxed text-zinc-500">
              Pick a room — the video starts there for everyone, in sync.
            </p>
          </div>
          <button type="button" className="icon-btn ml-auto" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <div className="mt-5"><ErrorBanner>{error || roomsError}</ErrorBanner></div>

        <h4 className="mt-5 text-xs font-semibold uppercase tracking-wider text-zinc-400">Your rooms</h4>
        {rooms === null ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-zinc-400">
            <Spinner className="h-4 w-4 text-purple-300" /> Loading your rooms…
          </p>
        ) : rooms.length === 0 ? (
          <p className="mt-3 text-sm text-zinc-400">No rooms yet — create one below and invite your people.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {rooms.map((room) => (
              <li key={room.id}>
                <button
                  type="button"
                  disabled={Boolean(busyId)}
                  onClick={() => startInRoom(room)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-left transition
                    hover:border-purple-400/50 hover:bg-purple-500/10 disabled:opacity-50 focus:outline-none focus:ring-4 focus:ring-purple-500/25"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-violet-600/70 to-fuchsia-600/70" aria-hidden="true">▶</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-display font-bold">{room.name}</span>
                    <span className="block text-xs text-zinc-500">
                      {room.code} · {room.participants.length} {room.participants.length === 1 ? 'person' : 'people'}
                      {room.playback?.title ? ` · Now: ${room.playback.title}` : ''}
                    </span>
                  </span>
                  {busyId === room.id && <Spinner className="h-4 w-4 text-purple-300" />}
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={createAndStart} className="mt-6 border-t border-white/10 pt-5">
          <label className="label" htmlFor="browse-new-room">Or create a new room</label>
          <div className="flex gap-2">
            <input
              id="browse-new-room"
              className="input"
              value={newRoomName}
              maxLength={60}
              disabled={Boolean(busyId)}
              onChange={(e) => setNewRoomName(e.target.value)}
              placeholder="Room name (optional)"
            />
            <button type="submit" className="btn-primary shrink-0" disabled={Boolean(busyId)}>
              {busyId === 'new' && <Spinner className="h-4 w-4" />}Create &amp; play
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
