import React, { useEffect, useMemo, useState } from 'react';
import { Modal, buttonClass, inputClass, labelClass } from './ui';
import { productStockStatus, splitList } from '../lib/format';

const BASE_SIZES = ['XS', 'S', 'M', 'L', 'XL'];

const ALL_CATEGORIES = [
  'Women',
  'Men',
  'Kids',
  'Curve',
  'Tops',
  'Bottoms',
  'Outerwear',
  'Dresses',
  'Beachwear'
];

const PRESET_COLORS = [
  'Black', 'White', 'Gray', 'Beige', 'Red',
  'Blue', 'Navy', 'Green', 'Olive', 'Pink',
  'Yellow', 'Brown', 'Cream', 'Pastel Blue'
];

const EMPTY_FORM = {
  name: '',
  price: '',
  cost_price: '',
  image_url: '',
  supplier_id: '',
  sku: '',
  description: ''
};

const EMPTY_STOCKS = { XS: 0, S: 0, M: 0, L: 0, XL: 0 };

/**
 * Photos are stored as an image URL. A file picked from the computer is
 * downscaled to 900px wide JPEG before it becomes a data URL: a raw phone photo
 * is several megabytes of base64 in a text column, which slows every catalog
 * query down. The image is never uploaded to a bucket, so no storage policy is
 * involved.
 */
function readImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Please choose an image file (JPEG, PNG or WebP).'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('Please choose an image smaller than 8 MB.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.onload = () => {
      const original = String(reader.result || '');
      const image = new Image();
      image.onerror = () => reject(new Error('That image could not be opened.'));
      image.onload = () => {
        const maxWidth = 900;
        if (image.width <= maxWidth) {
          resolve(original);
          return;
        }
        const canvas = document.createElement('canvas');
        const scale = maxWidth / image.width;
        canvas.width = maxWidth;
        canvas.height = Math.round(image.height * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      image.src = original;
    };
    reader.readAsDataURL(file);
  });
}

