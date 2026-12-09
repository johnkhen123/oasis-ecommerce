import React, { useState } from 'react';
import { formatCurrency, formatDate } from '../../lib/format';
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  bestSellers,
  matchesCategory,
  newArrivals,
  primaryCategory,
  recommendations
} from '../../lib/storefront';
import ProductCard from './ProductCard';
import StarRating from './StarRating';
import { ArrowRightIcon, CheckIcon, LeafIcon, RefreshIcon, RulerIcon, StarIcon } from './icons';
import { BUTTON, BUTTON_OUTLINE, EYEBROW, SECTION } from './styles';

function SectionHead({ eyebrow, title, copy, action }) {
  return (
    <div className="mb-9 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-xl">
        {eyebrow && <p className={`${EYEBROW} mb-3`}>{eyebrow}</p>}
        <h2 className="font-display text-3xl leading-tight text-ink sm:text-4xl">{title}</h2>
        {copy && <p className="mt-2 text-sm leading-relaxed text-muted">{copy}</p>}
      </div>
      {action}
    </div>
  );
}

function ProductRail({ products, loading, wishlistIds = [], ratings = {}, onToggleWishlist, onOpenProduct }) {
  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-x-5 gap-y-9 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="space-y-3">
            <div className="aspect-4/5 animate-pulse rounded-sm bg-cream-deep" />
            <div className="h-2.5 w-16 animate-pulse bg-cream-deep" />
            <div className="h-3 w-3/4 animate-pulse bg-cream-deep" />
          </div>
        ))}
      </div>
    );
  }

  if (products.length === 0) return null;

  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-9 lg:grid-cols-4 lg:gap-x-7">
      {products.map((product) => (
        <ProductCard
          key={product.id}
          product={product}
          rating={ratings?.[product.id]}
          isWishlisted={wishlistIds.includes(product.id)}
          onToggleWishlist={onToggleWishlist}
          onOpen={onOpenProduct}
        />
      ))}
    </div>
  );
}

