// Low-stock supplier notice: the pure parts (who is eligible, the email text,
// the draft links) plus the Edge Function call. Keeping them here means the
// same rules run in Inventory and on the Dashboard, and can be tested in Node.
import { LOW_STOCK, formatDateTime } from './format.js';

// One threshold for the whole house. It matches the stock label the rest of
// the admin screens use, so "low stock" means the same number everywhere.
export const NOTIFY_STOCK_THRESHOLD = LOW_STOCK;

// Suggested units to ask the supplier for. The manager can change the number
// in the draft before sending.
export const SUGGESTED_RESTOCK = 10;

export const EDGE_FUNCTION_NAME = 'notify-supplier-low-stock';

/** Stock at or below the threshold, including zero. */
export function isLowStock(product) {
  return Number(product?.stock ?? 0) <= NOTIFY_STOCK_THRESHOLD;
}

/** Low stock and linked to a supplier: the two rules for "Notify Supplier". */
export function canNotifySupplier(product) {
  return Boolean(product) && isLowStock(product) && product.supplier_id != null && product.supplier_id !== '';
}

/** Subject and body of the restock request email. */
export function buildLowStockEmail({
  product,
  supplier,
  orgName = 'Oasis House',
  restockQuantity = SUGGESTED_RESTOCK,
  now = new Date()
}) {
  const productName = String(product?.name || 'Product');
  const currentStock = Number(product?.stock) || 0;
  const supplierName = String(supplier?.supplier_name || 'Supplier');
  const quantity = Math.max(1, Math.floor(Number(restockQuantity) || SUGGESTED_RESTOCK));

  const subject = `Low Stock Restock Request: ${productName} - Oasis House`;

  const lines = [
    `Dear ${supplierName} team,`,
    '',
    `Our stock of ${productName} is running low. Please arrange a restock.`,
    '',
    'Product details',
    `- Product: ${productName}`
  ];
  if (product?.sku) lines.push(`- SKU: ${product.sku}`);
  if (product?.category) lines.push(`- Category: ${product.category}`);
  lines.push(
    `- Current stock: ${currentStock} pcs (low-stock threshold: ${NOTIFY_STOCK_THRESHOLD} pcs)`,
    `- Requested restock quantity: ${quantity} pcs`,
    '',
    'Please confirm availability and the expected delivery date.',
    '',
    'Thank you,',
    orgName,
    formatDateTime(now)
  );

  return { subject, body: lines.join('\n'), restockQuantity: quantity };
}

/** mailto: link with an encoded subject and body. */
export function buildMailtoUrl(to, subject, body) {
  return `mailto:${encodeURIComponent(to || '')}?subject=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(body || '')}`;
}

/** Gmail compose link, for a machine with no mail app set up. */
export function buildGmailUrl(to, subject, body) {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to || '')}&su=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(body || '')}`;
}

/** The exact body sent to the Edge Function. */
export function buildEdgePayload({ product, supplier, orgName = 'Oasis House' }) {
  return {
    product_id: product?.id ?? null,
    product_name: String(product?.name || ''),
    current_stock: Number(product?.stock) || 0,
    supplier_name: String(supplier?.supplier_name || ''),
    supplier_email: String(supplier?.email || ''),
    org_name: String(orgName || 'Oasis House')
  };
}

/**
 * Calls the notify-supplier-low-stock Edge Function. Never throws: a function
 * that is not deployed, a network failure or an email error all come back as
 * { sent: false, reason } so the caller can fall back to a mail draft.
 */
export async function sendSupplierNotice(client, payload) {
  if (!client?.functions?.invoke) {
    return { sent: false, reason: 'Edge Functions are not available.' };
  }

  try {
    const { data, error } = await client.functions.invoke(EDGE_FUNCTION_NAME, { body: payload });

    if (error) return { sent: false, reason: error.message || 'The Edge Function returned an error.' };
    if (data && (data.error || data.sent === false || data.ok === false)) {
      return { sent: false, reason: data.error || 'The Edge Function did not send the email.' };
    }

    return { sent: true, data };
  } catch (failure) {
    return { sent: false, reason: failure?.message || 'The Edge Function could not be reached.' };
  }
}
