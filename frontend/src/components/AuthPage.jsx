import React, { useState } from 'react';
import {
  Shield,
  UserCheck,
  Loader2,
  Zap,
  Sparkles,
  Trophy,
  MessageSquare,
  Eye,
  EyeOff
} from 'lucide-react';
import { api, saveAuth } from '../lib/api.js';

const HIGHLIGHTS = [
  { icon: Zap, title: 'Sub-second Live Scores', desc: 'Real-time WebSocket feed with gapless replay on reconnect.' },
  { icon: Sparkles, title: 'Grounded AI Commentary', desc: 'Every delivery explained plus Ask the Match voice Q&A.' },
  { icon: Trophy, title: 'Over Predictions', desc: 'Pick the next over runs bucket and climb the live leaderboard.' },
  { icon: MessageSquare, title: 'Moderated Fan Chat', desc: 'Live match banter protected by AI abuse moderation.' }
];

export default function AuthPage({ onSuccess }) {
  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data =
        mode === 'signup'
          ? await api.signup({ name, email, password })
          : await api.login({ email, password });
      if (!data?.token || !data?.user) {
        throw new Error('Unexpected response from server. Check VITE_API_URL and backend health.');
      }
      saveAuth(data.token, data.user);
      onSuccess(data.user, data.token);
    } catch (err) {
      setError(err.message || 'Authentication failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function fillDemo(type) {
    setMode('login');
    setError('');
    if (type === 'admin') {
      setEmail('admin@krikbuzz.live');
      setPassword('Admin@12345');
    } else {
      setEmail('rohan@krikbuzz.live');
      setPassword('Password123');
    }
  }

  return (
    <div className="stadium-bg flex min-h-screen flex-col items-center justify-center px-4 py-8 text-slate-100">
      <div className="grid w-full max-w-4xl items-center gap-8 lg:grid-cols-12 lg:gap-10">
        {/* Left: Branding & Match Centre Highlights */}
        <section className="space-y-6 lg:col-span-6" aria-label="About Krikbuzz Live">
          <div className="flex items-center gap-3">
            <img src="/icon.svg" alt="" className="h-12 w-12 rounded-2xl shadow-lg shadow-amber-500/15" />
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                Krikbuzz <span className="text-amber-400">Live</span>
              </h1>
              <p className="text-xs font-medium text-emerald-400 sm:text-sm">
                ● Live Match Centre with AI
              </p>
            </div>
          </div>

          <p className="max-w-md text-sm leading-relaxed text-slate-300 sm:text-base">
            Sign in to enter the live stadium feed — real-time ball-by-ball updates, AI commentary, over predictions, and fan chat in one place.
          </p>

          <ul className="hidden space-y-3 sm:grid sm:grid-cols-2 sm:gap-3 sm:space-y-0 lg:grid-cols-1">
            {HIGHLIGHTS.map(({ icon: Icon, title, desc }) => (
              <li
                key={title}
                className="flex items-start gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-3.5"
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
                  <Icon className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold text-white">{title}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{desc}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* Right: Sign In / Sign Up Card */}
        <section className="lg:col-span-6" aria-label="Authentication form">
          <div className="card-glass animate-slide-up w-full rounded-3xl p-6 shadow-2xl sm:p-7">
            <div className="mb-5">
              <h2 className="font-display text-xl font-bold text-white">
                {mode === 'signup' ? 'Create your fan account' : 'Sign in to watch live'}
              </h2>
              <p className="mt-1 text-xs text-slate-400 sm:text-sm">
                {mode === 'signup'
                  ? 'Join for free to predict overs, chat live, and ask the match AI.'
                  : 'Log in with your email to access the live scoreboard and predictions.'}
              </p>
            </div>

            <div className="mb-5 grid grid-cols-2 rounded-xl bg-slate-900/90 p-1" role="tablist" aria-label="Auth mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                onClick={() => {
                  setMode('login');
                  setError('');
                }}
                className={`rounded-lg py-2.5 text-sm font-semibold transition ${
                  mode === 'login' ? 'bg-amber-400 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signup'}
                onClick={() => {
                  setMode('signup');
                  setError('');
                }}
                className={`rounded-lg py-2.5 text-sm font-semibold transition ${
                  mode === 'signup' ? 'bg-amber-400 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                }`}
              >
                Sign up
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label htmlFor="auth-name" className="mb-1.5 block text-xs font-medium text-slate-300">
                    Full name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Aarav Patel"
                    autoComplete="name"
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-slate-300">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="fan@krikbuzz.live"
                  autoComplete="email"
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="mb-1.5 block text-xs font-medium text-slate-300">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    className="w-full rounded-xl border border-slate-700/80 bg-slate-950/70 py-2.5 pl-3.5 pr-10 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 transition hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-200"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-3 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-300 disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {mode === 'signup' ? 'Create Account & Enter' : 'Sign In & Watch Live'}
              </button>
            </form>

            <div className="mt-5 border-t border-slate-800 pt-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Quick demo login
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fillDemo('fan')}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/70 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-emerald-400/50 hover:text-white"
                >
                  <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
                  Demo Fan
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('admin')}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/70 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-amber-400/50 hover:text-white"
                >
                  <Shield className="h-3.5 w-3.5 text-amber-400" />
                  Demo Admin
                </button>
              </div>
              <p className="mt-2.5 text-center text-[11px] text-slate-500">
                {mode === 'login' ? (
                  <>
                    New to Krikbuzz Live?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('signup');
                        setError('');
                      }}
                      className="font-semibold text-amber-400 hover:underline"
                    >
                      Create an account
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError('');
                      }}
                      className="font-semibold text-amber-400 hover:underline"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
