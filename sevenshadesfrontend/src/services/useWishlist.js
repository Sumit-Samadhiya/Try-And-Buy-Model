import { useCallback, useEffect, useState } from 'react';

const WISHLIST_STORAGE_KEY = 'doordrape_wishlist_v1';
const WISHLIST_EVENT = 'doordrape-wishlist-changed';

export function getWishlistKey(item) {
  if (!item) return '';
  if (item.listing_id) return String(item.listing_id);
  const id = item.id ?? item.productid;
  if (!id) return '';
  const color = String(item.color || '').trim().toLowerCase();
  return color ? `${id}_${color}` : String(id);
}

function readWishlist() {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(WISHLIST_STORAGE_KEY) : null;
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeWishlist(items) {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(items));
      window.dispatchEvent(new Event(WISHLIST_EVENT));
    }
  } catch {
    // Ignore restricted/full localStorage cleanly.
  }
}

export default function useWishlist() {
  const [wishlist, setWishlist] = useState(readWishlist);

  useEffect(() => {
    const sync = () => setWishlist(readWishlist());
    window.addEventListener(WISHLIST_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(WISHLIST_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const isWishlisted = useCallback(
    (item) => {
      const key = getWishlistKey(item);
      return Boolean(key && wishlist.some((entry) => getWishlistKey(entry) === key));
    },
    [wishlist],
  );

  const toggleWishlist = useCallback((item) => {
    const key = getWishlistKey(item);
    if (!key) return;
    const current = readWishlist();
    const exists = current.some((entry) => getWishlistKey(entry) === key);
    const next = exists
      ? current.filter((entry) => getWishlistKey(entry) !== key)
      : [
          {
            id: item.id ?? item.productid,
            listing_id: key,
            productname: item.display_title || item.productname || 'Style',
            color: item.color || '',
            icon: item.showcase_image || item.icon || '',
            min_price: item.min_price || 0,
            min_offerprice: item.min_offerprice || 0,
            brandname: item.brandname || '',
          },
          ...current,
        ].slice(0, 60);
    setWishlist(next);
    writeWishlist(next);
  }, []);

  return { wishlist, isWishlisted, toggleWishlist };
}
