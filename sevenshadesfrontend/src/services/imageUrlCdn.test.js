import { responsiveImage } from './imageUrl';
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