export default function HomeView({
  products,
  loading,
  error,
  onRetry,
  wishlistProducts,
  cart,
  onToggleWishlist,
  onOpenProduct,
  onOpenCategory,
  onNavigate,
  onOpenTrack,
  ratings = {},
  reviews = [],
  reviewSummary = { count: 0, average: 0 },
  reviewsLoading = false
}) {
  const [email, setEmail] = useState('');
  const [subscribed, setSubscribed] = useState(false);
  const [newsletterError, setNewsletterError] = useState('');

  const arrivals = newArrivals(products, 4);
  const sellers = bestSellers(products, 4);
  const featured = (products.filter((product) => matchesCategory(product, 'Dresses')).slice(0, 3));
  const editProducts = featured.length > 0 ? featured : newArrivals(products, 3);
  const recommended = recommendations(products, wishlistProducts, cart, 4);

  // One cover photo per category, each used once: products whose first
  // category is this one win, so the cards do not repeat the same image.
  const usedCovers = new Set();
  const categoryCards = CATEGORY_ORDER.map((name) => {
    const inCategory = products.filter((product) => matchesCategory(product, name));
    const pool = [
      ...inCategory.filter((product) => primaryCategory(product) === name),
      ...inCategory
    ];
    const cover = pool.find((product) => product.image_url && !usedCovers.has(product.image_url)) || pool[0];
    if (cover?.image_url) usedCovers.add(cover.image_url);

    return {
      name,
      count: inCategory.length,
      image: cover?.image_url || null,
      copy: CATEGORY_META[name].copy
    };
  }).filter((card) => card.count > 0);

  const displayCategories = categoryCards.slice(0, 6);

  const handleSubscribe = (event) => {
    event.preventDefault();
    const value = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
      setNewsletterError('Please enter a valid email address.');
      return;
    }
    setNewsletterError('');
    setSubscribed(true);
    setEmail('');
  };

  const cardProps = {
    wishlistIds: wishlistProducts.map((product) => product.id),
    ratings,
    onToggleWishlist,
    onOpenProduct
  };

  // ProductCard takes isWishlisted/onOpen, so every rail receives the raw inputs
  // and resolves them per card.

  return (
    <div>
      {/* Hero */}
      <section className="relative overflow-hidden bg-cream">
        <div className={`${SECTION} grid items-center gap-10 py-12 sm:py-16 lg:grid-cols-[1.02fr_1fr] lg:gap-16 lg:py-20`}>
          <div>
            <p className={EYEBROW}>The Oasis Edit · New season</p>
            <h1 className="mt-5 font-display text-[52px] leading-[0.94] text-forest sm:text-7xl lg:text-[84px]">
              An escape,
              <br />
              <span className="italic text-forest/80">woven</span> into cloth.
            </h1>
            <p className="mt-6 max-w-md text-[15px] leading-relaxed text-muted">
              Soft layers, warm neutrals and pieces made for slow afternoons. Discover the
              collection — designed to feel like a deep breath.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => onNavigate('shop')} className={BUTTON}>
                Shop the collection
              </button>
              <button type="button" onClick={() => onNavigate('new')} className={BUTTON_OUTLINE}>
                Explore new in
              </button>
            </div>

          </div>

          <div className="relative">
            <div className="overflow-hidden rounded-sm bg-cream-deep">
              <img
                src="/images/hero.jpg"
                alt="Model wearing a sage linen shirt dress on a sunlit terrace"
                className="h-[420px] w-full object-cover sm:h-[540px] lg:h-[620px]"
              />
            </div>
            <div className="absolute -bottom-6 left-0 hidden border border-sand/70 bg-cream px-6 py-5 sm:block lg:-left-8">
              <p className="font-display text-3xl leading-none text-forest">{products.length || '—'}</p>
              <p className="mt-2 text-[9px] uppercase tracking-[0.2em] text-muted">Pieces in the edit</p>
            </div>
          </div>
        </div>
      </section>

      {error && (
        <div className={SECTION}>
          <div className="mt-8 flex flex-col items-start justify-between gap-3 border border-sand bg-cream-deep/60 px-5 py-4 sm:flex-row sm:items-center">
            <p className="text-xs text-ink">The collection could not be loaded. {error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="text-[10px] font-medium uppercase tracking-[0.18em] text-forest underline underline-offset-4"
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {/* New arrivals */}
      <section className={`${SECTION} py-16 sm:py-20`}>
        <SectionHead
          eyebrow="Just landed"
          title="New arrivals"
          copy="The latest pieces to join the house — soft, unhurried and easy to live in."
          action={
            <button
              type="button"
              onClick={() => onNavigate('new')}
              className="group inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-forest"
            >
              View all new in
              <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
            </button>
          }
        />
        <ProductRail products={arrivals} loading={loading} {...cardProps} />
      </section>

      {/* Categories */}
      <section className="bg-cream-deep/45 py-16 sm:py-20">
        <div className={SECTION}>
          <SectionHead
            eyebrow="Find your fit"
            title="Shop by category"
            copy="Wardrobe building blocks, cut for warm days and quiet evenings."
          />

          <div className="grid grid-cols-2 gap-4 sm:gap-5 lg:grid-cols-3">
            {displayCategories.map((card) => (
              <button
                key={card.name}
                type="button"
                onClick={() => onOpenCategory(card.name)}
                className="group text-left"
              >
                <div className="aspect-4/5 w-full overflow-hidden rounded-sm bg-cream-deep sm:aspect-4/3 lg:aspect-3/2">
                  {card.image ? (
                    <img
                      src={card.image}
                      alt={`${card.name} collection`}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]"
                    />
                  ) : (
                    <div className="h-full w-full bg-cream-deep" />
                  )}
                </div>
                <div className="mt-3.5 flex items-center justify-between gap-3 border-b border-sand/60 pb-3.5">
                  <div>
                    <p className="font-display text-xl text-ink transition group-hover:text-forest sm:text-2xl">
                      {card.name}
                    </p>
                    <p className="mt-0.5 text-[9px] uppercase tracking-[0.16em] text-muted sm:text-[10px]">
                      {card.count} piece{card.count === 1 ? '' : 's'}
                    </p>
                  </div>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-forest/25 text-forest transition group-hover:bg-forest group-hover:text-cream">
                    <ArrowRightIcon className="h-3.5 w-3.5" />
                  </span>
                </div>
              </button>
            ))}
          </div>

          {!loading && displayCategories.length === 0 && (
            <p className="text-sm text-muted">Categories will appear once the collection is available.</p>
          )}
        </div>
      </section>

      {/* Best sellers */}
      <section className={`${SECTION} py-16 sm:py-20`}>
        <SectionHead
          eyebrow="Most viewed"
          title="Best sellers"
          copy="The pieces our customers keep coming back to."
          action={
            <button
              type="button"
              onClick={() => onNavigate('shop')}
              className="group inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-forest"
            >
              Shop everything
              <ArrowRightIcon className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
            </button>
          }
        />
        <ProductRail products={sellers} loading={loading} {...cardProps} />
      </section>

      {/* Featured collection */}
      {!loading && editProducts.length > 0 && (
        <section className="border-y border-sand/70 bg-cream-deep/35 py-16 sm:py-20">
          <div className={`${SECTION} grid items-center gap-10 lg:grid-cols-2 lg:gap-16`}>
            <div className="order-2 min-w-0 lg:order-1">
              <p className={EYEBROW}>Featured collection</p>
              <h2 className="mt-4 font-display text-4xl leading-tight text-forest sm:text-5xl">
                The Oasis Edit
              </h2>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted">
                A small, deliberate selection for long lunches, late afternoons and the soft hours
                in between. Pieces that work together, season after season.
              </p>

              <div className="mt-8 divide-y divide-sand/70 border-y border-sand/70">
                {editProducts.map((product, index) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => onOpenProduct(product)}
                    className="flex w-full items-center gap-4 py-4 text-left transition hover:opacity-70"
                  >
                    <span className="w-6 text-[10px] uppercase tracking-[0.14em] text-sand-deep">
                      0{index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-display text-lg text-ink">{product.name}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted">
                        {product.color || 'The Collection'}
                      </span>
                    </span>
                    <span className="text-sm text-forest">{formatCurrency(product.price)}</span>
                    <ArrowRightIcon className="h-4 w-4 shrink-0 text-forest/50" />
                  </button>
                ))}
              </div>

              <button type="button" onClick={() => onOpenCategory('Dresses')} className={`${BUTTON} mt-8`}>
                Shop the edit
              </button>
            </div>

            <div className="order-1 grid grid-cols-2 gap-4 lg:order-2">
              <div className="min-w-0 overflow-hidden rounded-sm bg-cream-deep">
                <img
                  src="/images/edit.jpg"
                  alt="Cream linen trousers and leather sandals on pale sand"
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </div>
              <div className="mt-10 min-w-0 overflow-hidden rounded-sm bg-cream-deep">
                <img
                  src={editProducts[0].image_url || '/images/hero.jpg'}
                  alt={editProducts[0].name}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Promotional banner */}
      <section className="bg-forest-deep text-cream">
        <div className={`${SECTION} grid items-center gap-0 py-0 lg:grid-cols-[1fr_1.05fr]`}>
          <div className="py-14 pr-0 lg:py-20 lg:pr-16">
            <p className="text-[10px] uppercase tracking-[0.28em] text-cream/60">The slow-season wardrobe</p>
            <h2 className="mt-4 font-display text-4xl leading-[1.05] sm:text-5xl">
              Fewer pieces.
              <br />
              Better days.
            </h2>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-cream/70">
              Natural textures, generous cuts and a palette borrowed from the shoreline. Build a
              wardrobe that feels like a holiday, every day.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('shop')}
              className="mt-8 inline-flex items-center gap-2 border border-cream/40 px-7 py-3 text-[11px] uppercase tracking-[0.18em] text-cream transition hover:bg-cream hover:text-forest-deep"
            >
              Discover the collection
            </button>
          </div>
          <div className="relative overflow-hidden">
            <img
              src="/images/atelier.jpg"
              alt="Folded cream and sage linen on a warm oak table"
              loading="lazy"
              className="h-64 w-full object-cover sm:h-80 lg:h-[420px]"
            />
          </div>
        </div>
      </section>

      {/* Recommended */}
      <section className={`${SECTION} py-16 sm:py-20`}>
        <SectionHead
          eyebrow="Picked for you"
          title={wishlistProducts.length > 0 ? 'More to love' : 'You may also like'}
          copy="Chosen from the collection to sit alongside the pieces you have saved."
        />
        <ProductRail products={recommended} loading={loading} {...cardProps} />
      </section>

      {/* Customer notes + benefits */}
      <section className="bg-cream-deep/45 py-16 sm:py-20">
        <div className={SECTION}>
          <div className="mx-auto max-w-2xl text-center">
            <p className={`${EYEBROW} mb-3`}>Worn &amp; loved</p>
            <h2 className="font-display text-3xl leading-tight text-ink sm:text-4xl">
              Notes from our customers
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              A few words from people who have made Oasis House part of their everyday.
            </p>

            {reviewSummary.count > 0 && (
              <div className="mt-5 flex flex-col items-center gap-2">
                <StarRating value={reviewSummary.average} starClassName="h-4 w-4" />
                <p className="text-[10px] uppercase tracking-[0.16em] text-muted">
                  {reviewSummary.average.toFixed(1)} average · {reviewSummary.count}{' '}
                  review{reviewSummary.count === 1 ? '' : 's'}
                </p>
              </div>
            )}
          </div>

          {reviewsLoading ? (
            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="h-52 animate-pulse border border-sand/60 bg-cream/60" />
              ))}
            </div>
          ) : reviews.length > 0 ? (
            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {reviews.map((review) => (
                <figure
                  key={review.id}
                  className="flex h-full flex-col border border-sand/80 bg-cream p-6 transition hover:border-forest/30 sm:p-8"
                >
                  <StarRating value={review.rating} />
                  {review.body ? (
                    <blockquote className="mt-5 font-display text-lg leading-relaxed text-ink sm:text-xl">
                      “{review.body}”
                    </blockquote>
                  ) : (
                    <p className="mt-5 font-display text-lg leading-relaxed text-muted sm:text-xl">
                      Rated {review.rating} of 5.
                    </p>
                  )}
                  <figcaption className="mt-auto pt-6">
                    <span className="block h-px w-10 bg-sand-deep" />
                    <span className="mt-3 block text-[11px] uppercase tracking-[0.14em] text-forest">
                      {review.author_name}
                    </span>
                    <span className="mt-1 block truncate text-[10px] text-muted">
                      {review.product_name} · {formatDate(review.created_at)}
                    </span>
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <div className="mx-auto mt-10 max-w-xl border border-sand/80 bg-cream px-6 py-12 text-center sm:px-10">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-forest/20 text-forest/70">
                <StarIcon className="h-5 w-5" />
              </span>
              <p className="mt-5 font-display text-2xl leading-snug text-forest">
                Your experience could be the first note we share.
              </p>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
                Customer reviews will appear here once customers have shared their feedback.
              </p>
            </div>
          )}

          <div className="mt-10 grid gap-6 border-t border-sand/70 pt-8 sm:grid-cols-3">
            {[
              { icon: RulerIcon, title: 'Sizes for every body', copy: 'XS through XL, listed per piece so you can choose with confidence.' },
              { icon: LeafIcon, title: 'Considered pieces', copy: 'A curated collection rather than an endless catalogue.' },
              { icon: RefreshIcon, title: 'Order tracking', copy: 'Follow your order at any time with your order number and email.' }
            ].map(({ icon: Icon, title, copy }) => (
              <div key={title} className="flex items-start gap-3">
                <Icon className="mt-0.5 h-4.5 w-4.5 shrink-0 text-forest/70" />
                <div>
                  <p className="text-[11px] uppercase tracking-[0.14em] text-forest">{title}</p>
                  <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{copy}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Newsletter */}
      <section className="bg-forest py-16 text-cream sm:py-20">
        <div className="mx-auto w-full max-w-xl px-4 text-center sm:px-8">
          <p className="text-[10px] uppercase tracking-[0.28em] text-cream/60">The Oasis Letter</p>
          <h2 className="mt-4 font-display text-4xl leading-tight sm:text-5xl">Letters from the house</h2>
          <p className="mt-3 text-sm leading-relaxed text-cream/70">
            New arrivals, seasonal edits and quiet inspiration — sent occasionally, never often.
          </p>

          {subscribed ? (
            <p className="mx-auto mt-8 flex max-w-sm items-center justify-center gap-2 border border-cream/30 px-5 py-3.5 text-[11px] uppercase tracking-[0.16em] text-cream">
              <CheckIcon className="h-4 w-4" /> Thank you — you are on the list
            </p>
          ) : (
            <form onSubmit={handleSubscribe} className="mx-auto mt-8 flex max-w-md flex-col gap-2 sm:flex-row">
              <label htmlFor="newsletter-email" className="sr-only">
                Email address
              </label>
              <input
                id="newsletter-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="Your email address"
                className="w-full rounded-sm border border-cream/30 bg-forest-deep/40 px-3.5 py-3 text-sm text-cream outline-none transition placeholder:text-cream/40 focus:border-cream focus:ring-2 focus:ring-cream/20"
              />
              <button
                type="submit"
                className="shrink-0 bg-cream px-7 py-3 text-[11px] font-medium uppercase tracking-[0.18em] text-forest transition hover:bg-white"
              >
                Subscribe
              </button>
            </form>
          )}

          {newsletterError && <p className="mt-3 text-[11px] text-sand">{newsletterError}</p>}
          <p className="mt-4 text-[10px] uppercase tracking-[0.14em] text-cream/40">
            Or{' '}
            <button type="button" onClick={onOpenTrack} className="underline underline-offset-4 hover:text-cream">
              track an existing order
            </button>
          </p>
        </div>
      </section>
    </div>
  );
}
