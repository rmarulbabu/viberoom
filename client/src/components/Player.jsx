import { useCallback, useEffect, useRef, useState } from 'react';
import { expectedPosition, fmtTime } from '../lib/utils';
import { Spinner } from './ui';

let ytApiPromise = null;
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.onerror = () => { ytApiPromise = null; reject(new Error('Could not load the YouTube player.')); };
      document.head.appendChild(tag);
    });
  }
  return ytApiPromise;
}

const Icon = ({ d, className = 'h-5 w-5' }) => (
  <svg viewBox="0 0 24 24" className={`${className} fill-current`} aria-hidden="true"><path d={d} /></svg>
);
const PATHS = {
  play: 'M8 5.5v13l11-6.5z',
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  back: 'M11 5V2L6.5 6 11 10V7c3.3 0 6 2.7 6 6s-2.7 6-6 6-6-2.7-6-6H3c0 4.4 3.6 8 8 8s8-3.6 8-8-3.6-8-8-8z',
  fwd: 'M13 5V2l4.5 4L13 10V7c-3.3 0-6 2.7-6 6s2.7 6 6 6 6-2.7 6-6h2c0 4.4-3.6 8-8 8s-8-3.6-8-8 3.6-8 8-8z',
  vol: 'M4 9v6h4l5 4V5L8 9H4zm12.5 3a3.5 3.5 0 0 0-2-3.15v6.3a3.5 3.5 0 0 0 2-3.15z',
  mute: 'M4 9v6h4l5 4V5L8 9H4zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4-2.7-2.7z',
  full: 'M5 5h5V3H3v7h2V5zm14 0v5h2V3h-7v2h5zM5 19v-5H3v7h7v-2H5zm14 0h-5v2h7v-7h-2v5z',
};

/**
 * Synchronized player.
 * - `playback` is the authoritative state (title/source + last known position).
 * - `syncSignal` {playback, nonce} is applied to the media element whenever it
 *   changes (remote event, late join, or a locally-set new video).
 * - Local controls call `onLocalPlayback(nextPlayback)`; Room emits it over the socket.
 * Echo loops are avoided by suppressing player state-change emissions briefly
 * after any programmatic play/pause/seek (local actions emit explicitly).
 */
