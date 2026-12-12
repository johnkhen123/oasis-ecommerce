import React, { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { CHECKOUT_PENDING_KEY } from '../../lib/cart';
import { CloseIcon } from './icons';
import { BUTTON, FIELD, LABEL } from './styles';

// The live Clothing organization. New customers join this organization through
// the signup trigger; the value is sent as metadata so the account is tied to
// the same store the shopper is buying from.
const DEFAULT_ORG_ID = '2807b5c5-7a31-4097-a391-ee398a5109d0';

/**
 * The sign-in / register gate shown when a guest presses "Place order".
 *
 * Nothing the shopper typed is cleared: the bag lives in localStorage and the
 * delivery details stay in the checkout form behind this dialog. After a
 * successful sign-in or sign-up the dialog closes and the caller places the
 * order with the authenticated account.
 */
export default function CheckoutAuthModal({
  open,
  onClose,
  onAuthenticated,
  prefill = {},
  orgId = DEFAULT_ORG_ID
}) {
  // The parent mounts this dialog when it opens, so these start from the
  // checkout form: a typed name or email is never asked for twice.
  const [mode, setMode] = useState('signin');
  const [fullName, setFullName] = useState(prefill.name || '');
  const [email, setEmail] = useState(prefill.email || '');
  const [phone, setPhone] = useState(prefill.phone || '');
  const [address, setAddress] = useState(prefill.address || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const switchMode = (next) => {
    setMode(next);
    setError('');
    setNotice('');
    setPassword('');
  };

  // The profile row is created by the database trigger on signup. Only the
  // editable fields are written here: role and org_id are decided by the
  // database and cannot be set from the browser.
  const saveProfileDetails = async (userId, details) => {
    const payload = {};
    if (details.name) payload.full_name = details.name;
    if (details.phone) payload.phone = details.phone;
    if (details.address) payload.address = details.address;
    if (Object.keys(payload).length === 0) return;

    const { error: profileError } = await supabase.from('profiles').update(payload).eq('id', userId);
    if (profileError) {
      // The order must still go through; the profile can be completed later.
      console.error('Could not save customer details:', profileError.message);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;

    setError('');
    setNotice('');
    setBusy(true);

    const cleanEmail = email.trim();
    const cleanName = fullName.trim();

    try {
      if (mode === 'register') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              full_name: cleanName || cleanEmail.split('@')[0],
              phone: phone.trim() || null,
              address: address.trim() || null,
              org_id: orgId
            }
          }
        });

        if (signUpError) {
          setError(signUpError.message);
          return;
        }

        if (!data.session) {
          // Email confirmation is turned on: the account exists but the order
          // cannot be linked to it until the shopper confirms and signs in.
          setNotice('Account created. Confirm your email address, then sign in here to finish your order.');
          switchMode('signin');
          setEmail(cleanEmail);
          return;
        }

        await saveProfileDetails(data.user.id, {
          name: cleanName,
          phone: phone.trim(),
          address: address.trim()
        });

        onAuthenticated(data.session, {
          name: cleanName || cleanEmail.split('@')[0],
          email: cleanEmail,
          phone: phone.trim(),
          address: address.trim()
        });
        return;
      }

      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password
      });

      if (signInError) {
        setError(signInError.message);
        return;
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, email, phone, address')
        .eq('id', data.user.id)
        .maybeSingle();

      onAuthenticated(data.session, {
        name: prefill.name || profile?.full_name || fullName.trim(),
        email: data.user.email || cleanEmail,
        phone: prefill.phone || profile?.phone || '',
        address: prefill.address || profile?.address || ''
      });
    } catch (authError) {
      setError(authError?.message || 'Sign in did not complete. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    if (busy) return;
    setError('');
    setNotice('');
    setBusy(true);

    try {
      // A flag lets the shop reopen the bag after Google sends the shopper
      // back. The bag and the delivery fields are kept in localStorage.
      window.localStorage.setItem(CHECKOUT_PENDING_KEY, '1');

      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}${window.location.pathname}` }
      });

      if (oauthError) {
        window.localStorage.removeItem(CHECKOUT_PENDING_KEY);
        setError(
          /provider is not enabled|unsupported provider/i.test(oauthError.message)
            ? 'Google sign-in is not turned on for this store yet. Use your email and password.'
            : oauthError.message
        );
      }
    } catch (oauthFailure) {
      window.localStorage.removeItem(CHECKOUT_PENDING_KEY);
      setError(oauthFailure?.message || 'Google sign-in is not available right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-forest-deep/45 p-4 backdrop-blur-[2px] sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-auth-title"
        className="my-auto flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden bg-cream shadow-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-sand/70 px-5 py-4 sm:px-7">
          <div>
            <h2 id="checkout-auth-title" className="font-display text-2xl text-forest">
              {mode === 'signin' ? 'Sign in' : 'Create your account'}
            </h2>
            <p className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-muted">
              One step before your order is placed
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close sign in" className="p-1 text-forest hover:text-forest-deep">
            <CloseIcon />
          </button>
        </div>

        <div className="shrink-0 border-b border-sand/70 px-5 sm:px-7">
          <div className="flex gap-6">
            {[
              { key: 'signin', label: 'Sign in' },
              { key: 'register', label: 'Register' }
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => switchMode(tab.key)}
                aria-pressed={mode === tab.key}
                className={`-mb-px border-b px-0.5 py-3 text-[10px] uppercase tracking-[0.18em] transition ${
                  mode === tab.key
                    ? 'border-forest text-forest'
                    : 'border-transparent text-muted hover:text-forest'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">
          <p className="text-xs leading-relaxed text-muted">
            Your bag stays exactly as it is. {mode === 'signin' ? 'Sign in' : 'Create an account'} to place your order
            and keep your delivery details for next time.
          </p>

          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            {mode === 'register' && (
              <div>
                <label htmlFor="checkout-auth-name" className={LABEL}>
                  Full name
                </label>
                <input
                  id="checkout-auth-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  placeholder="Your full name"
                  className={FIELD}
                />
              </div>
            )}

            <div>
              <label htmlFor="checkout-auth-email" className={LABEL}>
                Email
              </label>
              <input
                id="checkout-auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@email.com"
                className={FIELD}
              />
            </div>

            <div>
              <label htmlFor="checkout-auth-password" className={LABEL}>
                Password
              </label>
              <input
                id="checkout-auth-password"
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 6 characters"
                className={FIELD}
              />
            </div>

            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="checkout-auth-phone" className={LABEL}>
                    Contact number <span className="normal-case tracking-normal">(optional)</span>
                  </label>
                  <input
                    id="checkout-auth-phone"
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="09123456789"
                    className={FIELD}
                  />
                </div>

                <div>
                  <label htmlFor="checkout-auth-address" className={LABEL}>
                    Delivery address <span className="normal-case tracking-normal">(optional)</span>
                  </label>
                  <textarea
                    id="checkout-auth-address"
                    rows={2}
                    autoComplete="street-address"
                    value={address}
                    onChange={(event) => setAddress(event.target.value)}
                    placeholder="Street, barangay, city"
                    className={FIELD}
                  />
                </div>
              </>
            )}

            {error && (
              <p className="border border-sand-deep/60 bg-cream-deep px-3 py-2.5 text-xs text-ink">{error}</p>
            )}

            {notice && (
              <p role="status" className="border border-sage/40 bg-forest-soft px-3 py-2.5 text-xs leading-relaxed text-forest">
                {notice}
              </p>
            )}

            <button type="submit" disabled={busy} className={`${BUTTON} w-full`}>
              {busy
                ? 'Please wait…'
                : mode === 'register'
                  ? 'Create account and place order'
                  : 'Sign in and place order'}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <span className="h-px flex-1 bg-sand/70" />
            <span className="text-[9px] uppercase tracking-[0.18em] text-muted">or</span>
            <span className="h-px flex-1 bg-sand/70" />
          </div>

          <button
            type="button"
            onClick={handleGoogle}
            disabled={busy}
            className="flex w-full items-center justify-center gap-2.5 border border-sand bg-white/70 px-5 py-3 text-[11px] uppercase tracking-[0.16em] text-forest transition hover:border-forest disabled:opacity-50"
          >
            <span aria-hidden="true" className="font-display text-sm">G</span>
            Continue with Google
          </button>

          <p className="mt-5 text-center text-[10px] uppercase tracking-[0.14em] text-muted">
            {mode === 'signin' ? 'New to Oasis House?' : 'Already have an account?'}{' '}
            <button
              type="button"
              onClick={() => switchMode(mode === 'signin' ? 'register' : 'signin')}
              className="text-forest underline underline-offset-4"
            >
              {mode === 'signin' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}

