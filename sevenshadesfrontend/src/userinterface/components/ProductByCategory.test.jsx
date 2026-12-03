import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DynamicCardImage, { collectCardImages, pickSessionImageIndex } from './DynamicCardImage';
import ProductByCategory from './ProductByCategory';

const mockNavigate = jest.fn();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
}));

jest.mock('../../services/imageUrl', () => ({
  responsiveImage: (src) => ({ src }),
}));

jest.mock('../../services/productPrefetch', () => ({
  prefetchProduct: jest.fn(),
  useProductPrefetch: jest.fn(),
}));

function makeProduct(id, overrides = {}) {
  return {
    id,
    productname: `Kurti ${id}`,
    display_title: `Kurti ${id} Floral`,
    brandname: 'DoorDrape',
    color: 'Pink',
    min_price: 1999,
    min_offerprice: 1199,
    is_available: true,
    variants_count: 2,
    icon: `p${id}-0.jpg`,
    images: [`p${id}-0.jpg`, `p${id}-1.jpg`, `p${id}-2.jpg`, `p${id}-3.jpg`],
    ...overrides,
  };
}

describe('ProductByCategory single-image session selection', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockNavigate.mockReset();
    localStorage.clear();
    window.matchMedia = jest.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('renders exactly 1 image per card from first 3 images with eager/lazy attributes', () => {
    const products = [0, 1, 2, 3, 4].map((i) => makeProduct(i + 1));

    const { container, rerender } = render(
      <MemoryRouter>
        <ProductByCategory data={products} />
      </MemoryRouter>,
    );

    expect(container.querySelectorAll('.pbc-product-card')).toHaveLength(5);
    expect(container.querySelectorAll('img')).toHaveLength(5);

    const allowedFor = (id) => [`p${id}-0.jpg`, `p${id}-1.jpg`, `p${id}-2.jpg`];
    const initialSrcs = products.map((p) => {
      const img = screen.getByAltText(p.productname);
      const src = img.getAttribute('src');
      expect(allowedFor(p.id)).toContain(src);
      return src;
    });

    // Re-rendering in the same session preserves each card's chosen image (no jump on filter/sort)
    rerender(
      <MemoryRouter>
        <ProductByCategory data={products} />
      </MemoryRouter>,
    );
    products.forEach((p, idx) => {
      expect(screen.getByAltText(p.productname)).toHaveAttribute('src', initialSrcs[idx]);
    });

    expect(screen.getByAltText('Kurti 1')).toHaveAttribute('loading', 'eager');
    expect(screen.getByAltText('Kurti 4')).toHaveAttribute('loading', 'eager');
    expect(screen.getByAltText('Kurti 5')).toHaveAttribute('loading', 'lazy');
  });

  test('collectCardImages limits pool to 3 images and pickSessionImageIndex spreads across visits while honoring lockPrimary', () => {
    const product = makeProduct(42);
    expect(collectCardImages(product)).toEqual(['p42-0.jpg', 'p42-1.jpg', 'p42-2.jpg']);

    const seenIndexes = new Set([
      pickSessionImageIndex(product, 0, 4, false, 1),
      pickSessionImageIndex(product, 0, 4, false, 2),
      pickSessionImageIndex(product, 0, 4, false, 3),
    ]);
    expect(seenIndexes).toEqual(new Set([0, 1, 2]));
    expect(pickSessionImageIndex(product, 0, 4, true, 99)).toBe(0);

    // Explicitly renders locked showcase image when lockPrimary is true
    const { container } = render(
      <DynamicCardImage
        item={{ ...product, showcase_image: 'curated.jpg' }}
        lockPrimary
        alt="Showcase Item"
      />,
    );
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(screen.getByAltText('Showcase Item')).toHaveAttribute('src', 'curated.jpg');
  });

  test('never loads extra images without intentional hover, and shows hover angle smoothly on dwell', () => {
    const product = makeProduct(10);
    const { container } = render(
      <MemoryRouter>
        <ProductByCategory data={[product]} />
      </MemoryRouter>,
    );

    const card = container.querySelector('.pbc-product-card');
    expect(container.querySelectorAll('img')).toHaveLength(1);

    // Idle time alone never triggers background image fetching
    act(() => {
      jest.advanceTimersByTime(6000);
    });
    expect(container.querySelectorAll('img')).toHaveLength(1);

    // Quick sweep shorter than 120ms loads zero extra images
    fireEvent.mouseEnter(card);
    act(() => {
      jest.advanceTimersByTime(60);
    });
    fireEvent.mouseLeave(card);
    act(() => {
      jest.advanceTimersByTime(200);
    });
    expect(container.querySelectorAll('img')).toHaveLength(1);

    // Intentional hover (>= 120ms) reveals hover preview smoothly on load without blanking primary image
    fireEvent.mouseEnter(card);
    act(() => {
      jest.advanceTimersByTime(140);
    });
    const imgs = container.querySelectorAll('img');
    expect(imgs).toHaveLength(2);
    const hoverImg = container.querySelector('.dd-card-img--hover');
    expect(hoverImg).not.toHaveClass('is-ready');
    fireEvent.load(hoverImg);
    expect(hoverImg).toHaveClass('is-ready');

    fireEvent.mouseLeave(card);
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  test('preserves card click, Select & Try at Home CTA, and Wishlist stopPropagation', () => {
    const product = makeProduct(77);

    const { container } = render(
      <MemoryRouter>
        <ProductByCategory data={[product]} />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /save to wishlist/i }));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /remove from wishlist/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /select & try at home/i }));
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate.mock.calls[0][0]).toContain('productdetailspage');
    expect(mockNavigate.mock.calls[0][0]).toContain('productid=77');

    fireEvent.click(container.querySelector('.pbc-product-card'));
    expect(mockNavigate).toHaveBeenCalledTimes(2);
  });
});
