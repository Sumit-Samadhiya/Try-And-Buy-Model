import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import PersonAddRoundedIcon from '@mui/icons-material/PersonAddRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { Stats } from './AdminReports';
import { getData, postData } from '../../services/FetchDjangoApiServices';
import DoordrapeLoader from '../../userinterface/components/DoordrapeLoader';

const ADDRESS_TYPES = ['Residential', 'Gated Society', 'Hostel/Commercial'];

const EMPTY_FORM = {
  mobileno: '',
  fname: '',
  lname: '',
  emailid: '',
  password: '',
  is_edit: false,
  address: '',
  city: '',
  postcode: '',
  address_type: 'Residential',
};

function normalizeMobile(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  else if (digits.length >= 12 && digits.startsWith('91')) digits = digits.slice(-10);
  else if (digits.length > 10) digits = digits.slice(-10);
  return digits;
}

export default function UsersManager() {
  const [filters, setFilters] = useState({ q: '', page: 1, page_size: 20 });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const sequence = useRef(0);

  const load = useCallback(async () => {
    const id = ++sequence.current;
    setBusy(true);
    const params = new URLSearchParams(
      Object.entries(filters).filter(([, val]) => val !== '' && val !== undefined && val !== null)
    ).toString();
    const res = await getData(`admin_users_list?${params}`);
    if (id !== sequence.current) return;
    setBusy(false);
    if (res?.status) {
      setResult(res);
      setError('');
    } else {
      setError(res?.message || 'Unable to load customer users.');
    }
  }, [filters]);

  useEffect(() => {
    load();
    const currentSeq = sequence.current;
    return () => {
      sequence.current = currentSeq + 1;
    };
  }, [load]);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setSaveError('');
    setDialogOpen(true);
  };

  const openEdit = (user) => {
    setForm({
      ...EMPTY_FORM,
      mobileno: user.mobileno || '',
      fname: user.fname || '',
      lname: user.lname || '',
      emailid: user.emailid || '',
      password: '',
      is_edit: true,
    });
    setSaveError('');
    setDialogOpen(true);
  };

  const handleSave = async (event) => {
    if (event) event.preventDefault();
    setSaveError('');
    const mobile = normalizeMobile(form.mobileno);
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setSaveError('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }
    if (!form.fname.trim()) {
      setSaveError('First name is required.');
      return;
    }
    if (!form.is_edit && !form.password) {
      setSaveError('Password is required when creating a new customer.');
      return;
    }
    if (form.password && (form.password.length < 8 || /^[0-9]+$/.test(form.password))) {
      setSaveError('Use 8–128 characters and avoid a numeric-only password.');
      return;
    }
    const email = form.emailid.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setSaveError('Enter a valid email address.');
      return;
    }
    const hasAddressInput = Boolean(form.address.trim() || form.city.trim() || form.postcode.trim());
    if (hasAddressInput && (!form.address.trim() || !form.city.trim() || !/^[1-9][0-9]{5}$/.test(form.postcode.trim()))) {
      setSaveError('To add an address, fill Address, City, and a valid 6-digit PIN code.');
      return;
    }

    const payload = {
      mobileno: mobile,
      fname: form.fname.trim(),
      ...(form.lname.trim() ? { lname: form.lname.trim() } : { lname: '' }),
      ...(email ? { emailid: email } : {}),
      ...(form.password ? { password: form.password } : {}),
      is_edit: form.is_edit,
      ...(hasAddressInput
        ? {
            address: form.address.trim(),
            city: form.city.trim(),
            postcode: form.postcode.trim(),
            country: 'India',
            address_type: form.address_type,
          }
        : {}),
    };

    setSaving(true);
    const res = await postData('admin_user_save', payload);
    setSaving(false);
    if (!res?.status) {
      setSaveError(res?.message || 'Unable to save customer user.');
      return;
    }

    setDialogOpen(false);
    setBanner(res.message || 'Customer details saved to backend.');
    load();
  };

  const summary = result?.summary;
  const users = result?.data || [];

  return (
    <Stack spacing={3} sx={{ maxWidth: '100%', overflowX: 'clip' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" flexWrap="wrap" gap={1.5}>
        <Box sx={{ minWidth: 0, flex: '1 1 240px' }}>
          <Typography variant="h4" fontWeight={800}>
            Customers & Users
          </Typography>
          <Typography color="text.secondary">
            View, search, add, and update registered user accounts saved in the backend database.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          <Button variant="outlined" startIcon={<RefreshRoundedIcon />} onClick={load} disabled={busy}>
            Refresh
          </Button>
          <Button variant="contained" startIcon={<PersonAddRoundedIcon />} onClick={openCreate}>
            Add / Save User
          </Button>
        </Stack>
      </Stack>

      {banner && (
        <Alert severity="success" onClose={() => setBanner('')}>
          {banner}
        </Alert>
      )}
      {error && (
        <Alert severity="error" onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {summary && (
        <Stats
          items={[
            ['Registered users', summary.total_users, 'Saved customer accounts'],
            ['Users with orders', summary.with_orders, 'Placed at least 1 trial order'],
            ['Saved addresses', summary.with_addresses, 'Users with doorstep addresses'],
            ['Verified emails', summary.with_email, 'Profiles with email saved'],
          ]}
        />
      )}

      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }}>
          <TextField
            size="small"
            fullWidth
            label="Search by name, mobile number, or email"
            value={filters.q}
            onChange={(e) => setFilters((old) => ({ ...old, q: e.target.value, page: 1 }))}
            inputProps={{ maxLength: 120 }}
          />
          {filters.q && (
            <Button onClick={() => setFilters({ q: '', page: 1, page_size: filters.page_size })} sx={{ whiteSpace: 'nowrap' }}>
              Clear
            </Button>
          )}
        </Stack>
      </Paper>

      {busy && !result && <DoordrapeLoader variant="admin" text="Loading saved customer accounts…" size="medium" />}
      {busy && result && <LinearProgress sx={{ borderRadius: 2 }} />}

      <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Customer</TableCell>
                <TableCell>Mobile</TableCell>
                <TableCell>Email</TableCell>
                <TableCell>Addresses</TableCell>
                <TableCell>Orders</TableCell>
                <TableCell align="right">Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {users.map((user) => {
                const fullName = `${user.fname || ''} ${user.lname || ''}`.trim() || 'Customer';
                const primaryAddress = user.addresses?.[0];
                return (
                  <TableRow key={user.mobileno} hover>
                    <TableCell>
                      <Typography fontWeight={700}>{fullName}</Typography>
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>+91 {user.mobileno}</TableCell>
                    <TableCell sx={{ overflowWrap: 'anywhere' }}>{user.emailid || '—'}</TableCell>
                    <TableCell sx={{ maxWidth: 260 }}>
                      <Chip size="small" label={`${user.addresses_count} saved`} sx={{ mb: primaryAddress ? 0.5 : 0 }} />
                      {primaryAddress && (
                        <Typography variant="caption" display="block" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                          {primaryAddress.address}, {primaryAddress.city} - {primaryAddress.postcode}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" color={user.orders_count > 0 ? 'success' : 'default'} label={`${user.orders_count} order${user.orders_count === 1 ? '' : 's'}`} />
                    </TableCell>
                    <TableCell align="right">
                      <Button size="small" startIcon={<EditRoundedIcon />} onClick={() => openEdit(user)}>
                        Edit / Save
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
              {result && !users.length && (
                <TableRow>
                  <TableCell colSpan={6} align="center" sx={{ py: 5 }}>
                    No customer users match your search.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={result?.total || 0}
          page={(filters.page || 1) - 1}
          rowsPerPage={filters.page_size || 20}
          rowsPerPageOptions={[10, 20, 50]}
          onPageChange={(_, p) => setFilters((old) => ({ ...old, page: p + 1 }))}
          onRowsPerPageChange={(e) => setFilters((old) => ({ ...old, page: 1, page_size: Number(e.target.value) }))}
        />
      </Paper>

      <Dialog open={dialogOpen} onClose={() => !saving && setDialogOpen(false)} maxWidth="sm" fullWidth>
        <form onSubmit={handleSave} noValidate>
          <DialogTitle>{form.is_edit ? `Edit Customer (+91 ${form.mobileno})` : 'Add & Save New Customer'}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ pt: 1 }}>
              {saveError && <Alert severity="error">{saveError}</Alert>}
              <TextField
                required
                fullWidth
                label="Mobile Number"
                value={form.mobileno}
                disabled={saving || form.is_edit}
                onChange={(e) => setForm((old) => ({ ...old, mobileno: normalizeMobile(e.target.value) }))}
                inputProps={{ inputMode: 'numeric', maxLength: 15 }}
                helperText={form.is_edit ? 'Primary mobile ID cannot be changed.' : '10-digit Indian mobile number'}
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  required
                  fullWidth
                  label="First Name"
                  value={form.fname}
                  disabled={saving}
                  onChange={(e) => setForm((old) => ({ ...old, fname: e.target.value }))}
                  inputProps={{ maxLength: 70 }}
                />
                <TextField
                  fullWidth
                  label="Last Name (Optional)"
                  value={form.lname}
                  disabled={saving}
                  onChange={(e) => setForm((old) => ({ ...old, lname: e.target.value }))}
                  inputProps={{ maxLength: 70 }}
                />
              </Stack>
              <TextField
                fullWidth
                type="email"
                label="Email Address (Optional)"
                value={form.emailid}
                disabled={saving}
                onChange={(e) => setForm((old) => ({ ...old, emailid: e.target.value }))}
                inputProps={{ maxLength: 70 }}
              />
              <TextField
                fullWidth
                required={!form.is_edit}
                type="password"
                label={form.is_edit ? 'New Password (Leave blank to keep unchanged)' : 'Password'}
                value={form.password}
                disabled={saving}
                onChange={(e) => setForm((old) => ({ ...old, password: e.target.value }))}
                inputProps={{ maxLength: 128 }}
                helperText="Minimum 8 characters; avoid numeric-only passwords."
              />
              <Typography variant="subtitle2" sx={{ pt: 1, fontWeight: 700, color: 'text.secondary' }}>
                Add Delivery Address (Optional)
              </Typography>
              <TextField
                fullWidth
                label="Street Address"
                value={form.address}
                disabled={saving}
                onChange={(e) => setForm((old) => ({ ...old, address: e.target.value }))}
                inputProps={{ maxLength: 70 }}
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  fullWidth
                  label="City"
                  value={form.city}
                  disabled={saving}
                  onChange={(e) => setForm((old) => ({ ...old, city: e.target.value }))}
                  inputProps={{ maxLength: 70 }}
                />
                <TextField
                  fullWidth
                  label="PIN Code"
                  value={form.postcode}
                  disabled={saving}
                  onChange={(e) => setForm((old) => ({ ...old, postcode: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                  inputProps={{ inputMode: 'numeric', maxLength: 6 }}
                />
                <TextField
                  select
                  fullWidth
                  label="Address Type"
                  value={form.address_type}
                  disabled={saving}
                  onChange={(e) => setForm((old) => ({ ...old, address_type: e.target.value }))}
                >
                  {ADDRESS_TYPES.map((type) => (
                    <MenuItem key={type} value={type}>
                      {type}
                    </MenuItem>
                  ))}
                </TextField>
              </Stack>
            </Stack>
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2.5 }}>
            <Button disabled={saving} onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={saving}>
              {saving ? 'Saving…' : 'Save User Data'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </Stack>
  );
}
