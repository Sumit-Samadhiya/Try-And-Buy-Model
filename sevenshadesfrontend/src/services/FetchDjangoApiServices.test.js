import axios from 'axios';
import { postData, logout, catalogData, clearCatalogCache, clearCsrfToken, prefetchCategory } from './FetchDjangoApiServices';

jest.mock('axios', () => ({ create: jest.fn(options => ({ defaults: options, get: jest.fn(), post: jest.fn() })) }));
const api = axios.create.mock.results[0].value;

test('catalog retry recovers a transient error without permitting mutation retries', async () => {
  api.get.mockRejectedValueOnce({ response: { status: 503 } }).mockResolvedValueOnce({ data: { status: true, data: [{ id: 1 }] } });
  expect((await catalogData('user_maincategory_list')).status).toBe(true);
  expect(api.get).toHaveBeenCalledTimes(2);
  await expect(catalogData('try_order_create', {})).rejects.toThrow('Catalog endpoint required');
});

beforeEach(() => { clearCsrfToken(); clearCatalogCache(); localStorage.clear(); api.get.mockReset(); api.post.mockReset(); });

test('catalog shares concurrent requests, caches success briefly, and refreshes expired data', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
  api.get.mockResolvedValue({ data: { status: true, data: [] } });
  await Promise.all([catalogData('user_banner_list'), catalogData('user_banner_list')]);
  await catalogData('user_banner_list');
  expect(api.get).toHaveBeenCalledTimes(1);
  now.mockReturnValue(62000);
  await catalogData('user_banner_list');
  expect(api.get).toHaveBeenCalledTimes(2);
  now.mockRestore();
});

test('catalog failures are never cached', async () => {
  api.get.mockResolvedValue({ data: { status: false, httpStatus: 400 } });
  await catalogData('user_banner_list');
  await catalogData('user_banner_list');
  expect(api.get).toHaveBeenCalledTimes(2);
});

test('mutations send a server-issued CSRF token using credentialed transport', async () => {
  api.get.mockResolvedValue({ data: { csrfToken: 'server-token' } });
  api.post.mockResolvedValue({ data: { status: true } });
  await postData('fetch_user_address', {});
  expect(api.defaults.withCredentials).toBe(true);
  expect(api.post).toHaveBeenCalledWith('fetch_user_address', {}, { headers: { 'X-CSRFToken': 'server-token' } });
});

test('unauthorized response clears cached accounts and returns a usable error', async () => {
  localStorage.setItem('sevenshades_user', '{}');
  api.get.mockResolvedValue({ data: { csrfToken: 'token' } });
  api.post.mockRejectedValue({ response: { status: 401, data: { message: 'Please sign in.' } } });
  const result = await postData('fetch_user_address', {});
  expect(result.status).toBe(false);
  expect(result.httpStatus).toBe(401);
  expect(localStorage.getItem('sevenshades_user')).toBeNull();
});

test('logout revokes the server session and removes cached tasks', async () => {
  localStorage.setItem('delivery_tasks_live_v1', '[{}]');
  api.get.mockResolvedValue({ data: { csrfToken: 'token' } });
  api.post.mockResolvedValue({ data: { status: true } });
  await logout();
  expect(api.post.mock.calls[0][0]).toBe('auth_logout');
  expect(localStorage.getItem('delivery_tasks_live_v1')).toBeNull();
});

test('stored application JWT is used and removed after logout', async () => {
  localStorage.setItem('sevenshades_token', 'app-jwt');
  api.post.mockResolvedValue({data:{status:true}});
  await logout();
  expect(api.post).toHaveBeenCalledWith('auth_logout', {}, {headers:{Authorization:'Bearer app-jwt'}});
  expect(api.get).not.toHaveBeenCalled();
  expect(localStorage.getItem('sevenshades_token')).toBeNull();
});

 test('sequential session requests reuse CSRF but logout invalidates it', async () => {
  api.get.mockResolvedValue({data:{csrfToken:'fresh'}});
  api.post.mockResolvedValue({data:{status:true}});
  await postData('fetch_user_address', {});
  await postData('fetch_user_address', {});
  expect(api.get).toHaveBeenCalledTimes(1);
  await logout();
  await postData('fetch_user_address', {});
  expect(api.get).toHaveBeenCalledTimes(2);
 });
 test('CSRF rejection invalidates token without replaying a mutation', async () => {
  api.get.mockResolvedValue({data:{csrfToken:'fresh'}});
  api.post.mockRejectedValueOnce({response:{status:403}}).mockResolvedValue({data:{status:true}});
  await postData('fetch_user_address', {});
  expect(api.post).toHaveBeenCalledTimes(1);
  await postData('fetch_user_address', {});
  expect(api.get).toHaveBeenCalledTimes(2);
 });

test('hover prefetch is reused by the category page', async () => {
  api.get.mockResolvedValue({data:{status:true,data:[{id:7}]}});
  await prefetchCategory(7);
  const result = await catalogData('user_product_list?page=1&page_size=12&maincategoryid=7');
  expect(result.data).toEqual([{id:7}]);
  expect(api.get).toHaveBeenCalledTimes(1);
});

test('pre-auth OTP and signup endpoints do not attach stale bearer tokens', async () => {
  localStorage.setItem('sevenshades_token', 'stale-expired-jwt');
  api.get.mockResolvedValue({ data: { csrfToken: 'fresh-csrf' } });
  api.post.mockResolvedValue({ data: { status: true } });

  await postData('auth/send-whatsapp-otp', { phone: '9876543210', purpose: 'signup' });
  const sendCallConfig = api.post.mock.calls[0][2];
  expect(sendCallConfig.headers.Authorization).toBeUndefined();
  expect(sendCallConfig.headers['X-CSRFToken']).toBe('fresh-csrf');
});
