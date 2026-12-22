import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import Icon from '../components/icons';
import {
  PageHeader,
  Panel,
  SegmentedControl,
  ErrorBanner,
  EmptyState,
  buttonClass,
  selectClass,
  labelClass
} from '../components/ui';
import { formatCurrency, formatNumber } from '../lib/format';
import { csvFilename, downloadCsv } from '../lib/csv';

// ---------------------------------------------------------------------------
// Cube definitions
// ---------------------------------------------------------------------------
const MODES = [
  { id: 'MOLAP', label: 'MOLAP' },
  { id: 'ROLAP', label: 'ROLAP' },
  { id: 'HOLAP', label: 'HOLAP' }
];

const MEASURES = [
  { id: 'grossRevenue', label: 'GROSS REVENUE', title: 'Gross Revenue', kind: 'currency' },
  { id: 'cogs', label: 'COGS', title: 'COGS', kind: 'currency' },
  { id: 'grossProfit', label: 'GROSS PROFIT', title: 'Gross Profit', kind: 'currency' },
  { id: 'profitMargin', label: 'PROFIT MARGIN %', title: 'Profit Margin %', kind: 'percent' },
  { id: 'unitsSold', label: 'UNITS SOLD', title: 'Units Sold', kind: 'count' },
  { id: 'ordersCount', label: 'ORDERS COUNT', title: 'Orders Count', kind: 'count' },
  { id: 'avgOrderValue', label: 'AVG ORDER VALUE', title: 'Avg Order Value', kind: 'currency' }
];

