/**
 * Oasis Clothing — cart persistence harness (Node, no browser)
 *
 * Imports the shipped cart helpers and runs them against an in-memory
 * localStorage, so a regression in src/lib/cart.js fails here. The sequence of
 * calls copies what a browser does on refresh, page view change, sign-in and
 * sign-out.
 *
 * It does NOT prove rendering, the React hook's effect timing, or Supabase
 * responses; those need a browser and the live project.
 *
 * Run with:  node supabase/tests/cart_persistence_harness.mjs
 */
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor() {
    this.map = new Map();
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    this.map.set(key, String(value));
  }

  removeItem(key) {
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  get length() {
    return this.map.size;
  }

  key(index) {
    return [...this.map.keys()][index] ?? null;
  }

  keys() {
    return [...this.map.keys()];
  }
}

const localStorageStub = new MemoryStorage();
globalThis.window = { localStorage: localStorageStub };

const {
  adoptCart,
  cartKeyFor,
  cartStorageKey,
  cleanImageUrl,
  clearCart,
  mergeCarts,
  normalizeCartItems,
  readCart,
  revalidateCart,
  sanitizeCartItem,
  withCatalogueImages,
  writeCart
} = await import('../../src/lib/cart.js');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
  }
}

function reset() {
  localStorageStub.clear();
}

const ACCOUNT_A = '3f9c1d20-6a1f-4b0e-9a51-0c7d2d7e1a11';
const ACCOUNT_B = 'b1e6f0c4-2d47-4a7c-8f0b-5d9e3c1a7b22';

function line(overrides = {}) {
  return {
    id: 7,
    name: 'Linen Shirt',
    category: 'Tops',
    size: 'S, M',
    color: 'Sand',
    price: 1290,
    stock: 12,
    size_stocks: { S: 2, M: 5 },
    image_url: 'https://example.com/linen.jpg',
    status: 'In Stock',
    selectedColor: 'Sand',
    selectedSize: 'M',
    quantity: 2,
    ...overrides
  };
}

function productRow(overrides = {}) {
  return {
    id: 7,
    name: 'Linen Shirt',
    category: 'Tops',
    size: 'S, M',
    color: 'Sand',
    price: 1290,
    stock: 12,
    size_stocks: { S: 2, M: 5 },
    status: 'In Stock',
    image_url: 'https://example.com/linen.jpg',
    ...overrides
  };
}

// ---------------------------------------------------------------------------
// Shape of a stored line
// ---------------------------------------------------------------------------
test('a stored line keeps only catalogue fields', () => {
  const stored = sanitizeCartItem({
    ...line(),
    email: 'shopper@example.com',
    phone: '09171234567',
    address: '12 Mabini Street',
    customer_name: 'Ana Cruz'
  });

  const keys = Object.keys(stored);
  assert.equal(keys.includes('email'), false);
  assert.equal(keys.includes('phone'), false);
  assert.equal(keys.includes('address'), false);
  assert.equal(keys.includes('customer_name'), false);
  assert.equal(stored.cartKey, cartKeyFor(7, 'Sand', 'M'));
  assert.equal(stored.quantity, 2);
});

test('a line without a valid id, name or price is dropped', () => {
  assert.equal(sanitizeCartItem(null), null);
  assert.equal(sanitizeCartItem({ name: 'No id', price: 10 }), null);
  assert.equal(sanitizeCartItem({ id: 0, name: 'Zero id', price: 10 }), null);
  assert.equal(sanitizeCartItem({ id: -3, name: 'Negative id', price: 10 }), null);
  assert.equal(sanitizeCartItem({ id: 4, name: '', price: 10 }), null);
  assert.equal(sanitizeCartItem({ id: 4, name: 'Bad price', price: 'free' }), null);
  assert.equal(sanitizeCartItem({ id: 4, name: 'Negative price', price: -1 }), null);
});

