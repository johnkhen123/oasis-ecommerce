import React, { useState } from 'react';
import { StarIcon } from './icons';
import StarRating from './StarRating';
import { FIELD, LABEL } from './styles';

function StarPicker({ value, onChange, disabled }) {
  const [hovered, setHovered] = useState(0);
  const active = hovered || value;

  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label="Your rating">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          role="radio"
          aria-checked={value === star}
          aria-label={star === 1 ? '1 star' : `${star} stars`}
          disabled={disabled}
          onMouseEnter={() => setHovered(star)}
          onMouseLeave={() => setHovered(0)}
          onFocus={() => setHovered(star)}
          onBlur={() => setHovered(0)}
          onClick={() => onChange(star)}
          className={`p-0.5 transition disabled:opacity-50 ${
            star <= active ? 'text-forest' : 'text-sand-deep/50 hover:text-forest/60'
          }`}
        >
          <StarIcon className="h-5 w-5" />
        </button>
      ))}
    </div>
  );
}

/**
 * Review tools for one order in the customer's history.
 *
 * A review is only offered when the database would accept it: the order is
 * Completed and the customer has confirmed receipt. The rules are enforced in
 * public.submit_product_review(); this panel mirrors them so the option is
 * never shown for pending, processing or cancelled orders.
 */
export default function OrderReviewTools({
  order,
  items = [],
  reviewsByItem = {},
  onConfirmReceipt,
  onSubmitReview
}) {
  const [openItemId, setOpenItemId] = useState(null);
  const [rating, setRating] = useState(5);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (order.status === 'Cancelled') return null;

  const received = Boolean(order.received_at);

  const openForm = (itemId) => {
    setOpenItemId(itemId);
    setRating(5);
    setBody('');
    setError('');
  };

  const closeForm = () => {
    setOpenItemId(null);
    setBody('');
    setError('');
  };

  const handleConfirmReceipt = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onConfirmReceipt();
    } catch (failure) {
      setError(failure?.message || 'Receipt could not be confirmed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReview = async (event, orderItemId) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmitReview({ orderItemId, rating, body });
      closeForm();
    } catch (failure) {
      setError(failure?.message || 'Your review could not be saved. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (order.status !== 'Completed') {
    return (
      <p className="mt-3 border-t border-sand/60 pt-3 text-[10px] uppercase tracking-[0.14em] text-muted">
        Reviews open once this order is completed.
      </p>
    );
  }

  if (!received) {
    return (
      <div className="mt-3 border-t border-sand/60 pt-3">
        <p className="text-[11px] leading-relaxed text-muted">
          Received this order? Confirm it to share a note about the pieces.
        </p>
        {error && <p className="mt-2 text-[11px] text-ink">{error}</p>}
        <button
          type="button"
          onClick={handleConfirmReceipt}
          disabled={busy}
          className="mt-2.5 border border-forest/25 px-3 py-2 text-[9px] uppercase tracking-[0.14em] text-forest transition hover:border-forest disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? 'Confirming…' : 'Confirm receipt'}
        </button>
      </div>
    );
  }

  if (items.length === 0) return null;

  return (
    <div className="mt-3 space-y-2.5 border-t border-sand/60 pt-3">
      <p className="text-[10px] uppercase tracking-[0.14em] text-muted">Your reviews</p>

      {items.map((item) => {
        const review = reviewsByItem[item.id];
        const editing = openItemId === item.id;

        return (
          <div key={item.id} className="border border-sand/60 bg-cream-deep/30 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 text-[11px] text-ink">
                {item.name}
                {item.size ? <span className="text-muted"> · {item.size}</span> : null}
              </p>

              {review ? (
                <span className="flex shrink-0 items-center gap-2">
                  <StarRating value={review.rating} starClassName="h-3 w-3" />
                  <span className="text-[9px] uppercase tracking-[0.14em] text-muted">Submitted</span>
                </span>
              ) : !editing ? (
                <button
                  type="button"
                  onClick={() => openForm(item.id)}
                  className="shrink-0 text-[9px] uppercase tracking-[0.14em] text-forest underline underline-offset-4"
                >
                  Write a review
                </button>
              ) : null}
            </div>

            {review ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                {review.body || `Rated ${review.rating} of 5.`}
              </p>
            ) : editing ? (
              <form onSubmit={(event) => handleSubmitReview(event, item.id)} className="mt-3 space-y-3">
                <div>
                  <p className={LABEL}>Your rating</p>
                  <StarPicker value={rating} onChange={setRating} disabled={busy} />
                </div>

                <div>
                  <label htmlFor={`review-body-${item.id}`} className={LABEL}>
                    Your note <span className="normal-case tracking-normal text-muted/70">(optional)</span>
                  </label>
                  <textarea
                    id={`review-body-${item.id}`}
                    rows={3}
                    maxLength={2000}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    placeholder="How does it fit? How does it feel to wear?"
                    className={FIELD}
                  />
                </div>

                {error && <p className="text-[11px] text-ink">{error}</p>}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={busy}
                    className="border border-forest bg-forest px-4 py-2 text-[9px] uppercase tracking-[0.14em] text-cream transition hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? 'Saving…' : 'Submit review'}
                  </button>
                  <button
                    type="button"
                    onClick={closeForm}
                    disabled={busy}
                    className="text-[9px] uppercase tracking-[0.14em] text-muted underline underline-offset-4 hover:text-forest"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
