import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { formatCurrency, formatDate, productSizeList, sizeStock } from '../lib/format';

const EMPTY_FORM = {
  supplier_name: '',
  contact_person: '',
  email: '',
  phone: '',
  address: '',
  notes: ''
};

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

  const fetchProducts = useCallback(async () => {
    const { data, error } = await supabase
      .from('products')
      .select('id, name, category, price, stock, size, size_stocks, supplier_id, archived_at')
      .order('name');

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
    fetchSuppliers();
    fetchProducts();
    // suppliers.org_id gets its default from migration 0005, which is not applied
    // yet, so a new supplier must carry the organization explicitly.
    supabase
      .from('organizations')
      .select('id')
      .limit(1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) console.warn('Could not read the organization id:', error.message);
        setOrgId(data?.id ?? null);
      });
  }, [fetchSuppliers, fetchProducts]);

  const activeCount = useMemo(() => suppliers.filter((s) => !s.archived_at).length, [suppliers]);
  const archivedCount = suppliers.length - activeCount;

  // Active products only: an archived product still points at its supplier but
  // is not part of the current range.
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
    setRestockSupplier(supplier);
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
          onRetry={fetchProducts}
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
                        SUP-{String(supplier.supplier_id).padStart(4, '0')}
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
                      {linkedProducts.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setViewingSupplier(supplier)}
                          className="whitespace-nowrap rounded-full border border-line bg-cream/70 px-2.5 py-1 text-[11px] font-medium text-forest transition-colors hover:border-sand-deep hover:bg-cream"
                        >
                          {linkedProducts.length} linked
                        </button>
                      ) : (
                        <span className="whitespace-nowrap text-xs text-muted">None</span>
                      )}
                    </td>
                    <td className={`${tdClass} text-right`}>
                      <div className="flex flex-col items-end gap-1 sm:flex-row sm:flex-wrap sm:justify-end">
                        <button
                          type="button"
                          onClick={() => setViewingSupplier(supplier)}
                          className={`${microButton.neutral} whitespace-nowrap`}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(supplier.archived_at) || linkedProducts.length === 0}
                          title={
                            supplier.archived_at
                              ? 'Restore the supplier before recording a restock'
                              : linkedProducts.length === 0
                                ? 'Link a product to this supplier first'
                                : 'Record a restock for a linked product'
                          }
                          onClick={() => openRestock(supplier)}
                          className={`${microButton.neutral} whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50`}
                        >
                          Restock
                        </button>
                        <button
                          type="button"
                          onClick={() => openModal(supplier)}
                          className={`${microButton.accent} whitespace-nowrap`}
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
          suppliers={suppliers}
          onChange={() => {
            fetchProducts();
            fetchSuppliers();
          }}
          onClose={() => setViewingSupplier(null)}
          onEdit={() => {
            const supplier = viewingSupplier;
            setViewingSupplier(null);
            openModal(supplier);
          }}
          onRestock={() => openRestock(viewingSupplier)}
        />
      )}

      {restockSupplier && (
        <RestockDialog
          supplier={restockSupplier}
          products={activeProductsBySupplier[restockSupplier.supplier_id] || []}
          onClose={() => setRestockSupplier(null)}
          onDone={() => {
            setRestockSupplier(null);
            fetchSuppliers();
            fetchProducts();
          }}
        />
      )}
    </div>
  );
}

