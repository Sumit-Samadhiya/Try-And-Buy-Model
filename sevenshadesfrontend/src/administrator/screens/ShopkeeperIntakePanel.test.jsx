import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ShopkeeperIntakePanel from './ShopkeeperIntakePanel';
import { getData, postData } from '../../services/FetchDjangoApiServices';
import { composeStudioEcomPhoto, createFreeStudioPhoto } from '../../services/studioPhotoProcessor';

jest.mock('../../services/FetchDjangoApiServices', () => ({
  getData: jest.fn(),
  postData: jest.fn(),
  serverURL: 'http://localhost:8000',
}));

jest.mock('../../services/studioPhotoProcessor', () => {
  const actual = jest.requireActual('../../services/studioPhotoProcessor');
  return {
    ...actual,
    createFreeStudioPhoto: jest.fn(),
    composeStudioEcomPhoto: jest.fn(),
  };
});

const catalog = {
  categories: [{ id: 1, maincategoryname: 'Men' }],
  subcategories: [{ id: 2, maincategoryid: 1, subcategoryname: 'Shirts' }],
  brands: [{ id: 3, brandname: 'Partner Store' }],
};

const shop = { id: 10, shop_code: 'SH01', shop_name: 'Gupta Menswear', default_markup: 150 };
const draftItem = {
  id: 101,
  unique_code: 'SH01-001',
  shopkeeper_id: 10,
  shop_code: 'SH01',
  shop_name: 'Gupta Menswear',
  maincategoryid: 1,
  maincategoryname: 'Men',
  subcategoryid: 2,
  subcategoryname: 'Shirts',
  brandid: 3,
  brandname: 'Partner Store',
  product_name: 'Emerald Casual Shirt',
  description: 'Breathable cotton shirt',
  color: 'Emerald',
  cost_price: 500,
  markup_amount: 150,
  website_price: 650,
  sizes_json: [{ size: 'M', qty: 2 }],
  photo_list: ['static/shirt.jpg'],
  ai_source: 'gemini',
  status: 'DRAFT',
};

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  getData.mockImplementation(async url => {
    if (url === 'shopkeeper_list') return { status: true, data: [shop] };
    if (url === 'intake_list') return { status: true, data: [draftItem] };
    if (url.startsWith('intake_export_sheet')) {
      return { status: true, data: { shopkeeper: shop, items: [draftItem], total_items: 1, total_pieces: 2 } };
    }
    return { status: true, data: [] };
  });
  postData.mockResolvedValue({ status: true, message: 'Uploaded 1 item to website.', published_count: 1 });
  URL.createObjectURL = jest.fn(() => 'blob:preview');
  URL.revokeObjectURL = jest.fn();
  global.fetch = jest.fn(async () => ({
    blob: async () => new Blob(['model'], { type: 'image/jpeg' }),
  }));
});

test('supports separate camera and gallery inputs plus immediate photo removal', async () => {
  render(
    <MemoryRouter>
      <ShopkeeperIntakePanel catalog={catalog} />
    </MemoryRouter>
  );

  await screen.findByText('SH01-001');
  const camBtn = screen.getByText('📷 Take Photo');
  const galBtn = screen.getByText('🖼️ Choose from Gallery');
  const camInput = camBtn.querySelector('input');
  const galInput = galBtn.querySelector('input');
  expect(camInput).toHaveAttribute('capture', 'environment');
  expect(galInput).not.toHaveAttribute('capture');

  fireEvent.change(galInput, { target: { files: [new File(['img'], 'shirt1.jpg', { type: 'image/jpeg' })] } });
  expect(await screen.findByAltText('Capture 1')).toBeInTheDocument();

  createFreeStudioPhoto.mockResolvedValue({
    file: new File(['studio'], 'shirt1_studio.jpg', { type: 'image/jpeg' }),
    mode: 'browser_ai',
  });
  fireEvent.click(screen.getByRole('button', { name: /Studio/i }));
  await waitFor(() => expect(createFreeStudioPhoto).toHaveBeenCalled());
  expect(await screen.findByRole('button', { name: /Undo/i })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Undo/i }));
  expect(screen.queryByRole('button', { name: /Undo/i })).not.toBeInTheDocument();

  fireEvent.click(screen.getByLabelText('Remove photo 1'));
  expect(screen.queryByAltText('Capture 1')).not.toBeInTheDocument();
});