const ROW_AXES = ['Time', 'Category', 'Location', 'Payment', 'Product'];
const COL_AXES = ['Location', 'Category', 'Time', 'Payment'];
const TIME_LEVELS = ['Month', 'Quarter', 'Year'];
const FIXED_YEARS = ['2024', '2025', '2026'];
const PAYMENT_FILTERS = ['All', 'COD', 'GCash'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------------------------------------
// Null-safe dimension helpers
// ---------------------------------------------------------------------------
function paymentOf(method) {
  const raw = String(method ?? '').trim();
  if (!raw) return 'Unspecified';
  const lower = raw.toLowerCase();
  if (lower.includes('gcash')) return 'GCash';
  if (lower === 'cod' || lower.includes('cash on delivery')) return 'COD';
  return raw;
}

function locationOf(address) {
  const raw = String(address ?? '').trim();
  if (!raw) return 'Unspecified';
  const parts = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const named = parts.filter((part) => !/^\d+$/.test(part));
  if (named.length === 0) return 'Unspecified';
  const city = named.find((part) => /\bcity\b/i.test(part));
  if (city) return city;
  return named[named.length - 1];
}

function categoryOf(product, item) {
  const fromItem = Array.isArray(item?.categories) ? item.categories.filter(Boolean).join(', ') : item?.category;
  const raw = product?.category || fromItem;
  const text = String(raw ?? '').trim();
  return text || 'Uncategorized';
}

function toNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// A missing, null, zero or non-numeric cost price means the product has no
// usable cost. Such lines add zero to COGS and are reported below the matrix.
function hasCostPrice(value) {
  if (value === null || value === undefined || value === '') return false;
  const n = Number(value);
  return Number.isFinite(n) && n > 0;
}

function costPriceOf(...candidates) {
  for (const candidate of candidates) {
    if (hasCostPrice(candidate)) return Number(candidate);
  }
  return 0;
}

function productIdOf(source) {
  if (!source || typeof source !== 'object') return null;
  const raw = source.product_id ?? source.id;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function findSnapshotMatch(snapshot, name) {
  const target = String(name ?? '').trim().toLowerCase();
  if (!target) return null;
  return (
    snapshot.find((item) => String(item?.name ?? '').trim().toLowerCase() === target) || null
  );
}

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function timeKey(date, level) {
  if (!date) return 'Unknown';
  const year = date.getFullYear();
  if (level === 'Year') return String(year);
  if (level === 'Quarter') return `${year}-Q${Math.floor(date.getMonth() / 3) + 1}`;
  return `${year}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function timeLabel(key, level) {
  if (level === 'Year' || key === 'Unknown') return key;
  if (level === 'Quarter') {
    const [year, quarter] = key.split('-');
    return `${quarter} ${year}`;
  }
  const [year, month] = key.split('-');
  const name = MONTH_NAMES[Number(month) - 1];
  return name ? `${name} ${year}` : key;
}

function dimensionKey(fact, axis, level) {
  switch (axis) {
    case 'Time':
      return timeKey(fact.date, level);
    case 'Category':
      return fact.category || 'Uncategorized';
    case 'Location':
      return fact.location || 'Unspecified';
    case 'Payment':
      return fact.payment || 'Unspecified';
    case 'Product':
      return fact.product || 'Unassigned';
    default:
      return 'All';
  }
}

function dimensionLabel(key, axis, level) {
  return axis === 'Time' ? timeLabel(key, level) : key;
}

function axisTitle(axis, level) {
  return axis === 'Time' ? `Time (${level})` : axis;
}

// ---------------------------------------------------------------------------
// Fact building: one row per order line, with a snapshot fallback when the
// relational order_items rows are not readable (for example before migration).
// Cancelled orders never become facts.
// ---------------------------------------------------------------------------
function buildCubeRows(orders, orderItems, products) {
  const productById = new Map();
  for (const product of products) {
    if (product?.id != null) productById.set(Number(product.id), product);
  }

  const itemsByOrder = new Map();
  for (const line of orderItems) {
    if (line?.order_id == null) continue;
    const id = Number(line.order_id);
    if (!itemsByOrder.has(id)) itemsByOrder.set(id, []);
    itemsByOrder.get(id).push(line);
  }

  const facts = [];

  for (const order of orders) {
    if (!order || order.status === 'Cancelled') continue;

    const orderId = order.id;
    const date = toDate(order.created_at);
    const payment = paymentOf(order.payment_method);
    const location = locationOf(order.address);
    const base = {
      orderId,
      date,
      year: date ? String(date.getFullYear()) : '',
      payment,
      location
    };

    const lines = itemsByOrder.get(Number(orderId));
    const snapshot = Array.isArray(order.items) ? order.items : [];

    if (lines && lines.length > 0) {
      for (const line of lines) {
        // order_items.product_id is the primary join. When a legacy line lost
        // its product_id (ON DELETE SET NULL), recover the id from the order
        // snapshot by product name so the cost join still works.
        let product = null;
        let snapshotMatch = null;
        const directId = productIdOf({ product_id: line.product_id });
        if (directId !== null) product = productById.get(directId) || null;
        if (!product) {
          snapshotMatch = findSnapshotMatch(snapshot, line.name);
          const fallbackId = productIdOf(snapshotMatch);
          if (fallbackId !== null) product = productById.get(fallbackId) || null;
        }
        const quantity = Math.max(0, toNumber(line.quantity));
        const unitPrice = toNumber(line.unit_price ?? product?.price);
        const rawCost = product?.cost_price ?? line?.cost_price;
        const unitCost = costPriceOf(rawCost);
        const revenue = quantity * unitPrice;
        const cogs = quantity * unitCost;
        facts.push({
          ...base,
          product: String(line.name || product?.name || 'Unassigned').trim() || 'Unassigned',
          // The order snapshot still names the category when the product row
          // is gone, so a legacy line is not filed as Uncategorized.
          category: categoryOf(product, snapshotMatch),
          quantity,
          revenue,
          cogs,
          costMissing: quantity > 0 && !hasCostPrice(rawCost)
        });
      }
    } else if (snapshot.length > 0) {
      for (const item of snapshot) {
        if (!item || typeof item !== 'object') continue;
        const product = (() => {
          const id = productIdOf(item);
          if (id !== null) {
            const match = productById.get(id);
            if (match) return match;
          }
          const byName = [...productById.values()].find(
            (candidate) =>
              String(candidate?.name ?? '').trim().toLowerCase() ===
              String(item.name ?? '').trim().toLowerCase()
          );
          return byName || null;
        })();
        const quantity = Math.max(0, toNumber(item.quantity));
        const unitPrice = toNumber(item.price ?? item.unit_price ?? product?.price);
        const rawCost = product?.cost_price ?? item?.cost_price;
        const unitCost = costPriceOf(rawCost);
        const revenue = quantity * unitPrice;
        const cogs = quantity * unitCost;
        facts.push({
          ...base,
          product: String(item.name || product?.name || 'Unassigned').trim() || 'Unassigned',
          category: categoryOf(product, item),
          quantity,
          revenue,
          cogs,
          costMissing: quantity > 0 && !hasCostPrice(rawCost)
        });
      }
    } else {
      // No readable lines: keep the order header so revenue and order counts
      // still match the order total.
      facts.push({
        ...base,
        product: 'Unassigned',
        category: 'Uncategorized',
        quantity: 0,
        revenue: toNumber(order.total_amount),
        cogs: 0,
        costMissing: false
      });
    }
  }

  return facts;
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------
function emptyAgg() {
  return { revenue: 0, cogs: 0, units: 0, orderIds: new Set() };
}

function addFact(agg, fact) {
  agg.revenue += fact.revenue;
  agg.cogs += fact.cogs;
  agg.units += fact.quantity;
  agg.orderIds.add(fact.orderId);
}

function measureValue(agg, measureId) {
  if (!agg) return null;
  const revenue = agg.revenue;
  const profit = revenue - agg.cogs;
  const orders = agg.orderIds.size;

  switch (measureId) {
    case 'grossRevenue':
      return revenue;
    case 'cogs':
      return agg.cogs;
    case 'grossProfit':
      return profit;
    case 'profitMargin':
      return revenue > 0 ? (profit / revenue) * 100 : null;
    case 'unitsSold':
      return agg.units;
    case 'ordersCount':
      return orders;
    case 'avgOrderValue':
      return orders > 0 ? revenue / orders : 0;
    default:
      return null;
  }
}

function formatMeasure(value, measure) {
  if (value === null || value === undefined) return '—';
  if (measure.kind === 'percent') return `${value.toFixed(1)}%`;
  if (measure.kind === 'count') return formatNumber(value);
  return formatCurrency(value);
}

function clockTime(date) {
  return date.toLocaleTimeString('en-PH', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function OlapCube() {
  const logId = useRef(0);

  const [orders, setOrders] = useState([]);
  const [orderItems, setOrderItems] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [mode, setMode] = useState('HOLAP');
  const [measureId, setMeasureId] = useState('grossRevenue');
  const [rowAxis, setRowAxis] = useState('Time');
  const [colAxis, setColAxis] = useState('Location');
  const [timeLevel, setTimeLevel] = useState('Month');

  const [sliceYear, setSliceYear] = useState('All');
  const [diceCategory, setDiceCategory] = useState('All');
  const [diceLocation, setDiceLocation] = useState('All');
  const [dicePayment, setDicePayment] = useState('All');

  const [log, setLog] = useState([]);

  const addLog = useCallback((action, details) => {
    logId.current += 1;
    const entry = { id: logId.current, action, details, time: new Date() };
    setLog((current) => [entry, ...current].slice(0, 60));
  }, []);

  const fetchCube = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    try {
      const [ordersResult, itemsResult, productsResult] = await Promise.all([
        supabase
          .from('orders')
          .select(
            'id, order_number, created_at, status, payment_method, customer_name, address, total_amount, items'
          )
          .order('created_at', { ascending: false }),
        supabase.from('order_items').select('order_id, product_id, name, quantity, unit_price'),
        supabase.from('products').select('id, name, category, cost_price')
      ]);

      if (ordersResult.error) throw ordersResult.error;
      if (productsResult.error) throw productsResult.error;

      if (itemsResult.error) {
        // The order line snapshot still carries name, price and category, so
        // the cube keeps working with COGS at zero for unmatched products.
        console.warn('Could not load order_items; using the order snapshot instead:', itemsResult.error.message);
      }

      const nextOrders = ordersResult.data || [];
      const nextItems = itemsResult.error ? [] : itemsResult.data || [];
      const nextProducts = productsResult.data || [];

      setOrders(nextOrders);
      setOrderItems(nextItems);
      setProducts(nextProducts);

      const facts = buildCubeRows(nextOrders, nextItems, nextProducts);
      const cancelled = nextOrders.filter((order) => order?.status === 'Cancelled').length;
      addLog(
        'Refresh',
        `Loaded ${facts.length} fact rows from ${nextOrders.length} orders (${cancelled} Cancelled excluded)`
      );
    } catch (error) {
      setLoadError(error?.message || 'The cube data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [addLog]);

  useEffect(() => {
    fetchCube();
  }, [fetchCube]);

  const allFacts = useMemo(
    () => buildCubeRows(orders, orderItems, products),
    [orders, orderItems, products]
  );

  const categoryOptions = useMemo(() => {
    const values = new Set(allFacts.map((fact) => fact.category).filter(Boolean));
    return [...values].sort((a, b) => a.localeCompare(b));
  }, [allFacts]);

  const locationOptions = useMemo(() => {
    const values = new Set(allFacts.map((fact) => fact.location).filter(Boolean));
    return [...values].sort((a, b) => a.localeCompare(b));
  }, [allFacts]);

  const yearOptions = useMemo(() => {
    const values = new Set(FIXED_YEARS);
    for (const fact of allFacts) {
      if (fact.year) values.add(fact.year);
    }
    return [...values].sort((a, b) => a.localeCompare(b));
  }, [allFacts]);

  const filteredFacts = useMemo(
    () =>
      allFacts.filter((fact) => {
        if (sliceYear !== 'All' && fact.year !== sliceYear) return false;
        if (diceCategory !== 'All' && fact.category !== diceCategory) return false;
        if (diceLocation !== 'All' && fact.location !== diceLocation) return false;
        if (dicePayment !== 'All' && fact.payment !== dicePayment) return false;
        return true;
      }),
    [allFacts, sliceYear, diceCategory, diceLocation, dicePayment]
  );

  const cube = useMemo(() => {
    const cells = new Map();
    const rowTotals = new Map();
    const colTotals = new Map();
    const rowKeys = new Set();
    const colKeys = new Set();
    const grand = emptyAgg();

    for (const fact of filteredFacts) {
      const rowKey = dimensionKey(fact, rowAxis, timeLevel);
      const colKey = dimensionKey(fact, colAxis, timeLevel);
      rowKeys.add(rowKey);
      colKeys.add(colKey);

      const cellKey = `${rowKey}\u0000${colKey}`;
      if (!cells.has(cellKey)) cells.set(cellKey, emptyAgg());
      addFact(cells.get(cellKey), fact);

      if (!rowTotals.has(rowKey)) rowTotals.set(rowKey, emptyAgg());
      addFact(rowTotals.get(rowKey), fact);

      if (!colTotals.has(colKey)) colTotals.set(colKey, emptyAgg());
      addFact(colTotals.get(colKey), fact);

      addFact(grand, fact);
    }

    const sortKeys = (keys) => [...keys].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    return {
      rows: sortKeys(rowKeys),
      cols: sortKeys(colKeys),
      cells,
      rowTotals,
      colTotals,
      grand
    };
  }, [filteredFacts, rowAxis, colAxis, timeLevel]);

  const measure = useMemo(
    () => MEASURES.find((item) => item.id === measureId) || MEASURES[0],
    [measureId]
  );

  const intersectionLabel = `${axisTitle(rowAxis, timeLevel)} × ${axisTitle(colAxis, timeLevel)} · ${measure.title}`;

  const cellValue = (agg) => formatMeasure(measureValue(agg, measure.id), measure);
  const cardValue = (item) => formatMeasure(measureValue(cube.grand, item.id), item);

  const missingCostLines = useMemo(
    () => filteredFacts.filter((fact) => fact.costMissing).length,
    [filteredFacts]
  );
  const rowLabel = (key) => dimensionLabel(key, rowAxis, timeLevel);
  const colLabel = (key) => dimensionLabel(key, colAxis, timeLevel);

  const handleMeasure = (nextId) => {
    setMeasureId(nextId);
  };

  const handlePivot = () => {
    const nextRow = colAxis;
    const nextCol = rowAxis;
    setRowAxis(nextRow);
    setColAxis(nextCol);
    addLog('Pivot', `Pivot axes: ${rowAxis} × ${colAxis} → ${nextRow} × ${nextCol}`);
  };

  const handleRollUp = () => {
    const index = TIME_LEVELS.indexOf(timeLevel);
    if (index < 0 || index >= TIME_LEVELS.length - 1) return;
    const next = TIME_LEVELS[index + 1];
    setTimeLevel(next);
    addLog('Roll-Up', `Time hierarchy rolled up: ${timeLevel} → ${next}`);
  };

  const handleDrillDown = () => {
    const index = TIME_LEVELS.indexOf(timeLevel);
    if (index <= 0) return;
    const next = TIME_LEVELS[index - 1];
    setTimeLevel(next);
    addLog('Drill-Down', `Time hierarchy drilled down: ${timeLevel} → ${next}`);
  };

  const handleSliceYear = (value) => {
    setSliceYear(value);
    addLog('Slice', `Slice Year → ${value}`);
  };

  const handleDiceCategory = (value) => {
    setDiceCategory(value);
    addLog('Dice', `Dice Category → ${value}`);
  };

  const handleDiceLocation = (value) => {
    setDiceLocation(value);
    addLog('Dice', `Dice City / Location → ${value}`);
  };

  const handleDicePayment = (value) => {
    setDicePayment(value);
    addLog('Dice', `Dice Payment → ${value}`);
  };

  const handleRefresh = () => {
    fetchCube();
  };

  const handleExportCsv = () => {
    if (filteredFacts.length === 0) return;

    const rows = [
      [intersectionLabel, ...cube.cols.map((key) => colLabel(key)), 'Total'],
      ...cube.rows.map((rowKey) => [
        rowLabel(rowKey),
        ...cube.cols.map((colKey) => cellValue(cube.cells.get(`${rowKey}\u0000${colKey}`))),
        cellValue(cube.rowTotals.get(rowKey))
      ]),
      ['Total', ...cube.cols.map((colKey) => cellValue(cube.colTotals.get(colKey))), cellValue(cube.grand)]
    ];

    const exported = downloadCsv(csvFilename('oasis-olap-cube', measure.id), rows);
    if (exported) {
      addLog(
        'Export CSV',
        `Exported ${cube.rows.length} rows × ${cube.cols.length} columns · ${measure.title} · ${filteredFacts.length} fact rows`
      );
    }
  };

  const timeAtTop = timeLevel === 'Year';
  const timeAtBottom = timeLevel === 'Month';

  if (loading && orders.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="MULTIDIMENSIONAL HYPERCUBE"
          title="OLAP Sales Cube"
          description="Slice, dice, roll-up, drill-down, and pivot across hierarchies and measures."
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-7">
          {MEASURES.map((item) => (
            <div key={item.id} className="h-24 animate-pulse rounded-2xl border border-line bg-white" />
          ))}
        </div>
        <div className="h-80 animate-pulse rounded-2xl border border-line bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="MULTIDIMENSIONAL HYPERCUBE"
        title="OLAP Sales Cube"
        description="Slice, dice, roll-up, drill-down, and pivot across hierarchies and measures."
        actions={
          <>
            <SegmentedControl
              options={MODES}
              value={mode}
              onChange={setMode}
              ariaLabel="Cube storage mode"
            />
            <button type="button" onClick={handleRefresh} className={buttonClass.secondary} disabled={loading}>
              <Icon name="refresh" className="h-4 w-4" />
              {loading ? 'Refreshing…' : 'REFRESH CUBE'}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className={buttonClass.primary}
              disabled={filteredFacts.length === 0}
            >
              <Icon name="download" className="h-4 w-4" />
              EXPORT CSV
            </button>
          </>
        }
      />

      {loadError && <ErrorBanner message={`Could not load cube data: ${loadError}`} onRetry={fetchCube} />}

      {/* Measure cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-7">
        {MEASURES.map((item) => {
          const active = item.id === measureId;
          const total = cardValue(item);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleMeasure(item.id)}
              aria-pressed={active}
              className={`rounded-2xl border p-4 text-left transition ${
                active
                  ? 'border-forest bg-forest text-cream shadow-card'
                  : 'border-line bg-white text-ink shadow-card hover:border-sand-deep hover:bg-cream/60'
              }`}
            >
              <span
                className={`block text-[10px] font-semibold uppercase tracking-[0.16em] ${
                  active ? 'text-cream/65' : 'text-muted'
                }`}
              >
                {item.label}
              </span>
              <span className="mt-2 block font-display text-xl leading-none tracking-tight">
                {total}
              </span>
            </button>
          );
        })}
      </div>

      {/* Axis and slice/dice controls */}
      <Panel
        title="Cube controls"
        description="Choose the axes, adjust the time hierarchy, and filter the fact rows."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-6">
          <label className="block">
            <span className={labelClass}>Row Axis</span>
            <select
              value={rowAxis}
              onChange={(event) => setRowAxis(event.target.value)}
              className={selectClass}
              aria-label="Row axis"
            >
              {ROW_AXES.map((axis) => (
                <option key={axis} value={axis}>
                  {axis}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className={labelClass}>Column Axis</span>
            <select
              value={colAxis}
              onChange={(event) => setColAxis(event.target.value)}
              className={selectClass}
              aria-label="Column axis"
            >
              {COL_AXES.map((axis) => (
                <option key={axis} value={axis}>
                  {axis}
                </option>
              ))}
              {colAxis === 'Product' && <option value="Product">Product</option>}
            </select>
          </label>

          <label className="block">
            <span className={labelClass}>Slice Year</span>
            <select
              value={sliceYear}
              onChange={(event) => handleSliceYear(event.target.value)}
              className={selectClass}
              aria-label="Slice by year"
            >
              <option value="All">All ({FIXED_YEARS[0]}–{FIXED_YEARS[FIXED_YEARS.length - 1]})</option>
              {yearOptions.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className={labelClass}>Dice Category</span>
            <select
              value={diceCategory}
              onChange={(event) => handleDiceCategory(event.target.value)}
              className={selectClass}
              aria-label="Dice by category"
            >
              <option value="All">All</option>
              {categoryOptions.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className={labelClass}>Dice City / Location</span>
            <select
              value={diceLocation}
              onChange={(event) => handleDiceLocation(event.target.value)}
              className={selectClass}
              aria-label="Dice by city or location"
            >
              <option value="All">All</option>
              {locationOptions.map((location) => (
                <option key={location} value={location}>
                  {location}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className={labelClass}>Dice Payment</span>
            <select
              value={dicePayment}
              onChange={(event) => handleDicePayment(event.target.value)}
              className={selectClass}
              aria-label="Dice by payment method"
            >
              {PAYMENT_FILTERS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line-soft pt-4">
          <button type="button" onClick={handlePivot} className={buttonClass.secondary}>
            PIVOT AXES
          </button>
          <button
            type="button"
            onClick={handleRollUp}
            className={buttonClass.secondary}
            disabled={timeAtTop}
            title={timeAtTop ? 'Already at the Year level' : 'Roll up Month → Quarter → Year'}
          >
            <Icon name="arrowUp" className="h-4 w-4" />
            ROLL-UP
          </button>
          <button
            type="button"
            onClick={handleDrillDown}
            className={buttonClass.secondary}
            disabled={timeAtBottom}
            title={timeAtBottom ? 'Already at the Month level' : 'Drill down Year → Quarter → Month'}
          >
            <Icon name="arrowDown" className="h-4 w-4" />
            DRILL-DOWN
          </button>
          <span className="ml-auto text-[11px] text-muted">
            Time hierarchy: <span className="font-medium text-forest">{timeLevel}</span>
          </span>
        </div>
      </Panel>

      {/* Cross-tab matrix */}
      <Panel
        title={intersectionLabel}
        description={`${formatNumber(filteredFacts.length)} fact rows · Cancelled orders excluded from revenue and profit · ${mode} mode`}
      >
        {cube.rows.length === 0 || cube.cols.length === 0 ? (
          <EmptyState
            icon="cube"
            title="No facts match this slice"
            description="Change the Slice or Dice filters, or place a non-cancelled order in the storefront."
          />
        ) : (
          <div className="w-full overflow-x-auto rounded-xl border border-line">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-cream/80 text-[10px] uppercase tracking-[0.12em] text-muted">
                <tr>
                  <th className="sticky left-0 z-10 whitespace-nowrap border-b border-r border-line bg-cream px-3 py-2.5 font-semibold">
                    {axisTitle(rowAxis, timeLevel)} \ {axisTitle(colAxis, timeLevel)}
                  </th>
                  {cube.cols.map((colKey) => (
                    <th key={colKey} className="whitespace-nowrap border-b border-line px-3 py-2.5 text-right font-semibold">
                      {colLabel(colKey)}
                    </th>
                  ))}
                  <th className="whitespace-nowrap border-b border-l border-line bg-cream px-3 py-2.5 text-right font-semibold text-forest">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {cube.rows.map((rowKey) => (
                  <tr key={rowKey} className="hover:bg-cream/40">
                    <th className="sticky left-0 z-10 whitespace-nowrap border-r border-line bg-white px-3 py-2.5 text-left font-medium text-ink">
                      {rowLabel(rowKey)}
                    </th>
                    {cube.cols.map((colKey) => {
                      const agg = cube.cells.get(`${rowKey}\u0000${colKey}`);
                      return (
                        <td key={colKey} className="whitespace-nowrap px-3 py-2.5 text-right text-ink">
                          {agg ? cellValue(agg) : '—'}
                        </td>
                      );
                    })}
                    <td className="whitespace-nowrap border-l border-line bg-cream/40 px-3 py-2.5 text-right font-medium text-forest">
                      {cellValue(cube.rowTotals.get(rowKey))}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-line bg-cream/70 text-forest">
                <tr>
                  <th className="sticky left-0 z-10 whitespace-nowrap border-r border-line bg-cream px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-[0.12em]">
                    Total
                  </th>
                  {cube.cols.map((colKey) => (
                    <td key={colKey} className="whitespace-nowrap px-3 py-2.5 text-right font-semibold">
                      {cellValue(cube.colTotals.get(colKey))}
                    </td>
                  ))}
                  <td className="whitespace-nowrap border-l border-line px-3 py-2.5 text-right font-semibold">
                    {cellValue(cube.grand)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        {missingCostLines > 0 && (
          <p className="mt-3 border-l-2 border-sand-deep pl-2.5 text-[11px] leading-relaxed text-muted">
            COGS note: {formatNumber(missingCostLines)} sold{' '}
            {missingCostLines === 1 ? 'line has' : 'lines have'} no product cost price, so COGS
            counts {'₱'}0.00 for {missingCostLines === 1 ? 'it' : 'them'}. Set the cost price in the
            product catalogue to include these lines in COGS, gross profit, and profit margin.
          </p>
        )}
      </Panel>

      {/* Operation log */}
      <Panel
        title="OLAP Operation Log"
        description="Newest first. Each slice, dice, pivot, hierarchy step, refresh and export is recorded."
      >
        {log.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">No operations yet.</p>
        ) : (
          <ol className="divide-y divide-line-soft">
            {log.map((entry) => (
              <li key={entry.id} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="w-24 shrink-0 font-mono text-[11px] text-muted">{clockTime(entry.time)}</span>
                <span className="inline-flex w-fit shrink-0 rounded-full border border-forest/15 bg-forest-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-forest">
                  {entry.action}
                </span>
                <span className="min-w-0 break-words text-xs text-ink">{entry.details}</span>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}