export default function AddEditProductModal({ isOpen, onClose, onSave, editingProduct, suppliers = [] }) {
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [selectedCategories, setSelectedCategories] = useState(['Women']);
  const [selectedColors, setSelectedColors] = useState(['White']);
  const [customColorInput, setCustomColorInput] = useState('');
  const [sizeStocks, setSizeStocks] = useState(EMPTY_STOCKS);
  // Stock recorded before per-size tracking existed. It is kept in the product
  // total and is never redistributed into an arbitrary size; only quantities
  // the manager actually types are assigned to a size.
  const [unallocatedStock, setUnallocatedStock] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Sizes already recorded on the product are kept even if they are outside the
  // standard XS–XL run, so existing stock is never dropped by an edit.
  const sizes = useMemo(() => {
    const existing = Object.keys(editingProduct?.size_stocks || {});
    return [...new Set([...BASE_SIZES, ...existing])];
  }, [editingProduct]);

  useEffect(() => {
    if (!isOpen) return;

    setError('');
    setSaving(false);
    setCustomColorInput('');

    if (editingProduct) {
      setFormData({
        name: editingProduct.name || '',
        price: editingProduct.price ?? '',
        cost_price: editingProduct.cost_price ?? '',
        image_url: editingProduct.image_url || '',
        supplier_id: editingProduct.supplier_id ?? '',
        sku: editingProduct.sku || '',
        description: editingProduct.description || ''
      });

      setSelectedCategories(
        splitList(editingProduct.categories ?? editingProduct.category).length > 0
          ? splitList(editingProduct.categories ?? editingProduct.category)
          : ['Women']
      );
      setSelectedColors(
        splitList(editingProduct.colors ?? editingProduct.color).length > 0
          ? splitList(editingProduct.colors ?? editingProduct.color)
          : ['White']
      );

      const map =
        editingProduct.size_stocks && typeof editingProduct.size_stocks === 'object'
          ? editingProduct.size_stocks
          : null;

      if (map && Object.keys(map).length > 0) {
        const next = {};
        Object.entries(map).forEach(([size, quantity]) => {
          next[size] = Number(quantity) || 0;
        });
        setSizeStocks({ ...EMPTY_STOCKS, ...next });
        const mappedTotal = Object.values(next).reduce((sum, value) => sum + value, 0);
        setUnallocatedStock(Math.max(0, (Number(editingProduct.stock) || 0) - mappedTotal));
      } else {
        // No per-size map yet. Leave every size at zero and keep the recorded
        // total as unallocated stock. Guessing a size would move real inventory.
        setSizeStocks({ ...EMPTY_STOCKS });
        setUnallocatedStock(Math.max(0, Number(editingProduct.stock) || 0));
      }
    } else {
      setFormData(EMPTY_FORM);
      setSelectedCategories(['Women']);
      setSelectedColors(['White']);
      setSizeStocks({ ...EMPTY_STOCKS });
      setUnallocatedStock(0);
    }
  }, [editingProduct, isOpen]);

  if (!isOpen) return null;

  const allocatedStock = sizes.reduce((sum, size) => sum + (Number(sizeStocks[size]) || 0), 0);
  const totalStock = unallocatedStock + allocatedStock;

  const toggleCategory = (category) => {
    setSelectedCategories((current) =>
      current.includes(category)
        ? current.length === 1
          ? current
          : current.filter((value) => value !== category)
        : [...current, category]
    );
  };

  const toggleColor = (color) => {
    setSelectedColors((current) =>
      current.includes(color)
        ? current.length === 1
          ? current
          : current.filter((value) => value !== color)
        : [...current, color]
    );
  };

  const addCustomColor = () => {
    const value = customColorInput.trim();
    if (!value) return;
    setSelectedColors((current) => (current.includes(value) ? current : [...current, value]));
    setCustomColorInput('');
  };

  const handleFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const dataUrl = await readImageFile(file);
      setFormData((current) => ({ ...current, image_url: dataUrl }));
    } catch (fileError) {
      setError(fileError.message);
    } finally {
      event.target.value = '';
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    const price = Number(formData.price);
    if (!formData.name.trim()) {
      setError('A product name is required.');
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      setError('Enter a valid price (0 or more).');
      return;
    }
    // A blank cost price is stored as NULL, which the OLAP COGS measure and
    // the profit margin then report as a missing cost instead of a zero.
    const costPrice = String(formData.cost_price).trim() === '' ? null : Number(formData.cost_price);
    if (costPrice !== null && (!Number.isFinite(costPrice) || costPrice < 0)) {
      setError('Enter a valid cost price (0 or more), or leave it blank.');
      return;
    }
    if (selectedCategories.length === 0) {
      setError('Select at least one category.');
      return;
    }
    if (selectedColors.length === 0) {
      setError('Select at least one colour.');
      return;
    }

    const invalidSize = sizes.find((size) => {
      const value = Number(sizeStocks[size]);
      return !Number.isInteger(value) || value < 0;
    });
    if (invalidSize) {
      setError(`Stock for size ${invalidSize} must be a whole number of 0 or more.`);
      return;
    }

    const activeSizes = sizes.filter((size) => Number(sizeStocks[size]) > 0);
    const stock =
      unallocatedStock + sizes.reduce((sum, size) => sum + (Number(sizeStocks[size]) || 0), 0);

    if (stock > 1000000) {
      setError('That stock total is too large. Enter a realistic quantity.');
      return;
    }

    // Send only sizes the manager actually allocated (plus keys that already
    // existed, so an edit never silently drops a recorded size).
    const payloadStocks = {};
    sizes.forEach((size) => {
      const value = Number(sizeStocks[size]) || 0;
      if (value > 0 || (editingProduct?.size_stocks && size in editingProduct.size_stocks)) {
        payloadStocks[size] = value;
      }
    });
    const sizeStocksPayload = Object.keys(payloadStocks).length > 0 ? payloadStocks : null;

    setSaving(true);
    try {
      await onSave({
        ...formData,
        name: formData.name.trim(),
        price,
        cost_price: costPrice,
        supplier_id: formData.supplier_id === '' ? null : Number(formData.supplier_id),
        sku: formData.sku.trim() || null,
        description: formData.description.trim() || null,
        image_url: formData.image_url.trim() || null,
        stock,
        size:
          activeSizes.length > 0
            ? activeSizes.join(', ')
            : editingProduct?.size || 'None',
        size_stocks: sizeStocksPayload,
        categories: selectedCategories,
        category: selectedCategories.join(', '),
        colors: selectedColors,
        color: selectedColors.join(', '),
        status: productStockStatus(stock)
      });
    } catch (saveError) {
      setError(saveError.message || 'The product could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editingProduct ? 'Edit product' : 'Add product'}
      subtitle={editingProduct ? editingProduct.name : 'New apparel item for the catalog'}
      onClose={onClose}
      size="2xl"
      footer={
        <>
          <button type="button" className={buttonClass.secondary} onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="product-form" className={buttonClass.primary} disabled={saving}>
            {saving ? 'Saving…' : editingProduct ? 'Save changes' : 'Add product'}
          </button>
        </>
      }
    >
      <form id="product-form" onSubmit={handleSubmit} className="space-y-4">
        {error && <p className="rounded-xl border border-clay/20 bg-clay-soft px-3.5 py-2.5 text-xs text-clay">{error}</p>}

        <div>
          <label className={labelClass} htmlFor="product-name">Product name</label>
          <input
            id="product-name"
            type="text"
            required
            value={formData.name}
            onChange={(event) => setFormData({ ...formData, name: event.target.value })}
            placeholder="e.g. Oversized Graphic Hoodie"
            className={inputClass}
          />
        </div>

        <div>
          <label className={labelClass} htmlFor="product-sku">SKU</label>
          <input
            id="product-sku"
            type="text"
            value={formData.sku}
            onChange={(event) => setFormData({ ...formData, sku: event.target.value })}
            placeholder="e.g. TOP-HOODIE-BLK"
            className={inputClass}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className={labelClass} htmlFor="product-price">Price (₱)</label>
            <input
              id="product-price"
              type="number"
              step="0.01"
              min="0"
              required
              value={formData.price}
              onChange={(event) => setFormData({ ...formData, price: event.target.value })}
              placeholder="0.00"
              className={inputClass}
            />
          </div>
          <div>
            <label className={labelClass} htmlFor="product-cost">Cost price (₱)</label>
            <input
              id="product-cost"
              type="number"
              step="0.01"
              min="0"
              value={formData.cost_price}
              onChange={(event) => setFormData({ ...formData, cost_price: event.target.value })}
              placeholder="Optional"
              className={inputClass}
            />
            <p className="mt-1 text-[11px] leading-relaxed text-muted/80">
              Used by COGS and profit. Leave blank when unknown.
            </p>
          </div>
          <div>
            <label className={labelClass} htmlFor="product-stock-total">Stock total</label>
            <input
              id="product-stock-total"
              type="text"
              readOnly
              value={`${totalStock} pcs`}
              className={`${inputClass} bg-cream/60`}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className={labelClass} htmlFor="product-description">Description</label>
            <textarea
              id="product-description"
              rows="2"
              value={formData.description}
              onChange={(event) => setFormData({ ...formData, description: event.target.value })}
              placeholder="Fabric, fit, care instructions…"
              className={`${inputClass} h-full`}
            />
          </div>
          <div>
            <label className={labelClass} htmlFor="product-supplier">Supplier</label>
            <select
              id="product-supplier"
              value={formData.supplier_id}
              onChange={(event) => setFormData({ ...formData, supplier_id: event.target.value })}
              className={inputClass}
            >
              <option value="">-- No supplier --</option>
              {suppliers.map((supplier) => (
                <option key={supplier.supplier_id} value={supplier.supplier_id}>
                  {supplier.supplier_name}
                </option>
              ))}
              {formData.supplier_id !== '' &&
                !suppliers.some((supplier) => String(supplier.supplier_id) === String(formData.supplier_id)) && (
                  <option value={formData.supplier_id}>
                    SUP-{String(formData.supplier_id).padStart(4, '0')} (not active)
                  </option>
                )}
            </select>
            <p className={`${labelClass} mt-1.5 text-[11px] normal-case tracking-normal`}>
              Only active suppliers of this organization are listed.
            </p>
          </div>
        </div>

        <fieldset>
          <legend className={labelClass}>Categories (multiple allowed)</legend>
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-cream/50 p-2.5">
            {ALL_CATEGORIES.map((category) => {
              const selected = selectedCategories.includes(category);
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => toggleCategory(category)}
                  aria-pressed={selected}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-forest bg-forest text-cream'
                      : 'border-line bg-white text-muted hover:border-sand-deep hover:text-forest'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className={labelClass}>Colours (multiple allowed)</legend>
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-cream/50 p-2.5">
            {PRESET_COLORS.map((color) => {
              const selected = selectedColors.includes(color);
              return (
                <button
                  key={color}
                  type="button"
                  onClick={() => toggleColor(color)}
                  aria-pressed={selected}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                    selected
                      ? 'border-forest bg-forest text-cream'
                      : 'border-line bg-white text-muted hover:border-sand-deep hover:text-forest'
                  }`}
                >
                  {color}
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center gap-2">
            <input
              type="text"
              value={customColorInput}
              onChange={(event) => setCustomColorInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addCustomColor();
                }
              }}
              placeholder="Add a custom colour (e.g. Lavender)"
              className={`${inputClass} flex-1`}
            />
            <button type="button" onClick={addCustomColor} className={buttonClass.secondary}>
              Add
            </button>
          </div>

          {selectedColors.length > 0 && (
            <p className="mt-2 text-[11px] text-muted">Selected: {selectedColors.join(', ')}</p>
          )}
        </fieldset>

        <fieldset className="rounded-xl border border-line bg-cream/50 p-3">
          <legend className={labelClass}>Stock per size</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {sizes.map((size) => (
              <div key={size} className="rounded-xl border border-line bg-white p-2 text-center">
                <span className="mb-1 block text-[11px] font-semibold text-ink">{size}</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  aria-label={`Stock for size ${size}`}
                  value={sizeStocks[size] ?? 0}
                  onChange={(event) =>
                    setSizeStocks((current) => ({
                      ...current,
                      [size]: Math.max(0, parseInt(event.target.value, 10) || 0)
                    }))
                  }
                  className="w-full rounded-lg border border-line px-1 py-1 text-center text-xs text-ink outline-none transition focus:border-sage focus:ring-2 focus:ring-sage/25"
                />
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">
            The stock total is {unallocatedStock > 0 ? `${unallocatedStock} unallocated unit(s) plus ` : ''}
            the sum of these values. Entering a quantity here never changes existing rows of other products.
          </p>
          {unallocatedStock > 0 && (
            <p className="mt-2 rounded-lg border border-ochre/20 bg-ochre-soft px-3 py-2 text-[11px] leading-relaxed text-ochre">
              This product already has {unallocatedStock} unit(s) that are not assigned to a size. They stay in
              the product total and are not moved into a size automatically. To make them sellable per size,
              assign a quantity to the size you want.
            </p>
          )}
        </fieldset>

        <fieldset className="rounded-xl border border-line bg-cream/40 p-3">
          <legend className={labelClass}>Product image</legend>
          <div className="space-y-3">
            <div>
              <label className="mb-1.5 block text-[11px] text-muted" htmlFor="product-image-file">
                Upload from this computer
              </label>
              <input
                id="product-image-file"
                type="file"
                accept="image/*"
                onChange={handleFile}
                className="w-full text-xs text-muted file:mr-3 file:rounded-full file:border file:border-line file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-forest hover:file:bg-cream"
              />
              <p className="mt-1 text-[11px] text-muted/80">Large photos are resized to 900px wide before saving.</p>
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] text-muted" htmlFor="product-image-url">
                Or use an image URL
              </label>
              <input
                id="product-image-url"
                type="url"
                value={formData.image_url.startsWith('data:') ? '' : formData.image_url}
                onChange={(event) => setFormData({ ...formData, image_url: event.target.value })}
                placeholder="https://example.com/image.jpg"
                className={inputClass}
              />
            </div>

            {formData.image_url && (
              <div className="flex items-center gap-3">
                <img
                  src={formData.image_url}
                  alt="Product preview"
                  className="h-14 w-14 rounded-xl border border-line object-cover"
                />
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, image_url: '' })}
                  className="text-xs font-medium text-clay hover:underline"
                >
                  Remove image
                </button>
              </div>
            )}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