test('quantity is a whole number between 1 and 99', () => {
  assert.equal(sanitizeCartItem(line({ quantity: 0 })).quantity, 1);
  assert.equal(sanitizeCartItem(line({ quantity: -4 })).quantity, 1);
  assert.equal(sanitizeCartItem(line({ quantity: 2.7 })).quantity, 2);
  assert.equal(sanitizeCartItem(line({ quantity: 'not a number' })).quantity, 1);
  assert.equal(sanitizeCartItem(line({ quantity: 500 })).quantity, 99);
});

test('a line key is rebuilt from id, colour and size', () => {
  const stored = sanitizeCartItem(line({ cartKey: 'forged-key', selectedSize: 'S' }));
  assert.equal(stored.cartKey, '7-Sand-S');
  assert.notEqual(stored.cartKey, 'forged-key');
});

test('repeated lines are folded into one with the sum of the quantities', () => {
  const items = normalizeCartItems([
    line({ quantity: 1 }),
    line({ quantity: 2 }),
    line({ quantity: 1, selectedSize: 'S' })
  ]);

  assert.equal(items.length, 2);
  assert.equal(items[0].quantity, 3);
  assert.equal(items[1].quantity, 1);
});

test('folding cannot push a quantity past the cap', () => {
  const items = normalizeCartItems([line({ quantity: 90 }), line({ quantity: 40 })]);
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 99);
});

// ---------------------------------------------------------------------------
// Refresh, new tab, navigation
// ---------------------------------------------------------------------------
test('a guest bag is still there after a refresh', () => {
  reset();
  writeCart(null, [line()]);

  // A refresh throws away every module variable and keeps only localStorage.
  const restored = readCart(null);

  assert.equal(restored.length, 1);
  assert.equal(restored[0].id, 7);
  assert.equal(restored[0].quantity, 2);
});

test('several products survive a refresh with their own quantities', () => {
  reset();
  writeCart(null, [
    line({ id: 7, quantity: 2 }),
    line({ id: 8, name: 'Silk Dress', price: 3490, selectedSize: 'S', quantity: 1 }),
    line({ id: 9, name: 'Straw Hat', price: 890, selectedSize: 'One Size', quantity: 3 })
  ]);

  const restored = readCart(null);

  assert.equal(restored.length, 3);
  assert.deepEqual(restored.map((item) => item.quantity), [2, 1, 3]);
  assert.deepEqual(restored.map((item) => item.name), ['Linen Shirt', 'Silk Dress', 'Straw Hat']);
});

test('a quantity change is the value that survives', () => {
  reset();
  writeCart(null, [line({ quantity: 2 })]);
  writeCart(null, [readCart(null)[0], line({ quantity: 2 })].map((item) => ({ ...item })));
  writeCart(null, [{ ...readCart(null)[0], quantity: 4 }]);

  assert.equal(readCart(null)[0].quantity, 4);
});

test('a removed line stays removed after a refresh', () => {
  reset();
  writeCart(null, [line({ id: 7 }), line({ id: 8, name: 'Silk Dress', price: 3490 })]);

  const remaining = readCart(null).filter((item) => item.id !== 8);
  writeCart(null, remaining);

  const restored = readCart(null);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].id, 7);
});

test('an empty bag removes the key instead of storing an empty list', () => {
  reset();
  writeCart(null, [line()]);
  assert.equal(localStorageStub.keys().length, 1);

  writeCart(null, []);
  assert.equal(localStorageStub.keys().length, 0);
  assert.deepEqual(readCart(null), []);
});

test('broken stored JSON reads as an empty bag and never throws', () => {
  reset();
  localStorageStub.setItem(cartStorageKey(null), '{"not":"a cart"');
  assert.deepEqual(readCart(null), []);

  localStorageStub.setItem(cartStorageKey(null), '{"id":7}');
  assert.deepEqual(readCart(null), []);

  localStorageStub.setItem(cartStorageKey(null), '[null, 4, "x"]');
  assert.deepEqual(readCart(null), []);
});

test('one bad line does not discard the good ones', () => {
  reset();
  localStorageStub.setItem(
    cartStorageKey(null),
    JSON.stringify([line(), { id: 'x' }, null, line({ id: 8, name: 'Silk Dress', price: 3490 })])
  );

  const restored = readCart(null);
  assert.equal(restored.length, 2);
  assert.deepEqual(restored.map((item) => item.id), [7, 8]);
});

