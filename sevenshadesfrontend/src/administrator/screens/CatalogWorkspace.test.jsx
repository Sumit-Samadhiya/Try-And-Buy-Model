import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CatalogWorkspace from './CatalogWorkspace';
import { getData, postData, downloadAdminFile } from '../../services/FetchDjangoApiServices';
jest.mock('../../services/FetchDjangoApiServices', () => ({ getData: jest.fn(), postData: jest.fn(), downloadAdminFile: jest.fn() }));
const category = { id: 1, maincategoryname: 'Clothing' }, sub = { id: 2, maincategoryid: 1, subcategoryname: 'Shirts' }, brand = { id: 3, brandname: 'Test brand' };
const product = { id: 4, maincategoryid: category, subcategoryid: sub, brandid: brand, productname: 'Cotton shirt', description: 'Cotton', icon: '' };
const variant = { id: 5, maincategoryid: category, subcategoryid: sub, brandid: brand, productid: product, productsubname: 'Blue M', description: 'Cotton', qty: 4, price: 500, offerprice: 0, color: 'Blue', size: 'M', offertype: 'None', icon: '' };
beforeEach(() => { jest.clearAllMocks(); getData.mockImplementation(async endpoint => ({ status: true, data: { maincategory_list: [category, { id: 9, maincategoryname: 'Shoes' }], mysubcategory_list: [sub], brand_list: [brand], product_list: [product], productdetails_list: [variant] }[endpoint] })); postData.mockResolvedValue({ status: true, message: 'Saved' }); URL.createObjectURL = jest.fn(() => 'blob:preview'); URL.revokeObjectURL = jest.fn(); });
function show(props) { render(<MemoryRouter><CatalogWorkspace {...props} /></MemoryRouter>); }
async function choose(label, value) { fireEvent.mouseDown(screen.getByRole('combobox', { name: label })); fireEvent.click(await screen.findByRole('option', { name: value })); }
test('variant form only requests valid lists and resets dependent selections', async () => {
  show({ variant: true }); await screen.findByLabelText('Variant name');
  expect(postData).not.toHaveBeenCalled();
  await choose('Category', 'Clothing'); await choose('Subcategory', 'Shirts'); await choose('Product', 'Cotton shirt');
  expect(screen.getByLabelText('Brand')).toHaveTextContent('Test brand');
  await choose('Category', 'Shoes'); expect(screen.getByRole('combobox', { name: 'Product' })).not.toHaveTextContent('Cotton shirt');
  fireEvent.change(screen.getByLabelText('Product images'), { target: { files: [new File(['x'], 'shirt.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: 'Reset' })); expect(screen.queryByAltText('Product image 1')).not.toBeInTheDocument(); expect(screen.getByLabelText('Variant name')).toHaveValue('');
});
test('existing variant loads hierarchy and submits zero offer with stock snapshot', async () => {
  show({ variant: true, list: true }); fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  expect(screen.getByRole('combobox', { name: 'Product' })).toHaveTextContent('Cotton shirt');
  fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '0' } }); fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
  await waitFor(() => expect(postData).toHaveBeenCalledWith('editproductdetails_data', expect.objectContaining({ id: 5, expected_qty: 4, qty: '0', offerprice: 0, size: 'M' }))); await screen.findByText('Saved');
});
test('list search and delete errors are visible', async () => {
  show({ list: true }); await screen.findByText('Cotton shirt'); fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'missing' } }); expect(screen.getByText('No products match these filters.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Reset filters' })); postData.mockResolvedValue({ status: false, message: 'This product has variants.' }); fireEvent.click(screen.getByRole('button', { name: 'Delete' })); fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' })); await screen.findByText('This product has variants.'); expect(screen.getByText('Cotton shirt')).toBeInTheDocument();
});
test('failed catalog loads offer retry without crashing', async () => {
  getData.mockResolvedValue({ status: false, message: 'Offline' }); show({ variant: true }); await screen.findByText('Offline'); expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});

