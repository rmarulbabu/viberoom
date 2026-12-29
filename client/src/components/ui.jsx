import { initials } from '../lib/utils';

export function Logo({ size = 'md' }) {
  const box = size === 'lg' ? 'h-14 w-14 rounded-2xl' : 'h-10 w-10 rounded-xl';
  const text = size === 'lg' ? 'text-3xl' : 'text-xl';
  return (
    <span className="inline-flex items-center gap-3">
      <span className={`${box} relative grid place-items-center bg-gradient-to-br from-violet-600 via-purple-600 to-fuchsia-600 shadow-glow`}>
        <svg viewBox="0 0 24 24" className="h-1/2 w-1/2 fill-white" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>
        <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-fuchsia-400 blur-[1px]" />
      </span>
      <span className={`${text} font-display font-bold tracking-tight`}>
        Vibe<span className="gradient-text">Room</span>
      </span>
    </span>
  );
}

export function Spinner({ className = 'h-5 w-5' }) {
  return (
    <svg className={`${className} animate-spin`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10v3a7 7 0 0 1 7 7h3z" fill="currentColor" />
    </svg>
  );
}

export function Avatar({ name, color = '#a855f7', size = 'md', online }) {
  const dims = { sm: 'h-8 w-8 text-[11px]', md: 'h-10 w-10 text-xs', lg: 'h-14 w-14 text-base' }[size];
  return (
    <span className="relative inline-flex shrink-0">
      <span
        className={`${dims} grid place-items-center rounded-full font-bold text-white ring-2 ring-white/15`}
        style={{ background: `linear-gradient(135deg, ${color}, ${color}99 55%, #1e1033)` }}
        aria-hidden="true"
      >
        {initials(name)}
      </span>
      {online !== undefined && (
        <span
          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#100b1e] ${
            online ? 'bg-green-400 animate-pulse-dot' : 'bg-zinc-600'
          }`}
          title={online ? 'Online' : 'Offline'}
        />
      )}
    </span>
  );
}

export function Skeleton({ className = '' }) {
  return (
    <div
      className={`rounded-2xl bg-[linear-gradient(110deg,rgba(255,255,255,.05)_40%,rgba(168,85,247,.14)_50%,rgba(255,255,255,.05)_60%)] bg-[length:200%_100%] animate-shimmer ${className}`}
    />
  );
}

export function ErrorBanner({ children }) {
  if (!children) return null;
  return (
    <div role="alert" className="animate-fade-in rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
      {children}
    </div>
  );
}

export function ConfirmModal({ open, title, body, confirmLabel, danger, busy, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/70 p-4 backdrop-blur-sm animate-fade-in" onClick={onCancel}>
      <div
        role="dialog" aria-modal="true" aria-label={title}
        className="glass w-full max-w-sm rounded-3xl p-6 shadow-card animate-scale-in bg-[#140d26]/95"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-display text-lg font-bold">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-zinc-400">{body}</p>
        <div className="mt-6 flex gap-3">
          <button type="button" className="btn-ghost flex-1" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            type="button" autoFocus disabled={busy}
            className={`${danger ? 'btn-danger' : 'btn-primary'} flex-1`}
            onClick={onConfirm}
          >
            {busy ? <Spinner className="h-4 w-4" /> : null}{confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Toasts({ toasts }) {
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[90] flex w-full max-w-sm -translate-x-1/2 flex-col items-center gap-2 px-4" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`animate-toast-in pointer-events-auto flex w-auto max-w-full items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-card backdrop-blur-xl ${
            t.type === 'error'
              ? 'border-red-400/40 bg-red-950/85 text-red-100'
              : t.type === 'success'
                ? 'border-green-400/30 bg-[#0c1f16]/90 text-green-100'
                : 'border-purple-400/30 bg-[#180f30]/90 text-zinc-100'
          }`}
        >
          <span aria-hidden="true">{t.type === 'error' ? '⚠' : t.type === 'success' ? '✓' : '✦'}</span>
          <span className="break-words">{t.text}</span>
        </div>
      ))}
    </div>
  );
}
