import React, { useEffect } from 'react';
import { orderStatusClass, stockStatusClass } from '../lib/format';
import Icon from './icons';

// ---------------------------------------------------------------------------
// Design tokens for controls. Pages compose these instead of re-declaring
// paddings, radii and colours, so every module shares one visual language:
// forest actions, cream fills, sand hairlines, serif numerals.
// ---------------------------------------------------------------------------

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50';

export const buttonClass = {
  primary: `${BUTTON_BASE} rounded-full bg-forest px-4 py-2 text-cream shadow-[0_1px_2px_rgba(29,44,34,0.18)] hover:bg-forest-deep`,
  secondary: `${BUTTON_BASE} rounded-full border border-line bg-white px-4 py-2 text-forest hover:border-sand-deep hover:bg-cream/70`,
  danger: `${BUTTON_BASE} rounded-full bg-clay px-4 py-2 text-white hover:bg-clay/90`,
  subtle: `${BUTTON_BASE} rounded-full bg-cream-deep/70 px-3 py-1.5 text-xs font-semibold text-forest hover:bg-sand/60`,
  ghost: `${BUTTON_BASE} rounded-full px-3 py-1.5 text-xs font-semibold text-muted hover:bg-cream-deep/60 hover:text-forest`,
  icon: `${BUTTON_BASE} rounded-full border border-line bg-white p-2.5 text-forest hover:border-sand-deep hover:bg-cream/70`
};

// Compact row actions (View / Edit / Archive). Same shape everywhere.
export const microButton = {
  neutral: 'inline-flex items-center rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-medium text-ink transition-colors hover:bg-cream/70',
  accent: 'inline-flex items-center rounded-full border border-forest/15 bg-forest-soft px-2.5 py-1 text-[11px] font-medium text-forest transition-colors hover:bg-forest-soft/70',
  positive: 'inline-flex items-center rounded-full border border-forest/15 bg-white px-2.5 py-1 text-[11px] font-medium text-forest transition-colors hover:bg-forest-soft',
  warning: 'inline-flex items-center rounded-full border border-ochre/20 bg-ochre-soft px-2.5 py-1 text-[11px] font-medium text-ochre transition-colors hover:bg-ochre-soft/70',
  danger: 'inline-flex items-center rounded-full border border-clay/20 bg-clay-soft px-2.5 py-1 text-[11px] font-medium text-clay transition-colors hover:bg-clay-soft/70'
};

const FIELD_BASE =
  'w-full rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-2 focus:ring-sage/25 disabled:cursor-not-allowed disabled:bg-cream/60 disabled:text-muted';

export const inputClass = FIELD_BASE;
export const selectClass = `${FIELD_BASE} cursor-pointer pr-3`;
export const textareaClass = `${FIELD_BASE} min-h-[5rem] resize-y leading-relaxed`;
export const labelClass = 'mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.16em] text-muted';
export const fieldHintClass = 'mt-1.5 text-[11px] leading-relaxed text-muted/80';

// ---------------------------------------------------------------------------
// Surfaces
// ---------------------------------------------------------------------------
export const cardClass = 'rounded-2xl border border-line bg-white shadow-card';
export const toolbarClass =
  'flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-white p-3.5 shadow-card md:flex-row md:items-center md:justify-between';

export const tableClass = 'w-full border-collapse text-left text-sm';
// Every admin table sits in this wrapper: the card keeps its rounded edge,
// and anything wider than the content area scrolls sideways instead of
// spilling past the right edge of the page.
export const tableWrapClass = 'w-full overflow-x-auto';
export const theadClass = 'bg-cream/70 text-[10px] uppercase tracking-[0.14em] text-muted';
export const thClass = 'whitespace-nowrap px-3 py-3 font-semibold';
export const tdClass = 'px-3 py-3 align-middle';
export const trClass = 'border-b border-line-soft transition-colors last:border-0 hover:bg-cream/40';

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-muted">{eyebrow}</p>
        )}
        <h1 className="font-display text-[1.9rem] leading-tight text-ink sm:text-[2.25rem]">{title}</h1>
        {description && (
          <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-muted">{description}</p>
        )}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">{actions}</div>}
    </div>
  );
}

