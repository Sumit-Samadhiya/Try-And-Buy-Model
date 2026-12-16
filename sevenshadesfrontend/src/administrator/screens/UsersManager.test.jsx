import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import UsersManager from './UsersManager';
import { getData, postData } from '../../services/FetchDjangoApiServices';

jest.mock('../../services/FetchDjangoApiServices', () => ({
  getData: jest.fn(),
  postData: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
});

test('loads saved users from backend and saves a new customer user', async () => {
  getData
    .mockResolvedValueOnce({
      status: true,
      total: 1,
      summary: { total_users: 1, with_orders: 1, with_addresses: 1, with_email: 1 },
      data: [
        {
          mobileno: '8840476647',
          fname: 'Sumit',
          lname: 'Samadhiya',
          emailid: 'sumit@example.com',
          addresses_count: 1,
          addresses: [{ id: 1, address: '12 Civil Lines', city: 'Jhansi', postcode: '284001', address_type: 'Residential' }],
          orders_count: 2,
        },
      ],
    })
    .mockResolvedValueOnce({
      status: true,
      total: 2,
      summary: { total_users: 2, with_orders: 1, with_addresses: 1, with_email: 1 },
      data: [
        { mobileno: '8840476647', fname: 'Sumit', lname: 'Samadhiya', emailid: 'sumit@example.com', addresses_count: 1, addresses: [], orders_count: 2 },
        { mobileno: '9876543210', fname: 'Priya', lname: '', emailid: '', addresses_count: 0, addresses: [], orders_count: 0 },
      ],
    });
  postData.mockResolvedValueOnce({ status: true, created: true, message: 'Customer created and saved to backend.' });

  render(
    <MemoryRouter>
      <UsersManager />
    </MemoryRouter>
  );

  expect(await screen.findByText('Sumit Samadhiya')).toBeInTheDocument();
  expect(screen.getByText('+91 8840476647')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /Add \/ Save User/i }));

  fireEvent.change(screen.getByLabelText(/^Mobile Number/i), { target: { value: '+91 9876543210' } });
  fireEvent.change(screen.getByLabelText(/First Name/i), { target: { value: 'Priya' } });
  fireEvent.change(screen.getByLabelText(/^Password/i), { target: { value: 'StrongPass!123' } });

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Save User Data/i }));
  });

  expect(postData).toHaveBeenCalledWith('admin_user_save', {
    mobileno: '9876543210',
    fname: 'Priya',
    lname: '',
    password: 'StrongPass!123',
    is_edit: false,
  });
  expect(await screen.findByText('Customer created and saved to backend.')).toBeInTheDocument();
});
