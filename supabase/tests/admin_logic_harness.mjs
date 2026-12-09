/**
 * Oasis Clothing — manager-screen logic harness (Node, no browser)
 *
 * Imports the shipped helpers used by the dashboard, Sales screen and Reports.
 * It proves the counts/filters/CSV/report rows, not rendering or RLS.
 * Run: node supabase/tests/admin_logic_harness.mjs
 */
import assert from 'node:assert/strict';
import {
  customerPurchaseReportRows,
  dashboardSnapshot,
  filterOrders,
  inventoryReportRows,
  orderCsvRows,
  paginate,
  summariseInventory,
  supplierReportRows
} from '../../src/lib/admin.js';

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

const NOW = new Date('2026-12-07T15:30:00');

const orders = [
  {
    id: 1, order_number: 'OAS-1', status: 'Pending', created_at: '2026-12-07T09:00:00',
    customer_name: 'Alice Cruz', customer_email: 'Alice@Example.com', phone: '09170000001',
    total_amount: 100, items: [{ name: 'Dress', quantity: 2, price: 50 }]
  },
  {
    id: 2, order_number: 'OAS-2', status: 'Processing', created_at: '2026-12-06T10:00:00',
    customer_name: 'Bob Santos', customer_email: 'bob@example.com', phone: '09170000002',
    total_amount: 200, items: [{ name: 'Tee', quantity: 1, price: 200 }]
  },
  {
    id: 3, order_number: 'OAS-3', status: 'Completed', created_at: '2026-11-15T10:00:00',
    customer_name: 'Alice Cruz', customer_email: 'alice@example.com', phone: '09170000001',
    total_amount: 300, items: [{ name: 'Wrap', quantity: 3, price: 100 }]
  },
  {
    id: 4, order_number: 'OAS-4', status: 'Cancelled', created_at: '2026-12-07T11:00:00',
    customer_name: 'Cancelled Buyer', customer_email: 'cancelled@example.com', phone: '09170000004',
    total_amount: 999, items: [{ name: 'Dress', quantity: 9, price: 111 }]
  },
  {
    id: 5, order_number: 'OAS-5', status: 'Completed', created_at: '2026-10-31T10:00:00',
    customer_name: 'Old Buyer', customer_email: 'old@example.com', phone: '09170000005',
    total_amount: 50, items: [{ name: 'Tee', quantity: 1, price: 50 }]
  },
  {
    id: 6, order_number: 'OAS-6', status: 'Pending', created_at: '2026-12-07T12:00:00',
    customer_name: 'Alice Cruz', customer_email: 'alice@example.com', phone: '09170000001',
    total_amount: 25, items: [{ name: 'Socks', quantity: 1, price: 25 }]
  }
];

const products = [
  { id: 1, name: 'Dress', stock: 0, price: 1000, archived_at: null },
  { id: 2, name: 'Tee', stock: 3, price: 500, archived_at: null },
  { id: 3, name: 'Old Wrap', stock: 10, price: 100, archived_at: '2026-11-01T00:00:00' }
];

// ---------------------------------------------------------------------------
test('dashboard revenue excludes cancelled orders in every period', () => {
  const { metrics } = dashboardSnapshot(orders, products, NOW);
  assert.equal(metrics.revenueToday, 125);
  assert.equal(metrics.revenueWeek, 125); // 7 Dec 2026 is a Monday
  assert.equal(metrics.revenueMonth, 325);
  assert.equal(metrics.revenueAll, 675);
});

test('dashboard counts orders by status, including cancelled', () => {
  const { metrics } = dashboardSnapshot(orders, products, NOW);
  assert.equal(metrics.pending, 2);
  assert.equal(metrics.processing, 1);
  assert.equal(metrics.completed, 2);
  assert.equal(metrics.cancelled, 1);
  assert.equal(metrics.salesCount, 5);
});

