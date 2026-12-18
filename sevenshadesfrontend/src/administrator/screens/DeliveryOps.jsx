import DeliveryOrderDetails from '../../diliveryinterface/screens/DeliveryOrderDetails';
import DoordrapeLoader from '../../userinterface/components/DoordrapeLoader';
import RiderSuggestions from './RiderSuggestions';
import useOrderEvents from '../../services/useOrderEvents';
import DeliveryBatches from './DeliveryBatches';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Divider,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
  InputAdornment,
  IconButton,
} from '@mui/material';
import { getData, postData } from '../../services/FetchDjangoApiServices';
import { formatShopTag, groupOrderItemsByShop } from '../../services/shopGrouping';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';

export default function DeliveryOps() {
  const [settlementOrder, setSettlementOrder] = useState(null);
  const [tabValue, setTabValue] = useState(0);

  const [riders, setRiders] = useState([]);
  const [orders, setOrders] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const [riderForm, setRiderForm] = useState({
    name: '',
    phone: '',
    password: '',
    bikeNumber: '',
    zone: '',
    status: 'Active',
  });

  const [assignOrderId, setAssignOrderId] = useState('');
  const [assignRiderId, setAssignRiderId] = useState('');
  const [assignmentStatus, setAssignmentStatus] = useState('Assigned');

  const [reassignTarget, setReassignTarget] = useState(null);
  const [newRiderId, setNewRiderId] = useState('');

  const [filterRider, setFilterRider] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterDate, setFilterDate] = useState('');

  const [editRiderTarget, setEditRiderTarget] = useState(null);
  const [editRiderForm, setEditRiderForm] = useState({
    name: '',
    phone: '',
    bikeNumber: '',
    zone: '',
    status: 'Active',
    newPassword: '',
    confirmPassword: '',
  });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);

  const openEditRider = (rider) => {
    setEditRiderTarget(rider);
    setEditRiderForm({
      name: rider.name || '',
      phone: rider.phone || '',
      bikeNumber: rider.bike_number || '',
      zone: rider.zone || '',
      status: rider.status || 'Active',
      newPassword: '',
      confirmPassword: '',
    });
    setEditError('');
    setShowEditPassword(false);
  };

  const handleSaveRiderEdit = async () => {
    if (!editRiderTarget) return;
    setEditError('');

    if (!editRiderForm.name.trim() || !editRiderForm.phone.trim() || !editRiderForm.bikeNumber.trim() || !editRiderForm.zone.trim()) {
      setEditError('Please fill all profile fields (Name, Phone, Bike Number, Zone).');
      return;
    }

    if (!/^[6-9][0-9]{9}$/.test(editRiderForm.phone.trim())) {
      setEditError('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }

    if (editRiderForm.newPassword) {
      if (editRiderForm.newPassword.length < 8 || /^[0-9]+$/.test(editRiderForm.newPassword)) {
        setEditError('Password must be at least 8 characters and not numeric-only.');
        return;
      }
      if (editRiderForm.newPassword !== editRiderForm.confirmPassword) {
        setEditError('New password and confirm password do not match.');
        return;
      }
    }

    setEditSaving(true);
    const payload = {
      rider_id: editRiderTarget.rider_id,
      name: editRiderForm.name.trim(),
      phone: editRiderForm.phone.trim(),
      bike_number: editRiderForm.bikeNumber.trim(),
      zone: editRiderForm.zone.trim(),
      status: editRiderForm.status,
    };

    if (editRiderForm.newPassword) {
      payload.password = editRiderForm.newPassword;
      payload.confirm_password = editRiderForm.confirmPassword;
    }

    const result = await postData('delivery_rider_update', payload);
    setEditSaving(false);

    if (!result?.status) {
      setEditError(result?.message || 'Unable to update rider.');
      return;
    }

    setEditRiderTarget(null);
    loadAll();
  };

  const loadAll = async () => {
    setLoading(true);
    const [riderResult, orderResult, assignmentResult] = await Promise.all([
      getData('delivery_rider_list'),
      getData('admin_order_lifecycle_list'),
      getData('delivery_assignments_list'),
    ]);

    setLoadError([riderResult, orderResult, assignmentResult].every(result => result?.status)
      ? '' : 'Some delivery data could not be loaded. Retry before assigning orders.');

    setRiders(riderResult?.status ? riderResult.data || [] : []);
    const allTryOrders = (orderResult?.status ? orderResult.data || [] : []).map((row) => row.try_order).filter(Boolean);
    setOrders(allTryOrders);
    setAssignments(assignmentResult?.status ? assignmentResult.data || [] : []);
    setLoading(false);
  };

  useOrderEvents((event) => {
    if (['order_created', 'order_status_updated', 'assignment_updated'].includes(event?.reason)) {
      loadAll();
    }
  });
  useEffect(() => {
    loadAll();
  }, []);

  const assignedOrderIds = useMemo(() => new Set(assignments.map((row) => row?.try_order?.order_id)), [assignments]);
  const unassignedOrders = useMemo(() => orders.filter((row) => row.status === 'TRY_REQUESTED' && !assignedOrderIds.has(row.order_id)), [orders, assignedOrderIds]);

  const handleCreateRider = async () => {
    if (!riderForm.name || !riderForm.phone || !riderForm.password || !riderForm.bikeNumber || !riderForm.zone) {
      alert('Please fill all rider registration fields.');
      return;
    }

    const result = await postData('delivery_rider_create', {
      name: riderForm.name,
      phone: riderForm.phone,
      password: riderForm.password,
      bike_number: riderForm.bikeNumber,
      zone: riderForm.zone,
      status: riderForm.status,
    });

    if (!result?.status) {
      alert(result?.message || 'Unable to create rider.');
      return;
    }

    setRiderForm({
      name: '',
      phone: '',
      password: '',
      bikeNumber: '',
      zone: '',
      status: 'Active',
    });
    loadAll();
  };

  const handleToggleRiderStatus = async (rider) => {
    const nextStatus = rider.status === 'Active' ? 'Inactive' : 'Active';
    const result = await postData('delivery_rider_update', {
      rider_id: rider.rider_id,
      status: nextStatus,
    });
    if (result && result.status) {
      loadAll();
    } else {
      alert(result?.message || 'Unable to update rider status.');
    }
  };

  const handleReassignOrder = async () => {
    if (!reassignTarget || !newRiderId) {
      alert('Please select a new rider.');
      return;
    }
    const result = await postData('delivery_order_reassign', {
      order_id: reassignTarget.try_order?.order_id,
      rider_id: newRiderId,
    });
    if (result && result.status) {
      alert('Order reassigned successfully.');
      setReassignTarget(null);
      setNewRiderId('');
      loadAll();
    } else {
      alert(result?.message || 'Unable to reassign order.');
    }
  };

  const handleAssignOrder = async () => {
    if (!assignOrderId || !assignRiderId) {
      alert('Please select order and rider first.');
      return;
    }

    const result = await postData('delivery_assign_order', {
      order_id: assignOrderId,
      rider_id: assignRiderId,
      status: assignmentStatus,
    });

    if (!result?.status) {
      alert(result?.message || 'Unable to assign order.');
      return;
    }

    setAssignOrderId('');
    setAssignRiderId('');
    setAssignmentStatus('Assigned');
    loadAll();
  };

  const updateAssignmentStatus = async (assignmentId, nextStatus) => {
    const result = await postData('delivery_assignment_update_status', {
      assignment_id: assignmentId,
      status: nextStatus,
    });

    if (!result?.status) {
      alert(result?.message || 'Unable to update assignment status.');
      return;
    }

    if (nextStatus === 'Trial Completed') {
      const row = assignments.find(item => item.assignment_id === assignmentId);
      setSettlementOrder(row?.try_order?.order_id);
    }
    loadAll();
  };

  const filteredAssignments = useMemo(() => {
    return assignments.filter((row) => {
      const riderMatch = filterRider === 'ALL' || row?.rider?.rider_id === filterRider;
      const statusMatch = filterStatus === 'ALL' || row?.status === filterStatus;
      const dateMatch =
        !filterDate ||
        new Date(row?.assigned_at).toISOString().slice(0, 10) === filterDate;
      return riderMatch && statusMatch && dateMatch;
    });
  }, [assignments, filterRider, filterStatus, filterDate]);

  return (
    <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid #e5e7eb' }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 800, color: '#111827' }}>
            Delivery Ops
          </Typography>
          <Typography variant="body2" sx={{ color: '#6b7280' }}>
            Fully dynamic rider registration, order assignment, and status tracking.
          </Typography>
        </Box>
        <Button size="small" variant="outlined" onClick={loadAll}>Refresh</Button>
      </Stack>

      <Dialog open={!!settlementOrder} onClose={() => setSettlementOrder(null)} maxWidth="md" fullWidth><DialogTitle>Customer Selection & Settlement <Button onClick={() => setSettlementOrder(null)}>Close</Button></DialogTitle><DialogContent>{settlementOrder && <DeliveryOrderDetails key={settlementOrder} orderId={settlementOrder} embedded />}</DialogContent></Dialog>
      <Dialog open={!!reassignTarget} onClose={() => setReassignTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Reassign Order {reassignTarget?.try_order?.order_id}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2, color: '#6b7280', mt: 1 }}>
            Current Rider: {reassignTarget?.rider?.name} ({reassignTarget?.rider?.phone})
          </Typography>
          <FormControl fullWidth size="small" sx={{ mt: 1 }}>
            <InputLabel id="reassign-rider-label">Select New Active Rider</InputLabel>
            <Select labelId="reassign-rider-label"
              label="Select New Active Rider"
              value={newRiderId}
              onChange={(e) => setNewRiderId(e.target.value)}
            >
              {riders
                .filter((r) => r.status === 'Active' && r.rider_id !== reassignTarget?.rider?.rider_id)
                .map((r) => (
                  <MenuItem key={r.rider_id} value={r.rider_id}>
                    {r.name} • {r.zone} ({r.phone})
                  </MenuItem>
                ))}
            </Select>
          </FormControl>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReassignTarget(null)}>Cancel</Button>
          <Button variant="contained" onClick={handleReassignOrder} disabled={!newRiderId}>
            Confirm Reassign
          </Button>
        </DialogActions>
      </Dialog>

      {/* Edit Rider & Reset Password Dialog */}
      <Dialog open={!!editRiderTarget} onClose={() => !editSaving && setEditRiderTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>
          Edit Rider Details & Password
        </DialogTitle>
        <DialogContent dividers>
          {editError && (
            <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }} onClose={() => setEditError('')}>
              {editError}
            </Alert>
          )}

          <Stack spacing={2} sx={{ mt: 1 }}>
            <Box sx={{ p: 1.5, bgcolor: '#f3f4f6', borderRadius: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="body2" sx={{ color: '#4b5563', fontWeight: 600 }}>
                Rider ID: <strong>{editRiderTarget?.rider_id}</strong>
              </Typography>
              <Chip size="small" label={editRiderForm.status} color={editRiderForm.status === 'Active' ? 'success' : 'default'} />
            </Box>

            <Grid container spacing={1.5}>
              <Grid item xs={12} md={6}>
                <TextField
                  label="Rider Name"
                  fullWidth
                  size="small"
                  value={editRiderForm.name}
                  onChange={(e) => setEditRiderForm({ ...editRiderForm, name: e.target.value })}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField
                  label="Login Mobile Number"
                  fullWidth
                  size="small"
                  value={editRiderForm.phone}
                  onChange={(e) => setEditRiderForm({ ...editRiderForm, phone: e.target.value })}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField
                  label="Bike Number"
                  fullWidth
                  size="small"
                  value={editRiderForm.bikeNumber}
                  onChange={(e) => setEditRiderForm({ ...editRiderForm, bikeNumber: e.target.value })}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField
                  label="Zone"
                  fullWidth
                  size="small"
                  value={editRiderForm.zone}
                  onChange={(e) => setEditRiderForm({ ...editRiderForm, zone: e.target.value })}
                />
              </Grid>
              <Grid item xs={12}>
                <FormControl fullWidth size="small">
                  <InputLabel id="edit-rider-status-label">Operational Status</InputLabel>
                  <Select
                    labelId="edit-rider-status-label"
                    label="Operational Status"
                    value={editRiderForm.status}
                    onChange={(e) => setEditRiderForm({ ...editRiderForm, status: e.target.value })}
                  >
                    <MenuItem value="Active">Active (Eligible for assignment)</MenuItem>
                    <MenuItem value="Inactive">Inactive (Suspended / Off-duty)</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
            </Grid>

            <Divider sx={{ my: 1 }}>
              <Chip label="🔑 Password Reset (Optional)" size="small" sx={{ fontWeight: 700 }} />
            </Divider>

            <Typography variant="caption" sx={{ color: '#6b7280' }}>
              Leave blank to keep rider's existing password. Enter a new password (min 8 chars) to reset it.
            </Typography>

            <Grid container spacing={1.5}>
              <Grid item xs={12} md={6}>
                <TextField
                  label="New Password"
                  type={showEditPassword ? 'text' : 'password'}
                  fullWidth
                  size="small"
                  placeholder="Min 8 characters"
                  value={editRiderForm.newPassword}
                  onChange={(e) => setEditRiderForm({ ...editRiderForm, newPassword: e.target.value })}
                  InputProps={{
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton size="small" onClick={() => setShowEditPassword(!showEditPassword)}>
                          {showEditPassword ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  }}
                />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField
                  label="Confirm New Password"
                  type={showEditPassword ? 'text' : 'password'}
                  fullWidth
                  size="small"
                  disabled={!editRiderForm.newPassword}
                  placeholder="Repeat new password"
                  value={editRiderForm.confirmPassword}
                  onChange={(e) => setEditRiderForm({ ...editRiderForm, confirmPassword: e.target.value })}
                />
              </Grid>
            </Grid>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setEditRiderTarget(null)} disabled={editSaving}>
            Cancel
          </Button>
          <Button variant="contained" onClick={handleSaveRiderEdit} disabled={editSaving} sx={{ bgcolor: '#064e3b', '&:hover': { bgcolor: '#043629' } }}>
            {editSaving ? 'Saving Changes…' : 'Save Changes'}
          </Button>
        </DialogActions>
      </Dialog>
      <Tabs value={tabValue} onChange={(_, v) => setTabValue(v)} variant="scrollable" scrollButtons="auto">
        <Tab label="Rider Registration" />
        <Tab label="Order Assignment" />
        <Tab label="Latest Status" />
      </Tabs>

      {loadError && <Alert severity="error" action={<Button color="inherit" onClick={loadAll}>Retry</Button>}>{loadError}</Alert>}
      {loading ? (
        <DoordrapeLoader variant="admin" text="Syncing delivery operations and assignments…" role="status" />
      ) : null}

      {tabValue === 0 && !loading && (
        <Box sx={{ mt: 2 }}>
          <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid #e5e7eb' }}>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Create Delivery Rider Account</Typography>
            <Grid container spacing={1.5}>
              <Grid item xs={12} md={6}>
                <TextField label="Rider Name" fullWidth size="small" value={riderForm.name} onChange={(e) => setRiderForm({ ...riderForm, name: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField label="Login Mobile Number" fullWidth size="small" value={riderForm.phone} onChange={(e) => setRiderForm({ ...riderForm, phone: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField label="Password" fullWidth size="small" value={riderForm.password} onChange={(e) => setRiderForm({ ...riderForm, password: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField label="Bike Number" fullWidth size="small" value={riderForm.bikeNumber} onChange={(e) => setRiderForm({ ...riderForm, bikeNumber: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={6}>
                <TextField label="Zone" fullWidth size="small" value={riderForm.zone} onChange={(e) => setRiderForm({ ...riderForm, zone: e.target.value })} />
              </Grid>
              <Grid item xs={12} md={6}>
                <FormControl fullWidth size="small">
                  <InputLabel id="rider-status-label">Status</InputLabel>
                  <Select labelId="rider-status-label" label="Status" value={riderForm.status} onChange={(e) => setRiderForm({ ...riderForm, status: e.target.value })}>
                    <MenuItem value="Active">Active</MenuItem>
                    <MenuItem value="Inactive">Inactive</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
            </Grid>

            <Button sx={{ mt: 2 }} variant="contained" onClick={handleCreateRider}>
              Create Rider Login
            </Button>
          </Paper>

          <Paper elevation={0} sx={{ p: 2, mt: 2, borderRadius: 2, border: '1px solid #e5e7eb' }}>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Registered Riders</Typography>
            <Stack spacing={1}>
              {riders.length === 0 ? (
                <Typography variant="body2" sx={{ color: '#6b7280' }}>No riders found.</Typography>
              ) : riders.map((rider) => (
                <Paper key={rider.rider_id} elevation={0} sx={{ p: 1.5, border: '1px solid #e5e7eb', borderRadius: 1.5 }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1}>
                    <Box>
                      <Typography sx={{ fontWeight: 700 }}>{rider.name}</Typography>
                      <Typography variant="body2" sx={{ color: '#6b7280' }}>
                        Rider ID: {rider.rider_id} • Login: {rider.phone}
                      </Typography>
                      <Typography variant="body2" sx={{ color: '#6b7280' }}>
                        Bike: {rider.bike_number} • Zone: {rider.zone}
                      </Typography>
                    </Box>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Chip size="small" label={rider.status} color={rider.status === 'Active' ? 'success' : 'default'} />
                      <Button
                        size="small"
                        variant="outlined"
                        color="primary"
                        startIcon={<EditRoundedIcon />}
                        onClick={() => openEditRider(rider)}
                      >
                        Edit Details & Password
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        color={rider.status === 'Active' ? 'warning' : 'success'}
                        onClick={() => handleToggleRiderStatus(rider)}
                      >
                        {rider.status === 'Active' ? 'Deactivate' : 'Activate'}
                      </Button>
                    </Stack>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          </Paper>
        </Box>
      )}

      {tabValue === 1 && !loading && (
        <Box sx={{ mt: 2 }}>
          <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid #e5e7eb' }}>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Assign Order To Rider</Typography>
            <RiderSuggestions orderId={assignOrderId} onSelect={setAssignRiderId} />
            <Grid container spacing={1.5}>
              <Grid item xs={12} md={4}>
                <FormControl fullWidth size="small">
                  <InputLabel id="assign-order-label">Select Order</InputLabel>
                  <Select labelId="assign-order-label" label="Select Order" value={assignOrderId} onChange={(e) => setAssignOrderId(e.target.value)}>
                    {unassignedOrders.map((order) => (
                      <MenuItem key={order.order_id} value={order.order_id}>
                        {order.order_id} • {order.mobileno}{order.scheduled_date ? ` • Scheduled: ${order.scheduled_date}` : ''}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={4}>
                <FormControl fullWidth size="small">
                  <InputLabel id="assign-rider-label">Select Rider</InputLabel>
                  <Select labelId="assign-rider-label" label="Select Rider" value={assignRiderId} onChange={(e) => setAssignRiderId(e.target.value)}>
                    {riders.filter((rider) => rider.status === 'Active').map((rider) => (
                      <MenuItem key={rider.rider_id} value={rider.rider_id}>
                        {rider.name} • {rider.zone}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={4}>
                <FormControl fullWidth size="small">
                  <InputLabel id="assign-status-label">Status</InputLabel>
                  <Select labelId="assign-status-label" label="Status" value={assignmentStatus} onChange={(e) => setAssignmentStatus(e.target.value)}>
                    <MenuItem value="Assigned">Assigned</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
            </Grid>
            <Button sx={{ mt: 2 }} variant="contained" onClick={handleAssignOrder}>
              Assign Order
            </Button>
            {(() => {
              const selectedOrder = unassignedOrders.find((o) => o.order_id === assignOrderId);
              const shops = groupOrderItemsByShop(selectedOrder);
              if (!shops.length) return null;
              return (
                <Box sx={{ mt: 1.5, p: 1.5, bgcolor: '#f8fafc', borderRadius: 1.5, border: '1px solid #e2e8f0' }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: '#065f46', display: 'block', mb: 0.5 }}>
                    Pickup Shops for {selectedOrder.order_id}:
                  </Typography>
                  <Stack direction="row" spacing={0.8} flexWrap="wrap" useFlexGap>
                    {shops.map((s) => (
                      <Chip
                        key={s.shop_key}
                        size="small"
                        label={`🏪 ${formatShopTag(s) || s.shop_name} (${s.items?.length || 0})`}
                        sx={{ bgcolor: '#ecfdf5', color: '#065f46', fontWeight: 700 }}
                      />
                    ))}
                  </Stack>
                </Box>
              );
            })()}
          </Paper>

          <Paper elevation={0} sx={{ p: 2, mt: 2, borderRadius: 2, border: '1px solid #e5e7eb' }}>
            <DeliveryBatches riders={riders} onAssigned={loadAll} />
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Current Assignments</Typography>
            <Stack spacing={1}>
              {assignments.length === 0 ? (
                <Typography variant="body2" sx={{ color: '#6b7280' }}>
                  No assignments yet.
                </Typography>
              ) : (
                assignments.map((row) => (
                  <Paper key={row.assignment_id} elevation={0} sx={{ p: 1.5, border: '1px solid #e5e7eb', borderRadius: 1.5 }}>
                    <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1}>
                      <Box>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                          <Typography sx={{ fontWeight: 700 }}>{row?.try_order?.order_id} • {row?.try_order?.mobileno}</Typography>
                          {row.is_sos && (
                            <Chip size="small" label="⚡ SOS 90-120m" color="error" sx={{ fontWeight: 800 }} />
                          )}
                          {row.sos_overdue && (
                            <Chip size="small" label="🚨 SOS SLA Breached" color="error" variant="filled" sx={{ fontWeight: 800 }} />
                          )}
                          {row.trial_overdue && (
                            <Chip size="small" label={`⚠️ Trial Cap Exceeded (+${row.trial_overdue_minutes}m)`} color="error" sx={{ fontWeight: 800 }} />
                          )}
                        </Stack>
                        <Typography variant="body2" sx={{ color: '#6b7280' }}>
                          Rider: {row?.rider?.name} ({row?.rider?.phone}) • Bike: {row?.rider?.bike_number}
                        </Typography>
                        <Typography variant="body2" sx={{ color: '#6b7280' }}>
                          Assigned: {new Date(row.assigned_at).toLocaleString()}
                          {row?.try_order?.scheduled_date ? ` • Scheduled: ${row.try_order.scheduled_date}` : ''}
                        </Typography>
                        {groupOrderItemsByShop(row?.try_order).length > 0 && (
                          <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                            {groupOrderItemsByShop(row?.try_order).map((s) => (
                              <Chip
                                key={s.shop_key}
                                size="small"
                                label={`🏪 ${formatShopTag(s) || s.shop_name} (${s.items?.length || 0})`}
                                sx={{ bgcolor: '#ecfdf5', color: '#065f46', fontWeight: 700, fontSize: 11 }}
                              />
                            ))}
                          </Stack>
                        )}
                      </Box>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Button size="small" variant="outlined" disabled={row.status !== 'Assigned'} onClick={() => updateAssignmentStatus(row.assignment_id, 'On Route')}>On Route</Button>
                        <Button size="small" variant="outlined" disabled={row.status !== 'On Route'} onClick={() => updateAssignmentStatus(row.assignment_id, 'Trial In Progress')}>Trial</Button>
                        <Button size="small" variant="outlined" color="success" disabled={row.status !== 'Trial In Progress'} onClick={() => updateAssignmentStatus(row.assignment_id, 'Trial Completed')}>Trial Completed</Button>
                        <Button size="small" variant="outlined" color="secondary" disabled={['Trial Completed', 'Delivered', 'Cancelled'].includes(row.status)} onClick={() => setReassignTarget(row)}>Reassign</Button>
                        <Button size="small" disabled={!['Trial Completed', 'Delivered'].includes(row.status)} onClick={() => setSettlementOrder(row.try_order.order_id)}>Selection & Bill</Button>
                        <Chip size="small" label={row.status} color={row.status === 'Delivered' ? 'success' : row.status === 'On Route' ? 'warning' : 'info'} />
                      </Stack>
                    </Stack>
                  </Paper>
                ))
              )}
            </Stack>
          </Paper>
        </Box>
      )}

      {tabValue === 2 && !loading && (
        <Box sx={{ mt: 2 }}>
          <Paper elevation={0} sx={{ p: 2, borderRadius: 2, border: '1px solid #e5e7eb' }}>
            <Typography sx={{ fontWeight: 700, mb: 1.5 }}>Assignment Filters</Typography>
            <Grid container spacing={1.5}>
              <Grid item xs={12} md={4}>
                <FormControl fullWidth size="small">
                  <InputLabel id="filter-rider-label">Rider</InputLabel>
                  <Select labelId="filter-rider-label" label="Rider" value={filterRider} onChange={(e) => setFilterRider(e.target.value)}>
                    <MenuItem value="ALL">All Riders</MenuItem>
                    {riders.map((rider) => (
                      <MenuItem key={rider.rider_id} value={rider.rider_id}>{rider.name}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={4}>
                <FormControl fullWidth size="small">
                  <InputLabel id="filter-status-label">Status</InputLabel>
                  <Select labelId="filter-status-label" label="Status" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
                    <MenuItem value="ALL">All Status</MenuItem>
                    <MenuItem value="Assigned">Assigned</MenuItem>
                    <MenuItem value="On Route">On Route</MenuItem>
                    <MenuItem value="Trial In Progress">Trial In Progress</MenuItem>
                    <MenuItem value="Trial Completed">Trial Completed</MenuItem>
                    <MenuItem value="Delivered">Delivered</MenuItem>
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={12} md={4}>
                <TextField fullWidth size="small" type="date" label="Delivery date" InputLabelProps={{ shrink: true }} value={filterDate} onChange={(e) => setFilterDate(e.target.value)} />
              </Grid>
            </Grid>

            <Divider sx={{ my: 2 }} />
            <Typography sx={{ fontWeight: 700, mb: 1 }}>Latest Status</Typography>
            <Stack spacing={1}>
              {filteredAssignments.length === 0 ? (
                <Typography variant="body2" sx={{ color: '#6b7280' }}>
                  No history for applied filters.
                </Typography>
              ) : (
                filteredAssignments.map((row) => (
                  <Paper key={row.assignment_id} elevation={0} sx={{ p: 1.5, border: '1px solid #e5e7eb', borderRadius: 1.5 }}>
                    <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1}>
                      <Box>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                          <Typography sx={{ fontWeight: 700 }}>{row?.try_order?.order_id} • {row?.try_order?.mobileno}</Typography>
                          {row.is_sos && <Chip size="small" label="⚡ SOS" color="error" />}
                          {row.sos_overdue && <Chip size="small" label="🚨 SOS Overdue" color="error" />}
                          {row.trial_overdue && <Chip size="small" label="⚠️ Trial Overdue" color="error" />}
                        </Stack>
                        <Typography variant="body2" sx={{ color: '#6b7280' }}>
                          Rider: {row?.rider?.name} • Zone: {row?.rider?.zone}
                        </Typography>
                        <Typography variant="body2" sx={{ color: '#6b7280' }}>
                          Assigned: {new Date(row.assigned_at).toLocaleString()}
                          {row.updated_at ? ` • Updated: ${new Date(row.updated_at).toLocaleString()}` : ''}
                          {row?.try_order?.scheduled_date ? ` • Scheduled: ${row.try_order.scheduled_date}` : ''}
                        </Typography>
                        {groupOrderItemsByShop(row?.try_order).length > 0 && (
                          <Stack direction="row" spacing={0.6} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                            {groupOrderItemsByShop(row?.try_order).map((s) => (
                              <Chip
                                key={s.shop_key}
                                size="small"
                                label={`🏪 ${formatShopTag(s) || s.shop_name} (${s.items?.length || 0})`}
                                sx={{ bgcolor: '#ecfdf5', color: '#065f46', fontWeight: 700, fontSize: 11 }}
                              />
                            ))}
                          </Stack>
                        )}
                      </Box>
                      <Chip size="small" label={row.status} color={row.status === 'Delivered' ? 'success' : row.status === 'On Route' ? 'warning' : 'info'} />
                    </Stack>
                  </Paper>
                ))
              )}
            </Stack>
          </Paper>
        </Box>
      )}
    </Paper>
  );
}
