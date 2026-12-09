import React from 'react';
import { formatCurrency } from '../../lib/format';
import { primaryCategory, stockState } from '../../lib/storefront';
import { HeartIcon } from './icons';
import StarRating from './StarRating';

export default function ProductCard({ product, rating, isWishlisted, onToggleWishlist, onOpen }) {
  const { label: stockLabel, tone, stock } = stockState(product);
  const soldOut = tone === 'out';

  return (
    <article className="group flex flex-col">
      <div className="relative overflow-hidden rounded-sm bg-cream-deep">
        <button
          type="button"
          onClick={() => onOpen(product)}
          className="block w-full text-left"
          aria-label={`View ${product.name}`}
        >
          <div className="aspect-4/5 w-full overflow-hidden">
            {product.image_url ? (
              <img
                src={product.image_url}
                alt={product.name}
                loading="lazy"
                className={`h-full w-full object-cover transition-transform duration-700 ease-out ${
                  soldOut ? 'opacity-70' : 'group-hover:scale-[1.03]'
                }`}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <span className="font-display text-2xl tracking-[0.2em] text-sand-deep">OASIS</span>
              </div>
            )}
          </div>
        </button>

        {(tone === 'low' || soldOut) && (
          <span className="absolute left-3 top-3 bg-cream/95 px-2.5 py-1 text-[9px] font-medium uppercase tracking-[0.16em] text-forest">
            {soldOut ? 'Sold out' : stockLabel}
          </span>
        )}

        <button
          type="button"
          onClick={() => onToggleWishlist(product)}
          aria-label={isWishlisted ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
          aria-pressed={isWishlisted}
          className={`absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border transition ${
            isWishlisted
              ? 'border-forest/20 bg-cream text-forest'
              : 'border-transparent bg-cream/80 text-muted hover:text-forest'
          }`}
        >
          <HeartIcon filled={isWishlisted} className="h-4.5 w-4.5" />
        </button>

        <button
          type="button"
          onClick={() => onOpen(product)}
          className="absolute inset-x-3 bottom-3 hidden bg-forest/95 py-2.5 text-[10px] font-medium uppercase tracking-[0.2em] text-cream opacity-0 transition duration-300 hover:bg-forest-deep group-hover:opacity-100 md:block"
        >
          Quick add
        </button>
      </div>

      <div className="mt-3.5">
        <p className="text-[9px] uppercase tracking-[0.18em] text-muted sm:text-[10px]">
          {primaryCategory(product)}
        </p>
        <h3 className="mt-1 line-clamp-2 font-display text-base leading-snug text-ink sm:text-lg">
          <button type="button" onClick={() => onOpen(product)} className="inline text-left hover:text-forest">
            {product.name}
          </button>
        </h3>
        <div className="mt-1.5 flex items-baseline gap-3">
          <p className="text-sm text-forest">{formatCurrency(product.price)}</p>
          {stock > 0 && stock <= 5 && (
            <p className="text-[10px] uppercase tracking-[0.12em] text-sand-deep">{stock} left</p>
          )}
        </div>

        {rating && rating.count > 0 && (
          <div className="mt-2 flex items-center gap-2">
            <StarRating value={rating.average} starClassName="h-3 w-3" />
            <span className="text-[10px] text-muted">
              {rating.average.toFixed(1)} · {rating.count}
            </span>
          </div>
        )}
      </div>
    </article>
  );
}
