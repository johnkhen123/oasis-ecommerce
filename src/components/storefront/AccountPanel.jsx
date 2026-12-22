import React, { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { useAuth } from '../../lib/auth';
import { recoveryRedirectTo } from '../../lib/authRedirect';
import { formatCurrency, formatDateTime, initials, paymentStatusLabel, paymentToneClass } from '../../lib/format';
import { confirmOrderReceipt, fetchMyReviews, submitProductReview } from '../../lib/reviews';
import { CheckIcon, CloseIcon, GoogleIcon } from './icons';
import OrderReviewTools from './OrderReviewTools';
import OrderCancel from './OrderCancel';
import GcashPaymentModal from './GcashPaymentModal';
import OrderReceiptModal from './OrderReceiptModal';
import { BUTTON, FIELD, LABEL } from './styles';

const STATUS_TRACK = [
  { key: 'Pending', label: 'Placed' },
  { key: 'Processing', label: 'Processing' },
  { key: 'Completed', label: 'Completed' }
];

const BASE_ORDER_COLUMNS =
  'id, order_number, items, total_amount, status, created_at, customer_name, customer_email, phone, address, payment_method';
const PAYMENT_COLUMNS = 'payment_status, payment_reference, paid_at';
const CANCEL_COLUMNS = 'cancelled_at, cancellation_reason';
const ORDER_COLUMNS = `${BASE_ORDER_COLUMNS}, ${PAYMENT_COLUMNS}, ${CANCEL_COLUMNS}`;
const ORDER_COLUMNS_WITH_PAYMENT = `${BASE_ORDER_COLUMNS}, ${PAYMENT_COLUMNS}`;
const ORDER_COLUMNS_WITH_CANCEL = `${BASE_ORDER_COLUMNS}, ${CANCEL_COLUMNS}`;

/** Load this customer's orders, dropping optional columns the database lacks. */
async function fetchMyOrders(customerId) {
  const columnSets = [
    ORDER_COLUMNS,
    ORDER_COLUMNS_WITH_PAYMENT,
    ORDER_COLUMNS_WITH_CANCEL,
    BASE_ORDER_COLUMNS
  ];
  let lastResult = null;
  for (const columns of columnSets) {
    const result = await supabase
      .from('orders')
      .select(columns)
      .eq('customer_id', customerId)
      .order('created_at', { ascending: false });
    if (!result.error) return result;
    lastResult = result;
  }
  return lastResult;
}

function progressIndex(status) {
  if (status === 'Completed') return 2;
  if (status === 'Processing') return 1;
  if (status === 'Cancelled') return -1;
  return 0;
}

export default function AccountPanel({ open, onClose, onProfileResolved, onReviewSubmitted, onOrderCancelled }) {
  const { user, refreshProfile } = useAuth();

  const [profileData, setProfileData] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [orders, setOrders] = useState([]);
  const [reviewsReady, setReviewsReady] = useState(false);
  const [myReviews, setMyReviews] = useState({});
  const [orderItems, setOrderItems] = useState({});
  const [tab, setTab] = useState('orders');
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [gcashOrder, setGcashOrder] = useState(null);
  const [receiptOrder, setReceiptOrder] = useState(null);

  const [authMode, setAuthMode] = useState('signin');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const loadSession = async () => {
      if (!open) return;
      const { data: { session } } = await supabase.auth.getSession();
      const sessionUser = session?.user || null;

      if (!sessionUser) {
        if (!cancelled) {
          setProfileData(null);
          setOrders([]);
          setReviewsReady(false);
          setMyReviews({});
          setOrderItems({});
        }
        return;
      }

      if (!cancelled) setLoadingProfile(true);

      const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('id, email, full_name, phone, address')
        .eq('id', sessionUser.id)
        .maybeSingle();

      if (profileError) console.error('Could not load customer profile:', profileError.message);

      const meta = sessionUser.user_metadata || {};
      const resolved = {
        name:
          profile?.full_name ||
          meta.full_name ||
          String(sessionUser.email || '').split('@')[0] ||
          'Customer',
        email: profile?.email || sessionUser.email || '',
        phone: profile?.phone || meta.phone || '',
        address: profile?.address || meta.address || ''
      };

      // Payment and cancellation columns arrive with later migrations; the
      // helper drops whichever group the database does not have yet.
      const { data: orderRows } = await fetchMyOrders(sessionUser.id);

      // Reviews only exist once the proposed product_reviews migration is
      // applied. Until then the order history stays exactly as it was.
      const reviewResult = await fetchMyReviews();
      const receiptByOrder = {};
      const itemsByOrder = {};
      const reviewsByItem = {};
      const orderIds = (orderRows || []).map((order) => order.id);

      if (reviewResult.available && orderIds.length > 0) {
        const [{ data: receiptRows }, { data: itemRows }] = await Promise.all([
          supabase.from('orders').select('id, received_at').in('id', orderIds),
          supabase
            .from('order_items')
            .select('id, order_id, product_id, name, size, quantity')
            .in('order_id', orderIds)
        ]);

        (receiptRows || []).forEach((row) => {
          receiptByOrder[row.id] = row.received_at || null;
        });

        (itemRows || []).forEach((row) => {
          itemsByOrder[row.order_id] = [...(itemsByOrder[row.order_id] || []), row];
        });
      }

      reviewResult.reviews.forEach((review) => {
        reviewsByItem[review.order_item_id] = review;
      });

      if (cancelled) return;

      setProfileData(resolved);
      setReviewsReady(reviewResult.available);
      setMyReviews(reviewsByItem);
      setOrderItems(itemsByOrder);
      setOrders(
        (orderRows || []).map((order) => ({
          ...order,
          received_at: receiptByOrder[order.id] ?? null
        }))
      );
      setLoadingProfile(false);
      onProfileResolved?.({ name: resolved.name, email: resolved.email });
    };

    loadSession();

    return () => {
      cancelled = true;
    };
    // onProfileResolved is a callback from the page; re-running on every parent
    // render would refetch the profile in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  const flash = (message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 3000);
  };

  const handleEmailAuth = async (event) => {
    event.preventDefault();
    setAuthError('');
    setAuthNotice('');
    setAuthBusy(true);

    const email = authEmail.trim();
    const { data, error: authFailure } = authMode === 'signup'
      ? await supabase.auth.signUp({
          email,
          password: authPassword,
          options: { data: { full_name: authName.trim() || email.split('@')[0] } }
        })
      : await supabase.auth.signInWithPassword({ email, password: authPassword });

    setAuthBusy(false);

    if (authFailure) {
      setAuthError(authFailure.message);
      return;
    }

    if (authMode === 'signup' && !data.session) {
      setAuthError('Account created. Confirm your email address, then sign in.');
      setAuthMode('signin');
      return;
    }

    setAuthPassword('');
    setNotice('Signed in. Welcome back.');
  };

  // Google sign-in leaves the page, so the busy state stays on until the
  // browser returns. Only a failure turns it off again.
  const handleGoogleAuth = async () => {
    if (googleBusy || authBusy) return;
    setAuthError('');
    setAuthNotice('');
    setGoogleBusy(true);

    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin }
      });

      if (oauthError) {
        setGoogleBusy(false);
        setAuthError(
          /provider is not enabled|unsupported provider|not enabled/i.test(oauthError.message)
            ? 'Google sign-in is not turned on for this store yet. Use your email and password.'
            : oauthError.message
        );
      }
    } catch (oauthFailure) {
      setGoogleBusy(false);
      setAuthError(oauthFailure?.message || 'Google sign-in is not available right now. Please use your email and password.');
    }
  };

  const handlePasswordReset = async () => {
    setAuthError('');
    setAuthNotice('');
    const email = authEmail.trim();

    if (!email) {
      setAuthError('Enter your email address first, then request the reset link.');
      return;
    }

    setAuthBusy(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: recoveryRedirectTo(window.location)
    });
    setAuthBusy(false);

    if (resetError) {
      setAuthError(resetError.message);
      return;
    }

    setAuthNotice(
      'If that email belongs to an account, a reset link is on its way. Open it on this device to choose a new password.'
    );
  };

  const handleSignOut = async () => {
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError(signOutError.message);
      return;
    }
    setProfileData(null);
    setOrders([]);
    setReviewsReady(false);
    setMyReviews({});
    setOrderItems({});
    setEditing(false);
    setNotice('Signed out.');
  };

  const handleConfirmReceipt = async (orderId) => {
    const { data, error: receiptError } = await confirmOrderReceipt(orderId);
    if (receiptError) throw receiptError;

    setOrders((current) =>
      current.map((order) =>
        order.id === orderId
          ? { ...order, received_at: data?.received_at || new Date().toISOString() }
          : order
      )
    );
    flash('Receipt confirmed. You can now review your pieces.');
  };

  const handleSubmitReview = async ({ orderItemId, rating, body }) => {
    const { data, error: reviewError } = await submitProductReview({ orderItemId, rating, body });
    if (reviewError) throw reviewError;

    const saved = {
      id: data?.review_id,
      order_item_id: orderItemId,
      product_id: data?.product_id,
      rating: Number(data?.rating) || rating,
      body: data?.body || null,
      created_at: data?.created_at || new Date().toISOString()
    };

    setMyReviews((current) => ({ ...current, [orderItemId]: saved }));
    flash('Thank you — your review is now published.');
    onReviewSubmitted?.();
  };

  // The same database rule as the manager screen: public.cancel_order()
  // restores stock exactly once and records the reason. Nothing is written
  // from the browser, so a retry cannot return the stock twice.
  const handleCancelOrder = async (order, reason) => {
    const { data, error: cancelError } = await supabase.rpc('cancel_order', {
      p_order_id: order.id,
      p_reason: reason || null
    });

    // The database message names the rule that was refused, so it is shown as
    // it is. Only a missing message gets a plain fallback.
    if (cancelError) {
      throw new Error(cancelError.message || 'The order could not be cancelled. Please try again.');
    }

    const label = order.order_number || `#${order.id}`;
    const cancelled = {
      status: data?.status || 'Cancelled',
      cancelled_at: new Date().toISOString(),
      cancellation_reason: reason || null
    };

    // The card turns to CANCELLED at once, without a page reload.
    setOrders((current) =>
      current.map((row) => (row.id === order.id ? { ...row, ...cancelled } : row))
    );

    const confirmation = data?.already_cancelled
      ? `Order ${label} was already cancelled. Stock was not changed again.`
      : `Order ${label} cancelled. ${data?.units_restored ?? 0} item(s) returned to stock.`;

    flash(confirmation);

    // Read the order list back, so the card matches the row the database now
    // holds. A read that lands before the commit must not undo the change.
    if (user?.id) {
      const { data: freshRows } = await fetchMyOrders(user.id);

      if (freshRows) {
        setOrders((current) => {
          const previous = new Map(current.map((row) => [row.id, row]));
          return freshRows.map((row) =>
            row.id === order.id ? { ...previous.get(row.id), ...row, ...cancelled } : { ...previous.get(row.id), ...row }
          );
        });
      }
    }

    // The storefront catalogue still shows the old stock until it is refetched.
    onOrderCancelled?.(data, confirmation);
  };

  const handleSaveProfile = async (event) => {
    event.preventDefault();
    if (!profileData || !user?.id) return;

    setBusy(true);
    setError('');

    const { error: saveError } = await supabase
      .from('profiles')
      .update({
        full_name: profileData.name,
        phone: profileData.phone,
        address: profileData.address
      })
      .eq('id', user.id);

    setBusy(false);

    if (saveError) {
      setError(`Could not save your details: ${saveError.message}`);
      return;
    }

    await refreshProfile();
    onProfileResolved?.({ name: profileData.name, email: profileData.email });
    setEditing(false);
    flash('Profile updated');
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-forest-deep/45 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Your account"
        className="relative flex h-full w-full max-w-xl flex-col bg-cream shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-sand/70 px-5 py-4 sm:px-7">
          <div>
            <h2 className="font-display text-2xl text-forest">
              {profileData ? 'Your account' : 'Sign in'}
            </h2>
            <p className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-muted">
              {profileData ? profileData.email : 'Orders, addresses and saved pieces'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close account" className="p-2 text-forest">
            <CloseIcon />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-7">
          {notice && (
            <p className="mb-5 flex items-center gap-2 border border-sage/60 bg-sage-soft/40 px-3 py-2.5 text-xs text-forest">
              <CheckIcon className="h-4 w-4" /> {notice}
            </p>
          )}
          {error && (
            <p className="mb-5 border border-sand-deep/60 bg-cream-deep px-3 py-2.5 text-xs text-ink">{error}</p>
          )}

          {loadingProfile && !profileData ? (
            <div className="space-y-3">
              <div className="h-20 animate-pulse bg-cream-deep" />
              <div className="h-32 animate-pulse bg-cream-deep" />
            </div>
          ) : !profileData ? (
            <div className="mx-auto max-w-sm">
              <p className="font-display text-2xl leading-snug text-forest">
                Keep your orders in one calm place.
              </p>
              <p className="mt-2 text-sm leading-relaxed text-muted">
                Sign in to follow deliveries, save your address and revisit your order history.
              </p>

              <form onSubmit={handleEmailAuth} className="mt-7 space-y-4">
                {authMode === 'signup' && (
                  <div>
                    <label htmlFor="account-name" className={LABEL}>
                      Full name
                    </label>
                    <input
                      id="account-name"
                      type="text"
                      value={authName}
                      onChange={(event) => setAuthName(event.target.value)}
                      placeholder="Your full name"
                      className={FIELD}
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="account-email" className={LABEL}>
                    Email
                  </label>
                  <input
                    id="account-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={authEmail}
                    onChange={(event) => setAuthEmail(event.target.value)}
                    placeholder="you@email.com"
                    className={FIELD}
                  />
                </div>

                <div>
                  <label htmlFor="account-password" className={LABEL}>
                    Password
                  </label>
                  <input
                    id="account-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                    value={authPassword}
                    onChange={(event) => setAuthPassword(event.target.value)}
                    placeholder="At least 6 characters"
                    className={FIELD}
                  />
                </div>

                {authError && (
                  <p className="border border-sand-deep/60 bg-cream-deep px-3 py-2.5 text-xs text-ink">{authError}</p>
                )}

                {authNotice && (
                  <p role="status" className="border border-sage/40 bg-forest-soft px-3 py-2.5 text-xs leading-relaxed text-forest">
                    {authNotice}
                  </p>
                )}

                <button type="submit" disabled={authBusy || googleBusy} className={`${BUTTON} w-full`}>
                  {authBusy ? 'Please wait…' : authMode === 'signup' ? 'Create account' : 'Sign in'}
                </button>
              </form>

              <div className="my-6 flex items-center gap-3">
                <span className="h-px flex-1 bg-sand/70" />
                <span className="text-[9px] uppercase tracking-[0.18em] text-muted">OR</span>
                <span className="h-px flex-1 bg-sand/70" />
              </div>

              <button
                type="button"
                onClick={handleGoogleAuth}
                disabled={googleBusy || authBusy}
                className="flex w-full items-center justify-center gap-2.5 rounded-sm border border-sand bg-white/70 px-5 py-3 text-[11px] uppercase tracking-[0.16em] text-forest transition hover:border-forest hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <GoogleIcon className="h-4 w-4" />
                {googleBusy ? 'Opening Google…' : 'Continue with Google'}
              </button>

              <div className="mt-6 space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode(authMode === 'signup' ? 'signin' : 'signup');
                    setAuthError('');
                    setAuthNotice('');
                  }}
                  className="w-full text-center text-[10px] uppercase tracking-[0.16em] text-muted underline underline-offset-4 hover:text-forest"
                >
                  {authMode === 'signup' ? 'Already have an account? Sign in' : 'New here? Create an account'}
                </button>

                {authMode === 'signin' && (
                  <button
                    type="button"
                    onClick={handlePasswordReset}
                    disabled={authBusy || googleBusy}
                    className="w-full text-center text-[10px] uppercase tracking-[0.16em] text-muted underline underline-offset-4 hover:text-forest disabled:opacity-50"
                  >
                    Forgot your password?
                  </button>
                )}
              </div>

              <p className="mt-8 border-t border-sand/70 pt-4 text-[11px] leading-relaxed text-muted">
                An account is needed to place an order. Your bag and delivery details are kept while
                you sign in, so nothing you entered is lost.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex items-center gap-4 border border-sand/70 bg-cream-deep/40 p-4">
                <div
                  aria-hidden="true"
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-sand bg-forest-soft font-display text-xl tracking-[0.08em] text-forest"
                >
                  {initials(profileData.name, profileData.email)}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-xl text-forest">{profileData.name}</p>
                  <p className="truncate text-[11px] text-muted">{profileData.email}</p>
                  {profileData.phone && <p className="mt-0.5 text-[11px] text-muted">{profileData.phone}</p>}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="shrink-0 border border-forest/25 px-3 py-2 text-[9px] uppercase tracking-[0.14em] text-forest transition hover:border-forest"
                  >
                    Log out
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing((value) => !value)}
                    className="shrink-0 border border-forest/25 px-3 py-2 text-[9px] uppercase tracking-[0.14em] text-forest transition hover:border-forest"
                  >
                    {editing ? 'Cancel' : 'Edit'}
                  </button>
                </div>
              </div>

              {editing && (
                <form onSubmit={handleSaveProfile} className="space-y-4 border border-sand/70 p-4">
                  <div>
                    <label htmlFor="profile-name" className={LABEL}>
                      Full name
                    </label>
                    <input
                      id="profile-name"
                      type="text"
                      required
                      value={profileData.name}
                      onChange={(event) => setProfileData({ ...profileData, name: event.target.value })}
                      className={FIELD}
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-phone" className={LABEL}>
                      Contact number
                    </label>
                    <input
                      id="profile-phone"
                      type="tel"
                      value={profileData.phone}
                      onChange={(event) => setProfileData({ ...profileData, phone: event.target.value })}
                      className={FIELD}
                    />
                  </div>
                  <div>
                    <label htmlFor="profile-address" className={LABEL}>
                      Default delivery address
                    </label>
                    <textarea
                      id="profile-address"
                      rows={2}
                      value={profileData.address}
                      onChange={(event) => setProfileData({ ...profileData, address: event.target.value })}
                      className={FIELD}
                    />
                  </div>
                  <button type="submit" disabled={busy} className={`${BUTTON} w-full`}>
                    {busy ? 'Saving…' : 'Save changes'}
                  </button>
                </form>
              )}

              <div className="flex gap-2 border-b border-sand/70">
                {[
                  { key: 'orders', label: `Orders (${orders.length})` },
                  { key: 'address', label: 'Address' }
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTab(item.key)}
                    className={`-mb-px border-b px-4 py-2.5 text-[10px] uppercase tracking-[0.16em] transition ${
                      tab === item.key
                        ? 'border-forest text-forest'
                        : 'border-transparent text-muted hover:text-forest'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {tab === 'orders' ? (
                orders.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted">
                    No orders yet. Your first order will appear here.
                  </p>
                ) : (
                  <div className="space-y-4">
                    {orders.map((order) => {
                      const step = progressIndex(order.status);
                      const paymentInfo = paymentStatusLabel(order);
                      return (
                        <article key={order.id} className="border border-sand/70 p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-[10px] uppercase tracking-[0.16em] text-muted">
                                {order.order_number || `Order #${order.id}`}
                              </p>
                              <p className="mt-0.5 text-[10px] text-muted/80">{formatDateTime(order.created_at)}</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="border border-sand px-2.5 py-1 text-[9px] uppercase tracking-[0.14em] text-forest">
                                {order.status || 'Pending'}
                              </span>
                              {String(order.payment_method || '').toLowerCase() === 'gcash' && order.status !== 'Cancelled' && (
                                <span
                                  className={`rounded-full border px-2.5 py-1 text-[9px] font-semibold uppercase tracking-[0.14em] ${paymentToneClass(paymentInfo.tone)}`}
                                >
                                  {paymentInfo.label}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => setReceiptOrder(order)}
                                className="border border-forest/25 px-2.5 py-1 text-[9px] uppercase tracking-[0.14em] text-forest transition hover:border-forest"
                              >
                                View receipt
                              </button>
                            </div>
                          </div>

                          {order.payment_reference && (
                            <p className="mt-2 text-[10px] text-muted">
                              GCash reference: <span className="font-mono text-forest">{order.payment_reference}</span>
                            </p>
                          )}

                          {step >= 0 ? (
                            <div className="mt-4 flex items-center gap-1.5">
                              {STATUS_TRACK.map((stage, index) => (
                                <React.Fragment key={stage.key}>
                                  {index > 0 && (
                                    <span className={`h-px flex-1 ${step >= index ? 'bg-forest/40' : 'bg-sand'}`} />
                                  )}
                                  <span
                                    className={`flex flex-col items-center gap-1 ${
                                      step >= index ? 'text-forest' : 'text-muted/60'
                                    }`}
                                  >
                                    <span
                                      className={`h-1.5 w-1.5 rounded-full ${
                                        step >= index ? 'bg-forest' : 'bg-sand'
                                      }`}
                                    />
                                    <span className="text-[8px] uppercase tracking-[0.1em]">{stage.label}</span>
                                  </span>
                                </React.Fragment>
                              ))}
                            </div>
                          ) : (
                            <div className="mt-3 border-t border-sand/60 pt-3">
                              <p className="text-[10px] uppercase tracking-[0.14em] text-muted">
                                This order was cancelled.
                              </p>
                              {order.cancellation_reason && (
                                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                                  Reason: {order.cancellation_reason}
                                </p>
                              )}
                            </div>
                          )}

                          {String(order.status || '').trim().toLowerCase() === 'pending' &&
                            String(order.payment_method || '').toLowerCase() === 'gcash' &&
                            paymentStatusLabel(order).label === 'Awaiting confirmation' && (
                              <div className="mt-3 border-t border-sand/60 pt-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setGcashOrder({
                                      orderId: order.id,
                                      orderNumber: order.order_number || `ORD-${String(order.id).padStart(5, '0')}`,
                                      total: Number(order.total_amount) || 0
                                    })
                                  }
                                  className="border border-[#007DFE] bg-[#007DFE] px-3 py-2 text-[9px] uppercase tracking-[0.14em] text-white transition hover:brightness-95"
                                >
                                  Pay with GCash
                                </button>
                              </div>
                            )}

                          {String(order.status || '').trim().toLowerCase() === 'pending' && (
                            <OrderCancel
                              orderLabel={order.order_number || `#${order.id}`}
                              onCancel={(reason) => handleCancelOrder(order, reason)}
                            />
                          )}

                          <div className="mt-4 space-y-1.5 border-t border-sand/60 pt-3">
                            {Array.isArray(order.items) && order.items.map((item, index) => (
                              <div key={index} className="flex justify-between gap-3 text-[11px] text-muted">
                                <span className="truncate">
                                  {item.name} × {item.quantity}
                                  {item.size || item.selectedSize ? ` · ${item.size || item.selectedSize}` : ''}
                                </span>
                                <span className="shrink-0">
                                  {formatCurrency(Number(item.price) * Number(item.quantity))}
                                </span>
                              </div>
                            ))}
                            <div className="flex justify-between gap-3 pt-1.5 text-[11px] text-forest">
                              <span className="uppercase tracking-[0.14em]">Total</span>
                              <span>{formatCurrency(order.total_amount)}</span>
                            </div>
                          </div>

                          {reviewsReady ? (
                            <OrderReviewTools
                              order={order}
                              items={orderItems[order.id] || []}
                              reviewsByItem={myReviews}
                              onConfirmReceipt={() => handleConfirmReceipt(order.id)}
                              onSubmitReview={handleSubmitReview}
                            />
                          ) : (
                            <p className="mt-3 border-t border-sand/60 pt-3 text-[10px] uppercase tracking-[0.14em] text-muted">
                              Customer reviews are not available yet.
                            </p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="border border-sand/70 p-4">
                  <p className={LABEL}>Primary delivery address</p>
                  <p className="text-sm leading-relaxed text-ink">
                    {profileData.address || 'No address saved yet. Add one with Edit.'}
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={handleSignOut}
                className="w-full border border-forest/20 py-2.5 text-[10px] uppercase tracking-[0.16em] text-muted transition hover:border-forest hover:text-forest"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>

      {receiptOrder && (
        <OrderReceiptModal
          order={receiptOrder}
          customer={profileData}
          onClose={() => setReceiptOrder(null)}
        />
      )}

      {gcashOrder && (
        <GcashPaymentModal
          order={gcashOrder}
          defaultPhone={profileData?.phone || ''}
          onCancel={() => setGcashOrder(null)}
          onPaid={({ reference }) => {
            setOrders((current) =>
              current.map((row) =>
                row.id === gcashOrder.orderId
                  ? { ...row, payment_status: 'Settled', payment_reference: reference }
                  : row
              )
            );
            setGcashOrder(null);
            flash('GCash payment confirmed. Your order is settled.');
          }}
        />
      )}
    </div>
  );
}
