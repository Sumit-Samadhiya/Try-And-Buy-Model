import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded';
import AddBusinessRoundedIcon from '@mui/icons-material/AddBusinessRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import PhoneRoundedIcon from '@mui/icons-material/PhoneRounded';
import LocationOnRoundedIcon from '@mui/icons-material/LocationOnRounded';
import { getData, postData } from '../../services/FetchDjangoApiServices';
import { buildMapsSearchHref, sanitizePhoneHref } from '../../services/shopGrouping';
import { Stats } from './AdminReports';

const EMPTY_SHOP = {
  shop_code: '',
  shop_name: '',
  owner_name: '',
  phone: '',
  address: '',
  is_active: true,
};

export function ShopkeeperDialog({ open, onClose, onSaved, shop = null }) {
  const isEdit = Boolean(shop?.id);
  const [form, setForm] = useState(EMPTY_SHOP);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (shop) {
      setForm({
        shop_code: shop.shop_code || '',
        shop_name: shop.shop_name || '',
        owner_name: shop.owner_name || '',
        phone: shop.phone || '',
        address: shop.address || '',
        is_active: shop.is_active !== false,
      });
    } else {
      setForm(EMPTY_SHOP);
    }
  }, [open, shop]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (saving) return;
    const shopName = form.shop_name.trim();
    if (!shopName) {
      setError('Shop name is required.');
      return;
    }
    setSaving(true);
    setError('');
    const payload = {
      shop_name: shopName,
      owner_name: form.owner_name.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
      default_markup: shop?.default_markup ?? 150,
    };
    if (isEdit) {
      payload.id = shop.id;
      payload.is_active = Boolean(form.is_active);
    } else if (form.shop_code.trim()) {
      payload.shop_code = form.shop_code.trim().toUpperCase();
    }
    const res = await postData('shopkeeper_save', payload);
    setSaving(false);
    if (!res?.status) {
      setError(res?.message || 'Unable to save shopkeeper. Please check fields and retry.');
      return;
    }
    onSaved?.(res.data);
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose?.()} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>
        {isEdit ? `Edit Shopkeeper (${shop.shop_code})` : 'Register Partner Shopkeeper'}
      </DialogTitle>
      <Box component="form" onSubmit={handleSubmit}>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            {error && <Alert severity="error">{error}</Alert>}
            {!isEdit && (
              <TextField
                label="Shopkeeper ID / Code (Optional)"
                placeholder="Auto-generated e.g. SH02 if left blank"
                value={form.shop_code}
                inputProps={{ maxLength: 20 }}
                disabled={saving}
                onChange={(e) => setForm((p) => ({ ...p, shop_code: e.target.value.toUpperCase() }))}
                helperText="Unique ID shown to Admin & Riders (e.g. SH01, SH02)"
              />
            )}
            <TextField
              required
              label="Shop Name"
              placeholder="e.g. Sharma Menswear"
              value={form.shop_name}
              inputProps={{ maxLength: 100 }}
              disabled={saving}
              onChange={(e) => setForm((p) => ({ ...p, shop_name: e.target.value }))}
            />
            <TextField
              label="Owner / Contact Person Name"
              placeholder="e.g. Rajesh Sharma"
              value={form.owner_name}
              inputProps={{ maxLength: 70 }}
              disabled={saving}
              onChange={(e) => setForm((p) => ({ ...p, owner_name: e.target.value }))}
            />
            <TextField
              label="Shop Phone Number"
              placeholder="e.g. 9876543210"
              value={form.phone}
              inputProps={{ maxLength: 15 }}
              disabled={saving}
              onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
              helperText="Riders see a one-tap Call button with this number during pickup"
            />
            <TextField
              label="Shop Pickup Address"
              placeholder="e.g. Shop 14, Sadar Bazar Main Road, Jhansi"
              value={form.address}
              inputProps={{ maxLength: 250 }}
              multiline
              minRows={2}
              disabled={saving}
              onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            />
            {isEdit && (
              <FormControlLabel
                control={
                  <Switch
                    checked={Boolean(form.is_active)}
                    disabled={saving}
                    onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))}
                  />
                }
                label="Active (show in Product shopkeeper dropdown)"
              />
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => onClose?.()} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={saving || !form.shop_name.trim()}>
            {saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Save Shopkeeper'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

export default function ShopkeepersManager() {
  const [shops, setShops] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [dialogState, setDialogState] = useState({ open: false, shop: null });
  const [togglingId, setTogglingId] = useState(null);

  const loadShops = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await getData('shopkeeper_list?include_inactive=1');
    setLoading(false);
    if (!res?.status || !Array.isArray(res.data)) {
      setError(res?.message || 'Unable to load partner shopkeepers.');
      return;
    }
    setShops(res.data);
  }, []);

  useEffect(() => {
    loadShops();
  }, [loadShops]);

  const filteredShops = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shops.filter((s) => {
      if (statusFilter === 'ACTIVE' && !s.is_active) return false;
      if (statusFilter === 'INACTIVE' && s.is_active) return false;
      if (!q) return true;
      return [s.shop_code, s.shop_name, s.owner_name, s.phone, s.address]
        .some((val) => String(val || '').toLowerCase().includes(q));
    });
  }, [shops, search, statusFilter]);

  const activeCount = useMemo(() => shops.filter((s) => s.is_active).length, [shops]);
  const totalLinkedProducts = useMemo(
    () => shops.reduce((sum, s) => sum + Number(s.product_count || 0), 0),
    [shops],
  );

  const handleToggleActive = async (shop) => {
    if (togglingId) return;
    setTogglingId(shop.id);
    setError('');
    const res = await postData('shopkeeper_save', {
      id: shop.id,
      shop_name: shop.shop_name,
      owner_name: shop.owner_name || '',
      phone: shop.phone || '',
      address: shop.address || '',
      default_markup: shop.default_markup ?? 150,
      is_active: !shop.is_active,
    });
    setTogglingId(null);
    if (!res?.status) {
      setError(res?.message || 'Could not update shopkeeper status.');
      return;
    }
    setBanner(`${shop.shop_code} (${shop.shop_name}) marked ${!shop.is_active ? 'Active' : 'Inactive'}.`);
    loadShops();
  };

  return (
    <Stack spacing={3}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={2}>
        <Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <StorefrontRoundedIcon sx={{ color: '#064e3b' }} />
            <Typography variant="h4" fontWeight={800}>Partner Shopkeepers</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Manage tie-up shops & unique Shopkeeper IDs (`SH01`, `SH02`...) for internal Admin & Rider pickup routing. Hidden from customers.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap">
          <Button
            variant="outlined"
            startIcon={<RefreshRoundedIcon />}
            onClick={loadShops}
            disabled={loading}
          >
            Refresh
          </Button>
          <Button
            variant="contained"
            startIcon={<AddBusinessRoundedIcon />}
            onClick={() => setDialogState({ open: true, shop: null })}
          >
            + Add Shopkeeper
          </Button>
        </Stack>
      </Stack>

      <Stats
        items={[
          ['Total Partner Shops', shops.length, 'Registered tie-up shops'],
          ['Active Shops', activeCount, 'Available in product dropdown'],
          ['Linked Catalog Products', totalLinkedProducts, 'Products tagged with a shop'],
        ]}
      />

      {loading && <LinearProgress />}
      {error && <Alert severity="error" onClose={() => setError('')}>{error}</Alert>}
      {banner && <Alert severity="success" onClose={() => setBanner('')}>{banner}</Alert>}

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between">
          <TextField
            size="small"
            label="Search by Shop ID, name, owner, phone or address"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ minWidth: { xs: '100%', sm: 320 } }}
          />
          <TextField
            select
            size="small"
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            sx={{ minWidth: 160 }}
          >
            <MenuItem value="ALL">All Shops</MenuItem>
            <MenuItem value="ACTIVE">Active Only</MenuItem>
            <MenuItem value="INACTIVE">Inactive Only</MenuItem>
          </TextField>
        </Stack>
      </Paper>

      {!loading && filteredShops.length === 0 ? (
        <Paper variant="outlined" sx={{ p: 4, textAlign: 'center' }}>
          <Typography variant="h6" fontWeight={700} gutterBottom>
            {shops.length === 0 ? 'No partner shopkeepers registered yet' : 'No shopkeepers match your search'}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Add your partner shops here so you can select them from the dropdown while adding or editing products.
          </Typography>
          {shops.length === 0 && (
            <Button variant="contained" onClick={() => setDialogState({ open: true, shop: null })}>
              + Register First Shopkeeper
            </Button>
          )}
        </Paper>
      ) : (
        <>
          {/* Mobile Cards */}
          <Stack spacing={1.5} sx={{ display: { xs: 'flex', md: 'none' } }}>
            {filteredShops.map((shop) => {
              const tel = sanitizePhoneHref(shop.phone);
              const map = buildMapsSearchHref(shop.address);
              return (
                <Paper key={shop.id} variant="outlined" sx={{ p: 2, borderRadius: 2.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 1 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Chip
                        size="small"
                        label={shop.shop_code}
                        sx={{ fontWeight: 800, bgcolor: '#ecfdf5', color: '#065f46' }}
                      />
                      <Typography fontWeight={800}>{shop.shop_name}</Typography>
                    </Stack>
                    <Chip
                      size="small"
                      label={shop.is_active ? 'Active' : 'Inactive'}
                      color={shop.is_active ? 'success' : 'default'}
                    />
                  </Stack>
                  {shop.owner_name && (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                      Owner: <strong>{shop.owner_name}</strong>
                    </Typography>
                  )}
                  {shop.phone && (
                    <Typography variant="body2" sx={{ mb: 0.5 }}>
                      <PhoneRoundedIcon sx={{ fontSize: 15, verticalAlign: 'middle', mr: 0.5, color: '#0284c7' }} />
                      <a href={tel} style={{ color: '#0369a1', fontWeight: 700, textDecoration: 'none' }}>{shop.phone}</a>
                    </Typography>
                  )}
                  {shop.address && (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                      <LocationOnRoundedIcon sx={{ fontSize: 15, verticalAlign: 'middle', mr: 0.5, color: '#d97706' }} />
                      {shop.address}{' '}
                      {map && (
                        <a href={map} target="_blank" rel="noopener noreferrer" style={{ color: '#065f46', fontWeight: 700 }}>
                          Map
                        </a>
                      )}
                    </Typography>
                  )}
                  <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
                    <Chip size="small" variant="outlined" label={`${shop.product_count || 0} linked products`} />
                    <Stack direction="row" spacing={1}>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<EditRoundedIcon />}
                        onClick={() => setDialogState({ open: true, shop })}
                      >
                        Edit
                      </Button>
                      <Button
                        size="small"
                        color={shop.is_active ? 'warning' : 'success'}
                        disabled={togglingId === shop.id}
                        onClick={() => handleToggleActive(shop)}
                      >
                        {shop.is_active ? 'Deactivate' : 'Activate'}
                      </Button>
                    </Stack>
                  </Stack>
                </Paper>
              );
            })}
          </Stack>

          {/* Desktop Table */}
          <Paper variant="outlined" sx={{ display: { xs: 'none', md: 'block' } }}>
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    {['Shop ID', 'Shop & Owner', 'Phone', 'Pickup Address', 'Products', 'Status', 'Actions'].map((h) => (
                      <TableCell key={h}>{h}</TableCell>
                    ))}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {filteredShops.map((shop) => {
                    const tel = sanitizePhoneHref(shop.phone);
                    const map = buildMapsSearchHref(shop.address);
                    return (
                      <TableRow key={shop.id}>
                        <TableCell>
                          <Chip
                            size="small"
                            label={shop.shop_code}
                            sx={{ fontWeight: 800, bgcolor: '#ecfdf5', color: '#065f46' }}
                          />
                        </TableCell>
                        <TableCell>
                          <Typography fontWeight={700}>{shop.shop_name}</Typography>
                          {shop.owner_name && (
                            <Typography variant="caption" color="text.secondary">
                              Owner: {shop.owner_name}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          {shop.phone ? (
                            <a href={tel} style={{ color: '#0369a1', fontWeight: 700, textDecoration: 'none' }}>
                              {shop.phone}
                            </a>
                          ) : (
                            <Typography variant="caption" color="text.secondary">—</Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ maxWidth: 280 }}>
                          {shop.address ? (
                            <Typography variant="body2">
                              {shop.address}{' '}
                              {map && (
                                <a href={map} target="_blank" rel="noopener noreferrer" style={{ color: '#065f46', fontWeight: 700 }}>
                                  (Map)
                                </a>
                              )}
                            </Typography>
                          ) : (
                            <Typography variant="caption" color="text.secondary">—</Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          <Chip size="small" variant="outlined" label={`${shop.product_count || 0} products`} />
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={shop.is_active ? 'Active' : 'Inactive'}
                            color={shop.is_active ? 'success' : 'default'}
                          />
                        </TableCell>
                        <TableCell>
                          <Stack direction="row" spacing={1}>
                            <Button
                              size="small"
                              variant="outlined"
                              startIcon={<EditRoundedIcon />}
                              onClick={() => setDialogState({ open: true, shop })}
                            >
                              Edit
                            </Button>
                            <Button
                              size="small"
                              color={shop.is_active ? 'warning' : 'success'}
                              disabled={togglingId === shop.id}
                              onClick={() => handleToggleActive(shop)}
                            >
                              {shop.is_active ? 'Deactivate' : 'Activate'}
                            </Button>
                          </Stack>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        </>
      )}

      <ShopkeeperDialog
        open={dialogState.open}
        shop={dialogState.shop}
        onClose={() => setDialogState({ open: false, shop: null })}
        onSaved={(savedShop) => {
          setDialogState({ open: false, shop: null });
          setBanner(`Saved shopkeeper ${savedShop?.shop_code || ''} · ${savedShop?.shop_name || ''}.`);
          loadShops();
        }}
      />
    </Stack>
  );
}
