import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Info, Lock, Mail } from 'lucide-react';
import { loginUser, setStoredAuth } from '../services/api';

export default function LoginPage() {
  const navigate = useNavigate();
  const [formData, setFormData] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  function handleChange(event) {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (error) {
      setError('');
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!formData.email.trim() || !formData.password) {
      setError('Please enter both your email and password.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const data = await loginUser({
        email: formData.email.trim(),
        password: formData.password,
      });
      setStoredAuth({ token: data.token, user: data.user });
      navigate('/matches');
    } catch (err) {
      setError(
        err?.response?.data?.error ||
          err?.message ||
          'Login failed. Please verify your credentials.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md py-4 sm:py-8">
      <div className="rounded-2xl border border-white/10 bg-navy-900 p-6 shadow-2xl sm:p-8">
        <div className="space-y-2 text-center">
          <span className="inline-flex items-center rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-0.5 text-xs font-semibold text-amber-300 uppercase">
            Broadcast Access
          </span>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
            Sign In
          </h1>
          <p className="text-sm text-slate-400">
            Sign in to connect to the live WebSocket scoreboard stream.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div>
            <label
              htmlFor="login-email"
              className="mb-1.5 block text-xs font-semibold tracking-wider text-slate-300 uppercase"
            >
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-white/10 bg-navy-950 py-2.5 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1.5 block text-xs font-semibold tracking-wider text-slate-300 uppercase"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={formData.password}
                onChange={handleChange}
                placeholder="••••••••"
                className="w-full rounded-xl border border-white/10 bg-navy-950 py-2.5 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3 text-xs text-rose-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-navy-950 transition hover:bg-amber-300 disabled:opacity-60"
          >
            {submitting ? 'Signing In…' : 'Sign In'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-400 sm:text-sm">
          New to Krikbuzz Live?{' '}
          <Link
            to="/signup"
            className="font-semibold text-amber-300 hover:text-amber-200"
          >
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
