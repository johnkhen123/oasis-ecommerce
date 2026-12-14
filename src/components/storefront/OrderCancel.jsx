import React, { useState } from 'react';
import { FIELD, LABEL } from './styles';

// Reasons the house sees most often. The last option opens a free-text field so
// a shopper is never forced into a reason that does not fit.
const REASONS = [
  'Changed mind / ordered by mistake',
  'Wrong size or color',
  'Need to update delivery address'
];

const OTHER = 'Another reason';

/**
 * Cancel control for one pending order in "Your account" → Orders.
 *
 * The button only opens a small inline form; nothing is written until the
 * shopper confirms. onCancel(reason) is an async function from the account
 * panel that calls public.cancel_my_order() and refreshes the order list and
 * the catalogue. A rejected promise leaves the form open with the reason.
 */
export default function OrderCancel({ orderLabel = 'this order', onCancel }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(REASONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const openForm = () => {
    setOpen(true);
    setReason(REASONS[0]);
    setCustomReason('');
    setError('');
  };

  const closeForm = () => {
    if (busy) return;
    setOpen(false);
    setError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;

    const chosen = reason === OTHER ? customReason.trim() : reason;

    if (!chosen) {
      setError('Say why the order was cancelled, or choose a reason above.');
      return;
    }

    setBusy(true);
    setError('');

    try {
      await onCancel(chosen);
      setOpen(false);
    } catch (failure) {
      setError(failure?.message || 'The order could not be cancelled. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <div className="mt-3 border-t border-sand/60 pt-3">
        <button
          type="button"
          onClick={openForm}
          className="border border-forest/25 px-3 py-2 text-[9px] uppercase tracking-[0.14em] text-forest transition hover:border-forest disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel Order
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 space-y-3 border-t border-sand/60 pt-3"
      aria-label={`Cancel order ${orderLabel}`}
    >
      <fieldset disabled={busy}>
        <legend className={LABEL}>Reason for cancelling</legend>

        <div className="space-y-2">
          {REASONS.map((option) => (
            <label
              key={option}
              className="flex cursor-pointer items-start gap-2.5 text-[11px] leading-relaxed text-ink"
            >
              <input
                type="radio"
                name={`cancel-reason-${orderLabel}`}
                value={option}
                checked={reason === option}
                onChange={() => setReason(option)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-forest"
              />
              <span>{option}</span>
            </label>
          ))}

          <label className="flex cursor-pointer items-start gap-2.5 text-[11px] leading-relaxed text-ink">
            <input
              type="radio"
              name={`cancel-reason-${orderLabel}`}
              value={OTHER}
              checked={reason === OTHER}
              onChange={() => setReason(OTHER)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-forest"
            />
            <span>{OTHER}</span>
          </label>
        </div>

        {reason === OTHER && (
          <div className="mt-2.5">
            <label htmlFor={`cancel-note-${orderLabel}`} className={LABEL}>
              Your reason
            </label>
            <textarea
              id={`cancel-note-${orderLabel}`}
              rows={2}
              maxLength={500}
              value={customReason}
              onChange={(event) => setCustomReason(event.target.value)}
              placeholder="Tell us in a few words"
              className={FIELD}
            />
          </div>
        )}
      </fieldset>

      {error && (
        <p role="alert" className="border border-sand-deep/60 bg-cream-deep px-3 py-2 text-[11px] leading-relaxed text-ink">
          {error}
        </p>
      )}

      <p className="text-[10px] leading-relaxed text-muted">
        Every piece goes back into stock. A cancelled order cannot be reopened.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className="border border-forest bg-forest px-4 py-2 text-[9px] uppercase tracking-[0.14em] text-cream transition hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Cancelling…' : 'Confirm Cancellation'}
        </button>
        <button
          type="button"
          onClick={closeForm}
          disabled={busy}
          className="text-[9px] uppercase tracking-[0.14em] text-muted underline underline-offset-4 transition hover:text-forest disabled:cursor-not-allowed disabled:opacity-60"
        >
          Keep Order
        </button>
      </div>
    </form>
  );
}
