import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import Icon from '../components/icons';
import NotifySupplierButton from '../components/admin/NotifySupplierButton';
import {
  Modal,
  ErrorBanner,
  EmptyState,
  StatusPill,
  PageHeader,
  Panel,
  SegmentedControl,
  SearchField,
  Paginator,
  toolbarClass,
  buttonClass,
  inputClass,
  labelClass,
  tableClass,
  tableWrapClass,
  theadClass,
  thClass,
  tdClass,
  trClass,
  TableSkeleton
} from '../components/ui';
import {
  LOW_STOCK,
  formatDateTime,
  formatNumber,
  productSizeList,
  productStockStatus,
  sizeStock
} from '../lib/format';
import { canNotifySupplier } from '../lib/supplierNotify';

const STOCK_FILTERS = ['All', 'In Stock', 'Low Stock', 'Out of Stock'];

const REASON_LABELS = {
  restock: 'Restock',
  sale: 'Sale',
  adjustment: 'Adjustment',
  return: 'Return',
  initial: 'Initial stock'
};

export default function Inventory() {
  const [products, setProducts] = useState([]);
  const [productNames, setProductNames] = useState({});
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStock, setFilterStock] = useState('All');
  const [adjustTarget, setAdjustTarget] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [orgName, setOrgName] = useState('Oasis House');
  const [notifyNotice, setNotifyNotice] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const fetchInventory = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    const [inventoryResult, nameResult, movementResult, supplierResult, orgResult] = await Promise.all([
      supabase.from('products').select('*').is('archived_at', null).order('stock', { ascending: true }),
      supabase.from('products').select('id, name'),
      supabase
        .from('inventory_movements')
        .select('id, product_id, size, delta, reason, note, created_at')
        .order('created_at', { ascending: false })
        .limit(50),
      supabase.from('suppliers').select('supplier_id, supplier_name, email').order('supplier_name'),
      supabase.from('organizations').select('name').limit(1).maybeSingle()
    ]);

    if (inventoryResult.error) {
      console.error('Could not load inventory:', inventoryResult.error.message);
      setLoadError(inventoryResult.error.message);
      setProducts([]);
    } else {
      setProducts(inventoryResult.data || []);
    }

    if (!nameResult.error) {
      setProductNames(
        Object.fromEntries((nameResult.data || []).map((row) => [row.id, row.name]))
      );
    }

    if (!movementResult.error) setMovements(movementResult.data || []);

    // Supplier details feed the Notify Supplier action. A failed read never
    // hides the stock table; the action simply does not appear.
    if (supplierResult?.error) {
      console.warn('Could not load suppliers:', supplierResult.error.message);
      setSuppliers([]);
    } else {
      setSuppliers(supplierResult?.data || []);
    }

    if (!orgResult?.error && orgResult?.data?.name) setOrgName(orgResult.data.name);

    setLoading(false);
  }, []);

  useEffect(() => {
    fetchInventory();
  }, [fetchInventory]);

  const filteredProducts = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return products.filter((item) => {
      const matchesSearch =
        term === '' ||
        [item.name, item.category, item.sku]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(term));

      const stock = Number(item.stock) || 0;
      if (filterStock === 'In Stock') return matchesSearch && stock > LOW_STOCK;
      if (filterStock === 'Low Stock') return matchesSearch && stock > 0 && stock <= LOW_STOCK;
      if (filterStock === 'Out of Stock') return matchesSearch && stock === 0;
      return matchesSearch;
    });
  }, [products, searchTerm, filterStock]);

  const pageCount = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const pageProducts = filteredProducts.slice((safePage - 1) * pageSize, safePage * pageSize);

  const summary = useMemo(() => {
    const totalUnits = products.reduce((sum, product) => sum + Number(product.stock || 0), 0);
    const low = products.filter((p) => Number(p.stock) > 0 && Number(p.stock) <= LOW_STOCK).length;
    const out = products.filter((p) => Number(p.stock) === 0).length;
    return { totalUnits, low, out };
  }, [products]);

  const supplierById = useMemo(() => {
    const map = new Map();
    suppliers.forEach((supplier) => map.set(supplier.supplier_id, supplier));
    return map;
  }, [suppliers]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Merchandising"
        title="Inventory"
        description={`${formatNumber(summary.totalUnits)} units across ${products.length} products · ${summary.low} low · ${summary.out} out of stock`}
        actions={
          <button type="button" onClick={fetchInventory} className={buttonClass.secondary} disabled={loading}>
            <Icon name="refresh" className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        }
      />

      <div className={toolbarClass}>
        <SearchField
          value={searchTerm}
          onChange={(event) => {
            setSearchTerm(event.target.value);
            setPage(1);
          }}
          placeholder="Search product, category or SKU…"
          label="Search inventory"
        />
        <SegmentedControl
          options={STOCK_FILTERS.map((status) => ({ id: status, label: status }))}
          value={filterStock}
          onChange={(value) => {
            setFilterStock(value);
            setPage(1);
          }}
          ariaLabel="Stock status filter"
        />
      </div>

      {loadError && <ErrorBanner message={`Could not load inventory: ${loadError}`} onRetry={fetchInventory} />}

      {notifyNotice && (
        <p role="status" className="rounded-2xl border border-sage/40 bg-forest-soft px-4 py-3 text-xs leading-relaxed text-forest">
          {notifyNotice}
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>Product</th>
                <th className={`${thClass} hidden lg:table-cell`}>Category</th>
                <th className={thClass}>Stock</th>
                <th className={`${thClass} hidden xl:table-cell`}>Per size</th>
                <th className={`${thClass} hidden sm:table-cell`}>Status</th>
                <th className={`${thClass} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableSkeleton rows={6} columns={6} />
              ) : pageProducts.length > 0 ? (
                pageProducts.map((product) => {
                  const perSize = Object.entries(product.size_stocks || {});
                  const status = productStockStatus(product.stock);
                  return (
                    <tr key={product.id} className={trClass}>
                      <td className={`${tdClass} max-w-[240px]`}>
                        <div className="max-w-[240px] truncate text-[13px] font-medium text-ink">{product.name}</div>
                        <div className="mt-0.5 text-[11px] text-muted">
                          {product.sku || `SKU-${String(product.id).padStart(4, '0')}`}
                        </div>
                      </td>
                      <td className={`${tdClass} hidden text-xs text-muted lg:table-cell`}>{product.category || '—'}</td>
                      <td className={`${tdClass} whitespace-nowrap text-[13px] font-medium text-ink`}>{product.stock} pcs</td>
                      <td className={`${tdClass} hidden xl:table-cell`}>
                        {perSize.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {perSize.map(([size, quantity]) => {
                              const low = Number(quantity) <= LOW_STOCK;
                              return (
                                <span
                                  key={size}
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                    Number(quantity) === 0
                                      ? 'border-clay/20 bg-clay-soft text-clay'
                                      : low
                                        ? 'border-ochre/20 bg-ochre-soft text-ochre'
                                        : 'border-line bg-cream/70 text-muted'
                                  }`}
                                >
                                  {size}: {Number(quantity)}
                                </span>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-xs text-muted">{productSizeList(product).join(', ')}</span>
                        )}
                      </td>
                      <td className={`${tdClass} hidden sm:table-cell`}>
                        <StatusPill status={status} kind="stock" />
                      </td>
                      <td className={`${tdClass} text-right`}>
                        <div className="flex flex-col items-end gap-2.5">
                          <button
                            type="button"
                            onClick={() => setAdjustTarget(product)}
                            className={buttonClass.subtle}
                          >
                            Adjust stock
                          </button>
                          {canNotifySupplier(product) && supplierById.get(product.supplier_id) && (
                            <NotifySupplierButton
                              product={product}
                              supplier={supplierById.get(product.supplier_id)}
                              orgName={orgName}
                              onNotice={setNotifyNotice}
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="6" className="p-0">
                    <EmptyState
                      icon="box"
                      title={products.length === 0 ? 'No active products' : 'No products match this filter'}
                      description={
                        products.length === 0
                          ? 'Products added in the catalog appear here with their per-size stock.'
                          : 'Try another stock filter or clear the search box.'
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
          total={filteredProducts.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="products"
        />
      </div>

      <Panel
        title="Inventory movements"
        description="Every stock change is written to the ledger — the latest 50 are shown."
        action={
          <button type="button" onClick={fetchInventory} className={buttonClass.subtle}>
            Refresh history
          </button>
        }
        bodyClassName="p-0"
      >
        {movements.length === 0 ? (
          <p className="px-5 py-8 text-center text-xs text-muted">No stock movements recorded yet.</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {movements.map((movement) => (
              <li
                key={movement.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium text-ink">
                    {productNames[movement.product_id] || `Product #${movement.product_id}`}
                  </span>
                  {movement.size && <span className="text-muted"> · size {movement.size}</span>}
                  {movement.note && <span className="mt-0.5 block text-[11px] text-muted/80">{movement.note}</span>}
                </div>
                <div className="flex items-center gap-3">
                  <span className="rounded-full border border-line bg-cream/70 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted">
                    {REASON_LABELS[movement.reason] || movement.reason}
                  </span>
                  <span className={`w-12 text-right text-[13px] font-semibold ${movement.delta > 0 ? 'text-forest' : 'text-clay'}`}>
                    {movement.delta > 0 ? '+' : ''}
                    {movement.delta}
                  </span>
                  <span className="hidden w-36 text-right text-[11px] text-muted sm:block">
                    {formatDateTime(movement.created_at)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {adjustTarget && (
        <StockAdjustmentDialog
          product={adjustTarget}
          onClose={() => setAdjustTarget(null)}
          onDone={() => {
            setAdjustTarget(null);
            fetchInventory();
          }}
        />
      )}
    </div>
  );
}

/**
 * Stock in / stock out / adjustment in one dialog. It writes through
 * adjust_stock(), which validates the change, updates the total and the chosen
 * size, and records the ledger row. Negative quantities are sent as a negative
 * delta with reason "adjustment" (or "return" for stock coming back).
 */
function StockAdjustmentDialog({ product, onClose, onDone }) {
  const sizes = useMemo(() => {
    const keys = Object.keys(product.size_stocks || {});
    return keys.length > 0 ? keys : productSizeList(product).filter((size) => size !== 'One Size');
  }, [product]);

  const [direction, setDirection] = useState('in');
  const [size, setSize] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [reason, setReason] = useState('restock');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selectedSizeStock = size ? sizeStock(product, size) : null;

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    const amount = Number(quantity);
    if (!Number.isInteger(amount) || amount <= 0) {
      setError('Enter a whole number greater than zero.');
      return;
    }

    const delta = direction === 'in' ? amount : -amount;

    if (direction === 'out') {
      const available = selectedSizeStock !== null ? selectedSizeStock : Number(product.stock) || 0;
      if (amount > available) {
        setError(`Only ${available} unit(s) available${size ? ` for size ${size}` : ''}.`);
        return;
      }
    }

    setBusy(true);
    const { error: rpcError } = await supabase.rpc('adjust_stock', {
      p_product_id: product.id,
      p_delta: delta,
      p_size: size || null,
      p_reason: direction === 'in' ? reason : reason === 'restock' ? 'adjustment' : reason,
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
      title={`Adjust stock — ${product.name}`}
      subtitle={`Current total: ${product.stock} pcs`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={buttonClass.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="stock-form" className={buttonClass.primary} disabled={busy}>
            {busy ? 'Saving…' : 'Save movement'}
          </button>
        </>
      }
    >
      <form id="stock-form" onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setDirection('in');
              setReason('restock');
            }}
            className={`rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${
              direction === 'in'
                ? 'border-sage bg-forest-soft text-forest'
                : 'border-line bg-white text-muted hover:bg-cream/60'
            }`}
          >
            Stock in
          </button>
          <button
            type="button"
            onClick={() => {
              setDirection('out');
              setReason('adjustment');
            }}
            className={`rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${
              direction === 'out'
                ? 'border-clay/40 bg-clay-soft text-clay'
                : 'border-line bg-white text-muted hover:bg-cream/60'
            }`}
          >
            Stock out
          </button>
        </div>

        <div>
          <label className={labelClass} htmlFor="stock-size">Size</label>
          <select
            id="stock-size"
            value={size}
            onChange={(event) => setSize(event.target.value)}
            className={inputClass}
          >
            <option value="">Whole product (total only)</option>
            {sizes.map((option) => (
              <option key={option} value={option}>
                {option} — {Number(product.size_stocks?.[option]) || 0} pcs
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelClass} htmlFor="stock-quantity">Quantity</label>
            <input
              id="stock-quantity"
              type="number"
              min="1"
              step="1"
              required
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass} htmlFor="stock-reason">Reason</label>
            <select
              id="stock-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className={inputClass}
            >
              {direction === 'in' ? (
                <>
                  <option value="restock">Restock / delivery</option>
                  <option value="return">Customer return</option>
                  <option value="initial">Initial stock</option>
                  <option value="adjustment">Correction</option>
                </>
              ) : (
                <>
                  <option value="adjustment">Correction / damage</option>
                  <option value="sale">Manual sale</option>
                </>
              )}
            </select>
          </div>
        </div>

        <div>
          <label className={labelClass} htmlFor="stock-note">Note</label>
          <input
            id="stock-note"
            type="text"
            maxLength={200}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="e.g. Supplier delivery, damaged item…"
            className={inputClass}
          />
        </div>

        {size && selectedSizeStock !== null && (
          <p className="rounded-xl border border-line bg-cream/70 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
            Size {size} currently has {selectedSizeStock} pcs. The product total is updated with the same change.
          </p>
        )}

        {error && <p className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs text-clay">{error}</p>}
      </form>
    </Modal>
  );
}