test('size variant matrix: selection, data retention on removal, and validation', async () => {
  show({ variant: true });
  await screen.findByLabelText('Variant name');

  // Fill shared fields
  await choose('Category', 'Clothing');
  await choose('Subcategory', 'Shirts');
  await choose('Product', 'Cotton shirt');
  fireEvent.change(screen.getByLabelText('Variant name'), { target: { value: 'Red Casual' } });
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Casual shirt' } });
  fireEvent.change(screen.getByLabelText('Colour'), { target: { value: 'Red' } });
  fireEvent.change(screen.getByLabelText('Offer type'), { target: { value: 'None' } });

  // 1. Single size select (S) -> exactly 1 row
  fireEvent.click(screen.getByText('S'));
  expect(screen.getByLabelText('Stock for S')).toBeInTheDocument();
  expect(screen.queryByLabelText('Stock for M')).not.toBeInTheDocument();

  // 2. Select M, L, Free Size -> matching rows render
  fireEvent.click(screen.getByText('M'));
  fireEvent.click(screen.getByText('L'));
  fireEvent.click(screen.getByText('Free Size'));
  expect(screen.getByLabelText('Stock for S')).toBeInTheDocument();
  expect(screen.getByLabelText('Stock for M')).toBeInTheDocument();
  expect(screen.getByLabelText('Stock for L')).toBeInTheDocument();
  expect(screen.getByLabelText('Stock for Free Size')).toBeInTheDocument();

  // Enter data in S, M, L
  fireEvent.change(screen.getByLabelText('Stock for S'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Price for S'), { target: { value: '499' } });
  fireEvent.change(screen.getByLabelText('SKU for S'), { target: { value: 'RED-S' } });

  fireEvent.change(screen.getByLabelText('Stock for M'), { target: { value: '35' } });
  fireEvent.change(screen.getByLabelText('Price for M'), { target: { value: '499' } });
  fireEvent.change(screen.getByLabelText('SKU for M'), { target: { value: 'RED-M' } });

  fireEvent.change(screen.getByLabelText('Stock for L'), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText('Price for L'), { target: { value: '549' } });
  fireEvent.change(screen.getByLabelText('SKU for L'), { target: { value: 'RED-L' } });

  // 3. Remove M via Remove button
  fireEvent.click(screen.getByLabelText('Remove M'));
  expect(screen.queryByLabelText('Stock for M')).not.toBeInTheDocument();

  // Verify Data Retention: S and L data still intact
  expect(screen.getByLabelText('Stock for S')).toHaveValue(20);
  expect(screen.getByLabelText('Price for S')).toHaveValue(499);
  expect(screen.getByLabelText('SKU for S')).toHaveValue('RED-S');
  expect(screen.getByLabelText('Stock for L')).toHaveValue(10);
  expect(screen.getByLabelText('Price for L')).toHaveValue(549);
  expect(screen.getByLabelText('SKU for L')).toHaveValue('RED-L');

  // 4. Remove Free Size via chip toggle
  fireEvent.click(screen.getAllByText('Free Size')[0]);
  expect(screen.queryByLabelText('Stock for Free Size')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Stock for S')).toHaveValue(20);

  // 5. Validation: Blank price in S
  fireEvent.change(screen.getByLabelText('Price for S'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: /Create.*variant/i }));
  expect(await screen.findByText('Enter a price (1 or more) for every size.')).toBeInTheDocument();
  expect(postData).not.toHaveBeenCalled();

  // Validation: Blank stock in S
  fireEvent.change(screen.getByLabelText('Price for S'), { target: { value: '499' } });
  fireEvent.change(screen.getByLabelText('Stock for S'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: /Create.*variant/i }));
  expect(await screen.findByText('Enter stock (0–100000) for every size.')).toBeInTheDocument();
  expect(postData).not.toHaveBeenCalled();

  // Fix S, and attach image
  fireEvent.change(screen.getByLabelText('Stock for S'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('Product images'), {
    target: { files: [new File(['dummy'], 'red.png', { type: 'image/png' })] }
  });

  // 6. Submit valid batch
  fireEvent.click(screen.getByRole('button', { name: /Create.*variant/i }));
  await waitFor(() => expect(postData).toHaveBeenCalledWith('productdetails_batch_submit', expect.any(FormData)));

  // Inspect the submitted FormData
  const callArgs = postData.mock.calls.find(c => c[0] === 'productdetails_batch_submit');
  const formData = callArgs[1];
  expect(formData.get('color')).toBe('Red');
  const submittedVariants = JSON.parse(formData.get('variants'));
  expect(submittedVariants).toEqual([
    { size: 'S', qty: '20', price: '499', offerprice: '0', sku: 'RED-S' },
    { size: 'L', qty: '10', price: '549', offerprice: '0', sku: 'RED-L' }
  ]);
});

test('1-step product + variants creation auto-selects single brand and applies quick fill to all sizes', async () => {
  postData
    .mockResolvedValueOnce({ status: true, message: 'Product saved successfully.', id: 42 })
    .mockResolvedValueOnce({ status: true, message: '2 size variants created successfully.', created: 2 });

  show({ variant: false });
  await screen.findByLabelText('Product name');

  expect(screen.getByLabelText('Brand')).toHaveTextContent('Test brand');
  await choose('Category', 'Clothing');
  await choose('Subcategory', 'Shirts');
  fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Linen Co-ord' } });
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Breathable summer co-ord' } });
  fireEvent.change(screen.getByLabelText('Colour'), { target: { value: 'Forest Green' } });

  fireEvent.click(screen.getByText('S'));
  fireEvent.click(screen.getByText('M'));
  fireEvent.change(screen.getByLabelText('All stock'), { target: { value: '12' } });
  fireEvent.change(screen.getByLabelText('All price (₹)'), { target: { value: '999' } });
  fireEvent.change(screen.getByLabelText('All offer (₹)'), { target: { value: '799' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply to all' }));

  expect(screen.getByLabelText('Stock for S')).toHaveValue(12);
  expect(screen.getByLabelText('Price for M')).toHaveValue(999);
  expect(screen.getByLabelText('Offer price for M')).toHaveValue(799);

  fireEvent.change(screen.getByLabelText('Product images'), {
    target: { files: [new File(['img'], 'coord.jpg', { type: 'image/jpeg' })] }
  });

  fireEvent.click(screen.getByRole('button', { name: /Create Product & 2 Variants/i }));

  await waitFor(() => expect(postData).toHaveBeenCalledWith('product_submit', expect.any(FormData)));
  await waitFor(() => expect(postData).toHaveBeenCalledWith('productdetails_batch_submit', expect.any(FormData)));

  const batchCall = postData.mock.calls.find(c => c[0] === 'productdetails_batch_submit')[1];
  expect(batchCall.get('productid')).toBe('42');
  expect(batchCall.get('productsubname')).toBe('Linen Co-ord - Forest Green');
  expect(JSON.parse(batchCall.get('variants'))).toEqual([
    { size: 'S', qty: '12', price: '999', offerprice: '799', sku: '' },
    { size: 'M', qty: '12', price: '999', offerprice: '799', sku: '' },
  ]);
});

test('+ Variant from product row pre-fills description and auto-suggests variant name from colour', async () => {
  show({ list: true });
  await screen.findByText('Cotton shirt');
  fireEvent.click(screen.getByRole('button', { name: '+ Variant' }));

  expect(await screen.findByText('ADDING VARIANT FOR')).toBeInTheDocument();
  expect(screen.getByLabelText('Description')).toHaveValue('Cotton');
  expect(screen.getByLabelText('Variant name')).toHaveValue('Cotton shirt');

  fireEvent.change(screen.getByLabelText('Colour'), { target: { value: 'Olive' } });
  expect(screen.getByLabelText('Variant name')).toHaveValue('Cotton shirt - Olive');
});

test('export buttons download catalog Excel (.xlsx) and CSV files', async () => {
  downloadAdminFile.mockResolvedValue({ status: true, filename: 'doordrape-catalog.xlsx' });
  show({ list: true });
  await screen.findByText('Cotton shirt');

  fireEvent.click(screen.getByRole('button', { name: /Export Excel/i }));
  await waitFor(() =>
    expect(downloadAdminFile).toHaveBeenCalledWith(
      expect.stringContaining('admin_catalog_export?export_type=xlsx'),
      'doordrape-catalog.xlsx',
    )
  );
  await waitFor(() => expect(screen.getByRole('button', { name: /Export CSV/i })).not.toBeDisabled());

  fireEvent.click(screen.getByRole('button', { name: /Export CSV/i }));
  await waitFor(() =>
    expect(downloadAdminFile).toHaveBeenCalledWith(
      expect.stringContaining('admin_catalog_export?export_type=csv'),
      'doordrape-catalog.csv',
    )
  );
});

test('auto-fill from Flow paste text and JSON bundle fills fields, matches category, sorts images, and selects sizes', async () => {
  show({});
  await screen.findByLabelText('Product name');

  // 1. Test pasting Flow "Copy All Listing Text" via inline paste box
  Object.defineProperty(navigator, 'clipboard', {
    value: { readText: jest.fn().mockRejectedValue(new Error('denied')) },
    configurable: true,
  });

  fireEvent.click(screen.getByRole('button', { name: /Paste from Flow/i }));
  const pasteField = await screen.findByPlaceholderText(/Paste Flow "Copy All Listing Text"/i);
  fireEvent.change(pasteField, {
    target: {
      value: `=== SEO PRODUCT TITLE ===
Embroidered Wine Cotton Shirt

=== COLOR SHADES ===
Primary: Wine Velvet | Secondary: Cream

=== PRODUCT DESCRIPTION ===
Breathable cotton-feel festive shirt with clean tailored drape.

=== CATEGORY & TAGS ===
Category: Clothing - Shirts
Tags: festive kurta, embroidered cotton, diwali wear, breathable`,
    },
  });
  fireEvent.click(screen.getByRole('button', { name: /Apply & Auto-Fill/i }));

  expect(screen.getByLabelText('Product name')).toHaveValue('Embroidered Wine Cotton Shirt');
  expect(screen.getByLabelText('Colour')).toHaveValue('Wine Velvet');
  expect(screen.getByLabelText('Description')).toHaveValue('Breathable cotton-feel festive shirt with clean tailored drape.');
  expect(screen.getByLabelText(/Search Keywords/i)).toHaveValue('festive kurta, embroidered cotton, diwali wear, breathable');
  expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Clothing');
  expect(screen.getByRole('combobox', { name: 'Subcategory' })).toHaveTextContent('Shirts');
  expect(screen.getByLabelText('Stock for S')).toBeInTheDocument();

  // 2. Test importing a full .json Flow Bundle (with base64 images + price + sizes)
  const bundle = {
    source: 'doordrape-flow',
    title: 'Flow Bundle Linen Shirt',
    colors: 'Primary: Ivory Cream',
    overview: 'Soft linen shirt bundle import',
    keywords: 'linen shirt, summer wear, beach resort shirt',
    category: 'Clothing - Shirts',
    mrp: 1199,
    offerprice: 899,
    sizes: ['M', 'L'],
    qty: 7,
    images: [
      { filename: 'catalog_2__on_model_lifestyle.png', mimeType: 'image/png', base64: 'AQID' },
      { filename: 'catalog_1__clean_studio.png', mimeType: 'image/png', base64: 'AQID' },
    ],
  };
  const bundleInput = document.querySelector('input[accept=".json,application/json"]');
  const jsonFile = new File([JSON.stringify(bundle)], 'doordrape-bundle.json', { type: 'application/json' });
  jsonFile.text = async () => JSON.stringify(bundle);
  fireEvent.change(bundleInput, { target: { files: [jsonFile] } });

  await waitFor(() => expect(screen.getByLabelText('Stock for M')).toHaveValue(7));
  expect(screen.getByLabelText(/Search Keywords/i)).toHaveValue('linen shirt, summer wear, beach resort shirt');
  expect(screen.getByLabelText('Price for M')).toHaveValue(1199);
  expect(screen.getByLabelText('Offer price for M')).toHaveValue(899);
  expect(screen.getAllByAltText(/Product image /i)).toHaveLength(2);
});

test('editing a specific variant allows changing category, subcategory, brand and size independently', async () => {
  const shoesSub = { id: 10, maincategoryid: 9, subcategoryname: 'Sneakers' };
  const otherBrand = { id: 11, brandname: 'Urban Co' };
  getData.mockImplementation(async endpoint => ({
    status: true,
    data: {
      maincategory_list: [category, { id: 9, maincategoryname: 'Shoes' }],
      mysubcategory_list: [sub, shoesSub],
      brand_list: [brand, otherBrand],
      product_list: [product],
      productdetails_list: [variant],
    }[endpoint],
  }));

  show({ variant: true, list: true });
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

  await choose('Category', 'Shoes');
  await choose('Subcategory', 'Sneakers');
  await choose('Brand', 'Urban Co');
  fireEvent.change(screen.getByLabelText('Size'), { target: { value: 'XL' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save details' }));

  await waitFor(() => expect(postData).toHaveBeenCalledWith('editproductdetails_data', expect.objectContaining({
    id: 5,
    maincategoryid: '9',
    subcategoryid: '10',
    brandid: '11',
    productid: '4',
    size: 'XL',
  })));
});

test('subcategories marked for_both appear under both Men and Women in CatalogWorkspace', async () => {
  const men = { id: 1, maincategoryname: 'Men' };
  const women = { id: 2, maincategoryname: 'Women' };
  const sharedSub = { id: 21, maincategoryid: men, subcategoryname: 'Unisex Hoodies', for_both: true };
  getData.mockImplementation(async endpoint => ({
    status: true,
    data: {
      maincategory_list: [men, women],
      mysubcategory_list: [sharedSub],
      brand_list: [brand],
      product_list: [product],
      productdetails_list: [variant],
    }[endpoint],
  }));

  show({});
  await screen.findByLabelText('Product name');

  await choose('Category', 'Women');
  await choose('Subcategory', 'Unisex Hoodies');
  expect(screen.getByRole('combobox', { name: 'Subcategory' })).toHaveTextContent('Unisex Hoodies');
});

test('product list hides Quick Shopkeeper Intake and product form supports shopkeeper dropdown and + Shop quick-add', async () => {
  const shop1 = { id: 1, shop_code: 'SH01', shop_name: 'Sharma Menswear' };
  getData.mockImplementation(async endpoint => ({
    status: true,
    data: {
      maincategory_list: [category],
      mysubcategory_list: [sub],
      brand_list: [brand],
      product_list: [{ ...product, shopkeeper: 1, shopkeeper_info: shop1 }],
      productdetails_list: [variant],
      shopkeeper_list: [shop1],
    }[endpoint],
  }));

  show({ list: true });
  expect(await screen.findByText('Cotton shirt')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Quick Shopkeeper Intake/i })).not.toBeInTheDocument();
  expect(screen.getByText('🏪 SH01 · Sharma Menswear')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '+ Add Product' }));
  expect(await screen.findByRole('combobox', { name: /Partner Shopkeeper/i })).toBeInTheDocument();

  postData.mockResolvedValueOnce({
    status: true,
    data: { id: 2, shop_code: 'SH02', shop_name: 'Royal Garments' },
  });
  fireEvent.click(screen.getByRole('button', { name: '+ Shop' }));
  fireEvent.change(await screen.findByLabelText(/Shop Name/i), { target: { value: 'Royal Garments' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Shopkeeper' }));

  await waitFor(() => expect(postData).toHaveBeenCalledWith('shopkeeper_save', expect.objectContaining({
    shop_name: 'Royal Garments',
  })));
  await waitFor(
    () => expect(screen.getByRole('combobox', { name: /Partner Shopkeeper/i })).toHaveTextContent('SH02 · Royal Garments'),
    { timeout: 4000 }
  );
}, 15000);


