import React from 'react';
import ProductCard from './ProductCard';
import { BUTTON, SECTION } from './styles';

export default function WishlistView({
  products,
  ratings = {},
  onToggleWishlist,
  onOpenProduct,
  onNavigate,
  onOpenCart
}) {
  return (
    <div className={`${SECTION} py-10 sm:py-14`}>
      <nav aria-label="Breadcrumb" className="text-[10px] uppercase tracking-[0.16em] text-muted">
        <button type="button" onClick={() => onNavigate('home')} className="hover:text-forest">
          Home
        </button>
        <span className="mx-2">/</span>
        <span className="text-forest">Wishlist</span>
      </nav>

      <div className="mt-6 flex flex-col gap-3 border-b border-sand/70 pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[10px] uppercase tracking-[0.26em] text-muted">Saved for later</p>
          <h1 className="mt-2 font-display text-4xl leading-tight text-forest sm:text-5xl">Your Wishlist</h1>
        </div>
        <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
          {products.length} piece{products.length === 1 ? '' : 's'}
        </p>
      </div>

      {products.length > 0 ? (
        <>
          <div className="mt-10 grid grid-cols-2 gap-x-5 gap-y-10 lg:grid-cols-4 lg:gap-x-7">
            {products.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                rating={ratings?.[product.id]}
                isWishlisted
                onToggleWishlist={onToggleWishlist}
                onOpen={onOpenProduct}
              />
            ))}
          </div>

          <div className="mt-12 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => onNavigate('shop')} className={BUTTON}>
              Continue shopping
            </button>
            <button
              type="button"
              onClick={onOpenCart}
              className="border border-forest/25 px-7 py-3 text-[11px] uppercase tracking-[0.18em] text-forest transition hover:border-forest"
            >
              View bag
            </button>
          </div>
        </>
      ) : (
        <div className="mt-10 border border-sand/70 bg-cream-deep/30 px-6 py-16 text-center">
          <p className="font-display text-2xl text-forest">Nothing saved yet</p>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
            Tap the heart on any piece to keep it here while you decide.
          </p>
          <button type="button" onClick={() => onNavigate('shop')} className={`${BUTTON} mt-6`}>
            Discover the collection
          </button>
        </div>
      )}
    </div>
  );
}
