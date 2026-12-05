import { useMemo } from 'react';
import { responsiveImage } from '../../services/imageUrl';
import './DynamicCardImage.css';

const MAX_POOL_SIZE = 3;

const SESSION_SEED = (() => {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const key = 'dd_card_image_seed';
      const existing = window.sessionStorage.getItem(key);
      if (existing !== null && !Number.isNaN(Number(existing))) {
        return Number(existing);
      }
      const next = Math.floor(Math.random() * 10000);
      window.sessionStorage.setItem(key, String(next));
      return next;
    }
  } catch {
    // Ignore storage access errors in private contexts
  }
  return Math.floor(Math.random() * 10000);
})();

export function collectCardImages(item, fallbackSrc = '', limit = MAX_POOL_SIZE) {
  const seen = new Set();
  const list = [];
  const push = (raw) => {
    const clean = String(raw || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      list.push(clean);
    }
  };

  [fallbackSrc, item?.showcase_image].forEach((source) => {
    if (source) String(source).split(',').forEach(push);
  });
  if (Array.isArray(item?.images)) {
    item.images.forEach(push);
  }
  if (item?.icon) {
    String(item.icon).split(',').forEach(push);
  }

  return list.slice(0, limit);
}

export function pickCardImageIndex(productIndex = 0, poolLength = 1, lockPrimary = false, seed = SESSION_SEED) {
  const count = Math.min(poolLength, MAX_POOL_SIZE);
  if (lockPrimary || count <= 1) return 0;

  return (Math.max(0, Number(productIndex) || 0) + Math.abs(Number(seed) || 0)) % count;
}

/**
 * Pure single-image card renderer: picks one image from the first 3 photos
 * per card index (1st, 2nd, 3rd across adjacent cards) so only 1 <img> is ever loaded.
 */
export default function DynamicCardImage({
  item,
  productIndex = 0,
  primarySrc = '',
  eager = false,
  priority = false,
  alt = 'DoorDrape Product',
  className = '',
  lockPrimary = false,
  sessionSeed = SESSION_SEED,
  sizes,
}) {
  const pool = useMemo(() => collectCardImages(item, primarySrc, MAX_POOL_SIZE), [item, primarySrc]);
  const chosenIdx = pickCardImageIndex(productIndex, pool.length, lockPrimary, sessionSeed);
  const activeSrc = pool[chosenIdx] || primarySrc || item?.icon || '';
  const loadMode = eager ? 'eager' : 'lazy';
  const fetchPrioProps = priority ? { fetchpriority: 'high' } : {};

  return (
    <div className="dd-card-media">
      <img
        width={480}
        height={600}
        {...responsiveImage(activeSrc, sizes, false, [320, 480, 640])}
        decoding="async"
        loading={loadMode}
        {...fetchPrioProps}
        alt={alt}
        className={`dd-card-img ${className}`.trim()}
      />
    </div>
  );
}
