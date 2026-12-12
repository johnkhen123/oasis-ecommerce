import React, { useEffect, useState } from 'react';
import { CloseIcon } from './icons';
import { BUTTON, FIELD, LABEL } from './styles';

/**
 * Shown only when a signed-in shopper has no phone or address on their profile.
 * The order needs both, so the missing pieces are asked for here, once, and
 * saved back to the account for the next order.
 */
export default function CheckoutDetailsModal({ open, onClose, onSave, initial = {} }) {
  const [name, setName] = useState(initial.name || '');
  const [phone, setPhone] = useState(initial.phone || '');
  const [address, setAddress] = useState(initial.address || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (busy) return;

    setError('');
    setBusy(true);

    try {
      await onSave({
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim()
      });
    } catch (saveError) {
      setError(saveError?.message || 'Your details could not be saved. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[55] flex items-start justify-center overflow-y-auto bg-forest-deep/45 p-4 backdrop-blur-[2px] sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkout-details-title"
        className="my-auto w-full max-w-sm bg-cream shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-sand/70 px-5 py-4">
          <div>
            <h2 id="checkout-details-title" className="font-display text-xl text-forest">
              Delivery details
            </h2>
            <p className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-muted">Needed to place your order</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close delivery details" className="p-1 text-forest hover:text-forest-deep">
            <CloseIcon />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 px-5 py-5">
          <div>
            <label htmlFor="checkout-details-name" className={LABEL}>
              Full name
            </label>
            <input
              id="checkout-details-name"
              type="text"
              required
              autoComplete="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Your full name"
              className={FIELD}
            />
          </div>

          <div>
            <label htmlFor="checkout-details-phone" className={LABEL}>
              Contact number
            </label>
            <input
              id="checkout-details-phone"
              type="tel"
              required
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="09123456789"
              className={FIELD}
            />
          </div>

          <div>
            <label htmlFor="checkout-details-address" className={LABEL}>
              Delivery address
            </label>
            <textarea
              id="checkout-details-address"
              rows={2}
              required
              autoComplete="street-address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="Street, barangay, city"
              className={FIELD}
            />
          </div>

          {error && <p className="border border-sand-deep/60 bg-cream-deep px-3 py-2.5 text-xs text-ink">{error}</p>}

          <button type="submit" disabled={busy} className={`${BUTTON} w-full`}>
            {busy ? 'Placing order…' : 'Save and place order'}
          </button>

          <p className="text-center text-[10px] leading-relaxed text-muted">
            These details are saved to your account for the next order.
          </p>
        </form>
      </div>
    </div>
  );
}