export function Panel({ title, description, action, children, className = '', bodyClassName = 'p-5' }) {
  return (
    <section className={`${cardClass} overflow-hidden ${className}`}>
      {(title || action) && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-5 py-4">
          <div className="min-w-0">
            {title && <h2 className="font-display text-xl leading-snug text-ink">{title}</h2>}
            {description && <p className="mt-1 text-xs leading-relaxed text-muted">{description}</p>}
          </div>
          {action && <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">{action}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function SegmentedControl({ options, value, onChange, ariaLabel, className = '' }) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`inline-flex max-w-full min-w-0 flex-wrap items-center gap-1 rounded-full border border-line bg-cream-deep/40 p-1 ${className}`}
    >
      {options.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            aria-pressed={active}
            className={`whitespace-nowrap rounded-full px-3 py-1.5 text-[11px] font-semibold tracking-wide transition-colors ${
              active
                ? 'bg-white text-forest shadow-[0_1px_2px_rgba(29,44,34,0.08)]'
                : 'text-muted hover:text-forest'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function FilterChip({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1.5 text-[11px] font-medium transition-colors ${
        active
          ? 'border-forest bg-forest text-cream'
          : 'border-line bg-white text-muted hover:border-sand-deep hover:text-forest'
      }`}
    >
      {children}
    </button>
  );
}

export function SearchField({ value, onChange, placeholder, label, className = '' }) {
  return (
    <label className={`relative block w-full min-w-0 md:max-w-sm ${className}`}>
      <span className="sr-only">{label || placeholder}</span>
      <Icon
        name="search"
        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted/70"
      />
      <input
        type="search"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        className={`${inputClass} pl-10`}
      />
    </label>
  );
}

// ---------------------------------------------------------------------------
// Modal — the same shell for product, supplier, stock, order and customer
// dialogs. The panel scrolls, never the page behind it, and the footer stays
// inside the panel.
// ---------------------------------------------------------------------------
const CURRENT_YEAR = new Date().getFullYear();

const MODAL_WIDTH = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  '2xl': 'max-w-2xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl'
};

export function Modal({ title, subtitle, onClose, children, footer, size = 'md' }) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-forest-deep/45 p-4 backdrop-blur-[2px] sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      {/* my-auto centres a short dialog but never pushes a tall one above the
          top edge: the backdrop scrolls, and the card is capped at 90vh with
          only its body scrolling, so the title and X stay reachable. */}
      <div
        className={`my-auto flex max-h-[90vh] w-full flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-float ${MODAL_WIDTH[size] || MODAL_WIDTH.md}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line-soft px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h3 className="font-display text-2xl leading-tight text-ink">{title}</h3>
            {subtitle && <p className="mt-1 text-xs leading-relaxed text-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-full p-2 text-muted transition-colors hover:bg-cream-deep/60 hover:text-forest"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line-soft bg-cream/50 px-5 py-4 sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data display
// ---------------------------------------------------------------------------
const STAT_TONE = {
  forest: 'text-forest bg-forest-soft border-forest/10',
  sage: 'text-forest bg-sage-soft/70 border-sage/25',
  ochre: 'text-ochre bg-ochre-soft border-ochre/15',
  clay: 'text-clay bg-clay-soft border-clay/15',
  muted: 'text-muted bg-cream-deep/60 border-line'
};

export function StatCard({ label, value, hint, tone = 'forest', icon }) {
  const toneClass = STAT_TONE[tone] || STAT_TONE.forest;
  return (
    <div className={`${cardClass} p-5`}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted">{label}</p>
        {icon && (
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border ${toneClass}`}>
            <Icon name={icon} className="h-4 w-4" />
          </span>
        )}
      </div>
      <p className="mt-3 font-display text-[2rem] leading-none tracking-tight text-ink">{value}</p>
      {hint && <p className="mt-2 text-[11px] leading-relaxed text-muted">{hint}</p>}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-clay/20 bg-clay-soft px-4 py-3 text-xs text-clay"
    >
      <span className="flex min-w-0 items-start gap-2">
        <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="break-words">{message}</span>
      </span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="font-semibold underline decoration-clay/40 underline-offset-2">
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon = 'box', title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-cream/70 text-muted">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <p className="mt-1 text-sm font-medium text-ink">{title}</p>
      {description && <p className="max-w-md text-xs leading-relaxed text-muted">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function StatusPill({ status, kind = 'order' }) {
  const tone = kind === 'stock' ? stockStatusClass(status) : orderStatusClass(status);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wide ${tone}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
      {status || 'Pending'}
    </span>
  );
}

export function TableSkeleton({ rows = 5, columns = 6 }) {
  return Array.from({ length: rows }).map((_, rowIndex) => (
    <tr key={rowIndex} className="border-b border-line-soft last:border-0">
      {Array.from({ length: columns }).map((__, colIndex) => (
        <td key={colIndex} className="px-4 py-4 sm:px-5">
          <div className="h-3 w-full animate-pulse rounded-full bg-cream-deep/70" />
        </td>
      ))}
    </tr>
  ));
}

export function Paginator({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 25, 50, 100],
  itemLabel = 'items'
}) {
  if (!total) return null;

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-4 py-3 text-xs text-muted sm:px-5">
      <p>
        Showing <span className="font-medium text-ink">{start}–{end}</span> of{' '}
        <span className="font-medium text-ink">{total}</span> {itemLabel}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        {onPageSizeChange && (
          // `relative` keeps the hidden label inside the paginator. Without a
          // positioned parent it is placed against the page, and the browser
          // counts that spot in the page height, so the admin page scrolls
          // past the app and shows empty space below it.
          <label className="relative flex items-center gap-1.5">
            <span className="sr-only">Rows per page</span>
            <select
              value={pageSize}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              className="rounded-lg border border-line bg-white px-2 py-1 text-xs text-ink outline-none focus:border-sage"
            >
              {pageSizeOptions.map((size) => (
                <option key={size} value={size}>
                  {size} / page
                </option>
              ))}
            </select>
          </label>
        )}

        <button
          type="button"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          className="rounded-full border border-line bg-white px-3 py-1 font-medium text-forest transition-colors hover:border-sand-deep hover:bg-cream/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Previous
        </button>
        <span className="px-1 text-[11px] text-muted">
          Page {safePage} of {pageCount}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= pageCount}
          className="rounded-full border border-line bg-white px-3 py-1 font-medium text-forest transition-colors hover:border-sand-deep hover:bg-cream/70 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function InfoNote({ children, tone = 'forest' }) {
  const toneClass = tone === 'clay' ? 'border-clay/20 bg-clay-soft text-clay' : 'border-line bg-cream/70 text-muted';
  return (
    <p className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${toneClass}`}>{children}</p>
  );
}

export function AdminFooter() {
  return (
    <footer className="mt-auto flex flex-col items-start justify-between gap-2 border-t border-line px-4 py-4 text-[11px] text-muted sm:flex-row sm:items-center sm:px-6">
      <p className="tracking-wide">
        © {CURRENT_YEAR} Oasis House · Clothing Organization
      </p>
      <p className="flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-sage" aria-hidden="true" />
        Admin console · live Supabase data
      </p>
    </footer>
  );
}
