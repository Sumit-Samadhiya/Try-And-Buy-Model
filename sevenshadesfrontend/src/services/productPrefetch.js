import { useEffect, useRef } from 'react';
import { prefetchCatalog } from './FetchDjangoApiServices';
import { queryClient } from './queryClient';
import { preloadResponsiveImage } from './imageUrl';

const inFlight = new Set();
let active = 0;
const canPrefetch = () => !navigator.connection?.saveData && !/2g/.test(navigator.connection?.effectiveType || '');

export async function prefetchProduct(item) {
  const id = Number(item?.id);
  if (!Number.isSafeInteger(id) || id <= 0 || !canPrefetch() || inFlight.has(id) || active >= 2) return;
  inFlight.add(id); active += 1;
  try {
    // Route code and public variant data are shared with the eventual navigation.
    await Promise.all([import('../userinterface/screens/ProductDetailsPage'), prefetchCatalog('user_productsdetails_by_id', { productid: id })]);
    const result = queryClient.getQueryData(['catalog', 'user_productsdetails_by_id', { productid: id }]);
    const variants = result?.data || [];
    const targetColor = String(item?.color || '').trim().toLowerCase();
    const matched = (targetColor && variants.find(v => String(v.color || '').trim().toLowerCase() === targetColor)) || variants[0];
    const gallery = String(matched?.icon || '').split(',').map(s => s.trim()).filter(Boolean);
    if (gallery[0]) {
      preloadResponsiveImage(gallery[0], '(max-width: 960px) 92vw, 560px', false, [320, 480, 640]);
    }
    if (gallery[1]) {
      preloadResponsiveImage(gallery[1], '96px', false, [320]);
    }
  } catch (_) { /* Prediction is optional, never block a click. */ }
  finally { active -= 1; inFlight.delete(id); }
}

// On touch screens, warm only three cards per mounted grid after they dwell in view.
export function useProductPrefetch(items) {
  const root = useRef(null);
  useEffect(() => {
    if (!root.current || !canPrefetch() || !window.matchMedia('(pointer: coarse)').matches || typeof IntersectionObserver === 'undefined') return;
    let budget = 3;
    const timers = new Map();
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      clearTimeout(timers.get(entry.target)); timers.delete(entry.target);
      if (!entry.isIntersecting || budget <= 0) return;
      timers.set(entry.target, setTimeout(() => {
        timers.delete(entry.target); observer.unobserve(entry.target);
        if (budget-- > 0) prefetchProduct(items.find(item => String(item.id) === entry.target.dataset.prefetchProduct));
      }, 400));
    }), { threshold: .65 });
    root.current.querySelectorAll('[data-prefetch-product]').forEach(card => observer.observe(card));
    return () => { observer.disconnect(); timers.forEach(clearTimeout); };
  }, [items]);
  return root;
}
