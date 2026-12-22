import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import {
  Activity,
  LogOut,
  Menu,
  Radio,
  ShieldCheck,
  Tv,
  X,
} from 'lucide-react';
import {
  AUTH_CHANGED_EVENT,
  checkBackendHealth,
  clearStoredAuth,
  getStoredAuth,
} from '../services/api';

const PUBLIC_NAV_LINKS = [
  { to: '/', label: 'Home' },
  { to: '/matches', label: 'Match Centre' },
];

export default function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [apiStatus, setApiStatus] = useState('checking');
  const [authUser, setAuthUser] = useState(() => getStoredAuth().user);

  useEffect(() => {
    const syncAuth = () => setAuthUser(getStoredAuth().user);
    window.addEventListener(AUTH_CHANGED_EVENT, syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function verifyApi() {
      try {
        const data = await checkBackendHealth();
        if (active) {
          setApiStatus(data?.status === 'ok' ? 'online' : 'degraded');
        }
      } catch {
        if (active) {
          setApiStatus('offline');
        }
      }
    }

    verifyApi();
    return () => {
      active = false;
    };
  }, []);

  const linkClass = ({ isActive }) =>
    [
      'rounded-lg px-3 py-2 text-sm font-medium transition-colors',
      isActive
        ? 'bg-amber-400/15 text-amber-300 ring-1 ring-amber-400/40'
        : 'text-slate-200 hover:bg-white/5 hover:text-white',
    ].join(' ');

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#060d1f]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6 lg:px-8">
        <Link
          to="/"
          className="flex items-center gap-2.5 text-white focus:outline-none"
          onClick={() => setMenuOpen(false)}
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-navy-950 shadow-lg shadow-amber-500/20">
            <Tv className="h-5 w-5" />
          </span>
          <div className="flex flex-col">
            <span className="font-display text-lg font-bold tracking-tight text-white">
              Krikbuzz <span className="text-amber-400">Live</span>
            </span>
            <span className="text-[10px] font-medium tracking-widest text-slate-400 uppercase">
              Broadcast Desk
            </span>
          </div>
        </Link>

        <nav className="hidden items-center gap-1.5 md:flex" aria-label="Primary">
          {PUBLIC_NAV_LINKS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={linkClass}
              end={item.to === '/'}
            >
              {item.label}
            </NavLink>
          ))}
          {!authUser && (
            <>
              <NavLink to="/login" className={linkClass}>
                Login
              </NavLink>
              <NavLink to="/signup" className={linkClass}>
                Sign Up
              </NavLink>
            </>
          )}
        </nav>

        <div className="flex items-center gap-3">
          <div
            title="Live check against GET /api/health"
            className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-navy-900 px-3 py-1 text-xs font-medium sm:flex"
          >
            {apiStatus === 'online' ? (
              <>
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="text-emerald-300">API Online</span>
              </>
            ) : apiStatus === 'checking' ? (
              <>
                <Activity className="h-3.5 w-3.5 animate-pulse text-amber-300" />
                <span className="text-slate-300">Checking API</span>
              </>
            ) : (
              <>
                <Radio className="h-3.5 w-3.5 text-slate-400" />
                <span className="text-slate-400">API Offline</span>
              </>
            )}
          </div>

          {authUser ? (
            <div className="hidden items-center gap-2 md:flex">
              <span className="rounded-lg border border-white/10 bg-navy-900 px-2.5 py-1 text-xs font-medium text-slate-200">
                {authUser.name}
              </span>
              <button
                type="button"
                onClick={clearStoredAuth}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-amber-400/40 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          ) : (
            <Link
              to="/matches"
              className="hidden items-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/40 transition hover:bg-emerald-500/25 lg:inline-flex"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Live Desk
            </Link>
          )}

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex items-center justify-center rounded-lg border border-white/10 bg-navy-900 p-2 text-slate-200 transition hover:border-amber-400/40 hover:text-white md:hidden"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="border-t border-white/10 bg-navy-900 px-4 py-3 md:hidden">
          <nav className="flex flex-col gap-1.5" aria-label="Mobile navigation">
            {PUBLIC_NAV_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={linkClass}
                end={item.to === '/'}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </NavLink>
            ))}
            {authUser ? (
              <button
                type="button"
                onClick={() => {
                  clearStoredAuth();
                  setMenuOpen(false);
                }}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-200 hover:bg-white/5"
              >
                <LogOut className="h-4 w-4" />
                Sign Out ({authUser.name})
              </button>
            ) : (
              <>
                <NavLink
                  to="/login"
                  className={linkClass}
                  onClick={() => setMenuOpen(false)}
                >
                  Login
                </NavLink>
                <NavLink
                  to="/signup"
                  className={linkClass}
                  onClick={() => setMenuOpen(false)}
                >
                  Sign Up
                </NavLink>
              </>
            )}
          </nav>
        </div>
      )}
    </header>
  );
}
