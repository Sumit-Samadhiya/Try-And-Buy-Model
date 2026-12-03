import { useEffect, useMemo, useState } from 'react';
import { responsiveImage } from '../../services/imageUrl';
import './DynamicCardImage.css';

const HOVER_DWELL_MS = 120;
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

function hashVariantKey(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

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

export function pickSessionImageIndex(item, productIndex = 0, poolLength = 1, lockPrimary = false, seed = SESSION_SEED) {
  const count = Math.min(poolLength, MAX_POOL_SIZE);
  if (lockPrimary || count <= 1) return 0;

  const hasVariantIdentity = item?.id !== undefined && item?.id !== null && item?.id !== '';
  const variantKey = hasVariantIdentity
    ? `${item.id}|${String(item?.color || '').toLowerCase()}`
    : `slot:${productIndex}`;

  return (hashVariantKey(variantKey) + Math.abs(Number(seed) || 0)) % count;
}

/**
 * Single-image-per-card renderer with session-seeded variety from the first 3 images
 * and zero-waste desktop hover preview (2nd angle fetches only on intentional hover).
 */
export default function DynamicCardImage({
  item,
  productIndex = 0,
  primarySrc = '',
  eager = false,
  priority = false,
  alt = 'DoorDrape Product',
  className = '',
  hovered = false,
  lockPrimary = false,
  sessionSeed = SESSION_SEED,
  sizes,
}) {
  const pool = useMemo(() => collectCardImages(item, primarySrc, MAX_POOL_SIZE), [item, primarySrc]);
  const poolKey = pool.join('|');

  const chosenIdx = useMemo(
    () => pickSessionImageIndex(item, productIndex, pool.length, lockPrimary, sessionSeed),
    [item?.id, item?.color, productIndex, pool.length, lockPrimary, sessionSeed],
  );

  const [showHoverPreview, setShowHoverPreview] = useState(false);
  const [hoverReady, setHoverReady] = useState(false);

  useEffect(() => {
    setShowHoverPreview(false);
    setHoverReady(false);
  }, [poolKey, chosenIdx]);

  useEffect(() => {
    if (!hovered || pool.length <= 1) {
      setShowHoverPreview(false);
      setHoverReady(false);
      return undefined;
    }

    const saveData =
      typeof navigator !== 'undefined' &&
      (navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || ''));
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (saveData || reduced) return undefined;

    const timer = setTimeout(() => {
      setShowHoverPreview(true);
    }, HOVER_DWELL_MS);

    return () => clearTimeout(timer);
  }, [hovered, pool.length]);

  const activeSrc = pool[chosenIdx] || primarySrc || item?.icon || '';
  const nextSrc = pool.length > 1 ? pool[(chosenIdx + 1) % pool.length] : null;
  const loadMode = eager ? 'eager' : 'lazy';
  const fetchPrioProps = priority ? { fetchpriority: 'high' } : {};

  return (
    <div className="dd-card-media">
      <img
        width={480}
        height={600}
        {...responsiveImage(activeSrc, sizes)}
        decoding="async"
        loading={loadMode}
        {...fetchPrioProps}
        alt={alt}
        className={`dd-card-img dd-card-img--primary ${className}`.trim()}
      />
      {showHoverPreview && nextSrc && nextSrc !== activeSrc && (
        <img
          width={480}
          height={600}
          {...responsiveImage(nextSrc, sizes)}
          decoding="async"
          loading="eager"
          alt=""
          aria-hidden="true"
          onLoad={() => setHoverReady(true)}
          className={`dd-card-img dd-card-img--hover ${hoverReady ? 'is-ready' : ''} ${className}`.trim()}
        />
      )}
    </div>
  );
}
