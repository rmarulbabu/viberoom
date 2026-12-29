import { useCallback, useEffect, useState } from 'react';
import { api, normalizeRoom, normalizeUser, AVATAR_COLORS, fmtDate } from '../lib/utils';
import { Spinner, Avatar, Skeleton, ErrorBanner } from './ui';

export default function Dashboard({ token, user, onUser, onOpenRoom, onLogout, notify, onBrowse }) {
  const [rooms, setRooms] = useState(null);
  const [roomsError, setRoomsError] = useState('');
  const [roomName, setRoomName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [createError, setCreateError] = useState('');
  const [joinError, setJoinError] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const [pName, setPName] = useState(user.username);
  const [pColor, setPColor] = useState(user.avatarColor);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');

  const loadRooms = useCallback(async () => {
    setRoomsError('');
    try {
      const data = await api('/api/rooms/mine', { token });
      const list = (data.rooms || data || []).map(normalizeRoom).filter(Boolean);
      setRooms(list);
    } catch (err) {
      setRooms([]);
      setRoomsError(err.message);
    }
  }, [token]);

  useEffect(() => { loadRooms(); }, [loadRooms]);
  useEffect(() => { setPName(user.username); setPColor(user.avatarColor); }, [user]);

  async function createRoom(e) {
    e.preventDefault();
    setCreateError('');
    const name = roomName.trim();
    if (name.length < 2) return setCreateError('Give your room a name (at least 2 characters).');
    setCreating(true);
    try {
      const data = await api('/api/rooms', { method: 'POST', token, body: { name } });
      const room = normalizeRoom(data.room || data);
      if (!room?.id) throw new Error('Room created but the server response was incomplete.');
      notify(`Room “${room.name}” created`, 'success');
      onOpenRoom(room.id, room.code);
    } catch (err) {
      setCreateError(err.message);
    } finally { setCreating(false); }
  }

  async function joinRoom(e) {
    e.preventDefault();
    setJoinError('');
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) return setJoinError('Enter the room code your friend shared.');
    setJoining(true);
    try {
      const data = await api('/api/rooms/join', { method: 'POST', token, body: { code } });
      const room = normalizeRoom(data.room || data);
      if (!room?.id) throw new Error('Joined, but the server response was incomplete.');
      notify(`Joined “${room.name}”`, 'success');
      onOpenRoom(room.id, room.code);
    } catch (err) {
      setJoinError(err.message);
    } finally { setJoining(false); }
  }

  async function saveProfile(e) {
    e.preventDefault();
    setProfileError('');
    const username = pName.trim();
    if (username.length < 2) return setProfileError('Username must be at least 2 characters.');
    setSavingProfile(true);
    try {
      const data = await api('/api/auth/profile', {
        method: 'PATCH', token, body: { username, avatarColor: pColor },
      });
      onUser(normalizeUser(data.user || data) || { ...user, username, avatarColor: pColor });
      notify('Profile updated', 'success');
      setProfileOpen(false);
    } catch (err) {
      setProfileError(err.message);
    } finally { setSavingProfile(false); }
  }

  return (
    <main className="relative z-[2] mx-auto w-full max-w-6xl px-5 pb-16 pt-6">
      <header className="flex flex-wrap items-center justify-end gap-4 animate-fade-up">
        <div className="flex items-center gap-2.5">
          <button type="button" className="btn-ghost !rounded-full !py-2 pl-2 pr-4" onClick={() => setProfileOpen((o) => !o)}
            aria-expanded={profileOpen} aria-label="Edit profile">
            <Avatar name={user.username} color={user.avatarColor} size="sm" />
            <span className="max-w-[10rem] truncate">{user.username}</span>
            <span aria-hidden="true" className="text-zinc-500">▾</span>
          </button>
          <button type="button" className="btn-ghost !rounded-full" onClick={onLogout}>Log out</button>
        </div>
      </header>

      {profileOpen && (
        <section className="glass mt-5 rounded-3xl p-6 shadow-card animate-scale-in bg-[#120b22]/80" aria-label="Profile settings">
          <div className="flex flex-wrap items-start gap-6">
            <div className="flex items-center gap-4">
              <Avatar name={pName || user.username} color={pColor} size="lg" />
              <div>
                <p className="font-display text-lg font-bold">{pName.trim() || user.username}</p>
                <p className="text-sm text-zinc-400">{user.email}</p>
              </div>
            </div>
            <form onSubmit={saveProfile} className="min-w-[16rem] flex-1 space-y-4">
              <div>
                <label className="label" htmlFor="p-username">Username</label>
                <input id="p-username" className="input" value={pName} maxLength={30} disabled={savingProfile}
                  onChange={(e) => setPName(e.target.value)} />
              </div>
              <div>
                <span className="label">Avatar colour</span>
                <div className="flex flex-wrap gap-2.5" role="radiogroup" aria-label="Avatar colour">
                  {AVATAR_COLORS.map((c) => (
                    <button key={c} type="button" role="radio" aria-checked={pColor === c} aria-label={`Colour ${c}`}
                      onClick={() => setPColor(c)}
                      className={`h-9 w-9 rounded-full transition hover:scale-110 ${
                        pColor === c ? 'ring-2 ring-white ring-offset-2 ring-offset-[#120b22] scale-110' : 'ring-1 ring-white/20'
                      }`}
                      style={{ background: `linear-gradient(135deg, ${c}, ${c}88)` }} />
                  ))}
                  <label className="relative grid h-9 w-9 cursor-pointer place-items-center overflow-hidden rounded-full ring-1 ring-white/25 bg-[conic-gradient(#f43f5e,#eab308,#22c55e,#06b6d4,#6366f1,#ec4899,#f43f5e)]"
                    title="Pick a custom colour">
                    <input type="color" className="absolute inset-0 cursor-pointer opacity-0" value={pColor}
                      onChange={(e) => setPColor(e.target.value)} aria-label="Custom avatar colour" />
                  </label>
                </div>
              </div>
              <ErrorBanner>{profileError}</ErrorBanner>
              <div className="flex gap-3">
                <button type="submit" className="btn-primary" disabled={savingProfile}>
                  {savingProfile && <Spinner className="h-4 w-4" />}Save profile
                </button>
                <button type="button" className="btn-ghost" disabled={savingProfile}
                  onClick={() => { setProfileOpen(false); setPName(user.username); setPColor(user.avatarColor); setProfileError(''); }}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </section>
      )}

      <section className="mt-12 animate-fade-up" style={{ animationDelay: '80ms' }}>
        <p className="text-sm font-semibold uppercase tracking-[.2em] text-purple-300/80">Welcome back</p>
        <h1 className="mt-2 font-display text-4xl font-extrabold tracking-tight sm:text-5xl">
          Hey {user.username.split(' ')[0]}, <span className="gradient-text">what are we watching?</span>
        </h1>
      </section>

      <button type="button" onClick={onBrowse}
        className="glass group relative mt-9 block w-full overflow-hidden rounded-3xl p-6 text-left shadow-card animate-fade-up bg-[#120b22]/70 transition hover:-translate-y-0.5 hover:border-purple-400/50 hover:shadow-glow focus:outline-none focus:ring-4 focus:ring-purple-500/25"
        style={{ animationDelay: '110ms' }}>
        <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-fuchsia-600/30 blur-3xl" aria-hidden="true" />
        <div className="relative flex flex-wrap items-center gap-4">
          <span className="text-4xl" aria-hidden="true">🧭</span>
          <span className="min-w-0 flex-1">
            <span className="block font-display text-xl font-bold">Browse &amp; Discover</span>
            <span className="mt-1 block text-sm text-zinc-400">
              Trending, movies, music and entertainment — tap a video and it starts in your room, synced for everyone.
            </span>
          </span>
          <span className="btn-primary shrink-0">Browse videos →</span>
        </div>
      </button>

      <section className="mt-9 grid gap-5 md:grid-cols-2">
        <form onSubmit={createRoom} className="glass relative overflow-hidden rounded-3xl p-6 shadow-card animate-fade-up bg-[#120b22]/70"
          style={{ animationDelay: '140ms' }}>
          <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-violet-600/30 blur-3xl" aria-hidden="true" />
          <div className="text-3xl" aria-hidden="true">🎬</div>
          <h2 className="mt-3 font-display text-xl font-bold">Create a room</h2>
          <p className="mt-1 text-sm text-zinc-400">Start a watch party and invite your people with a link.</p>
          <div className="mt-5">
            <label className="label" htmlFor="room-name">Room name</label>
            <input id="room-name" className="input" value={roomName} maxLength={60} disabled={creating}
              onChange={(e) => setRoomName(e.target.value)} placeholder="e.g. Friday Movie Night" />
          </div>
          <div className="mt-4"><ErrorBanner>{createError}</ErrorBanner></div>
          <button type="submit" className="btn-primary mt-4 w-full" disabled={creating}>
            {creating && <Spinner className="h-4 w-4" />}{creating ? 'Creating…' : 'Create room →'}
          </button>
        </form>

        <form onSubmit={joinRoom} className="glass relative overflow-hidden rounded-3xl p-6 shadow-card animate-fade-up bg-[#120b22]/70"
          style={{ animationDelay: '220ms' }}>
          <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-fuchsia-600/25 blur-3xl" aria-hidden="true" />
          <div className="text-3xl" aria-hidden="true">🎟️</div>
          <h2 className="mt-3 font-display text-xl font-bold">Join with a code</h2>
          <p className="mt-1 text-sm text-zinc-400">Got a room code from a friend? Drop it in and hop in.</p>
          <div className="mt-5">
            <label className="label" htmlFor="join-code">Room code</label>
            <input id="join-code" className="input uppercase tracking-[.3em] font-semibold" value={joinCode} maxLength={12}
              disabled={joining} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} placeholder="ABC123"
              autoCapitalize="characters" autoCorrect="off" />
          </div>
          <div className="mt-4"><ErrorBanner>{joinError}</ErrorBanner></div>
          <button type="submit" className="btn-primary mt-4 w-full" disabled={joining}>
            {joining && <Spinner className="h-4 w-4" />}{joining ? 'Joining…' : 'Join room →'}
          </button>
        </form>
      </section>

      <section className="mt-12 animate-fade-up" style={{ animationDelay: '300ms' }}>
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-2xl font-bold">Your rooms</h2>
          <button type="button" className="btn-ghost !py-2 text-xs" onClick={loadRooms} disabled={rooms === null}>
            ↻ Refresh
          </button>
        </div>

        {roomsError && (
          <div className="mt-5"><ErrorBanner>{roomsError}</ErrorBanner></div>
        )}

        {rooms === null ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading rooms">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-40" />)}
          </div>
        ) : rooms.length === 0 ? (
          <div className="glass mt-6 rounded-3xl border-dashed p-10 text-center">
            <div className="text-4xl animate-float inline-block" aria-hidden="true">🍿</div>
            <p className="mt-3 font-display text-lg font-bold">No rooms yet</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-400">
              Create your first room above, or join a friend's with their code. Your recent rooms will live here.
            </p>
          </div>
        ) : (
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rooms.map((room, i) => (
              <li key={room.id} className="animate-fade-up" style={{ animationDelay: `${i * 70}ms` }}>
                <button type="button" onClick={() => onOpenRoom(room.id, room.code)}
                  className="glass group w-full rounded-3xl p-5 text-left shadow-card transition bg-[#120b22]/70
                    hover:-translate-y-1 hover:border-purple-400/50 hover:shadow-glow focus:outline-none focus:ring-4 focus:ring-purple-500/25">
                  <div className="flex items-start justify-between gap-3">
                    <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-violet-600/70 to-fuchsia-600/70 text-lg" aria-hidden="true">▶</span>
                    {room.closed
                      ? <span className="rounded-full bg-red-500/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-red-300">Closed</span>
                      : <span className="rounded-full bg-green-500/15 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-green-300">Open</span>}
                  </div>
                  <h3 className="mt-4 truncate font-display text-lg font-bold group-hover:text-purple-200 transition">{room.name}</h3>
                  <p className="mt-1 truncate text-sm text-zinc-400">
                    {room.playback?.title ? `Now showing: ${room.playback.title}` : 'Nothing playing yet'}
                  </p>
                  <div className="mt-4 flex items-center justify-between text-xs text-zinc-500">
                    <span className="font-mono font-semibold tracking-widest text-purple-300">{room.code}</span>
                    <span>
                      {room.participants.length} {room.participants.length === 1 ? 'person' : 'people'}
                      {room.createdAt ? ` · ${fmtDate(room.createdAt)}` : ''}
                      {String(room.ownerId) === String(user.id) ? ' · You own this' : ''}
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
