import React from 'react';
import { Modal, StatusPill, buttonClass } from '../ui';
import BrandLogo from '../BrandLogo';
import Icon from '../icons';
import { formatCurrency, formatDateTime, paymentStatusLabel, paymentToneClass } from '../../lib/format';

/**
 * Read-only customer receipt. It mirrors the Oasis House receipt layout from
 * Admin -> Sales & Transactions, but never shows admin-only controls (status
 * dropdowns, admin notes, cancellation actions).
 */
export default function OrderReceiptModal({ order, customer, onClose }) {
  if (!order) return null;

  const payment = paymentStatusLabel(order);
  const items = Array.isArray(order.items) ? order.items : [];
  const itemCount = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);

  const name = order.customer_name || customer?.name || '—';
  const email = order.customer_email || customer?.email || '';
  const phone = order.phone || customer?.phone || '';
  const address = order.address || customer?.address || '';
  const cancelledAt = order.cancelled_at || '';
  const cancelReason = order.cancellation_reason || '';
  const isCancelled = order.status === 'Cancelled';

  return (
    <Modal
      title={`Receipt ${order.order_number || `#${order.id}`}`}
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
            <p className="mt-1 font-medium text-ink">{name}</p>
            {email && <p className="text-xs text-muted">{email}</p>}
            {phone && <p className="text-xs text-muted">{phone}</p>}
            {address && <p className="mt-1 text-xs leading-relaxed text-muted">{address}</p>}
          </div>
          <div className="sm:text-right">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Status</p>
            <div className="mt-1 flex flex-wrap gap-2 sm:justify-end">
              <StatusPill status={order.status || 'Pending'} />
              <span
                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${paymentToneClass(payment.tone)}`}
              >
                {order.payment_method || '—'} · {payment.label}
              </span>
            </div>
            {order.payment_reference && (
              <p className="mt-2 text-[11px] text-muted">
                GCash reference: <span className="font-mono text-ink">{order.payment_reference}</span>
              </p>
            )}
            {order.paid_at && (
              <p className="text-[11px] text-muted">Paid {formatDateTime(order.paid_at)}</p>
            )}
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
                items.map((item, index) => {
                  const quantity = Number(item.quantity) || 0;
                  const price = Number(item.price) || 0;
                  return (
                    <tr key={`${item.name || 'item'}-${index}`}>
                      <td className="px-3 py-2 font-medium text-ink">{item.name || 'Item'}</td>
                      <td className="px-3 py-2 text-muted">
                        {item.selectedSize || item.size || '—'}
                      </td>
                      <td className="px-3 py-2 text-muted">
                        {item.color || item.variant || '—'}
                      </td>
                      <td className="px-3 py-2 text-center text-ink/80">{quantity}</td>
                      <td className="px-3 py-2 text-right text-muted">{formatCurrency(price)}</td>
                      <td className="px-3 py-2 text-right font-medium text-ink">
                        {formatCurrency(price * quantity)}
                      </td>
                    </tr>
                  );
                })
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
          <p className="font-display text-2xl leading-none text-ink">
            {formatCurrency(order.total_amount)}
          </p>
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted">Total</p>
        </div>

        {isCancelled && (
          <div className="rounded-xl border border-clay/20 bg-clay-soft px-3 py-2.5 text-[11px] leading-relaxed text-clay">
            {cancelledAt ? `Cancelled ${formatDateTime(cancelledAt)}` : 'This order was cancelled.'}
            {cancelReason ? ` — “${cancelReason}”` : ''}
          </div>
        )}
      </div>
    </Modal>
  );
}
