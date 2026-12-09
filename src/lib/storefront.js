// Catalogue helpers shared by the storefront views. They work only on the
// columns the public view exposes: id, name, category, size, color, price,
// stock, status, image_url.

import { splitList } from './format.js';

/** Category copy for the "Shop by category" cards. */
export const CATEGORY_META = {
  Women: { label: 'Women', copy: 'Fluid silhouettes, everyday ease.' },
  Men: { label: 'Men', copy: 'Relaxed tailoring, quietly considered.' },
  Dresses: { label: 'Dresses', copy: 'One piece, an entire mood.' },
  Beachwear: { label: 'Beachwear', copy: 'Sun, salt and slow afternoons.' },
  Outerwear: { label: 'Outerwear', copy: 'Warmth for in-between days.' },
  Tops: { label: 'Tops', copy: 'Soft knits and easy layers.' },
  Bottoms: { label: 'Bottoms', copy: 'Wide legs, soft denim, warm sand.' },
  Curve: { label: 'Curve', copy: 'Cut for comfort, made to move.' },
  Kids: { label: 'Kids', copy: 'Soft cotton for small adventures.' }
};

/** Order the category cards are shown in. */
export const CATEGORY_ORDER = [
  'Women',
  'Men',
  'Dresses',
  'Beachwear',
  'Outerwear',
  'Tops',
  'Bottoms',
  'Curve',
  'Kids'
];

export const SORT_OPTIONS = [
  { value: 'featured', label: 'Featured' },
  { value: 'newest', label: 'Newest' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
  { value: 'name', label: 'Name: A to Z' }
];

export function productCategories(product) {
  return splitList(product?.category);
}

export function primaryCategory(product) {
  return productCategories(product)[0] || 'The Collection';
}

export function matchesCategory(product, category) {
  if (!category || category === 'All') return true;
  return productCategories(product).includes(category);
}

export function productSizes(product) {
  const sizes = splitList(product?.size);
  if (sizes.length === 0) return ['One Size'];
  if (sizes.length === 1 && /^none$/i.test(sizes[0])) return ['One Size'];
  return sizes;
}

export function productColors(product) {
  const colors = splitList(product?.color);
  return colors.length > 0 ? colors : ['Default'];
}

/**
 * Units available for one size. The public view does not expose size_stocks, so
 * the product total is the honest limit; place_order() still enforces the
 * per-size quantity inside its transaction.
 */
export function sizeStockFor(product, size) {
  const map = product?.size_stocks;
  if (map && typeof map === 'object' && size in map) {
    const value = Number(map[size]);
    return Number.isFinite(value) ? value : 0;
  }
  return Number(product?.stock) || 0;
}

export function stockState(product) {
  const stock = Number(product?.stock) || 0;
  if (stock <= 0) return { label: 'Sold out', tone: 'out', stock };
  if (stock <= 5) return { label: `Only ${stock} left`, tone: 'low', stock };
  return { label: 'In stock', tone: 'in', stock };
}

/**
 * New arrivals. The public view has no created_at, but ids are serial, so the
 * highest ids are the most recently added products.
 */
export function newArrivals(products, count = 4) {
  return [...products]
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, count);
}

/**
 * Best sellers. The storefront cannot read order history (orders are scoped to
 * each buyer), so this rail is a stable catalogue pick rather than a sales
 * ranking. Swapping in a sales view later only changes this function.
 */
export function bestSellers(products, count = 4) {
  return [...products]
    .sort((a, b) => Number(b.stock) - Number(a.stock) || Number(a.id) - Number(b.id))
    .slice(0, count);
}

export function sortProducts(products, sortBy) {
  const list = [...products];
  switch (sortBy) {
    case 'newest':
      return list.sort((a, b) => Number(b.id) - Number(a.id));
    case 'price-asc':
      return list.sort((a, b) => Number(a.price) - Number(b.price));
    case 'price-desc':
      return list.sort((a, b) => Number(b.price) - Number(a.price));
    case 'name':
      return list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    default:
      return list;
  }
}

export function filterProducts(
  products,
  { search = '', category = 'All', maxPrice = '', size = 'All' } = {}
) {
  const term = search.trim().toLowerCase();
  const ceiling = Number(maxPrice);

  return products.filter((product) => {
    if (!matchesCategory(product, category)) return false;

    if (size !== 'All' && !productSizes(product).includes(size)) return false;

    if (maxPrice !== '' && Number.isFinite(ceiling) && Number(product.price) > ceiling) {
      return false;
    }

    if (!term) return true;

    const haystack = [
      product.name,
      product.category,
      product.color,
      ...productCategories(product)
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes(term);
  });
}

/** Products a shopper is most likely to want next, from what they saved. */
export function recommendations(products, wishlist, cart, count = 4) {
  const savedIds = new Set([
    ...wishlist.map((item) => item.id),
    ...cart.map((item) => item.id)
  ]);

  const affinity = new Set();
  [...wishlist, ...cart].forEach((item) => {
    productCategories(item).forEach((category) => affinity.add(category));
  });

  const unseen = products.filter((product) => !savedIds.has(product.id));
  const related = unseen.filter((product) =>
    productCategories(product).some((category) => affinity.has(category))
  );

  return [...related, ...unseen].slice(0, count);
}

const WISHLIST_KEY = 'oasis.wishlist.ids';

export function readWishlist() {
  try {
    const raw = window.localStorage.getItem(WISHLIST_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
  } catch {
    return [];
  }
}

export function writeWishlist(ids) {
  try {
    window.localStorage.setItem(WISHLIST_KEY, JSON.stringify(ids));
  } catch {
    // Private browsing or a full quota: the wishlist still works for this visit.
  }
}
