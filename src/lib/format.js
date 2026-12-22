// Shared formatting and status helpers.
// Every screen prints money, dates and order states through these functions so
// the same value never appears as "₱0" on one page and "₱0.00" on another.

export const LOW_STOCK = 5;

export const ORDER_STATUSES = ['Pending', 'Processing', 'Completed', 'Cancelled'];

export function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatCurrency(value) {
  const amount = Number(value);
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number.isFinite(amount) ? amount : 0);
}

export function formatNumber(value) {
  const amount = Number(value);
  return new Intl.NumberFormat('en-PH').format(Number.isFinite(amount) ? amount : 0);
}

export function formatDate(value) {
  const date = toDate(value);
  if (!date) return '—';
  return date.toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatDateTime(value) {
  const date = toDate(value);
  if (!date) return '—';
  return date.toLocaleString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

/**
 * Up to two letters for a monogram. Names give their initials; an account with
 * no usable name falls back to the first letter of its email address.
 */
export function initials(name, email) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((word) => word[0]);
  if (letters.length > 0) return letters.join('').toUpperCase();
  const fallback = String(email || '').trim()[0];
  return fallback ? fallback.toUpperCase() : '?';
}

/** Cancelled orders are recorded history, never revenue. */
export function countsAsSale(order) {
  return Boolean(order) && order.status !== 'Cancelled';
}

export function orderStatusClass(status) {
  switch (status) {
    case 'Completed':
      return 'bg-forest-soft text-forest border-sage/40';
    case 'Processing':
      return 'bg-ochre-soft text-ochre border-ochre/20';
    case 'Cancelled':
      return 'bg-clay-soft text-clay border-clay/20';
    default:
      return 'bg-cream-deep/70 text-muted border-sand/70';
  }
}

/**
 * There is no payment gateway and no payment_status column in this schema.
 * The payment state shown to the manager is derived from the order status and
 * is labelled as derived in the UI so it is never mistaken for a transaction
 * record. "Settled" means the order was completed, not that money was seen.
 */
export function paymentStatusLabel(order) {
  if (!order) return { label: 'Unknown', tone: 'slate' };
  if (order.status === 'Cancelled') return { label: 'Void', tone: 'rose' };
  if (order.payment_status === 'Settled') return { label: 'Settled', tone: 'emerald' };
  // A GCash order is settled only after confirm_gcash_payment() records it.
  // The order status alone cannot prove an e-wallet payment arrived, so a
  // Completed but unpaid GCash order must not read as Settled.
  if ((order.payment_method || '').toUpperCase() === 'GCASH') {
    return { label: 'Awaiting confirmation', tone: 'amber' };
  }
  if (order.status === 'Completed') {
    return { label: 'Settled', tone: 'emerald' };
  }
  if ((order.payment_method || '').toUpperCase() === 'COD') {
    return { label: 'Due on delivery', tone: 'amber' };
  }
  return { label: 'Awaiting confirmation', tone: 'amber' };
}

export function paymentToneClass(tone) {
  switch (tone) {
    case 'emerald':
      return 'bg-forest-soft text-forest border-sage/40';
    case 'amber':
      return 'bg-ochre-soft text-ochre border-ochre/20';
    case 'rose':
      return 'bg-clay-soft text-clay border-clay/20';
    default:
      return 'bg-cream-deep/70 text-muted border-sand/70';
  }
}

/** Splits a comma separated string or an array into clean values. */
export function splitList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value !== 'string') return [];
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}

/**
 * A product's selectable sizes. products.size is a comma separated list such as
 * "S, M, L"; a product with no tracked sizes is sold as one size.
 */
export function productSizeList(product) {
  const sizes = splitList(product?.sizes ?? product?.size);
  if (sizes.length === 0) return ['One Size'];
  if (sizes.length === 1 && /^none$/i.test(sizes[0])) return ['One Size'];
  return sizes;
}

/**
 * Stock for one size when the table carries size_stocks (manager screens).
 * Returns null when the per-size map is unavailable (the storefront view does
 * not expose it), so callers fall back to the product's total stock.
 */
export function sizeStock(product, size) {
  const map = product?.size_stocks;
  if (!map || typeof map !== 'object' || !size) return null;
  const value = map[size];
  return value === undefined || value === null ? null : Number(value);
}

/**
 * Turns a missing cancel_order()/audit-column error into the one action the
 * owner can take. Until the migration is applied the RPC genuinely does not
 * exist, and the raw PostgREST message is not useful to a manager.
 */
export function cancellationErrorMessage(message) {
  const text = String(message || '');
  if (/cancel_order|schema cache|does not exist|PGRST202|PGRST204|42703/i.test(text)) {
    return (
      'Cancellation is not available on this database yet. Apply migration ' +
      'supabase/migrations/20261207000100_order_cancel_and_public_sizes.sql, then try again.'
    );
  }
  return text || 'The order could not be cancelled.';
}

export function productStockStatus(stock) {
  const n = Number(stock) || 0;
  if (n <= 0) return 'Out of Stock';
  if (n <= LOW_STOCK) return 'Low Stock';
  return 'In Stock';
}

export function stockStatusClass(status) {
  switch (status) {
    case 'Out of Stock':
      return 'bg-clay-soft text-clay border-clay/20';
    case 'Low Stock':
      return 'bg-ochre-soft text-ochre border-ochre/20';
    default:
      return 'bg-forest-soft text-forest border-sage/40';
  }
}

/** Inclusive start/end for the dashboard period cards. */
export function periodStarts(now = new Date()) {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);

  const startOfWeek = new Date(startOfDay);
  const mondayOffset = (startOfWeek.getDay() + 6) % 7;
  startOfWeek.setDate(startOfWeek.getDate() - mondayOffset);

  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  return { startOfDay, startOfWeek, startOfMonth };
}
