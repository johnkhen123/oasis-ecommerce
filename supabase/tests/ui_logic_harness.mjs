/**
 * Oasis Clothing — UI logic harness (Node, no browser)
 *
 * Exercises the pure helpers every screen shares: money/date formatting, order
 * status rules, stock thresholds, per-size availability, catalogue filtering
 * and CSV escaping. These are real imports of the shipped source, not copies,
 * so a regression in src/lib fails this harness.
 *
 * It does NOT prove rendering, Supabase responses or RLS; those need a live
 * project. Run with:  node supabase/tests/ui_logic_harness.mjs
 */
import assert from 'node:assert/strict';
import {
  LOW_STOCK,
  cancellationErrorMessage,
  countsAsSale,
  formatCurrency,
  orderStatusClass,
  paymentStatusLabel,
  periodStarts,
  productSizeList,
  productStockStatus,
  sizeStock,
  splitList
} from '../../src/lib/format.js';
import {
  filterProducts,
  productCategories,
  productSizes,
  sizeStockFor,
  sortProducts,
  stockState
} from '../../src/lib/storefront.js';
import { csvFilename, toCsv } from '../../src/lib/csv.js';
import { isRecoveryUrl, recoveryRedirectTo } from '../../src/lib/authRedirect.js';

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

// ---------------------------------------------------------------------------
// Money, dates and order state
// ---------------------------------------------------------------------------
test('currency is formatted as Philippine pesos with two decimals', () => {
  const formatted = formatCurrency(1234.5);
  assert.match(formatted, /1,234\.50/);
  assert.match(formatted, /₱/);
});

test('an invalid amount never renders as NaN', () => {
  assert.match(formatCurrency('not a number'), /0\.00/);
});

test('cancelled orders are never counted as a sale', () => {
  assert.equal(countsAsSale({ status: 'Cancelled' }), false);
  assert.equal(countsAsSale({ status: 'Completed' }), true);
  assert.equal(countsAsSale({ status: 'Pending' }), true);
  assert.equal(countsAsSale(null), false);
});

test('payment labels are derived and never claim a gateway payment', () => {
  assert.equal(paymentStatusLabel({ status: 'Cancelled' }).label, 'Void');
  assert.equal(paymentStatusLabel({ status: 'Completed' }).label, 'Settled');
  assert.equal(paymentStatusLabel({ status: 'Pending', payment_method: 'COD' }).label, 'Due on delivery');
  assert.equal(paymentStatusLabel({ status: 'Processing', payment_method: 'GCash' }).label, 'Awaiting confirmation');
});

test('every order status has a distinct pill style', () => {
  const styles = new Set(
    ['Pending', 'Processing', 'Completed', 'Cancelled'].map((status) => orderStatusClass(status))
  );
  assert.equal(styles.size, 4);
});

test('the month period always starts on day one at midnight', () => {
  const { startOfDay, startOfMonth, startOfWeek } = periodStarts(new Date('2026-12-07T15:30:00'));
  assert.equal(startOfDay.getHours(), 0);
  assert.equal(startOfMonth.getDate(), 1);
  assert.equal(startOfMonth.getMonth(), 11);
  assert.equal(startOfWeek.getDay(), 1); // Monday
});

test('a missing cancel_order migration produces an actionable message', () => {
  const message = cancellationErrorMessage('function public.cancel_order(bigint, text) does not exist');
  assert.match(message, /61207000100/);
  assert.equal(cancellationErrorMessage('Not authorized to cancel this order'), 'Not authorized to cancel this order');
});

// ---------------------------------------------------------------------------
// Stock helpers
// ---------------------------------------------------------------------------
test('stock thresholds match the dashboard rule', () => {
  assert.equal(productStockStatus(0), 'Out of Stock');
  assert.equal(productStockStatus(LOW_STOCK), 'Low Stock');
  assert.equal(productStockStatus(LOW_STOCK + 1), 'In Stock');
});

test('a product with no sizes is sold as one size', () => {
  assert.deepEqual(productSizeList({ size: '' }), ['One Size']);
  assert.deepEqual(productSizeList({ size: 'None' }), ['One Size']);
  assert.deepEqual(productSizeList({ size: 'S, M , L' }), ['S', 'M', 'L']);
});

