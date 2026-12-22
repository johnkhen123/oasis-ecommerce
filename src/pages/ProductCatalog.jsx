import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import AddEditProductModal from '../components/AddEditProductModal';
import {
  Modal,
  ErrorBanner,
  EmptyState,
  StatusPill,
  PageHeader,
  SegmentedControl,
  SearchField,
  FilterChip,
  Paginator,
  buttonClass,
  microButton,
  selectClass,
  tableClass,
  tableWrapClass,
  theadClass,
  thClass,
  tdClass,
  trClass,
  TableSkeleton
} from '../components/ui';
import {
  formatCurrency,
  formatDate,
  productSizeList,
  productStockStatus,
  splitList
} from '../lib/format';

const CATEGORIES = ['All', 'Women', 'Men', 'Kids', 'Curve', 'Tops', 'Bottoms', 'Outerwear', 'Dresses', 'Beachwear'];

const SORTS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'name', label: 'Name A–Z' },
  { id: 'price-asc', label: 'Price: low to high' },
  { id: 'price-desc', label: 'Price: high to low' },
  { id: 'stock-asc', label: 'Stock: low to high' }
];

export default function ProductCatalog() {
  const [products, setProducts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [orgId, setOrgId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [sortBy, setSortBy] = useState('newest');
  const [showArchived, setShowArchived] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [viewingProduct, setViewingProduct] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    // Only the columns this screen renders (plus the fields the edit form
    // needs). Cost price and other unused columns are not fetched.
    const { data, error } = await supabase
      .from('products')
      .select(
        'id, name, category, size, size_stocks, color, price, cost_price, stock, status, image_url, supplier_id, sku, description, archived_at, created_at'
      )
      .order('id', { ascending: false });

    if (error) {
      console.error('Could not load products:', error.message);
      setLoadError(error.message);
      setProducts([]);
    } else {
      setProducts(data || []);
    }
    setLoading(false);
  }, []);

  // Only active suppliers of the current organization can be linked. The org id
  // comes from public.organizations (the only row), never guessed. products.org_id
  // also needs it on insert because migration 0005's default is not applied yet.
  const fetchOrgAndSuppliers = useCallback(async () => {
    const { data: org, error } = await supabase.from('organizations').select('id').limit(1).maybeSingle();
    if (error) console.warn('Could not read the organization id:', error.message);
    setOrgId(org?.id ?? null);

    let query = supabase
      .from('suppliers')
      .select('supplier_id, supplier_name')
      .is('archived_at', null)
      .order('supplier_name');
    if (org?.id != null) query = query.eq('org_id', org.id);

    const { data, error: supplierError } = await query;
    if (supplierError) console.warn('Could not load suppliers:', supplierError.message);
    else setSuppliers(data || []);
  }, []);

  useEffect(() => {
    fetchProducts();
    fetchOrgAndSuppliers();
  }, [fetchProducts, fetchOrgAndSuppliers]);

  const supplierName = (supplierId) =>
    suppliers.find((supplier) => supplier.supplier_id === supplierId)?.supplier_name || '—';

  const filteredProducts = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    const rows = products.filter((item) => {
      if (showArchived ? !item.archived_at : item.archived_at) return false;
      if (selectedCategory !== 'All' && !splitList(item.category).includes(selectedCategory)) return false;
      if (term === '') return true;

      return [item.name, item.category, item.color, item.sku, item.description, supplierName(item.supplier_id)]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });

    const sorted = [...rows];
    switch (sortBy) {
      case 'name':
        sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        break;
      case 'price-asc':
        sorted.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
        break;
      case 'price-desc':
        sorted.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
        break;
      case 'stock-asc':
        sorted.sort((a, b) => Number(a.stock || 0) - Number(b.stock || 0));
        break;
      default:
        sorted.sort((a, b) => Number(b.id) - Number(a.id));
    }
    return sorted;
  }, [products, searchTerm, selectedCategory, showArchived, sortBy, suppliers]);

  const activeCount = products.filter((product) => !product.archived_at).length;
  const archivedCount = products.length - activeCount;

  const pageCount = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const pageProducts = filteredProducts.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleArchiveToggle = async (product) => {
    const archiving = !product.archived_at;
    const confirmed = window.confirm(
      archiving
        ? `Archive "${product.name}"? It disappears from the storefront but every row and stock value is kept.`
        : `Restore "${product.name}" to the active catalog?`
    );
    if (!confirmed) return;

    setBusyId(product.id);
    const { error } = await supabase
      .from('products')
      .update({ archived_at: archiving ? new Date().toISOString() : null })
      .eq('id', product.id);
    setBusyId(null);

    if (error) {
      window.alert(`Could not ${archiving ? 'archive' : 'restore'} the product: ` + error.message);
      return;
    }
    fetchProducts();
  };

  const handleSaveProduct = async (savedItem) => {
    // The database enforces this too (products_org_sku_uidx); checking first
    // turns a raw unique-violation into a sentence the manager can act on.
    const sku = (savedItem.sku || '').trim().toLowerCase();
    if (sku) {
      const clash = products.find(
        (product) =>
          !product.archived_at &&
          product.id !== editingProduct?.id &&
          (product.sku || '').trim().toLowerCase() === sku
      );
      if (clash) {
        throw new Error(
          `SKU "${savedItem.sku.trim()}" is already used by ${clash.name}. Use a unique SKU or archive that product first.`
        );
      }
    }

    const payload = {
      name: savedItem.name,
      category: savedItem.category,
      size: savedItem.size,
      size_stocks: savedItem.size_stocks,
      color: savedItem.color,
      price: savedItem.price,
      cost_price: savedItem.cost_price ?? null,
      stock: savedItem.stock,
      status: savedItem.status,
      image_url: savedItem.image_url,
      supplier_id: savedItem.supplier_id,
      sku: savedItem.sku,
      description: savedItem.description
    };

    if (!editingProduct && orgId) payload.org_id = orgId;

    const { error } = editingProduct
      ? await supabase.from('products').update(payload).eq('id', editingProduct.id)
      : await supabase.from('products').insert([payload]);

    if (error) throw new Error(error.message);

    setIsModalOpen(false);
    setEditingProduct(null);
    await fetchProducts();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Merchandising"
        title="Product Catalog"
        description={`${activeCount} active, ${archivedCount} archived item${archivedCount === 1 ? '' : 's'}. Per-size stock is preserved exactly as entered.`}
        actions={
          <button
            type="button"
            onClick={() => {
              setEditingProduct(null);
              setIsModalOpen(true);
            }}
            className={buttonClass.primary}
          >
            + Add product
          </button>
        }
      />

      <div className="space-y-3 rounded-2xl border border-line bg-white p-3.5 shadow-card">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <SearchField
            value={searchTerm}
            onChange={(event) => {
              setSearchTerm(event.target.value);
              setPage(1);
            }}
            placeholder="Search name, SKU, category, color or supplier…"
            label="Search products"
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sortBy}
              onChange={(event) => {
                setSortBy(event.target.value);
                setPage(1);
              }}
              className={`${selectClass} w-auto`}
              aria-label="Sort products"
            >
              {SORTS.map((sort) => (
                <option key={sort.id} value={sort.id}>
                  {sort.label}
                </option>
              ))}
            </select>

            <SegmentedControl
              options={[
                { id: 'active', label: `Active (${activeCount})` },
                { id: 'archived', label: `Archived (${archivedCount})` }
              ]}
              value={showArchived ? 'archived' : 'active'}
              onChange={(next) => {
                setShowArchived(next === 'archived');
                setPage(1);
              }}
              ariaLabel="Product status"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-line-soft pt-3">
          {CATEGORIES.map((category) => (
            <FilterChip
              key={category}
              active={selectedCategory === category}
              onClick={() => {
                setSelectedCategory(category);
                setPage(1);
              }}
            >
              {category}
            </FilterChip>
          ))}
        </div>
      </div>

      {loadError && <ErrorBanner message={`Could not load products: ${loadError}`} onRetry={fetchProducts} />}

      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>Product</th>
                <th className={`${thClass} hidden lg:table-cell`}>Category</th>
                <th className={`${thClass} hidden xl:table-cell`}>Supplier</th>
                <th className={`${thClass} hidden xl:table-cell`}>Sizes</th>
                <th className={thClass}>Price</th>
                <th className={`${thClass} hidden sm:table-cell`}>Stock</th>
                <th className={`${thClass} hidden md:table-cell`}>Status</th>
                <th className={`${thClass} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableSkeleton rows={6} columns={8} />
              ) : pageProducts.length > 0 ? (
                pageProducts.map((product) => {
                  const status = productStockStatus(product.stock);
                  return (
                    <tr key={product.id} className={trClass}>
                      <td className={tdClass}>
                        <div className="flex items-center gap-3">
                          {product.image_url ? (
                            <img
                              src={product.image_url}
                              alt={product.name}
                              className="h-10 w-10 shrink-0 rounded-xl border border-line object-cover"
                            />
                          ) : (
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-dashed border-sand text-[9px] uppercase tracking-wide text-muted">
                              No img
                            </div>
                          )}
                          <div className="min-w-0 max-w-[220px]">
                            <div className="truncate text-[13px] font-medium text-ink">{product.name}</div>
                            <div className="mt-0.5 truncate text-[11px] text-muted">
                              {product.sku || `SKU-${String(product.id).padStart(4, '0')}`}
                              <span className="xl:hidden"> · {supplierName(product.supplier_id)}</span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={`${tdClass} hidden text-xs text-muted lg:table-cell`}>{product.category || '—'}</td>
                      <td className={`${tdClass} hidden xl:table-cell`}>
                        <div className="max-w-[150px] truncate text-xs text-muted">{supplierName(product.supplier_id)}</div>
                      </td>
                      <td className={`${tdClass} hidden xl:table-cell`}>
                        <div className="max-w-[150px] truncate text-xs text-muted">{productSizeList(product).join(', ')}</div>
                      </td>
                      <td className={`${tdClass} whitespace-nowrap text-[13px] font-medium text-ink`}>{formatCurrency(product.price)}</td>
                      <td className={`${tdClass} hidden whitespace-nowrap text-[13px] text-ink/80 sm:table-cell`}>{product.stock} pcs</td>
                      <td className={`${tdClass} hidden md:table-cell`}>
                        <StatusPill status={status} kind="stock" />
                      </td>
                      <td className={`${tdClass} text-right`}>
                        <div className="flex flex-col items-end gap-1 sm:flex-row sm:flex-wrap sm:justify-end">
                          <button
                            type="button"
                            onClick={() => setViewingProduct(product)}
                            className={microButton.neutral}
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(product);
                              setIsModalOpen(true);
                            }}
                            className={microButton.accent}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={busyId === product.id}
                            onClick={() => handleArchiveToggle(product)}
                            className={`${product.archived_at ? microButton.positive : microButton.warning} disabled:opacity-50`}
                          >
                            {product.archived_at ? 'Restore' : 'Archive'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="8" className="p-0">
                    <EmptyState
                      icon="tag"
                      title={showArchived ? 'No archived products' : products.length === 0 ? 'No products yet' : 'No products match this view'}
                      description={
                        showArchived
                          ? 'Archived products are kept here and can be restored at any time.'
                          : products.length === 0
                            ? 'Add your first product to start selling in the storefront.'
                            : 'Clear the search box or pick another category.'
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

      <AddEditProductModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingProduct(null);
        }}
        onSave={handleSaveProduct}
        editingProduct={editingProduct}
        suppliers={suppliers}
      />

      {viewingProduct && (
        <Modal
          title={viewingProduct.name}
          subtitle={viewingProduct.sku || `SKU-${String(viewingProduct.id).padStart(4, '0')}`}
          onClose={() => setViewingProduct(null)}
          size="lg"
          footer={
            <>
              <button type="button" className={buttonClass.secondary} onClick={() => setViewingProduct(null)}>
                Close
              </button>
              <button
                type="button"
                className={buttonClass.primary}
                onClick={() => {
                  setEditingProduct(viewingProduct);
                  setViewingProduct(null);
                  setIsModalOpen(true);
                }}
              >
                Edit product
              </button>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div className="overflow-hidden rounded-xl border border-line bg-cream/60">
              {viewingProduct.image_url ? (
                <img src={viewingProduct.image_url} alt={viewingProduct.name} className="h-56 w-full object-cover" />
              ) : (
                <div className="flex h-56 items-center justify-center text-xs text-muted">No image</div>
              )}
            </div>

            <dl className="space-y-2 text-sm">
              <Detail label="Category" value={viewingProduct.category || '—'} />
              <Detail label="Supplier" value={supplierName(viewingProduct.supplier_id)} />
              <Detail label="Price" value={formatCurrency(viewingProduct.price)} />
              <Detail label="Stock" value={`${viewingProduct.stock} pcs`} />
              <Detail label="Status" value={productStockStatus(viewingProduct.stock)} />
              <Detail label="Colors" value={splitList(viewingProduct.color).join(', ') || '—'} />
              <Detail label="Added" value={formatDate(viewingProduct.created_at)} />
              {viewingProduct.archived_at && <Detail label="Archived" value={formatDate(viewingProduct.archived_at)} />}
            </dl>
          </div>

          <div className="mt-5">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Stock per size</p>
            <div className="flex flex-wrap gap-2">
              {Object.keys(viewingProduct.size_stocks || {}).length > 0 ? (
                Object.entries(viewingProduct.size_stocks).map(([size, quantity]) => (
                  <span
                    key={size}
                    className="rounded-full border border-line bg-white px-3 py-1.5 text-xs font-medium text-ink"
                  >
                    {size}: <span className="font-semibold">{Number(quantity)}</span>
                  </span>
                ))
              ) : (
                <span className="text-xs text-muted">No per-size stock recorded.</span>
              )}
            </div>
          </div>

          {viewingProduct.description && (
            <div className="mt-5">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Description</p>
              <p className="whitespace-pre-line text-sm leading-relaxed text-ink/80">{viewingProduct.description}</p>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

function Detail({ label, value }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line-soft py-1.5 last:border-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-right text-sm font-medium text-ink">{value}</dd>
    </div>
  );
}
