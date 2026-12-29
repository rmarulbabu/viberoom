import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  API_URL, api, normalizeRoom, normalizeMessage, normalizePlayback,
  normalizeParticipant, parseVideoInput, fmtClock, expectedPosition,
} from '../lib/utils';
import { Logo, Spinner, Avatar, Skeleton, ErrorBanner, ConfirmModal } from './ui';
import Player from './Player';
import Browse from './Browse';
import Browser from './Browser';

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export default function Room({ token, user, roomId, inviteCode, onBack, notify }) {
  const [room, setRoom] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [closed, setClosed] = useState(false);
  const [connected, setConnected] = useState(false);
  const [syncSignal, setSyncSignal] = useState(null);
  const [chatText, setChatText] = useState('');
  const [videoInput, setVideoInput] = useState('');
  const [videoTitle, setVideoTitle] = useState('');
  const [videoError, setVideoError] = useState('');
  const [confirm, setConfirm] = useState(null); // 'leave' | 'close'
  const [actionBusy, setActionBusy] = useState(false);
  const [modeBusy, setModeBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);

  const socketRef = useRef(null);
  const chatScrollRef = useRef(null);
  const lastEmittedRef = useRef(null);
  const nonceRef = useRef(0);
  const roomRef = useRef(null);
  roomRef.current = room;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const isOwner = room && String(room.ownerId) === String(user.id);
  const canControl = Boolean(room && (room.controlMode === 'everyone' || isOwner));
  const inviteLink = room ? `${window.location.origin}/room/${room.id}?code=${encodeURIComponent(room.code)}` : '';

  const pushSync = useCallback((playback) => {
    if (!playback) return;
    nonceRef.current += 1;
    setSyncSignal({ playback, nonce: nonceRef.current });
  }, []);

  const appendMessage = useCallback((raw) => {
    const msg = normalizeMessage(raw);
    if (!msg || !msg.text) return;
    setMessages((prev) => {
      if (prev.some((m) => String(m.id) === String(msg.id))) return prev;
      // Replace our optimistic copy when the server echoes it back.
      const tempIdx = prev.findIndex((m) =>
        m.temp && String(m.userId) === String(msg.userId) && m.text === msg.text &&
        Math.abs(new Date(m.createdAt) - new Date(msg.createdAt)) < 15000);
      if (tempIdx >= 0) {
        const next = [...prev];
        next[tempIdx] = msg;
        return next;
      }
      return [...prev.slice(-299), msg];
    });
  }, []);

  // ---- load room ---------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError('');
      try {
        let data;
        try {
          data = await api(`/api/rooms/${roomId}`, { token });
        } catch (err) {
          if (!inviteCode) throw err;
          // Arrived via invite link but not a member yet: join, then load.
          await api('/api/rooms/join', { method: 'POST', token, body: { code: inviteCode } });
          data = await api(`/api/rooms/${roomId}`, { token });
        }
        if (cancelled) return;
        const loaded = normalizeRoom(data.room || data);
        if (!loaded?.id) throw new Error('Room response was incomplete.');
        setRoom(loaded);
        setClosed(Boolean(loaded.closed));
        setMessages((data.messages || []).map(normalizeMessage).filter((m) => m && m.text));
        if (loaded.playback) pushSync(loaded.playback); // late-join position
      } catch (err) {
        if (!cancelled) setLoadError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [roomId, inviteCode, token, reloadKey, pushSync]);

  // ---- socket --------------------------------------------------------------
  useEffect(() => {
    if (!room?.id || closed) return undefined;
    const socket = io(API_URL, { auth: { token }, reconnectionAttempts: Infinity });
    socketRef.current = socket;

    const join = () => {
      socket.emit('join-room', { roomId }, (ack) => {
        if (!ack) return;
        if (ack.error) { notifyRef.current(String(ack.error), 'error'); return; }
        if (ack.room) {
          const r = normalizeRoom(ack.room);
          if (r) {
            setRoom((prev) => ({ ...r, playback: r.playback || prev?.playback || null }));
            if (r.playback) pushSync(r.playback);
          }
        } else if (ack.playback) {
          const pb = normalizePlayback(ack.playback);
          if (pb) {
            setRoom((prev) => (prev ? { ...prev, playback: pb } : prev));
            pushSync(pb);
          }
        }
        if (Array.isArray(ack.messages) && ack.messages.length) {
          setMessages(ack.messages.map(normalizeMessage).filter((m) => m && m.text));
        }
      });
    };

    socket.on('connect', () => { setConnected(true); join(); });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', (err) => {
      setConnected(false);
      notifyRef.current(`Realtime connection issue: ${err.message}. Retrying…`, 'error');
    });

    socket.on('presence', (payload) => {
      setRoom((prev) => {
        if (!prev) return prev;
        let participants = null;
        if (Array.isArray(payload)) participants = payload.map(normalizeParticipant);
        else if (Array.isArray(payload?.participants)) participants = payload.participants.map(normalizeParticipant);
        else if (payload?.room?.participants) participants = payload.room.participants.map(normalizeParticipant);
        else if (payload && (payload.userId || payload.id)) {
          const uid = payload.userId ?? payload.id;
          participants = prev.participants.map((p) =>
            String(p.id) === String(uid) ? { ...p, online: Boolean(payload.online) } : p);
          if (!participants.some((p) => String(p.id) === String(uid)) && payload.username) {
            participants = [...participants, normalizeParticipant(payload)];
          }
        }
        return participants ? { ...prev, participants } : prev;
      });
    });

    socket.on('chat-message', appendMessage);
    socket.on('system', (payload) => {
      const text = typeof payload === 'string' ? payload : payload?.text || payload?.message;
      if (text) appendMessage({ system: true, text, createdAt: payload?.createdAt });
    });

    socket.on('playback', (payload) => {
      const pb = normalizePlayback(payload);
      if (!pb) return;
      // Ignore the server echo of our own control action.
      const last = lastEmittedRef.current;
      if (last && Date.now() - last.at < 3500 &&
          pb.sourceType === last.pb.sourceType &&
          (pb.videoId || pb.url) === (last.pb.videoId || last.pb.url) &&
          pb.playing === last.pb.playing &&
          Math.abs(expectedPosition(pb) - expectedPosition(last.pb)) < 2.5) {
        return;
      }
      setRoom((prev) => (prev ? { ...prev, playback: pb } : prev));
      pushSync(pb);
    });

    socket.on('room-closed', () => {
      setClosed(true);
      notifyRef.current('This room was closed by the owner.', 'info');
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
    };
    // Connect once per room (not on every room state change).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.id, closed, roomId, token, appendMessage, pushSync]);

  // Auto-scroll chat.
  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  // ---- actions ---------------------------------------------------------------
  const emitPlayback = useCallback((pb) => {
    lastEmittedRef.current = { pb, at: Date.now() };
    setRoom((prev) => (prev ? { ...prev, playback: pb } : prev));
    socketRef.current?.emit('playback', { roomId, playback: pb });
  }, [roomId]);

  function setVideo(e) {
    e.preventDefault();
    setVideoError('');
    if (!canControl) return setVideoError('Only the room owner can change the video right now.');
    const parsed = parseVideoInput(videoInput);
    if (!parsed) {
      return setVideoError('Paste a valid YouTube URL / video ID, or a direct .mp4 / .webm URL.');
    }
    let title = videoTitle.trim();
    if (!title) {
      title = parsed.sourceType === 'youtube'
        ? 'YouTube video'
        : decodeURIComponent(parsed.url.split('/').pop().split(/[?#]/)[0] || 'Video');
    }
    const pb = { ...parsed, title: title.slice(0, 120), position: 0, playing: true, updatedAt: Date.now() };
    emitPlayback(pb);
    pushSync(pb);
    setVideoInput('');
    setVideoTitle('');
    notify(`Now playing: ${title}`, 'success');
    if (!connected) notify('You appear offline — the video will sync when you reconnect.', 'info');
  }

  function sendChat(e) {
    e.preventDefault();
    const text = chatText.trim();
    if (!text) return;
    if (text.length > 1000) { notify('Message is too long (max 1000 characters).', 'error'); return; }
    if (!socketRef.current?.connected) { notify('Not connected yet — wait a moment and try again.', 'error'); return; }
    socketRef.current.emit('chat-message', { roomId, text });
    appendMessage({
      id: `temp-${Date.now()}`, temp: true, text,
      userId: user.id, username: user.username, avatarColor: user.avatarColor,
      createdAt: new Date().toISOString(),
    });
    // Mark temp flag through normalization-safe path:
    setMessages((prev) => prev.map((m) => (String(m.id).startsWith('temp-') && m.text === text ? { ...m, temp: true } : m)));
    setChatText('');
  }

  async function changeControlMode(mode) {
    if (!isOwner || modeBusy || room.controlMode === mode) return;
    const prevMode = room.controlMode;
    setModeBusy(true);
    setRoom((r) => ({ ...r, controlMode: mode }));
    try {
      const data = await api(`/api/rooms/${roomId}/settings`, {
        method: 'PATCH', token, body: { controlMode: mode },
      });
      const updated = normalizeRoom(data.room || data);
      if (updated?.id) setRoom((r) => ({ ...r, controlMode: updated.controlMode }));
      notify(mode === 'owner' ? 'Only you can control playback now.' : 'Everyone can control playback now.', 'success');
    } catch (err) {
      setRoom((r) => ({ ...r, controlMode: prevMode }));
      notify(err.message, 'error');
    } finally { setModeBusy(false); }
  }

  async function doLeaveOrClose() {
    setActionBusy(true);
    try {
      await api(`/api/rooms/${roomId}/${confirm === 'close' ? 'close' : 'leave'}`, { method: 'POST', token });
      notify(confirm === 'close' ? 'Room closed.' : 'You left the room.', 'success');
      setConfirm(null);
      onBack();
    } catch (err) {
      notify(err.message, 'error');
    } finally { setActionBusy(false); }
  }

  async function copyInvite() {
    notify(await copyText(inviteLink) ? 'Invite link copied — share it with your people!' : 'Could not copy. Long-press the link to copy it.', 'success');
  }
  async function copyCode() {
    notify(await copyText(room.code) ? `Room code ${room.code} copied` : 'Could not copy the code.', 'success');
  }

  const participants = useMemo(() => {
    const list = [...(room?.participants || [])];
    // Make sure we appear even if the server list lags.
    if (room && !list.some((p) => String(p.id) === String(user.id))) {
      list.push({ id: user.id, username: user.username, avatarColor: user.avatarColor, online: connected });
    }
    return list.sort((a, b) => Number(b.online) - Number(a.online) || a.username.localeCompare(b.username));
  }, [room, user, connected]);
  const onlineCount = participants.filter((p) => p.online).length;

  // ---- render states -----------------------------------------------------------
  if (loading) {
    return (
      <main className="relative z-[2] mx-auto w-full max-w-7xl px-5 py-6" aria-label="Loading room">
        <Skeleton className="h-12 w-72" />
        <div className="mt-6 grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="space-y-5"><Skeleton className="aspect-video w-full" /><Skeleton className="h-36" /></div>
          <Skeleton className="h-[32rem]" />
        </div>
        <p className="mt-6 flex items-center gap-2 text-sm text-zinc-400">
          <Spinner className="h-4 w-4 text-purple-300" /> Entering your room…
        </p>
      </main>
    );
  }

  if (loadError || !room) {
    return (
      <main className="relative z-[2] mx-auto grid min-h-screen w-full max-w-lg place-items-center px-5">
        <div className="glass w-full rounded-3xl p-8 text-center shadow-card animate-scale-in bg-[#120b22]/85">
          <div className="text-4xl" aria-hidden="true">🚪</div>
          <h1 className="mt-3 font-display text-2xl font-bold">Couldn't open this room</h1>
          <div className="mt-4 text-left"><ErrorBanner>{loadError || 'Room not found.'}</ErrorBanner></div>
          <p className="mt-3 text-sm text-zinc-400">The room may have been closed, or the invite link is incomplete.</p>
          <div className="mt-6 flex gap-3">
            <button type="button" className="btn-ghost flex-1" onClick={() => setReloadKey((k) => k + 1)}>Try again</button>
            <button type="button" className="btn-primary flex-1" onClick={onBack}>Back to dashboard</button>
          </div>
        </div>
      </main>
    );
  }

  if (closed) {
    return (
      <main className="relative z-[2] mx-auto grid min-h-screen w-full max-w-lg place-items-center px-5">
        <div className="glass w-full rounded-3xl p-8 text-center shadow-card animate-scale-in bg-[#120b22]/85">
          <div className="text-4xl" aria-hidden="true">🌙</div>
          <h1 className="mt-3 font-display text-2xl font-bold">“{room.name}” is closed</h1>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">
            The owner ended this watch party. Thanks for vibing — start a new room whenever you're ready.
          </p>
          <button type="button" className="btn-primary mt-6 w-full" onClick={onBack}>Back to dashboard</button>
        </div>
      </main>
    );
  }

  return (
    <main className="relative z-[2] mx-auto w-full max-w-7xl px-4 pb-10 pt-5 sm:px-5">
      <header className="flex flex-wrap items-center gap-3 animate-fade-up">
        <button type="button" className="btn-ghost !rounded-full" onClick={onBack} aria-label="Back to dashboard">← Dashboard</button>
        <div className="hidden sm:block"><Logo /></div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-xl font-extrabold sm:text-2xl">{room.name}</h1>
          <p className="flex items-center gap-2 text-xs text-zinc-400">
            <span className={`h-2 w-2 rounded-full ${connected ? 'bg-green-400 animate-pulse-dot' : 'bg-amber-400'}`} />
            {connected ? 'Connected' : 'Connecting…'} · {onlineCount} online
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={() => setBrowseOpen(true)}>🧭 Browse</button>
        <button type="button" className="btn-ghost" onClick={() => setBrowserOpen(true)}>🌐 Browser</button>
        <button type="button" onClick={copyCode} title="Copy room code"
          className="rounded-full border border-purple-400/30 bg-purple-500/10 px-3.5 py-2 font-mono text-sm font-bold tracking-[.25em] text-purple-200 transition hover:bg-purple-500/20">
          {room.code}
        </button>
        <button type="button" className="btn-primary !py-2.5" onClick={copyInvite}>🔗 Copy invite link</button>
        <button type="button" className="btn-ghost" onClick={() => setConfirm('leave')}>Leave</button>
        {isOwner && (
          <button type="button" className="btn-danger" onClick={() => setConfirm('close')}>Close room</button>
        )}
      </header>

      <div className="mt-5 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section className="min-w-0 space-y-5 animate-fade-up" style={{ animationDelay: '80ms' }}>
          <Player
            playback={room.playback}
            syncSignal={syncSignal}
            canControl={canControl}
            onLocalPlayback={emitPlayback}
            notify={notify}
          />

          <form onSubmit={setVideo} className="glass rounded-3xl p-5 shadow-card bg-[#120b22]/70">
            <h2 className="font-display text-lg font-bold">🎬 Set the video</h2>
            <p className="mt-1 text-sm text-zinc-400">
              {canControl
                ? 'YouTube URL / video ID, or a direct .mp4 / .webm link. It starts for everyone, in sync.'
                : 'The owner controls playback in this room, so only they can change the video.'}
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,.55fr)_auto]">
              <div>
                <label className="label" htmlFor="video-url">Video URL or YouTube ID</label>
                <input id="video-url" className="input" value={videoInput} disabled={!canControl}
                  onChange={(e) => setVideoInput(e.target.value)}
                  placeholder="https://youtube.com/watch?v=… or https://…/movie.mp4" />
              </div>
              <div>
                <label className="label" htmlFor="video-title">Title <span className="normal-case text-zinc-500">(optional)</span></label>
                <input id="video-title" className="input" value={videoTitle} maxLength={120} disabled={!canControl}
                  onChange={(e) => setVideoTitle(e.target.value)} placeholder="e.g. Interstellar" />
              </div>
              <div className="flex items-end">
                <button type="submit" className="btn-primary w-full sm:w-auto" disabled={!canControl || !videoInput.trim()}>
                  ▶ Play for everyone
                </button>
              </div>
            </div>
            <div className="mt-3"><ErrorBanner>{videoError}</ErrorBanner></div>
          </form>

          <section className="glass rounded-3xl p-5 shadow-card bg-[#120b22]/70" aria-label="Room controls">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold">Playback control</h2>
                <p className="mt-1 text-sm text-zinc-400">
                  {room.controlMode === 'owner'
                    ? 'Only the owner can play, pause, seek and change the video.'
                    : 'Everyone in the room can play, pause, seek and change the video.'}
                </p>
              </div>
              {isOwner ? (
                <div className="grid grid-cols-2 gap-1 rounded-2xl bg-black/40 p-1" role="radiogroup" aria-label="Control mode">
                  {[['everyone', '👥 Everyone'], ['owner', '👑 Owner only']].map(([mode, label]) => (
                    <button key={mode} type="button" role="radio" aria-checked={room.controlMode === mode}
                      disabled={modeBusy} onClick={() => changeControlMode(mode)}
                      className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition disabled:opacity-50 ${
                        room.controlMode === mode
                          ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-glow'
                          : 'text-zinc-400 hover:text-zinc-100'
                      }`}>
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-2 text-sm font-medium text-zinc-300">
                  {room.controlMode === 'owner' ? '👑 Owner only' : '👥 Everyone'}
                </span>
              )}
            </div>
            <p className="mt-4 break-all rounded-xl bg-black/30 px-3.5 py-2.5 text-xs text-zinc-400">
              Invite: <span className="text-purple-300">{inviteLink}</span>
            </p>
          </section>
        </section>

        <aside className="flex min-w-0 flex-col gap-5 animate-fade-up xl:sticky xl:top-5 xl:h-[calc(100vh-2.5rem)]" style={{ animationDelay: '160ms' }}>
          <section className="glass rounded-3xl p-5 shadow-card bg-[#120b22]/70" aria-label="Participants">
            <h2 className="flex items-center justify-between font-display text-base font-bold">
              Watching together
              <span className="rounded-full bg-green-500/15 px-2.5 py-1 text-xs font-bold text-green-300">{onlineCount} online</span>
            </h2>
            <ul className="nice-scroll mt-4 flex gap-4 overflow-x-auto pb-1 xl:max-h-44 xl:flex-col xl:gap-1 xl:overflow-y-auto xl:overflow-x-hidden">
              {participants.map((p) => (
                <li key={p.id} className="flex shrink-0 items-center gap-3 rounded-2xl px-2 py-1.5 xl:w-full xl:hover:bg-white/[0.04]">
                  <Avatar name={p.username} color={p.avatarColor} online={p.online} />
                  <span className="min-w-0">
                    <span className="block max-w-[9rem] truncate text-sm font-semibold xl:max-w-none">
                      {p.username}
                      {String(p.id) === String(room.ownerId) && <span title="Room owner" aria-label="Room owner"> 👑</span>}
                      {String(p.id) === String(user.id) && <span className="text-purple-300"> (you)</span>}
                    </span>
                    <span className={`block text-xs ${p.online ? 'text-green-400' : 'text-zinc-500'}`}>
                      {p.online ? 'Online' : 'Offline'}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="glass flex h-[30rem] min-h-0 flex-col rounded-3xl shadow-card bg-[#120b22]/70 xl:h-auto xl:flex-1" aria-label="Room chat">
            <h2 className="border-b border-white/10 px-5 py-4 font-display text-base font-bold">
              💬 Room chat
              <span className="ml-2 text-xs font-medium text-zinc-500">{messages.filter((m) => !m.system).length} messages</span>
            </h2>
            <div ref={chatScrollRef} className="nice-scroll min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
              {messages.length === 0 && (
                <div className="grid h-full place-items-center text-center">
                  <div>
                    <p className="text-3xl" aria-hidden="true">🍿</p>
                    <p className="mt-2 text-sm font-medium text-zinc-300">No messages yet</p>
                    <p className="text-xs text-zinc-500">Say hi and start the vibe.</p>
                  </div>
                </div>
              )}
              {messages.map((m) => m.system ? (
                <p key={m.id} className="animate-fade-in text-center">
                  <span className="inline-block rounded-full bg-white/[0.06] px-3 py-1 text-[11px] text-zinc-400">
                    {m.text} · {fmtClock(m.createdAt)}
                  </span>
                </p>
              ) : (
                <div key={m.id} className={`flex animate-fade-up items-end gap-2.5 ${String(m.userId) === String(user.id) ? 'flex-row-reverse' : ''}`}>
                  <Avatar name={m.username} color={m.avatarColor} size="sm" />
                  <div className={`max-w-[78%] ${String(m.userId) === String(user.id) ? 'text-right' : ''}`}>
                    <p className="mb-1 px-1 text-[11px] text-zinc-500">
                      <span className="font-semibold text-zinc-300">
                        {String(m.userId) === String(user.id) ? 'You' : m.username}
                      </span>{' '}· {fmtClock(m.createdAt)}{m.temp ? ' · sending…' : ''}
                    </p>
                    <p className={`inline-block whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-left text-sm leading-relaxed ${
                      String(m.userId) === String(user.id)
                        ? 'rounded-br-md bg-gradient-to-br from-violet-600 to-fuchsia-600 text-white shadow-glow'
                        : 'rounded-bl-md bg-white/[0.07] text-zinc-100 ring-1 ring-white/10'
                    }`}>
                      {m.text}
                    </p>
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={sendChat} className="flex gap-2 border-t border-white/10 p-3">
              <label className="sr-only" htmlFor="chat-input">Message</label>
              <input id="chat-input" className="input !rounded-2xl" value={chatText} maxLength={1000}
                onChange={(e) => setChatText(e.target.value)}
                placeholder={connected ? 'Message the room…' : 'Connecting…'} autoComplete="off" />
              <button type="submit" className="btn-primary shrink-0 !rounded-2xl !px-4" disabled={!chatText.trim() || !connected}
                aria-label="Send message">
                Send ➤
              </button>
            </form>
          </section>
        </aside>
      </div>

      {browseOpen && (
        <div className="fixed inset-0 z-[70] overflow-y-auto bg-[#0b0618]/97 backdrop-blur-xl animate-fade-in" role="dialog" aria-modal="true" aria-label="Browse videos for this room">
          <div className="mx-auto w-full max-w-7xl px-4 pb-16 pt-5 sm:px-5">
            <div className="mb-2 flex items-center justify-between gap-3">
              <p className="text-sm text-zinc-400">
                Picking for <span className="font-semibold text-zinc-100">{room.name}</span> — it plays for everyone, in sync.
                {!canControl && ' (Owner controls playback in this room.)'}
              </p>
              <button type="button" className="btn-ghost shrink-0 !rounded-full" onClick={() => setBrowseOpen(false)}>
                ✕ Back to room
              </button>
            </div>
            <Browse
              token={token}
              notify={notify}
              compact
              onSelectVideo={(video) => {
                if (!canControl) {
                  notify('Only the room owner can change the video right now.', 'error');
                  return;
                }
                const pb = {
                  sourceType: video.sourceType || 'youtube', videoId: video.videoId || null, url: video.url || null,
                  title: video.title.slice(0, 120), position: 0, playing: true, updatedAt: Date.now(),
                };
                emitPlayback(pb);
                pushSync(pb);
                setBrowseOpen(false);
                notify(`Now playing: ${video.title}`, 'success');
              }}
            />
          </div>
        </div>
      )}

      {browserOpen && (
        <div className="fixed inset-0 z-[70] overflow-y-auto bg-[#0b0618]/97 backdrop-blur-xl animate-fade-in" role="dialog" aria-modal="true" aria-label="Browser for this room">
          <div className="mx-auto w-full max-w-7xl px-4 pb-16 pt-5 sm:px-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-sm text-zinc-400">Watch Together plays for everyone in <span className="font-semibold text-zinc-100">{room.name}</span>, in sync.</p>
              <button type="button" className="btn-ghost shrink-0 !rounded-full" onClick={() => setBrowserOpen(false)}>✕ Back to room</button>
            </div>
            <Browser
              token={token}
              notify={notify}
              onSelectVideo={(video) => {
                if (!canControl) { notify('Only the room owner can change the video right now.', 'error'); return; }
                const pb = {
                  sourceType: video.sourceType || 'youtube', videoId: video.videoId || null, url: video.url || null,
                  title: (video.title || 'Video').slice(0, 120), position: 0, playing: true, updatedAt: Date.now(),
                };
                emitPlayback(pb); pushSync(pb); setBrowserOpen(false);
                notify(`Now playing: ${pb.title}`, 'success');
              }}
            />
          </div>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirm)}
        title={confirm === 'close' ? 'Close this room?' : 'Leave this room?'}
        body={confirm === 'close'
          ? 'Everyone will be disconnected and the room will be closed for good. This cannot be undone.'
          : isOwner
            ? 'You own this room. Leaving removes you from it — use “Close room” instead if you want to end the watch party for everyone.'
            : 'You can rejoin later with the invite link or room code.'}
        confirmLabel={confirm === 'close' ? 'Close room' : 'Leave room'}
        danger
        busy={actionBusy}
        onConfirm={doLeaveOrClose}
        onCancel={() => setConfirm(null)}
      />
    </main>
  );
}