test('a storage failure leaves the app working', () => {
  const original = globalThis.window.localStorage;
  globalThis.window.localStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('full');
    },
    removeItem() {
      throw new Error('blocked');
    }
  };

  try {
    assert.deepEqual(readCart(null), []);
    assert.deepEqual(writeCart(null, [line()]), [line()].map((item) => sanitizeCartItem(item)));
    clearCart(null);
  } finally {
    globalThis.window.localStorage = original;
  }
});

// ---------------------------------------------------------------------------
// Guest and account bags
// ---------------------------------------------------------------------------
test('the guest key never holds an account id', () => {
  assert.equal(cartStorageKey(null), 'oasis.cart.guest.v1');
  assert.equal(cartStorageKey(''), 'oasis.cart.guest.v1');
});

test('an account key holds the account id only, not an email or a name', () => {
  const key = cartStorageKey(ACCOUNT_A);
  assert.equal(key, `oasis.cart.customer.${ACCOUNT_A}.v1`);
  assert.equal(key.includes('@'), false);
  assert.match(key, /^oasis\.cart\.customer\.[0-9a-f-]{36}\.v1$/);
});

test('one customer bag is never read for another customer', () => {
  reset();
  writeCart(ACCOUNT_A, [line({ id: 7, quantity: 2 })]);

  assert.equal(readCart(ACCOUNT_B).length, 0);
  assert.equal(readCart(null).length, 0);
  assert.equal(readCart(ACCOUNT_A)[0].quantity, 2);
});

test('a guest bag is handed to the account at sign-in and then cleared', () => {
  reset();
  writeCart(null, [line({ id: 7, quantity: 2 })]);

  const adopted = adoptCart(null, ACCOUNT_A, readCart(null));

  assert.equal(adopted.length, 1);
  assert.equal(adopted[0].quantity, 2);
  assert.deepEqual(readCart(null), []);
  assert.equal(readCart(ACCOUNT_A).length, 1);
});

test('sign-in adds the guest bag to the account bag without duplicate lines', () => {
  reset();
  writeCart(ACCOUNT_A, [line({ id: 7, quantity: 1 }), line({ id: 9, name: 'Straw Hat', price: 890, selectedSize: 'One Size', quantity: 1 })]);
  writeCart(null, [line({ id: 7, quantity: 2 }), line({ id: 8, name: 'Silk Dress', price: 3490, selectedSize: 'S', quantity: 1 })]);

  const adopted = adoptCart(null, ACCOUNT_A, readCart(null));

  assert.equal(adopted.length, 3);
  assert.equal(adopted.find((item) => item.id === 7).quantity, 3);
  assert.equal(adopted.filter((item) => item.id === 7).length, 1);
  assert.deepEqual(readCart(null), []);
});

test('signing out shows the guest bag, not the account bag', () => {
  reset();
  writeCart(ACCOUNT_A, [line({ id: 7, quantity: 2 })]);

  const afterSignOut = adoptCart(ACCOUNT_A, null, readCart(ACCOUNT_A));

  assert.deepEqual(afterSignOut, []);
  assert.equal(readCart(null).length, 0);
  // The account bag is still stored for the next sign-in.
  assert.equal(readCart(ACCOUNT_A).length, 1);
  assert.equal(readCart(ACCOUNT_A)[0].quantity, 2);
});

test('the same customer gets the same bag back after signing in again', () => {
  reset();
  writeCart(ACCOUNT_A, [line({ id: 7, quantity: 2 })]);
  adoptCart(null, ACCOUNT_A, []); // sign in, nothing added as a guest
  const afterSignOut = adoptCart(ACCOUNT_A, null, readCart(ACCOUNT_A));
  assert.deepEqual(afterSignOut, []);

  const afterSignIn = adoptCart(null, ACCOUNT_A, []);
  assert.equal(afterSignIn.length, 1);
  assert.equal(afterSignIn[0].quantity, 2);
});

