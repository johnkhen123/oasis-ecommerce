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
import CheckoutDetailsModal from '../components/storefront/CheckoutDetailsModal';
import GcashPaymentModal from '../components/storefront/GcashPaymentModal';
import { CHECKOUT_PENDING_KEY } from '../lib/cart';

const EMPTY_FILTERS = { search: '', category: 'All', maxPrice: '', sortBy: 'featured', size: 'All' };
const EMPTY_DELIVERY = { name: '', email: '', phone: '', address: '' };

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
  const { user, profile } = useAuth();

  const [wishlistIds, setWishlistIds] = useState(readWishlist);
  const [cart, setCart] = useStoredCart(user?.id ?? null);
  const [detailProduct, setDetailProduct] = useState(null);

  const [cartOpen, setCartOpen] = useState(false);
  const [authGateOpen, setAuthGateOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [trackOpen, setTrackOpen] = useState(false);
  const [profileName, setProfileName] = useState('');

  const [toast, setToast] = useState('');

  // The delivery details come from the signed-in account, never from a form in
  // the bag. A shopper who completes a missing phone or address is kept here
  // for this visit, then the profile row holds it for the next order.
  const [paymentMethod, setPaymentMethod] = useState('COD');
  const [savedDetails, setSavedDetails] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [orderDetails, setOrderDetails] = useState(EMPTY_DELIVERY);

  // One checkout key per attempt, kept across retries, so a timed-out request
  // returns the original order instead of charging stock twice.
  const [checkoutKey, setCheckoutKey] = useState('');
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [orderConfirmation, setOrderConfirmation] = useState(null);
  const [gcashOrder, setGcashOrder] = useState(null);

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
      const saved = wishlistIds.includes(product.id);
      showToast(saved ? `${product.name} removed from your wishlist` : `${product.name} saved to your wishlist`);
      setWishlistIds(
        saved ? wishlistIds.filter((id) => id !== product.id) : [...wishlistIds, product.id]
      );
    },
    [wishlistIds, showToast]
  );

  const addToCart = useCallback(
    (product, { size, color, quantity = 1 } = {}) => {
      const cartKey = cartKeyFor(product.id, color, size);
      const available = sizeStockFor(product, size);

      if (available <= 0) {
        showToast(`Size ${size} is sold out for ${product.name}.`);
        return false;
      }

      // The decision and the toast happen outside the state updater, so React
      // can call the updater more than once without a double toast.
      const existing = cart.find((item) => item.cartKey === cartKey);
      const already = existing ? existing.quantity : 0;

      if (already + quantity > available) {
        showToast(`Only ${available} of ${product.name} (size ${size}) available.`);
        return false;
      }

      showToast(`${product.name} added to your bag`);

      if (existing) {
        setCart(
          cart.map((item) =>
            item.cartKey === cartKey ? { ...item, quantity: item.quantity + quantity } : item
          )
        );
      } else {
        setCart([
          ...cart,
          {
            ...product,
            cartKey,
            selectedColor: color,
            selectedSize: size,
            quantity
          }
        ]);
      }

      return true;
    },
    [cart, showToast, setCart]
  );

  const changeCartQuantity = useCallback(
    (cartKey, delta) => {
      const item = cart.find((line) => line.cartKey === cartKey);
      if (!item) return;

      const next = item.quantity + delta;
      if (next <= 0) {
        setCart(cart.filter((line) => line.cartKey !== cartKey));
        return;
      }

      const available = sizeStockFor(item, item.selectedSize);
      if (next > available) {
        showToast(`Only ${available} of ${item.name} (size ${item.selectedSize}) available.`);
        return;
      }

      setCart(
        cart.map((line) => (line.cartKey === cartKey ? { ...line, quantity: next } : line))
      );
    },
    [cart, showToast, setCart]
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

  // Profile first, then the account email and metadata. Nothing is typed into
  // the bag any more, so this is the only source for an order.
  const accountDelivery = useMemo(() => {
    if (!user) return EMPTY_DELIVERY;
    const meta = user.user_metadata || {};
    return {
      name: profile?.full_name || meta.full_name || '',
      email: user.email || profile?.email || '',
      phone: profile?.phone || '',
      address: profile?.address || ''
    };
  }, [user, profile]);

  // Details saved during this visit win until the profile reloads with them.
  const delivery = useMemo(
    () =>
      savedDetails && savedDetails.userId === user?.id
        ? { ...accountDelivery, ...savedDetails }
        : accountDelivery,
    [accountDelivery, savedDetails, user?.id]
  );

  const placeOrder = async (session, info, method) => {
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
          name: info.name,
          email: orderEmail,
          phone: info.phone,
          address: info.address,
          payment_method: method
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

      const total = Number(data.total_amount) || 0;
      const isGcash = String(method || '').toLowerCase() === 'gcash';
      const duplicate = Boolean(data.duplicate);

      setOrderConfirmation({
        orderId: data.order_id,
        orderNumber: data.order_number,
        total,
        duplicate,
        paymentMethod: method,
        paymentStatus: isGcash && !duplicate ? 'Awaiting confirmation' : null,
        paymentReference: null
      });

      // A new GCash order opens the payment portal before the thank-you screen.
      if (isGcash && !duplicate) {
        setGcashOrder({ orderId: data.order_id, orderNumber: data.order_number, total });
      }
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

  // A signed-in shopper needs a name, phone and address before the order can
  // go out. The account has most of them; only the gaps are asked for.
  const beginOrder = async (session, details) => {
    const resolved = {
      name: (details.name || '').trim(),
      email: (session?.user?.email || details.email || '').trim(),
      phone: (details.phone || '').trim(),
      address: (details.address || '').trim()
    };

    if (!resolved.name || !resolved.phone || !resolved.address) {
      setOrderDetails(resolved);
      setDetailsOpen(true);
      return;
    }

    await placeOrder(session, resolved, paymentMethod);
  };

  // Called by the sign-in dialog. The bag is untouched, and the account taken
  // from the dialog fills the delivery details before the order is placed.
  const handleCheckoutAuthenticated = async (session, details) => {
    setAuthGateOpen(false);
    setProfileName(details.name || '');

    await beginOrder(session, {
      name: details.name || delivery.name,
      email: session?.user?.email || details.email || '',
      phone: details.phone || delivery.phone,
      address: details.address || delivery.address
    });
  };

  // The compact details dialog sends the missing pieces. They are written to
  // the profile, so the next order needs no form at all.
  const handleDetailsSaved = async (details) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) {
      setDetailsOpen(false);
      setAuthGateOpen(true);
      return;
    }

    const { error: saveError } = await supabase
      .from('profiles')
      .update({ full_name: details.name, phone: details.phone, address: details.address })
      .eq('id', session.user.id);

    if (saveError) {
      // The order must still go through; the profile can be completed later.
      console.error('Could not save customer details:', saveError.message);
    }

    setSavedDetails({ userId: session.user.id, ...details });
    setDetailsOpen(false);

    await placeOrder(
      session,
      { ...details, email: session.user.email || details.email || '' },
      paymentMethod
    );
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
    // dialog opens without clearing the bag.
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) {
      setAuthGateOpen(true);
      return;
    }

    await beginOrder(session, delivery);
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
        paymentMethod={paymentMethod}
        onPaymentMethodChange={setPaymentMethod}
        delivery={delivery}
        onEditDelivery={() => {
          if (!user) {
            setAuthGateOpen(true);
            return;
          }
          setOrderDetails({
            name: delivery.name,
            phone: delivery.phone,
            address: delivery.address
          });
          setDetailsOpen(true);
        }}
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
          prefill={delivery}
        />
      )}

      {gcashOrder && (
        <GcashPaymentModal
          order={gcashOrder}
          defaultPhone={delivery.phone}
          onCancel={() => setGcashOrder(null)}
          onPaid={({ reference }) => {
            setGcashOrder(null);
            setOrderConfirmation((current) =>
              current
                ? {
                    ...current,
                    paymentStatus: 'Settled',
                    paymentReference: reference
                  }
                : current
            );
          }}
        />
      )}

      {/* Compact prompt for an account with no phone or address yet. */}
      {detailsOpen && (
        <CheckoutDetailsModal
          open
          onClose={() => setDetailsOpen(false)}
          onSave={handleDetailsSaved}
          initial={orderDetails}
        />
      )}

      <AccountPanel
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onReviewSubmitted={refreshReviews}
        // A cancelled order returns stock. Refetch the catalogue and show the
        // confirmation in the page toast, which sits above the account drawer.
        onOrderCancelled={(_result, message) => {
          fetchProducts();
          if (message) showToast(message);
        }}
        onProfileResolved={({ name }) => {
          setProfileName(name);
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
