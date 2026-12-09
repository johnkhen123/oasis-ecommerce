import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { adoptCart, cartStorageKey, readCart, writeCart } from './cart.js';

/**
 * The shopping bag, kept in localStorage.
 *
 * - A guest bag uses the shared guest key.
 * - A signed-in bag uses a key that holds that account id only.
 * - On sign-in the guest bag joins the account bag, then the guest key is
 *   cleared, so the next person on this browser never sees it.
 * - On sign-out the account bag stays with the account and the screen shows the
 *   guest bag.
 *
 * `userId` is null for a guest. The setter is the normal state setter.
 */
export function useStoredCart(userId) {
  const owner = userId ?? null;
  // Start from the saved bag, so the bag count never flashes 0 on a refresh.
  const [cart, setCart] = useState(() => readCart(owner));

  const cartRef = useRef(cart);
  // undefined = nothing loaded yet, null = guest, string = account id.
  const ownerRef = useRef(undefined);
  // A swap or a cross-tab update already wrote the bag it read, so the next
  // render must not write the value this render still holds.
  const skipWriteRef = useRef(false);

  // A layout effect runs before the browser paints. The previous shopper's bag
  // is therefore replaced in the same frame, so it is never drawn on screen
  // after a sign-in or a sign-out.
  useLayoutEffect(() => {
    if (ownerRef.current === owner) return;

    // Saves the bag on screen under its own key, then loads the bag for the
    // shopper who is now active. A guest bag follows them into their account.
    const next = adoptCart(ownerRef.current, owner, cartRef.current);

    skipWriteRef.current = true;
    ownerRef.current = owner;
    cartRef.current = next;
    setCart(next);
  }, [owner]);

  useEffect(() => {
    cartRef.current = cart;

    if (skipWriteRef.current) {
      skipWriteRef.current = false;
      return;
    }

    if (ownerRef.current === undefined) return;
    writeCart(ownerRef.current, cart);
  }, [cart]);

  // Another tab changed this shopper's bag. Take that value, so this tab does
  // not overwrite the other tab's items with its own older copy. Writing the
  // same value back is skipped, so the two tabs cannot loop.
  useEffect(() => {
    const onStorage = (event) => {
      if (ownerRef.current === undefined) return;
      if (event.storageArea && event.storageArea !== window.localStorage) return;
      if (event.key !== null && event.key !== cartStorageKey(ownerRef.current)) return;

      const next = readCart(ownerRef.current);
      skipWriteRef.current = true;
      cartRef.current = next;
      setCart(next);
    };

    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  return [cart, setCart];
}