test('a second customer on the same browser starts empty', () => {
  reset();
  writeCart(ACCOUNT_A, [line()]);
  adoptCart(null, ACCOUNT_A, readCart(ACCOUNT_A));
  adoptCart(ACCOUNT_A, null, readCart(ACCOUNT_A));

  const adoptedForB = adoptCart(null, ACCOUNT_B, readCart(null));
  assert.deepEqual(adoptedForB, []);
  assert.equal(readCart(ACCOUNT_A).length, 1);
});

test('moving straight from one account to another never shows the first bag', () => {
  reset();
  writeCart(ACCOUNT_A, [line({ id: 7 })]);
  writeCart(ACCOUNT_B, [line({ id: 9, name: 'Straw Hat', price: 890, selectedSize: 'One Size' })]);

  const adopted = adoptCart(ACCOUNT_A, ACCOUNT_B, readCart(ACCOUNT_A));
  assert.equal(adopted.length, 1);
  assert.equal(adopted[0].id, 9);
});

test('mergeCarts folds a repeated line and keeps the rest', () => {
  const merged = mergeCarts([line({ quantity: 1 })], [line({ quantity: 1 }), line({ id: 8 })]);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((item) => item.id === 7).quantity, 2);
});

test('a merge cannot go above the per-size stock saved with the line', () => {
  // Size S had 2 units when each bag was filled: 2 + 2 must become 2.
  const merged = mergeCarts(
    [line({ quantity: 2, selectedSize: 'S' })],
    [line({ quantity: 2, selectedSize: 'S' })]
  );

  assert.equal(merged.length, 1);
  assert.equal(merged[0].quantity, 2);
});

test('a merge cannot go above the total stock when no per-size stock is stored', () => {
  const merged = mergeCarts(
    [line({ quantity: 2, selectedSize: 'M', stock: 3, size_stocks: null })],
    [line({ quantity: 2, selectedSize: 'M', stock: 3, size_stocks: null })]
  );

  assert.equal(merged.length, 1);
  assert.equal(merged[0].quantity, 3);
});

test('a merge keeps the other lines when one line is capped', () => {
  const merged = mergeCarts(
    [line({ quantity: 2, selectedSize: 'S' })],
    [line({ quantity: 2, selectedSize: 'S' }), line({ id: 9, name: 'Straw Hat', price: 890, selectedSize: 'One Size', stock: 4, quantity: 1 })]
  );

  assert.equal(merged.length, 2);
  assert.equal(merged.find((item) => item.id === 7).quantity, 2);
  assert.equal(merged.find((item) => item.id === 9).quantity, 1);
});

test('a line the saved stock shows as sold out is not merged in', () => {
  const merged = mergeCarts([], [line({ stock: 0, size_stocks: null })]);
  assert.deepEqual(merged, []);
});

// ---------------------------------------------------------------------------
// Product photos
// ---------------------------------------------------------------------------
// The catalogue stores a photo either as a link or, for a file picked from the
// computer, as a base64 data URL. The bag must keep both.
const LONG_DATA_URL = `data:image/jpeg;base64,${'A'.repeat(5000)}`;

test('a link photo is kept in the bag', () => {
  const stored = sanitizeCartItem(line({ image_url: 'https://example.com/linen.jpg' }));
  assert.equal(stored.image_url, 'https://example.com/linen.jpg');
});

test('a photo picked from the computer is kept, not cut at 1000 characters', () => {
  const stored = sanitizeCartItem(line({ image_url: LONG_DATA_URL }));
  assert.equal(stored.image_url, LONG_DATA_URL);
  assert.ok(stored.image_url.length > 1000);
});

test('a site path photo is kept', () => {
  assert.equal(sanitizeCartItem(line({ image_url: '/images/hero.jpg' })).image_url, '/images/hero.jpg');
});

test('an unsafe or empty photo becomes an empty value', () => {
  assert.equal(cleanImageUrl('javascript:alert(1)'), '');
  assert.equal(cleanImageUrl('data:text/html;base64,PHNjcmlwdD4='), '');
  assert.equal(cleanImageUrl('not a url'), '');
  assert.equal(cleanImageUrl('   '), '');
  assert.equal(cleanImageUrl(null), '');
  assert.equal(sanitizeCartItem(line({ image_url: 'javascript:alert(1)' })).image_url, '');
});