test('per-size stock reads the recorded size and falls back to the total', () => {
  const product = { stock: 9, size_stocks: { S: 0, M: 4 } };
  assert.equal(sizeStock(product, 'S'), 0);
  assert.equal(sizeStock(product, 'M'), 4);
  assert.equal(sizeStock(product, 'L'), null);
  assert.equal(sizeStock({ stock: 9 }, 'M'), null);
});

test('storefront per-size availability returns 0 for a sold-out size', () => {
  const product = { stock: 9, size_stocks: { S: 0, M: 4 } };
  assert.equal(sizeStockFor(product, 'S'), 0);
  assert.equal(sizeStockFor(product, 'M'), 4);
  // A size the map does not know about uses the product total, matching the
  // database's place_order() fallback.
  assert.equal(sizeStockFor(product, 'L'), 9);
});

test('stock state never hides a low-stock product', () => {
  assert.equal(stockState({ stock: 0 }).tone, 'out');
  assert.equal(stockState({ stock: 5 }).tone, 'low');
  assert.equal(stockState({ stock: 50 }).tone, 'in');
});

// ---------------------------------------------------------------------------
// Catalogue helpers
// ---------------------------------------------------------------------------
const catalogue = [
  { id: 1, name: 'Linen Dress', category: 'Dresses, Women', size: 'S, M', color: 'Sage', price: 2500, stock: 4 },
  { id: 2, name: 'Cotton Tee', category: 'Tops, Men', size: 'M, L', color: 'Cream', price: 900, stock: 20 },
  { id: 3, name: 'Beach Wrap', category: 'Beachwear', size: 'One Size', color: 'Sand', price: 1500, stock: 0 }
];

test('categories are split from the comma list', () => {
  assert.deepEqual(productCategories(catalogue[0]), ['Dresses', 'Women']);
  assert.deepEqual(splitList(' a, ,b '), ['a', 'b']);
});

test('a product with no size list is displayable as one size', () => {
  assert.deepEqual(productSizes({}), ['One Size']);
  assert.deepEqual(productSizes({ size: 'XS, XL' }), ['XS', 'XL']);
});

test('search, category, size and price filters combine', () => {
  assert.equal(filterProducts(catalogue, { search: 'linen' }).length, 1);
  assert.equal(filterProducts(catalogue, { category: 'Men' }).length, 1);
  assert.equal(filterProducts(catalogue, { size: 'L' }).length, 1);
  assert.equal(filterProducts(catalogue, { maxPrice: '1000' }).length, 1);
  assert.equal(filterProducts(catalogue, { category: 'Beachwear', search: 'tee' }).length, 0);
});

test('price sorting is numeric, not lexical', () => {
  assert.deepEqual(
    sortProducts(catalogue, 'price-asc').map((product) => product.id),
    [2, 3, 1]
  );
  assert.deepEqual(
    sortProducts(catalogue, 'price-desc').map((product) => product.id),
    [1, 3, 2]
  );
});

// ---------------------------------------------------------------------------
// Password recovery
// ---------------------------------------------------------------------------
test('the recovery redirect is origin plus path, never a stale token', () => {
  assert.equal(
    recoveryRedirectTo({ origin: 'https://oasis.example', pathname: '/app' }),
    'https://oasis.example/app'
  );
});

test('a recovery link is detected from the hash fragment', () => {
  assert.equal(isRecoveryUrl('#access_token=abc&type=recovery'), true);
  assert.equal(isRecoveryUrl('#type=recovery'), true);
  assert.equal(isRecoveryUrl('#type=signup'), false);
  assert.equal(isRecoveryUrl(''), false);
});

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------
test('CSV quotes commas and doubles embedded quotes', () => {
  assert.equal(toCsv([['a"b', 'c,d']]), '"a""b","c,d"');
});

test('CSV preserves null as an empty field and joins rows with CRLF', () => {
  assert.equal(toCsv([['name', null], [1, 2]]), '"name",""\r\n"1","2"');
});

test('an empty export produces no file content', () => {
  assert.equal(toCsv([]), '');
});

test('csv file names are dated and safe', () => {
  assert.match(csvFilename('oasis-sales', 'this month'), /^oasis-sales-this-month-\d{4}-\d{2}-\d{2}\.csv$/);
});

// ---------------------------------------------------------------------------
console.log(`\nUI logic harness: ${passed}/${passed + failures.length} checks passed`);
if (failures.length > 0) {
  console.error('\nFailures:');
  failures.forEach((failure) => console.error(`  ✗ ${failure}`));
  process.exit(1);
}
console.log('All UI logic checks passed.');
