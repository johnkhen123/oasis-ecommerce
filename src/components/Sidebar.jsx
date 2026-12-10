import React from 'react';
import Icon from './icons';
import { NAV_SECTIONS } from './admin/navigation';

export default function Sidebar({ activeTab, setActiveTab, open = false, onClose }) {
  return (
    <>
      {/* Drawer backdrop below the lg breakpoint. */}
      {open && (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={onClose}
          className="fixed inset-0 z-30 bg-forest-deep/50 backdrop-blur-[1px] lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex h-full w-[17rem] shrink-0 flex-col bg-forest-deep text-cream/70 transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-start justify-between px-5 pb-4 pt-6">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-cream/25 font-display text-lg text-cream">
              O
            </span>
            <div className="min-w-0">
              <p className="font-display text-[15px] leading-tight tracking-[0.2em] text-cream">OASIS HOUSE</p>
              <p className="mt-1 text-[9px] font-medium uppercase tracking-[0.22em] text-cream/40">
                Clothing Organization
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="-mr-1 rounded-full p-1.5 text-cream/50 transition-colors hover:bg-white/10 hover:text-cream lg:hidden"
            aria-label="Close navigation"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        <nav
          aria-label="Admin sections"
          className="admin-nav-scroll flex-1 space-y-6 overflow-y-auto px-3 pb-4 pt-2"
        >
          {NAV_SECTIONS.map((section) => (
            <div key={section.label}>
              <p className="px-3 pb-2 text-[9px] font-semibold uppercase tracking-[0.22em] text-cream/35">
                {section.label}
              </p>
              <ul className="space-y-1">
                {section.items.map((item) => {
                  const active = activeTab === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setActiveTab(item.id)}
                        aria-current={active ? 'page' : undefined}
                        className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] transition-colors ${
                          active
                            ? 'bg-cream font-medium text-forest-deep shadow-[0_1px_2px_rgba(0,0,0,0.12)]'
                            : 'text-cream/65 hover:bg-white/[0.06] hover:text-cream'
                        }`}
                      >
                        <Icon
                          name={item.icon}
                          className={`h-[18px] w-[18px] shrink-0 ${
                            active ? 'text-forest' : 'text-cream/45 group-hover:text-cream/80'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 px-5 py-4">
          <p className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.18em] text-cream/40">
            <span className="h-1.5 w-1.5 rounded-full bg-sage" aria-hidden="true" />
            Live data
          </p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-cream/50">
            Manager console · Oasis House
          </p>
        </div>
      </aside>
    </>
  );
}
