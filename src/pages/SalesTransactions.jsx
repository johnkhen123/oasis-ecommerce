import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import Icon from '../components/icons';
import BrandLogo from '../components/BrandLogo';
import {
  Modal,
  ErrorBanner,
  EmptyState,
  StatusPill,
  PageHeader,
  SegmentedControl,
  SearchField,
  Paginator,
  toolbarClass,
  buttonClass,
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
  formatDateTime,
  paymentStatusLabel,
  paymentToneClass
} from '../lib/format';
import { csvFilename, downloadCsv } from '../lib/csv';
import { filterOrders, orderCsvRows, paginate } from '../lib/admin';

const STATUS_FILTERS = ['All', 'Pending', 'Processing', 'Completed', 'Cancelled'];

const DATE_FILTERS = [
  { id: 'all', label: 'All time' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: '7 days' },
  { id: 'month', label: 'This month' }
];

const ORDER_COLUMNS =
  'id, order_number, customer_name, customer_email, phone, address, payment_method, items, total_amount, status, created_at';
const ORDER_COLUMNS_WITH_CANCELLATION = `${ORDER_COLUMNS}, cancelled_at, cancellation_reason`;
const PAYMENT_COLUMNS = 'payment_status, payment_reference, paid_at';
const ORDER_COLUMNS_FULL = `${ORDER_COLUMNS_WITH_CANCELLATION}, ${PAYMENT_COLUMNS}`;

