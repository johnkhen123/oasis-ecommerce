import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { formatCurrency } from '../lib/format';
import { useAuth } from '../lib/auth';
import { cartKeyFor, revalidateCart, withCatalogueImages } from '../lib/cart';
import { useStoredCart } from '../lib/useStoredCart';
import {
  CATEGORY_ORDER,
  productCategories,
  readWishlist,
  sizeStockFor,
  writeWishlist
} from '../lib/storefront';
import {
  fetchProductRatings,
  fetchRecentReviews,
  summarizeRatings
} from '../lib/reviews';
import StoreHeader from '../components/storefront/StoreHeader';
import StoreFooter from '../components/storefront/StoreFooter';
import HomeView from '../components/storefront/HomeView';
import ShopView from '../components/storefront/ShopView';
import WishlistView from '../components/storefront/WishlistView';
import ProductDetailModal from '../components/storefront/ProductDetailModal';
import CartDrawer from '../components/storefront/CartDrawer';
import AccountPanel from '../components/storefront/AccountPanel';
import TrackOrderModal from '../components/storefront/TrackOrderModal';
import CheckoutAuthModal from '../components/storefront/CheckoutAuthModal';
import { CHECKOUT_PENDING_KEY } from '../lib/cart';

const EMPTY_FILTERS = { search: '', category: 'All', maxPrice: '', sortBy: 'featured', size: 'All' };

// The delivery form is kept on this device, so a sign-in dialog, a Google
// redirect or a refresh never asks for it again.
const CHECKOUT_INFO_KEY = 'oasis.checkout.delivery.v1';
const EMPTY_INFO = { name: '', email: '', phone: '', address: '', paymentMethod: 'COD' };

function readCheckoutInfo() {
  try {
    const raw = window.localStorage.getItem(CHECKOUT_INFO_KEY);
    const saved = raw ? JSON.parse(raw) : null;
    if (!saved || typeof saved !== 'object') return EMPTY_INFO;

    return {
      name: typeof saved.name === 'string' ? saved.name.slice(0, 120) : '',
      email: typeof saved.email === 'string' ? saved.email.slice(0, 200) : '',
      phone: typeof saved.phone === 'string' ? saved.phone.slice(0, 40) : '',
      address: typeof saved.address === 'string' ? saved.address.slice(0, 500) : '',
      paymentMethod: saved.paymentMethod === 'GCash' ? 'GCash' : 'COD'
    };
  } catch {
    return EMPTY_INFO;
  }
}

