import { Logo } from './ui';

const ITEMS = [
  { id: 'home', label: 'Home', icon: '🏠', path: '/' },
  { id: 'browse', label: 'Browse', icon: '🧭', path: '/browse' },
  { id: 'search', label: 'Search', icon: '🔍', path: '/search' },
  { id: 'browser', label: 'Browser', icon: '🌐', path: '/browser' },
  { id: 'my-room', label: 'My Room', icon: '🎬', path: '/my-room' },
];

/** Top navigation on desktop, bottom tab bar on mobile. */
export default function Nav({ active, onNavigate }) {
  return (
    <>
      <nav
        aria-label="Main"
        className="sticky top-0 z-[60] border-b border-white/10 bg-[#0b0618]/85 backdrop-blur-xl"
      >
        <div className="mx-auto flex w-full max-w-7xl items-center gap-3 px-4 py-3 sm:px-5">
          <button type="button" onClick={() => onNavigate('/')} aria-label="VibeRoom home" className="shrink-0">
            <Logo />
          </button>
          <div className="ml-auto hidden items-center gap-1.5 sm:flex">
            {ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.path)}
                aria-current={active === item.id ? 'page' : undefined}
                className={`rounded-full px-4 py-2.5 text-sm font-semibold transition focus:outline-none focus:ring-4 focus:ring-purple-500/25 ${
                  active === item.id
                    ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-glow'
                    : 'text-zinc-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span aria-hidden="true">{item.icon}</span> {item.label}
              </button>
            ))}
          </div>
        </div>
      </nav>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-[60] border-t border-white/10 bg-[#0b0618]/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl sm:hidden"
      >
        <div className="grid grid-cols-5">
          {ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.path)}
              aria-current={active === item.id ? 'page' : undefined}
              className={`flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-semibold transition ${
                active === item.id ? 'text-fuchsia-300' : 'text-zinc-400'
              }`}
            >
              <span className="text-lg leading-none" aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}