test('one oversized photo data URL is not stored', () => {
  const huge = `data:image/jpeg;base64,${'A'.repeat(210000)}`;
  assert.equal(cleanImageUrl(huge), '');
});

test('a link photo is still there after a refresh', () => {
  reset();
  writeCart(null, [line({ image_url: 'https://example.com/linen.jpg' })]);
  assert.equal(readCart(null)[0].image_url, 'https://example.com/linen.jpg');
});

test('a file photo is still there after a refresh', () => {
  reset();
  writeCart(null, [line({ image_url: LONG_DATA_URL })]);
  assert.equal(readCart(null)[0].image_url, LONG_DATA_URL);
});

test('a guest photo follows the bag into the account and back; photos survive a merge', () => {
  reset();
  writeCart(ACCOUNT_A, [line({ id: 8, name: 'Silk Dress', price: 3490, image_url: 'https://example.com/silk.jpg' })]);
  writeCart(null, [line({ image_url: LONG_DATA_URL })]);

  const adopted = adoptCart(null, ACCOUNT_A, readCart(null));
  assert.equal(adopted.find((item) => item.id === 7).image_url, LONG_DATA_URL);
  assert.equal(adopted.find((item) => item.id === 8).image_url, 'https://example.com/silk.jpg');

  const signedOut = adoptCart(ACCOUNT_A, null, readCart(ACCOUNT_A));
  assert.deepEqual(signedOut, []);
  writeCart(null, [line({ image_url: LONG_DATA_URL })]);
  assert.equal(readCart(null)[0].image_url, LONG_DATA_URL);
});

test('a full storage drops the photos, not the bag', () => {
  const original = globalThis.window.localStorage;
  const kept = new MemoryStorage();
  globalThis.window.localStorage = {
    getItem: (key) => kept.getItem(key),
    removeItem: (key) => kept.removeItem(key),
    setItem(key, value) {
      if (value.includes('data:image')) throw new Error('quota exceeded');
      kept.setItem(key, value);
    }
  };

  try {
    writeCart(null, [line({ image_url: LONG_DATA_URL })]);
    const restored = readCart(null);
    assert.equal(restored.length, 1);
    assert.equal(restored[0].id, 7);
    assert.equal(restored[0].image_url, '');
  } finally {
    globalThis.window.localStorage = original;
  }
});

test('the drawer photo comes from the current catalogue row', () => {
  const lines = withCatalogueImages(
    [line({ image_url: '' }), line({ id: 8, name: 'Silk Dress', price: 3490, image_url: 'https://example.com/old.jpg' })],
    [productRow({ image_url: 'https://example.com/new.jpg' })]
  );

  assert.equal(lines[0].image_url, 'https://example.com/new.jpg');
  // No catalogue row: the saved photo stays as the fallback.
  assert.equal(lines[1].image_url, 'https://example.com/old.jpg');
});

test('a saved photo is used before the catalogue arrives', () => {
  const lines = withCatalogueImages([line({ image_url: LONG_DATA_URL })], []);
  assert.equal(lines[0].image_url, LONG_DATA_URL);
});

test('a product without a photo keeps the placeholder branch empty', () => {
  const lines = withCatalogueImages([line({ image_url: '' })], [productRow({ image_url: null })]);
  assert.equal(lines[0].image_url, '');
});

// ---------------------------------------------------------------------------
// Checkout revalidation
// ---------------------------------------------------------------------------
test('a bag that still matches the catalogue passes unchanged', () => {
  reset();
  const { items, messages } = revalidateCart([line()], [productRow()]);

  assert.deepEqual(messages, []);
  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 2);
});

test('a product that left the catalogue is removed with a message', () => {
  const { items, messages } = revalidateCart([line({ id: 99, name: 'Retired Coat' })], [productRow()]);

  assert.equal(items.length, 0);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Retired Coat is no longer available/);
});