export default function CustomerShop({ onStaffAccess }) {
  const toastTimer = useRef(null);

  const [products, setProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [productsError, setProductsError] = useState('');

  // Real reviews only: both start empty and stay empty when the review store
  // has no rows (or is not installed yet).
  const [ratings, setRatings] = useState({});
  const [reviews, setReviews] = useState([]);
  const [reviewsLoading, setReviewsLoading] = useState(true);

  const [view, setView] = useState('home');
  const [filters, setFilters] = useState(EMPTY_FILTERS);

  // The bag is stored per shopper: a guest key, or a key that holds the
  // signed-in account id. A refresh or a new tab restores it.
  const { user } = useAuth();

  const [wishlistIds, setWishlistIds] = useState(readWishlist);
  const [cart, setCart] = useStoredCart(user?.id ?? null);
  const [detailProduct, setDetailProduct] = useState(null);

  const [cartOpen, setCartOpen] = useState(false);
  const [authGateOpen, setAuthGateOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [trackOpen, setTrackOpen] = useState(false);
  const [profileName, setProfileName] = useState('');

  const [toast, setToast] = useState('');

  const [customerInfo, setCustomerInfo] = useState(readCheckoutInfo);

  // One checkout key per attempt, kept across retries, so a timed-out request
  // returns the original order instead of charging stock twice.
  const [checkoutKey, setCheckoutKey] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [orderConfirmation, setOrderConfirmation] = useState(null);

  const [trackingId, setTrackingId] = useState('');
  const [trackingEmail, setTrackingEmail] = useState('');
  const [trackingResult, setTrackingResult] = useState(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingError, setTrackingError] = useState('');

  const showToast = useCallback((message) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const fetchProducts = useCallback(async () => {
    setProductsLoading(true);
    setProductsError('');

    const { data, error } = await supabase.from('products_public').select('*').order('name');

    if (error) {
      console.error('Could not load the catalog:', error.message);
      setProductsError(error.message);
      setProducts([]);
    } else {
      setProducts(data || []);
    }
    setProductsLoading(false);
  }, []);

  const refreshReviews = useCallback(async () => {
    const [{ ratings: nextRatings }, { reviews: nextReviews }] = await Promise.all([
      fetchProductRatings(),
      fetchRecentReviews(6)
    ]);
    setRatings(nextRatings);
    setReviews(nextReviews);
    setReviewsLoading(false);
  }, []);

  useEffect(() => {
    fetchProducts();
    refreshReviews();
  }, [fetchProducts, refreshReviews]);

  useEffect(() => {
    writeWishlist(wishlistIds);
  }, [wishlistIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHECKOUT_INFO_KEY, JSON.stringify(customerInfo));
    } catch {
      // Private browsing or a full quota: the form still works this visit.
    }
  }, [customerInfo]);

  // Google sign-in sends the browser away and back. When the shopper returns
  // signed in, open the bag again so the order can be finished with one click.
  useEffect(() => {
    if (!user?.id) return;

    let pending = false;
    try {
      pending = window.localStorage.getItem(CHECKOUT_PENDING_KEY) === '1';
      if (pending) window.localStorage.removeItem(CHECKOUT_PENDING_KEY);
    } catch {
      return;
    }

    if (pending) {
      setCartOpen(true);
      showToast('Signed in. Your bag is ready to order.');
    }
  }, [user?.id, showToast]);

  // The page itself is the only scroll container, so navigation resets the
  // document scroll rather than a nested element.
  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const navigate = useCallback(
    (next) => {
      if (next === 'new') {
        setFilters({ ...EMPTY_FILTERS, sortBy: 'newest' });
        setView('new');
      } else if (next === 'shop') {
        setView('shop');
      } else if (next === 'wishlist') {
        setView('wishlist');
      } else {
        setView('home');
      }
      scrollToTop();
    },
    [scrollToTop]
  );

  const openCategory = useCallback(
    (category) => {
      setFilters({ ...EMPTY_FILTERS, category });
      setView('shop');
      scrollToTop();
    },
    [scrollToTop]
  );

  const handleSearch = useCallback(
    (value) => {
      setFilters((current) => ({ ...current, search: value }));
      setView((currentView) => (currentView === 'home' ? 'shop' : currentView));
    },
    []
  );

  const wishlistProducts = products.filter((product) => wishlistIds.includes(product.id));

  const toggleWishlist = useCallback(
    (product) => {
      setWishlistIds((current) => {
        const saved = current.includes(product.id);
        showToast(saved ? `${product.name} removed from your wishlist` : `${product.name} saved to your wishlist`);
        return saved ? current.filter((id) => id !== product.id) : [...current, product.id];
      });
    },
    [showToast]
  );

  const addToCart = useCallback(
    (product, { size, color, quantity = 1 } = {}) => {
      const cartKey = cartKeyFor(product.id, color, size);
      const available = sizeStockFor(product, size);

      if (available <= 0) {
        showToast(`Size ${size} is sold out for ${product.name}.`);
        return false;
      }

      let added = false;
      setCart((current) => {
        const existing = current.find((item) => item.cartKey === cartKey);
        const already = existing ? existing.quantity : 0;

        if (already + quantity > available) {
          showToast(`Only ${available} of ${product.name} (size ${size}) available.`);
          return current;
        }

        added = true;
        if (existing) {
          return current.map((item) =>
            item.cartKey === cartKey ? { ...item, quantity: item.quantity + quantity } : item
          );
        }

        return [
          ...current,
          {
            ...product,
            cartKey,
            selectedColor: color,
            selectedSize: size,
            quantity
          }
        ];
      });

      if (added) showToast(`${product.name} added to your bag`);
      return true;
    },
    [showToast]
  );

  const changeCartQuantity = useCallback(
    (cartKey, delta) => {
      setCart((current) =>
        current.flatMap((item) => {
          if (item.cartKey !== cartKey) return [item];

          const next = item.quantity + delta;
          if (next <= 0) return [];

          const available = sizeStockFor(item, item.selectedSize);
          if (next > available) {
            showToast(`Only ${available} of ${item.name} (size ${item.selectedSize}) available.`);
            return [item];
          }

          return [{ ...item, quantity: next }];
        })
      );
    },
    [showToast]
  );

  const removeCartItem = useCallback((cartKey) => {
    setCart((current) => current.filter((item) => item.cartKey !== cartKey));
  }, []);

  // The bag keeps a photo reference, but the catalogue row is the truth: a
  // photo picked from the computer is a long data URL that the bag does not
  // always store. The bag therefore draws the catalogue photo when it is here.
  const cartLines = useMemo(() => withCatalogueImages(cart, products), [cart, products]);

  const subtotal = cart.reduce((total, item) => total + Number(item.price) * item.quantity, 0);
  const cartCount = cart.reduce((total, item) => total + item.quantity, 0);

  const handleInfoChange = (field, value) => {
    setCustomerInfo((current) => ({ ...current, [field]: value }));
  };

  const placeOrder = async (session, info) => {
    // An order placed by a signed-in shopper belongs to that account, and the
    // order email is the account email, so it shows up in the order history
    // and the confirmation mail reaches the buyer.
    const orderEmail = session?.user?.email || info.email;

    const idempotencyKey =
      checkoutKey ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

    setCheckoutKey(idempotencyKey);
    setCheckoutBusy(true);

    try {
      // A saved bag is only a snapshot. Read the live catalogue rows first and
      // drop or reduce anything that changed, so the shopper reviews the real
      // bag before an order is placed. place_order() still prices every line
      // and takes the stock under a row lock.
      const cartIds = [...new Set(cart.map((item) => Number(item.id)).filter(Number.isInteger))];
      const { data: freshProducts, error: freshError } = await supabase
        .from('products_public')
        .select('*')
        .in('id', cartIds);

      if (freshError) {
        setCheckoutError('We could not confirm stock and prices just now. Please try again in a moment.');
        return;
      }

      const { items: verifiedCart, messages } = revalidateCart(cart, freshProducts || []);

      if (messages.length > 0) {
        setCart(verifiedCart);
        setCheckoutError(messages.join(' '));
        fetchProducts();
        return;
      }

      const { data, error } = await supabase.rpc('place_order', {
        p_customer: {
          name: customerInfo.name,
          email: orderEmail,
          phone: info.phone,
          address: info.address,
          payment_method: info.paymentMethod
        },
        p_items: verifiedCart.map((item) => ({
          product_id: item.id,
          quantity: item.quantity,
          size: item.selectedSize || null,
          color: item.selectedColor || null
        })),
        p_idempotency_key: idempotencyKey
      });

      if (error) throw error;

      if (session?.user?.id) {
        await supabase
          .from('profiles')
          .update({
            full_name: info.name,
            phone: info.phone,
            address: info.address
          })
          .eq('id', session.user.id);
      }

      setOrderConfirmation({
        orderId: data.order_id,
        orderNumber: data.order_number,
        total: Number(data.total_amount) || 0,
        duplicate: Boolean(data.duplicate)
      });
      setTrackingId(String(data.order_id));
      setTrackingEmail(orderEmail);
      setTrackingResult(null);
      setCart([]);
      setCheckoutKey('');
      fetchProducts();
    } catch (error) {
      setCheckoutError(error.message || 'The order could not be placed. Please try again.');
      // The server rejected a line (stock moved while the bag was open), so the
      // catalogue on screen is refreshed to match.
      fetchProducts();
    } finally {
      setCheckoutBusy(false);
    }
  };

  // Called by the sign-in dialog. The bag and the delivery details stay as they
  // are, and the order is placed at once with the new account.
  const handleCheckoutAuthenticated = async (session, details) => {
    const merged = {
      ...customerInfo,
      name: customerInfo.name || details.name || '',
      email: session?.user?.email || customerInfo.email || details.email || '',
      phone: customerInfo.phone || details.phone || '',
      address: customerInfo.address || details.address || ''
    };

    setCustomerInfo(merged);
    setAuthGateOpen(false);
    setProfileName(details.name || merged.name || '');
    await placeOrder(session, merged);
  };

  const handleCheckoutSubmit = async (event) => {
    event.preventDefault();

    if (cart.length === 0) {
      setCheckoutError('Your bag is empty.');
      return;
    }
    if (checkoutBusy) return;

    setCheckoutError('');

    // Guests may browse and fill a bag, but an order needs an account. The
    // dialog opens without clearing the bag or the typed delivery details.
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) {
      setAuthGateOpen(true);
      return;
    }

    await placeOrder(session, customerInfo);
  };

  const handleTrackOrder = async (event) => {
    event.preventDefault();
    setTrackingError('');
    setTrackingResult(null);

    const cleanId = trackingId.replace(/\D/g, '');
    const email = trackingEmail.trim();

    if (!cleanId || !email) {
      setTrackingError('Enter your order number and the email used at checkout.');
      return;
    }

    setTrackingLoading(true);

    try {
      const { data, error } = await supabase.rpc('track_order', {
        p_order_id: Number(cleanId),
        p_email: email
      });

      if (error || !data) {
        setTrackingError('Order not found. Check the order number and email, or sign in as the buyer.');
      } else {
        setTrackingResult(data);
      }
    } catch (error) {
      setTrackingError(error.message || 'The order could not be found.');
    } finally {
      setTrackingLoading(false);
    }
  };

  const openCart = () => {
    setCheckoutError('');
    setOrderConfirmation(null);
    setCartOpen(true);
  };

  const categories = CATEGORY_ORDER.filter((category) =>
    products.some((product) => productCategories(product).includes(category))
  );

  const reviewSummary = summarizeRatings(ratings);

  const sharedGridProps = {
    wishlistProducts,
    ratings,
    onToggleWishlist: toggleWishlist,
    onOpenProduct: setDetailProduct
  };

  return (
    <div className="flex min-h-dvh flex-col bg-cream">
      <StoreHeader
        view={view}
        category={filters.category}
        cartCount={cartCount}
        wishlistCount={wishlistIds.length}
        profileName={profileName}
        search={filters.search}
        onSearch={handleSearch}
        onNavigate={navigate}
        onOpenCategory={openCategory}
        onOpenCart={openCart}
        onOpenAccount={() => setAccountOpen(true)}
        onOpenWishlist={() => navigate('wishlist')}
      />

      {view === 'home' && (
        <HomeView
          products={products}
          loading={productsLoading}
          error={productsError}
          onRetry={fetchProducts}
          cart={cart}
          onOpenCategory={openCategory}
          onNavigate={navigate}
          onOpenTrack={() => {
            setTrackingError('');
            setTrackOpen(true);
          }}
          reviews={reviews}
          reviewSummary={reviewSummary}
          reviewsLoading={reviewsLoading}
          {...sharedGridProps}
        />
      )}

      {(view === 'shop' || view === 'new') && (
        <ShopView
          products={products}
          loading={productsLoading}
          error={productsError}
          onRetry={fetchProducts}
          filters={filters}
          onFiltersChange={setFilters}
          categories={categories}
          title={view === 'new' ? 'New Arrivals' : 'The Collection'}
          eyebrow={view === 'new' ? 'Just landed at the house' : 'Every piece, in one place'}
          onNavigate={navigate}
          {...sharedGridProps}
        />
      )}

      {view === 'wishlist' && (
        <WishlistView
          products={wishlistProducts}
          onToggleWishlist={toggleWishlist}
          onOpenProduct={setDetailProduct}
          onNavigate={navigate}
          onOpenCart={openCart}
        />
      )}

      <StoreFooter
        onNavigate={navigate}
        onOpenCategory={openCategory}
        onOpenTrack={() => {
          setTrackingError('');
          setTrackOpen(true);
        }}
        onStaffAccess={onStaffAccess}
      />

      {detailProduct && (
        <ProductDetailModal
          key={detailProduct.id}
          product={detailProduct}
          rating={ratings[detailProduct.id]}
          isWishlisted={wishlistIds.includes(detailProduct.id)}
          onToggleWishlist={toggleWishlist}
          onClose={() => setDetailProduct(null)}
          onAddToCart={addToCart}
        />
      )}

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        cart={cartLines}
        subtotal={subtotal}
        onQuantityChange={changeCartQuantity}
        onRemove={removeCartItem}
        customerInfo={customerInfo}
        onInfoChange={handleInfoChange}
        onSubmit={handleCheckoutSubmit}
        busy={checkoutBusy}
        error={checkoutError}
        confirmation={orderConfirmation}
        onTrackOrder={() => {
          setCartOpen(false);
          setTrackingError('');
          setTrackOpen(true);
        }}
        onContinueShopping={() => {
          setCartOpen(false);
          setOrderConfirmation(null);
          navigate('shop');
        }}
      />

      {/* Mounted only while open, so each visit starts from the current form. */}
      {authGateOpen && (
        <CheckoutAuthModal
          open
          onClose={() => setAuthGateOpen(false)}
          onAuthenticated={handleCheckoutAuthenticated}
          prefill={customerInfo}
        />
      )}

      <AccountPanel
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onReviewSubmitted={refreshReviews}
        onProfileResolved={({ name, email }) => {
          setProfileName(name);
          setCustomerInfo((current) => ({
            ...current,
            name: current.name || name,
            email: current.email || email
          }));
        }}
      />

      <TrackOrderModal
        open={trackOpen}
        onClose={() => setTrackOpen(false)}
        orderId={trackingId}
        email={trackingEmail}
        onOrderIdChange={setTrackingId}
        onEmailChange={setTrackingEmail}
        onSubmit={handleTrackOrder}
        loading={trackingLoading}
        result={trackingResult}
        error={trackingError}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 bg-forest px-5 py-3 text-[10px] uppercase tracking-[0.16em] text-cream shadow-lg"
        >
          {toast}
        </div>
      )}

      <span className="sr-only" aria-live="polite">
        {cartCount} items in your bag, {formatCurrency(subtotal)}
      </span>
    </div>
  );
}
