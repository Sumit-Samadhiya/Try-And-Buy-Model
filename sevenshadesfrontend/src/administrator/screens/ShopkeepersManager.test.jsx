import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ShopkeepersManager from './ShopkeepersManager';
import { getData, postData } from '../../services/FetchDjangoApiServices';

jest.mock('../../services/FetchDjangoApiServices', () => ({
  getData: jest.fn(),
  postData: jest.fn(),
}));

const initialShops = [
  {
    id: 1,
    shop_code: 'SH01',
    shop_name: 'Sharma Menswear',
    owner_name: 'Rajesh Sharma',
    phone: '9811111111',
    address: 'Sadar Bazar, Jhansi',
    default_markup: 150,
    is_active: true,
    product_count: 4,
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  getData.mockResolvedValue({ status: true, data: initialShops });
  postData.mockResolvedValue({
    status: true,
    data: {
      id: 2,
      shop_code: 'SH02',
      shop_name: 'Royal Garments',
      owner_name: 'Vikram Verma',
      phone: '9822222222',
      address: 'Sipri Bazar, Jhansi',
      default_markup: 150,
      is_active: true,
      product_count: 0,
    },
  });
});

test('lists registered partner shopkeepers and creates a new shopkeeper cleanly', async () => {
  render(
    <MemoryRouter>
      <ShopkeepersManager />
    </MemoryRouter>
  );

  expect(await screen.findAllByText('Sharma Menswear')).not.toHaveLength(0);
  expect(getData).toHaveBeenCalledWith('shopkeeper_list?include_inactive=1');

  fireEvent.click(screen.getByRole('button', { name: /\+ Add Shopkeeper/i }));
  fireEvent.change(await screen.findByLabelText(/Shop Name/i), { target: { value: 'Royal Garments' } });
  fireEvent.change(screen.getByLabelText(/Owner \/ Contact Person Name/i), { target: { value: 'Vikram Verma' } });
  fireEvent.change(screen.getByLabelText(/Shop Phone Number/i), { target: { value: '9822222222' } });
  fireEvent.change(screen.getByLabelText(/Shop Pickup Address/i), { target: { value: 'Sipri Bazar, Jhansi' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Shopkeeper' }));

  await waitFor(() =>
    expect(postData).toHaveBeenCalledWith('shopkeeper_save', expect.objectContaining({
      shop_name: 'Royal Garments',
      owner_name: 'Vikram Verma',
      phone: '9822222222',
      address: 'Sipri Bazar, Jhansi',
    }))
  );
  expect(await screen.findByText(/Saved shopkeeper SH02/)).toBeInTheDocument();
});