export default function SalesTransactions() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [rowBusy, setRowBusy] = useState(null);
  const [notice, setNotice] = useState('');
  const [dateFilter, setDateFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [auditAvailable, setAuditAvailable] = useState(true);
  const [paymentAvailable, setPaymentAvailable] = useState(true);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    let { data, error } = await supabase
      .from('orders')
      .select(ORDER_COLUMNS_FULL)
      .order('id', { ascending: false });

    // The GCash payment columns arrive with migration 20261216000100.
    if (error && /payment_status|payment_reference|paid_at|column .* does not exist|schema cache/i.test(error.message)) {
      setPaymentAvailable(false);
      ({ data, error } = await supabase
        .from('orders')
        .select(ORDER_COLUMNS_WITH_CANCELLATION)
        .order('id', { ascending: false }));
    } else if (!error) {
      setPaymentAvailable(true);
    }

    // The cancellation audit columns arrive with migration 20261207000100.
    // Until it is applied, PostgREST rejects the whole column list; retry with
    // the base columns so the orders screen keeps working.
    if (error && /cancelled_at|cancellation_reason|column .* does not exist|schema cache/i.test(error.message)) {
      setAuditAvailable(false);
      ({ data, error } = await supabase
        .from('orders')
        .select(ORDER_COLUMNS)
        .order('id', { ascending: false }));
    } else if (!error) {
      setAuditAvailable(true);
    }

    if (error) {
      console.error('Could not fetch orders:', error.message);
      setLoadError(error.message);
      setOrders([]);
    } else {
      setOrders(data || []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  const changeStatus = async (order, nextStatus) => {
    if (nextStatus === order.status) return;
    setNotice('');

    // Cancellation is not a status edit: public.cancel_order() returns every
    // line to stock exactly once and records who cancelled it and why.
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
        window.alert('Failed to cancel the order: ' + cancellationErrorMessage(error.message));
        return;
      }

      setNotice(
        data?.already_cancelled
          ? `Order ${order.order_number || `#${order.id}`} was already cancelled; stock was not changed again.`
          : `Order ${order.order_number || `#${order.id}`} cancelled — ${data?.units_restored ?? 0} item(s) returned to stock.`
      );
      setSelectedOrder((current) =>
        current && current.id === order.id
          ? { ...current, status: 'Cancelled', cancellation_reason: reason.trim() || null, cancelled_at: new Date().toISOString() }
          : current
      );
      fetchOrders();
      return;
    }

    setRowBusy(order.id);
    const { error } = await supabase.rpc('set_order_status', {
      p_order_id: order.id,
      p_status: nextStatus
    });
    setRowBusy(null);

    if (error) {
      window.alert('Failed to update status: ' + error.message);
      return;
    }

    setOrders((current) =>
      current.map((row) => (row.id === order.id ? { ...row, status: nextStatus } : row))
    );
    setSelectedOrder((current) => (current && current.id === order.id ? { ...current, status: nextStatus } : current));
  };

  const filteredOrders = useMemo(
    () => filterOrders(orders, { search: searchTerm, status: filterStatus, dateFilter }),
    [orders, searchTerm, filterStatus, dateFilter]
  );

  // Filtering and sorting stay on the rows already loaded from the database;
  // the table is paged so a long order history is readable and exportable
  // without rendering every row at once. Every filter handler resets to page 1.
  const { pageRows, page: safePage } = useMemo(
    () => paginate(filteredOrders, page, pageSize),
    [filteredOrders, page, pageSize]
  );

  const exportOrders = () => {
    if (filteredOrders.length === 0) return;
    downloadCsv(csvFilename('oasis-orders', dateFilter), orderCsvRows(filteredOrders));
  };

  const totals = useMemo(() => {
    const valid = orders.filter((order) => order.status !== 'Cancelled');
    return {
      revenue: valid.reduce((sum, order) => sum + Number(order.total_amount || 0), 0),
      count: valid.length,
      cancelled: orders.length - valid.length
    };
  }, [orders]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Commerce"
        title="Sales & Transactions"
        description={`${totals.count} recorded sale${totals.count === 1 ? '' : 's'} · ${formatCurrency(totals.revenue)} revenue${totals.cancelled > 0 ? ` · ${totals.cancelled} cancelled excluded` : ''}`}
        actions={
          <>
            <button
              type="button"
              onClick={exportOrders}
              className={buttonClass.secondary}
              disabled={filteredOrders.length === 0}
            >
              <Icon name="download" className="h-4 w-4" />
              Export CSV
            </button>
            <button type="button" onClick={fetchOrders} className={buttonClass.secondary} disabled={loading}>
              <Icon name="refresh" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </>
        }
      />

      <div className={toolbarClass}>
        <SearchField
          value={searchTerm}
          onChange={(event) => {
            setSearchTerm(event.target.value);
            setPage(1);
          }}
          placeholder="Search customer, email, phone or order number…"
          label="Search orders"
        />
        <div className="flex min-w-0 flex-wrap items-center gap-2 md:justify-end">
          <SegmentedControl
            options={DATE_FILTERS}
            value={dateFilter}
            onChange={(value) => {
              setDateFilter(value);
              setPage(1);
            }}
            ariaLabel="Order date range"
          />
          <SegmentedControl
            options={STATUS_FILTERS.map((status) => ({ id: status, label: status }))}
            value={filterStatus}
            onChange={(value) => {
              setFilterStatus(value);
              setPage(1);
            }}
            ariaLabel="Order status filter"
          />
        </div>
      </div>

      {!auditAvailable && (
        <p className="rounded-xl border border-ochre/20 bg-ochre-soft px-3.5 py-2.5 text-xs leading-relaxed text-ochre">
          Cancellation date and reason columns are not in this database yet. Apply migration
          20261207000100 to record them; cancelling is still handled by the cancellation function.
        </p>
      )}

      {loadError && <ErrorBanner message={`Could not load orders: ${loadError}`} onRetry={fetchOrders} />}

      {notice && (
        <p role="status" className="rounded-xl border border-sage/40 bg-forest-soft px-3.5 py-2.5 text-xs leading-relaxed text-forest">
          {notice}
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>Order</th>
                <th className={thClass}>Customer</th>
                <th className={`${thClass} hidden xl:table-cell`}>Items</th>
                <th className={`${thClass} hidden lg:table-cell`}>Payment</th>
                <th className={thClass}>Total</th>
                <th className={`${thClass} hidden md:table-cell`}>Status</th>
                <th className={`${thClass} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableSkeleton rows={6} columns={7} />
              ) : pageRows.length > 0 ? (
                pageRows.map((order) => {
                  const payment = paymentStatusLabel(order);
                  const itemCount = (Array.isArray(order.items) ? order.items : []).reduce(
                    (sum, item) => sum + Number(item.quantity || 0),
                    0
                  );

                  return (
                    <tr key={order.id} className={trClass}>
                      <td className={`${tdClass} whitespace-nowrap`}>
                        <div className="text-[13px] font-medium text-ink">
                          {order.order_number || `#${order.id}`}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted">{formatDate(order.created_at)}</div>
                      </td>
                      <td className={tdClass}>
                        <div className="max-w-[200px] truncate text-[13px] text-ink">{order.customer_name}</div>
                        <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-muted">
                          {order.customer_email || order.phone || '—'}
                        </div>
                      </td>
                      <td className={`${tdClass} hidden text-xs text-muted xl:table-cell`}>
                        <div>{itemCount} item{itemCount === 1 ? '' : 's'}</div>
                        <div className="max-w-[200px] truncate text-[11px] text-muted/80">
                          {(Array.isArray(order.items) ? order.items : [])
                            .map((item) => `${item.quantity}× ${item.name}${item.size ? ` (${item.size})` : ''}`)
                            .join(', ')}
                        </div>
                      </td>
                      <td className={`${tdClass} hidden lg:table-cell`}>
                        <div className="text-xs font-medium text-ink/80">{order.payment_method || '—'}</div>
                        <span className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${paymentToneClass(payment.tone)}`}>
                          {payment.label}
                        </span>
                      </td>
                      <td className={`${tdClass} whitespace-nowrap font-medium text-ink`}>
                        {formatCurrency(order.total_amount)}
                      </td>
                      <td className={`${tdClass} hidden md:table-cell`}>
                        <select
                          value={order.status || 'Pending'}
                          disabled={rowBusy === order.id}
                          onChange={(event) => changeStatus(order, event.target.value)}
                          className="cursor-pointer whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-medium text-ink outline-none focus:border-sage disabled:opacity-60"
                          aria-label={`Status for ${order.order_number || order.id}`}
                        >
                          <option value="Pending">Pending</option>
                          <option value="Processing">Processing</option>
                          <option value="Completed">Completed</option>
                          <option value="Cancelled">Cancelled</option>
                        </select>
                      </td>
                      <td className={`${tdClass} text-right`}>
                        <button
                          type="button"
                          onClick={() => setSelectedOrder(order)}
                          className={`${buttonClass.subtle} whitespace-nowrap`}
                        >
                          View &amp; receipt
                        </button>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="7" className="p-0">
                    <EmptyState
                      icon="receipt"
                      title={orders.length === 0 ? 'No orders yet' : 'No orders match this filter'}
                      description={
                        orders.length === 0
                          ? 'Orders placed in the Customer Storefront appear here with their payment method and items.'
                          : 'Try a different status or clear the search box.'
                      }
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Paginator
          page={safePage}
          pageSize={pageSize}
          total={filteredOrders.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="orders"
        />
      </div>

      {selectedOrder && (
        <OrderDetailModal
          order={selectedOrder}
          paymentAvailable={paymentAvailable}
          busy={rowBusy === selectedOrder.id}
          onChangeStatus={(nextStatus) => changeStatus(selectedOrder, nextStatus)}
          onClose={() => setSelectedOrder(null)}
        />
      )}
    </div>
  );
}

function OrderDetailModal({ order, paymentAvailable, busy, onChangeStatus, onClose }) {
  const payment = paymentStatusLabel(order);
  const items = Array.isArray(order.items) ? order.items : [];
  const itemCount = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  return (
    <Modal
      title={`Order ${order.order_number || `#${order.id}`}`}
      subtitle={formatDateTime(order.created_at)}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className={buttonClass.secondary} onClick={onClose}>
            Close
          </button>
          <button type="button" className={buttonClass.primary} onClick={() => window.print()}>
            <Icon name="print" className="h-4 w-4" />
            Print receipt
          </button>
        </>
      }
    >
      <div className="print-area space-y-5 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <BrandLogo variant="dark" size={40} className="h-10 w-10 shrink-0" />
            <div>
              <h4 className="font-display text-lg tracking-[0.18em] text-ink">OASIS HOUSE</h4>
              <p className="mt-0.5 text-xs text-muted">Clothing Organization</p>
            </div>
          </div>
          <div className="text-right text-xs text-muted">
            <p className="font-medium text-ink">{order.order_number || `#${order.id}`}</p>
            <p>{formatDateTime(order.created_at)}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Customer</p>
            <p className="mt-1 font-medium text-ink">{order.customer_name}</p>
            <p className="text-xs text-muted">{order.customer_email}</p>
            <p className="text-xs text-muted">{order.phone}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{order.address}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Status</p>
            <div className="mt-1 flex flex-wrap gap-2 sm:justify-end">
              <StatusPill status={order.status} />
              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${paymentToneClass(payment.tone)}`}>
                {order.payment_method || '—'} · {payment.label}
              </span>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-muted/80">
              {paymentAvailable
                ? 'Payment status is recorded when a GCash payment is confirmed.'
                : 'Payment state is derived from the order status; there is no payment gateway.'}
            </p>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-line">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-cream/70 text-[10px] uppercase tracking-[0.12em] text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Item</th>
                <th className="px-3 py-2 font-semibold">Size</th>
                <th className="px-3 py-2 font-semibold">Color</th>
                <th className="px-3 py-2 text-center font-semibold">Qty</th>
                <th className="px-3 py-2 text-right font-semibold">Unit</th>
                <th className="px-3 py-2 text-right font-semibold">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {items.length > 0 ? (
                items.map((item, index) => (
                  <tr key={`${item.name}-${index}`}>
                    <td className="px-3 py-2 font-medium text-ink">{item.name}</td>
                    <td className="px-3 py-2 text-muted">{item.selectedSize || item.size || '—'}</td>
                    <td className="px-3 py-2 text-muted">{item.color || '—'}</td>
                    <td className="px-3 py-2 text-center text-ink/80">{item.quantity}</td>
                    <td className="px-3 py-2 text-right text-muted">{formatCurrency(item.price)}</td>
                    <td className="px-3 py-2 text-right font-medium text-ink">
                      {formatCurrency(Number(item.price || 0) * Number(item.quantity || 0))}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="6" className="px-3 py-4 text-center text-muted">
                    This order has no stored line items.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col items-end gap-1 border-t border-line pt-3">
          <p className="text-xs text-muted">{itemCount} item(s)</p>
          {order.payment_reference && (
            <p className="text-[11px] text-muted">
              GCash reference: <span className="font-mono text-ink">{order.payment_reference}</span>
              {order.paid_at ? ` · ${formatDateTime(order.paid_at)}` : ''}
            </p>
          )}
          <p className="font-display text-2xl leading-none text-ink">{formatCurrency(order.total_amount)}</p>
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted">Total</p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2 rounded-xl border border-line-soft bg-cream/60 px-3 py-2.5">
          <span className="text-xs font-medium text-ink">Change status:</span>
          <select
            value={order.status || 'Pending'}
            disabled={busy}
            onChange={(event) => onChangeStatus(event.target.value)}
            className="rounded-full border border-line bg-white px-2.5 py-1 text-xs text-ink outline-none disabled:opacity-60"
            aria-label="Change order status"
          >
            <option value="Pending">Pending</option>
            <option value="Processing">Processing</option>
            <option value="Completed">Completed</option>
            <option value="Cancelled">Cancelled</option>
          </select>
          <span className="text-[10px] text-muted">
            Cancelling returns every item to stock once and cannot be undone.
          </span>
        </div>

        {order.status === 'Cancelled' && (order.cancelled_at || order.cancellation_reason) && (
          <div className="rounded-xl border border-clay/20 bg-clay-soft px-3 py-2.5 text-[11px] leading-relaxed text-clay">
            Cancelled {order.cancelled_at ? formatDateTime(order.cancelled_at) : ''}
            {order.cancellation_reason ? ` — “${order.cancellation_reason}”` : ''}
          </div>
        )}
      </div>
    </Modal>
  );
}
