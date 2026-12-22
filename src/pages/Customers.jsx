import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import Icon from '../components/icons';
import {
  Modal,
  StatCard,
  ErrorBanner,
  EmptyState,
  PageHeader,
  SegmentedControl,
  SearchField,
  Paginator,
  toolbarClass,
  buttonClass,
  microButton,
  tableClass,
  tableWrapClass,
  theadClass,
  thClass,
  tdClass,
  trClass,
  TableSkeleton
} from '../components/ui';
import { countsAsSale, formatCurrency, formatDate, formatDateTime } from '../lib/format';

const FILTERS = ['All', 'Registered', 'Guest', 'VIP'];

export default function Customers() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('All');
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const fetchCustomers = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    const [{ data: profiles, error: profileError }, { data: orders, error: orderError }] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, email, full_name, phone, address, role, created_at')
        .eq('role', 'customer')
        .order('created_at', { ascending: false }),
      supabase
        .from('orders')
        .select(
          'id, order_number, customer_id, customer_name, customer_email, phone, address, total_amount, status, items, created_at'
        )
        .order('created_at', { ascending: false })
    ]);

    if (profileError || orderError) {
      const message = profileError?.message || orderError?.message;
      console.error('Could not load customers:', message);
      setLoadError(message);
      setRecords([]);
      setLoading(false);
      return;
    }

    const orderRows = orders || [];
    const registeredEmails = new Set(
      (profiles || []).map((profile) => (profile.email || '').toLowerCase()).filter(Boolean)
    );

    const registered = (profiles || []).map((profile) => {
      const email = (profile.email || '').toLowerCase();
      const mine = orderRows.filter(
        (order) =>
          order.customer_id === profile.id ||
          (order.customer_id === null && email && (order.customer_email || '').toLowerCase() === email)
      );

      return summarise({
        key: `profile-${profile.id}`,
        type: 'registered',
        name: profile.full_name || profile.email || 'Customer',
        email: profile.email || '—',
        phone: profile.phone || latestPhone(mine),
        address: profile.address || latestAddress(mine),
        joinedAt: profile.created_at,
        orders: mine
      });
    });

    // Guests checked out without an account. They are grouped by the email used
    // at checkout, which is the only key the order row carries. Orders whose
    // email belongs to a registered account are already counted there.
    const guestGroups = new Map();
    orderRows
      .filter((order) => order.customer_id === null)
      .forEach((order) => {
        const email = (order.customer_email || '').trim().toLowerCase();
        if (!email || registeredEmails.has(email)) return;
        if (!guestGroups.has(email)) guestGroups.set(email, []);
        guestGroups.get(email).push(order);
      });

    const guests = [...guestGroups.entries()].map(([email, mine]) =>
      summarise({
        key: `guest-${email}`,
        type: 'guest',
        name: latestName(mine) || email,
        email,
        phone: latestPhone(mine),
        address: latestAddress(mine),
        joinedAt: null,
        orders: mine
      })
    );

    setRecords([...registered, ...guests].sort((a, b) => b.spent - a.spent));
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  const stats = useMemo(() => {
    const validOrders = records.flatMap((record) => record.orders).filter(countsAsSale);
    const revenue = validOrders.reduce((sum, order) => sum + Number(order.total_amount || 0), 0);
    return {
      registered: records.filter((record) => record.type === 'registered').length,
      guests: records.filter((record) => record.type === 'guest').length,
      revenue,
      average: validOrders.length > 0 ? revenue / validOrders.length : 0,
      vip: records.filter((record) => record.spent >= 5000).length
    };
  }, [records]);

  const filtered = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return records.filter((record) => {
      if (filterType === 'Registered' && record.type !== 'registered') return false;
      if (filterType === 'Guest' && record.type !== 'guest') return false;
      if (filterType === 'VIP' && record.spent < 5000) return false;
      if (term === '') return true;
      return [record.name, record.email, record.phone]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });
  }, [records, searchTerm, filterType]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const pageRecords = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Commerce"
        title="Customers"
        description="Registered accounts and guest checkouts, with real purchase history."
        actions={
          <button type="button" onClick={fetchCustomers} className={buttonClass.secondary} disabled={loading}>
            <Icon name="refresh" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Registered customers"
          value={stats.registered}
          hint="Accounts with the customer role"
          icon="users"
        />
        <StatCard
          label="Guest buyers"
          value={stats.guests}
          hint="Checked out without an account"
          tone="sage"
          icon="bag"
        />
        <StatCard
          label="Lifetime revenue"
          value={formatCurrency(stats.revenue)}
          hint="Cancelled orders excluded"
          icon="receipt"
        />
        <StatCard
          label="Average order"
          value={formatCurrency(stats.average)}
          hint={`${stats.vip} VIP customer${stats.vip === 1 ? '' : 's'} (₱5,000+)`}
          tone="muted"
          icon="chart"
        />
      </div>

      <div className={toolbarClass}>
        <SearchField
          value={searchTerm}
          onChange={(event) => {
            setSearchTerm(event.target.value);
            setPage(1);
          }}
          placeholder="Search name, email or phone…"
          label="Search customers"
        />
        <SegmentedControl
          options={FILTERS.map((filter) => ({ id: filter, label: filter }))}
          value={filterType}
          onChange={(value) => {
            setFilterType(value);
            setPage(1);
          }}
          ariaLabel="Customer type filter"
        />
      </div>

      {loadError && <ErrorBanner message={`Could not load customers: ${loadError}`} onRetry={fetchCustomers} />}

      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>Customer</th>
                <th className={`${thClass} hidden sm:table-cell`}>Type</th>
                <th className={`${thClass} hidden xl:table-cell`}>Contact</th>
                <th className={`${thClass} hidden lg:table-cell`}>Orders</th>
                <th className={thClass}>Total spent</th>
                <th className={`${thClass} hidden lg:table-cell`}>Last order</th>
                <th className={`${thClass} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableSkeleton rows={6} columns={7} />
              ) : pageRecords.length > 0 ? (
                pageRecords.map((record) => (
                  <tr key={record.key} className={trClass}>
                    <td className={tdClass}>
                      <div className="max-w-[200px] truncate text-[13px] font-medium text-ink">{record.name}</div>
                      <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-muted">{record.email}</div>
                    </td>
                    <td className={`${tdClass} hidden sm:table-cell`}>
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                          record.type === 'registered'
                            ? 'border-sage/40 bg-forest-soft text-forest'
                            : 'border-line bg-cream/70 text-muted'
                        }`}
                      >
                        {record.type === 'registered' ? 'Registered' : 'Guest'}
                      </span>
                    </td>
                    <td className={`${tdClass} hidden max-w-[190px] text-xs text-muted xl:table-cell`}>
                      <div className="truncate">{record.phone}</div>
                      <div className="max-w-[200px] truncate text-[11px] text-muted/80">{record.address}</div>
                    </td>
                    <td className={`${tdClass} hidden text-[13px] text-ink/80 lg:table-cell`}>{record.orderCount}</td>
                    <td className={tdClass}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="whitespace-nowrap text-[13px] font-medium text-ink">{formatCurrency(record.spent)}</span>
                        {record.spent >= 5000 && (
                          <span className="rounded-full border border-ochre/20 bg-ochre-soft px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-ochre">
                            VIP
                          </span>
                        )}
                      </div>
                    </td>
                    <td className={`${tdClass} hidden text-xs text-muted lg:table-cell`}>{formatDate(record.lastOrder)}</td>
                    <td className={`${tdClass} text-right`}>
                      <button
                        type="button"
                        onClick={() => setSelectedCustomer(record)}
                        className={microButton.neutral}
                      >
                        View profile
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan="7" className="p-0">
                    <EmptyState
                      icon="users"
                      title={records.length === 0 ? 'No customers yet' : 'No customers match this view'}
                      description={
                        records.length === 0
                          ? 'Customers appear here after they sign up in the storefront or place a guest order.'
                          : 'Try another filter or clear the search box.'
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
          total={filtered.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="customers"
        />
      </div>

      {selectedCustomer && (
        <CustomerDetail customer={selectedCustomer} onClose={() => setSelectedCustomer(null)} />
      )}
    </div>
  );
}

function latestOrder(orders) {
  return [...orders].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
}

function latestPhone(orders) {
  return latestOrder(orders)?.phone || '—';
}

function latestAddress(orders) {
  return latestOrder(orders)?.address || '—';
}

function latestName(orders) {
  return latestOrder(orders)?.customer_name || '';
}

function summarise({ key, type, name, email, phone, address, joinedAt, orders }) {
  const sorted = [...orders].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const valid = sorted.filter(countsAsSale);
  return {
    key,
    type,
    name,
    email,
    phone: phone || '—',
    address: address || '—',
    joinedAt,
    orders: sorted,
    orderCount: sorted.length,
    // The spend and the average count only orders that count as a sale, so a
    // cancelled order never lowers the average order value.
    salesCount: valid.length,
    spent: valid.reduce((sum, order) => sum + Number(order.total_amount || 0), 0),
    lastOrder: sorted[0]?.created_at || null
  };
}

function CustomerDetail({ customer, onClose }) {
  return (
    <Modal
      title={customer.name}
      subtitle={customer.type === 'registered' ? 'Registered customer' : 'Guest customer (no account)'}
      onClose={onClose}
      size="lg"
      footer={
        <button type="button" className={buttonClass.secondary} onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1 text-sm">
          <Row label="Email" value={customer.email} />
          <Row label="Phone" value={customer.phone} />
          <Row label="Address" value={customer.address} />
          <Row label="Customer since" value={customer.joinedAt ? formatDate(customer.joinedAt) : 'Guest checkout'} />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <MiniStat label="Orders" value={customer.orderCount} />
          <MiniStat label="Total spent" value={formatCurrency(customer.spent)} />
          <MiniStat label="Last order" value={customer.lastOrder ? formatDate(customer.lastOrder) : '—'} />
          <MiniStat
            label="Average"
            value={formatCurrency(customer.salesCount > 0 ? customer.spent / customer.salesCount : 0)}
          />
        </div>
      </div>

              <div className="mt-5">
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
          Purchase history ({customer.orders.length})
        </p>

        {customer.orders.length === 0 ? (
          <p className="rounded-xl border border-line-soft bg-cream/60 px-3 py-3 text-xs text-muted">This customer has not ordered yet.</p>
        ) : (
          <ul className="space-y-2">
            {customer.orders.map((order) => (
              <li key={order.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-ink">
                      {order.order_number || `#${order.id}`}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">{formatDateTime(order.created_at)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        order.status === 'Cancelled'
                          ? 'bg-clay-soft text-clay'
                          : order.status === 'Completed'
                            ? 'bg-forest-soft text-forest'
                            : 'bg-ochre-soft text-ochre'
                      }`}
                    >
                      {order.status || 'Pending'}
                    </span>
                    <span className="text-sm font-medium text-ink">{formatCurrency(order.total_amount)}</span>
                  </div>
                </div>

                <div className="mt-1.5 space-y-0.5 text-[11px] text-muted">
                  {(Array.isArray(order.items) ? order.items : []).map((item, index) => (
                    <div key={`${order.id}-${index}`} className="flex justify-between gap-3">
                      <span className="truncate">
                        {item.quantity}× {item.name}
                        {item.size ? ` (${item.size})` : ''}
                        {item.color ? ` · ${item.color}` : ''}
                      </span>
                      <span className="shrink-0">
                        {formatCurrency(Number(item.price || 0) * Number(item.quantity || 0))}
                      </span>
                    </div>
                  ))}
                  {(!Array.isArray(order.items) || order.items.length === 0) && <span>No line items stored.</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line-soft py-1.5 last:border-0">
      <span className="text-xs text-muted">{label}</span>
      <span className="max-w-[65%] break-words text-right font-medium text-ink">{value}</span>
    </div>
  );
}

function MiniStat({ label, value }) {
  return (
    <div className="rounded-xl border border-line bg-cream/50 px-3 py-2">
      <p className="text-[9px] font-semibold uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="mt-1 text-sm font-medium text-ink">{value}</p>
    </div>
  );
}
