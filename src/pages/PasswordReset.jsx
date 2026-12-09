import React, { useState } from 'react';
import { supabase } from '../supabaseClient';

/**
 * Landing screen for a Supabase password-recovery link.
 *
 * The Supabase client exchanges the recovery link for a short-lived session
 * (detectSessionInUrl is on), so updateUser() can set the new password without
 * asking for the old one. The password is never stored by this app.
 */
export default function PasswordReset({ onDone }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Choose a password of at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }

    setBusy(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setBusy(false);

    if (updateError) {
      setError(
        /session|jwt|expired/i.test(updateError.message)
          ? 'This reset link has expired or was already used. Request a new one from the sign-in page.'
          : updateError.message
      );
      return;
    }

    setPassword('');
    setConfirm('');
    setDone(true);
  };

  return (
    <div className="flex min-h-dvh w-full items-center justify-center bg-cream p-6">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-8 shadow-float">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-line bg-cream/70 font-display text-lg text-forest">
            O
          </span>
          <h1 className="font-display text-2xl leading-tight text-ink">Choose a new password</h1>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Oasis House account security
          </p>
        </div>

        {done ? (
          <div className="space-y-4">
            <p className="rounded-xl border border-sage/40 bg-forest-soft px-3.5 py-2.5 text-xs leading-relaxed text-forest">
              Your password has been changed. You can continue using the site with the new
              password.
            </p>
            <button
              type="button"
              onClick={onDone}
              className="w-full rounded-full bg-forest py-2.5 text-sm font-medium text-cream transition-colors hover:bg-forest-deep"
            >
              Continue
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div>
              <label
                htmlFor="reset-password"
                className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                New password
              </label>
              <input
                id="reset-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                disabled={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-2 focus:ring-sage/25 disabled:bg-cream/60"
                placeholder="At least 8 characters"
              />
            </div>

            <div>
              <label
                htmlFor="reset-confirm"
                className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.16em] text-muted"
              >
                Confirm password
              </label>
              <input
                id="reset-confirm"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                disabled={busy}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                className="w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-2 focus:ring-sage/25 disabled:bg-cream/60"
                placeholder="Repeat the new password"
              />
            </div>

            {error && (
              <p
                role="alert"
                aria-live="polite"
                className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs leading-relaxed text-clay"
              >
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={busy || !password || !confirm}
              className="w-full rounded-full bg-forest py-2.5 text-sm font-medium text-cream transition-colors hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save new password'}
            </button>

            <button
              type="button"
              onClick={onDone}
              className="w-full text-center text-[10px] uppercase tracking-[0.16em] text-muted underline underline-offset-4 hover:text-forest"
            >
              Back to the store
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
