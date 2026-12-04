import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DynamicCardImage, { collectCardImages, pickCardImageIndex } from './DynamicCardImage';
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

describe('ProductByCategory 1st/2nd/3rd single-image spread', () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    localStorage.clear();
  });

  test('renders strictly 1 image per card across 1st, 2nd, 3rd positions with eager/lazy attributes', () => {
    const products = [0, 1, 2, 3, 4].map((i) => makeProduct(i + 1));

    const { container } = render(
      <MemoryRouter>
        <ProductByCategory data={products} />
      </MemoryRouter>,
    );

    expect(container.querySelectorAll('.pbc-product-card')).toHaveLength(5);
    expect(container.querySelectorAll('img')).toHaveLength(5);

    // Every consecutive group of 3 cards displays 1st, 2nd, and 3rd images (no repeats)
    const firstThreeIndices = [0, 1, 2].map((idx) => {
      const src = screen.getByAltText(products[idx].productname).getAttribute('src');
      return Number(src.match(/-(\d)\.jpg$/)[1]);
    });
    expect(new Set(firstThreeIndices)).toEqual(new Set([0, 1, 2]));

    // Hovering a card never fetches any extra image
    fireEvent.mouseEnter(container.querySelectorAll('.pbc-product-card')[0]);
    expect(container.querySelectorAll('img')).toHaveLength(5);

    expect(screen.getByAltText('Kurti 1')).toHaveAttribute('loading', 'eager');
    expect(screen.getByAltText('Kurti 4')).toHaveAttribute('loading', 'eager');
    expect(screen.getByAltText('Kurti 5')).toHaveAttribute('loading', 'lazy');
  });

  test('pickCardImageIndex cycles 0/1/2 cleanly and honors lockPrimary for curated showcase items', () => {
    const product = makeProduct(42);
    expect(collectCardImages(product)).toEqual(['p42-0.jpg', 'p42-1.jpg', 'p42-2.jpg']);

    expect([0, 1, 2].map((idx) => pickCardImageIndex(idx, 4, false, 0))).toEqual([0, 1, 2]);
    expect([0, 1, 2].map((idx) => pickCardImageIndex(idx, 4, false, 1))).toEqual([1, 2, 0]);
    expect(pickCardImageIndex(2, 4, true, 1)).toBe(0);

    const { container } = render(
      <DynamicCardImage
        item={{ ...product, showcase_image: 'curated.jpg' }}
        productIndex={2}
        lockPrimary
        alt="Showcase Item"
      />,
    );
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(screen.getByAltText('Showcase Item')).toHaveAttribute('src', 'curated.jpg');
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
