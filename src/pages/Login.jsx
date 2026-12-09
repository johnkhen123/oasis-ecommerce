import React, { useState } from 'react';
import { useAuth } from '../lib/auth';
import { recoveryRedirectTo } from '../lib/authRedirect';
import { supabase } from '../supabaseClient';

/**
 * Supabase Auth returns its own technical messages. Map the ones a person can
 * actually act on to plain language, and never echo the raw payload.
 */
function describeSignInError(error) {
  const code = error?.code ?? '';
  const message = error?.message ?? '';

  if (code === 'invalid_credentials' || /invalid login credentials/i.test(message)) {
    return 'Incorrect email or password. Check both and try again.';
  }
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return 'This email has not been confirmed yet. Confirm it from the Supabase email, or ask the owner to confirm the user in the Supabase dashboard.';
  }
  if (
    code === 'too_many_requests' ||
    code === 'over_request_rate_limit' ||
    /rate limit|too many requests/i.test(message)
  ) {
    return 'Too many sign-in attempts. Wait a minute, then try again.';
  }
  if (code === 'user_banned') {
    return 'This account has been disabled. Contact the owner.';
  }
  if (/failed to fetch|network ?error|load failed/i.test(message)) {
    return 'Could not reach the sign-in service. Check your internet connection and try again.';
  }
  return message || 'Sign-in failed. Please try again.';
}

export default function Login() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [resetMode, setResetMode] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;

    setError('');
    setNotice('');
    setBusy(true);

    if (resetMode) {
      try {
        const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: recoveryRedirectTo(window.location)
        });
        if (resetError) {
          setError(resetError.message);
          return;
        }
        setNotice(
          'If that email belongs to an account, a reset link is on its way. Open it on this device to choose a new password.'
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    try {
      const { error: signInError } = await signIn(email.trim(), password);
      if (signInError) {
        setError(describeSignInError(signInError));
        return;
      }
      setPassword('');
    } catch (unexpected) {
      setError(describeSignInError(unexpected));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex w-full flex-1 items-center justify-center overflow-y-auto bg-cream p-6">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-8 shadow-float">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-line bg-cream/70 font-display text-lg text-forest">
            O
          </span>
          <h2 className="font-display text-2xl leading-tight text-ink">
            {resetMode ? 'Reset your password' : 'Clothing Manager Sign In'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {resetMode
              ? 'Enter the account email and Supabase will send a secure reset link.'
              : 'Staff access to the Clothing Organization control panel.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label htmlFor="admin-email" className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              autoFocus
              autoComplete="email"
              disabled={busy}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-2 focus:ring-sage/25 disabled:bg-cream/60"
              placeholder="you@example.com"
            />
          </div>

          {!resetMode && (
            <div>
              <label htmlFor="admin-password" className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
                Password
              </label>
              <input
                id="admin-password"
                type="password"
                required
                autoComplete="current-password"
                disabled={busy}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-2 focus:ring-sage/25 disabled:bg-cream/60"
                placeholder="••••••••"
              />
            </div>
          )}

          {error && (
            <p
              role="alert"
              aria-live="polite"
              className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs leading-relaxed text-clay"
            >
              {error}
            </p>
          )}

          {notice && (
            <p
              role="status"
              className="rounded-xl border border-sage/40 bg-forest-soft px-3.5 py-2.5 text-xs leading-relaxed text-forest"
            >
              {notice}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || !email.trim() || (!resetMode && !password)}
            className="w-full rounded-full bg-forest py-2.5 text-sm font-medium text-cream shadow-[0_1px_2px_rgba(29,44,34,0.18)] transition-colors hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy
              ? resetMode
                ? 'Sending…'
                : 'Signing in…'
              : resetMode
                ? 'Email me a reset link'
                : 'Sign in'}
          </button>

          <button
            type="button"
            onClick={() => {
              setResetMode((current) => !current);
              setError('');
              setNotice('');
            }}
            className="w-full text-center text-[10px] uppercase tracking-[0.16em] text-muted underline underline-offset-4 hover:text-forest"
          >
            {resetMode ? 'Back to sign in' : 'Forgot your password?'}
          </button>
        </form>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-muted/80">
          Sign in with the email and password of your manager account. Manager access is
          granted by the owner; this page never stores your password.
        </p>
      </div>
    </div>
  );
}
