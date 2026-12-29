import { useState } from 'react';
import { api, normalizeUser } from '../lib/utils';
import { Logo, Spinner, ErrorBanner } from './ui';

const FEATURES = [
  { icon: '▶', title: 'Perfectly in sync', text: 'Play, pause and seek together — everyone stays on the same second.' },
  { icon: '💬', title: 'Chat while you watch', text: 'React live with your people without leaving the room.' },
  { icon: '🔗', title: 'One invite link', text: 'Share a link or room code. No installs, no fuss.' },
];

export default function Auth({ onAuth, notify }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const switchMode = (m) => { setMode(m); setError(''); };

  async function submit(e) {
    e.preventDefault();
    setError('');
    const em = email.trim();
    if (mode === 'register' && username.trim().length < 2) return setError('Username must be at least 2 characters.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return setError('Enter a valid email address.');
    if (password.length < 6) return setError('Password must be at least 6 characters.');
    setBusy(true);
    try {
      const data = await api(`/api/auth/${mode === 'register' ? 'register' : 'login'}`, {
        method: 'POST',
        body: mode === 'register' ? { username: username.trim(), email: em, password } : { email: em, password },
      });
      if (!data.token) throw new Error('Server did not return a session token. Try again.');
      notify(mode === 'register' ? 'Account created — welcome to VibeRoom!' : 'Welcome back!', 'success');
      onAuth(data.token, normalizeUser(data.user));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="relative z-[2] mx-auto grid min-h-screen w-full max-w-6xl items-center gap-10 px-5 py-10 lg:grid-cols-[1.1fr_1fr]">
      <section className="animate-fade-up text-center lg:text-left">
        <div className="flex justify-center lg:justify-start"><Logo size="lg" /></div>
        <h1 className="mt-8 font-display text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-5xl xl:text-6xl">
          Movie night,<br /><span className="gradient-text">wherever your people are.</span>
        </h1>
        <p className="mx-auto mt-5 max-w-md text-base leading-relaxed text-zinc-400 lg:mx-0">
          Create a room, drop a YouTube or video link, and watch together in perfect sync — with live chat on the side.
        </p>
        <div className="mt-9 grid gap-3 text-left sm:grid-cols-3 lg:max-w-xl">
          {FEATURES.map((f, i) => (
            <article
              key={f.title}
              className="glass rounded-2xl p-4 animate-fade-up hover:border-purple-400/40 hover:bg-purple-500/[0.07] transition"
              style={{ animationDelay: `${120 + i * 110}ms` }}
            >
              <div className="text-xl" aria-hidden="true">{f.icon}</div>
              <h2 className="mt-2 text-sm font-semibold">{f.title}</h2>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">{f.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="relative animate-fade-up" style={{ animationDelay: '150ms' }}>
        <div className="absolute -inset-6 rounded-[2.5rem] bg-gradient-to-br from-violet-600/25 via-fuchsia-600/10 to-transparent blur-2xl" aria-hidden="true" />
        <div className="glass relative rounded-[1.75rem] p-6 shadow-card sm:p-8 bg-[#120b22]/80">
          <div className="grid grid-cols-2 gap-1 rounded-2xl bg-black/40 p-1" role="tablist" aria-label="Auth mode">
            {['login', 'register'].map((m) => (
              <button
                key={m} type="button" role="tab" aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={`rounded-xl py-2.5 text-sm font-semibold capitalize transition ${
                  mode === m ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-glow' : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {m === 'login' ? 'Log in' : 'Sign up'}
              </button>
            ))}
          </div>

          <h2 className="mt-6 font-display text-2xl font-bold">
            {mode === 'login' ? 'Welcome back' : 'Create your account'}
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            {mode === 'login' ? 'Your rooms are waiting for you.' : 'Takes ten seconds. Then the show starts.'}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {mode === 'register' && (
              <div className="animate-fade-in">
                <label className="label" htmlFor="username">Username</label>
                <input id="username" className="input" value={username} autoComplete="username"
                  onChange={(e) => setUsername(e.target.value)} placeholder="e.g. arul" maxLength={30} disabled={busy} />
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input id="email" type="email" className="input" value={email} autoComplete="email"
                onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" disabled={busy} />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <div className="relative">
                <input id="password" type={showPw ? 'text' : 'password'} className="input pr-16" value={password}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" disabled={busy} />
                <button type="button" onClick={() => setShowPw((s) => !s)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-purple-300 hover:text-purple-200"
                  aria-label={showPw ? 'Hide password' : 'Show password'}>
                  {showPw ? 'Hide' : 'Show'}
                </button>
              </div>
              {mode === 'register' && <p className="mt-1.5 text-xs text-zinc-500">At least 6 characters.</p>}
            </div>
            <ErrorBanner>{error}</ErrorBanner>
            <button type="submit" className="btn-primary w-full py-3.5 text-base" disabled={busy}>
              {busy && <Spinner className="h-5 w-5" />}
              {busy ? 'Please wait…' : mode === 'login' ? 'Log in & watch' : 'Create account'}
            </button>
          </form>

          <p className="mt-5 text-center text-sm text-zinc-400">
            {mode === 'login' ? "New to VibeRoom? " : 'Already have an account? '}
            <button type="button" className="font-semibold text-purple-300 hover:text-purple-200"
              onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}>
              {mode === 'login' ? 'Sign up' : 'Log in'}
            </button>
          </p>
        </div>
      </section>
    </main>
  );
}
