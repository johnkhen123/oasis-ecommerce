import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import {
  Modal,
  ErrorBanner,
  EmptyState,
  PageHeader,
  SegmentedControl,
  SearchField,
  Paginator,
  toolbarClass,
  buttonClass,
  microButton,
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
import { formatCurrency, formatDate, sizeStock } from '../lib/format';

const EMPTY_FORM = {
  supplier_name: '',
  contact_person: '',
  email: '',
  phone: '',
  address: '',
  notes: ''
};

const supplierCode = (supplierId) => `SUP-${String(supplierId ?? 0).padStart(4, '0')}`;

const PRODUCT_COLUMNS =
  'id, name, sku, category, price, cost_price, image_url, stock, size, size_stocks, supplier_id, archived_at';

export default function Suppliers() {
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [productsError, setProductsError] = useState('');
  const [orgId, setOrgId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState(null);
  const [viewingSupplier, setViewingSupplier] = useState(null);
  const [restockSupplier, setRestockSupplier] = useState(null);
  const [linkSupplier, setLinkSupplier] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [busyId, setBusyId] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const fetchSuppliers = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    const { data, error } = await supabase
      .from('suppliers')
      .select('*')
      .order('supplier_id', { ascending: false });

    if (error) {
      console.error('Could not load suppliers:', error.message);
      setLoadError(error.message);
      setSuppliers([]);
    } else {
      setSuppliers(data || []);
    }
    setLoading(false);
  }, []);

  // Active products of the organization only: an archived product keeps its
  // supplier link but is not part of the current range, so it is not counted
  // and cannot be linked from here.
  const fetchProducts = useCallback(async (org) => {
    let query = supabase
      .from('products')
      .select(PRODUCT_COLUMNS)
      .is('archived_at', null)
      .order('name');

    if (org) query = query.eq('org_id', org);

    const { data, error } = await query;

    if (error) {
      console.error('Could not load products for suppliers:', error.message);
      setProductsError(error.message);
      setProducts([]);
    } else {
      setProductsError('');
      setProducts(data || []);
    }
  }, []);

  useEffect(() => {
    // suppliers.org_id gets its default from migration 0005, which is not applied
    // yet, so a new supplier must carry the organization explicitly. Products are
    // read only for that organization.
    supabase
      .from('organizations')
      .select('id')
      .limit(1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) console.warn('Could not read the organization id:', error.message);
        const org = data?.id ?? null;
        setOrgId(org);
        fetchProducts(org);
      });

    fetchSuppliers();
  }, [fetchSuppliers, fetchProducts]);

  const refreshProducts = useCallback(() => fetchProducts(orgId), [fetchProducts, orgId]);

  const activeCount = useMemo(() => suppliers.filter((s) => !s.archived_at).length, [suppliers]);
  const archivedCount = suppliers.length - activeCount;

  const supplierNameById = useMemo(() => {
    const map = new Map();
    suppliers.forEach((supplier) => map.set(supplier.supplier_id, supplier.supplier_name));
    return map;
  }, [suppliers]);

  const supplierLabel = (supplierId) =>
    supplierNameById.get(supplierId) || supplierCode(supplierId);

  const activeProductsBySupplier = useMemo(() => {
    const grouped = {};
    products.forEach((product) => {
      if (product.archived_at || product.supplier_id == null) return;
      const key = product.supplier_id;
      if (!grouped[key]) grouped[key] = [];
      grouped[key].push(product);
    });
    return grouped;
  }, [products]);

  const openModal = (supplier = null) => {
    setSaveError('');
    if (supplier) {
      setEditingSupplier(supplier);
      setFormData({
        supplier_name: supplier.supplier_name || '',
        contact_person: supplier.contact_person || '',
        email: supplier.email || '',
        phone: supplier.phone || '',
        address: supplier.address || '',
        notes: supplier.notes || ''
      });
    } else {
      setEditingSupplier(null);
      setFormData(EMPTY_FORM);
    }
    setIsModalOpen(true);
  };

  const handleSaveSupplier = async (event) => {
    event.preventDefault();
    setSaveError('');

    const payload = {
      supplier_name: formData.supplier_name.trim(),
      contact_person: formData.contact_person.trim() || null,
      email: formData.email.trim() || null,
      phone: formData.phone.trim() || null,
      address: formData.address.trim() || null,
      notes: formData.notes.trim() || null
    };

    if (!editingSupplier && orgId) payload.org_id = orgId;

    setSaving(true);
    const { error } = editingSupplier
      ? await supabase.from('suppliers').update(payload).eq('supplier_id', editingSupplier.supplier_id)
      : await supabase.from('suppliers').insert([payload]);
    setSaving(false);

    if (error) {
      setSaveError(error.message);
      return;
    }

    setIsModalOpen(false);
    setEditingSupplier(null);
    fetchSuppliers();
  };

  const openRestock = (supplier) => {
    setViewingSupplier(null);
    setLinkSupplier(null);
    setRestockSupplier(supplier);
  };

  const openLinkProducts = (supplier) => {
    setViewingSupplier(null);
    setRestockSupplier(null);
    setLinkSupplier(supplier);
  };

  const handleArchiveToggle = async (supplier) => {
    const archiving = !supplier.archived_at;
    const confirmed = window.confirm(
      archiving
        ? `Archive "${supplier.supplier_name}"? The supplier and its product links are kept and it can be restored.`
        : `Restore "${supplier.supplier_name}" to the active supplier list?`
    );
    if (!confirmed) return;

    setBusyId(supplier.supplier_id);
    const { error } = await supabase.rpc('set_supplier_archived', {
      p_supplier_id: supplier.supplier_id,
      p_archived: archiving
    });
    setBusyId(null);

    if (error) {
      window.alert(`Could not ${archiving ? 'archive' : 'restore'} the supplier: ` + error.message);
      return;
    }
    fetchSuppliers();
  };

  const filteredSuppliers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return suppliers.filter((supplier) => {
      if (showArchived ? !supplier.archived_at : supplier.archived_at) return false;
      if (term === '') return true;
      return [supplier.supplier_name, supplier.contact_person, supplier.email, supplier.phone]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });
  }, [suppliers, searchTerm, showArchived]);

  const pageCount = Math.max(1, Math.ceil(filteredSuppliers.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const pageSuppliers = filteredSuppliers.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Merchandising"
        title="Suppliers"
        description="Suppliers of the Oasis Clothing organization. Archiving never deletes a record."
        actions={
          <button type="button" onClick={() => openModal(null)} className={buttonClass.primary}>
            + Add supplier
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
          placeholder="Search supplier, contact person, email or phone…"
          label="Search suppliers"
        />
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
          ariaLabel="Supplier status"
        />
      </div>

      {loadError && <ErrorBanner message={`Could not load suppliers: ${loadError}`} onRetry={fetchSuppliers} />}
      {productsError && (
        <ErrorBanner
          message={`Could not load linked products, so product counts and restock are unavailable: ${productsError}`}
          onRetry={refreshProducts}
        />
      )}

      <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-card">
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th className={thClass}>Supplier</th>
                <th className={`${thClass} hidden md:table-cell`}>Contact</th>
                <th className={`${thClass} hidden lg:table-cell`}>Email &amp; phone</th>
                <th className={`${thClass} hidden xl:table-cell`}>Address</th>
                <th className={`${thClass} hidden sm:table-cell`}>Products</th>
                <th className={`${thClass} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableSkeleton rows={5} columns={7} />
              ) : pageSuppliers.length > 0 ? (
                pageSuppliers.map((supplier) => {
                  const linkedProducts = activeProductsBySupplier[supplier.supplier_id] || [];
                  return (
                  <tr key={supplier.supplier_id} className={trClass}>
                    <td className={tdClass}>
                      <div className="max-w-[220px] truncate text-[13px] font-medium text-ink">{supplier.supplier_name}</div>
                      <div className="mt-0.5 whitespace-nowrap text-[11px] text-muted">
                        {supplierCode(supplier.supplier_id)}
                        {' · '}
                        {linkedProducts.length === 1 ? '1 product' : `${linkedProducts.length} products`}
                      </div>
                    </td>
                    <td className={`${tdClass} hidden text-[13px] text-ink/80 md:table-cell`}>{supplier.contact_person || '—'}</td>
                    <td className={`${tdClass} hidden max-w-[210px] text-xs text-muted lg:table-cell`}>
                      <div className="truncate">{supplier.email || '—'}</div>
                      <div>{supplier.phone || '—'}</div>
                    </td>
                    <td className={`${tdClass} hidden max-w-xs truncate text-xs text-muted xl:table-cell`}>{supplier.address || '—'}</td>
                    <td className={`${tdClass} hidden sm:table-cell`}>
                      <button
                        type="button"
                        onClick={() => openLinkProducts(supplier)}
                        title="Link products to this supplier"
                        className={`whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          linkedProducts.length > 0
                            ? 'border-line bg-cream/70 text-forest hover:border-sand-deep hover:bg-cream'
                            : 'border-line bg-white text-muted hover:border-sand-deep hover:text-forest'
                        }`}
                      >
                        {linkedProducts.length > 0
                          ? `${linkedProducts.length} linked`
                          : 'Link products'}
                      </button>
                    </td>
                    <td className={`${tdClass} text-right`}>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setViewingSupplier(supplier)}
                          className={`${microButton.neutral} whitespace-nowrap`}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => openLinkProducts(supplier)}
                          className={`${microButton.accent} whitespace-nowrap`}
                          title="Tick products to link them to this supplier"
                        >
                          Link products
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(supplier.archived_at) || linkedProducts.length === 0}
                          title={
                            supplier.archived_at
                              ? 'Restore the supplier before recording a restock'
                              : linkedProducts.length === 0
                                ? 'Link a product to this supplier first'
                                : 'Record a restock for linked products'
                          }
                          onClick={() => openRestock(supplier)}
                          className={`${microButton.neutral} whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50`}
                        >
                          Restock
                        </button>
                        <button
                          type="button"
                          onClick={() => openModal(supplier)}
                          className={`${microButton.neutral} whitespace-nowrap`}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busyId === supplier.supplier_id}
                          onClick={() => handleArchiveToggle(supplier)}
                          className={`${supplier.archived_at ? microButton.positive : microButton.warning} whitespace-nowrap disabled:opacity-50`}
                        >
                          {supplier.archived_at ? 'Restore' : 'Archive'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="7" className="p-0">
                    <EmptyState
                      icon="truck"
                      title={showArchived ? 'No archived suppliers' : suppliers.length === 0 ? 'No suppliers yet' : 'No suppliers match this search'}
                      description={
                        showArchived
                          ? 'Archived suppliers stay here and can be restored.'
                          : suppliers.length === 0
                            ? 'Add the clothing manufacturers and distributors you buy from.'
                            : 'Try a different search term.'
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
          total={filteredSuppliers.length}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          itemLabel="suppliers"
        />
      </div>

      {isModalOpen && (
        <Modal
          title={editingSupplier ? 'Edit supplier' : 'Add supplier'}
          onClose={() => setIsModalOpen(false)}
          footer={
            <>
              <button
                type="button"
                className={buttonClass.secondary}
                onClick={() => setIsModalOpen(false)}
                disabled={saving}
              >
                Cancel
              </button>
              <button type="submit" form="supplier-form" className={buttonClass.primary} disabled={saving}>
                {saving ? 'Saving…' : editingSupplier ? 'Save changes' : 'Add supplier'}
              </button>
            </>
          }
        >
          <form id="supplier-form" onSubmit={handleSaveSupplier} className="space-y-4">
            {saveError && (
              <p className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs text-clay">{saveError}</p>
            )}

            <div>
              <label className={labelClass} htmlFor="supplier-name">Supplier / company name</label>
              <input
                id="supplier-name"
                type="text"
                required
                value={formData.supplier_name}
                onChange={(event) => setFormData({ ...formData, supplier_name: event.target.value })}
                placeholder="e.g. Manila Textile Corp."
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="supplier-contact">Contact person</label>
              <input
                id="supplier-contact"
                type="text"
                value={formData.contact_person}
                onChange={(event) => setFormData({ ...formData, contact_person: event.target.value })}
                placeholder="e.g. Maria Santos"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelClass} htmlFor="supplier-email">Email</label>
                <input
                  id="supplier-email"
                  type="email"
                  value={formData.email}
                  onChange={(event) => setFormData({ ...formData, email: event.target.value })}
                  placeholder="supplier@email.com"
                  className={inputClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="supplier-phone">Phone</label>
                <input
                  id="supplier-phone"
                  type="text"
                  value={formData.phone}
                  onChange={(event) => setFormData({ ...formData, phone: event.target.value })}
                  placeholder="09123456789"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="supplier-address">Address</label>
              <textarea
                id="supplier-address"
                rows="2"
                value={formData.address}
                onChange={(event) => setFormData({ ...formData, address: event.target.value })}
                placeholder="Street, City, Province"
                className={inputClass}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="supplier-notes">Internal notes</label>
              <textarea
                id="supplier-notes"
                rows="2"
                value={formData.notes}
                onChange={(event) => setFormData({ ...formData, notes: event.target.value })}
                placeholder="Lead time, minimum order quantity, payment terms…"
                className={inputClass}
              />
            </div>
          </form>
        </Modal>
      )}

      {viewingSupplier && (
        <SupplierDetails
          supplier={viewingSupplier}
          allProducts={products}
          onSaved={() => {
            refreshProducts();
            fetchSuppliers();
          }}
          onClose={() => setViewingSupplier(null)}
          onEdit={() => {
            const supplier = viewingSupplier;
            setViewingSupplier(null);
            openModal(supplier);
          }}
          onRestock={() => openRestock(viewingSupplier)}
          onLinkProducts={() => openLinkProducts(viewingSupplier)}
        />
      )}

      {linkSupplier && (
        <LinkProductsModal
          key={linkSupplier.supplier_id}
          supplier={linkSupplier}
          products={products}
          supplierLabel={supplierLabel}
          onClose={() => setLinkSupplier(null)}
          onDone={() => {
            setLinkSupplier(null);
            refreshProducts();
            fetchSuppliers();
          }}
        />
      )}

      {restockSupplier && (
        <RestockDialog
          supplier={restockSupplier}
          products={activeProductsBySupplier[restockSupplier.supplier_id] || []}
          onClose={() => setRestockSupplier(null)}
          onDone={() => {
            setRestockSupplier(null);
            refreshProducts();
            fetchSuppliers();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Link products — searchable checklist over the active catalog of the
// organization. Ticking adds the supplier link, unticking removes it, and one
// save button writes every change to public.products.supplier_id.
// ---------------------------------------------------------------------------
function LinkProductsModal({ supplier, products, supplierLabel, onClose, onDone }) {
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const linkedIds = useMemo(
    () => products.filter((product) => product.supplier_id === supplier.supplier_id).map((product) => product.id),
    [products, supplier.supplier_id]
  );

  const [checked, setChecked] = useState(() => new Set(linkedIds));

  const ordered = useMemo(
    () => [...products].sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [products]
  );

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return ordered;
    return ordered.filter((product) =>
      [product.name, product.sku, product.category]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term))
    );
  }, [ordered, search]);

  const toLink = ordered.filter((product) => checked.has(product.id) && product.supplier_id !== supplier.supplier_id);
  const toUnlink = ordered.filter((product) => !checked.has(product.id) && product.supplier_id === supplier.supplier_id);
  const changes = toLink.length + toUnlink.length;
  const archived = Boolean(supplier.archived_at);

  const toggle = (productId) => {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const save = async () => {
    if (changes === 0) return;
    setError('');
    setSaving(true);

    if (toLink.length > 0) {
      const { error: linkError } = await supabase
        .from('products')
        .update({ supplier_id: supplier.supplier_id })
        .in('id', toLink.map((product) => product.id));
      if (linkError) {
        setSaving(false);
        setError(linkError.message);
        return;
      }
    }

    if (toUnlink.length > 0) {
      const { error: unlinkError } = await supabase
        .from('products')
        .update({ supplier_id: null })
        .in('id', toUnlink.map((product) => product.id));
      if (unlinkError) {
        setSaving(false);
        setError(unlinkError.message);
        return;
      }
    }

    setSaving(false);
    onDone();
  };

  return (
    <Modal
      title="Link products"
      subtitle={`${supplier.supplier_name} · ${supplierCode(supplier.supplier_id)}`}
      onClose={onClose}
      size="2xl"
      footer={
        <>
          <span className="mr-auto self-center text-[11px] text-muted">
            {linkedIds.length} linked · {changes === 0 ? 'no changes' : `${changes} change${changes === 1 ? '' : 's'}`}
          </span>
          <button type="button" className={buttonClass.secondary} onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button
            type="button"
            className={buttonClass.primary}
            onClick={save}
            disabled={saving || changes === 0 || archived}
            title={archived ? 'Restore the supplier before linking products' : undefined}
          >
            {saving ? 'Saving…' : 'Save linked products'}
          </button>
        </>
      }
    >
      <div className="space-y-3">
        {archived && (
          <p className="rounded-xl border border-ochre/20 bg-ochre-soft px-3.5 py-2.5 text-xs text-ochre">
            This supplier is archived. Restore it before you change its product links.
          </p>
        )}

        <SearchField
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search product name, SKU or category…"
          label="Search products to link"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
          <span>{visible.length} active product{visible.length === 1 ? '' : 's'}</span>
          <div className="flex gap-3">
            <button
              type="button"
              className="font-medium text-forest hover:underline"
              onClick={() => setChecked(new Set(ordered.map((product) => product.id)))}
              disabled={archived}
            >
              Tick all
            </button>
            <button
              type="button"
              className="font-medium text-forest hover:underline"
              onClick={() => setChecked(new Set())}
              disabled={archived}
            >
              Clear all
            </button>
          </div>
        </div>

        {error && (
          <p className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs text-clay">{error}</p>
        )}

        <ul className="max-h-[46vh] divide-y divide-line-soft overflow-y-auto rounded-xl border border-line">
          {visible.length === 0 ? (
            <li className="px-3.5 py-6 text-center text-xs text-muted">No active product matches this search.</li>
          ) : (
            visible.map((product) => {
              const isChecked = checked.has(product.id);
              const linkedHere = product.supplier_id === supplier.supplier_id;
              const otherName = product.supplier_id != null && !linkedHere ? supplierLabel(product.supplier_id) : '';
              return (
                <li key={product.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-cream/50">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={archived}
                      onChange={() => toggle(product.id)}
                      className="h-4 w-4 shrink-0 rounded border-line text-forest accent-forest"
                    />
                    {product.image_url ? (
                      <img
                        src={product.image_url}
                        alt=""
                        className="h-10 w-10 shrink-0 rounded-lg border border-line object-cover"
                      />
                    ) : (
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-cream text-[10px] font-semibold text-muted">
                        {String(product.name || '?').slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink">{product.name}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted">
                        {product.sku || 'No SKU'} · {product.category || 'Uncategorised'} ·{' '}
                        {Number(product.stock) || 0} pcs
                      </span>
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        linkedHere
                          ? 'border-forest/15 bg-forest-soft text-forest'
                          : otherName
                            ? 'border-line bg-cream text-muted'
                            : 'border-dashed border-line bg-white text-muted'
                      }`}
                    >
                      {linkedHere ? 'This supplier' : otherName || 'Unassigned'}
                    </span>
                  </label>
                </li>
              );
            })
          )}
        </ul>

        <p className="text-[11px] leading-relaxed text-muted">
          Saving writes the supplier link on the product. Stock, price and cost are not touched. The Product Catalog
          shows the same link.
        </p>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Supplier view — operational record, KPIs, linked products, restock history.
