import React, { useState } from 'react';
import { supabase } from '../../supabaseClient';
import { microButton } from '../ui';
import {
  buildEdgePayload,
  buildGmailUrl,
  buildLowStockEmail,
  buildMailtoUrl,
  sendSupplierNotice
} from '../../lib/supplierNotify';

const clockTime = (date) =>
  date.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });

/**
 * "Notify Supplier" for one low-stock product that has a linked supplier.
 *
 * It shows the supplier name and email next to the button. A click first calls
 * the notify-supplier-low-stock Edge Function. If that function is not
 * deployed or fails, a pre-filled mail draft is opened instead, and two links
 * stay on screen in case the mail app did not open. onNotice(message) shows
 * the result in the page (a toast or a status line).
 */
export default function NotifySupplierButton({ product, supplier, orgName, onNotice }) {
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null);

  const supplierName = supplier?.supplier_name || 'Supplier';
  const email = String(supplier?.email || '').trim();

  const openDraft = (url) => {
    // A mailto link leaves the page open and hands the draft to the mail app.
    try {
      window.location.href = url;
    } catch {
      // A blocked navigation still leaves the draft links visible below.
    }
  };

  const notify = async () => {
    if (busy) return;
    setDraft(null);

    if (!email) {
      onNotice?.(`No email address is on file for ${supplierName}. Add one in Suppliers, then try again.`);
      return;
    }

    setBusy(true);
    const startedAt = new Date();
    const { subject, body } = buildLowStockEmail({ product, supplier, orgName });
    const payload = buildEdgePayload({ product, supplier, orgName });
    const result = await sendSupplierNotice(supabase, payload);
    setBusy(false);

    if (result.sent) {
      const message = `Restock notice sent to ${supplierName} · ${clockTime(new Date())}`;
      console.info(`[${startedAt.toISOString()}] ${message}`, { productId: product?.id, supplierEmail: email });
      onNotice?.(message);
      return;
    }

    // Fallback: the Edge Function is not deployed (or could not send). Prepare
    // a draft in the manager's own mailbox instead.
    console.info(
      `[${startedAt.toISOString()}] Edge Function not used (${result.reason || 'not deployed'}). Opening a restock draft for ${supplierName}.`,
      { productId: product?.id, supplierEmail: email }
    );

    const mailto = buildMailtoUrl(email, subject, body);
    const gmail = buildGmailUrl(email, subject, body);
    setDraft({ mailto, gmail });
    openDraft(mailto);
    onNotice?.(`Restock notice prepared for ${supplierName} · ${clockTime(new Date())}`);
  };

  return (
    <div className="flex flex-col items-start gap-1.5 sm:items-end">
      <div className="text-right text-[11px] leading-snug">
        <p className="font-medium text-ink">{supplierName}</p>
        {email ? (
          <p className="text-muted">{email}</p>
        ) : (
          <p className="text-clay">No email on file</p>
        )}
      </div>

      <button
        type="button"
        onClick={notify}
        disabled={busy || !email}
        className={microButton.warning}
      >
        {busy ? 'Checking…' : 'Notify Supplier'}
      </button>

      {draft && (
        <p role="status" className="text-right text-[10px] leading-relaxed text-muted">
          Draft ready for {supplierName}.{' '}
          <a
            href={draft.mailto}
            className="text-forest underline underline-offset-4 hover:text-forest-deep"
          >
            Email draft
          </a>
          {' · '}
          <a
            href={draft.gmail}
            target="_blank"
            rel="noreferrer"
            className="text-forest underline underline-offset-4 hover:text-forest-deep"
          >
            Open in Gmail
          </a>
        </p>
      )}
    </div>
  );
}