test('shows shopkeeper rate, +150 website price, and supports one-by-one and bulk publish', async () => {
  const onCatalogChanged = jest.fn();
  render(
    <MemoryRouter>
      <ShopkeeperIntakePanel catalog={catalog} onCatalogChanged={onCatalogChanged} />
    </MemoryRouter>
  );

  await screen.findByText('SH01-001');
  expect(screen.getByText('Emerald Casual Shirt')).toBeInTheDocument();
  expect(screen.getByText('₹500')).toBeInTheDocument();
  expect(screen.getByText('₹650')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Upload to Website' }));
  await waitFor(() => {
    expect(postData).toHaveBeenCalledWith('intake_publish', { ids: [101] });
    expect(onCatalogChanged).toHaveBeenCalled();
  });
});

test('opens large photo preview for captured Original vs Studio photos and staging items', async () => {
  render(
    <MemoryRouter>
      <ShopkeeperIntakePanel catalog={catalog} />
    </MemoryRouter>
  );

  await screen.findByText('SH01-001');
  const galBtn = screen.getByText('🖼️ Choose from Gallery');
  const galInput = galBtn.querySelector('input');

  fireEvent.change(galInput, { target: { files: [new File(['img'], 'shirt1.jpg', { type: 'image/jpeg' })] } });
  const thumb = await screen.findByAltText('Capture 1');

  fireEvent.click(thumb);
  expect(await screen.findByText('Photo Preview (1 of 1)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  createFreeStudioPhoto.mockResolvedValue({
    file: new File(['studio'], 'shirt1_studio.jpg', { type: 'image/jpeg' }),
    cutoutBlob: new Blob(['cutout'], { type: 'image/png' }),
    mode: 'browser_ai',
  });
  composeStudioEcomPhoto.mockResolvedValue(new File(['restyled'], 'shirt1_studio.jpg', { type: 'image/jpeg' }));
  fireEvent.click(screen.getByRole('button', { name: /Studio/i }));
  await waitFor(() => expect(createFreeStudioPhoto).toHaveBeenCalled());

  fireEvent.click(screen.getByLabelText('Preview photo 1'));
  expect(await screen.findByText('Original')).toBeInTheDocument();
  expect(screen.getByText('Studio')).toBeInTheDocument();

  fireEvent.click(screen.getByText('Pure White'));
  await waitFor(() =>
    expect(composeStudioEcomPhoto).toHaveBeenCalledWith(
      expect.any(Blob),
      'shirt1.jpg',
      expect.objectContaining({ backdrop: 'pure_white' })
    )
  );
  fireEvent.click(screen.getByText('Fabric Pop'));
  fireEvent.click(screen.getByRole('button', { name: /⟳ \+5°/i }));
  await waitFor(() =>
    expect(composeStudioEcomPhoto).toHaveBeenCalledWith(
      expect.any(Blob),
      'shirt1.jpg',
      expect.objectContaining({ backdrop: 'pure_white', lighting: 'vibrant', rotateDeg: 5 })
    )
  );

  fireEvent.click(screen.getByRole('button', { name: /Undo to Original/i }));
  expect(screen.queryByText('Studio')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

  const stagedImg = screen.getByAltText('Emerald Casual Shirt');
  fireEvent.click(stagedImg);
  expect(await screen.findByText('SH01-001 — Emerald Casual Shirt')).toBeInTheDocument();
  expect(screen.getByText('Shop Rate: ₹500')).toBeInTheDocument();
  expect(screen.getByText('Website Price: ₹650')).toBeInTheDocument();
});

test('generates AI model photoshoot images and appends them to captures', async () => {
  postData.mockImplementation(async url => {
    if (url === 'intake_photoshoot') {
      return {
        status: true,
        data: {
          shots: [
            { id: 'mannequin_ghost', label: '3D Ghost Mannequin', mime_type: 'image/jpeg', data_url: 'data:image/jpeg;base64,g1' },
            { id: 'man_front', label: 'Model Front', mime_type: 'image/jpeg', data_url: 'data:image/jpeg;base64,abc' },
            { id: 'man_editorial', label: 'Model Editorial', mime_type: 'image/jpeg', data_url: 'data:image/jpeg;base64,def' },
          ],
          notice: 'Transferred outfit onto 3 studio photos!',
        },
      };
    }
    return { status: true, message: 'ok' };
  });

  render(
    <MemoryRouter>
      <ShopkeeperIntakePanel catalog={catalog} />
    </MemoryRouter>
  );

  await screen.findByText('SH01-001');
  const galBtn = screen.getByText('🖼️ Choose from Gallery');
  const galInput = galBtn.querySelector('input');
  fireEvent.change(galInput, { target: { files: [new File(['img'], 'shirt1.jpg', { type: 'image/jpeg' })] } });
  expect(await screen.findByAltText('Capture 1')).toBeInTheDocument();

  fireEvent.click(screen.getByLabelText('AI Model Shoot 1'));
  await waitFor(() => expect(postData).toHaveBeenCalledWith('intake_photoshoot', expect.any(FormData)));
  expect(await screen.findByAltText('Capture 2')).toBeInTheDocument();
  expect(await screen.findByAltText('Capture 3')).toBeInTheDocument();
  expect(await screen.findByAltText('Capture 4')).toBeInTheDocument();
});
