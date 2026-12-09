import React from 'react';
import { useAuth } from '../lib/auth';
import Icon from './icons';

export default function Header({ onMenuClick, activeLabel = 'Dashboard' }) {
  const { profile, signOut } = useAuth();
  const name = profile?.full_name || profile?.email || 'Signed in';
  const initial = (name || '?').charAt(0).toUpperCase();
  const roleLabel =
    profile?.role === 'manager'
      ? 'Clothing Manager'
      : profile?.role === 'staff'
        ? 'Clothing Staff'
        : 'Customer';

  return (
    <header className="sticky top-0 z-10 flex shrink-0 items-center justify-between gap-3 border-b border-line bg-cream/90 px-4 py-2.5 backdrop-blur sm:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-full border border-line bg-white p-2 text-forest transition-colors hover:border-sand-deep hover:bg-cream/60 lg:hidden"
          aria-label="Open navigation"
        >
          <Icon name="menu" className="h-4 w-4" />
        </button>

        <div className="min-w-0">
          <p className="hidden text-[9px] font-semibold uppercase tracking-[0.22em] text-muted sm:block">
            Clothing Organization
          </p>
          <p className="truncate font-display text-lg leading-tight text-ink sm:mt-0.5 sm:text-xl">
            {activeLabel}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <span className="hidden items-center gap-1.5 rounded-full border border-sage/40 bg-forest-soft px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-forest sm:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-sage" aria-hidden="true" />
          Live
        </span>

        <div className="flex items-center gap-2.5 border-l border-line pl-2.5 sm:pl-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-forest font-display text-sm text-cream">
            {initial}
          </span>
          <div className="hidden min-w-0 md:block">
            <p className="max-w-[180px] truncate text-xs font-medium text-ink">{name}</p>
            <p className="text-[10px] tracking-wide text-muted">{roleLabel}</p>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="flex items-center gap-1.5 rounded-full px-2 py-1.5 text-[11px] font-medium text-muted transition-colors hover:bg-white hover:text-clay"
            aria-label="Sign out"
          >
            <Icon name="logout" className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </div>
    </header>
  );
}
