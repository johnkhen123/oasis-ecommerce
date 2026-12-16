import React, { useEffect, useState } from 'react';
import { formatCurrency, formatDateTime, paymentStatusLabel, paymentToneClass } from '../../lib/format';
import { CloseIcon } from './icons';
import { BUTTON, FIELD, LABEL } from './styles';
import OrderReceiptModal from './OrderReceiptModal';

export default function TrackOrderModal({
  open,
  onClose,
  orderId,
  email,
  onOrderIdChange,
  onEmailChange,
  onSubmit,
  loading,
  result,
  error
}) {
  const [receiptOpen, setReceiptOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-forest-deep/45 backdrop-blur-[2px]">
      <div className="flex min-h-full items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Track your order"
          className="relative w-full max-w-md bg-cream p-6 shadow-2xl sm:p-8"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tracking"
            className="absolute right-3 top-3 p-2 text-forest"
          >
            <CloseIcon />
          </button>

          <p className="text-[10px] uppercase tracking-[0.24em] text-muted">Order tracking</p>
          <h2 className="mt-3 font-display text-3xl leading-tight text-forest">Where is my parcel?</h2>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Enter your order number and the email used at checkout.
          </p>

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="track-email" className={LABEL}>
                Email used at checkout
              </label>
              <input
                id="track-email"
                type="email"
                required
                value={email}
                onChange={(event) => onEmailChange(event.target.value)}
                placeholder="you@email.com"
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="track-order" className={LABEL}>
                Order number
              </label>
              <input
                id="track-order"
                type="text"
                required
                value={orderId}
                onChange={(event) => onOrderIdChange(event.target.value)}
                placeholder="e.g. 6 or ORD-6"
                className={FIELD}
              />
            </div>

            {error && <p className="border border-sand-deep/60 bg-cream-deep px-3 py-2.5 text-xs text-ink">{error}</p>}

            <button type="submit" disabled={loading} className={`${BUTTON} w-full`}>
              {loading ? 'Looking…' : 'Track order'}
            </button>
          </form>

          {result && (
            <div className="mt-6 border-t border-sand/70 pt-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-[10px] uppercase tracking-[0.16em] text-muted">
                    Order {result.order_number || `#${result.id}`}
                  </p>
                  <p className="mt-0.5 text-[10px] text-muted/80">{formatDateTime(result.created_at)}</p>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <span className="border border-sand px-2.5 py-1 text-[9px] uppercase tracking-[0.14em] text-forest">
                    {result.status || 'Pending'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReceiptOpen(true)}
                    className="border border-forest/25 px-2.5 py-1 text-[9px] uppercase tracking-[0.14em] text-forest transition hover:border-forest"
                  >
                    View receipt
                  </button>
                </div>
              </div>

              <div className="mt-4 space-y-1.5 text-[11px] leading-relaxed text-muted">
                <p>
                  <span className="text-forest">Delivering to:</span> {result.address || '—'}
                </p>
                <p>
                  <span className="text-forest">Payment:</span> {result.payment_method || '—'}
                  {result.payment_method && (
                    <span
                      className={`ml-2 inline-flex rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase tracking-[0.1em] ${paymentToneClass(paymentStatusLabel(result).tone)}`}
                    >
                      {paymentStatusLabel(result).label}
                    </span>
                  )}
                </p>
                {result.payment_reference && (
                  <p>
                    <span className="text-forest">GCash reference:</span>{' '}
                    <span className="font-mono">{result.payment_reference}</span>
                  </p>
                )}
                {result.paid_at && (
                  <p>
                    <span className="text-forest">Paid:</span> {formatDateTime(result.paid_at)}
                  </p>
                )}
                <p>
                  <span className="text-forest">Total:</span> {formatCurrency(result.total_amount)}
                </p>
              </div>
            </div>
          )}

          {receiptOpen && result && (
            <OrderReceiptModal order={result} onClose={() => setReceiptOpen(false)} />
          )}
        </div>
      </div>
    </div>
  );
}
