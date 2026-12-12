// Cart persistence helpers.
//
// A bag is stored in localStorage under one key per shopper: a shared guest
// key, or a key that holds the signed-in account id. Only catalogue fields are
// written, so no name, email, phone or address reaches the browser storage.
//
// Stored data is always re-checked before it is used. Prices and stock in a
// saved bag are a snapshot; place_order() reads both from the database again.

import { formatCurrency } from './format.js';
import { productSizes, sizeStockFor } from './storefront.js';

// Set when the checkout sign-in dialog sends the shopper to Google. After the
// redirect the bag is opened again, so the order can be finished.
export const CHECKOUT_PENDING_KEY = 'oasis.checkout.auth-pending';

const GUEST_KEY = 'oasis.cart.guest.v1';
const CUSTOMER_PREFIX = 'oasis.cart.customer.';
const MAX_QUANTITY = 99;
// A link photo is short. A photo picked from the computer is stored in the
// catalogue as a base64 data URL, which is much longer, so it gets its own cap.
const MAX_IMAGE_URL_LENGTH = 1000;
const MAX_IMAGE_DATA_LENGTH = 200000;

/** Storage key for a shopper. `null` (no account) uses the guest key. */
export function cartStorageKey(userId) {
  return userId ? `${CUSTOMER_PREFIX}${userId}.v1` : GUEST_KEY;
}

/** One cart line, by product plus the chosen colour and size. */
export function cartKeyFor(id, color, size) {
  return `${Number(id)}-${color || ''}-${size || ''}`;
}

