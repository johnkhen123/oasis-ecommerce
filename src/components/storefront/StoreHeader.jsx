import React, { useState } from 'react';
import { BagIcon, CloseIcon, HeartIcon, MenuIcon, SearchIcon, UserIcon } from './icons';
import { SECTION } from './styles';
import BrandLogo from '../BrandLogo';

const NAV_ITEMS = [
  { key: 'home', label: 'Home' },
  { key: 'shop', label: 'Shop all' },
  { key: 'new', label: 'New in' },
  { key: 'Women', label: 'Women' },
  { key: 'Men', label: 'Men' },
  { key: 'Dresses', label: 'Dresses' }
];

export default function StoreHeader({
  view,
  category,
  cartCount,
  wishlistCount,
  profileName,
  search,
  onSearch,
  onNavigate,
  onOpenCategory,
  onOpenCart,
  onOpenAccount,
  onOpenWishlist
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const go = (key) => {
    setMenuOpen(false);
    if (key === 'home' || key === 'shop' || key === 'new') {
      onNavigate(key);
      return;
    }
    onOpenCategory(key);
  };

  const isActive = (key) => {
    if (view === 'wishlist') return false;
    if (key === 'Women' || key === 'Men' || key === 'Dresses') {
      return view === 'shop' && category === key;
    }
    if (key === 'shop') return view === 'shop' && category === 'All';
    return view === key;
  };

  return (
    <header className="sticky top-0 z-40">
      <div className="bg-forest px-3 py-2 text-center text-[8.5px] font-light uppercase tracking-[0.2em] text-cream/85 sm:py-2.5 sm:text-[10px] sm:tracking-[0.28em]">
        The Oasis Edit · New arrivals, now in store
      </div>

      <div className="border-b border-sand/70 bg-cream/95 backdrop-blur-md">
        <div className={`${SECTION} flex h-16 items-center justify-between gap-4 lg:h-20`}>
          <div className="flex items-center gap-3 lg:gap-0">
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="-ml-1 p-2 text-forest lg:hidden"
              aria-label="Open menu"
            >
              <MenuIcon />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="flex items-center gap-2 whitespace-nowrap font-display text-base tracking-[0.22em] text-forest sm:gap-2.5 sm:text-xl sm:tracking-[0.3em] lg:text-[22px]"
            >
              <BrandLogo variant="dark" size={34} className="h-8 w-8 shrink-0 sm:h-9 sm:w-9" />
              OASIS HOUSE
            </button>
          </div>

          <nav aria-label="Main" className="hidden items-center gap-8 lg:flex">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => go(item.key)}
                className={`relative py-1 text-[10px] uppercase tracking-[0.2em] transition ${
                  isActive(item.key) ? 'text-forest' : 'text-muted hover:text-forest'
                }`}
              >
                {item.label}
                <span
                  className={`absolute inset-x-0 -bottom-0.5 h-px bg-forest transition-opacity ${
                    isActive(item.key) ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen((open) => !open)}
              className="p-2 text-forest transition hover:text-forest-deep"
              aria-label="Search the collection"
              aria-expanded={searchOpen}
            >
              <SearchIcon />
            </button>

            <button
              type="button"
              onClick={onOpenWishlist}
              className="relative p-2 text-forest transition hover:text-forest-deep"
              aria-label={`Wishlist, ${wishlistCount} saved`}
            >
              <HeartIcon />
              {wishlistCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-forest px-1 text-[9px] font-medium text-cream">
                  {wishlistCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenAccount}
              className="hidden items-center gap-2 p-2 text-forest transition hover:text-forest-deep sm:flex"
              aria-label="Your account"
            >
              <UserIcon />
              {profileName && (
                <span className="max-w-24 truncate text-[10px] uppercase tracking-[0.14em]">
                  {profileName.split(' ')[0]}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenCart}
              className="relative ml-1 flex items-center gap-2 rounded-sm bg-forest px-3 py-2.5 text-cream transition hover:bg-forest-deep sm:px-4"
              aria-label={`Shopping bag, ${cartCount} items`}
            >
              <BagIcon className="h-4.5 w-4.5" />
              <span className="hidden text-[10px] font-medium uppercase tracking-[0.16em] sm:inline">Bag ({cartCount})</span>
              <span className="text-[10px] font-medium sm:hidden">{cartCount}</span>
            </button>
          </div>
        </div>

        {searchOpen && (
          <div className={`${SECTION} border-t border-sand/60 pb-4 pt-3`}>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setSearchOpen(false);
              }}
              className="flex items-center gap-3"
            >
              <SearchIcon className="h-4 w-4 shrink-0 text-muted" />
              <input
                autoFocus
                type="search"
                value={search}
                onChange={(event) => onSearch(event.target.value)}
                placeholder="Search dresses, linen layers, beachwear…"
                className="w-full border-b border-sand bg-transparent py-2 text-sm text-ink outline-none placeholder:text-muted/60 focus:border-forest"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="p-1 text-muted hover:text-forest"
                aria-label="Close search"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </form>
          </div>
        )}
      </div>

      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-forest-deep/40"
            onClick={() => setMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute inset-y-0 left-0 flex w-[86%] max-w-xs flex-col bg-cream shadow-xl">
            <div className="flex items-center justify-between gap-3 border-b border-sand/70 px-5 py-4">
              <span className="flex items-center gap-2 whitespace-nowrap font-display text-sm tracking-[0.16em] text-forest">
                <BrandLogo variant="dark" size={28} className="h-7 w-7 shrink-0" />
                OASIS HOUSE
              </span>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="p-1 text-forest"
                aria-label="Close menu"
              >
                <CloseIcon />
              </button>
            </div>

            <nav aria-label="Mobile" className="flex-1 overflow-y-auto px-5 py-6">
              <div className="space-y-1">
                {NAV_ITEMS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => go(item.key)}
                    className="block w-full border-b border-sand/50 py-3 text-left font-display text-2xl text-forest"
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenWishlist();
                }}
                className="mt-6 flex w-full items-center gap-3 border border-sand px-4 py-3 text-[10px] uppercase tracking-[0.18em] text-forest"
              >
                <HeartIcon className="h-4 w-4" /> Wishlist ({wishlistCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenAccount();
                }}
                className="mt-3 flex w-full items-center gap-3 border border-sand px-4 py-3 text-[10px] uppercase tracking-[0.18em] text-forest"
              >
                <UserIcon className="h-4 w-4" /> {profileName ? 'My account' : 'Sign in'}
              </button>
            </nav>
          </div>
        </div>
      )}
    </header>
  );
}
