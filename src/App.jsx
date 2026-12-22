import React, { useEffect, useState } from 'react';
import Sidebar from './components/Sidebar';
import { NAV_LABELS } from './components/admin/navigation';
import Header from './components/Header';
import Icon from './components/icons';
import BrandLogo from './components/BrandLogo';
import { AdminFooter } from './components/ui';
import ClothingDashboard from './pages/ClothingDashboard';
import ProductCatalog from './pages/ProductCatalog';
import Inventory from './pages/Inventory';
import Suppliers from './pages/Suppliers';
import SalesTransactions from './pages/SalesTransactions';
import Customers from './pages/Customers';
import Reports from './pages/Reports';
import OlapCube from './pages/OlapCube';
import CustomerShop from './pages/CustomerShop';
import Login from './pages/Login';
import PasswordReset from './pages/PasswordReset';
import { useAuth } from './lib/auth';
import { isRecoveryUrl } from './lib/authRedirect';
import { supabase } from './supabaseClient';

export default function App() {
  const { session, profile, profileError, profileLoading, isManager, loading, signOut } = useAuth();
  const [currentView, setCurrentView] = useState('shop');
  const [activeTab, setActiveTab] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  // Supabase emits PASSWORD_RECOVERY when a reset link is opened. Until the
  // new password is saved, the app shows only the reset form.
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
    });

    // The client can process the link before this component subscribes.
    if (isRecoveryUrl(window.location.hash)) setRecovering(true);

    return () => data.subscription.unsubscribe();
  }, []);

  const renderAdminContent = () => {
    switch (activeTab) {
      case 'dashboard':
        return <ClothingDashboard setActiveTab={setActiveTab} />;
      case 'catalog':
        return <ProductCatalog />;
      case 'inventory':
        return <Inventory />;
      case 'suppliers':
        return <Suppliers />;
      case 'sales':
        return <SalesTransactions />;
      case 'customers':
        return <Customers />;
      case 'reports':
        return <Reports />;
      case 'olap':
        return <OlapCube />;
      default:
        return <ClothingDashboard setActiveTab={setActiveTab} />;
    }
  };

  if (recovering) {
    return (
      <PasswordReset
        onDone={() => {
          setRecovering(false);
          // Drop the token fragment so a refresh does not reopen the form.
          window.history.replaceState(null, '', window.location.pathname);
        }}
      />
    );
  }

  // Wait for both the session and its profile before rendering an admin screen,
  // so a manager never sees a flash of "access required" while the role loads.
  if (loading || profileLoading) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-cream">
        <BrandLogo variant="dark" size={52} />
        <p className="font-display text-2xl tracking-[0.22em] text-forest">OASIS HOUSE</p>
        <p className="text-xs tracking-wide text-muted">Checking your session…</p>
      </div>
    );
  }

  // The storefront scrolls with the document (one scrollbar, footer at the end
  // of the page). The admin panel keeps its own fixed-height scrolling shell.
  const isShop = currentView === 'shop';

  return (
    <div
      className={
        isShop
          ? 'flex min-h-dvh w-full flex-col bg-cream'
          : 'flex h-dvh w-full flex-col overflow-hidden bg-cream'
      }
    >
      {currentView === 'admin' && (
        <header className="z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 bg-forest-deep px-4 py-2.5 text-cream sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <BrandLogo variant="light" size={30} className="h-[30px] w-[30px] shrink-0" />
            <span className="font-display text-base tracking-[0.24em] text-cream sm:text-lg">
              OASIS HOUSE
            </span>
            <span className="hidden rounded-full border border-cream/20 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.16em] text-cream/55 sm:inline">
              Clothing Organization
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-full border border-cream/15 p-1">
              <button
                type="button"
                onClick={() => {
                  setCurrentView('shop');
                  setSidebarOpen(false);
                }}
                aria-label="Open customer storefront"
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
                  currentView === 'shop'
                    ? 'bg-cream text-forest-deep'
                    : 'text-cream/65 hover:text-cream'
                }`}
              >
                <Icon name="store" className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Storefront</span>
              </button>

              <button
                type="button"
                onClick={() => setCurrentView('admin')}
                aria-label="Open admin panel"
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors ${
                  currentView === 'admin'
                    ? 'bg-cream text-forest-deep'
                    : 'text-cream/65 hover:text-cream'
                }`}
              >
                <Icon name="shield" className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Admin</span>
              </button>
            </div>

            {session && currentView === 'admin' && (
              <button
                type="button"
                onClick={signOut}
                aria-label="Log out"
                className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-medium text-cream/60 transition-colors hover:bg-white/10 hover:text-cream"
              >
                <Icon name="logout" className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Logout</span>
              </button>
            )}
          </div>
        </header>
      )}

      <div className={isShop ? 'flex w-full flex-1 flex-col' : 'flex min-h-0 flex-1 overflow-hidden'}>
        {currentView === 'shop' ? (
          <main className="w-full flex-1">
            <CustomerShop onStaffAccess={() => setCurrentView('admin')} />
          </main>
        ) : !session ? (
          <Login />
        ) : profileError ? (
          <div className="flex w-full flex-1 items-center justify-center overflow-y-auto bg-cream p-6">
            <div className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-white p-8 text-center shadow-float">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-clay-soft text-clay">
                <Icon name="alert" className="h-6 w-6" />
              </div>
              <h2 className="font-display text-2xl text-ink">Access could not be verified</h2>
              <p className="text-xs leading-relaxed text-muted">
                You are signed in as{' '}
                <span className="font-medium text-ink">{profile?.email || session?.user?.email}</span>,
                but your role could not be read from the database. This panel stays locked until it
                can be.
              </p>
              <p className="break-words rounded-lg bg-cream px-3 py-2 text-[11px] text-muted">{profileError}</p>
              <button
                type="button"
                onClick={signOut}
                className="w-full rounded-full bg-forest py-2.5 text-sm font-medium text-cream transition-colors hover:bg-forest-deep"
              >
                Sign out
              </button>
            </div>
          </div>
        ) : !isManager ? (
          <div className="flex w-full flex-1 items-center justify-center overflow-y-auto bg-cream p-6">
            <div className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-white p-8 text-center shadow-float">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-ochre-soft text-ochre">
                <Icon name="shield" className="h-6 w-6" />
              </div>
              <h2 className="font-display text-2xl text-ink">Manager access required</h2>
              <p className="text-xs leading-relaxed text-muted">
                You are signed in as <span className="font-medium text-ink">{profile?.email}</span> with the
                role <span className="font-medium text-ink">{profile?.role || 'unknown'}</span>. This panel is
                limited to the Clothing Manager account.
              </p>
              <button
                type="button"
                onClick={signOut}
                className="w-full rounded-full bg-forest py-2.5 text-sm font-medium text-cream transition-colors hover:bg-forest-deep"
              >
                Sign out
              </button>
            </div>
          </div>
        ) : (
          <div className="flex w-full flex-1 overflow-hidden">
            <Sidebar
              activeTab={activeTab}
              setActiveTab={(tab) => {
                setActiveTab(tab);
                setSidebarOpen(false);
              }}
              open={sidebarOpen}
              onClose={() => setSidebarOpen(false)}
            />

            {/* The one and only admin scroll container. The header stays put,
                the footer sits at the end of the content, and no inner panel
                adds a second scrollbar. */}
            <div className="admin-scroll flex h-full min-w-0 flex-1 flex-col overflow-y-auto">
              <Header onMenuClick={() => setSidebarOpen(true)} activeLabel={NAV_LABELS[activeTab] || 'Dashboard'} />
              <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8">
                <div className="mx-auto w-full min-w-0 max-w-[104rem]">{renderAdminContent()}</div>
              </main>
              <AdminFooter />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
