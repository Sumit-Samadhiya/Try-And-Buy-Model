import { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, ButtonGroup, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel, Grid, IconButton, LinearProgress, MenuItem, Paper, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, TextField, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { getData, postData, downloadAdminFile } from '../../services/FetchDjangoApiServices';
import { validateFields } from '../../services/validation';
import imageUrl from '../../services/imageUrl';
import { formatShopTag } from '../../services/shopGrouping';
import { ShopkeeperDialog } from './ShopkeepersManager';
import ShowcaseManager from './ShowcaseManager';
import {
  loadCatalogDefaults,
  parseFlowInput,
  saveCatalogDefaults,
  sortCatalogFiles,
  subcategoryMatchesMainCategory,
} from './flowImportHelper';

const idOf = value => String(value?.id ?? value ?? '');
const blank = { maincategoryid: '', subcategoryid: '', brandid: '', productid: '', productname: '', productsubname: '', description: '', keywords: '', shopkeeper: '', qty: '0', price: '', offerprice: '0', color: '', size: '', offertype: 'None', sku: '' };
const endpoints = variant => variant ? { list: 'productdetails_list', create: 'productdetails_submit', batch: 'productdetails_batch_submit', edit: 'editproductdetails_data', image: 'editproductdetails_icon', remove: 'deleteproductdetails', route: 'productdetails', listRoute: 'displayproductdetails' } : { list: 'product_list', create: 'product_submit', edit: 'editproduct_data', image: 'editproduct_icon', remove: 'deleteproductdata', route: 'product', listRoute: 'displayallproduct' };

// Quick-select sizes for the variant matrix; admins may also add a custom size.
const COMMON_SIZES = ['Free Size', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
const newSizeRow = (size, basePrice = '', baseQty = '', baseOffer = '0') => ({
  size,
  qty: baseQty,
  price: basePrice,
  offerprice: baseOffer === '' ? '0' : baseOffer,
  sku: '',
});
const suggestVariantName = (productName, color) => {
  const name = String(productName || '').trim();
  const shade = String(color || '').trim();
  if (!name) return shade.slice(0, 70);
  if (!shade) return name.slice(0, 70);
  return `${name} - ${shade}`.slice(0, 70);
};

function SizeMatrixSection({
  colorLabel,
  sizeRows,
  selectedSizes,
  existingSizes,
  customSize,
  setCustomSize,
  quickFill,
  setQuickFill,
  onApplyQuickFill,
  onToggleSize,
  onAddCustomSize,
  onUpdateRow,
  onRemoveRow,
  variantError,
  busy,
}) {
  return (
    <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
      <Stack spacing={1.5}>
        <Typography variant="subtitle1" fontWeight={700}>Sizes & stock</Typography>
        <Typography variant="body2" color="text.secondary">
          Pick the sizes for this {colorLabel ? `"${colorLabel}" ` : ''}product. Optionally fill default stock & price once to apply across all selected sizes.
        </Typography>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {COMMON_SIZES.map(sizeLabel => {
            const active = selectedSizes.includes(sizeLabel.toLowerCase());
            const alreadyExists = existingSizes.has(sizeLabel.toLowerCase());
            return (
              <Chip
                key={sizeLabel}
                label={alreadyExists ? `${sizeLabel} ✓` : sizeLabel}
                color={active ? 'primary' : 'default'}
                variant={active ? 'filled' : 'outlined'}
                onClick={() => !alreadyExists && onToggleSize(sizeLabel)}
                disabled={busy || alreadyExists}
                title={alreadyExists ? 'This size already exists for this product/colour' : undefined}
                sx={{ fontWeight: 600 }}
              />
            );
          })}
        </Stack>
        {existingSizes.size > 0 && (
          <Typography variant="caption" color="text.secondary">
            Sizes marked ✓ already exist for this product and colour, so they can’t be added again.
          </Typography>
        )}
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }} flexWrap="wrap">
          <TextField
            size="small"
            label="Custom size"
            value={customSize}
            disabled={busy}
            onChange={e => setCustomSize(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); onAddCustomSize(); } }}
            inputProps={{ maxLength: 70 }}
            sx={{ maxWidth: 180 }}
          />
          <Button variant="outlined" size="small" disabled={busy || !customSize.trim()} onClick={onAddCustomSize}>
            Add size
          </Button>
          <Divider orientation="vertical" flexItem sx={{ display: { xs: 'none', sm: 'block' }, mx: 0.5 }} />
          <TextField
            type="number"
            size="small"
            label="All stock"
            value={quickFill.qty}
            disabled={busy}
            inputProps={{ min: 0, step: 1 }}
            onChange={e => setQuickFill(prev => ({ ...prev, qty: e.target.value }))}
            sx={{ width: 105 }}
          />
          <TextField
            type="number"
            size="small"
            label="All price (₹)"
            value={quickFill.price}
            disabled={busy}
            inputProps={{ min: 1, step: 1 }}
            onChange={e => setQuickFill(prev => ({ ...prev, price: e.target.value }))}
            sx={{ width: 120 }}
          />
          <TextField
            type="number"
            size="small"
            label="All offer (₹)"
            value={quickFill.offerprice}
            disabled={busy}
            inputProps={{ min: 0, step: 1 }}
            onChange={e => setQuickFill(prev => ({ ...prev, offerprice: e.target.value }))}
            sx={{ width: 120 }}
          />
          <Button
            variant="outlined"
            size="small"
            disabled={busy || !sizeRows.length || (!quickFill.qty && !quickFill.price && quickFill.offerprice === '')}
            onClick={onApplyQuickFill}
          >
            Apply to all
          </Button>
        </Stack>

        {variantError && <Alert severity="error">{variantError}</Alert>}

        {sizeRows.length > 0 && (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  {['Size', 'Stock', 'Price (₹)', 'Offer (₹)', 'SKU', ''].map(h => <TableCell key={h}>{h}</TableCell>)}
                </TableRow>
              </TableHead>
              <TableBody>
                {sizeRows.map(r => (
                  <TableRow key={r.size}>
                    <TableCell><Chip size="small" label={r.size} /></TableCell>
                    <TableCell>
                      <TextField type="number" size="small" value={r.qty} disabled={busy}
                        inputProps={{ min: 0, step: 1, 'aria-label': `Stock for ${r.size}` }}
                        onChange={e => onUpdateRow(r.size, 'qty', e.target.value)} sx={{ width: 90 }} />
                    </TableCell>
                    <TableCell>
                      <TextField type="number" size="small" value={r.price} disabled={busy}
                        inputProps={{ min: 1, step: 1, 'aria-label': `Price for ${r.size}` }}
                        onChange={e => onUpdateRow(r.size, 'price', e.target.value)} sx={{ width: 100 }} />
                    </TableCell>
                    <TableCell>
                      <TextField type="number" size="small" value={r.offerprice} disabled={busy}
                        inputProps={{ min: 0, step: 1, 'aria-label': `Offer price for ${r.size}` }}
                        onChange={e => onUpdateRow(r.size, 'offerprice', e.target.value)} sx={{ width: 100 }} />
                    </TableCell>
                    <TableCell>
                      <TextField size="small" value={r.sku} disabled={busy} placeholder="optional"
                        inputProps={{ maxLength: 60, 'aria-label': `SKU for ${r.size}` }}
                        onChange={e => onUpdateRow(r.size, 'sku', e.target.value)} sx={{ width: 130 }} />
                    </TableCell>
                    <TableCell>
                      <IconButton size="small" color="error" disabled={busy} aria-label={`Remove ${r.size}`} onClick={() => onRemoveRow(r.size)}>✕</IconButton>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Stack>
    </Paper>
  );
}

function ProductForm({ variant, row, parentProduct, catalog, onSaved, onCancel, onShopkeeperAdded }) {
  const api = endpoints(variant);
  const [shopModalOpen, setShopModalOpen] = useState(false);
  const defaultBrandId = !variant && (catalog.brands || []).length === 1 ? String(catalog.brands[0].id) : '';
  const initial = () => {
    if (row) {
      return { ...blank, ...row, ...Object.fromEntries(['maincategoryid', 'subcategoryid', 'brandid', 'productid', 'shopkeeper'].map(key => [key, idOf(row[key])])) };
    }
    if (parentProduct) {
      return {
        ...blank,
        maincategoryid: idOf(parentProduct.maincategoryid),
        subcategoryid: idOf(parentProduct.subcategoryid),
        brandid: idOf(parentProduct.brandid),
        productid: idOf(parentProduct.id),
        productsubname: suggestVariantName(parentProduct.productname, ''),
        description: String(parentProduct.description || '').slice(0, 150),
      };
    }
    return { ...blank, brandid: defaultBrandId };
  };

  const [values, setValues] = useState(initial), [files, setFiles] = useState([]), [errors, setErrors] = useState({}), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [fileKey, setFileKey] = useState(0);
  const [createWithVariants, setCreateWithVariants] = useState(!variant && !row);
  const [createdProductId, setCreatedProductId] = useState('');
  const [variantNameEdited, setVariantNameEdited] = useState(false);
  const [quickFill, setQuickFill] = useState({ qty: '', price: '', offerprice: '0' });
  const [flowPasteOpen, setFlowPasteOpen] = useState(false);
  const [flowPasteText, setFlowPasteText] = useState('');
  const [flowStatus, setFlowStatus] = useState('');
  const [savedDefaults, setSavedDefaults] = useState(() => loadCatalogDefaults());
  const previews = useMemo(() => files.map(file => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach(url => URL.revokeObjectURL(url)), [previews]);

  // Size matrix: used both when creating NEW variants and in 1-step Product + Variants creation.
  const useMatrix = (variant && !row) || (!variant && !row && createWithVariants);
  const [sizeRows, setSizeRows] = useState([]); // [{size, qty, price, offerprice, sku}]
  const [customSize, setCustomSize] = useState('');
  const [variantError, setVariantError] = useState('');
  const selectedSizes = sizeRows.map(r => r.size.toLowerCase());

  // Sizes that already exist for the chosen product + colour (backend rejects duplicates).
  const existingSizes = useMemo(() => {
    if (!variant || !useMatrix || !values.productid || !values.color.trim()) return new Set();
    const color = values.color.trim().toLowerCase();
    return new Set((catalog.variants || [])
      .filter(v => idOf(v.productid?.id ?? v.productid) === String(values.productid) && String(v.color || '').trim().toLowerCase() === color)
      .map(v => String(v.size || '').trim().toLowerCase()));
  }, [variant, useMatrix, values.productid, values.color, catalog.variants]);

  const toggleSize = (size) => {
    setVariantError('');
    setSizeRows(previous => {
      const exists = previous.find(r => r.size.toLowerCase() === size.toLowerCase());
      if (exists) return previous.filter(r => r.size.toLowerCase() !== size.toLowerCase());
      // Preserve existing rows; seed price/stock/offer from quickFill or current base price.
      return [...previous, newSizeRow(size, quickFill.price || values.price || '', quickFill.qty || '', quickFill.offerprice || '0')];
    });
  };

  const addCustomSize = () => {
    const label = customSize.trim();
    if (!label) return;
    if (selectedSizes.includes(label.toLowerCase())) { setCustomSize(''); return; }
    if (existingSizes.has(label.toLowerCase())) { setVariantError(`Size "${label}" already exists for this product and colour.`); return; }
    setSizeRows(previous => [...previous, newSizeRow(label, quickFill.price || values.price || '', quickFill.qty || '', quickFill.offerprice || '0')]);
    setCustomSize('');
    setVariantError('');
  };

  const applyQuickFill = () => {
    setVariantError('');
    setSizeRows(previous => previous.map(r => ({
      ...r,
      qty: quickFill.qty !== '' ? quickFill.qty : r.qty,
      price: quickFill.price !== '' ? quickFill.price : r.price,
      offerprice: quickFill.offerprice !== '' ? quickFill.offerprice : r.offerprice,
    })));
  };

  const updateSizeRow = (size, key, value) => {
    setVariantError('');
    setSizeRows(previous => previous.map(r => r.size === size ? { ...r, [key]: value } : r));
  };

  const removeSizeRow = (size) => setSizeRows(previous => previous.filter(r => r.size !== size));

  const subs = (catalog.subcategories || []).filter(item => subcategoryMatchesMainCategory(item, values.maincategoryid, catalog.categories));
  const matchingProducts = (catalog.products || []).filter(item => idOf(item.maincategoryid) === values.maincategoryid && idOf(item.subcategoryid) === values.subcategoryid);
  const currentEditedProduct = (variant && row && values.productid && !matchingProducts.some(item => idOf(item.id) === values.productid))
    ? (catalog.products || []).find(item => idOf(item.id) === values.productid)
    : null;
  const products = currentEditedProduct ? [currentEditedProduct, ...matchingProducts] : matchingProducts;

  const update = (key, value) => {
    setErrors(previous => ({ ...previous, [key]: '' }));
    if (key === 'productsubname') setVariantNameEdited(true);
    setValues(previous => {
      const next = { ...previous, [key]: value };
      if (key === 'maincategoryid') {
        next.subcategoryid = '';
        if (variant && !row) { next.productid = ''; next.brandid = ''; }
      }
      if (key === 'subcategoryid' && variant && !row) { next.productid = ''; next.brandid = ''; }
      if (key === 'productid') {
        const chosen = (catalog.products || []).find(item => idOf(item.id) === value);
        if (chosen || !row) next.brandid = idOf(chosen?.brandid);
        if (chosen && !previous.description.trim()) next.description = String(chosen.description || '').slice(0, 150);
      }
      if (key === 'color' && variant && !row && parentProduct && !variantNameEdited) {
        next.productsubname = suggestVariantName(parentProduct.productname, value);
      }
      return next;
    });
  };

  const select = (key, label, items, name, disabled = false) => (
    <Grid item xs={12} sm={6}>
      <TextField select fullWidth label={label} value={values[key]} disabled={busy || disabled} error={!!errors[key]} helperText={errors[key]} onChange={event => update(key, event.target.value)}>
        <MenuItem value="">Choose {label.toLowerCase()}</MenuItem>
        {(items || []).map(item => <MenuItem key={item.id} value={String(item.id)}>{item[name]}</MenuItem>)}
      </TextField>
    </Grid>
  );

  const field = (key, label, max = 70, numeric = false) => (
    <Grid item xs={12} sm={key === 'description' || key === 'keywords' ? 12 : 6}>
      <TextField
        fullWidth
        label={label}
        value={values[key] ?? ''}
        disabled={busy}
        error={!!errors[key]}
        helperText={errors[key] || (
          key === 'offerprice'
            ? '0 means no offer'
            : key === 'qty'
              ? 'Available stock, excluding items already reserved for orders'
              : key === 'keywords'
                ? 'Hidden from customers — helps storefront search find this product (comma-separated).'
                : ''
        )}
        type={numeric ? 'number' : 'text'}
        inputProps={numeric ? { min: key === 'price' ? 1 : 0, step: 1 } : { maxLength: max }}
        multiline={key === 'description' || key === 'keywords'}
        rows={key === 'keywords' ? 2 : undefined}
        placeholder={key === 'keywords' ? 'e.g. ethnic wear, festive kurta, breathable cotton, partywear' : undefined}
        onChange={event => update(key, event.target.value)}
      />
    </Grid>
  );

  const buildVariantList = () => sizeRows.map(r => ({
    size: r.size.trim(),
    qty: String(r.qty).trim(),
    price: String(r.price).trim(),
    offerprice: String(r.offerprice ?? '0').trim() || '0',
    sku: (r.sku || '').trim(),
  }));

  const submitUnified = async () => {
    setMessage('');
    setVariantError('');
    const prodKeys = ['maincategoryid', 'subcategoryid', 'brandid', 'productname', 'description'];
    const prodPayload = Object.fromEntries(prodKeys.map(k => [k, typeof values[k] === 'string' ? values[k].trim() : values[k]]));
    const colorVal = String(values.color || '').trim();
    const offerTypeVal = String(values.offertype || 'None').trim() || 'None';
    const subnameVal = suggestVariantName(prodPayload.productname, colorVal);

    const missing = {};
    prodKeys.forEach(k => { if (!String(prodPayload[k] ?? '').trim()) missing[k] = 'This field is required.'; });
    if (!colorVal) missing.color = 'This field is required.';
    if (!sizeRows.length) {
      setVariantError('Select at least one size and enter its stock and price.');
      setErrors(missing);
      return;
    }

    const prodForm = new FormData();
    Object.entries(prodPayload).forEach(([k, v]) => prodForm.append(k, v));
    prodForm.append('keywords', String(values.keywords || '').trim());
    if (values.shopkeeper) prodForm.append('shopkeeper', String(values.shopkeeper).trim());
    if (files.length) prodForm.append('icon', files[0]);
    const prodValidation = createdProductId ? {} : validateFields('product_submit', prodForm);

    const variants = buildVariantList();
    const batchPreview = new FormData();
    batchPreview.append('maincategoryid', prodPayload.maincategoryid);
    batchPreview.append('subcategoryid', prodPayload.subcategoryid);
    batchPreview.append('brandid', prodPayload.brandid);
    batchPreview.append('productid', createdProductId || '1');
    batchPreview.append('productsubname', subnameVal);
    batchPreview.append('description', prodPayload.description);
    batchPreview.append('color', colorVal);
    batchPreview.append('offertype', offerTypeVal);
    batchPreview.append('variants', JSON.stringify(variants));
    files.forEach(file => batchPreview.append('icon', file));
    const batchValidation = validateFields('productdetails_batch_submit', batchPreview);

    const mergedErrors = { ...missing, ...batchValidation, ...prodValidation };
    if (batchValidation.variants) setVariantError(batchValidation.variants);
    setErrors(mergedErrors);
    if (Object.keys(mergedErrors).length) return;

    setBusy(true);
    let pid = createdProductId;
    if (!pid) {
      const prodRes = await postData('product_submit', prodForm);
      if (!prodRes || !prodRes.status) {
        setBusy(false);
        setMessage(prodRes?.message || 'Could not create product. Please check fields.');
        setErrors(Object.fromEntries(Object.entries(prodRes?.errors || {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
        return;
      }
      pid = prodRes.id ?? prodRes.product?.id ?? '';
      if (!pid) {
        const refreshed = await getData('product_list');
        const matches = (refreshed?.data || []).filter(p =>
          idOf(p.maincategoryid) === prodPayload.maincategoryid &&
          idOf(p.subcategoryid) === prodPayload.subcategoryid &&
          idOf(p.brandid) === prodPayload.brandid &&
          String(p.productname || '').trim() === prodPayload.productname
        );
        if (matches.length) pid = String(Math.max(...matches.map(m => Number(m.id))));
      }
      if (!pid) {
        setBusy(false);
        setMessage('Product was created, but could not link variants automatically. Open Products and click + Variant.');
        return;
      }
      setCreatedProductId(String(pid));
    }

    const batchForm = new FormData();
    batchForm.append('maincategoryid', prodPayload.maincategoryid);
    batchForm.append('subcategoryid', prodPayload.subcategoryid);
    batchForm.append('brandid', prodPayload.brandid);
    batchForm.append('productid', String(pid));
    batchForm.append('productsubname', subnameVal);
    batchForm.append('description', prodPayload.description);
    batchForm.append('color', colorVal);
    batchForm.append('offertype', offerTypeVal);
    batchForm.append('variants', JSON.stringify(variants));
    files.forEach(file => batchForm.append('icon', file));

    const batchRes = await postData('productdetails_batch_submit', batchForm);
    setBusy(false);
    if (batchRes && batchRes.status) {
      const firstRow = variants[0] || {};
      setSavedDefaults(saveCatalogDefaults({
        brandid: prodPayload.brandid,
        price: firstRow.price || quickFill.price,
        offerprice: firstRow.offerprice || quickFill.offerprice || '0',
        qty: firstRow.qty || quickFill.qty,
        sizes: variants.map(v => v.size),
      }));
      setCreatedProductId('');
      setFlowStatus('');
      onSaved(`Product "${prodPayload.productname}" and ${variants.length} variant${variants.length === 1 ? '' : 's'} created successfully.`);
      setValues({ ...blank, brandid: defaultBrandId });
      setFiles([]); setFileKey(k => k + 1); setSizeRows([]); setCustomSize(''); setQuickFill({ qty: '', price: '', offerprice: '0' });
    } else {
      setMessage(`Product saved (#${pid}), but variants failed: ${batchRes?.message || 'Check size rows and retry.'}`);
      if (batchRes?.errors) {
        setErrors(Object.fromEntries(Object.entries(batchRes.errors).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])));
      }
    }
  };

  const submitMatrix = async () => {
    setMessage('');
    setVariantError('');
    // Shared product-level fields must be filled before the size rows.
    const sharedKeys = ['maincategoryid', 'subcategoryid', 'brandid', 'productid', 'productsubname', 'description', 'color', 'offertype'];
    const shared = Object.fromEntries(sharedKeys.map(key => [key, typeof values[key] === 'string' ? values[key].trim() : values[key]]));
    const sharedMissing = {};
    sharedKeys.forEach(key => { if (!String(shared[key] ?? '').trim()) sharedMissing[key] = 'This field is required.'; });
    if (!sizeRows.length) { setVariantError('Select at least one size and enter its stock and price.'); setErrors(sharedMissing); return; }
    if (Object.keys(sharedMissing).length) { setErrors(sharedMissing); return; }

    const variants = buildVariantList();

    const body = new FormData();
    Object.entries(shared).forEach(([key, value]) => body.append(key, value));
    body.append('variants', JSON.stringify(variants));
    files.forEach(file => body.append('icon', file));

    const validation = validateFields(api.batch, body);
    setErrors(validation);
    if (validation.variants) setVariantError(validation.variants);
    if (Object.keys(validation).length) return;

    setBusy(true);
    const result = await postData(api.batch, body);
    setBusy(false);
    if (result.status) {
      const firstRow = variants[0] || {};
      setSavedDefaults(saveCatalogDefaults({
        price: firstRow.price || quickFill.price,
        offerprice: firstRow.offerprice || quickFill.offerprice || '0',
        qty: firstRow.qty || quickFill.qty,
        sizes: variants.map(v => v.size),
      }));
      setFlowStatus('');
      onSaved(result.message);
      setValues(initial()); setVariantNameEdited(false); setFiles([]); setFileKey(key => key + 1); setSizeRows([]); setCustomSize(''); setQuickFill({ qty: '', price: '', offerprice: '0' });
    } else {
      setMessage(result.message || 'Could not save the sizes. Please retry.');
      const flattened = Object.fromEntries(Object.entries(result.errors || {}).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
      setErrors(flattened);
      const firstVariantError = Object.entries(result.errors || {}).find(([key]) => key.startsWith('variants'));
      if (firstVariantError) {
        const val = firstVariantError[1];
        setVariantError(Array.isArray(val) ? val[0] : (typeof val === 'string' ? val : 'Check the size rows.'));
      }
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!variant && !row && createWithVariants) return submitUnified();
    if (useMatrix) return submitMatrix();
    const keys = ['maincategoryid', 'subcategoryid', 'brandid', 'description', ...(variant ? ['productid', 'productsubname', 'qty', 'price', 'offerprice', 'size', 'color', 'offertype', 'sku'] : ['productname', 'keywords', 'shopkeeper'])];
    const payload = Object.fromEntries(keys.map(key => [key, typeof values[key] === 'string' ? values[key].trim() : (values[key] ?? '')]));
    if (row) { payload.id = row.id; if (variant) payload.expected_qty = row.qty; }
    let body = payload;
    if (!row) {
      body = new FormData();
      Object.entries(payload).forEach(([key, value]) => body.append(key, value));
      files.forEach(file => body.append('icon', file));
    }
    const endpoint = row ? api.edit : api.create;
    const validation = validateFields(endpoint, body);
    setErrors(validation);
    setMessage('');
    if (Object.keys(validation).length) return;
    setBusy(true);
    const result = await postData(endpoint, body);
    setBusy(false);
    if (result.status) {
      onSaved(result.message);
      if (!row) { setValues(initial()); setFiles([]); setFileKey(key => key + 1); }
    } else {
      setMessage(result.message || 'Could not save. Please retry.');
      setErrors(Object.fromEntries(Object.entries(result.errors || {}).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value])));
    }
  };

  const saveImages = async () => {
    if (busy) return;
    const body = new FormData();
    body.append('id', row.id);
    files.forEach(file => body.append('icon', file));
    const validation = validateFields(api.image, body);
    setErrors(validation);
    if (Object.keys(validation).length) return;
    setBusy(true);
    const result = await postData(api.image, body);
    setBusy(false);
    if (result.status) onSaved(result.message);
    else setMessage(result.message || 'Could not update images.');
  };

  const applyParsedFlow = (rawInput) => {
    const parsed = parseFlowInput(rawInput, catalog);
    if (!parsed || (!parsed.productname && !parsed.color && !parsed.description && !parsed.files?.length)) {
      setMessage('Could not recognize Flow listing fields. Copy text using "Copy All Listing Text" or upload a Flow JSON bundle.');
      return false;
    }
    setMessage('');
    setErrors({});
    setVariantError('');

    const defaults = loadCatalogDefaults();
    const chosenPrice = parsed.price || defaults.price || quickFill.price || '';
    const chosenOffer = parsed.offerprice !== '' ? parsed.offerprice : (defaults.offerprice ?? '0');
    const chosenQty = parsed.qty || defaults.qty || quickFill.qty || '5';
    const chosenSizes = parsed.sizes?.length ? parsed.sizes : (Array.isArray(defaults.sizes) && defaults.sizes.length ? defaults.sizes : ['S', 'M', 'L', 'XL']);

    setValues(prev => {
      const nextName = parsed.productname || prev.productname;
      const nextColor = parsed.color || prev.color;
      return {
        ...prev,
        maincategoryid: prev.maincategoryid || parsed.maincategoryid || (parentProduct ? idOf(parentProduct.maincategoryid) : ''),
        subcategoryid: prev.subcategoryid || parsed.subcategoryid || (parentProduct ? idOf(parentProduct.subcategoryid) : ''),
        brandid: prev.brandid || parsed.brandid || defaults.brandid || defaultBrandId,
        productname: !variant ? nextName : prev.productname,
        productsubname: variant ? suggestVariantName(parentProduct?.productname || nextName, nextColor) : prev.productsubname,
        description: parsed.description || prev.description,
        keywords: !variant ? (parsed.keywords || prev.keywords) : prev.keywords,
        color: nextColor,
        offertype: parsed.offertype || prev.offertype || 'None',
      };
    });

    if (chosenPrice || chosenQty) {
      setQuickFill({ qty: String(chosenQty), price: String(chosenPrice), offerprice: String(chosenOffer) });
    }
    if (useMatrix && chosenSizes.length) {
      const nextRows = chosenSizes
        .filter(sz => !existingSizes.has(sz.toLowerCase()))
        .map(sz => newSizeRow(sz, chosenPrice, chosenQty, chosenOffer, parsed.sku || ''));
      if (nextRows.length) setSizeRows(nextRows);
    }
    if (parsed.files?.length) {
      setFiles(parsed.files);
      setFileKey(k => k + 1);
    }

    const parts = [
      parsed.productname && 'Title',
      parsed.color && `Color (${parsed.color})`,
      parsed.keywords && 'Keywords',
      parsed.subcategoryid && 'Category matched',
      parsed.files?.length && `${parsed.files.length} images attached`,
      chosenSizes.length && `${chosenSizes.length} sizes pre-selected`,
    ].filter(Boolean);
    setFlowStatus(`Auto-filled from Flow: ${parts.join(' · ')}. Review price/stock and click Save.`);
    setFlowPasteOpen(false);
    setFlowPasteText('');
    return true;
  };

  const handlePasteFromClipboard = async () => {
    try {
      if (navigator?.clipboard?.readText) {
        const clip = await navigator.clipboard.readText();
        if (clip && clip.trim()) {
          if (applyParsedFlow(clip)) return;
        }
      }
    } catch (_) {
      // Clipboard permission denied — fall back to opening the inline paste box.
    }
    setFlowPasteOpen(true);
  };

  const handleImportFlowBundle = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      applyParsedFlow(text);
    } catch (_) {
      setMessage('Could not read the selected Flow bundle file.');
    }
  };

  const applySavedQuickDefaults = () => {
    const defaults = loadCatalogDefaults();
    const p = defaults.price || quickFill.price || '';
    const o = defaults.offerprice ?? '0';
    const q = defaults.qty || quickFill.qty || '5';
    const sizes = Array.isArray(defaults.sizes) && defaults.sizes.length ? defaults.sizes : ['S', 'M', 'L', 'XL'];
    if (defaults.brandid) setValues(prev => ({ ...prev, brandid: prev.brandid }));
    setQuickFill({ qty: String(q), price: String(p), offerprice: String(o) });
    if (useMatrix) {
      setSizeRows(sizes.filter(sz => !existingSizes.has(sz.toLowerCase())).map(sz => newSizeRow(sz, p, q, o)));
    }
    setFlowStatus(`Applied quick defaults (${sizes.join(', ')}${p ? `, ₹${p}` : ''}).`);
  };

  return (
    <>
    <Box component="form" onSubmit={submit}>
      <Stack spacing={2}>
        {message && <Alert severity="error">{message}</Alert>}
        {flowStatus && <Alert severity="success" onClose={() => setFlowStatus('')}>{flowStatus}</Alert>}

        {!row && (
          <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f0fdf4', borderColor: '#bbf7d0' }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }} justifyContent="space-between" flexWrap="wrap">
              <Typography variant="body2" fontWeight={800} color="#064e3b">
                ✨ Auto-Fill from Google Flow
              </Typography>
              <Stack direction="row" gap={1} flexWrap="wrap">
                <Button size="small" variant="contained" color="success" onClick={handlePasteFromClipboard} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>
                  📋 Paste from Flow
                </Button>
                <Button size="small" variant="outlined" component="label" disabled={busy} sx={{ textTransform: 'none', fontWeight: 700, bgcolor: '#fff' }}>
                  📦 Import Flow Bundle (.json)
                  <input type="file" hidden accept=".json,application/json" onChange={handleImportFlowBundle} />
                </Button>
                <Button size="small" variant="text" onClick={applySavedQuickDefaults} disabled={busy} sx={{ textTransform: 'none', fontWeight: 700 }}>
                  ⚡ Apply Last Sizes/Price
                </Button>
              </Stack>
            </Stack>
            {flowPasteOpen && (
              <Stack spacing={1} sx={{ mt: 1.5 }}>
                <TextField
                  multiline
                  minRows={3}
                  size="small"
                  fullWidth
                  placeholder='Paste Flow "Copy All Listing Text" or JSON here...'
                  value={flowPasteText}
                  onChange={e => setFlowPasteText(e.target.value)}
                  sx={{ bgcolor: '#fff' }}
                />
                <Stack direction="row" gap={1}>
                  <Button size="small" variant="contained" onClick={() => applyParsedFlow(flowPasteText)} disabled={!flowPasteText.trim()}>
                    Apply &amp; Auto-Fill
                  </Button>
                  <Button size="small" onClick={() => { setFlowPasteOpen(false); setFlowPasteText(''); }}>
                    Cancel
                  </Button>
                </Stack>
              </Stack>
            )}
          </Paper>
        )}

        {!variant && !row && (
          <Paper variant="outlined" sx={{ px: 2, py: 1, borderRadius: 2, bgcolor: 'action.hover' }}>
            <FormControlLabel
              control={
                <Switch
                  checked={createWithVariants}
                  disabled={busy || !!createdProductId}
                  onChange={e => { setCreateWithVariants(e.target.checked); setVariantError(''); setErrors({}); }}
                />
              }
              label={<Typography variant="body2" fontWeight={700}>Add colour, sizes, price & stock in 1 step (Recommended)</Typography>}
            />
          </Paper>
        )}

        {variant && parentProduct && (
          <Paper variant="outlined" sx={{ px: 2, py: 1.5, borderRadius: 2, bgcolor: 'action.hover' }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>ADDING VARIANT FOR</Typography>
            <Typography variant="subtitle1" fontWeight={800}>
              {parentProduct.productname}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {parentProduct.maincategoryid?.maincategoryname} → {parentProduct.subcategoryid?.subcategoryname} • {parentProduct.brandid?.brandname}
            </Typography>
          </Paper>
        )}

        {!variant && row && (
          <Alert severity="info">
            Editing this product updates all of its variants too (category, subcategory, brand, and description). To change only one variant, edit that specific variant instead.
          </Alert>
        )}

        {variant && row && (
          <Alert severity="info">
            Editing this variant changes only this variant — the parent product and other variants remain unchanged.
          </Alert>
        )}

        <Grid container spacing={2}>
          {!(variant && parentProduct) && (
            <>
              {select('maincategoryid', 'Category', catalog.categories, 'maincategoryname', !!createdProductId)}
              {select('subcategoryid', 'Subcategory', subs, 'subcategoryname', !values.maincategoryid || !!createdProductId)}
              {variant && select('productid', 'Product', products, 'productname', !row && !values.subcategoryid)}
              {select('brandid', 'Brand', catalog.brands, 'brandname', (variant && !row) || !!createdProductId)}
              {!variant && (
                <Grid item xs={12} sm={6}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <TextField
                      select
                      fullWidth
                      label="Partner Shopkeeper (Internal Pickup)"
                      value={values.shopkeeper || ''}
                      disabled={busy || !!createdProductId}
                      helperText="Hidden from customers · helps Admin & Rider see pickup shop"
                      onChange={event => update('shopkeeper', event.target.value)}
                    >
                      <MenuItem value="">Unassigned / Direct Warehouse</MenuItem>
                      {(catalog.shopkeepers || []).map(shop => (
                        <MenuItem key={shop.id} value={String(shop.id)}>
                          {shop.shop_code} · {shop.shop_name}
                        </MenuItem>
                      ))}
                    </TextField>
                    <Button
                      variant="outlined"
                      size="small"
                      disabled={busy || !!createdProductId}
                      onClick={() => setShopModalOpen(true)}
                      sx={{ mt: 1, whiteSpace: 'nowrap', minHeight: 40, fontWeight: 700 }}
                    >
                      + Shop
                    </Button>
                  </Stack>
                </Grid>
              )}
            </>
          )}
          {!(variant && !row && parentProduct) && field(variant ? 'productsubname' : 'productname', variant ? 'Variant name' : 'Product name')}
          {variant && !row && parentProduct && field('productsubname', 'Variant name')}
          {field('description', 'Description', 150)}
          {!variant && field('keywords', 'Search Keywords (hidden from storefront)', 1000)}
          {variant && !useMatrix && (
            <>
              {field('qty', 'Quantity', 70, true)}
              {field('price', 'Regular price', 70, true)}
              {field('offerprice', 'Offer price', 70, true)}
              {field('size', 'Size')}
              {field('color', 'Colour')}
              {field('offertype', 'Offer type')}
              {field('sku', 'SKU', 60)}
            </>
          )}
          {useMatrix && (
            <>
              {field('color', 'Colour')}
              {field('offertype', 'Offer type')}
            </>
          )}
        </Grid>

        {useMatrix && (
          <SizeMatrixSection
            colorLabel={values.color}
            sizeRows={sizeRows}
            selectedSizes={selectedSizes}
            existingSizes={existingSizes}
            customSize={customSize}
            setCustomSize={setCustomSize}
            quickFill={quickFill}
            setQuickFill={setQuickFill}
            onApplyQuickFill={applyQuickFill}
            onToggleSize={toggleSize}
            onAddCustomSize={addCustomSize}
            onUpdateRow={updateSizeRow}
            onRemoveRow={removeSizeRow}
            variantError={variantError}
            busy={busy}
          />
        )}

        {useMatrix && <Divider />}
        <Typography variant="body2">
          {row ? 'Replace images (optional)' : 'Product images'} · {(variant || createWithVariants) ? '1–10 images (first image is product cover)' : '1 image'}, up to 5 MB each
        </Typography>
        <input key={fileKey} aria-label="Product images" type="file" accept=".jpg,.jpeg,.png,.webp,.avif,.gif" multiple={variant || createWithVariants} disabled={busy} onChange={event => { setFiles(sortCatalogFiles(Array.from(event.target.files || []))); setErrors(previous => ({ ...previous, icon: '' })); }} />
        {errors.icon && <Alert severity="error">{errors.icon}</Alert>}
        <Stack direction="row" gap={1} flexWrap="wrap">
          {(files.length ? previews : (row?.icon || '').split(',').filter(Boolean).map(imageUrl)).map((url, index) => (
            <Box component="img" key={url + index} src={url} alt={'Product image ' + (index + 1)} sx={{ width: 80, height: 90, objectFit: 'cover', borderRadius: 1 }} />
          ))}
        </Stack>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button type="submit" variant="contained" disabled={busy}>
            {busy
              ? 'Saving…'
              : row
                ? 'Save details'
                : !variant && createWithVariants
                  ? `Create Product & ${sizeRows.length || ''} Variant${sizeRows.length === 1 ? '' : 's'}`.replace('  ', ' ')
                  : useMatrix
                    ? `Create ${sizeRows.length || ''} variant${sizeRows.length === 1 ? '' : 's'}`.replace('  ', ' ')
                    : 'Create ' + (variant ? 'variant' : 'product')}
          </Button>
          {row && <Button disabled={busy || !files.length} onClick={saveImages}>Replace images</Button>}
          <Button disabled={busy} onClick={() => { setCreatedProductId(''); setVariantNameEdited(false); setValues(initial()); setFiles([]); setErrors({}); setMessage(''); setFileKey(key => key + 1); setSizeRows([]); setCustomSize(''); setQuickFill({ qty: '', price: '', offerprice: '0' }); setVariantError(''); }}>Reset</Button>
          {onCancel && <Button disabled={busy} onClick={onCancel}>Close</Button>}
        </Stack>
      </Stack>
    </Box>
    {!variant && (
      <ShopkeeperDialog
        open={shopModalOpen}
        onClose={() => setShopModalOpen(false)}
        onSaved={(newShop) => {
          setShopModalOpen(false);
          if (newShop?.id) {
            onShopkeeperAdded?.(newShop);
            update('shopkeeper', String(newShop.id));
          }
        }}
      />
    )}
    </>
  );
}

export default function CatalogWorkspace({ variant = false, list = false }) {
  const [catalog, setCatalog] = useState(null);
  const [activeTab, setActiveTab] = useState(variant ? 'variants' : 'products');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(true);
  const [selected, setSelected] = useState(null);
  const [selectedIsVariant, setSelectedIsVariant] = useState(variant);
  const [creatingVariantFor, setCreatingVariantFor] = useState(null);
  const [creatingNew, setCreatingNew] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deletingIsVariant, setDeletingIsVariant] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [filters, setFilters] = useState({ q: '', category: '', brand: '', stock: '', shopkeeper: '' });
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(10);
  const [exportingFormat, setExportingFormat] = useState('');

  const handleExportCatalog = async (format) => {
    if (exportingFormat) return;
    setExportingFormat(format);
    setError('');
    const originParam = typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';
    const res = await downloadAdminFile(
      `admin_catalog_export?export_type=${format}${originParam}`,
      format === 'csv' ? 'doordrape-catalog.csv' : 'doordrape-catalog.xlsx',
    );
    setExportingFormat('');
    if (!res?.status) {
      setError(res?.message || 'Unable to export catalog right now.');
    }
  };

  const load = async () => {
    setBusy(true);
    setError('');
    const results = await Promise.all([
      getData('maincategory_list'),
      getData('mysubcategory_list'),
      getData('brand_list'),
      getData('product_list'),
      getData('productdetails_list'),
      getData('shopkeeper_list').catch(() => null),
    ]);
    setBusy(false);

    const coreResults = results.slice(0, 5);
    const failed = coreResults.find(result => !result || !result.status || !Array.isArray(result.data));
    if (failed) {
      setError(failed?.message || 'Unable to load catalog. Please retry.');
      return;
    }

    setCatalog({
      categories: results[0].data,
      subcategories: results[1].data,
      brands: results[2].data,
      products: results[3].data,
      variants: results[4].data,
      shopkeepers: results[5]?.status && Array.isArray(results[5].data) ? results[5].data : [],
    });
  };

  useEffect(() => {
    load();
  }, [variant]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setActiveTab(variant ? 'variants' : 'products');
  }, [variant]);

  const change = (key, value) => {
    setFilters({ ...filters, [key]: value });
    setPage(0);
  };

  const isVariantsTab = activeTab === 'variants';
  const isShowcaseTab = activeTab === 'showcase';
  const rawRows = catalog ? (isVariantsTab ? catalog.variants : catalog.products) : [];

  const filtered = rawRows.filter(row => {
    if (filters.category && idOf(row.maincategoryid) !== filters.category) return false;
    if (filters.brand && idOf(row.brandid) !== filters.brand) return false;
    if (!isVariantsTab && filters.shopkeeper) {
      if (filters.shopkeeper === 'unassigned') {
        if (idOf(row.shopkeeper)) return false;
      } else if (idOf(row.shopkeeper) !== filters.shopkeeper) {
        return false;
      }
    }
    if (isVariantsTab && filters.stock) {
      if (filters.stock === 'out' && row.qty !== 0) return false;
      if (filters.stock === 'low' && !(row.qty > 0 && row.qty <= 3)) return false;
    }
    const searchString = [
      row.id,
      row.productname,
      row.productsubname,
      row.productid?.productname,
      row.maincategoryid?.maincategoryname,
      row.subcategoryid?.subcategoryname,
      row.brandid?.brandname,
      row.shopkeeper_info?.shop_code,
      row.shopkeeper_info?.shop_name,
      row.keywords,
      row.size,
      row.color
    ].join(' ').toLowerCase();
    return searchString.includes(filters.q.trim().toLowerCase());
  });

  const safePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / size) - 1));

  const saved = message => {
    const finalMsg = message || 'Saved successfully.';
    setSuccess(finalMsg);
    setSelected(null);
    setCreatingVariantFor(null);
    setCreatingNew(null);
    load();
  };

  const handleShopkeeperAdded = (newShop) => {
    setCatalog(prev => prev ? {
      ...prev,
      shopkeepers: [...(prev.shopkeepers || []).filter(s => s.id !== newShop.id), newShop],
    } : prev);
  };

  const remove = async () => {
    if (removing || !deleting) return;
    setRemoving(true);
    const targetApi = endpoints(deletingIsVariant);
    const result = await postData(targetApi.remove, { id: deleting.id });
    setRemoving(false);
    setDeleting(null);
    if (result && result.status) {
      saved(result.message);
    } else {
      setError(result?.message || 'Could not delete this item.');
    }
  };

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
        <div>
          <Typography variant="h4" fontWeight={800}>
            {list ? 'Products & Variants' : (variant ? 'Add product variant' : 'Add product')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Unified catalog management for products, colors, sizes, and stock
          </Typography>
        </div>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {list && <Button variant="outlined" disabled={busy} onClick={load}>Refresh</Button>}
          {list && (
            <>
              <Button variant="outlined" onClick={() => setCreatingNew('product')}>
                + Add Product
              </Button>
              <Button variant="contained" onClick={() => setCreatingNew('variant')}>
                + Add Variant
              </Button>
            </>
          )}
          {!list && (
            <Button component={Link} to="/admindashboard/displayallproduct">
              View All Products
            </Button>
          )}
        </Stack>
      </Stack>

      {busy && <LinearProgress />}
      {error && <Alert severity="error" action={<Button onClick={load}>Retry</Button>}>{error}</Alert>}
      {success && <Alert onClose={() => setSuccess('')}>{success}</Alert>}

      {catalog && !list && (
        <Stack spacing={2}>
          {isShowcaseTab ? (
            <ShowcaseManager categories={catalog.categories} />
          ) : (
            <Paper variant="outlined" sx={{ p: { xs: 2, md: 3 }, borderRadius: 3 }}>
              <ProductForm variant={variant} catalog={catalog} onSaved={saved} onShopkeeperAdded={handleShopkeeperAdded} />
            </Paper>
          )}
        </Stack>
      )}

      {catalog && list && (
        <>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: isShowcaseTab ? 0 : 2 }}>
              <ButtonGroup size="small" sx={{ flexWrap: 'wrap', gap: 0.5 }}>
                <Button
                  variant={activeTab === 'products' ? 'contained' : 'outlined'}
                  onClick={() => { setActiveTab('products'); setPage(0); }}
                  sx={{ fontWeight: 700 }}
                >
                  📦 Products ({catalog.products.length})
                </Button>
                <Button
                  variant={activeTab === 'variants' ? 'contained' : 'outlined'}
                  onClick={() => { setActiveTab('variants'); setPage(0); }}
                  sx={{ fontWeight: 700 }}
                >
                  🎨 All Variants & Stock ({catalog.variants.length})
                </Button>
                <Button
                  variant={isShowcaseTab ? 'contained' : 'outlined'}
                  onClick={() => { setActiveTab('showcase'); setPage(0); }}
                  sx={{ fontWeight: 700 }}
                >
                  🌟 Homepage Showcase
                </Button>
              </ButtonGroup>
              <Stack direction="row" gap={1} flexWrap="wrap">
                <Button
                  size="small"
                  variant="outlined"
                  component={Link}
                  to="/admindashboard/shopkeepers"
                  sx={{ fontWeight: 700, textTransform: 'none' }}
                >
                  🏪 Manage Shopkeepers
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  color="success"
                  disabled={Boolean(exportingFormat)}
                  onClick={() => handleExportCatalog('xlsx')}
                  sx={{ fontWeight: 700, textTransform: 'none' }}
                >
                  {exportingFormat === 'xlsx' ? 'Exporting Excel…' : '📊 Export Excel'}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={Boolean(exportingFormat)}
                  onClick={() => handleExportCatalog('csv')}
                  sx={{ fontWeight: 700, textTransform: 'none' }}
                >
                  {exportingFormat === 'csv' ? 'Exporting CSV…' : '📄 Export CSV'}
                </Button>
              </Stack>
            </Stack>

            {!isShowcaseTab && (
              <Stack direction={{ xs: 'column', md: 'row' }} gap={2}>
                <TextField label="Search products" size="small" value={filters.q} onChange={e => change('q', e.target.value)} />
                <TextField select size="small" label="Category" sx={{ minWidth: 150 }} value={filters.category} onChange={e => change('category', e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {catalog.categories.map(item => <MenuItem key={item.id} value={String(item.id)}>{item.maincategoryname}</MenuItem>)}
                </TextField>
                <TextField select size="small" label="Brand" sx={{ minWidth: 150 }} value={filters.brand} onChange={e => change('brand', e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {catalog.brands.map(item => <MenuItem key={item.id} value={String(item.id)}>{item.brandname}</MenuItem>)}
                </TextField>
                {!isVariantsTab && (catalog.shopkeepers || []).length > 0 && (
                  <TextField select size="small" label="Shopkeeper" sx={{ minWidth: 170 }} value={filters.shopkeeper} onChange={e => change('shopkeeper', e.target.value)}>
                    <MenuItem value="">All Shops</MenuItem>
                    <MenuItem value="unassigned">Unassigned</MenuItem>
                    {(catalog.shopkeepers || []).map(s => <MenuItem key={s.id} value={String(s.id)}>{s.shop_code} · {s.shop_name}</MenuItem>)}
                  </TextField>
                )}
                {isVariantsTab && (
                  <TextField select size="small" label="Stock" sx={{ minWidth: 150 }} value={filters.stock} onChange={e => change('stock', e.target.value)}>
                    <MenuItem value="">All</MenuItem>
                    <MenuItem value="low">Low (1–3)</MenuItem>
                    <MenuItem value="out">Out of stock</MenuItem>
                  </TextField>
                )}
                <Button onClick={() => { setFilters({ q: '', category: '', brand: '', stock: '', shopkeeper: '' }); setPage(0); }}>Reset filters</Button>
              </Stack>
            )}
          </Paper>

          {isShowcaseTab ? (
            <ShowcaseManager categories={catalog.categories} />
          ) : (
            <Paper variant="outlined">
              <TableContainer>
                <Table>
                  <TableHead>
                    <TableRow>
                      {isVariantsTab
                        ? ['Product / Variant', 'Category / brand', 'Size / colour', 'Available', 'Price / offer', 'Actions'].map(text => <TableCell key={text}>{text}</TableCell>)
                        : ['Product', 'Category / brand', 'Variants & Sizes', 'Actions'].map(text => <TableCell key={text}>{text}</TableCell>)
                      }
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filtered.slice(safePage * size, (safePage + 1) * size).map(row => {
                      if (isVariantsTab) {
                        return (
                          <TableRow key={row.id}>
                            <TableCell>
                              <Stack direction="row" gap={2}>
                                <Box component="img" src={imageUrl(row.icon)} alt="" sx={{ width: 48, height: 60, objectFit: 'cover', borderRadius: 1 }} />
                                <Box>
                                  <Typography fontWeight={700}>{row.productsubname || row.productname}</Typography>
                                  <Typography variant="caption">#{row.id} {row.productid?.productname}</Typography>
                                </Box>
                              </Stack>
                            </TableCell>
                            <TableCell>
                              {row.maincategoryid?.maincategoryname} / {row.subcategoryid?.subcategoryname}
                              <Typography variant="caption" display="block">{row.brandid?.brandname}</Typography>
                            </TableCell>
                            <TableCell>{row.size} / {row.color}</TableCell>
                            <TableCell>
                              <Chip
                                size="small"
                                label={`${row.qty} pcs`}
                                color={row.qty === 0 ? 'error' : row.qty <= 3 ? 'warning' : 'default'}
                              />
                            </TableCell>
                            <TableCell>₹{row.price} / {row.offerprice ? '₹' + row.offerprice : 'No offer'}</TableCell>
                            <TableCell>
                              <Button onClick={() => { setSelected(row); setSelectedIsVariant(true); setSuccess(''); }}>Edit</Button>
                              <Button color="error" onClick={() => { setDeleting(row); setDeletingIsVariant(true); }}>Delete</Button>
                            </TableCell>
                          </TableRow>
                        );
                      }

                      // MASTER PRODUCTS TAB: Shows product + attached variants + +Add Variant button
                      const prodVariants = (catalog.variants || []).filter(v => idOf(v.productid?.id || v.productid) === idOf(row.id));
                      const shopTag = formatShopTag(row.shopkeeper_info);
                      return (
                        <TableRow key={row.id}>
                          <TableCell>
                            <Stack direction="row" gap={2}>
                              <Box component="img" src={imageUrl(row.icon)} alt="" sx={{ width: 48, height: 60, objectFit: 'cover', borderRadius: 1 }} />
                              <Box>
                                <Typography fontWeight={700}>{row.productname}</Typography>
                                <Typography variant="caption" display="block">#{row.id} {row.description}</Typography>
                                {shopTag && (
                                  <Chip size="small" label={`🏪 ${shopTag}`} sx={{ mt: 0.5, fontWeight: 700, fontSize: 11, bgcolor: '#ecfdf5', color: '#065f46' }} />
                                )}
                              </Box>
                            </Stack>
                          </TableCell>
                          <TableCell>
                            {row.maincategoryid?.maincategoryname} / {row.subcategoryid?.subcategoryname}
                            <Typography variant="caption" display="block">{row.brandid?.brandname}</Typography>
                          </TableCell>
                          <TableCell>
                            <Stack direction="row" gap={0.5} flexWrap="wrap" alignItems="center">
                              {prodVariants.map(v => (
                                <Chip
                                  key={v.id}
                                  size="small"
                                  label={`${v.color} ${v.size} (${v.qty})`}
                                  onClick={() => { setSelected(v); setSelectedIsVariant(true); }}
                                  sx={{ cursor: 'pointer', fontSize: '11px' }}
                                />
                              ))}
                              {!prodVariants.length && (
                                <Typography variant="caption" color="text.secondary">
                                  No variants yet
                                </Typography>
                              )}
                            </Stack>
                          </TableCell>
                          <TableCell>
                            <Stack direction="row" gap={0.5}>
                              <Button
                                size="small"
                                variant="outlined"
                                onClick={() => setCreatingVariantFor(row)}
                                sx={{ fontWeight: 700 }}
                              >
                                + Variant
                              </Button>
                              <Button size="small" onClick={() => { setSelected(row); setSelectedIsVariant(false); setSuccess(''); }}>
                                Edit
                              </Button>
                              <Button size="small" color="error" onClick={() => { setDeleting(row); setDeletingIsVariant(false); }}>
                                Delete
                              </Button>
                            </Stack>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {!filtered.length && (
                      <TableRow>
                        <TableCell colSpan={isVariantsTab ? 6 : 4}>No products match these filters.</TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
              <TablePagination
                component="div"
                count={filtered.length}
                page={safePage}
                rowsPerPage={size}
                rowsPerPageOptions={[10, 20, 50]}
                onPageChange={(_, value) => setPage(value)}
                onRowsPerPageChange={e => { setSize(Number(e.target.value)); setPage(0); }}
              />
            </Paper>
          )}
        </>
      )}

      {/* CREATE NEW PRODUCT MODAL */}
      <Dialog open={creatingNew === 'product'} maxWidth="md" fullWidth onClose={() => setCreatingNew(null)}>
        <DialogTitle>Add New Product</DialogTitle>
        <DialogContent>
          {catalog && (
            <Box sx={{ pt: 1 }}>
              <ProductForm variant={false} catalog={catalog} onSaved={saved} onShopkeeperAdded={handleShopkeeperAdded} onCancel={() => setCreatingNew(null)} />
            </Box>
          )}
        </DialogContent>
      </Dialog>

      {/* CREATE NEW VARIANT MODAL */}
      <Dialog open={creatingNew === 'variant'} maxWidth="md" fullWidth onClose={() => setCreatingNew(null)}>
        <DialogTitle>Add New Product Variant</DialogTitle>
        <DialogContent>
          {catalog && (
            <Box sx={{ pt: 1 }}>
              <ProductForm variant={true} catalog={catalog} onSaved={saved} onCancel={() => setCreatingNew(null)} />
            </Box>
          )}
        </DialogContent>
      </Dialog>

      {/* ADD VARIANT FOR SPECIFIC PRODUCT MODAL */}
      <Dialog open={!!creatingVariantFor} maxWidth="md" fullWidth onClose={() => setCreatingVariantFor(null)}>
        <DialogTitle>Add Variant for: {creatingVariantFor?.productname}</DialogTitle>
        <DialogContent>
          {catalog && creatingVariantFor && (
            <Box sx={{ pt: 1 }}>
              <ProductForm
                variant={true}
                parentProduct={creatingVariantFor}
                catalog={catalog}
                onSaved={saved}
                onCancel={() => setCreatingVariantFor(null)}
              />
            </Box>
          )}
        </DialogContent>
      </Dialog>

      {/* EDIT MODAL */}
      <Dialog open={!!selected} maxWidth="md" fullWidth onClose={() => setSelected(null)}>
        <DialogTitle>Edit {selectedIsVariant ? 'Variant' : 'Product'}</DialogTitle>
        <DialogContent>
          {selected && catalog && (
            <Box sx={{ pt: 1 }}>
              <ProductForm
                key={selected.id}
                variant={selectedIsVariant}
                row={selected}
                catalog={catalog}
                onSaved={saved}
                onShopkeeperAdded={handleShopkeeperAdded}
                onCancel={() => setSelected(null)}
              />
            </Box>
          )}
        </DialogContent>
      </Dialog>

      {/* DELETE MODAL */}
      <Dialog open={!!deleting} onClose={() => !removing && setDeleting(null)}>
        <DialogTitle>Delete this {deletingIsVariant ? 'variant' : 'product'}?</DialogTitle>
        <DialogContent>
          <Typography>
            {deletingIsVariant
              ? 'This cannot be undone. Deleting this variant removes only this variant (variants reserved in an active order cannot be deleted).'
              : 'This cannot be undone. Deleting this product will also delete all of its variants (unless reserved in an active order).'}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button disabled={removing} onClick={() => setDeleting(null)}>Cancel</Button>
          <Button color="error" variant="contained" disabled={removing} onClick={remove}>Confirm delete</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
