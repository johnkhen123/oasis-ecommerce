import React, { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { useAuth } from '../../lib/auth';
import { recoveryRedirectTo } from '../../lib/authRedirect';
import { formatCurrency, formatDateTime } from '../../lib/format';
import { confirmOrderReceipt, fetchMyReviews, submitProductReview } from '../../lib/reviews';
import { CheckIcon, CloseIcon } from './icons';
import OrderReviewTools from './OrderReviewTools';
import { BUTTON, FIELD, LABEL } from './styles';

const DEFAULT_AVATAR = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150';

// Mirrors the `avatars` bucket: 5 MiB, image/jpeg, image/png, image/webp,
// image/gif. Checking here first turns a bucket rejection into a plain message.
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const AVATAR_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif'
};

function avatarExtension(file) {
  const byType = AVATAR_EXTENSIONS[file.type];
  if (byType) return byType;
  // Some pickers hand over an empty MIME type; fall back to the file name.
  const byName = (file.name.split('.').pop() || '').toLowerCase();
  if (byName === 'jpg' || byName === 'jpeg') return 'jpg';
  return AVATAR_EXTENSIONS[`image/${byName}`] || '';
}

// Avatars live in a private bucket. A stored value is either a legacy public
// URL or an object path that has to be exchanged for a short-lived signed URL.
// Failures are returned, never turned into the default image: a silent fallback
// is indistinguishable from "the new photo reverted", which is exactly how this
// bug used to present itself.
async function resolveAvatarUrl(value) {
  if (!value) return { url: DEFAULT_AVATAR, error: null };
  if (/^https?:\/\//i.test(value)) return { url: value, error: null };
  const { data, error } = await supabase.storage.from('avatars').createSignedUrl(value, 3600);
  if (error || !data?.signedUrl) {
    return {
      url: DEFAULT_AVATAR,
      error: error?.message || 'Storage did not return a signed URL for the saved photo.'
    };
  }
  return { url: data.signedUrl, error: null };
}

const STATUS_TRACK = [
  { key: 'Pending', label: 'Placed' },
  { key: 'Processing', label: 'Processing' },
  { key: 'Completed', label: 'Completed' }
];

function progressIndex(status) {
  if (status === 'Completed') return 2;
  if (status === 'Processing') return 1;
  if (status === 'Cancelled') return -1;
  return 0;
}

export default function AccountPanel({ open, onClose, onProfileResolved, onReviewSubmitted }) {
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
  const [uploading, setUploading] = useState(false);

  const [authMode, setAuthMode] = useState('signin');
  const [authName, setAuthName] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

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
        .select('id, email, full_name, phone, address, avatar_url')
        .eq('id', sessionUser.id)
        .maybeSingle();

      if (profileError) console.error('Could not load customer profile:', profileError.message);

      const meta = sessionUser.user_metadata || {};
      const avatar = await resolveAvatarUrl(profile?.avatar_url || meta.avatar_url || '');
      if (avatar.error) console.error('Could not load the profile photo:', avatar.error);
      const resolved = {
        name: profile?.full_name || meta.full_name || sessionUser.email.split('@')[0],
        email: profile?.email || sessionUser.email,
        phone: profile?.phone || meta.phone || '',
        address: profile?.address || meta.address || '',
        avatar: avatar.url
      };

      const { data: orderRows } = await supabase
        .from('orders')
        .select('id, order_number, items, total_amount, status, created_at')
        .eq('customer_id', sessionUser.id)
        .order('created_at', { ascending: false });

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

  // Uploads go to the private 'avatars' bucket under the user's own folder.
  // The database stores the object path; the UI shows a signed URL.
  const handleAvatarUpload = async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file || !profileData) return;

    setUploading(true);
    setError('');
    setNotice('');

    let uploadedPath = '';
    let profileSaved = false;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Please sign in again to change your photo.');

      if (file.size === 0) throw new Error('That image file is empty. Please choose another one.');
      if (file.size > MAX_AVATAR_BYTES) throw new Error('Please choose an image smaller than 5 MB.');

      const extension = avatarExtension(file);
      if (!extension) throw new Error('Please choose a JPG, PNG, WebP or GIF image.');

      const filePath = `${session.user.id}/${Date.now()}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, file, { cacheControl: '3600', upsert: false, contentType: file.type || undefined });
      if (uploadError) throw new Error(`Could not upload your photo: ${uploadError.message}`);
      uploadedPath = filePath;

      // Read the row back. An UPDATE that the policies filter out returns no
      // error and no rows, so without this check a blocked save looked like a
      // successful one and the old photo came back on the next open.
      const { data: savedProfile, error: profileError } = await supabase
        .from('profiles')
        .update({ avatar_url: filePath })
        .eq('id', session.user.id)
        .select('avatar_url')
        .maybeSingle();

      if (profileError) throw new Error(`Could not save your photo: ${profileError.message}`);
      if (!savedProfile || savedProfile.avatar_url !== filePath) {
        throw new Error('Could not save your photo to your profile. Please try again.');
      }
      profileSaved = true;

      const { error: metaError } = await supabase.auth.updateUser({ data: { avatar_url: filePath } });
      if (metaError) console.error('Could not copy the photo path to user metadata:', metaError.message);

      const { url, error: signError } = await resolveAvatarUrl(filePath);
      if (signError) {
        throw new Error(`Your photo was saved, but it could not be displayed: ${signError}`);
      }

      setProfileData({ ...profileData, avatar: url });
      await refreshProfile();
      flash('Photo updated');
    } catch (uploadFailure) {
      // Only clean up when nothing points at the object yet; once the profile
      // row holds the path, deleting it would break the saved photo.
      if (uploadedPath && !profileSaved) {
        try {
          await supabase.storage.from('avatars').remove([uploadedPath]);
        } catch (cleanupFailure) {
          console.error('Could not remove the unused upload:', cleanupFailure?.message ?? cleanupFailure);
        }
      }
      setError(uploadFailure.message || 'Could not update your photo. Please try again.');
    } finally {
      setUploading(false);
      input.value = '';
    }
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

                <button type="submit" disabled={authBusy} className={`${BUTTON} w-full`}>
                  {authBusy ? 'Please wait…' : authMode === 'signup' ? 'Create account' : 'Sign in'}
                </button>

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
                    disabled={authBusy}
                    className="w-full text-center text-[10px] uppercase tracking-[0.16em] text-muted underline underline-offset-4 hover:text-forest disabled:opacity-50"
                  >
                    Forgot your password?
                  </button>
                )}
              </form>

              <p className="mt-8 border-t border-sand/70 pt-4 text-[11px] leading-relaxed text-muted">
                You can also check out as a guest — your order number and email are all you need to
                track a delivery.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex items-center gap-4 border border-sand/70 bg-cream-deep/40 p-4">
                <div className="relative shrink-0">
                  <img
                    src={profileData.avatar}
                    alt=""
                    className="h-16 w-16 rounded-full object-cover"
                  />
                  <label className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-full bg-forest-deep/60 text-[8px] uppercase tracking-[0.1em] text-cream opacity-0 transition hover:opacity-100">
                    {uploading ? '…' : 'Change'}
                    <input type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
                  </label>
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-xl text-forest">{profileData.name}</p>
                  <p className="truncate text-[11px] text-muted">{profileData.email}</p>
                  {profileData.phone && <p className="mt-0.5 text-[11px] text-muted">{profileData.phone}</p>}
                </div>

                <button
                  type="button"
                  onClick={() => setEditing((value) => !value)}
                  className="shrink-0 border border-forest/25 px-3 py-2 text-[9px] uppercase tracking-[0.14em] text-forest transition hover:border-forest"
                >
                  {editing ? 'Cancel' : 'Edit'}
                </button>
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
                      return (
                        <article key={order.id} className="border border-sand/70 p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-[10px] uppercase tracking-[0.16em] text-muted">
                                {order.order_number || `Order #${order.id}`}
                              </p>
                              <p className="mt-0.5 text-[10px] text-muted/80">{formatDateTime(order.created_at)}</p>
                            </div>
                            <span className="border border-sand px-2.5 py-1 text-[9px] uppercase tracking-[0.14em] text-forest">
                              {order.status || 'Pending'}
                            </span>
                          </div>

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
                            <p className="mt-3 text-[10px] uppercase tracking-[0.14em] text-muted">
                              This order was cancelled.
                            </p>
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
    </div>
  );
}