// ---------------------------------------------------------------------------
function SupplierDetails({
  supplier,
  allProducts,
  onSaved,
  onClose,
  onEdit,
  onRestock,
  onLinkProducts
}) {
  const [busyProductId, setBusyProductId] = useState(null);
  const [error, setError] = useState('');
  const [restocks, setRestocks] = useState([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(true);

  const products = useMemo(
    () =>
      allProducts
        .filter((product) => !product.archived_at && product.supplier_id === supplier.supplier_id)
        .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [allProducts, supplier.supplier_id]
  );

  const productIds = useMemo(() => products.map((product) => product.id), [products]);
  const productNameById = useMemo(() => {
    const map = new Map();
    products.forEach((product) => map.set(product.id, product.name));
    return map;
  }, [products]);

  const stockValue = useMemo(
    () =>
      products.reduce((sum, product) => {
        const unit = Number(product.cost_price ?? product.price ?? 0) || 0;
        return sum + (Number(product.stock) || 0) * unit;
      }, 0),
    [products]
  );

  const totalUnits = useMemo(
    () => products.reduce((sum, product) => sum + (Number(product.stock) || 0), 0),
    [products]
  );

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (productIds.length === 0) {
        setRestocks([]);
        setHistoryError('');
        setHistoryLoading(false);
        return;
      }
      setHistoryLoading(true);
      const { data, error: historyLoadError } = await supabase
        .from('inventory_movements')
        .select('id, product_id, size, delta, note, created_at')
        .eq('reason', 'restock')
        .in('product_id', productIds)
        .order('created_at', { ascending: false })
        .limit(12);

      if (cancelled) return;
      if (historyLoadError) {
        setHistoryError(historyLoadError.message);
        setRestocks([]);
      } else {
        setHistoryError('');
        setRestocks(data || []);
      }
      setHistoryLoading(false);
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [productIds]);

  const unlink = async (product) => {
    setError('');
    setBusyProductId(product.id);
    const { error: updateError } = await supabase
      .from('products')
      .update({ supplier_id: null })
      .eq('id', product.id);
    setBusyProductId(null);

    if (updateError) {
      setError(updateError.message);
      return;
    }
    onSaved();
  };

  const restockBlocked = Boolean(supplier.archived_at) || products.length === 0;

  return (
    <Modal
      title={supplier.supplier_name}
      subtitle={`${supplierCode(supplier.supplier_id)}${supplier.archived_at ? ' · archived' : ' · active'}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className={buttonClass.secondary} onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className={buttonClass.secondary}
            onClick={onRestock}
            disabled={restockBlocked}
            title={
              supplier.archived_at
                ? 'Restore the supplier before recording a restock'
                : products.length === 0
                  ? 'Link a product to this supplier first'
                  : 'Record a restock for linked products'
            }
          >
            Record restock
          </button>
          <button type="button" className={buttonClass.secondary} onClick={onLinkProducts}>
            Link products
          </button>
          <button type="button" className={buttonClass.primary} onClick={onEdit}>
            Edit supplier
          </button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Kpi label="Linked products" value={products.length} hint={`${totalUnits} pcs in stock`} />
          <Kpi
            label="Stock value"
            value={formatCurrency(stockValue)}
            hint="At cost price, or price when no cost is set"
          />
          <Kpi
            label="Last delivery"
            value={restocks[0] ? formatDate(restocks[0].created_at) : '—'}
            hint={restocks[0] ? `${restocks[0].delta > 0 ? '+' : ''}${restocks[0].delta} pcs` : 'No restock recorded yet'}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1 text-sm">
            <Row label="Supplier code" value={supplierCode(supplier.supplier_id)} />
            <Row label="Contact person" value={supplier.contact_person || '—'} />
            <Row label="Email" value={supplier.email || '—'} />
            <Row label="Phone" value={supplier.phone || '—'} />
            <Row label="Address" value={supplier.address || '—'} />
            <Row label="Added" value={formatDate(supplier.created_at)} />
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Internal notes</p>
            <p className="mt-1.5 whitespace-pre-line rounded-xl border border-line-soft bg-cream/60 p-3 text-xs leading-relaxed text-muted">
              {supplier.notes || 'No notes recorded. Add lead time, MOQ or payment terms when you edit the supplier.'}
            </p>
          </div>
        </div>

        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
              Supplied products ({products.length})
            </p>
            <button
              type="button"
              onClick={onLinkProducts}
              className={`${microButton.accent} whitespace-nowrap`}
            >
              Link products
            </button>
          </div>

          {error && (
            <p className="mb-2 rounded-xl border border-clay/20 bg-clay-soft px-3 py-2 text-xs text-clay">{error}</p>
          )}

          {products.length === 0 ? (
            <p className="rounded-xl border border-line-soft bg-cream/60 px-3 py-3 text-xs text-muted">
              No active products are linked to this supplier yet. Use “Link products” to tick them in the catalog.
            </p>
          ) : (
            <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line">
              {products.map((product) => (
                <li key={product.id} className="flex items-center gap-3 px-3.5 py-2.5 text-xs">
                  {product.image_url ? (
                    <img
                      src={product.image_url}
                      alt=""
                      className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover"
                    />
                  ) : (
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-cream text-[10px] font-semibold text-muted">
                      {String(product.name || '?').slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink">{product.name}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted">
                      {product.sku || 'No SKU'} · {Number(product.stock) || 0} pcs
                      {product.cost_price != null ? ` · cost ${formatCurrency(product.cost_price)}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 font-medium text-ink">{formatCurrency(product.price)}</span>
                  <button
                    type="button"
                    onClick={() => unlink(product)}
                    disabled={Boolean(supplier.archived_at) || busyProductId === product.id}
                    className={`${microButton.neutral} whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50`}
                    title="Remove the link to this supplier; the product stays in the catalog"
                  >
                    {busyProductId === product.id ? 'Saving…' : 'Unlink'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
            Recent restock deliveries
          </p>
          {historyError ? (
            <p className="rounded-xl border border-clay/20 bg-clay-soft px-3 py-2 text-xs text-clay">
              Could not load restock history: {historyError}
            </p>
          ) : historyLoading ? (
            <p className="text-xs text-muted">Loading deliveries…</p>
          ) : restocks.length === 0 ? (
            <p className="rounded-xl border border-line-soft bg-cream/60 px-3 py-3 text-xs text-muted">
              No restock delivery is recorded yet. “Record restock” writes one row per product to the inventory ledger.
            </p>
          ) : (
            <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line">
              {restocks.map((movement) => (
                <li key={movement.id} className="flex items-start justify-between gap-3 px-3.5 py-2 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink">
                      {productNameById.get(movement.product_id) || 'Product'}
                      {movement.size ? ` · ${movement.size}` : ''}
                    </p>
                    <p className="mt-0.5 break-words text-[11px] text-muted">
                      {movement.note || 'No note'} · {formatDate(movement.created_at)}
                    </p>
                  </div>
                  <span className="shrink-0 font-semibold text-forest">
                    {movement.delta > 0 ? `+${movement.delta}` : movement.delta} pcs
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Restock — one or more linked products in a single delivery. Every line calls
// adjust_stock (stock, per-size stock, status and ledger row) and can set the
// product's unit cost.
// ---------------------------------------------------------------------------
const newLine = (productId = '') => ({
  key: `line-${Math.random().toString(36).slice(2, 8)}`,
  productId: productId ? String(productId) : '',
  size: '',
  quantity: '1',
  cost: ''
});

function RestockDialog({ supplier, products, onClose, onDone }) {
  const [lines, setLines] = useState(() =>
    products.length > 0 ? [newLine(products[0].id)] : [newLine()]
  );
  const [deliveryRef, setDeliveryRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A delivery is written line by line, and each line is two requests. If a
  // later line fails, a retry must not add stock or a cost twice for the lines
  // that already succeeded, so the finished work is remembered by line key.
  const stockDoneRef = useRef(new Set());
  const costDoneRef = useRef(new Set());

  const productById = useMemo(() => {
    const map = new Map();
    products.forEach((product) => map.set(String(product.id), product));
    return map;
  }, [products]);

  const sizesFor = (product) => {
    if (!product || !product.size_stocks || typeof product.size_stocks !== 'object') return [];
    return Object.keys(product.size_stocks);
  };

  const updateLine = (key, patch) => {
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const addLine = () => {
    setLines((current) => [...current, newLine(products[0]?.id)]);
  };

  const removeLine = (key) => {
    setLines((current) => (current.length === 1 ? current : current.filter((line) => line.key !== key)));
  };

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    if (products.length === 0) {
      setError('This supplier has no active linked products.');
      return;
    }

    const parsed = [];
    for (const line of lines) {
      const product = productById.get(String(line.productId));
      if (!product) {
        setError('Pick a product on every line.');
        return;
      }
      const quantity = Number(line.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        setError(`Enter a whole quantity above zero for ${product.name}.`);
        return;
      }
      const cost = line.cost === '' ? null : Number(line.cost);
      if (cost !== null && (!Number.isFinite(cost) || cost < 0)) {
        setError(`The unit cost for ${product.name} must be 0 or more.`);
        return;
      }
      parsed.push({ key: line.key, product, quantity, size: line.size || null, cost });
    }

    const noteParts = [`Supplier restock — ${supplier.supplier_name}`];
    if (deliveryRef.trim()) noteParts.push(deliveryRef.trim());
    const note = noteParts.join(' · ').slice(0, 500);

    setBusy(true);
    for (const item of parsed) {
      if (!stockDoneRef.current.has(item.key)) {
        const { error: rpcError } = await supabase.rpc('adjust_stock', {
          p_product_id: Number(item.product.id),
          p_delta: item.quantity,
          p_size: item.size,
          p_reason: 'restock',
          p_note: note
        });

        if (rpcError) {
          setBusy(false);
          setError(`${item.product.name}: ${rpcError.message} Retry only adds the lines that are still unsaved.`);
          return;
        }

        stockDoneRef.current.add(item.key);
      }

      if (item.cost !== null && !costDoneRef.current.has(item.key)) {
        const { error: costError } = await supabase
          .from('products')
          .update({ cost_price: item.cost })
          .eq('id', item.product.id);
        if (costError) {
          setBusy(false);
          setError(
            `Stock saved, but the unit cost for ${item.product.name} failed: ${costError.message}. ` +
              'A retry will not add the stock again.'
          );
          return;
        }
        costDoneRef.current.add(item.key);
      }
    }

    setBusy(false);
    onDone();
  };

  return (
    <Modal
      title="Record restock / purchase delivery"
      subtitle={`${supplier.supplier_name} · ${supplierCode(supplier.supplier_id)}`}
      onClose={onClose}
      size="2xl"
      footer={
        <>
          <button type="button" className={buttonClass.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            form="supplier-restock-form"
            className={buttonClass.primary}
            disabled={busy || products.length === 0}
          >
            {busy ? 'Saving…' : 'Record restock'}
          </button>
        </>
      }
    >
      <form id="supplier-restock-form" onSubmit={submit} className="space-y-4">
        {products.length === 0 ? (
          <p className="rounded-xl border border-line-soft bg-cream/60 px-3.5 py-3 text-xs leading-relaxed text-muted">
            This supplier has no active linked products. Link a product with “Link products” first.
          </p>
        ) : (
          <>
            <div>
              <label className={labelClass} htmlFor="restock-reference">
                Delivery reference / invoice note
              </label>
              <input
                id="restock-reference"
                type="text"
                maxLength={120}
                value={deliveryRef}
                onChange={(event) => setDeliveryRef(event.target.value)}
                placeholder="e.g. Batch delivery #DR-104"
                className={inputClass}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Products received</p>
                <button
                  type="button"
                  onClick={addLine}
                  disabled={busy}
                  className={`${buttonClass.subtle} disabled:opacity-50`}
                >
                  + Add product
                </button>
              </div>

              {lines.map((line, index) => {
                const product = productById.get(String(line.productId)) || null;
                const sizes = sizesFor(product);
                return (
                  <div key={line.key} className="rounded-xl border border-line bg-cream/40 p-3">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <div className="sm:col-span-6">
                        <label className={labelClass} htmlFor={`restock-product-${line.key}`}>
                          Product {index + 1}
                        </label>
                        <select
                          id={`restock-product-${line.key}`}
                          value={line.productId}
                          onChange={(event) => updateLine(line.key, { productId: event.target.value, size: '' })}
                          disabled={busy}
                          className={inputClass}
                        >
                          <option value="">Pick a product…</option>
                          {products.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.name} — {Number(option.stock) || 0} pcs
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelClass} htmlFor={`restock-size-${line.key}`}>Size</label>
                        <select
                          id={`restock-size-${line.key}`}
                          value={line.size}
                          onChange={(event) => updateLine(line.key, { size: event.target.value })}
                          disabled={busy || sizes.length === 0}
                          className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
                        >
                          <option value="">{sizes.length === 0 ? 'No sizes' : 'Total only'}</option>
                          {sizes.map((option) => (
                            <option key={option} value={option}>
                              {option} — {sizeStock(product, option) ?? 0} pcs
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelClass} htmlFor={`restock-qty-${line.key}`}>Qty</label>
                        <input
                          id={`restock-qty-${line.key}`}
                          type="number"
                          min="1"
                          step="1"
                          required
                          value={line.quantity}
                          onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                          disabled={busy}
                          className={inputClass}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className={labelClass} htmlFor={`restock-cost-${line.key}`}>Unit cost (₱)</label>
                        <input
                          id={`restock-cost-${line.key}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.cost}
                          onChange={(event) => updateLine(line.key, { cost: event.target.value })}
                          placeholder="Optional"
                          disabled={busy}
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-muted">
                      <span>
                        {product
                          ? `${Number(product.stock) || 0} pcs now → ${(Number(product.stock) || 0) + (Number(line.quantity) || 0)} pcs`
                          : 'Choose a product to see the new total'}
                      </span>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeLine(line.key)}
                          disabled={busy}
                          className="font-medium text-clay hover:underline disabled:opacity-50"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="rounded-xl border border-line bg-cream/70 px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">
              Each line adds stock (and the chosen size) and writes a restock row to the inventory ledger with this
              supplier and the delivery note. A unit cost, when given, updates the product cost price.
            </p>
          </>
        )}

        {error && <p className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs text-clay">{error}</p>}
      </form>
    </Modal>
  );
}

function Kpi({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-line bg-cream/50 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">{label}</p>
      <p className="mt-1 font-display text-lg leading-tight text-ink">{value}</p>
      {hint && <p className="mt-0.5 text-[11px] leading-snug text-muted">{hint}</p>}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-4 border-b border-line-soft py-1.5 last:border-0">
      <span className="text-xs text-muted">{label}</span>
      <span className="max-w-[60%] break-words text-right font-medium text-ink">{value}</span>
    </div>
  );
}
