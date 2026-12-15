import React, { useState } from 'react';
import { CATEGORY_ORDER } from '../../lib/storefront';
import { CloseIcon } from './icons';
import { SECTION } from './styles';
import BrandLogo from '../BrandLogo';

const HELP = [
  { key: 'shipping', label: 'Payment & orders' },
  { key: 'sizing', label: 'Size guide' },
  { key: 'orders', label: 'Track an order' }
];

const CURRENT_YEAR = new Date().getFullYear();

const INFO = {
  shipping: {
    title: 'Payment & orders',
    copy: [
      'You can pay by cash on delivery or by GCash. Both options are selected at checkout.',
      'Every order receives an order number. Keep it — together with the email used at checkout, it lets you follow the order at any time.',
      'Once your order is complete and you have confirmed receipt, you can review the pieces you received from your account.'
    ]
  },
  sizing: {
    title: 'Size guide',
    copy: [
      'Each product page lists the sizes available for that piece, from XS to XL. Sizes run true to the measurements shown on the product.',
      'If you fall between two sizes, choose the larger for a softer, easier fit. For a closer fit, choose your usual size.',
      'Stock is limited per size. A size that is unavailable is marked as sold out at checkout.'
    ]
  }
};

export default function StoreFooter({ onNavigate, onOpenCategory, onOpenTrack, onStaffAccess }) {
  const [info, setInfo] = useState(null);

  return (
    <footer className="mt-auto border-t border-sand/70 bg-cream-deep/50">
      <div className={`${SECTION} grid gap-10 py-14 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]`}>
        <div>
          <div className="flex items-center gap-3">
            <BrandLogo variant="dark" size={40} className="h-10 w-10 shrink-0" />
            <p className="font-display text-2xl tracking-[0.28em] text-forest">OASIS HOUSE</p>
          </div>
          <p className="mt-4 max-w-xs text-[12px] leading-relaxed text-muted">
            A refreshing escape, dressed in warm neutrals and unhurried silhouettes. Considered
            pieces for everyday life and long holidays.
          </p>
        </div>

        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-forest">Shop</p>
          <ul className="mt-4 space-y-2.5">
            <li>
              <button type="button" onClick={() => onNavigate('shop')} className="text-[12px] text-muted hover:text-forest">
                The collection
              </button>
            </li>
            <li>
              <button type="button" onClick={() => onNavigate('new')} className="text-[12px] text-muted hover:text-forest">
                New arrivals
              </button>
            </li>
            {CATEGORY_ORDER.slice(0, 4).map((category) => (
              <li key={category}>
                <button
                  type="button"
                  onClick={() => onOpenCategory(category)}
                  className="text-[12px] text-muted hover:text-forest"
                >
                  {category}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-forest">Help</p>
          <ul className="mt-4 space-y-2.5">
            {HELP.map((item) => (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => (item.key === 'orders' ? onOpenTrack() : setInfo(item.key))}
                  className="text-[12px] text-muted hover:text-forest"
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-forest">The house</p>
          <ul className="mt-4 space-y-2.5">
            <li>
              <button type="button" onClick={() => setInfo('sizing')} className="text-[12px] text-muted hover:text-forest">
                Fit &amp; sizing
              </button>
            </li>
            <li>
              <button type="button" onClick={() => onNavigate('home')} className="text-[12px] text-muted hover:text-forest">
                The Oasis Edit
              </button>
            </li>
            <li>
              <button type="button" onClick={onStaffAccess} className="text-[12px] text-muted hover:text-forest">
                Staff access
              </button>
            </li>
          </ul>
        </div>
      </div>

      <div className={`${SECTION} flex flex-col items-start justify-between gap-2 border-t border-sand/70 py-5 text-[9px] uppercase tracking-[0.16em] text-muted sm:flex-row sm:items-center`}>
        <p>© {CURRENT_YEAR} Oasis House Clothing Organization</p>
        <p>Made for warm days and slow afternoons</p>
      </div>

      {info && (
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-forest-deep/45 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setInfo(null);
          }}
        >
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="relative w-full max-w-md bg-cream p-6 shadow-2xl sm:p-8">
              <button
                type="button"
                onClick={() => setInfo(null)}
                aria-label="Close"
                className="absolute right-3 top-3 p-2 text-forest"
              >
                <CloseIcon />
              </button>
              <h2 className="font-display text-2xl text-forest">{INFO[info].title}</h2>
              <div className="mt-4 space-y-3">
                {INFO[info].copy.map((paragraph) => (
                  <p key={paragraph} className="text-[12px] leading-relaxed text-muted">
                    {paragraph}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </footer>
  );
}