test('a sold-out size is removed with a message', () => {
  const { items, messages } = revalidateCart(
    [line({ selectedSize: 'S' })],
    [productRow({ size_stocks: { S: 0, M: 5 } })]
  );

  assert.equal(items.length, 0);
  assert.match(messages[0], /Linen Shirt \(size S\) is sold out/);
});

test('a size the product no longer offers is removed with a message', () => {
  const { items, messages } = revalidateCart(
    [line({ selectedSize: 'XL' })],
    [productRow()]
  );

  assert.equal(items.length, 0);
  assert.match(messages[0], /Size XL of Linen Shirt is no longer offered/);
});

test('a quantity above the remaining stock is reduced and reported', () => {
  const { items, messages } = revalidateCart(
    [line({ quantity: 4, selectedSize: 'S' })],
    [productRow({ size_stocks: { S: 1, M: 5 } })]
  );

  assert.equal(items[0].quantity, 1);
  assert.match(messages[0], /Only 1 of Linen Shirt \(size S\) available/);
});

test('a changed price is stored and reported', () => {
  const { items, messages } = revalidateCart([line({ price: 1290 })], [productRow({ price: 1490 })]);

  assert.equal(items[0].price, 1490);
  assert.match(messages[0], /price of Linen Shirt is now/);
  assert.match(messages[0], /1,490\.00/);
});

test('fresh stock and image values replace the saved snapshot', () => {
  const { items } = revalidateCart(
    [line({ stock: 99, image_url: 'https://example.com/old.jpg' })],
    [productRow({ stock: 3, image_url: 'https://example.com/new.jpg' })]
  );

  assert.equal(items[0].stock, 3);
  assert.equal(items[0].image_url, 'https://example.com/new.jpg');
});

test('revalidation keeps a file photo and rejects an unsafe one', () => {
  const withFile = revalidateCart([line({ image_url: '' })], [productRow({ image_url: LONG_DATA_URL })]);
  assert.equal(withFile.items[0].image_url, LONG_DATA_URL);

  const unsafe = revalidateCart([line({ image_url: 'https://example.com/old.jpg' })], [productRow({ image_url: 'javascript:alert(1)' })]);
  assert.equal(unsafe.items[0].image_url, 'https://example.com/old.jpg');
});

test('catalogue rows without per-size stock fall back to the total stock', () => {
  const { items, messages } = revalidateCart(
    [line({ quantity: 3 })],
    [productRow({ size_stocks: undefined, stock: 2 })]
  );

  assert.equal(items[0].quantity, 2);
  assert.equal(messages.length, 1);
});

test('one removed line does not remove the valid lines', () => {
  const { items, messages } = revalidateCart(
    [line({ id: 7 }), line({ id: 8, name: 'Gone Dress', price: 100, selectedSize: 'M' })],
    [productRow()]
  );

  assert.equal(items.length, 1);
  assert.equal(items[0].id, 7);
  assert.equal(messages.length, 1);
});

test('every line of a stale bag is reported, not only the first', () => {
  const { items, messages } = revalidateCart(
    [line({ id: 7, selectedSize: 'S', price: 1000 }), line({ id: 8, name: 'Gone Dress', price: 100, selectedSize: 'M' })],
    [productRow({ size_stocks: { S: 1, M: 1 } })]
  );

  assert.equal(items.length, 1);
  assert.equal(items[0].quantity, 1);
  // Three separate changes: the new price, the reduced quantity, the removal.
  assert.equal(messages.length, 3);
  assert.ok(messages.some((message) => /price of Linen Shirt is now/.test(message)));
  assert.ok(messages.some((message) => /Only 1 of Linen Shirt \(size S\) available/.test(message)));
  assert.ok(messages.some((message) => /Gone Dress is no longer available/.test(message)));
});

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------
if (failures.length > 0) {
  console.error(`\n${failures.length} cart persistence check(s) failed:\n`);
  failures.forEach((failure) => console.error(`  - ${failure}`));
  console.error(`\n${passed} passed, ${failures.length} failed`);
  process.exitCode = 1;
} else {
  console.log(`Cart persistence harness: ${passed}/${passed} checks passed`);
}