test('dashboard units sold ignore cancelled lines', () => {
  const { metrics } = dashboardSnapshot(orders, products, NOW);
  assert.equal(metrics.unitsSold, 8);
});

test('dashboard buyers are distinct emails and exclude cancelled', () => {
  const { metrics } = dashboardSnapshot(orders, products, NOW);
  assert.equal(metrics.buyers, 3); // alice, bob, old
});

test('dashboard catalogue counts only active products for stock', () => {
  const { catalogue } = dashboardSnapshot(orders, products, NOW);
  assert.equal(catalogue.total, 3);
  assert.equal(catalogue.active, 2);
  assert.equal(catalogue.archived, 1);
  assert.equal(catalogue.outOfStock, 1);
  assert.equal(catalogue.totalUnits, 3);
});

test('dashboard low stock is sorted and excludes archived products', () => {
  const { lowStock } = dashboardSnapshot(orders, products, NOW);
  assert.deepEqual(lowStock.map((product) => product.id), [1, 2]);
});

test('dashboard tolerates empty and malformed input', () => {
  const { metrics, catalogue } = dashboardSnapshot(null, undefined, NOW);
  assert.equal(metrics.revenueAll, 0);
  assert.equal(metrics.salesCount, 0);
  assert.equal(catalogue.total, 0);
});

// ---------------------------------------------------------------------------
test('order search matches name, email, phone, id and order number', () => {
  assert.deepEqual(filterOrders(orders, { search: 'alice', now: NOW }).map((o) => o.id), [1, 3, 6]);
  assert.deepEqual(filterOrders(orders, { search: '09170000002', now: NOW }).map((o) => o.id), [2]);
  assert.deepEqual(filterOrders(orders, { search: 'OAS-3', now: NOW }).map((o) => o.id), [3]);
  assert.deepEqual(filterOrders(orders, { search: '5', now: NOW }).map((o) => o.id), [5]);
});

test('order status and date filters combine', () => {
  assert.deepEqual(
    filterOrders(orders, { status: 'Pending', dateFilter: 'today', now: NOW }).map((o) => o.id),
    [1, 6]
  );
  assert.deepEqual(
    filterOrders(orders, { status: 'Completed', dateFilter: 'month', now: NOW }).map((o) => o.id),
    []
  );
  assert.deepEqual(filterOrders(orders, { dateFilter: 'week', now: NOW }).map((o) => o.id), [1, 2, 4, 6]);
});

test('a cancelled order remains visible when the All status is selected', () => {
  const visible = filterOrders(orders, { now: NOW });
  assert.ok(visible.some((order) => order.status === 'Cancelled'));
});

test('an unparsable order date is excluded by a date filter, not by All', () => {
  const malformed = [{ id: 8, status: 'Pending', created_at: 'not-a-date', items: [] }];
  assert.equal(filterOrders(malformed, { dateFilter: 'today', now: NOW }).length, 0);
  assert.equal(filterOrders(malformed, { now: NOW }).length, 1);
});

