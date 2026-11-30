import imageUrl, { responsiveImage } from './imageUrl';

jest.mock('./FetchDjangoApiServices', () => ({ serverURL: 'https://backend.example.com' }));

test('dynamic image URLs resolve via live backend media without static overrides', () => {
  expect(imageUrl('/media/static/women.png')).toBe('https://backend.example.com/media/static/women.png');
  expect(imageUrl('static/dress_abc123.webp')).toBe('https://backend.example.com/media/static/dress_abc123.webp');
  expect(imageUrl('future-upload.jpg')).toBe('https://backend.example.com/media/static/future-upload.jpg');
  expect(imageUrl('https://example.com/photo.jpg')).toBe('https://example.com/photo.jpg');
  expect(imageUrl('https://backend.example.com/media/static/item.webp')).toBe('https://backend.example.com/media/static/item.webp');
});

test('responsive dynamic images offer sharp srcSet buckets and safe fallback without error loops', () => {
  const heroProps = responsiveImage('static/hero_banner.webp', '100vw', true);
  expect(heroProps.src).toBe('https://backend.example.com/media/static/hero_banner.webp?w=1280&format=webp');
  expect(heroProps.srcSet).toContain('640w');
  expect(heroProps.srcSet).toContain('1280w');
  expect(heroProps.srcSet).toContain('1600w');

  const cardProps = responsiveImage('static/dress.webp');
  expect(cardProps.src).toBe('https://backend.example.com/media/static/dress.webp?w=640&format=webp');
  expect(cardProps.srcSet).toContain('480w');
  expect(cardProps.srcSet).toContain('960w');

  const target = { dataset: {}, src: cardProps.src, removeAttribute: jest.fn() };
  cardProps.onError({ currentTarget: target });
  expect(target.removeAttribute).toHaveBeenCalledWith('srcset');
  expect(target.src).toBe('https://backend.example.com/media/static/dress.webp');

  cardProps.onError({ currentTarget: target });
  expect(target.src).toBe('/images/product-placeholder.svg');

  cardProps.onError({ currentTarget: target });
  expect(target.src).toBe('/images/product-placeholder.svg');
  expect(target.removeAttribute).toHaveBeenCalledTimes(3);
});

test('Cloudinary upload transformations retain comma-containing URLs and resize responsively', () => {
  const url = 'https://res.cloudinary.com/demo/image/upload/v123/dress.jpg';
  const props = responsiveImage(url);
  expect(props.src).toContain('f_auto,q_auto:good,c_limit,w_640/v123/dress.jpg');
  expect(props.srcSet).toContain('960w');
  const transformed = responsiveImage('https://res.cloudinary.com/demo/image/upload/q_auto,w_900/dress.jpg');
  expect(transformed.src).toContain('q_auto,w_900/dress.jpg');
  const target = { dataset: {}, removeAttribute: jest.fn() };
  props.onError({ currentTarget: target });
  expect(target.src).toBe(url);
});

test('empty responsiveImage falls back cleanly to local placeholder', () => {
  expect(responsiveImage('')).toEqual({ src: '/images/product-placeholder.svg' });
});

test('customWidths supports lightweight 320px WebP thumbnails and swatches', () => {
  const thumb = responsiveImage('static/dress.webp', '96px', false, [320]);
  expect(thumb.src).toBe('https://backend.example.com/media/static/dress.webp?w=320&format=webp');
  expect(thumb.srcSet).toBe('https://backend.example.com/media/static/dress.webp?w=320&format=webp 320w');
});
