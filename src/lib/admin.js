// Pure manager-screen logic: dashboard totals, order filters, pagination and
// report rows. Keeping it here means the same code the screens run can be
// exercised in Node without a browser or a Supabase session.
import { LOW_STOCK, countsAsSale, productStockStatus, periodStarts, toDate } from './format.js';

/** Safe, clamped pagination over rows already loaded for a screen. */
export function paginate(rows, page = 1, pageSize = 25) {
  const list = Array.isArray(rows) ? rows : [];
  const size = Math.max(1, Math.floor(Number(pageSize) || 25));
  const pageCount = Math.max(1, Math.ceil(list.length / size));
  const safePage = Math.min(Math.max(1, Math.floor(Number(page) || 1)), pageCount);
  const start = (safePage - 1) * size;
  return {
    page: safePage,
    pageSize: size,
    pageCount,
    pageRows: list.slice(start, start + size),
    total: list.length,
    start,
    end: Math.min(start + size, list.length)
  };
}

/** Shared date-range rule for order lists and reports. */
export function matchesDateFilter(value, dateFilter = 'all', now = new Date()) {
  if (dateFilter === 'all') return true;
  const date = toDate(value);
  if (!date) return false;
  if (dateFilter === 'today') return date.toDateString() === now.toDateString();
  if (dateFilter === 'week') {
    const start = new Date(now);
    start.setDate(start.getDate() - 7);
    return date >= start;
  }
  if (dateFilter === 'month') {
    return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  }
  return true;
}

/** Search, status and date filtering for the Sales screen. */
export function filterOrders(orders, { search = '', status = 'All', dateFilter = 'all', now = new Date() } = {}) {
  const list = Array.isArray(orders) ? orders : [];
  const term = String(search || '').trim().toLowerCase();

  return list.filter((order) => {
    if (!order) return false;
    const matchesSearch =
      term === '' ||
      String(order.customer_name || '').toLowerCase().includes(term) ||
      String(order.customer_email || '').toLowerCase().includes(term) ||
      String(order.phone || '').toLowerCase().includes(term) ||
      String(order.id).includes(term) ||
      String(order.order_number || '').toLowerCase().includes(term);
    if (!matchesSearch) return false;
    if (status !== 'All' && order.status !== status) return false;
    return matchesDateFilter(order.created_at, dateFilter, now);
  });
}

function orderUnits(order) {
  return (Array.isArray(order?.items) ? order.items : []).reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );
}

/**
 * Dashboard figures. Cancelled orders are history, never revenue, buyers or
 * units; they are still counted in the status summary.
 */
export function dashboardSnapshot(orders, products, now = new Date()) {
  const orderList = Array.isArray(orders) ? orders : [];
  const productList = Array.isArray(products) ? products : [];
  const sales = orderList.filter(countsAsSale);
  const { startOfDay: today, startOfWeek: week, startOfMonth: month } = periodStarts(now);

  const within = (order, start) => {
    const created = toDate(order.created_at);
    return created ? created >= start : false;
  };
  const revenue = (predicate) =>
    sales.filter(predicate).reduce((sum, order) => sum + Number(order.total_amount || 0), 0);

  const activeProducts = productList.filter((product) => !product.archived_at);
  const buyers = new Set(
    sales.map((order) => (order.customer_email || order.customer_name || '').trim().toLowerCase()).filter(Boolean)
  );

  const metrics = {
    revenueToday: revenue((order) => within(order, today)),
    revenueWeek: revenue((order) => within(order, week)),
    revenueMonth: revenue((order) => within(order, month)),
    revenueAll: revenue(() => true),
    unitsSold: sales.reduce((sum, order) => sum + orderUnits(order), 0),
    pending: orderList.filter((order) => order.status === 'Pending').length,
    processing: orderList.filter((order) => order.status === 'Processing').length,
    completed: orderList.filter((order) => order.status === 'Completed').length,
    cancelled: orderList.filter((order) => order.status === 'Cancelled').length,
    buyers: buyers.size,
    salesCount: sales.length
  };

  const catalogue = {
    total: productList.length,
    active: activeProducts.length,
    archived: productList.length - activeProducts.length,
    outOfStock: activeProducts.filter((product) => Number(product.stock) === 0).length,
    totalUnits: activeProducts.reduce((sum, product) => sum + Number(product.stock || 0), 0)
  };

  const lowStock = activeProducts
    .filter((product) => Number(product.stock) <= LOW_STOCK)
    .sort((a, b) => Number(a.stock) - Number(b.stock));

  return { metrics, catalogue, sales, lowStock };
}

/** Exactly the rows the Sales CSV export writes. */
export function orderCsvRows(orders) {
  return [
    ['Order', 'Date', 'Status', 'Payment method', 'Customer', 'Email', 'Phone', 'Units', 'Total (PHP)'],
    ...(Array.isArray(orders) ? orders : []).map((order) => {
      const created = toDate(order.created_at);
      return [
        order.order_number || `#${order.id}`,
        created ? created.toISOString() : '',
        order.status || '',
        order.payment_method || '',
        order.customer_name || '',
        order.customer_email || '',
        order.phone || '',
        orderUnits(order),
        Number(order.total_amount || 0).toFixed(2)
      ];
    })
  ];
}

/** Inventory report rows, lowest stock first, including archived products. */
export function inventoryReportRows(products) {
  return (Array.isArray(products) ? products : [])
    .map((product) => ({
      ...product,
      stockStatus: productStockStatus(product.stock),
      retailValue: Number(product.price || 0) * Number(product.stock || 0)
    }))
    .sort((a, b) => Number(a.stock || 0) - Number(b.stock || 0));
}

export function summariseInventory(rows) {
  return (Array.isArray(rows) ? rows : []).reduce(
    (summary, product) => ({
      units: summary.units + Number(product.stock || 0),
      value: summary.value + Number(product.retailValue || 0),
      low: summary.low + (product.stockStatus === 'Low Stock' ? 1 : 0),
      out: summary.out + (product.stockStatus === 'Out of Stock' ? 1 : 0)
    }),
    { units: 0, value: 0, low: 0, out: 0 }
  );
}

/** Customer purchases grouped by email, never by a possibly shared name. */
export function customerPurchaseReportRows(orders) {
  const groups = new Map();
  (Array.isArray(orders) ? orders : []).filter(countsAsSale).forEach((order) => {
    const key = (order.customer_email || '').trim().toLowerCase() || `order-${order.id}`;
    const current = groups.get(key) || {
      name: order.customer_name || '—',
      email: order.customer_email || '—',
      orders: 0,
      units: 0,
      revenue: 0,
      lastOrder: null
    };
    current.orders += 1;
    current.units += orderUnits(order);
    current.revenue += Number(order.total_amount || 0);
    const created = toDate(order.created_at);
    if (created && (!current.lastOrder || created > toDate(current.lastOrder))) {
      current.lastOrder = order.created_at;
    }
    groups.set(key, current);
  });
  return [...groups.values()].sort((a, b) => b.revenue - a.revenue);
}

/** Supplier report: linked products, units on hand and retail value. */
export function supplierReportRows(products, suppliers) {
  const productList = Array.isArray(products) ? products : [];
  return (Array.isArray(suppliers) ? suppliers : []).map((supplier) => {
    const supplied = productList.filter((product) => product.supplier_id === supplier.supplier_id);
    return {
      ...supplier,
      products: supplied.length,
      units: supplied.reduce((sum, product) => sum + Number(product.stock || 0), 0),
      retailValue: supplied.reduce(
        (sum, product) => sum + Number(product.price || 0) * Number(product.stock || 0),
        0
      )
    };
  });
}
