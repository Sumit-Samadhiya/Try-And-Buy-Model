import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ShowcaseManager from './ShowcaseManager';
import { getData, postData } from '../../services/FetchDjangoApiServices';

jest.mock('../../services/FetchDjangoApiServices', () => ({
  getData: jest.fn(),
  postData: jest.fn(),
  serverURL: 'https://backend.example',
}));

const categories = [
  { id: 4, maincategoryname: 'Women' },
  { id: 5, maincategoryname: 'Men' },
];

beforeEach(() => {
  jest.clearAllMocks();
  getData.mockResolvedValue({
    status: true,
    maincategoryid: 4,
    maincategoryname: 'Women',
    items: [],
    products: [
      {
        id: 10,
        productname: 'Forest Co-ord',
        subcategoryname: 'Kurtis',
        brandname: 'DoorDrape',
        images: ['static/img1.jpg', 'static/img2.jpg'],
        variants: [{ variant_id: 21, color: 'Green', images: ['static/img1.jpg', 'static/img2.jpg'], price: 999, offerprice: 799 }],
      },
    ],
  });
  postData.mockResolvedValue({ status: true, message: 'Updated Women homepage showcase (1 item).' });
});

test('admin can pick product and choose second image instead of first for Shop for Women', async () => {
  render(<ShowcaseManager categories={categories} />);

  await waitFor(() => expect(getData).toHaveBeenCalledWith('admin_showcase_get?maincategoryid=4'));
  const prodSelect = screen.getByRole('combobox', { name: 'Select Product (Slot 1)' });
  await waitFor(() => expect(prodSelect).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.mouseDown(prodSelect);
  fireEvent.click(await screen.findByRole('option', { name: /Forest Co-ord/i }));

  fireEvent.click(await screen.findByRole('button', { name: 'Select image 2 for slot 1' }));
  fireEvent.change(screen.getAllByLabelText('Badge label (optional)')[0], { target: { value: 'Best Seller' } });

  fireEvent.click(screen.getByRole('button', { name: /Save Shop for Women/i }));

  await waitFor(() =>
    expect(postData).toHaveBeenCalledWith('admin_showcase_save', {
      maincategoryid: 4,
      items: [
        {
          product_id: 10,
          variant_id: 21,
          selected_image: 'static/img2.jpg',
          custom_badge: 'Best Seller',
          custom_title: '',
        },
      ],
    })
  );
});

test('admin can manage Explore by Category order, cover image, and title', async () => {
  getData.mockImplementation((endpoint) => {
    if (endpoint === 'admin_explore_get') {
      return Promise.resolve({
        status: true,
        items: [],
        subcategories: [
          {
            id: 17,
            subcategoryname: "Women's Co-ord Sets",
            maincategoryname: 'Women',
            icon: 'static/sub_default.jpg',
            images: ['static/sub_default.jpg', 'static/sub_product_cover.jpg'],
          },
        ],
      });
    }
    return Promise.resolve({ status: true, maincategoryid: 4, maincategoryname: 'Women', items: [], products: [] });
  });
  postData.mockResolvedValue({ status: true, message: 'Updated Explore by Category (1 item).' });

  render(<ShowcaseManager categories={categories} />);
  fireEvent.click(screen.getByRole('button', { name: 'Explore by Category' }));

  await waitFor(() => expect(getData).toHaveBeenCalledWith('admin_explore_get'));
  const catSelect = screen.getByRole('combobox', { name: 'Select Category (Slot 1)' });
  await waitFor(() => expect(catSelect).not.toHaveAttribute('aria-disabled', 'true'));
  fireEvent.mouseDown(catSelect);
  fireEvent.click(await screen.findByRole('option', { name: /Women's Co-ord Sets/i }));

  fireEvent.click(await screen.findByRole('button', { name: 'Select category image 2 for slot 1' }));
  fireEvent.change(screen.getAllByLabelText('Display title (optional)')[0], { target: { value: 'Trending Co-ords' } });

  fireEvent.click(screen.getByRole('button', { name: /Save Explore by Category/i }));

  await waitFor(() =>
    expect(postData).toHaveBeenCalledWith('admin_explore_save', {
      items: [
        {
          subcategory_id: 17,
          selected_image: 'static/sub_product_cover.jpg',
          custom_title: 'Trending Co-ords',
        },
      ],
    })
  );
});
