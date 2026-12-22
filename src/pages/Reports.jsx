import React, { useState, useEffect } from 'react';
import { supabase } from '../supabaseClient';
import Icon from '../components/icons';
import TrendChart from '../components/admin/TrendChart';
import {
  PageHeader,
  Panel,
  StatCard,
  SegmentedControl,
  EmptyState,
  ErrorBanner,
  buttonClass
} from '../components/ui';
import { formatCurrency, formatDate, formatNumber, toDate } from '../lib/format';
import { csvFilename, downloadCsv } from '../lib/csv';
import {
  customerPurchaseReportRows,
  inventoryReportRows,
  summariseInventory,
  supplierReportRows as buildSupplierReportRows
} from '../lib/admin';

const DATE_FILTERS = [
  { id: 'all', label: 'All-time' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' }
];

const CHART_TYPES = [
  { id: 'line', label: 'Trend' },
  { id: 'bar', label: 'Bars' },
  { id: 'horizontal', label: 'List' }
];

export default function Reports() {
  const [orders, setOrders] = useState([]);
  const [products, setProducts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [dateFilter, setDateFilter] = useState('all'); // 'today', 'week', 'month', 'all'
  const [chartType, setChartType] = useState('line'); // 'line', 'bar', 'horizontal'

  useEffect(() => {
    fetchReportData();
  }, [dateFilter]);

  async function fetchReportData() {
    try {
      setLoading(true);
      setLoadError('');

      // Fetch orders
      const { data: orderData, error: orderErr } = await supabase
        .from('orders')
        .select('id, order_number, created_at, status, payment_method, customer_name, customer_email, total_amount, items')
        .order('created_at', { ascending: false });

      if (orderErr) throw orderErr;

      // Fetch products for inventory turnover & stock analysis
      const { data: prodData, error: prodErr } = await supabase
        .from('products')
        .select(
          'id, name, category, sku, price, stock, size_stocks, status, archived_at, supplier_id'
        );

      if (prodErr) throw prodErr;

      // The supplier report is additive: a failure here does not blank the
      // sales report, it only leaves the supplier table empty.
      const { data: supplierData, error: supplierErr } = await supabase
        .from('suppliers')
        .select('supplier_id, supplier_name, contact_person, email, phone, archived_at')
        .order('supplier_name');

      if (supplierErr) console.warn('Could not load suppliers for the report:', supplierErr.message);

      setOrders(orderData || []);
      setProducts(prodData || []);
      setSuppliers(supplierErr ? [] : supplierData || []);
    } catch (err) {
      console.error('Error fetching report data:', err.message);
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  }

  // Filter orders by date range. Cancelled orders are excluded from every
  // figure below: they are history, not sales.
  const filteredOrders = orders.filter((order) => order.status !== 'Cancelled').filter((order) => {
    if (dateFilter === 'all') return true;

    const orderDate = new Date(order.created_at);
    const now = new Date();

    if (dateFilter === 'today') {
      return orderDate.toDateString() === now.toDateString();
    }
    if (dateFilter === 'week') {
      const oneWeekAgo = new Date();
      oneWeekAgo.setDate(now.getDate() - 7);
      return orderDate >= oneWeekAgo;
    }
    if (dateFilter === 'month') {
      return orderDate.getMonth() === now.getMonth() && orderDate.getFullYear() === now.getFullYear();
    }
    return true;
  });

  // Calculate Metrics
  const totalRevenue = filteredOrders.reduce((sum, ord) => sum + Number(ord.total_amount || 0), 0);

  const totalUnitsSold = filteredOrders.reduce((sum, ord) => {
    if (Array.isArray(ord.items)) {
      return sum + ord.items.reduce((itemSum, i) => itemSum + Number(i.quantity || 0), 0);
    }
    return sum;
  }, 0);

  const totalInventoryStock = products.reduce((sum, p) => sum + Number(p.stock || 0), 0);
  const inventoryTurnover = totalInventoryStock > 0 ? (totalUnitsSold / totalInventoryStock).toFixed(1) : '0.0';

  // Calculate Sales by Date for Graphs
  const salesByDate = {};
  const ordersByDate = {};
  filteredOrders.forEach((ord) => {
    const day = toDate(ord.created_at);
    if (!day) return;
    // The key carries the year, so the same month/day in two years is never
    // merged into one point on the chart.
    const dayKey = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(
      day.getDate()
    ).padStart(2, '0')}`;
    salesByDate[dayKey] = (salesByDate[dayKey] || 0) + Number(ord.total_amount || 0);
    ordersByDate[dayKey] = (ordersByDate[dayKey] || 0) + 1;
  });

  const dayLabel = (key) => {
    const day = toDate(`${key}T00:00:00`);
    return day ? day.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : key;
  };

  const chartEntries = Object.entries(salesByDate)
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 7);
  const chartSeries = [...chartEntries]
    .reverse()
    .map(([key, amount]) => ({
      key,
      label: dayLabel(key),
      total: amount,
      count: ordersByDate[key] || 0
    }));
  const maxSalesValue = chartEntries.length > 0 ? Math.max(...chartEntries.map((entry) => entry[1]), 500) : 500;

  // Calculate Sales by Category
  const categorySales = {};
  filteredOrders.forEach((ord) => {
    if (Array.isArray(ord.items)) {
      ord.items.forEach((item) => {
        const cats = Array.isArray(item.categories) ? item.categories : [item.category || 'General'];
        cats.forEach((cat) => {
          if (!categorySales[cat]) categorySales[cat] = 0;
          categorySales[cat] += Number(item.price || 0) * Number(item.quantity || 0);
        });
      });
    }
  });

  // Calculate Top Selling Items
  const itemSalesCount = {};
  filteredOrders.forEach((ord) => {
    if (Array.isArray(ord.items)) {
      ord.items.forEach((item) => {
        const name = item.name || 'Unknown Item';
        if (!itemSalesCount[name]) {
          itemSalesCount[name] = {
            qty: 0,
            revenue: 0,
            category: Array.isArray(item.categories)
              ? item.categories.join(', ')
              : item.category || 'General'
          };
        }
        itemSalesCount[name].qty += Number(item.quantity || 0);
        itemSalesCount[name].revenue += Number(item.price || 0) * Number(item.quantity || 0);
      });
    }
  });

  const topSellingItems = Object.entries(itemSalesCount).sort((a, b) => b[1].qty - a[1].qty);

  // Inventory report: the current stock position of every product, including
  // archived rows (flagged), so the report reconciles with the catalog.
  const inventoryRows = inventoryReportRows(products);
  const inventorySummary = summariseInventory(inventoryRows);

  // Customer purchases from the same filtered orders, grouped by email so two
  // customers who share a name are never merged.
  const customerPurchaseRows = customerPurchaseReportRows(filteredOrders);
  const supplierReportRows = buildSupplierReportRows(products, suppliers);

  const handleExportReport = () => {
    window.print();
  };

  // A CSV of exactly the rows and figures on screen, so an exported report can
  // be reconciled with the page. No hardcoded or sample values.
  const handleExportCsv = () => {
    if (filteredOrders.length === 0) return;

    downloadCsv(csvFilename('oasis-sales', dateFilter), [
      ['Order', 'Date', 'Status', 'Payment method', 'Customer', 'Email', 'Units', 'Total (PHP)'],
      ...filteredOrders.map((order) => {
        const units = (Array.isArray(order.items) ? order.items : []).reduce(
          (sum, item) => sum + Number(item.quantity || 0),
          0
        );
        return [
          order.order_number || `#${order.id}`,
          toDate(order.created_at)?.toISOString() || '',
          order.status || '',
          order.payment_method || '',
          order.customer_name || '',
          order.customer_email || '',
          units,
          Number(order.total_amount || 0).toFixed(2)
        ];
      })
    ]);
  };

  const exportInventoryCsv = () => {
    downloadCsv(csvFilename('oasis-inventory'), [
      ['Product', 'SKU', 'Category', 'Stock', 'Status', 'Unit price (PHP)', 'Retail value (PHP)', 'Archived'],
      ...inventoryRows.map((product) => [
        product.name || '',
        product.sku || '',
        product.category || '',
        Number(product.stock || 0),
        product.stockStatus,
        Number(product.price || 0).toFixed(2),
        product.retailValue.toFixed(2),
        product.archived_at ? 'Yes' : 'No'
      ])
    ]);
  };

  const exportCustomersCsv = () => {
    downloadCsv(csvFilename('oasis-customers', dateFilter), [
      ['Customer', 'Email', 'Orders', 'Units', 'Revenue (PHP)', 'Last order'],
      ...customerPurchaseRows.map((customer) => [
        customer.name,
        customer.email,
        customer.orders,
        customer.units,
        customer.revenue.toFixed(2),
        toDate(customer.lastOrder)?.toISOString() || ''
      ])
    ]);
  };

  const exportSuppliersCsv = () => {
    downloadCsv(csvFilename('oasis-suppliers'), [
      ['Supplier', 'Contact', 'Email', 'Phone', 'Products', 'Units in stock', 'Retail value (PHP)', 'Archived'],
      ...supplierReportRows.map((supplier) => [
        supplier.supplier_name || '',
        supplier.contact_person || '',
        supplier.email || '',
        supplier.phone || '',
        supplier.products,
        supplier.units,
        supplier.retailValue.toFixed(2),
        supplier.archived_at ? 'Yes' : 'No'
      ])
    ]);
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Insights"
          title="Reports & Analytics"
          description="Live sales insights, inventory turnover and apparel performance."
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-32 animate-pulse rounded-2xl border border-line bg-white" />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-2xl border border-line bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Insights"
        title="Reports & Analytics"
        description="Live sales insights, inventory turnover and apparel performance. Cancelled orders are excluded."
        actions={
          <>
            <SegmentedControl
              options={DATE_FILTERS}
              value={dateFilter}
              onChange={setDateFilter}
              ariaLabel="Reporting period"
            />
            <button type="button" onClick={handleExportCsv} className={buttonClass.secondary} disabled={filteredOrders.length === 0}>
              <Icon name="download" className="h-4 w-4" />
              Export CSV
            </button>
            <button type="button" onClick={handleExportReport} className={buttonClass.primary}>
              <Icon name="print" className="h-4 w-4" />
              Print / PDF
            </button>
          </>
        }
      />

      {loadError && <ErrorBanner message={`Could not load report data: ${loadError}`} onRetry={fetchReportData} />}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <StatCard
          label="Gross sales revenue"
          value={formatCurrency(totalRevenue)}
          hint="Live from Supabase orders"
          icon="receipt"
        />
        <StatCard
          label="Total apparel sold"
          value={`${formatNumber(totalUnitsSold)} units`}
          hint="Total quantity ordered"
          tone="sage"
          icon="tag"
        />
        <StatCard
          label="Inventory turnover"
          value={`${inventoryTurnover}×`}
          hint="Units sold against stock on hand"
          tone="muted"
          icon="chart"
        />
      </div>

      <Panel
        title="Sales trend analytics"
        description="Revenue per day across the last seven selling days in this period."
        action={
          <SegmentedControl
            options={CHART_TYPES}
            value={chartType}
            onChange={setChartType}
            ariaLabel="Chart type"
          />
        }
      >
        {chartEntries.length === 0 ? (
          <EmptyState
            icon="chart"
            title="No sales in this period"
            description="Choose another reporting period, or place an order in the storefront."
          />
        ) : chartType === 'horizontal' ? (
          <div className="space-y-3">
            {chartEntries.map(([day, amount]) => {
              const widthPercent = Math.max(4, (amount / maxSalesValue) * 100);
              const sharePercent = totalRevenue > 0 ? ((amount / totalRevenue) * 100).toFixed(1) : 0;
              return (
                <div key={day} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className="font-medium text-ink">{dayLabel(day)}</span>
                    <span className="text-muted">
                      <span className="font-medium text-ink">{formatCurrency(amount)}</span>
                      <span className="ml-1.5 text-[11px]">{sharePercent}% of revenue</span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-cream-deep/70">
                    <div className="h-full rounded-full bg-forest/80" style={{ width: `${widthPercent}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <TrendChart
            series={chartSeries}
            variant={chartType === 'bar' ? 'bars' : 'area'}
            unitLabel="order"
          />
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Sales by apparel category" description="Share of revenue in the selected period.">
          {Object.keys(categorySales).length > 0 ? (
            <div className="space-y-4">
              {Object.entries(categorySales).map(([cat, amount]) => {
                const percentage = totalRevenue > 0 ? (amount / totalRevenue) * 100 : 0;
                return (
                  <div key={cat} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="font-medium text-ink">{cat}</span>
                      <span className="text-muted">
                        <span className="font-medium text-ink">{formatCurrency(amount)}</span>
                        <span className="ml-1.5 text-[11px]">{percentage.toFixed(0)}%</span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-cream-deep/70">
                      <div className="h-full rounded-full bg-sage" style={{ width: `${percentage}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted">No category sales recorded for this period.</p>
          )}
        </Panel>

        <Panel title="Top-selling clothing items" description="Ranked by units sold in this period.">
          {topSellingItems.length > 0 ? (
            <ol className="divide-y divide-line-soft">
              {topSellingItems.map(([name, data], index) => (
                <li key={name} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line bg-cream/60 font-display text-xs text-forest">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-ink">{name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">Category: {data.category}</p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-[13px] font-medium text-ink">{formatCurrency(data.revenue)}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{data.qty} pcs sold</p>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="py-8 text-center text-sm text-muted">No items sold yet.</p>
          )}
        </Panel>
      </div>

      <Panel
        title="Inventory report"
        description="Current stock position for every product, including archived rows."
        action={
          <button
            type="button"
            onClick={exportInventoryCsv}
            className={buttonClass.secondary}
            disabled={inventoryRows.length === 0}
          >
            <Icon name="download" className="h-4 w-4" />
            Export CSV
          </button>
        }
      >
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Products', formatNumber(inventoryRows.length)],
            ['Units on hand', formatNumber(inventorySummary.units)],
            ['Low stock', formatNumber(inventorySummary.low)],
            ['Out of stock', formatNumber(inventorySummary.out)]
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-line bg-cream/40 px-3 py-2">
              <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-muted">{label}</p>
              <p className="mt-1 text-sm font-medium text-ink">{value}</p>
            </div>
          ))}
        </div>

        {inventoryRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No products recorded yet.</p>
        ) : (
          <div className="max-h-96 overflow-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-cream/90 text-[10px] uppercase tracking-[0.12em] text-muted backdrop-blur">
                <tr>
                  <th className="px-3 py-2 font-semibold">Product</th>
                  <th className="px-3 py-2 font-semibold">SKU</th>
                  <th className="hidden px-3 py-2 font-semibold sm:table-cell">Category</th>
                  <th className="px-3 py-2 text-right font-semibold">Stock</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Retail value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {inventoryRows.map((product) => (
                  <tr key={product.id}>
                    <td className="px-3 py-2">
                      <p className="font-medium text-ink">{product.name}</p>
                      {product.archived_at && <p className="text-[10px] text-muted">Archived</p>}
                    </td>
                    <td className="px-3 py-2 text-muted">{product.sku || '—'}</td>
                    <td className="hidden px-3 py-2 text-muted sm:table-cell">{product.category || '—'}</td>
                    <td className="px-3 py-2 text-right font-medium text-ink">{formatNumber(product.stock)}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          product.stockStatus === 'Out of Stock'
                            ? 'border-clay/20 bg-clay-soft text-clay'
                            : product.stockStatus === 'Low Stock'
                              ? 'border-ochre/20 bg-ochre-soft text-ochre'
                              : 'border-sage/40 bg-forest-soft text-forest'
                        }`}
                      >
                        {product.stockStatus}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right text-ink">{formatCurrency(product.retailValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="Customer purchase report"
        description="Orders grouped by the email used at checkout, for the selected period."
        action={
          <button
            type="button"
            onClick={exportCustomersCsv}
            className={buttonClass.secondary}
            disabled={customerPurchaseRows.length === 0}
          >
            <Icon name="download" className="h-4 w-4" />
            Export CSV
          </button>
        }
      >
        {customerPurchaseRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No purchases in this period.</p>
        ) : (
          <div className="max-h-96 overflow-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-cream/90 text-[10px] uppercase tracking-[0.12em] text-muted backdrop-blur">
                <tr>
                  <th className="px-3 py-2 font-semibold">Customer</th>
                  <th className="hidden px-3 py-2 font-semibold sm:table-cell">Email</th>
                  <th className="px-3 py-2 text-right font-semibold">Orders</th>
                  <th className="px-3 py-2 text-right font-semibold">Units</th>
                  <th className="px-3 py-2 text-right font-semibold">Revenue</th>
                  <th className="hidden px-3 py-2 font-semibold md:table-cell">Last order</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {customerPurchaseRows.map((customer) => (
                  <tr key={customer.email}>
                    <td className="px-3 py-2 font-medium text-ink">{customer.name}</td>
                    <td className="hidden px-3 py-2 text-muted sm:table-cell">{customer.email}</td>
                    <td className="px-3 py-2 text-right text-ink">{customer.orders}</td>
                    <td className="px-3 py-2 text-right text-ink">{customer.units}</td>
                    <td className="px-3 py-2 text-right font-medium text-ink">{formatCurrency(customer.revenue)}</td>
                    <td className="hidden px-3 py-2 text-muted md:table-cell">{formatDate(customer.lastOrder)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel
        title="Supplier report"
        description="Each supplier with the products, stock and retail value linked to it."
        action={
          <button
            type="button"
            onClick={exportSuppliersCsv}
            className={buttonClass.secondary}
            disabled={supplierReportRows.length === 0}
          >
            <Icon name="download" className="h-4 w-4" />
            Export CSV
          </button>
        }
      >
        {supplierReportRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No suppliers recorded yet.</p>
        ) : (
          <div className="max-h-96 overflow-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-cream/90 text-[10px] uppercase tracking-[0.12em] text-muted backdrop-blur">
                <tr>
                  <th className="px-3 py-2 font-semibold">Supplier</th>
                  <th className="hidden px-3 py-2 font-semibold sm:table-cell">Contact</th>
                  <th className="px-3 py-2 text-right font-semibold">Products</th>
                  <th className="px-3 py-2 text-right font-semibold">Units</th>
                  <th className="px-3 py-2 text-right font-semibold">Retail value</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {supplierReportRows.map((supplier) => (
                  <tr key={supplier.supplier_id}>
                    <td className="px-3 py-2 font-medium text-ink">{supplier.supplier_name}</td>
                    <td className="hidden px-3 py-2 text-muted sm:table-cell">
                      {supplier.contact_person || supplier.email || '—'}
                    </td>
                    <td className="px-3 py-2 text-right text-ink">{supplier.products}</td>
                    <td className="px-3 py-2 text-right text-ink">{formatNumber(supplier.units)}</td>
                    <td className="px-3 py-2 text-right font-medium text-ink">
                      {formatCurrency(supplier.retailValue)}
                    </td>
                    <td className="px-3 py-2 text-muted">{supplier.archived_at ? 'Archived' : 'Active'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