function text(value, maxLength) {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

/**
 * A value that is safe to put in an <img src>. Links, site paths and catalogue
 * photo data URLs pass; anything else (empty, javascript:, data:text/html,
 * broken text) becomes ''. A data URL above the cap is dropped, so one huge
 * photo cannot fill the browser storage on its own.
 */
export function cleanImageUrl(value) {
  if (typeof value !== 'string') return '';

  const url = value.trim();
  if (!url) return '';

  if (/^https?:\/\//i.test(url)) return url.length <= MAX_IMAGE_URL_LENGTH ? url : '';
  if (/^\/\//.test(url)) return url.length <= MAX_IMAGE_URL_LENGTH ? url : '';
  if (/^\/(?!\/)/.test(url)) return url.length <= MAX_IMAGE_URL_LENGTH ? url : '';
  if (/^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.test(url)) {
    return url.length <= MAX_IMAGE_DATA_LENGTH ? url : '';
  }

  return '';
}

function cleanSizeStocks(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const cleaned = {};
  Object.entries(value).forEach(([size, quantity]) => {
    const units = Number(quantity);
    if (!size || !Number.isFinite(units)) return;
    cleaned[text(size, 40)] = Math.max(0, Math.trunc(units));
  });

  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

/**
 * One stored line, rebuilt from the fields the storefront needs. Anything else
 * in the saved object (including any private value) is dropped.
 */
export function sanitizeCartItem(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const id = Number(raw.id);
  if (!Number.isInteger(id) || id <= 0) return null;

  const name = text(raw.name, 200).trim();
  if (!name) return null;

  const price = Number(raw.price);
  if (!Number.isFinite(price) || price < 0) return null;

  const quantity = Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(Number(raw.quantity)) || 1));
  const selectedColor = text(raw.selectedColor, 60);
  const selectedSize = text(raw.selectedSize, 60);

  return {
    id,
    name,
    category: text(raw.category, 200),
    size: text(raw.size, 200),
    color: text(raw.color, 200),
    price,
    stock: Math.max(0, Math.trunc(Number(raw.stock)) || 0),
    size_stocks: cleanSizeStocks(raw.size_stocks),
    image_url: cleanImageUrl(raw.image_url),
    status: text(raw.status, 40),
    cartKey: cartKeyFor(id, selectedColor, selectedSize),
    selectedColor,
    selectedSize,
    quantity
  };
}

/** Clean a list and fold repeated lines of the same product/size/colour. */
export function normalizeCartItems(items) {
  if (!Array.isArray(items)) return [];

  const merged = new Map();

  items.forEach((raw) => {
    const item = sanitizeCartItem(raw);
    if (!item) return;

    const existing = merged.get(item.cartKey);
    if (!existing) {
      merged.set(item.cartKey, item);
      return;
    }

    merged.set(item.cartKey, {
      ...existing,
      quantity: Math.min(MAX_QUANTITY, existing.quantity + item.quantity)
    });
  });

  return [...merged.values()];
}

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Saved bag for one shopper; an empty list when nothing valid is stored. */
export function readCart(userId = null) {
  const store = storage();
  if (!store) return [];

  try {
    const raw = store.getItem(cartStorageKey(userId));
    if (!raw) return [];
    return normalizeCartItems(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Save a bag. An empty bag removes the key instead of storing "[]". */
export function writeCart(userId = null, items = []) {
  const store = storage();
  if (!store) return [];

  const normalized = normalizeCartItems(items);
  const key = cartStorageKey(userId);

  const save = (list) => {
    if (list.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(list));
  };

  try {
    save(normalized);
  } catch {
    // A full quota is usually caused by photo data. Keep the bag and drop only
    // the saved photos; the shop shows the current photo from the catalogue.
    try {
      save(normalized.map((item) => ({ ...item, image_url: '' })));
    } catch {
      // Private browsing: the bag still works for this visit.
    }
  }

  return normalized;
}

/**
 * Lines with the photo the catalogue shows now. A saved photo can be missing,
 * old, or left out to save space, so the live catalogue row wins. The saved
 * value is the fallback for a bag drawn before the catalogue has loaded.
 */
export function withCatalogueImages(items, products) {
  const byId = new Map();
  (Array.isArray(products) ? products : []).forEach((product) => {
    const id = Number(product?.id);
    if (Number.isInteger(id)) byId.set(id, product);
  });

  return (Array.isArray(items) ? items : []).map((item) => {
    const live = cleanImageUrl(byId.get(Number(item?.id))?.image_url);
    const saved = cleanImageUrl(item?.image_url);
    const image_url = live || saved;

    return image_url === item?.image_url ? item : { ...item, image_url };
  });
}

export function clearCart(userId = null) {
  const store = storage();
  if (!store) return;

  try {
    store.removeItem(cartStorageKey(userId));
  } catch {
    // Nothing to clean up.
  }
}

/**
 * Units a line says were available when it was added. Per-size stock wins;
 * the product total is the fallback. null means the line has no usable number.
 */
function snapshotAvailable(item) {
  const map = item?.size_stocks;
  if (map && typeof map === 'object' && item.selectedSize) {
    const units = Number(map[item.selectedSize]);
    if (Number.isFinite(units)) return Math.max(0, Math.trunc(units));
  }

  const total = Number(item?.stock);
  return Number.isFinite(total) ? Math.max(0, Math.trunc(total)) : null;
}

/**
 * Guest bag plus account bag, with repeated lines folded together.
 *
 * A folded quantity is capped at the stock saved with the line, so a merge can
 * never claim more units than the shopper was allowed to add. Checkout checks
 * the live stock again before an order is placed.
 */
export function mergeCarts(base, incoming) {
  const merged = normalizeCartItems([
    ...(Array.isArray(base) ? base : []),
    ...(Array.isArray(incoming) ? incoming : [])
  ]);

  return merged.flatMap((item) => {
    const limit = snapshotAvailable(item);
    if (limit === null) return [item];
    if (limit <= 0) return [];
    return [{ ...item, quantity: Math.min(item.quantity, limit) }];
  });
}

/**
 * Move the bag from one shopper to the next.
 *
 * `previousOwner` is undefined before the first load, null for a guest, or an
 * account id. The bag on screen is saved under its own key first, then the bag
 * for `nextOwner` is read. A guest bag is handed to the account the shopper just
 * signed in to, and the guest key is cleared so it cannot leak to the next
 * person on this browser.
 */
export function adoptCart(previousOwner, nextOwner, currentItems = []) {
  if (previousOwner !== undefined) {
    writeCart(previousOwner, currentItems);
  }

  let next = readCart(nextOwner ?? null);

  if (previousOwner === null && nextOwner) {
    const guestItems = readCart(null);
    if (guestItems.length > 0) {
      next = mergeCarts(next, guestItems);
      clearCart(null);
    }
  }

  writeCart(nextOwner ?? null, next);
  return next;
}

/**
 * Compare a saved bag with the current catalogue rows (products_public).
 *
 * Returns the bag to show and a list of plain messages. An empty message list
 * means the saved bag still matches the catalogue. Removed products, sold-out
 * sizes and short stock are dropped or reduced here, before checkout, so the
 * shopper sees the change and can review it.
 */
export function revalidateCart(items, products) {
  const byId = new Map();
  (Array.isArray(products) ? products : []).forEach((product) => {
    const id = Number(product?.id);
    if (Number.isInteger(id)) byId.set(id, product);
  });

  const messages = [];
  const next = [];

  (Array.isArray(items) ? items : []).forEach((item) => {
    const product = byId.get(Number(item?.id));
    const label = item?.selectedSize ? `${item.name} (size ${item.selectedSize})` : String(item?.name || 'This piece');

    if (!product) {
      messages.push(`${item?.name || 'A piece in your bag'} is no longer available and was removed.`);
      return;
    }

    const sizes = productSizes(product);
    if (item.selectedSize && !sizes.includes(item.selectedSize)) {
      messages.push(`Size ${item.selectedSize} of ${product.name} is no longer offered.`);
      return;
    }

    const available = Math.max(0, Math.trunc(sizeStockFor(product, item.selectedSize)));
    if (available <= 0) {
      messages.push(`${label} is sold out.`);
      return;
    }

    const currentPrice = Number(product.price);
    const priceChanged = Number.isFinite(currentPrice) && currentPrice !== Number(item.price);
    if (priceChanged) {
      messages.push(`The price of ${product.name} is now ${formatCurrency(currentPrice)}.`);
    }

    let quantity = Math.max(1, Math.trunc(Number(item.quantity)) || 1);
    if (quantity > available) {
      quantity = available;
      messages.push(`Only ${available} of ${label} available. Your quantity is now ${available}.`);
    }

    next.push({
      ...item,
      name: typeof product.name === 'string' ? product.name : item.name,
      category: typeof product.category === 'string' ? product.category : item.category,
      size: typeof product.size === 'string' ? product.size : item.size,
      color: typeof product.color === 'string' ? product.color : item.color,
      price: Number.isFinite(currentPrice) ? currentPrice : item.price,
      stock: Math.max(0, Math.trunc(Number(product.stock)) || 0),
      size_stocks: product.size_stocks ?? item.size_stocks ?? null,
      image_url: cleanImageUrl(product.image_url) || cleanImageUrl(item.image_url),
      status: typeof product.status === 'string' ? product.status : item.status,
      cartKey: item.cartKey || cartKeyFor(product.id, item.selectedColor, item.selectedSize),
      quantity
    });
  });

  return { items: next, messages };
}
