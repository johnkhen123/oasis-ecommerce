import React, { useEffect, useState } from 'react';
import { formatCurrency } from '../../lib/format';
import { CheckIcon, CloseIcon, MinusIcon, PlusIcon } from './icons';
import { BUTTON, LABEL } from './styles';

/** The bag photo, with the house placeholder when there is no usable image. */
function CartThumb({ src, alt }) {
  // The value that failed, so a new photo on the same line is tried again.
  const [failedSrc, setFailedSrc] = useState('');
  const failed = Boolean(src) && failedSrc === src;

  if (!src || failed) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <span className="font-display text-xs tracking-[0.16em] text-sand-deep">OASIS</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailedSrc(src)}
      className="h-full w-full object-cover"
    />
  );
}

const PAYMENT_METHODS = [
  { value: 'COD', title: 'Cash on delivery', copy: 'Pay when your parcel arrives' },
  { value: 'GCash', title: 'GCash', copy: 'Pay instantly via GCash e-wallet' }
];

export default function CartDrawer({
  open,
  onClose,
  cart,
  subtotal,
  onQuantityChange,
  onRemove,
  paymentMethod,
  onPaymentMethodChange,
  delivery,
  onEditDelivery,
  onSubmit,
  busy,
  error,
  confirmation,
  onTrackOrder,
  onContinueShopping
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const itemCount = cart.reduce((total, item) => total + item.quantity, 0);
  const hasAccount = Boolean(delivery?.email);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-forest-deep/45 backdrop-blur-[2px]" onClick={onClose} aria-hidden="true" />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Shopping bag"
        className="relative flex h-full w-full max-w-lg flex-col bg-cream shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-sand/70 px-5 py-4 sm:px-7">
          <div>
            <h2 className="font-display text-2xl text-forest">Your bag</h2>
            <p className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-muted">
              {itemCount} item{itemCount === 1 ? '' : 's'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close bag" className="p-2 text-forest hover:text-forest-deep">
            <CloseIcon />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-7">
          {confirmation ? (
            <div className="space-y-6">
              <div className="border border-sage/60 bg-sage-soft/40 px-6 py-8 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-forest text-cream">
                  <CheckIcon className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-display text-2xl text-forest">
                  {confirmation.duplicate
                    ? 'Order already placed'
                    : confirmation.paymentStatus === 'Awaiting confirmation'
                      ? 'Order saved — awaiting GCash payment'
                      : 'Thank you for your order'}
                </h3>
                <p className="mx-auto mt-2 max-w-xs text-xs leading-relaxed text-ink/70">
                  {confirmation.duplicate
                    ? 'This checkout was retried, so the original order was returned instead of placing a second one.'
                    : confirmation.paymentStatus === 'Awaiting confirmation'
                      ? 'Your GCash payment was not completed. The order stays Awaiting confirmation. You can retry or cancel it from your orders.'
                      : 'We have received your order and will prepare it shortly. Keep your order number for tracking.'}
                </p>
                <p className="mt-5 text-[11px] uppercase tracking-[0.16em] text-muted">Order number</p>
                <p className="mt-1 font-display text-xl text-forest">{confirmation.orderNumber}</p>
                <p className="mt-1 text-sm text-forest">{formatCurrency(confirmation.total)}</p>
                {confirmation.paymentStatus && (
                  <span
                    className={`mt-4 inline-flex rounded-full border px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] ${
                      confirmation.paymentStatus === 'Settled'
                        ? 'border-sage/40 bg-forest-soft text-forest'
                        : 'border-ochre/20 bg-ochre-soft text-ochre'
                    }`}
                  >
                    {confirmation.paymentStatus}
                  </span>
                )}
                {confirmation.paymentReference && (
                  <div className="mt-4 border-t border-sand/60 pt-3">
                    <p className="text-[10px] uppercase tracking-[0.16em] text-muted">GCash reference number</p>
                    <p className="mt-1 font-mono text-sm text-forest">{confirmation.paymentReference}</p>
                  </div>
                )}
              </div>

              <button type="button" onClick={onTrackOrder} className={`${BUTTON} w-full`}>
                Track this order
              </button>
              <button
                type="button"
                onClick={onContinueShopping}
                className="w-full border border-forest/25 py-3 text-[11px] uppercase tracking-[0.18em] text-forest transition hover:border-forest"
              >
                Continue shopping
              </button>
            </div>
          ) : cart.length === 0 ? (
            <div className="py-14 text-center">
              <p className="font-display text-2xl text-forest">Your bag is empty</p>
              <p className="mx-auto mt-2 max-w-xs text-sm leading-relaxed text-muted">
                Pieces you add will wait here. Start with the new arrivals.
              </p>
              <button type="button" onClick={onContinueShopping} className={`${BUTTON} mt-6`}>
                Browse the collection
              </button>
            </div>
          ) : (
            <>
              <ul className="divide-y divide-sand/60">
                {cart.map((item) => (
                  <li key={item.cartKey} className="flex gap-4 py-5 first:pt-0">
                    <div className="h-28 w-22 shrink-0 overflow-hidden rounded-sm bg-cream-deep">
                      <CartThumb src={item.image_url} alt={item.name} />
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate font-display text-lg leading-snug text-ink">{item.name}</h3>
                          <p className="mt-1 text-[11px] text-muted">
                            {item.selectedColor} · Size {item.selectedSize}
                          </p>
                        </div>
                        <p className="shrink-0 text-sm text-forest">
                          {formatCurrency(item.price * item.quantity)}
                        </p>
                      </div>

                      <div className="mt-auto flex items-center justify-between pt-3">
                        <div className="flex items-center border border-sand">
                          <button
                            type="button"
                            onClick={() => onQuantityChange(item.cartKey, -1)}
                            className="px-2 py-1.5 text-forest"
                            aria-label={`Decrease quantity of ${item.name}`}
                          >
                            <MinusIcon className="h-3 w-3" />
                          </button>
                          <span className="w-7 text-center text-xs text-ink">{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => onQuantityChange(item.cartKey, 1)}
                            className="px-2 py-1.5 text-forest"
                            aria-label={`Increase quantity of ${item.name}`}
                          >
                            <PlusIcon className="h-3 w-3" />
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => onRemove(item.cartKey)}
                          className="text-[10px] uppercase tracking-[0.14em] text-muted underline underline-offset-4 hover:text-forest"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="mt-6 flex items-center justify-between border-y border-sand/70 py-4">
                <span className="text-[10px] uppercase tracking-[0.18em] text-muted">Subtotal</span>
                <span className="font-display text-2xl text-forest">{formatCurrency(subtotal)}</span>
              </div>

              <form onSubmit={onSubmit} className="mt-7 space-y-4">
                <div className="border border-sand/70 bg-white/50 px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={LABEL}>Deliver to</p>
                      {hasAccount ? (
                        <>
                          <p className="mt-1 truncate text-sm text-forest">{delivery.name || delivery.email}</p>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted">
                            {delivery.address || 'Add a delivery address to finish your order.'}
                          </p>
                          <p className="text-xs text-muted">
                            {delivery.phone || 'Add a contact number to finish your order.'}
                          </p>
                        </>
                      ) : (
                        <p className="mt-1 text-xs leading-relaxed text-muted">
                          Sign in to use the delivery details saved on your account.
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={onEditDelivery}
                      className="shrink-0 text-[10px] uppercase tracking-[0.14em] text-forest underline underline-offset-4 hover:text-forest-deep"
                    >
                      {hasAccount ? 'Edit' : 'Sign in'}
                    </button>
                  </div>
                </div>

                <div>
                  <p className={LABEL}>Payment method</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {PAYMENT_METHODS.map((method) => (
                      <button
                        key={method.value}
                        type="button"
                        onClick={() => onPaymentMethodChange(method.value)}
                        aria-pressed={paymentMethod === method.value}
                        className={`border px-4 py-3 text-left transition ${
                          paymentMethod === method.value
                            ? 'border-forest bg-forest/5'
                            : 'border-sand hover:border-forest/50'
                        }`}
                      >
                        <span className="block text-[11px] uppercase tracking-[0.12em] text-forest">
                          {method.title}
                        </span>
                        <span className="mt-1 block text-[10px] leading-relaxed text-muted">{method.copy}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {error && (
                  <p className="border border-sand-deep/60 bg-cream-deep px-3 py-2.5 text-xs text-ink">{error}</p>
                )}

                <button type="submit" disabled={busy} className={`${BUTTON} w-full`}>
                  {busy ? 'Placing order…' : `Place order · ${formatCurrency(subtotal)}`}
                </button>

                <p className="text-center text-[10px] leading-relaxed text-muted">
                  You will sign in or create an account to finish. Your bag stays as it is.
                </p>
              </form>
            </>
          )}
        </div>

        <div className="border-t border-sand/70 px-5 py-3 text-center text-[9px] uppercase tracking-[0.18em] text-muted sm:px-7">
          Oasis House · Secure checkout
        </div>
      </div>
    </div>
  );
}
