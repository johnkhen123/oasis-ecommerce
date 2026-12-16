import React, { useEffect, useRef, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { formatCurrency } from '../../lib/format';
import { CloseIcon } from './icons';

const GCASH_BLUE = '#007DFE';
const DEFAULT_PHONE = '09262007164';

function cleanPhone(value) {
  return String(value || '').replace(/\D/g, '').slice(0, 11);
}

function validPhone(value) {
  return /^09\d{9}$/.test(value);
}

/** 13-digit GCash reference number. */
function makeReference() {
  const bytes = new Uint8Array(13);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => String(b % 10)).join('');
}

/**
 * GCash checkout portal shown after a GCash order is created.
 * Step 1: mobile number. Step 2: 4-digit MPIN. Then the order is marked
 * Settled in Supabase and onPaid(reference) moves the bag to the receipt.
 */
export default function GcashPaymentModal({ order, defaultPhone, onCancel, onPaid }) {
  const [step, setStep] = useState('phone');
  const [phone, setPhone] = useState(() => {
    const cleaned = cleanPhone(defaultPhone);
    return validPhone(cleaned) ? cleaned : DEFAULT_PHONE;
  });
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [processing, setProcessing] = useState(false);
  const pinRef = useRef(null);

  useEffect(() => {
    if (step === 'pin') pinRef.current?.focus();
  }, [step]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !processing) onCancel();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onCancel, processing]);

  if (!order) return null;

  const amount = formatCurrency(order.total);

  const handlePhoneNext = (event) => {
    event.preventDefault();
    setError('');
    if (!validPhone(phone)) {
      setError('Enter a valid 11-digit GCash mobile number (09XXXXXXXXX).');
      return;
    }
    setStep('pin');
  };

  const handlePay = async (event) => {
    event.preventDefault();
    if (processing) return;
    setError('');

    if (!/^\d{4}$/.test(pin)) {
      setError('Enter your 4-digit MPIN.');
      return;
    }

    setProcessing(true);
    const reference = makeReference();

    try {
      // Brief processing state, like the real GCash confirmation.
      await new Promise((resolve) => window.setTimeout(resolve, 1100));

      const { data, error: rpcError } = await supabase.rpc('confirm_gcash_payment', {
        p_order_id: order.orderId,
        p_reference: reference
      });

      if (rpcError) {
        const missing = /confirm_gcash_payment|schema cache|does not exist|PGRST202/i.test(rpcError.message || '');
        throw new Error(
          missing
            ? 'Payment confirmation is not available on this database yet. Apply migration 20261216000100_gcash_payment_confirmation.sql, then try again.'
            : rpcError.message || 'The payment could not be confirmed.'
        );
      }

      onPaid({
        reference: data?.payment_reference || reference,
        paidAt: data?.paid_at || new Date().toISOString()
      });
    } catch (failure) {
      setProcessing(false);
      setError(failure.message || 'The payment could not be confirmed. Please try again.');
    }
  };

  return (
    <div className="fixed inset-0 z-[80] overflow-y-auto" role="presentation">
      <div
        className="fixed inset-0"
        style={{ backgroundColor: GCASH_BLUE }}
        aria-hidden="true"
      />
      <div className="relative flex min-h-full items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label="GCash payment"
          className="relative w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl"
        >
          <div className="flex items-center justify-between px-5 py-4 text-white" style={{ backgroundColor: GCASH_BLUE }}>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] opacity-80">GCash Checkout</p>
              <h2 className="mt-0.5 text-lg font-bold">OASIS HOUSE</h2>
            </div>
            <button
              type="button"
              onClick={onCancel}
              disabled={processing}
              aria-label="Cancel payment"
              className="rounded-full p-1.5 text-white/90 transition hover:bg-white/15 disabled:opacity-50"
            >
              <CloseIcon />
            </button>
          </div>

          <div className="border-b border-slate-100 bg-slate-50 px-5 py-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Merchant</span>
              <span className="font-semibold text-slate-800">OASIS HOUSE</span>
            </div>
            <div className="mt-1.5 flex items-center justify-between">
              <span className="text-slate-500">Order Number</span>
              <span className="font-medium text-slate-800">{order.orderNumber}</span>
            </div>
            <div className="mt-3 flex items-end justify-between border-t border-slate-200 pt-3">
              <span className="text-slate-500">Amount Due</span>
              <span className="text-2xl font-bold" style={{ color: GCASH_BLUE }}>
                {amount}
              </span>
            </div>
          </div>

          <div className="px-5 py-5">
            {processing ? (
              <div className="py-6 text-center">
                <span
                  className="mx-auto block h-10 w-10 animate-spin rounded-full border-4 border-slate-200"
                  style={{ borderTopColor: GCASH_BLUE }}
                  aria-hidden="true"
                />
                <p className="mt-4 text-sm font-semibold text-slate-800">Processing GCash payment...</p>
                <p className="mt-1 text-xs text-slate-500">Please wait. Do not close this window.</p>
              </div>
            ) : step === 'phone' ? (
              <form onSubmit={handlePhoneNext} className="space-y-4">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em]" style={{ color: GCASH_BLUE }}>
                    Step 1 of 2
                  </p>
                  <label htmlFor="gcash-phone" className="mt-1 block text-sm font-semibold text-slate-800">
                    GCash mobile number
                  </label>
                  <input
                    id="gcash-phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    autoFocus
                    value={phone}
                    onChange={(event) => setPhone(cleanPhone(event.target.value))}
                    placeholder="09XXXXXXXXX"
                    className="mt-2 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-base tracking-wide text-slate-900 outline-none focus:border-[#007DFE]"
                  />
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                    We will send a payment prompt to this GCash account.
                  </p>
                </div>

                {error && (
                  <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  className="w-full rounded-lg py-3 text-sm font-bold text-white transition hover:brightness-95"
                  style={{ backgroundColor: GCASH_BLUE }}
                >
                  Next
                </button>
                <button
                  type="button"
                  onClick={onCancel}
                  className="block w-full text-center text-xs font-medium text-slate-500 underline underline-offset-4 hover:text-slate-700"
                >
                  Cancel payment
                </button>
              </form>
            ) : (
              <form onSubmit={handlePay} className="space-y-4">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em]" style={{ color: GCASH_BLUE }}>
                    Step 2 of 2
                  </p>
                  <label htmlFor="gcash-pin" className="mt-1 block text-sm font-semibold text-slate-800">
                    Enter your MPIN
                  </label>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Paying from <span className="font-medium text-slate-700">{phone}</span>
                  </p>
                  <input
                    id="gcash-pin"
                    ref={pinRef}
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={4}
                    value={pin}
                    onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="••••"
                    className="mt-2 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-center text-2xl tracking-[0.5em] text-slate-900 outline-none focus:border-[#007DFE]"
                  />
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                    Your 4-digit MPIN confirms this payment. This demo never sends your MPIN anywhere.
                  </p>
                </div>

                {error && (
                  <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-xs leading-relaxed text-red-700">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={processing || pin.length !== 4}
                  className="w-full rounded-lg py-3 text-sm font-bold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
                  style={{ backgroundColor: GCASH_BLUE }}
                >
                  Pay {amount}
                </button>
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('phone');
                      setPin('');
                      setError('');
                    }}
                    className="text-xs font-medium text-slate-500 underline underline-offset-4 hover:text-slate-700"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={onCancel}
                    className="text-xs font-medium text-slate-500 underline underline-offset-4 hover:text-slate-700"
                  >
                    Cancel payment
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
