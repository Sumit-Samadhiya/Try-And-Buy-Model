import { getImageFallbackSources, responsiveImage } from './imageUrl';
import { compressFormDataImages } from './imageUploadCompress';

const ORIGINAL_CDN_ENV = process.env.REACT_APP_MEDIA_CDN_URL;

afterEach(() => {
  if (ORIGINAL_CDN_ENV === undefined) {
    delete process.env.REACT_APP_MEDIA_CDN_URL;
  } else {
    process.env.REACT_APP_MEDIA_CDN_URL = ORIGINAL_CDN_ENV;
  }
});

test('responsiveImage uses R2 CDN .w<width>.webp URLs and cascades fallbacks when REACT_APP_MEDIA_CDN_URL is set', () => {
  process.env.REACT_APP_MEDIA_CDN_URL = 'https://media.doordrape.com/';
  const props = responsiveImage('static/dress_abc123.webp');

  expect(props.src).toBe('https://media.doordrape.com/static/dress_abc123.webp.w640.webp');
  expect(props.srcSet).toContain('https://media.doordrape.com/static/dress_abc123.webp.w480.webp 480w');
  expect(props.srcSet).toContain('https://media.doordrape.com/static/dress_abc123.webp.w640.webp 640w');
  expect(props.srcSet).toContain('https://media.doordrape.com/static/dress_abc123.webp.w960.webp 960w');

  const fakeImg = {
    src: props.src,
    dataset: {},
    removeAttribute: jest.fn(),
  };
  props.onError({ currentTarget: fakeImg });
  expect(fakeImg.src).toBe('https://media.doordrape.com/static/dress_abc123.webp');

  props.onError({ currentTarget: fakeImg });
  expect(fakeImg.src).toContain('/media/static/dress_abc123.webp');

  props.onError({ currentTarget: fakeImg });
  expect(fakeImg.src).toBe('/images/product-placeholder.svg');
});

test('compressFormDataImages safely passes through small files and string fields in test env', async () => {
  const fd = new FormData();
  fd.append('productname', 'Summer Kurti');
  const smallFile = new File(['hello'], 'tiny.png', { type: 'image/png' });
  fd.append('icon', smallFile);

  const out = await compressFormDataImages(fd);
  expect(out.get('productname')).toBe('Summer Kurti');
  expect(out.get('icon')).toBe(smallFile);
});

test('responsiveImage handles direct R2 URLs returned by API and resets fallback cleanly across re-renders', () => {
  process.env.REACT_APP_MEDIA_CDN_URL = 'https://media.doordrape.com';
  const cdnVal = 'https://media.doordrape.com/static/catalog_item_1.webp';
  const props = responsiveImage(cdnVal);

  expect(props.src).toBe('https://media.doordrape.com/static/catalog_item_1.webp.w640.webp');
  const fakeImg = {
    src: props.src,
    getAttribute: (attr) => (attr === 'src' ? fakeImg.src : ''),
    dataset: {},
    removeAttribute: jest.fn(),
  };

  props.onError({ currentTarget: fakeImg });
  expect(fakeImg.src).toBe(cdnVal);

  props.onError({ currentTarget: fakeImg });
  expect(fakeImg.src).toContain('/media/static/catalog_item_1.webp');

  props.onError({ currentTarget: fakeImg });
  expect(fakeImg.src).toBe('/images/product-placeholder.svg');

  // Re-render with a new image URL on the same DOM element resets fallback state
  const nextProps = responsiveImage('static/new_dress.webp');
  fakeImg.src = nextProps.src;
  nextProps.onError({ currentTarget: fakeImg });
  expect(fakeImg.src).toBe('https://media.doordrape.com/static/new_dress.webp');

  const sources = getImageFallbackSources(cdnVal);
  expect(sources[0]).toBe('https://media.doordrape.com/static/catalog_item_1.webp.w640.webp');
  expect(sources[1]).toBe(cdnVal);
  expect(sources.some((s) => s.includes('/media/static/catalog_item_1.webp'))).toBe(true);
});
