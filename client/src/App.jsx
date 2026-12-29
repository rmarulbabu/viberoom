import { useCallback, useEffect, useRef, useState } from 'react';
import { api, normalizeUser } from './lib/utils';
import { Logo, Spinner, Toasts } from './components/ui';
import Auth from './components/Auth';
import Dashboard from './components/Dashboard';
import Room from './components/Room';
import Browse from './components/Browse';
import Browser from './components/Browser';
import Search from './components/Search';
import Nav from './components/Nav';

function parseRoute() {
  const match = window.location.pathname.match(/^\/room\/([^/]+)\/?$/);
  const params = new URLSearchParams(window.location.search);
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const page = match ? 'room'
    : path === '/browse' ? 'browse'
    : path === '/search' ? 'search'
    : path === '/browser' ? 'browser'
    : path === '/my-room' ? 'my-room'
    : 'home';
  return {
    page,
    roomId: match ? decodeURIComponent(match[1]) : null,
    code: params.get('code') || null,
    query: params.get('q') || '',
  };
}

function lastRoom() {
  try { return JSON.parse(localStorage.getItem('viberoom-last-room')); } catch { return null; }
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('viberoom-token'));
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('viberoom-user')); } catch { return null; }
  });
  const [checking, setChecking] = useState(Boolean(localStorage.getItem('viberoom-token')));
  const [route, setRoute] = useState(parseRoute);
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);

  const notify = useCallback((text, type = 'info') => {
    const id = ++toastId.current;
    setToasts((prev) => [...prev.slice(-3), { id, text, type }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3800);
  }, []);

  const navigate = useCallback((path) => {
    if (window.location.pathname + window.location.search !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(parseRoute());
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Validate a stored session on load.
  useEffect(() => {
    if (!token) { setChecking(false); return; }
    let cancelled = false;
    api('/api/auth/me', { token })
      .then((data) => {
        if (cancelled) return;
        const me = normalizeUser(data.user || data);
        if (me) {
          setUser(me);
          localStorage.setItem('viberoom-user', JSON.stringify(me));
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err.status === 401 || err.status === 403) {
          localStorage.removeItem('viberoom-token');
          localStorage.removeItem('viberoom-user');
          setToken(null);
          setUser(null);
          notify('Your session expired — please log in again.', 'info');
        }
        // Network errors keep the cached session so a refresh offline-ish still renders.
      })
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
    // Only on first mount / token identity change from login.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAuth = useCallback((newToken, newUser) => {
    localStorage.setItem('viberoom-token', newToken);
    if (newUser) localStorage.setItem('viberoom-user', JSON.stringify(newUser));
    setToken(newToken);
    setUser(newUser);
    setChecking(false);
    // If they arrived via an invite link, route already points at the room.
    setRoute(parseRoute());
  }, []);

  const handleLogout = useCallback(() => {
    localStorage.removeItem('viberoom-token');
    localStorage.removeItem('viberoom-user');
    setToken(null);
    setUser(null);
    navigate('/');
    notify('Logged out. See you at the next watch party!', 'success');
  }, [navigate, notify]);

  const handleUserUpdate = useCallback((updated) => {
    setUser(updated);
    localStorage.setItem('viberoom-user', JSON.stringify(updated));
  }, []);

  const openRoom = useCallback((roomId, code) => {
    localStorage.setItem('viberoom-last-room', JSON.stringify({ roomId, code: code || null }));
    navigate(`/room/${encodeURIComponent(roomId)}${code ? `?code=${encodeURIComponent(code)}` : ''}`);
  }, [navigate]);

  // My Room: reopen the most recent room, or fall back to the dashboard
  // room list when there is none yet.
  useEffect(() => {
    if (!token || !user || route.page !== 'my-room') return;
    const last = lastRoom();
    if (last?.roomId) openRoom(last.roomId, last.code);
  }, [token, user, route.page, openRoom]);

  if (checking) {
    return (
      <div className="grain relative grid min-h-screen place-items-center">
        <div className="text-center animate-fade-in">
          <Logo size="lg" />
          <p className="mt-6 flex items-center justify-center gap-2.5 text-sm text-zinc-400">
            <Spinner className="h-5 w-5 text-purple-300" /> Rolling the projector…
          </p>
        </div>
        <Toasts toasts={toasts} />
      </div>
    );
  }

  return (
    <div className="grain relative min-h-screen">
      {/* ambient glow orbs */}
      <div className="pointer-events-none fixed -left-32 top-24 z-0 h-72 w-72 rounded-full bg-violet-700/20 blur-3xl" aria-hidden="true" />
      <div className="pointer-events-none fixed -right-32 bottom-24 z-0 h-72 w-72 rounded-full bg-fuchsia-700/15 blur-3xl" aria-hidden="true" />

      {!token || !user ? (
        <Auth onAuth={handleAuth} notify={notify} />
      ) : (
        <>
          <Nav active={route.page === 'room' ? 'my-room' : route.page} onNavigate={navigate} />
          <div className="pb-20 sm:pb-0">
          {route.roomId ? (
            <Room
              key={route.roomId}
              token={token}
              user={user}
              roomId={route.roomId}
              inviteCode={route.code}
              onBack={() => navigate('/')}
              notify={notify}
            />
          ) : route.page === 'browser' ? (
            <main className="relative z-[2] mx-auto w-full max-w-7xl px-4 pb-16 pt-8 sm:px-5">
              <Browser token={token} notify={notify} onOpenRoom={openRoom} />
            </main>
          ) : route.page === 'search' ? (
            <main className="relative z-[2] mx-auto w-full max-w-7xl px-4 pb-16 pt-8 sm:px-5">
              <Search
                key={route.query}
                token={token}
                notify={notify}
                onOpenRoom={openRoom}
                initialQuery={route.query}
              />
            </main>
          ) : route.page === 'browse' ? (
            <main className="relative z-[2] mx-auto w-full max-w-7xl px-4 pb-16 pt-8 sm:px-5">
              <Browse
                token={token}
                notify={notify}
                onOpenRoom={openRoom}
                initialQuery={route.query}
              />
            </main>
          ) : (
            <Dashboard
              token={token}
              user={user}
              onUser={handleUserUpdate}
              onOpenRoom={openRoom}
              onLogout={handleLogout}
              notify={notify}
              onBrowse={() => navigate('/browse')}
            />
          )}
          </div>
        </>
      )}
      <Toasts toasts={toasts} />
    </div>
  );
}
