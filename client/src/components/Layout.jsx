import Navbar from './Navbar';

export default function Layout({ children }) {
  return (
    <div className="flex min-h-screen flex-col bg-[#060d1f] text-white">
      <Navbar />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
        {children}
      </main>

      <footer className="border-t border-white/10 bg-navy-900/70">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-5 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>
            <span className="font-semibold text-white">Krikbuzz Live</span> —
            Built for India AI Open Round 2 (Day 1 Foundation)
          </p>
          <p className="text-slate-500">
            React • Vite • Express 5 • PostgreSQL • Prisma • WebSockets
          </p>
        </div>
      </footer>
    </div>
  );
}
