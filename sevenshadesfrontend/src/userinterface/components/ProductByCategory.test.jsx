import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('ProductByCategory dynamic cards', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockNavigate.mockReset();
    localStorage.clear();
    setVisibility('visible');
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

  test('starts each adjacent card on productIndex % images.length with eager/lazy loading and 1 initial img', () => {
    const products = [0, 1, 2, 3, 4].map((i) => makeProduct(i + 1));

    const { container } = render(
      <MemoryRouter>
        <ProductByCategory data={products} />
      </MemoryRouter>,
    );

    const cards = container.querySelectorAll('.pbc-product-card');
    expect(cards).toHaveLength(5);

    // Only 1 <img> per card initially (no 4x download penalty)
    expect(container.querySelectorAll('img')).toHaveLength(5);

    expect(screen.getByAltText('Kurti 1')).toHaveAttribute('src', 'p1-0.jpg');
    expect(screen.getByAltText('Kurti 2')).toHaveAttribute('src', 'p2-1.jpg');
    expect(screen.getByAltText('Kurti 3')).toHaveAttribute('src', 'p3-2.jpg');
    expect(screen.getByAltText('Kurti 4')).toHaveAttribute('src', 'p4-3.jpg');
    expect(screen.getByAltText('Kurti 5')).toHaveAttribute('src', 'p5-0.jpg');

    expect(screen.getByAltText('Kurti 1')).toHaveAttribute('loading', 'eager');
    expect(screen.getByAltText('Kurti 4')).toHaveAttribute('loading', 'eager');
    expect(screen.getByAltText('Kurti 5')).toHaveAttribute('loading', 'lazy');
  });

  test('auto-cycles with per-card offset, crossfade classes, hover pause, and visibilityState pause', () => {
    const products = [makeProduct(10), makeProduct(20)];

    const { container } = render(
      <MemoryRouter>
        <ProductByCategory data={products} />
      </MemoryRouter>,
    );

    const img1 = () => screen.getByAltText('Kurti 10');
    const img2 = () => screen.getByAltText('Kurti 20');

    expect(img1()).toHaveAttribute('src', 'p10-0.jpg');
    expect(img2()).toHaveAttribute('src', 'p20-1.jpg');

    // Card 0 advances at 2500ms; Card 1 waits for +350ms stagger offset
    act(() => {
      jest.advanceTimersByTime(2550);
    });
    expect(img1()).toHaveAttribute('src', 'p10-1.jpg');
    expect(img1()).toHaveClass('dd-card-img--entering');
    expect(container.querySelectorAll('.dd-card-img--leaving')).toHaveLength(1);
    expect(img2()).toHaveAttribute('src', 'p20-1.jpg');

    // Card 1 advances at 2850ms; Card 0 crossfade cleanup finishes after 480ms
    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(img2()).toHaveAttribute('src', 'p20-2.jpg');

    // Pause on hover for Card 0
    const card0 = container.querySelectorAll('.pbc-product-card')[0];
    fireEvent.mouseEnter(card0);
    act(() => {
      jest.advanceTimersByTime(5200);
    });
    expect(img1()).toHaveAttribute('src', 'p10-1.jpg');

    // Resume on mouseLeave
    fireEvent.mouseLeave(card0);
    act(() => {
      jest.advanceTimersByTime(2550);
    });
    expect(img1()).toHaveAttribute('src', 'p10-2.jpg');

    // Pause when browser tab becomes hidden
    act(() => {
      setVisibility('hidden');
    });
    act(() => {
      jest.advanceTimersByTime(5200);
    });
    expect(img1()).toHaveAttribute('src', 'p10-2.jpg');

    // Resume when tab is visible again
    act(() => {
      setVisibility('visible');
    });
    act(() => {
      jest.advanceTimersByTime(2550);
    });
    expect(img1()).toHaveAttribute('src', 'p10-3.jpg');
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