// ---------------------------------------------------------------------------
test('pagination clamps page numbers and slices rows', () => {
  const rows = Array.from({ length: 26 }, (_, index) => index + 1);
  const first = paginate(rows, 1, 10);
  assert.deepEqual(first.pageRows, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(first.pageCount, 3);

  const last = paginate(rows, 9, 10);
  assert.equal(last.page, 3);
  assert.deepEqual(last.pageRows, [21, 22, 23, 24, 25, 26]);

  const low = paginate(rows, 0, 10);
  assert.equal(low.page, 1);
  const empty = paginate([], 4, 10);
  assert.equal(empty.pageCount, 1);
  assert.deepEqual(empty.pageRows, []);
});

// ---------------------------------------------------------------------------
test('order CSV rows include units, ISO dates and a stable total', () => {
  const rows = orderCsvRows([orders[0], orders[3]]);
  assert.deepEqual(rows[0], ['Order', 'Date', 'Status', 'Payment method', 'Customer', 'Email', 'Phone', 'Units', 'Total (PHP)']);
  assert.equal(rows[1][0], 'OAS-1');
  assert.equal(rows[1][7], 2);
  assert.match(rows[1][8], /^100\.00$/);
  assert.equal(rows[2][8], '999.00');
  assert.match(rows[1][1], /^2026-12-07T/);
});

test('a missing order number falls back to the id in CSV', () => {
  const rows = orderCsvRows([{ id: 77, created_at: null, items: [] }]);
  assert.equal(rows[1][0], '#77');
  assert.equal(rows[1][1], '');
});

// ---------------------------------------------------------------------------
test('inventory report includes archived products and computes retail value', () => {
  const rows = inventoryReportRows(products);
  assert.deepEqual(rows.map((row) => row.id), [1, 2, 3]);
  assert.equal(rows[0].stockStatus, 'Out of Stock');
  assert.equal(rows[1].stockStatus, 'Low Stock');
  assert.equal(rows[2].retailValue, 1000);
});

test('inventory summary matches the displayed rows', () => {
  const summary = summariseInventory(inventoryReportRows(products));
  assert.equal(summary.units, 13);
  assert.equal(summary.value, 2500);
  assert.equal(summary.low, 1);
  assert.equal(summary.out, 1);
});

// ---------------------------------------------------------------------------
test('customer purchases group by email, not by shared name', () => {
  const rows = customerPurchaseReportRows(orders);
  const alice = rows.find((row) => row.email.toLowerCase() === 'alice@example.com');
  assert.ok(alice);
  assert.equal(alice.orders, 3);
  assert.equal(alice.units, 6);
  assert.equal(alice.revenue, 425);
  assert.equal(rows.filter((row) => row.name === 'Alice Cruz').length, 1);
});

test('customer purchase report excludes cancelled orders and sorts by revenue', () => {
  const rows = customerPurchaseReportRows(orders);
  assert.ok(!rows.some((row) => row.email === 'cancelled@example.com'));
  assert.ok(rows[0].revenue >= rows[rows.length - 1].revenue);
});

test('customer purchase report keeps the most recent order date', () => {
  const alice = customerPurchaseReportRows(orders).find(
    (row) => row.email.toLowerCase() === 'alice@example.com'
  );
  assert.equal(new Date(alice.lastOrder).getTime(), new Date('2026-12-07T12:00:00').getTime());
});

test('guest orders without an email stay separate', () => {
  const rows = customerPurchaseReportRows([
    { id: 1, customer_name: 'Guest', customer_email: '', status: 'Pending', total_amount: 10, items: [] },
    { id: 2, customer_name: 'Guest', customer_email: '', status: 'Pending', total_amount: 20, items: [] }
  ]);
  assert.equal(rows.length, 2);
});

// ---------------------------------------------------------------------------
test('supplier report counts linked products, units and retail value', () => {
  const suppliers = [
    { supplier_id: 1, supplier_name: 'Linen Co' },
    { supplier_id: 2, supplier_name: 'Empty Co' }
  ];
  const withSupplier = [
    { ...products[0], supplier_id: 1 },
    { ...products[1], supplier_id: 1 },
    { ...products[2], supplier_id: 2 }
  ];
  const rows = supplierReportRows(withSupplier, suppliers);
  assert.equal(rows[0].products, 2);
  assert.equal(rows[0].units, 3);
  assert.equal(rows[0].retailValue, 1500);
  assert.equal(rows[1].products, 1);
});

// ---------------------------------------------------------------------------
console.log(`\nAdmin logic harness: ${passed}/${passed + failures.length} checks passed`);
if (failures.length > 0) {
  console.error('\nFailures:');
  failures.forEach((failure) => console.error(`  ✗ ${failure}`));
  process.exit(1);
}
console.log('All admin logic checks passed.');
