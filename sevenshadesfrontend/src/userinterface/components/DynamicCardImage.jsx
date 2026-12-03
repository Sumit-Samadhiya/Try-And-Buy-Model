import { useEffect, useMemo, useRef, useState } from 'react';
import { responsiveImage } from '../../services/imageUrl';
import './DynamicCardImage.css';

const CYCLE_INTERVAL_MS = 2500;
const STAGGER_STEP_MS = 350;
const FADE_DURATION_MS = 480;

export function collectCardImages(item, fallbackSrc = '') {
  const seen = new Set();
  const list = [];
  const push = (raw) => {
    const clean = String(raw || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      list.push(clean);
    }
  };

  if (Array.isArray(item?.images)) {
    item.images.forEach(push);
  }
  [fallbackSrc, item?.showcase_image, item?.icon].forEach((source) => {
    if (!source) return;
    String(source).split(',').forEach(push);
  });

  return list.slice(0, 4);
}

/**
 * Speed-safe dynamic product image crossfader:
 * - Renders only 1 initial <img> (at productIndex % images.length) so page load downloads stay 1x.
 * - Crossfades with a 2-slot opacity layer every ~2.5s + stagger, only while card is in viewport,
 *   browser tab is visible, and user is not hovering over the card.
 */
export default function DynamicCardImage({
  item,
  productIndex = 0,
  primarySrc = '',
  eager = false,
  priority = false,
  alt = 'DoorDrape Product',
  className = '',
  paused = false,
  sizes,
}) {
  const rootRef = useRef(null);
  const images = useMemo(() => collectCardImages(item, primarySrc), [item, primarySrc]);
  const imagesKey = images.join('|');
  const startIdx = images.length > 1 ? productIndex % images.length : 0;

  const [activeIdx, setActiveIdx] = useState(startIdx);
  const [prevIdx, setPrevIdx] = useState(null);
  const [inView, setInView] = useState(() => typeof IntersectionObserver !== 'function');
  const [tabVisible, setTabVisible] = useState(
    () => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'),
  );

  useEffect(() => {
    setActiveIdx(startIdx);
    setPrevIdx(null);
  }, [imagesKey, startIdx]);

  useEffect(() => {
    const node = rootRef.current;
    if (!node || typeof IntersectionObserver !== 'function') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(Boolean(entry.isIntersecting));
      },
      { threshold: 0.15 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVisibility = () => setTabVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (prevIdx === null) return undefined;
    const cleanup = setTimeout(() => setPrevIdx(null), FADE_DURATION_MS);
    return () => clearTimeout(cleanup);
  }, [prevIdx]);

  useEffect(() => {
    if (images.length <= 1 || paused || !inView || !tabVisible) return undefined;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const saveData = typeof navigator !== 'undefined' && (navigator.connection?.saveData || /2g/.test(navigator.connection?.effectiveType || ''));
    if (reduced || saveData) return undefined;

    let intervalId = null;
    const staggerDelay = (productIndex % 4) * STAGGER_STEP_MS;
    const advance = () => {
      setActiveIdx((curr) => {
        const next = (curr + 1) % images.length;
        setPrevIdx(curr);
        return next;
      });
    };

    const startTimer = setTimeout(() => {
      advance();
      intervalId = setInterval(advance, CYCLE_INTERVAL_MS);
    }, CYCLE_INTERVAL_MS + staggerDelay);

    return () => {
      clearTimeout(startTimer);
      if (intervalId) clearInterval(intervalId);
    };
  }, [images.length, paused, inView, tabVisible, productIndex]);

  const activeSrc = images[activeIdx] || primarySrc || item?.icon || '';
  const prevSrc = prevIdx !== null ? images[prevIdx] : null;
  const loadMode = eager ? 'eager' : 'lazy';
  const fetchPrioProps = priority ? { fetchpriority: 'high' } : {};

  return (
    <div ref={rootRef} className="dd-card-media">
      {prevSrc && prevSrc !== activeSrc && (
        <img
          key={`prev-${prevIdx}`}
          width={480}
          height={600}
          {...responsiveImage(prevSrc, sizes)}
          decoding="async"
          loading={loadMode}
          alt=""
          aria-hidden="true"
          className={`dd-card-img dd-card-img--leaving ${className}`.trim()}
        />
      )}
      <img
        key={`active-${activeIdx}`}
        width={480}
        height={600}
        {...responsiveImage(activeSrc, sizes)}
        decoding="async"
        loading={loadMode}
        {...fetchPrioProps}
        alt={alt}
        className={`dd-card-img ${prevSrc && prevSrc !== activeSrc ? 'dd-card-img--entering' : 'dd-card-img--active'} ${className}`.trim()}
      />
      {images.length > 1 && (
        <div className="dd-card-dots" aria-hidden="true">
          {images.map((_, dotIdx) => (
            <span
              key={dotIdx}
              className={`dd-card-dot${dotIdx === activeIdx ? ' is-active' : ''}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
