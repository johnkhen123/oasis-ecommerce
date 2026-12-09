import React, { useEffect, useMemo, useState } from 'react';
import { formatCurrency } from '../../lib/format';
import { productCategories, productColors, productSizes, sizeStockFor, stockState } from '../../lib/storefront';
import { CheckIcon, CloseIcon, HeartIcon, MinusIcon, PlusIcon } from './icons';
import StarRating from './StarRating';

export default function ProductDetailModal({
  product,
  rating,
  isWishlisted,
  onToggleWishlist,
  onClose,
  onAddToCart
}) {
  const sizes = useMemo(() => productSizes(product), [product]);
  const colors = useMemo(() => productColors(product), [product]);
  const categories = productCategories(product);
  const { tone, label } = stockState(product);

  // Start on a size that can actually be bought; a sold-out first size would
  // otherwise look selected while the add button is disabled for no visible
  // reason. Per-size stock comes from products_public.size_stocks.
  const [chosenSize, setChosenSize] = useState(
    () => sizes.find((size) => sizeStockFor(product, size) > 0) || sizes[0]
  );
  const [chosenColor, setChosenColor] = useState(colors[0]);
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const productSoldOut = tone === 'out';
  const chosenStock = Math.max(0, sizeStockFor(product, chosenSize));
  const chosenSoldOut = chosenStock <= 0;
  const maxQuantity = Math.max(1, chosenStock);
  // The quantity is clamped during render, so a size change can never leave an
  // out-of-range value in the cart even for one frame.
  const quantityValue = Math.min(Math.max(1, quantity), maxQuantity);

  const handleAdd = () => {
    const ok = onAddToCart(product, { size: chosenSize, color: chosenColor, quantity: quantityValue });
    if (ok) {
      setAdded(true);
      setQuantity(1);
      window.setTimeout(() => setAdded(false), 2000);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
      className="fixed inset-0 z-50 overflow-y-auto bg-forest-deep/45 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex min-h-full items-center justify-center p-3 sm:p-6">
        <div className="relative grid w-full max-w-5xl overflow-hidden rounded-sm bg-cream shadow-2xl md:grid-cols-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="absolute right-3 top-3 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-cream/90 text-forest transition hover:bg-cream"
          >
            <CloseIcon className="h-4 w-4" />
          </button>

          <div className="order-1 bg-cream-deep">
            {product.image_url ? (
              <img
                src={product.image_url}
                alt={product.name}
                className="h-72 w-full object-cover sm:h-96 md:h-full md:min-h-[560px]"
              />
            ) : (
              <div className="flex h-72 items-center justify-center md:h-full">
                <span className="font-display text-2xl tracking-[0.24em] text-sand-deep">OASIS</span>
              </div>
            )}
          </div>

          <div className="order-2 flex flex-col gap-6 px-5 py-7 sm:px-9 sm:py-10">
            <div>
              <p className="text-[10px] uppercase tracking-[0.22em] text-muted">
                {categories.length > 0 ? categories.join(' · ') : 'The Collection'}
              </p>
              <h2 className="mt-2 font-display text-3xl leading-tight text-ink sm:text-4xl">{product.name}</h2>
              <div className="mt-3 flex items-baseline gap-4">
                <p className="text-lg text-forest">{formatCurrency(product.price)}</p>
                <span
                  className={`text-[10px] uppercase tracking-[0.18em] ${
                    tone === 'out' ? 'text-muted' : tone === 'low' ? 'text-sand-deep' : 'text-forest/70'
                  }`}
                >
                  {label}
                </span>
              </div>

              {rating && rating.count > 0 && (
                <div className="mt-2.5 flex items-center gap-2.5">
                  <StarRating value={rating.average} />
                  <span className="text-[11px] text-muted">
                    {rating.average.toFixed(1)} · {rating.count} review{rating.count === 1 ? '' : 's'}
                  </span>
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-[0.18em] text-forest">Colour</p>
                <p className="text-[11px] text-muted">{chosenColor}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {colors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setChosenColor(color)}
                    aria-pressed={chosenColor === color}
                    className={`rounded-sm border px-3 py-1.5 text-[11px] transition ${
                      chosenColor === color
                        ? 'border-forest bg-forest text-cream'
                        : 'border-sand text-ink hover:border-forest/50'
                    }`}
                  >
                    {color}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-[0.18em] text-forest">Size</p>
                <span className="text-[10px] uppercase tracking-[0.14em] text-muted">
                  {chosenSoldOut ? 'Size sold out' : `${chosenStock} left in ${chosenSize}`}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
                {sizes.map((size) => {
                  const available = Math.max(0, sizeStockFor(product, size));
                  const unavailable = productSoldOut || available <= 0;
                  return (
                    <button
                      key={size}
                      type="button"
                      disabled={unavailable}
                      onClick={() => {
                        setChosenSize(size);
                        setQuantity(1);
                      }}
                      aria-pressed={chosenSize === size}
                      aria-label={
                        unavailable
                          ? `${size} — sold out`
                          : `${size} — ${available} available`
                      }
                      className={`border py-2.5 text-[11px] uppercase tracking-[0.1em] transition ${
                        chosenSize === size
                          ? 'border-forest bg-forest text-cream'
                          : unavailable
                            ? 'cursor-not-allowed border-sand/60 text-muted/40 line-through'
                            : 'border-sand text-ink hover:border-forest/60'
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                {productSoldOut
                  ? 'This piece is currently sold out.'
                  : chosenSoldOut
                    ? `Size ${chosenSize} is sold out. Choose another size.`
                    : 'Sizes run true to the measurements listed on each piece. Between sizes? Choose the larger for an easier fit.'}
              </p>
            </div>

            <div className="flex items-stretch gap-3">
              <div className="flex items-center border border-sand">
                <button
                  type="button"
                  onClick={() => setQuantity((value) => Math.max(1, Math.min(value, maxQuantity) - 1))}
                  disabled={quantityValue <= 1}
                  className="px-3 py-3 text-forest disabled:opacity-30"
                  aria-label="Decrease quantity"
                >
                  <MinusIcon className="h-3.5 w-3.5" />
                </button>
                <span className="w-8 text-center text-sm text-ink">{quantityValue}</span>
                <button
                  type="button"
                  onClick={() => setQuantity((value) => Math.min(maxQuantity, Math.min(value, maxQuantity) + 1))}
                  disabled={quantityValue >= maxQuantity || chosenSoldOut}
                  className="px-3 py-3 text-forest disabled:opacity-30"
                  aria-label="Increase quantity"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleAdd}
                disabled={productSoldOut || chosenSoldOut}
                className="flex flex-1 items-center justify-center gap-2 bg-forest px-4 py-3 text-[11px] font-medium uppercase tracking-[0.18em] text-cream transition hover:bg-forest-deep disabled:cursor-not-allowed disabled:opacity-50"
              >
                {added ? (
                  <>
                    <CheckIcon className="h-4 w-4" /> Added to bag
                  </>
                ) : productSoldOut || chosenSoldOut ? (
                  'Sold out'
                ) : (
                  'Add to bag'
                )}
              </button>

              <button
                type="button"
                onClick={() => onToggleWishlist(product)}
                aria-label={isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
                aria-pressed={isWishlisted}
                className={`flex w-12 items-center justify-center border transition ${
                  isWishlisted
                    ? 'border-forest bg-forest text-cream'
                    : 'border-sand text-forest hover:border-forest/60'
                }`}
              >
                <HeartIcon filled={isWishlisted} className="h-4.5 w-4.5" />
              </button>
            </div>

            <div className="grid gap-3 border-t border-sand/70 pt-5 text-[11px] leading-relaxed text-muted sm:grid-cols-2">
              <p>
                <span className="block text-[10px] uppercase tracking-[0.16em] text-forest">Payment</span>
                Cash on delivery or GCash, chosen at checkout.
              </p>
              <p>
                <span className="block text-[10px] uppercase tracking-[0.16em] text-forest">Order tracking</span>
                Follow your order any time with your order number and email.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