function SupplierDetails({ supplier, allProducts, suppliers, onChange, onClose, onEdit, onRestock }) {
  const [assignId, setAssignId] = useState('');
  const [busyProductId, setBusyProductId] = useState(null);
  const [assigning, setAssigning] = useState(false);
  const [error, setError] = useState('');

  const products = useMemo(
    () =>
      allProducts
        .filter((product) => !product.archived_at && product.supplier_id === supplier.supplier_id)
        .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [allProducts, supplier.supplier_id]
  );

  // Products that can still be linked: active, and either unassigned or
  // assigned to a different supplier (moving it links it here).
  const candidates = useMemo(
    () =>
      allProducts
        .filter((product) => !product.archived_at && product.supplier_id !== supplier.supplier_id)
        .sort((a, b) => (a.name || '').localeCompare(b.name || '')),
    [allProducts, supplier.supplier_id]
  );

  const otherSupplierName = (supplierId) =>
    suppliers.find((item) => item.supplier_id === supplierId)?.supplier_name || `SUP-${String(supplierId).padStart(4, '0')}`;

  const setProductSupplier = async (productId, supplierId) => {
    setError('');
    setBusyProductId(productId);
    const { error: updateError } = await supabase
      .from('products')
      .update({ supplier_id: supplierId })
      .eq('id', productId);
    setBusyProductId(null);

    if (updateError) {
      setError(updateError.message);
      return false;
    }
    onChange();
    return true;
  };

  const handleAssign = async (event) => {
    event.preventDefault();
    if (!assignId) return;
    setAssigning(true);
    const ok = await setProductSupplier(Number(assignId), supplier.supplier_id);
    setAssigning(false);
    if (ok) setAssignId('');
  };

  return (
    <Modal
      title={supplier.supplier_name}
      subtitle={`SUP-${String(supplier.supplier_id).padStart(4, '0')}${supplier.archived_at ? ' · archived' : ' · active'}`}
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
            disabled={Boolean(supplier.archived_at) || products.length === 0}
            title={
              supplier.archived_at
                ? 'Restore the supplier before recording a restock'
                : products.length === 0
                  ? 'Link a product to this supplier first'
                  : 'Record a restock for a linked product'
            }
          >
            Record restock
          </button>
          <button type="button" className={buttonClass.primary} onClick={onEdit}>
            Edit supplier
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1 text-sm">
          <Row label="Contact person" value={supplier.contact_person || '—'} />
          <Row label="Email" value={supplier.email || '—'} />
          <Row label="Phone" value={supplier.phone || '—'} />
          <Row label="Address" value={supplier.address || '—'} />
          <Row label="Added" value={formatDate(supplier.created_at)} />
        </div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Internal notes</p>
          <p className="mt-1.5 whitespace-pre-line rounded-xl border border-line-soft bg-cream/60 p-3 text-xs leading-relaxed text-muted">
            {supplier.notes || 'No notes recorded.'}
          </p>
        </div>
      </div>

      <div className="mt-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
            Supplied products ({products.length})
          </p>
          {products.length > 0 && (
            <button
              type="button"
              onClick={onRestock}
              disabled={Boolean(supplier.archived_at)}
              className={`${microButton.neutral} whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50`}
            >
              Record restock
            </button>
          )}
        </div>

        {error && (
          <p className="mb-2 rounded-xl border border-clay/20 bg-clay-soft px-3 py-2 text-xs text-clay">{error}</p>
        )}

        {products.length === 0 ? (
          <p className="rounded-xl border border-line-soft bg-cream/60 px-3 py-3 text-xs text-muted">
            No active products are linked to this supplier yet. Use the selector below to link one.
          </p>
        ) : (
          <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line">
            {products.map((product) => (
              <li key={product.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{product.name}</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {product.category || 'Uncategorised'} · {Number(product.stock) || 0} pcs
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-medium text-ink">{formatCurrency(product.price)}</span>
                  <button
                    type="button"
                    onClick={() => setProductSupplier(product.id, null)}
                    disabled={Boolean(supplier.archived_at) || busyProductId === product.id}
                    className={`${microButton.neutral} whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50`}
                    title="Remove the link to this supplier; the product stays in the catalog"
                  >
                    {busyProductId === product.id ? 'Saving…' : 'Unlink'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={handleAssign} className="mt-4 space-y-2 rounded-xl border border-line-soft bg-cream/40 p-3">
        <label className={`${labelClass} text-[10px] uppercase tracking-[0.16em]`} htmlFor="assign-product">
          Assign existing product
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <select
            id="assign-product"
            value={assignId}
            onChange={(event) => setAssignId(event.target.value)}
            disabled={Boolean(supplier.archived_at) || candidates.length === 0 || assigning}
            className={`${inputClass} min-w-0 flex-1`}
          >
            <option value="">
              {candidates.length === 0 ? 'No products available to link' : 'Pick a product…'}
            </option>
            {candidates.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
                {product.supplier_id == null ? ' — unassigned' : ` — ${otherSupplierName(product.supplier_id)}`}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!assignId || assigning || Boolean(supplier.archived_at)}
            className={`${buttonClass.primary} whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {assigning ? 'Linking…' : 'Link product'}
          </button>
        </div>
        <p className="text-[11px] leading-relaxed text-muted">
          Linking changes only the product&apos;s supplier. Stock and prices are not touched.
        </p>
      </form>
    </Modal>
  );
}

function RestockDialog({ supplier, products, onClose, onDone }) {
  const [productId, setProductId] = useState(products[0] ? String(products[0].id) : '');
  const [size, setSize] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const selectedProduct = products.find((product) => String(product.id) === productId) || null;
  const sizes = useMemo(() => {
    if (!selectedProduct) return [];
    const keys = Object.keys(selectedProduct.size_stocks || {});
    return keys.length > 0 ? keys : productSizeList(selectedProduct).filter((value) => value !== 'One Size');
  }, [selectedProduct]);

  const submit = async (event) => {
    event.preventDefault();
    setError('');

    if (!selectedProduct) {
      setError('Pick a product to restock.');
      return;
    }

    const amount = Number(quantity);
    if (!Number.isInteger(amount) || amount <= 0) {
      setError('Enter a whole number greater than zero.');
      return;
    }

    const noteParts = [`Supplier restock — ${supplier.supplier_name}`];
    if (note.trim()) noteParts.push(note.trim());

    setBusy(true);
    const { error: rpcError } = await supabase.rpc('adjust_stock', {
      p_product_id: Number(selectedProduct.id),
      p_delta: amount,
      p_size: size || null,
      p_reason: 'restock',
      p_note: noteParts.join(' · ').slice(0, 500)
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
      title="Record restock"
      subtitle={`${supplier.supplier_name} · SUP-${String(supplier.supplier_id).padStart(4, '0')}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={buttonClass.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="supplier-restock-form" className={buttonClass.primary} disabled={busy}>
            {busy ? 'Saving…' : 'Record restock'}
          </button>
        </>
      }
    >
      <form id="supplier-restock-form" onSubmit={submit} className="space-y-4">
        {products.length === 0 ? (
          <p className="rounded-xl border border-line-soft bg-cream/60 px-3.5 py-3 text-xs leading-relaxed text-muted">
            This supplier has no active products. Link a product to the supplier in the product catalog first.
          </p>
        ) : (
          <>
            <div>
              <label className={labelClass} htmlFor="restock-product">Product</label>
              <select
                id="restock-product"
                value={productId}
                onChange={(event) => {
                  setProductId(event.target.value);
                  setSize('');
                }}
                className={inputClass}
              >
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name} — {Number(product.stock) || 0} pcs
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                      {option} — {sizeStock(selectedProduct, option) ?? 0} pcs
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass} htmlFor="restock-quantity">Quantity received</label>
                <input
                  id="restock-quantity"
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className={labelClass} htmlFor="restock-note">Note</label>
              <input
                id="restock-note"
                type="text"
                maxLength={200}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="e.g. Delivery DR-1042, 12 boxes"
                className={inputClass}
              />
            </div>

            {selectedProduct && (
              <p className="rounded-xl border border-line bg-cream/70 px-3.5 py-2.5 text-xs leading-relaxed text-muted">
                New total: {Number(selectedProduct.stock || 0) + (Number(quantity) || 0)} pcs. The change is saved
                to the inventory ledger as a restock for this organization.
              </p>
            )}
          </>
        )}

        {error && <p className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs text-clay">{error}</p>}
      </form>
    </Modal>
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
