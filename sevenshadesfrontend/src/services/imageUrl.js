import { serverURL } from './FetchDjangoApiServices';

const PLACEHOLDER_IMAGE = '/images/product-placeholder.svg';
const EDGE_HOSTS = new Set(['doordrape.com', 'www.doordrape.com', 'try-and-buy-model.vercel.app']);

const mediaBase = () => {
  if (typeof window !== 'undefined' && EDGE_HOSTS.has(window.location.hostname)) {
    return '';
  }
  return serverURL.replace(/\/+$/, '');
};

const getMediaCdnBase = () => String(process.env.REACT_APP_MEDIA_CDN_URL || '').trim().replace(/\/+$/, '');

const isManagedMediaUrl = (url) => {
  if (!url) return false;
  if (url.startsWith('/media/')) return true;
  const backendBase = serverURL.replace(/\/+$/, '');
  if (url.startsWith(`${backendBase}/media/`)) return true;
  const cdnBase = getMediaCdnBase();
  return Boolean(cdnBase && url.startsWith(`${cdnBase}/`));
};

const extractManagedMediaKey = (url) => {
  if (!url) return '';
  let key = '';
  const idx = url.indexOf('/media/');
  if (idx !== -1) {
    key = url.slice(idx + '/media/'.length).split('?')[0].replace(/^\/+/, '');
  } else {
    const cdnBase = getMediaCdnBase();
    if (cdnBase && url.startsWith(`${cdnBase}/`)) {
      key = url.slice(cdnBase.length + 1).split('?')[0].replace(/^\/+/, '');
    }
  }
  if (!key) return '';
  return key.startsWith('static/') ? key : `static/${key}`;
};

const buildProxyFallbackUrl = (managedKey) => {
  if (!managedKey) return '';
  const base = mediaBase();
  return base ? `${base}/media/${managedKey}` : `/media/${managedKey}`;
};

