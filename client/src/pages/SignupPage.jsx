import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Info, Lock, Mail, User } from 'lucide-react';

export default function SignupPage() {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [feedback, setFeedback] = useState('');

  function handleChange(event) {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (feedback) {
      setFeedback('');
    }
  }

  function handleSubmit(event) {
    event.preventDefault();

    if (!formData.name.trim() || !formData.email.trim() || !formData.password) {
      setFeedback('Please fill in your name, email, and password.');
      return;
    }

    if (formData.password !== formData.confirmPassword) {
      setFeedback('Passwords do not match.');
      return;
    }

    setFeedback(
      'Day 1 UI preview: User registration with bcryptjs + PostgreSQL will be wired in the Auth milestone.'
    );
  }

  return (
    <div className="mx-auto max-w-md py-4 sm:py-8">
      <div className="rounded-2xl border border-white/10 bg-navy-900 p-6 shadow-2xl sm:p-8">
        <div className="space-y-2 text-center">
          <span className="inline-flex items-center rounded-full border border-emerald-400/35 bg-emerald-500/10 px-3 py-0.5 text-xs font-semibold text-emerald-300 uppercase">
            Join Broadcast
          </span>
          <h1 className="font-display text-2xl font-bold text-white sm:text-3xl">
            Create Account
          </h1>
          <p className="text-sm text-slate-400">
            Set up your Krikbuzz Live profile for upcoming match alerts.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div>
            <label
              htmlFor="signup-name"
              className="mb-1.5 block text-xs font-semibold tracking-wider text-slate-300 uppercase"
            >
              Full Name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="signup-name"
                name="name"
                type="text"
                autoComplete="name"
                value={formData.name}
                onChange={handleChange}
                placeholder="Aditya Singh"
                className="w-full rounded-xl border border-white/10 bg-navy-950 py-2.5 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="signup-email"
              className="mb-1.5 block text-xs font-semibold tracking-wider text-slate-300 uppercase"
            >
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="signup-email"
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
              htmlFor="signup-password"
              className="mb-1.5 block text-xs font-semibold tracking-wider text-slate-300 uppercase"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="signup-password"
                name="password"
                type="password"
                autoComplete="new-password"
                value={formData.password}
                onChange={handleChange}
                placeholder="Create a strong password"
                className="w-full rounded-xl border border-white/10 bg-navy-950 py-2.5 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="signup-confirm"
              className="mb-1.5 block text-xs font-semibold tracking-wider text-slate-300 uppercase"
            >
              Confirm Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="signup-confirm"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                value={formData.confirmPassword}
                onChange={handleChange}
                placeholder="Repeat password"
                className="w-full rounded-xl border border-white/10 bg-navy-950 py-2.5 pr-4 pl-10 text-sm text-white placeholder-slate-500 transition focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          {feedback && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>{feedback}</span>
            </div>
          )}

          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-navy-950 transition hover:bg-amber-300"
          >
            Create Account
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-400 sm:text-sm">
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-semibold text-amber-300 hover:text-amber-200"
          >
            Sign in here
          </Link>
        </p>
      </div>
    </div>
  );
}
