import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import Icon from '../components/icons';
import TrendChart from '../components/admin/TrendChart';
import NotifySupplierButton from '../components/admin/NotifySupplierButton';
import {
  Modal,
  StatCard,
  ErrorBanner,
  EmptyState,
  StatusPill,
  PageHeader,
  Panel,
  SegmentedControl,
  buttonClass,
  inputClass,
  labelClass,
  fieldHintClass,
  tableClass,
  tableWrapClass,
  theadClass,
  thClass,
  tdClass,
  trClass,
  TableSkeleton
} from '../components/ui';
import {
  cancellationErrorMessage,
  formatCurrency,
  formatDate,
  formatNumber,
  orderStatusClass,
  productSizeList,
  toDate
} from '../lib/format';
import { dashboardSnapshot } from '../lib/admin';
import { canNotifySupplier } from '../lib/supplierNotify';

const PERIODS = [
  { id: 'daily', label: 'Daily', hint: 'Last 14 days' },
  { id: 'weekly', label: 'Weekly', hint: 'Last 8 weeks' },
  { id: 'monthly', label: 'Monthly', hint: 'Last 6 months' }
];

const CHART_STYLES = [
  { id: 'area', label: 'Area' },
  { id: 'bars', label: 'Bars' }
];

function startOfDay(date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function dayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function bucketKey(date, granularity) {
  if (granularity === 'daily') return dayKey(startOfDay(date));
  if (granularity === 'weekly') {
    const monday = startOfDay(date);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return dayKey(monday);
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Zero-filled sales series so a quiet day is a visible zero instead of a gap.
 * Only orders that count as a sale (never cancelled) are bucketed.
 */
function buildSalesSeries(orders, granularity) {
  const now = new Date();
  const buckets = [];

  if (granularity === 'weekly') {
    const monday = startOfDay(now);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    for (let i = 7; i >= 0; i--) {
      const start = new Date(monday);
      start.setDate(start.getDate() - i * 7);
      buckets.push({
        key: dayKey(start),
        label: start.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }),
        total: 0,
        count: 0
      });
    }
  } else if (granularity === 'monthly') {
    for (let i = 5; i >= 0; i--) {
      const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
      buckets.push({
        key: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`,
        label: start.toLocaleDateString('en-PH', { month: 'short', year: '2-digit' }),
        total: 0,
        count: 0
      });
    }
  } else {
    for (let i = 13; i >= 0; i--) {
      const start = startOfDay(now);
      start.setDate(start.getDate() - i);
      buckets.push({
        key: dayKey(start),
        label: start.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }),
        total: 0,
        count: 0
      });
    }
  }

  const index = new Map(buckets.map((bucket, position) => [bucket.key, position]));

  orders.forEach((order) => {
    const created = toDate(order.created_at);
    if (!created) return;
    const position = index.get(bucketKey(created, granularity));
    if (position === undefined) return;
    buckets[position].total += Number(order.total_amount || 0);
    buckets[position].count += 1;
  });

  return buckets;
}

export default function ClothingDashboard({ setActiveTab }) {
  const [orders, setOrders] = useState([]);
  const [products, setProducts] = useState([]);
  // Counts read straight from the database with a head request: no rows are
  // transferred and no figure is inferred from the loaded pages.
  const [customerCount, setCustomerCount] = useState(null);
  const [supplierCount, setSupplierCount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [granularity, setGranularity] = useState('daily');
  const [chartStyle, setChartStyle] = useState('area');
  const [rowBusy, setRowBusy] = useState(null);
  const [restockTarget, setRestockTarget] = useState(null);
  const [statusNotice, setStatusNotice] = useState('');
  const [suppliers, setSuppliers] = useState([]);
  const [orgName, setOrgName] = useState('Oasis House');
  const [notifyNotice, setNotifyNotice] = useState('');

  const fetchDashboardData = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    try {
      const [
        orderResult,
        productResult,
        customerResult,
        supplierResult,
        supplierListResult,
        orgResult
      ] = await Promise.all([
        supabase
          .from('orders')
          .select('id, order_number, customer_name, customer_email, items, total_amount, status, created_at')
          .order('created_at', { ascending: false }),
        supabase
          .from('products')
          .select('id, name, category, sku, size, size_stocks, stock, price, status, archived_at, image_url, supplier_id')
          .order('stock', { ascending: true }),
        supabase
          .from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('role', 'customer'),
        supabase
          .from('suppliers')
          .select('supplier_id', { count: 'exact', head: true })
          .is('archived_at', null),
        supabase
          .from('suppliers')
          .select('supplier_id, supplier_name, email')
          .order('supplier_name'),
        supabase.from('organizations').select('name').limit(1).maybeSingle()
      ]);

      if (orderResult.error) throw orderResult.error;
      if (productResult.error) throw productResult.error;

      setOrders(orderResult.data || []);
      setProducts(productResult.data || []);

      // A count failure never blanks the whole dashboard; the card shows —.
      if (customerResult.error) {
        console.warn('Could not count customers:', customerResult.error.message);
        setCustomerCount(null);
      } else {
        setCustomerCount(customerResult.count ?? 0);
      }

      if (supplierResult.error) {
        console.warn('Could not count suppliers:', supplierResult.error.message);
        setSupplierCount(null);
      } else {
        setSupplierCount(supplierResult.count ?? 0);
      }

      // The supplier list feeds the Notify Supplier action on low-stock rows.
      if (supplierListResult.error) {
        console.warn('Could not load suppliers:', supplierListResult.error.message);
        setSuppliers([]);
      } else {
        setSuppliers(supplierListResult.data || []);
      }

      if (!orgResult.error && orgResult.data?.name) setOrgName(orgResult.data.name);
    } catch (error) {
      console.error('Could not load dashboard data:', error.message);
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDashboardData();
  }, [fetchDashboardData]);

  const changeOrderStatus = async (order, nextStatus) => {
    if (nextStatus === order.status) return;
    setStatusNotice('');

    if (nextStatus === 'Cancelled') {
      const reason = window.prompt(
        `Cancel order ${order.order_number || `#${order.id}`}?\n\nEvery item is returned to stock exactly once. This cannot be undone.\n\nOptional reason:`,
        ''
      );
      if (reason === null) return;

      setRowBusy(order.id);
      const { data, error } = await supabase.rpc('cancel_order', {
        p_order_id: order.id,
        p_reason: reason.trim() || null
      });
      setRowBusy(null);

      if (error) {
        window.alert('Could not cancel the order: ' + cancellationErrorMessage(error.message));
        return;
      }

      setStatusNotice(
        data?.already_cancelled
          ? `Order ${order.order_number || `#${order.id}`} was already cancelled; stock was not changed again.`
          : `Order ${order.order_number || `#${order.id}`} cancelled — ${data?.units_restored ?? 0} item(s) returned to stock.`
      );
      fetchDashboardData();
      return;
    }

    setRowBusy(order.id);
    const { error } = await supabase.rpc('set_order_status', {
      p_order_id: order.id,
      p_status: nextStatus
    });
    setRowBusy(null);

    if (error) {
      window.alert('Could not update the order status: ' + error.message);
      return;
    }

    setOrders((current) =>
      current.map((row) => (row.id === order.id ? { ...row, status: nextStatus } : row))
    );
  };

  const { metrics, catalogue, sales, lowStock } = useMemo(
    () => dashboardSnapshot(orders, products),
    [orders, products]
  );

  const topProducts = useMemo(() => {
    const tally = new Map();
    sales.forEach((order) => {
      (Array.isArray(order.items) ? order.items : []).forEach((item) => {
        const key = item.name || `Product ${item.id}`;
        const current = tally.get(key) || { name: key, quantity: 0, revenue: 0 };
        current.quantity += Number(item.quantity || 0);
        current.revenue += Number(item.price || 0) * Number(item.quantity || 0);
        tally.set(key, current);
      });
    });
    return [...tally.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5);
  }, [sales]);

  const series = useMemo(() => buildSalesSeries(sales, granularity), [sales, granularity]);
  const seriesTotal = useMemo(() => series.reduce((sum, bucket) => sum + bucket.total, 0), [series]);
  const periodHint = PERIODS.find((p) => p.id === granularity)?.hint.toLowerCase() || '';

  const recentOrders = orders.slice(0, 6);

  const supplierById = useMemo(() => {
    const map = new Map();
    suppliers.forEach((supplier) => map.set(supplier.supplier_id, supplier));
    return map;
  }, [suppliers]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Overview"
        title="Dashboard"
        description="A live reading of sales, orders, stock and customers across the Oasis Clothing organization."
        actions={
          <button
            type="button"
            onClick={fetchDashboardData}
            className={buttonClass.secondary}
            disabled={loading}
          >
            <Icon name="refresh" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      {loadError && <ErrorBanner message={`Could not load the dashboard: ${loadError}`} onRetry={fetchDashboardData} />}

      {statusNotice && (
        <p role="status" className="rounded-xl border border-sage/40 bg-forest-soft px-3.5 py-2.5 text-xs leading-relaxed text-forest">
          {statusNotice}
        </p>
      )}

      {/* Revenue periods — real order totals, never cancelled orders. */}
      <section aria-label="Revenue summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Sales today"
          value={formatCurrency(metrics.revenueToday)}
          hint={`${metrics.salesCount} recorded sales in total`}
          icon="receipt"
        />
        <StatCard
          label="This week"
          value={formatCurrency(metrics.revenueWeek)}
          hint="Monday to today"
          tone="sage"
          icon="chart"
        />
        <StatCard
          label="This month"
          value={formatCurrency(metrics.revenueMonth)}
          hint={formatDate(new Date())}
          icon="tag"
        />
        <StatCard
          label="All-time revenue"
          value={formatCurrency(metrics.revenueAll)}
          hint={metrics.cancelled > 0 ? `${metrics.cancelled} cancelled order(s) excluded` : 'Cancelled orders excluded'}
          tone="muted"
          icon="bag"
        />
      </section>

      <section aria-label="Order and customer summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total orders"
          value={formatNumber(orders.length)}
          hint={`${metrics.pending} pending · ${metrics.processing} processing`}
          icon="receipt"
        />
        <StatCard
          label="Completed orders"
          value={formatNumber(metrics.completed)}
          hint={`${formatNumber(metrics.unitsSold)} units sold in valid orders`}
          tone="sage"
          icon="check"
        />
        <StatCard
          label="Cancelled orders"
          value={formatNumber(metrics.cancelled)}
          hint={
            metrics.cancelled > 0
              ? 'Excluded from every sales total'
              : 'No cancellations recorded'
          }
          tone={metrics.cancelled > 0 ? 'clay' : 'muted'}
          icon="alert"
        />
        <StatCard
          label="Customers"
          value={customerCount === null ? '—' : formatNumber(customerCount)}
          hint={
            customerCount === null
              ? 'Count unavailable'
              : `${formatNumber(metrics.buyers)} unique buyers in valid orders`
          }
          icon="users"
        />
      </section>

      <section aria-label="Catalogue summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard
          label="Active products"
          value={formatNumber(catalogue.active)}
          hint={`${formatNumber(catalogue.total)} total · ${formatNumber(catalogue.archived)} archived`}
          icon="tag"
        />
        <StatCard
          label="Low stock"
          value={`${formatNumber(lowStock.length)} SKUs`}
          hint={lowStock.length > 0 ? 'At or below 5 units' : 'Stock levels are healthy'}
          tone={lowStock.length > 0 ? 'ochre' : 'forest'}
          icon="alert"
        />
        <StatCard
          label="Out of stock"
          value={formatNumber(catalogue.outOfStock)}
          hint={catalogue.outOfStock > 0 ? 'Active products at 0 units' : 'Every active product has stock'}
          tone={catalogue.outOfStock > 0 ? 'clay' : 'muted'}
          icon="box"
        />
        <StatCard
          label="Units in stock"
          value={formatNumber(catalogue.totalUnits)}
          hint="Across active products"
          tone="sage"
          icon="inventoryIn"
        />
        <StatCard
          label="Suppliers"
          value={supplierCount === null ? '—' : formatNumber(supplierCount)}
          hint={supplierCount === null ? 'Count unavailable' : 'Active supplier records'}
          tone="muted"
          icon="truck"
        />
      </section>

      <Panel
        title="Order status summary"
        description="Every order in the Clothing organization, counted by its current status."
        action={
          setActiveTab ? (
            <button type="button" onClick={() => setActiveTab('sales')} className={buttonClass.subtle}>
              View all transactions
            </button>
          ) : null
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ['Pending', metrics.pending, 'Awaiting processing'],
            ['Processing', metrics.processing, 'Being prepared'],
            ['Completed', metrics.completed, 'Fulfilled'],
            ['Cancelled', metrics.cancelled, 'Stock returned']
          ].map(([status, count, hint]) => (
            <div key={status} className="rounded-xl border border-line bg-cream/40 px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">{status}</p>
              <p className="mt-1.5 font-display text-2xl leading-none text-ink">{formatNumber(count)}</p>
              <p className="mt-1 text-[11px] text-muted">{hint}</p>
            </div>
          ))}
        </div>
      </Panel>

      <Panel
        title="Sales trend"
        description={`Revenue grouped by ${granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month'}.`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              options={CHART_STYLES}
              value={chartStyle}
              onChange={setChartStyle}
              ariaLabel="Chart style"
            />
            <SegmentedControl
              options={PERIODS.map(({ id, label }) => ({ id, label }))}
              value={granularity}
              onChange={setGranularity}
              ariaLabel="Sales trend period"
            />
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm text-ink">
            {formatCurrency(seriesTotal)}
            <span className="ml-1.5 text-xs text-muted">across {periodHint}</span>
          </p>
          <p className="text-[11px] text-muted/80">Cancelled orders excluded</p>
        </div>

        {loading ? (
          <div className="h-60 animate-pulse rounded-xl bg-cream/70" />
        ) : sales.length === 0 ? (
          <EmptyState
            icon="chart"
            title="No sales recorded yet"
            description="Place an order from the Customer Storefront and it will appear here immediately."
          />
        ) : (
          <TrendChart
            series={series}
            variant={chartStyle === 'bars' ? 'bars' : 'area'}
            unitLabel="order"
          />
        )}
      </Panel>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <Panel
          title="Recent orders"
          description="Latest 6 · status is editable"
          className="xl:col-span-2"
          bodyClassName="p-0"
        >
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead className={theadClass}>
                <tr>
                  <th className={thClass}>Order</th>
                  <th className={`${thClass} hidden sm:table-cell`}>Customer</th>
                  <th className={thClass}>Total</th>
                  <th className={`${thClass} hidden lg:table-cell`}>Date</th>
                  <th className={`${thClass} text-right`}>Status</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <TableSkeleton rows={4} columns={5} />
                ) : recentOrders.length > 0 ? (
                  recentOrders.map((order) => (
                    <tr key={order.id} className={trClass}>
                      <td className={tdClass}>
                        <div className="font-medium text-ink">{order.order_number || `#${order.id}`}</div>
                        <div className="mt-0.5 line-clamp-1 text-[11px] text-muted">
                          {(Array.isArray(order.items) ? order.items : [])
                            .map((item) => `${item.quantity}× ${item.name}`)
                            .join(', ') || 'No line items'}
                        </div>
                      </td>
                      <td className={`${tdClass} hidden text-[13px] text-ink/80 sm:table-cell`}>
                        {order.customer_name}
                      </td>
                      <td className={`${tdClass} whitespace-nowrap font-medium text-ink`}>
                        {formatCurrency(order.total_amount)}
                      </td>
                      <td className={`${tdClass} hidden whitespace-nowrap text-xs text-muted lg:table-cell`}>
                        {formatDate(order.created_at)}
                      </td>
                      <td className={`${tdClass} text-right`}>
                        <select
                          value={order.status || 'Pending'}
                          disabled={rowBusy === order.id}
                          onChange={(event) => changeOrderStatus(order, event.target.value)}
                          className={`cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-semibold outline-none disabled:opacity-60 ${orderStatusClass(order.status)}`}
                          aria-label={`Status for order ${order.order_number || order.id}`}
                        >
                          <option value="Pending">Pending</option>
                          <option value="Processing">Processing</option>
                          <option value="Completed">Completed</option>
                          <option value="Cancelled">Cancelled</option>
                        </select>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="5" className="p-0">
                      <EmptyState
                        icon="receipt"
                        title="No orders yet"
                        description="Orders placed in the storefront appear here with their totals and status."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel title="Top-selling products" description="By units sold in valid orders.">
          {loading ? (
            <div className="h-40 animate-pulse rounded-xl bg-cream/70" />
          ) : topProducts.length > 0 ? (
            <ol className="space-y-4">
              {topProducts.map((product, index) => (
                <li key={product.name} className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-cream/70 font-display text-sm text-forest">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-ink">{product.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">{formatCurrency(product.revenue)}</p>
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-medium text-ink/80">{product.quantity} pcs</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="py-6 text-center text-xs text-muted">No products sold yet.</p>
          )}
        </Panel>
      </div>

      <Panel
        title="Low stock alerts"
        description="Active products with 5 units or fewer, including sold sizes."
        action={
          lowStock.length > 0 ? (
            <span className="rounded-full border border-clay/20 bg-clay-soft px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-clay">
              {lowStock.length} to restock
            </span>
          ) : null
        }
      >
        {notifyNotice && (
          <p role="status" className="mb-3 rounded-xl border border-sage/40 bg-forest-soft px-3.5 py-2.5 text-xs leading-relaxed text-forest">
            {notifyNotice}
          </p>
        )}

        {loading ? (
          <div className="h-24 animate-pulse rounded-xl bg-cream/70" />
        ) : lowStock.length > 0 ? (
          <ul className="divide-y divide-line-soft">
            {lowStock.slice(0, 8).map((product) => (
              <li key={product.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{product.name}</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {product.stock} pcs total · {product.category || 'Uncategorised'} · Sizes:{' '}
                    {productSizeList(product).join(', ')}
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  {canNotifySupplier(product) && supplierById.get(product.supplier_id) && (
                    <NotifySupplierButton
                      product={product}
                      supplier={supplierById.get(product.supplier_id)}
                      orgName={orgName}
                      onNotice={setNotifyNotice}
                    />
                  )}
                  <div className="flex items-center gap-2">
                    <StatusPill status={Number(product.stock) === 0 ? 'Out of Stock' : 'Low Stock'} kind="stock" />
                    <button type="button" onClick={() => setRestockTarget(product)} className={buttonClass.subtle}>
                      Restock
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 rounded-xl border border-sage/40 bg-forest-soft px-4 py-3 text-xs text-forest">
            <Icon name="check" className="h-4 w-4" />
            All active products are above the low-stock threshold.
          </p>
        )}
      </Panel>

      {restockTarget && (
        <RestockDialog
          product={restockTarget}
          onClose={() => setRestockTarget(null)}
          onDone={() => {
            setRestockTarget(null);
            fetchDashboardData();
          }}
        />
      )}
    </div>
  );
}

/**
 * Restock writes through adjust_stock(), the only RPC allowed to change stock,
 * so the change is validated and recorded in inventory_movements. Picking a
 * size updates that size in size_stocks as well as the total.
 */
function RestockDialog({ product, onClose, onDone }) {
  const sizes = useMemo(() => {
    const map = product.size_stocks;
    if (map && typeof map === 'object') {
      const keys = Object.keys(map);
      if (keys.length > 0) return keys;
    }
    const listed = productSizeList(product);
    return listed[0] === 'One Size' ? [] : listed;
  }, [product]);

  const [size, setSize] = useState('');
  const [quantity, setQuantity] = useState('10');
  const [reason, setReason] = useState('restock');
  const [note, setNote] = useState('Dashboard restock');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    const delta = Number(quantity);
    if (!Number.isInteger(delta) || delta === 0) {
      setError('Enter a non-zero whole number of units.');
      return;
    }

    setBusy(true);
    const { error: rpcError } = await supabase.rpc('adjust_stock', {
      p_product_id: product.id,
      p_delta: delta,
      p_size: size || null,
      p_reason: reason,
      p_note: note.trim() || null
    });
    setBusy(false);

    if (rpcError) {
      setError(rpcError.message);
      return;
    }

    onDone();
  };

  return (
    <Modal
      title={`Restock ${product.name}`}
      subtitle={`Current stock: ${product.stock} pcs`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={buttonClass.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="dashboard-restock" className={buttonClass.primary} disabled={busy}>
            {busy ? 'Saving…' : 'Save stock change'}
          </button>
        </>
      }
    >
      <form id="dashboard-restock" onSubmit={submit} className="space-y-4">
        <div>
          <label className={labelClass} htmlFor="restock-size">Size</label>
          <select
            id="restock-size"
            value={size}
            onChange={(event) => setSize(event.target.value)}
            className={inputClass}
          >
            <option value="">Whole product (total only)</option>
            {sizes.map((option) => (
              <option key={option} value={option}>
                {option} — {Number(product.size_stocks?.[option]) || 0} pcs recorded
              </option>
            ))}
          </select>
          <p className={fieldHintClass}>Choosing a size updates that size and the total together.</p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="restock-qty">Units to add</label>
            <input
              id="restock-qty"
              type="number"
              step="1"
              required
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass} htmlFor="restock-reason">Record as</label>
            <select
              id="restock-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className={inputClass}
            >
              <option value="restock">Restock</option>
              <option value="return">Customer return</option>
              <option value="adjustment">Adjustment</option>
              <option value="initial">Initial stock</option>
            </select>
          </div>
        </div>

        <div>
          <label className={labelClass} htmlFor="restock-note">Note</label>
          <input
            id="restock-note"
            type="text"
            value={note}
            maxLength={200}
            onChange={(event) => setNote(event.target.value)}
            className={inputClass}
            placeholder="e.g. Delivery from Manila Textile"
          />
        </div>

        {error && (
          <p className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs text-clay">{error}</p>
        )}
      </form>
    </Modal>
  );
}