const appendMediaResize = (url, width) => {
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}w=${width}&format=webp`;
};

export const responsiveImage = (value, sizes = '(max-width: 600px) 50vw, 25vw', hero = false, customWidths = null) => {
  const raw = String(value || '').trim();
  if (!raw) return { src: PLACEHOLDER_IMAGE };

  // Cloudinary transformations contain commas; never split an absolute URL.
  const first = /^https?:\/\//i.test(raw) ? raw : raw.split(',')[0].trim();
  if (!first) return { src: PLACEHOLDER_IMAGE };

  const defaultWidths = hero ? [640, 960, 1280, 1600] : [480, 640, 960];
  const widths = Array.isArray(customWidths) && customWidths.length ? customWidths : defaultWidths;
  const preferredWidth = hero ? (widths.includes(1280) ? 1280 : widths[widths.length - 1]) : (widths.includes(640) ? 640 : widths[0]);

  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(first) && !/\/s--/.test(first)) {
    const url = width => first.replace('/image/upload/', `/image/upload/f_auto,q_auto:good,c_limit,w_${width}/`);
    return {
      src: url(preferredWidth),
      srcSet: widths.map(w => `${url(w)} ${w}w`).join(', '),
      sizes,
      onError: event => {
        const target = event.currentTarget;
        target.removeAttribute('srcset');
        if (!target.dataset.fallback) {
          target.dataset.fallback = 'orig';
          target.src = first;
          return;
        }
        if (target.dataset.fallback === 'done') return;
        target.dataset.fallback = 'done';
        target.src = PLACEHOLDER_IMAGE;
      },
    };
  }

  const original = imageUrl(value);
  if (!original) return { src: PLACEHOLDER_IMAGE };

  if (isManagedMediaUrl(original)) {
    const cdnBase = getMediaCdnBase();
    const managedKey = extractManagedMediaKey(original);
    const cdnOriginal = cdnBase && managedKey ? `${cdnBase}/${managedKey}` : '';
    const proxyOriginal = buildProxyFallbackUrl(managedKey) || original;
    const primary = cdnOriginal ? `${cdnOriginal}.w${preferredWidth}.webp` : appendMediaResize(original, preferredWidth);
    const srcSet = cdnOriginal
      ? widths.map(w => `${cdnOriginal}.w${w}.webp ${w}w`).join(', ')
      : widths.map(w => `${appendMediaResize(original, w)} ${w}w`).join(', ');

    return {
      src: primary,
      srcSet,
      sizes,
      onError: event => {
        const target = event.currentTarget;
        target.removeAttribute('srcset');
        if (target.dataset.fallbackKey !== primary) {
          target.dataset.fallbackKey = primary;
          delete target.dataset.fallback;
        }
        if (cdnOriginal) {
          if (!target.dataset.fallback && primary !== cdnOriginal) {
            target.dataset.fallback = 'cdn-orig';
            target.src = cdnOriginal;
            return;
          }
          if (target.dataset.fallback !== 'orig' && target.dataset.fallback !== 'done' && proxyOriginal && proxyOriginal !== cdnOriginal) {
            target.dataset.fallback = 'orig';
            target.src = proxyOriginal;
            return;
          }
        } else if (!target.dataset.fallback && primary !== original) {
          target.dataset.fallback = 'orig';
          target.src = original;
          return;
        }
        const currentAttrSrc = typeof target.getAttribute === 'function' ? target.getAttribute('src') : target.src;
        if (target.dataset.fallback === 'done' && String(currentAttrSrc || '').endsWith(PLACEHOLDER_IMAGE)) return;
        target.dataset.fallback = 'done';
        target.src = PLACEHOLDER_IMAGE;
      },
    };
  }

  return {
    src: original,
    onError: event => {
      const target = event.currentTarget;
      if (target.dataset.fallback === 'done') return;
      target.dataset.fallback = 'done';
      target.src = PLACEHOLDER_IMAGE;
    },
  };
};

export const getImageFallbackSources = (value, sizes = '(max-width: 600px) 50vw, 25vw', hero = false, customWidths = null) => {
  const original = imageUrl(value);
  if (!original) return [];
  const props = responsiveImage(value, sizes, hero, customWidths);
  const managedKey = isManagedMediaUrl(original) ? extractManagedMediaKey(original) : '';
  const cdnBase = getMediaCdnBase();
  const cdnOriginal = cdnBase && managedKey ? `${cdnBase}/${managedKey}` : '';
  const proxyOriginal = managedKey ? buildProxyFallbackUrl(managedKey) : original;
  return [...new Set([props.src, cdnOriginal, proxyOriginal, original].filter(Boolean))];
};

export const preloadResponsiveImage = (value, sizes = '(max-width: 600px) 50vw, 25vw', hero = false, customWidths = null) => {
  if (typeof Image === 'undefined' || !value) return;
  const props = responsiveImage(value, sizes, hero, customWidths);
  if (!props.src || props.src === PLACEHOLDER_IMAGE) return;
  const img = new Image();
  img.decoding = 'async';
  if (props.sizes) img.sizes = props.sizes;
  if (props.srcSet) img.srcset = props.srcSet;
  img.src = props.src;
};

// Dynamic media resolver: resolves all DB/relative media paths directly through the live media pipeline
// (same-origin Edge CDN on production hosts, backend /media/ locally) without build-time static overrides.
export default function imageUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return undefined;

  if (/^(blob:|data:image\/)/i.test(raw)) return raw;

  if (/^https?:\/\//i.test(raw)) {
    const backendMediaPrefix = `${serverURL.replace(/\/+$/, '')}/media/`;
    if (raw.startsWith(backendMediaPrefix)) {
      const tail = raw.slice(backendMediaPrefix.length).replace(/^\/+/, '');
      return `${mediaBase()}/media/${tail}`;
    }
    return raw;
  }

  // Multi-image comma-separated strings (e.g., ProductDetails.icon) — use first entry.
  const first = raw.split(',')[0].trim();
  if (!first) return undefined;

  const relative = first.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!relative) return undefined;

  const base = mediaBase();
  if (/^media\//.test(relative)) {
    return `${base}/${relative}`;
  }
  if (/^static\//.test(relative)) {
    return `${base}/media/${relative}`;
  }
  return `${base}/media/static/${relative}`;
}
