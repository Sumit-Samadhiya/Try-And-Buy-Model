import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Grid,
  IconButton,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import Swal from 'sweetalert2';
import { getData, postData } from '../../services/FetchDjangoApiServices';
import imageUrl from '../../services/imageUrl';

const emptyProductSlot = () => ({
  product_id: '',
  variant_id: '',
  selected_image: '',
  custom_badge: '',
  custom_title: '',
});

const emptyExploreSlot = () => ({
  subcategory_id: '',
  selected_image: '',
  custom_title: '',
});

function reorderSlots(list, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const copy = [...list];
  [copy[index], copy[target]] = [copy[target], copy[index]];
  return copy;
}

export default function ShowcaseManager({ categories = [] }) {
  const defaultCat = categories.find(c => (c.maincategoryname || '').toLowerCase() === 'women') || categories[0] || null;
  const [activeMode, setActiveMode] = useState('category');
  const [selectedCatId, setSelectedCatId] = useState(() => String(defaultCat?.id || ''));

  const [products, setProducts] = useState([]);
  const [slots, setSlots] = useState([emptyProductSlot(), emptyProductSlot(), emptyProductSlot(), emptyProductSlot()]);

  const [exploreSubcategories, setExploreSubcategories] = useState([]);
  const [exploreSlots, setExploreSlots] = useState([emptyExploreSlot(), emptyExploreSlot(), emptyExploreSlot(), emptyExploreSlot()]);
  const [uploadingSlot, setUploadingSlot] = useState(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!selectedCatId && defaultCat?.id) setSelectedCatId(String(defaultCat.id));
  }, [defaultCat, selectedCatId]);

  const loadShowcase = useCallback(async (catId) => {
    if (!catId) return;
    setLoading(true);
    setError('');
    const res = await getData(`admin_showcase_get?maincategoryid=${encodeURIComponent(catId)}`);
    setLoading(false);
    if (!res?.status) {
      setError(res?.message || 'Could not load showcase configuration.');
      return;
    }
    setProducts(res.products || []);
    const loaded = (res.items || []).map(item => ({
      product_id: String(item.product_id || ''),
      variant_id: item.variant_id ? String(item.variant_id) : '',
      selected_image: item.selected_image || '',
      custom_badge: item.custom_badge || '',
      custom_title: item.custom_title || '',
    }));
    while (loaded.length < 4) loaded.push(emptyProductSlot());
    setSlots(loaded);
  }, []);

  const loadExplore = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await getData('admin_explore_get');
    setLoading(false);
    if (!res?.status) {
      setError(res?.message || 'Could not load Explore by Category configuration.');
      return;
    }
    setExploreSubcategories(res.subcategories || []);
    const loaded = (res.items || []).map(item => ({
      subcategory_id: String(item.subcategory_id || ''),
      selected_image: item.selected_image || '',
      custom_title: item.custom_title || '',
    }));
    while (loaded.length < 4) loaded.push(emptyExploreSlot());
    setExploreSlots(loaded);
  }, []);

  useEffect(() => {
    if (activeMode === 'explore') {
      loadExplore();
    } else if (selectedCatId) {
      loadShowcase(selectedCatId);
    }
  }, [activeMode, selectedCatId, loadShowcase, loadExplore]);

  const updateSlot = (index, patch) => {
    setSlots(prev => prev.map((slot, i) => (i === index ? { ...slot, ...patch } : slot)));
  };

  const updateExploreSlot = (index, patch) => {
    setExploreSlots(prev => prev.map((slot, i) => (i === index ? { ...slot, ...patch } : slot)));
  };

  const handleProductChange = (index, productId) => {
    const prod = products.find(p => String(p.id) === String(productId));
    const firstVariant = prod?.variants?.[0] || null;
    const defaultImg = firstVariant?.images?.[0] || prod?.images?.[0] || '';
    updateSlot(index, {
      product_id: String(productId),
      variant_id: firstVariant ? String(firstVariant.variant_id) : '',
      selected_image: defaultImg,
      custom_title: '',
    });
  };

  const handleVariantChange = (index, variantId, prod) => {
    const chosenVar = prod?.variants?.find(v => String(v.variant_id) === String(variantId));
    const current = slots[index];
    const nextImage = chosenVar?.images?.[0] || current.selected_image || prod?.images?.[0] || '';
    updateSlot(index, {
      variant_id: String(variantId || ''),
      selected_image: nextImage,
    });
  };

  const handleExploreSubcategoryChange = (index, subcategoryId) => {
    const sub = exploreSubcategories.find(s => String(s.id) === String(subcategoryId));
    const defaultImg = sub?.icon || sub?.images?.[0] || '';
    updateExploreSlot(index, {
      subcategory_id: String(subcategoryId),
      selected_image: defaultImg,
      custom_title: '',
    });
  };

  const handleExploreCoverUpload = async (index, event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadingSlot(index);
    setError('');
    const formData = new FormData();
    formData.append('icon', file);
    const res = await postData('admin_explore_upload_image', formData);
    setUploadingSlot(null);
    if (!res?.status || !res?.path) {
      setError(res?.message || 'Could not upload cover image.');
      return;
    }
    updateExploreSlot(index, { selected_image: res.path });
  };

  const handleSave = async () => {
    if (saving) return;
    if (activeMode === 'explore') {
      setSaving(true);
      setError('');
      const payloadItems = exploreSlots
        .filter(s => s.subcategory_id)
        .map(s => ({
          subcategory_id: Number(s.subcategory_id),
          selected_image: s.selected_image || '',
          custom_title: (s.custom_title || '').trim(),
        }));
      const res = await postData('admin_explore_save', { items: payloadItems });
      setSaving(false);
      if (res?.status) {
        Swal.fire({
          title: 'Explore by Category Updated!',
          text: res.message || 'Homepage Explore by Category saved.',
          icon: 'success',
          confirmButtonColor: '#064e3b',
          timer: 3000,
        });
        loadExplore();
      } else {
        setError(res?.message || 'Could not save Explore by Category.');
      }
      return;
    }

    if (!selectedCatId) return;
    setSaving(true);
    setError('');
    const payloadItems = slots
      .filter(s => s.product_id)
      .map(s => ({
        product_id: Number(s.product_id),
        variant_id: s.variant_id ? Number(s.variant_id) : null,
        selected_image: s.selected_image || '',
        custom_badge: (s.custom_badge || '').trim(),
        custom_title: (s.custom_title || '').trim(),
      }));
    const res = await postData('admin_showcase_save', {
      maincategoryid: Number(selectedCatId),
      items: payloadItems,
    });
    setSaving(false);
    if (res?.status) {
      Swal.fire({
        title: 'Showcase Updated!',
        text: res.message || 'Homepage showcase saved.',
        icon: 'success',
        confirmButtonColor: '#064e3b',
        timer: 3000,
      });
      loadShowcase(selectedCatId);
    } else {
      setError(res?.message || 'Could not save showcase.');
    }
  };

  const activeCategoryName = categories.find(c => String(c.id) === selectedCatId)?.maincategoryname || 'Collection';
  const isExplore = activeMode === 'explore';

  return (
    <Stack spacing={2.5}>
      <Paper variant="outlined" sx={{ p: 2.5, borderRadius: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
          <Box>
            <Typography variant="h6" fontWeight={800}>
              {isExplore ? 'Homepage Showcase — Explore by Category' : `Homepage Showcase — Shop for ${activeCategoryName}`}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {isExplore
                ? 'Manually select which categories, custom cover images, titles, and order appear in Explore by Category on the homepage.'
                : 'Manually choose which products, exact display image, and order appear on the homepage. Only products added here are shown in Shop for Men & Women.'}
            </Typography>
          </Box>
          <Stack direction="row" gap={1} flexWrap="wrap">
            {categories.map(cat => (
              <Button
                key={cat.id}
                size="small"
                variant={!isExplore && String(cat.id) === selectedCatId ? 'contained' : 'outlined'}
                onClick={() => { setActiveMode('category'); setSelectedCatId(String(cat.id)); }}
              >
                Shop for {cat.maincategoryname}
              </Button>
            ))}
            <Button
              size="small"
              variant={isExplore ? 'contained' : 'outlined'}
              onClick={() => setActiveMode('explore')}
            >
              Explore by Category
            </Button>
          </Stack>
        </Stack>
      </Paper>

      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {!isExplore ? (
        <>
          {!loading && products.length === 0 && (
            <Alert severity="info">
              No products exist under {activeCategoryName} yet. Add products first, then pick which ones & which image to feature here.
            </Alert>
          )}

          <Grid container spacing={2}>
            {slots.map((slot, index) => {
              const prod = products.find(p => String(p.id) === String(slot.product_id)) || null;
              const allImages = prod?.images || [];
              return (
                <Grid item xs={12} md={6} key={index}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, height: '100%' }}>
                    <Stack spacing={1.5}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Chip label={`Slot #${index + 1}`} size="small" color={prod ? 'primary' : 'default'} sx={{ fontWeight: 700 }} />
                        <Stack direction="row" gap={0.5}>
                          <IconButton size="small" disabled={index === 0 || saving} onClick={() => setSlots(prev => reorderSlots(prev, index, -1))} aria-label={`Move slot ${index + 1} up`}>↑</IconButton>
                          <IconButton size="small" disabled={index === slots.length - 1 || saving} onClick={() => setSlots(prev => reorderSlots(prev, index, 1))} aria-label={`Move slot ${index + 1} down`}>↓</IconButton>
                          {slot.product_id && (
                            <Button size="small" color="error" onClick={() => updateSlot(index, emptyProductSlot())}>Clear</Button>
                          )}
                        </Stack>
                      </Stack>

                      <TextField
                        select
                        size="small"
                        fullWidth
                        label={`Select Product (Slot ${index + 1})`}
                        value={slot.product_id}
                        disabled={saving || products.length === 0}
                        onChange={e => handleProductChange(index, e.target.value)}
                      >
                        <MenuItem value="">— Empty slot —</MenuItem>
                        {products.map(p => (
                          <MenuItem key={p.id} value={String(p.id)}>
                            {p.productname} {p.subcategoryname ? `(${p.subcategoryname})` : ''}
                          </MenuItem>
                        ))}
                      </TextField>

                      {prod && prod.variants?.length > 0 && (
                        <TextField
                          select
                          size="small"
                          fullWidth
                          label="Colour / Variant"
                          value={slot.variant_id}
                          disabled={saving}
                          onChange={e => handleVariantChange(index, e.target.value, prod)}
                        >
                          <MenuItem value="">Default colour</MenuItem>
                          {prod.variants.map(v => (
                            <MenuItem key={v.variant_id} value={String(v.variant_id)}>
                              {v.color} {v.offerprice > 0 ? `(₹${v.offerprice})` : v.price ? `(₹${v.price})` : ''}
                            </MenuItem>
                          ))}
                        </TextField>
                      )}

                      {prod && (
                        <>
                          <Box>
                            <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ display: 'block', mb: 0.8 }}>
                              Choose exact image to show on homepage ({allImages.length} available):
                            </Typography>
                            <Stack direction="row" gap={1} flexWrap="wrap">
                              {allImages.map((imgPath, imgIdx) => {
                                const active = slot.selected_image === imgPath;
                                return (
                                  <Box
                                    key={imgPath + imgIdx}
                                    onClick={() => updateSlot(index, { selected_image: imgPath })}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') updateSlot(index, { selected_image: imgPath }); }}
                                    aria-label={`Select image ${imgIdx + 1} for slot ${index + 1}`}
                                    sx={{
                                      position: 'relative',
                                      width: 68,
                                      height: 82,
                                      borderRadius: 1.5,
                                      overflow: 'hidden',
                                      cursor: 'pointer',
                                      border: active ? '3px solid #064e3b' : '1px solid #cbd5e1',
                                      boxShadow: active ? '0 0 0 2px rgba(16,185,129,0.25)' : 'none',
                                    }}
                                  >
                                    <Box component="img" src={imageUrl(imgPath)} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }} />
                                    {active && (
                                      <Box sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, bgcolor: '#064e3b', color: '#fff', fontSize: 10, fontWeight: 800, textAlign: 'center', py: 0.2 }}>
                                        Shown
                                      </Box>
                                    )}
                                  </Box>
                                );
                              })}
                              {allImages.length === 0 && (
                                <Typography variant="caption" color="text.secondary">No images uploaded for this product yet.</Typography>
                              )}
                            </Stack>
                          </Box>

                          <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                            <TextField
                              size="small"
                              fullWidth
                              label="Badge label (optional)"
                              placeholder="e.g. New Arrival, Festive Edit"
                              value={slot.custom_badge}
                              disabled={saving}
                              inputProps={{ maxLength: 70 }}
                              onChange={e => updateSlot(index, { custom_badge: e.target.value })}
                            />
                            <TextField
                              size="small"
                              fullWidth
                              label="Card title (optional)"
                              placeholder={prod.productname}
                              value={slot.custom_title}
                              disabled={saving}
                              inputProps={{ maxLength: 70 }}
                              onChange={e => updateSlot(index, { custom_title: e.target.value })}
                            />
                          </Stack>
                        </>
                      )}
                    </Stack>
                  </Paper>
                </Grid>
              );
            })}
          </Grid>

          <Stack direction="row" gap={1.5} alignItems="center">
            {slots.length < 8 && (
              <Button variant="outlined" disabled={saving} onClick={() => setSlots(prev => [...prev, emptyProductSlot()])}>
                + Add Slot
              </Button>
            )}
            <Button variant="contained" disabled={saving || !selectedCatId} onClick={handleSave}>
              {saving ? 'Saving…' : `Save Shop for ${activeCategoryName}`}
            </Button>
          </Stack>
        </>
      ) : (
        <>
          {!loading && exploreSubcategories.length === 0 && (
            <Alert severity="info">
              No subcategories exist yet. Add subcategories first, then pick and order them here.
            </Alert>
          )}

          <Grid container spacing={2}>
            {exploreSlots.map((slot, index) => {
              const sub = exploreSubcategories.find(s => String(s.id) === String(slot.subcategory_id)) || null;
              const baseImages = sub?.images || [];
              const allImages = slot.selected_image && !baseImages.includes(slot.selected_image)
                ? [slot.selected_image, ...baseImages]
                : baseImages;
              return (
                <Grid item xs={12} md={6} key={index}>
                  <Paper variant="outlined" sx={{ p: 2, borderRadius: 2, height: '100%' }}>
                    <Stack spacing={1.5}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Chip label={`Category Slot #${index + 1}`} size="small" color={sub ? 'primary' : 'default'} sx={{ fontWeight: 700 }} />
                        <Stack direction="row" gap={0.5}>
                          <IconButton size="small" disabled={index === 0 || saving} onClick={() => setExploreSlots(prev => reorderSlots(prev, index, -1))} aria-label={`Move category slot ${index + 1} up`}>↑</IconButton>
                          <IconButton size="small" disabled={index === exploreSlots.length - 1 || saving} onClick={() => setExploreSlots(prev => reorderSlots(prev, index, 1))} aria-label={`Move category slot ${index + 1} down`}>↓</IconButton>
                          {slot.subcategory_id && (
                            <Button size="small" color="error" onClick={() => updateExploreSlot(index, emptyExploreSlot())}>Clear</Button>
                          )}
                        </Stack>
                      </Stack>

                      <TextField
                        select
                        size="small"
                        fullWidth
                        label={`Select Category (Slot ${index + 1})`}
                        value={slot.subcategory_id}
                        disabled={saving || exploreSubcategories.length === 0}
                        onChange={e => handleExploreSubcategoryChange(index, e.target.value)}
                      >
                        <MenuItem value="">— Empty slot —</MenuItem>
                        {exploreSubcategories.map(s => (
                          <MenuItem key={s.id} value={String(s.id)}>
                            {s.subcategoryname} {s.maincategoryname ? `(${s.maincategoryname})` : ''}
                          </MenuItem>
                        ))}
                      </TextField>

                      {sub && (
                        <>
                          <Box>
                            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.8 }}>
                              <Typography variant="caption" fontWeight={700} color="text.secondary">
                                Choose cover image ({allImages.length} available):
                              </Typography>
                              <Button
                                component="label"
                                size="small"
                                variant="outlined"
                                disabled={saving || uploadingSlot === index}
                              >
                                {uploadingSlot === index ? 'Uploading…' : 'Upload New Cover'}
                                <input
                                  type="file"
                                  hidden
                                  accept="image/png,image/jpeg,image/webp"
                                  onChange={e => handleExploreCoverUpload(index, e)}
                                />
                              </Button>
                            </Stack>
                            <Stack direction="row" gap={1} flexWrap="wrap">
                              {allImages.map((imgPath, imgIdx) => {
                                const active = slot.selected_image === imgPath;
                                return (
                                  <Box
                                    key={imgPath + imgIdx}
                                    onClick={() => updateExploreSlot(index, { selected_image: imgPath })}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') updateExploreSlot(index, { selected_image: imgPath }); }}
                                    aria-label={`Select category image ${imgIdx + 1} for slot ${index + 1}`}
                                    sx={{
                                      position: 'relative',
                                      width: 68,
                                      height: 82,
                                      borderRadius: 1.5,
                                      overflow: 'hidden',
                                      cursor: 'pointer',
                                      border: active ? '3px solid #064e3b' : '1px solid #cbd5e1',
                                      boxShadow: active ? '0 0 0 2px rgba(16,185,129,0.25)' : 'none',
                                    }}
                                  >
                                    <Box component="img" src={imageUrl(imgPath)} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center' }} />
                                    {active && (
                                      <Box sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, bgcolor: '#064e3b', color: '#fff', fontSize: 10, fontWeight: 800, textAlign: 'center', py: 0.2 }}>
                                        Shown
                                      </Box>
                                    )}
                                  </Box>
                                );
                              })}
                              {allImages.length === 0 && (
                                <Typography variant="caption" color="text.secondary">
                                  No image yet — click Upload New Cover above.
                                </Typography>
                              )}
                            </Stack>
                          </Box>

                          <TextField
                            size="small"
                            fullWidth
                            label="Display title (optional)"
                            placeholder={sub.subcategoryname}
                            value={slot.custom_title}
                            disabled={saving}
                            inputProps={{ maxLength: 70 }}
                            onChange={e => updateExploreSlot(index, { custom_title: e.target.value })}
                          />
                        </>
                      )}
                    </Stack>
                  </Paper>
                </Grid>
              );
            })}
          </Grid>

          <Stack direction="row" gap={1.5} alignItems="center">
            {exploreSlots.length < 12 && (
              <Button variant="outlined" disabled={saving} onClick={() => setExploreSlots(prev => [...prev, emptyExploreSlot()])}>
                + Add Category Slot
              </Button>
            )}
            <Button variant="contained" disabled={saving} onClick={handleSave}>
              {saving ? 'Saving…' : 'Save Explore by Category'}
            </Button>
          </Stack>
        </>
      )}
    </Stack>
  );
}
