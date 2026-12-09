import React from 'react';
import { SORT_OPTIONS, filterProducts, sortProducts } from '../../lib/storefront';
import ProductCard from './ProductCard';
import { CloseIcon, SearchIcon } from './icons';
import { EYEBROW, FIELD, SECTION } from './styles';

const SIZES = ['All', 'XS', 'S', 'M', 'L', 'XL'];

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-10 lg:grid-cols-4 lg:gap-x-7">
      {Array.from({ length: 8 }).map((_, index) => (
        <div key={index} className="space-y-3">
          <div className="aspect-4/5 animate-pulse rounded-sm bg-cream-deep" />
          <div className="h-2.5 w-16 animate-pulse bg-cream-deep" />
          <div className="h-3 w-3/4 animate-pulse bg-cream-deep" />
        </div>
      ))}
    </div>
  );
}

export default function ShopView({
  products,
  loading,
  error,
  onRetry,
  filters,
  onFiltersChange,
  categories,
  wishlistProducts,
  ratings = {},
  onToggleWishlist,
  onOpenProduct,
  onNavigate,
  title = 'The Collection',
  eyebrow = 'Every piece, in one place'
}) {
  const wishlistIds = wishlistProducts.map((product) => product.id);
  const filtered = filterProducts(products, filters);
  const shown = sortProducts(filtered, filters.sortBy);
  const hasFilters =
    filters.search.trim() !== '' ||
    filters.category !== 'All' ||
    filters.maxPrice !== '' ||
    filters.sortBy !== 'featured';

  const update = (patch) => onFiltersChange({ ...filters, ...patch });

  const clearFilters = () =>
    onFiltersChange({ search: '', category: 'All', maxPrice: '', sortBy: 'featured' });

  return (
    <div className={`${SECTION} py-10 sm:py-14`}>
      <nav aria-label="Breadcrumb" className="text-[10px] uppercase tracking-[0.16em] text-muted">
        <button type="button" onClick={() => onNavigate('home')} className="hover:text-forest">
          Home
        </button>
        <span className="mx-2">/</span>
        <span className="text-forest">The collection</span>
      </nav>

      <div className="mt-6 flex flex-col gap-3 border-b border-sand/70 pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className={EYEBROW}>{eyebrow}</p>
          <h1 className="mt-2 font-display text-4xl leading-tight text-forest sm:text-5xl">{title}</h1>
        </div>
        <p className="text-[11px] uppercase tracking-[0.16em] text-muted">
          {loading ? 'Loading…' : `${shown.length} of ${products.length} pieces`}
        </p>
      </div>

      {/* Filters */}
      <div className="mt-6 space-y-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <label htmlFor="collection-search" className="sr-only">
              Search the collection
            </label>
            <input
              id="collection-search"
              type="search"
              value={filters.search}
              onChange={(event) => update({ search: event.target.value })}
              placeholder="Search by name, category or colour"
              className={`${FIELD} pl-10`}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:w-auto">
            <div>
              <label htmlFor="collection-sort" className="sr-only">
                Sort by
              </label>
              <select
                id="collection-sort"
                value={filters.sortBy}
                onChange={(event) => update({ sortBy: event.target.value })}
                className={`${FIELD} cursor-pointer`}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="collection-size" className="sr-only">
                Size
              </label>
              <select
                id="collection-size"
                value={filters.size}
                onChange={(event) => update({ size: event.target.value })}
                className={`${FIELD} cursor-pointer`}
              >
                {SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size === 'All' ? 'All sizes' : `Size ${size}`}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="collection-price" className="sr-only">
                Maximum price
              </label>
              <input
                id="collection-price"
                type="number"
                min="0"
                value={filters.maxPrice}
                onChange={(event) => update({ maxPrice: event.target.value })}
                placeholder="Max price"
                className={FIELD}
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {['All', ...categories].map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => update({ category })}
              aria-pressed={filters.category === category}
              className={`rounded-full border px-4 py-2 text-[10px] uppercase tracking-[0.14em] transition ${
                filters.category === category
                  ? 'border-forest bg-forest text-cream'
                  : 'border-sand text-muted hover:border-forest/50 hover:text-forest'
              }`}
            >
              {category}
            </button>
          ))}

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="ml-auto inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-muted hover:text-forest"
            >
              <CloseIcon className="h-3 w-3" /> Clear filters
            </button>
          )}
        </div>
      </div>

      {error && (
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
      )}

      <div className="mt-10">
        {loading ? (
          <SkeletonGrid />
        ) : shown.length > 0 ? (
          <div className="grid grid-cols-2 gap-x-5 gap-y-10 lg:grid-cols-4 lg:gap-x-7">
            {shown.map((product) => (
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
        ) : (
          <div className="border border-sand/70 bg-cream-deep/30 px-6 py-16 text-center">
            <p className="font-display text-2xl text-forest">Nothing matches just yet</p>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-muted">
              Try another category, widen your price range or search for a different piece.
            </p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-6 border border-forest/30 px-6 py-2.5 text-[10px] uppercase tracking-[0.18em] text-forest transition hover:bg-forest hover:text-cream"
            >
              Clear filters
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