export default function Player({ playback, syncSignal, canControl, onLocalPlayback, notify }) {
  const containerRef = useRef(null);
  const ytHostRef = useRef(null);
  const ytRef = useRef(null);
  const ytVideoRef = useRef(null);
  const nativeRef = useRef(null);

  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  const canControlRef = useRef(canControl);
  canControlRef.current = canControl;
  const onLocalRef = useRef(onLocalPlayback);
  onLocalRef.current = onLocalPlayback;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const suppressUntilRef = useRef(0);
  const pendingRef = useRef(null); // playback to apply once the player is ready
  const readyRef = useRef(false);
  const endedRef = useRef(false);
  const lastApplyRef = useRef(0);
  const lastDriftSeekRef = useRef(0);
  const lastOwnerToastRef = useRef(0);
  const scrubTimerRef = useRef(null);
  const scrubRef = useRef(null);

  const [ready, setReady] = useState(false);
  const [playingUi, setPlayingUi] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [scrub, setScrub] = useState(null);
  const [needsTap, setNeedsTap] = useState(false);
  const [playerError, setPlayerError] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [volume, setVolume] = useState(() => {
    const raw = localStorage.getItem('viberoom-volume');
    const v = raw === null ? NaN : Number(raw);
    return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0.8;
  });
  const [muted, setMuted] = useState(false);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const sourceType = playback?.sourceType || null;
  const sourceKey = playback ? `${sourceType}:${playback.videoId || playback.url}` : '';

  const suppress = (ms = 1400) => { suppressUntilRef.current = Date.now() + ms; };
  const isSuppressed = () => Date.now() < suppressUntilRef.current;

  const getTime = useCallback(() => {
    try {
      if (playbackRef.current?.sourceType === 'youtube') return ytRef.current?.getCurrentTime?.() || 0;
      return nativeRef.current?.currentTime || 0;
    } catch { return 0; }
  }, []);
  const getDuration = useCallback(() => {
    try {
      if (playbackRef.current?.sourceType === 'youtube') return ytRef.current?.getDuration?.() || 0;
      return nativeRef.current?.duration || 0;
    } catch { return 0; }
  }, []);
  const isActuallyPlaying = useCallback(() => {
    try {
      if (playbackRef.current?.sourceType === 'youtube') return ytRef.current?.getPlayerState?.() === 1;
      const v = nativeRef.current;
      return Boolean(v && !v.paused && !v.ended);
    } catch { return false; }
  }, []);

  const applyVolume = useCallback(() => {
    const v = mutedRef.current ? 0 : volumeRef.current;
    try { ytRef.current?.setVolume?.(Math.round(v * 100)); } catch { /* not ready */ }
    if (nativeRef.current) { nativeRef.current.volume = v; nativeRef.current.muted = mutedRef.current; }
  }, []);

  /** Apply an authoritative playback state to the media element (drift-corrected). */
  const applyPlayback = useCallback((pb, { forceSeek = false } = {}) => {
    if (!pb) return;
    lastApplyRef.current = Date.now();
    endedRef.current = false;
    const expected = expectedPosition(pb);
    if (!readyRef.current) { pendingRef.current = pb; return; }
    suppress();
    const current = getTime();
    const threshold = pb.playing ? 1.5 : 0.75;
    const shouldSeek = forceSeek || Math.abs(current - expected) > threshold;
    try {
      if (pb.sourceType === 'youtube' && ytRef.current) {
        if (shouldSeek) ytRef.current.seekTo(expected, true);
        if (pb.playing) ytRef.current.playVideo(); else ytRef.current.pauseVideo();
      } else if (pb.sourceType === 'direct' && nativeRef.current) {
        if (shouldSeek) nativeRef.current.currentTime = expected;
        if (pb.playing) {
          nativeRef.current.play()?.catch(() => setNeedsTap(true));
        } else nativeRef.current.pause();
      }
    } catch { /* player mid-teardown */ }
    setPosition(expected);
    setPlayingUi(pb.playing);
  }, [getTime]);

  const emitLocal = useCallback((playing, pos) => {
    const pb = playbackRef.current;
    if (!pb) return;
    onLocalRef.current({ ...pb, playing, position: Math.max(0, pos), updatedAt: Date.now() });
  }, []);

  const ownerOnlyToast = useCallback(() => {
    if (Date.now() - lastOwnerToastRef.current < 2500) return;
    lastOwnerToastRef.current = Date.now();
    notifyRef.current('Only the room owner can control playback right now.', 'info');
  }, []);

  /** Player-initiated state change (e.g. clicking the YouTube iframe). */
  const handlePlayerState = useCallback((state) => {
    // state: 'playing' | 'paused' | 'ended' | 'buffering'
    if (state === 'buffering') { setBuffering(true); return; }
    setBuffering(false);
    if (state === 'ended') {
      endedRef.current = true;
      setPlayingUi(false);
      setNeedsTap(false);
      if (!isSuppressed() && canControlRef.current && playbackRef.current?.playing) {
        emitLocal(false, getDuration() || getTime());
      }
      return;
    }
    const playing = state === 'playing';
    setPlayingUi(playing);
    if (playing) { endedRef.current = false; setNeedsTap(false); }
    if (isSuppressed()) return;
    if (!playbackRef.current) return;
    if (canControlRef.current) {
      emitLocal(playing, getTime());
    } else if (playing !== Boolean(playbackRef.current.playing)) {
      ownerOnlyToast();
      applyPlayback(playbackRef.current, { forceSeek: true });
    }
  }, [applyPlayback, emitLocal, getDuration, getTime, ownerOnlyToast]);

  // ---- source lifecycle -------------------------------------------------
  useEffect(() => {
    setPlayerError('');
    setBuffering(false);
    setNeedsTap(false);
    scrubRef.current = null;
    setScrub(null);
    endedRef.current = false;
    if (!playback) {
      readyRef.current = false;
      setReady(false);
      setPosition(0); setDuration(0); setPlayingUi(false);
      return undefined;
    }
    // A new source always needs its authoritative state applied once ready.
    pendingRef.current = playbackRef.current;
    setPosition(expectedPosition(playbackRef.current));
    setPlayingUi(Boolean(playbackRef.current.playing));
    setDuration(0);

    if (sourceType !== 'youtube') {
      readyRef.current = false;
      setReady(false);
      return undefined;
    }

    let cancelled = false;
    const videoId = playback.videoId;
    loadYouTubeApi()
      .then((YT) => {
        if (cancelled || !ytHostRef.current) return;
        if (ytRef.current && ytVideoRef.current !== videoId) {
          // Reuse the existing player for the new video.
          suppress(1800);
          lastApplyRef.current = Date.now();
          const pb = pendingRef.current || playbackRef.current;
          const start = expectedPosition(pb);
          ytVideoRef.current = videoId;
          readyRef.current = true;
          setReady(true);
          pendingRef.current = null;
          if (pb?.playing) ytRef.current.loadVideoById({ videoId, startSeconds: start });
          else ytRef.current.cueVideoById({ videoId, startSeconds: start });
          applyVolume();
          return;
        }
        if (ytRef.current) { // same video, e.g. retry
          readyRef.current = true;
          setReady(true);
          if (pendingRef.current) { const p = pendingRef.current; pendingRef.current = null; applyPlayback(p, { forceSeek: true }); }
          return;
        }
        readyRef.current = false;
        setReady(false);
        ytHostRef.current.innerHTML = '';
        const mount = document.createElement('div');
        mount.className = 'h-full w-full';
        ytHostRef.current.appendChild(mount);
        ytVideoRef.current = videoId;
        ytRef.current = new YT.Player(mount, {
          width: '100%', height: '100%', videoId,
          playerVars: {
            autoplay: 0, controls: 0, rel: 0, modestbranding: 1, playsinline: 1,
            disablekb: 1, fs: 0, iv_load_policy: 3, origin: window.location.origin,
          },
          events: {
            onReady: () => {
              readyRef.current = true;
              setReady(true);
              applyVolume();
              const p = pendingRef.current || playbackRef.current;
              pendingRef.current = null;
              if (p) applyPlayback(p, { forceSeek: true });
            },
            onStateChange: (e) => {
              const map = { 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering' };
              if (map[e.data]) handlePlayerState(map[e.data]);
            },
            onError: (e) => {
              const msgs = {
                2: 'Invalid YouTube video ID.',
                5: 'This video cannot be played in the embedded player.',
                100: 'This YouTube video was not found or is private.',
                101: 'The owner does not allow this video to be embedded.',
                150: 'The owner does not allow this video to be embedded.',
              };
              setPlayerError(msgs[e.data] || 'YouTube playback error. Try another video.');
              setBuffering(false);
            },
          },
        });
      })
      .catch((err) => { if (!cancelled) setPlayerError(err.message); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey, reloadNonce]);

  // Destroy the YT player only on unmount (source changes reuse it).
  useEffect(() => () => {
    try { ytRef.current?.destroy?.(); } catch { /* noop */ }
    ytRef.current = null;
    ytVideoRef.current = null;
  }, []);

  // ---- remote / late-join sync ------------------------------------------
  const lastNonceRef = useRef(0);
  useEffect(() => {
    if (!syncSignal || syncSignal.nonce === lastNonceRef.current) return;
    lastNonceRef.current = syncSignal.nonce;
    if (syncSignal.playback) applyPlayback(syncSignal.playback);
  }, [syncSignal, applyPlayback]);

  // ---- progress tick + drift guard + autoplay tap prompt -----------------
  useEffect(() => {
    if (!playback) return undefined;
    const t = setInterval(() => {
      if (!readyRef.current) return;
      const pos = getTime();
      const dur = getDuration();
      if (Number.isFinite(dur) && dur > 0) setDuration((d) => (Math.abs(d - dur) > 0.5 ? dur : d));
      if (scrubRef.current === null) setPosition(pos);
      const auth = playbackRef.current;
      const actually = isActuallyPlaying();
      setPlayingUi((p) => (p === actually ? p : actually));
      if (!auth) return;
      // Gentle drift correction while playing (e.g. after buffering).
      if (auth.playing && actually && !endedRef.current) {
        const drift = Math.abs(pos - expectedPosition(auth));
        if (drift > 4 && Date.now() - lastDriftSeekRef.current > 5000) {
          lastDriftSeekRef.current = Date.now();
          applyPlayback(auth);
        }
      }
      // Autoplay was blocked: authoritative state is playing but we are paused.
      const gracePassed = Date.now() - lastApplyRef.current > 1400;
      const nearEnd = dur > 0 && expectedPosition(auth) >= dur - 1;
      setNeedsTap(Boolean(auth.playing && !actually && gracePassed && !endedRef.current && !nearEnd));
    }, 400);
    return () => clearInterval(t);
  }, [playback, getTime, getDuration, isActuallyPlaying, applyPlayback]);

  useEffect(() => {
    localStorage.setItem('viberoom-volume', String(volume));
    applyVolume();
  }, [volume, muted, applyVolume]);

  // ---- local controls -----------------------------------------------------
  const guardControl = () => {
    if (!playback) return false;
    if (!canControl) { ownerOnlyToast(); return false; }
    return true;
  };

  function togglePlay() {
    if (!playback) return;
    if (needsTap) { syncNow(); return; }
    if (!guardControl()) return;
    const pos = getTime();
    suppress();
    try {
      if (playingUi) {
        if (sourceType === 'youtube') ytRef.current?.pauseVideo(); else nativeRef.current?.pause();
        setPlayingUi(false);
        emitLocal(false, pos);
      } else {
        endedRef.current = false;
        if (sourceType === 'youtube') ytRef.current?.playVideo();
        else nativeRef.current?.play()?.catch(() => setNeedsTap(true));
        setPlayingUi(true);
        emitLocal(true, pos);
      }
    } catch { /* noop */ }
  }

  function seekTo(target, { emit = true } = {}) {
    if (!playback) return;
    const dur = getDuration();
    const pos = Math.max(0, dur > 0 ? Math.min(target, dur) : target);
    suppress();
    endedRef.current = false;
    try {
      if (sourceType === 'youtube') ytRef.current?.seekTo(pos, true);
      else if (nativeRef.current) nativeRef.current.currentTime = pos;
    } catch { /* noop */ }
    setPosition(pos);
    if (emit) emitLocal(isActuallyPlaying() || playingUi, pos);
  }

  function skip(delta) {
    if (!guardControl()) return;
    seekTo(getTime() + delta);
  }

  function onScrub(value) {
    if (!canControl) { ownerOnlyToast(); return; }
    const v = Number(value);
    scrubRef.current = v;
    setScrub(v);
    clearTimeout(scrubTimerRef.current);
    scrubTimerRef.current = setTimeout(() => { scrubRef.current = null; setScrub(null); seekTo(v); }, 350);
  }

  /** User-gesture sync (autoplay unlock): seek to the room position and play locally. */
  function syncNow() {
    setNeedsTap(false);
    if (playbackRef.current) applyPlayback(playbackRef.current, { forceSeek: true });
  }

  function toggleFullscreen() {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.().catch(() => notify('Fullscreen is not available here.', 'error'));
  }

  function retry() {
    setPlayerError('');
    if (sourceType === 'direct' && nativeRef.current) {
      readyRef.current = false; setReady(false);
      pendingRef.current = playbackRef.current;
      nativeRef.current.load();
    } else {
      try { ytRef.current?.destroy?.(); } catch { /* noop */ }
      ytRef.current = null; ytVideoRef.current = null;
      readyRef.current = false; setReady(false);
      setReloadNonce((n) => n + 1);
    }
  }

  const shownPos = scrub !== null ? scrub : position;
  const fill = duration > 0 ? Math.min(100, (shownPos / duration) * 100) : 0;
  const volFill = (muted ? 0 : volume) * 100;

  return (
    <div ref={containerRef} className="vr-player group relative overflow-hidden rounded-3xl border border-white/10 bg-black shadow-card">
      <div className="vr-stage relative aspect-video w-full bg-[radial-gradient(600px_300px_at_50%_0%,rgba(124,58,237,.35),transparent_65%),#050308]">
        {!playback && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center animate-fade-in">
            <div>
              <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-glow animate-float">
                <Icon d={PATHS.play} className="ml-1 h-9 w-9 text-white" />
              </div>
              <p className="mt-5 font-display text-xl font-bold">The screen is yours</p>
              <p className="mx-auto mt-1.5 max-w-sm text-sm text-zinc-400">
                Paste a YouTube link or a direct .mp4 / .webm URL below, and everyone in the room watches it together.
              </p>
            </div>
          </div>
        )}

        {playback?.sourceType === 'youtube' && (
          <div ref={ytHostRef} className="absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" />
        )}

        {playback?.sourceType === 'direct' && (
          <video
            key={`${playback.url}-${reloadNonce}`}
            ref={nativeRef}
            src={playback.url}
            className="absolute inset-0 h-full w-full cursor-pointer"
            playsInline
            preload="auto"
            onClick={togglePlay}
            onLoadedMetadata={() => {
              readyRef.current = true;
              setReady(true);
              applyVolume();
              setDuration(nativeRef.current?.duration || 0);
              const p = pendingRef.current || playbackRef.current;
              pendingRef.current = null;
              if (p) applyPlayback(p, { forceSeek: true });
            }}
            onPlay={() => handlePlayerState('playing')}
            onPause={() => { if (!endedRef.current) handlePlayerState('paused'); }}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onEnded={() => handlePlayerState('ended')}
            onError={() => {
              setPlayerError('This video could not be loaded. Check the URL is a direct .mp4/.webm file that allows playback.');
              setBuffering(false);
            }}
          />
        )}

        {playback && !ready && !playerError && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-black/40">
            <div className="flex items-center gap-3 text-sm text-zinc-300">
              <Spinner className="h-6 w-6 text-purple-300" /> Loading video…
            </div>
          </div>
        )}
        {playback && ready && buffering && !needsTap && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <Spinner className="h-10 w-10 text-purple-300 drop-shadow" />
          </div>
        )}

        {playback && needsTap && !playerError && (
          <button type="button" onClick={syncNow}
            className="absolute inset-0 grid place-items-center bg-black/55 backdrop-blur-[2px] animate-fade-in"
            aria-label="Tap to sync and play">
            <span className="text-center">
              <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-glow transition hover:scale-105">
                <Icon d={PATHS.play} className="ml-1 h-9 w-9 text-white" />
              </span>
              <span className="mt-4 block font-display text-lg font-bold">Tap to sync &amp; play</span>
              <span className="mt-1 block text-sm text-zinc-400">The room is already watching — jump to their moment.</span>
            </span>
          </button>
        )}

        {playerError && (
          <div className="absolute inset-0 grid place-items-center bg-black/70 p-6 text-center animate-fade-in">
            <div>
              <p className="text-3xl" aria-hidden="true">⚠</p>
              <p className="mx-auto mt-2 max-w-md text-sm text-red-200">{playerError}</p>
              <button type="button" className="btn-ghost mt-4" onClick={retry}>Retry</button>
            </div>
          </div>
        )}

        {playback && (
          <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 to-transparent p-4 pb-10">
            <div className="flex items-center gap-2.5">
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest ${
                playingUi ? 'bg-red-500/90 text-white' : 'bg-white/15 text-zinc-200'
              }`}>
                {playingUi ? '● In sync' : 'Paused'}
              </span>
              <span className="rounded-full bg-purple-500/25 px-2.5 py-1 text-[10px] font-bold uppercase tracking-widest text-purple-200">
                {sourceType === 'youtube' ? 'YouTube' : 'Direct video'}
              </span>
            </div>
            <h2 className="mt-2 line-clamp-2 font-display text-lg font-bold drop-shadow sm:text-xl">{playback.title}</h2>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="relative border-t border-white/10 bg-[#0d0819]/95 px-3 py-3 sm:px-4">
        <div className="flex items-center gap-3">
          <span className="w-12 text-right font-mono text-xs text-zinc-300">{fmtTime(shownPos)}</span>
          <input
            type="range" className="vr-range min-w-0 flex-1" aria-label="Seek"
            min={0} max={duration || 0} step={0.1} value={Math.min(shownPos, duration || shownPos)}
            disabled={!playback || !ready || !duration}
            style={{ '--fill': `${fill}%` }}
            onChange={(e) => onScrub(e.target.value)}
          />
          <span className="w-12 font-mono text-xs text-zinc-500">{duration ? fmtTime(duration) : '--:--'}</span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 sm:gap-3">
          <button type="button" className="icon-btn !h-11 !w-11 !bg-gradient-to-br !from-violet-600 !to-fuchsia-600 !border-transparent shadow-glow"
            onClick={togglePlay} disabled={!playback || !ready}
            aria-label={playingUi ? 'Pause for everyone' : 'Play for everyone'}>
            <Icon d={playingUi ? PATHS.pause : PATHS.play} className={`h-5 w-5 ${playingUi ? '' : 'ml-0.5'}`} />
          </button>
          <button type="button" className="icon-btn relative" onClick={() => skip(-10)} disabled={!playback || !ready} aria-label="Back 10 seconds">
            <Icon d={PATHS.back} />
            <span className="absolute -bottom-1 -right-1 rounded-full bg-purple-600 px-1 text-[9px] font-bold">10</span>
          </button>
          <button type="button" className="icon-btn relative" onClick={() => skip(10)} disabled={!playback || !ready} aria-label="Forward 10 seconds">
            <Icon d={PATHS.fwd} />
            <span className="absolute -bottom-1 -right-1 rounded-full bg-purple-600 px-1 text-[9px] font-bold">10</span>
          </button>

          <div className="ml-1 flex items-center gap-2">
            <button type="button" className="icon-btn" aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={() => setMuted((m) => !m)}>
              <Icon d={muted || volume === 0 ? PATHS.mute : PATHS.vol} />
            </button>
            <input type="range" className="vr-range hidden w-24 sm:block" aria-label="Volume"
              min={0} max={1} step={0.01} value={muted ? 0 : volume}
              style={{ '--fill': `${volFill}%` }}
              onChange={(e) => { setVolume(Number(e.target.value)); setMuted(false); }} />
          </div>

          <span className="ml-auto hidden max-w-[16rem] truncate text-xs text-zinc-500 md:block">
            {playback ? playback.title : 'No video selected'}
          </span>
          {!canControl && playback && (
            <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-200">
              Owner controls playback
            </span>
          )}
          <button type="button" className="icon-btn ml-auto md:ml-0" onClick={toggleFullscreen} aria-label="Fullscreen">
            <Icon d={PATHS.full} className="h-4.5 w-4.5 h-[18px] w-[18px]" />
          </button>
        </div>
      </div>
    </div>
  );
}
