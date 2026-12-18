import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, Paper, Stack, Typography } from '@mui/material';
import { useNavigate, useParams } from 'react-router-dom';
import DeliveryShell from '../components/DeliveryShell';
import DoordrapeLoader from '../../userinterface/components/DoordrapeLoader';
import { postData, serverURL } from '../../services/FetchDjangoApiServices';
import useOrderEvents from '../../services/useOrderEvents';
import { remainingTrialSeconds } from '../../services/trialTimer';
import { startRiderLocationTracking } from '../../services/riderLocationTracker';
import { buildMapsSearchHref, formatShopTag, groupOrderItemsByShop, sanitizePhoneHref } from '../../services/shopGrouping';

const disabledDarkContainedSx = {
  color: '#ffffff',
  '&.Mui-disabled': {
    color: 'rgba(226, 232, 240, 0.85)',
    bgcolor: 'rgba(51, 65, 85, 0.85)',
    border: '1px solid rgba(148, 163, 184, 0.45)',
    opacity: 1,
  },
};

const disabledDarkOutlinedSx = {
  '&.Mui-disabled': {
    color: 'rgba(226, 232, 240, 0.78)',
    borderColor: 'rgba(148, 163, 184, 0.35)',
    bgcolor: 'rgba(15, 23, 42, 0.4)',
    opacity: 1,
  },
};

export default function DeliveryOrderDetails({ orderId, embedded = false }) {
  const params = useParams();
  const taskId = orderId || params.taskId;
  const Shell = embedded ? EmbeddedShell : DeliveryShell;
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState([]);
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [now, setNow] = useState(Date.now());
  const dirty = useRef(false);
  const offset = useRef(0);
  const busyRef = useRef(false);
  const feedbackRef = useRef(null);
  const load = useCallback(async () => {
    const result = await postData('settlement_detail', { order_id: taskId });
    if (!result.status) { setLoadError(result.message || 'Unable to load the order. Please retry.'); return; }
    setLoadError('');
    const value = result.data;
    offset.current = Date.parse(value.server_time) - Date.now();
    setData(value);
    if (!dirty.current) setSelected(value.final_order ? value.final_order.finalorderitem_set.map(item => item.try_order_item) : value.try_order.tryorderitem_set.filter(item => item.status !== 'RETURNED').map(item => item.id));
  }, [taskId]);
  useEffect(() => { dirty.current = false; setData(null); load(); }, [load]);
  useOrderEvents(load, !!taskId, taskId);
  const stage = data?.assignment_status;
  const [lastLocationSent, setLastLocationSent] = useState(null);

  useEffect(() => {
    if (stage !== 'On Route' || !taskId) {
      return;
    }

    const tracker = startRiderLocationTracking(taskId, {
      intervalMs: 4000,
      onLocationSent: (loc) => {
        setLastLocationSent(loc);
      },
      onError: (err) => {
        console.warn('Rider GPS tracking notice:', err);
      },
    });

    return () => {
      tracker.stop();
    };
  }, [stage, taskId]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const action = async (endpoint, payload) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    setActionError('');
    try {
      const result = await postData(endpoint, payload);
      if (!result?.status) {
        setActionError(result?.message || 'Action failed. Please verify and retry.');
        setTimeout(() => feedbackRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 40);
      } else {
        dirty.current = false;
        setMessage('Saved and synced.');
      }
      await load();
    } catch {
      setActionError('Unable to reach server. Please verify status and retry.');
      setTimeout(() => feedbackRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 40);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const generateBill = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    setActionError('');
    try {
      const result = await postData('submit_final_selection', {
        order_id: taskId,
        selected_items: selected.map(id => ({ try_order_item_id: id, qty: 1 }))
      });
      if (!result?.status) {
        setActionError(result?.message || 'Unable to generate bill right now.');
        setTimeout(() => feedbackRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 40);
        return;
      }
      dirty.current = false;
      setMessage('Dynamic bill generated. Awaiting customer in-app approval.');
      await load();
    } catch {
      setActionError('Unable to generate bill right now. Please retry.');
      setTimeout(() => feedbackRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 40);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  const final = data?.final_order;
  const purchasedIds = new Set(final?.finalorderitem_set.map(item => item.try_order_item) || []);
  const pendingReturns = final ? (data?.try_order?.tryorderitem_set || []).filter(
    item => !purchasedIds.has(item.id) && item.status !== 'RETURNED' && item.stock_reserved
  ) : [];
  const returnedItems = (data?.try_order?.tryorderitem_set || []).filter(
    item => item.status === 'RETURNED'
  );
  const pickupShops = groupOrderItemsByShop(data?.try_order);
  const remaining = remainingTrialSeconds(data?.trial_ends_at, now + offset.current);

  const advance = status => action('delivery_assignment_update_status', { assignment_id: data.assignment_id, status });
  return (
    <Shell title={'Doorstep order · ' + taskId} subtitle="Trial, customer approval and settlement" activePage="dashboard">
      <Box sx={{ position: 'relative' }}>
        {busy && <DoordrapeLoader overlay variant="delivery" dark text="Processing doorstep action…" />}
        <Stack spacing={2.5}>
          {!embedded && (
            <Button
              onClick={() => navigate('/delivery/dashboard')}
              sx={{ alignSelf: 'flex-start', color: '#38bdf8', fontWeight: 600, textTransform: 'none' }}
            >
              ← Back to tasks
            </Button>
          )}
          <Box ref={feedbackRef}>
            {actionError && <Alert severity="error" role="alert" onClose={() => setActionError('')} sx={{ mb: 1.5, bgcolor: 'rgba(127, 29, 29, 0.9)', color: '#fecaca', border: '1px solid rgba(248, 113, 113, 0.5)' }}>{actionError}</Alert>}
            {message && <Alert severity="info" onClose={() => setMessage('')} sx={{ bgcolor: 'rgba(14, 165, 233, 0.2)', color: '#bae6fd', border: '1px solid rgba(56, 189, 248, 0.4)' }}>{message}</Alert>}
          </Box>
          {loadError && <Alert severity="error" action={<Button color="inherit" onClick={load}>Retry</Button>}>{loadError}</Alert>}
          {!data && loadError ? null : !data ? (
            <DoordrapeLoader variant="delivery" dark text="Loading doorstep order…" role="status" />
          ) : (
            <>
              {/* Order Info Header Card */}
              <Paper sx={{ p: 2.5, borderRadius: 3, bgcolor: 'rgba(30, 41, 59, 0.8)', border: '1px solid rgba(255, 255, 255, 0.1)', color: '#f8fafc', backdropFilter: 'blur(12px)' }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 1 }}>
                  <Typography variant="h6" sx={{ fontWeight: 800, color: '#f8fafc', letterSpacing: 0.5, wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                    {data.try_order.order_id}
                  </Typography>
                  <Typography variant="body2" sx={{ bgcolor: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8', px: 1.5, py: 0.5, borderRadius: 2, fontWeight: 700, width: 'fit-content' }}>
                    Status: {data.try_order.status.replaceAll('_', ' ')}
                  </Typography>
                </Stack>
                <Typography sx={{ color: '#cbd5e1', fontSize: '0.95rem', mt: 0.5 }}>
                  {data.try_order.address_text}, {data.try_order.city} — {data.try_order.postcode}
                </Typography>
                <Typography sx={{ color: '#94a3b8', fontSize: '0.85rem', mt: 0.5 }}>
                  Customer: {data.try_order.mobileno}{data.try_order.scheduled_date ? ` · Scheduled: ${data.try_order.scheduled_date}` : ''}
                </Typography>
              </Paper>

              {/* Pickup Checklist Grouped by Partner Shop */}
              {pickupShops.length > 0 && (
                <Paper sx={{ p: 2.5, borderRadius: 3, bgcolor: 'rgba(15, 23, 42, 0.88)', border: '1px solid rgba(52, 211, 153, 0.28)', color: '#f8fafc', backdropFilter: 'blur(12px)' }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 1.5 }}>
                    <Typography variant="h6" sx={{ fontWeight: 800, color: '#6ee7b7' }}>
                      🏪 Pickup Checklist by Shop ({pickupShops.length} {pickupShops.length === 1 ? 'Shop' : 'Shops'})
                    </Typography>
                    <Typography variant="caption" sx={{ color: '#94a3b8' }}>
                      Collect garments shop-wise before customer doorstep delivery
                    </Typography>
                  </Stack>
                  <Stack spacing={1.5}>
                    {pickupShops.map((shop) => {
                      const shopTel = sanitizePhoneHref(shop.shop_phone);
                      const shopMap = buildMapsSearchHref(shop.shop_address);
                      const shopLabel = formatShopTag(shop) || shop.shop_name;
                      return (
                        <Box
                          key={shop.shop_key}
                          sx={{
                            p: 1.75,
                            borderRadius: 2,
                            bgcolor: 'rgba(30, 41, 59, 0.82)',
                            border: '1px solid rgba(148, 163, 184, 0.2)',
                          }}
                        >
                          <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} sx={{ mb: 0.75 }}>
                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
                              {shop.shop_code && (
                                <Chip
                                  size="small"
                                  label={shop.shop_code}
                                  sx={{ bgcolor: 'rgba(16, 185, 129, 0.22)', color: '#6ee7b7', fontWeight: 800 }}
                                />
                              )}
                              <Typography sx={{ fontWeight: 800, color: '#f8fafc' }}>
                                {shop.shop_name}
                              </Typography>
                            </Stack>
                            <Stack direction="row" spacing={1} flexWrap="wrap">
                              {shopTel && (
                                <Button
                                  size="small"
                                  variant="outlined"
                                  component="a"
                                  href={shopTel}
                                  sx={{ color: '#7dd3fc', borderColor: 'rgba(56, 189, 248, 0.4)', textTransform: 'none', fontWeight: 700 }}
                                >
                                  📞 {shop.shop_phone}
                                </Button>
                              )}
                              {shopMap && (
                                <Button
                                  size="small"
                                  variant="outlined"
                                  component="a"
                                  href={shopMap}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  sx={{ color: '#cbd5e1', borderColor: 'rgba(148, 163, 184, 0.35)', textTransform: 'none', fontWeight: 700 }}
                                >
                                  📍 Shop Map
                                </Button>
                              )}
                            </Stack>
                          </Stack>
                          {shop.shop_address && (
                            <Typography variant="caption" sx={{ color: '#cbd5e1', display: 'block', mb: 1 }}>
                              Address: {shop.shop_address}
                            </Typography>
                          )}
                          <Stack spacing={0.5}>
                            {(shop.items || []).map((item, idx) => (
                              <Typography key={item.id || idx} variant="body2" sx={{ color: '#e2e8f0', fontSize: '0.9rem' }}>
                                • <strong>{item.product_name}</strong> ({item.size || '-'}, {item.color || '-'}) × {item.qty}
                                {item.sku ? ` · SKU: ${item.sku}` : ''}
                                {item.status === 'RETURNED' ? ' · Returned' : item.status === 'PURCHASED' ? ' · Kept' : ''}
                              </Typography>
                            ))}
                          </Stack>
                        </Box>
                      );
                    })}
                  </Stack>
                </Paper>
              )}

              {stage === 'Assigned' && (
                <Button
                  disabled={busy}
                  variant="contained"
                  onClick={() => advance('On Route')}
                  sx={{ py: 1.5, fontWeight: 800, bgcolor: '#0284c7', '&:hover': { bgcolor: '#0369a1' }, borderRadius: 2.5, ...disabledDarkContainedSx }}
                >
                  Start Route
                </Button>
              )}
              {stage === 'On Route' && (
                <>
                  <Paper
                    sx={{
                      p: 2,
                      borderRadius: 2.5,
                      bgcolor: 'rgba(2, 132, 199, 0.15)',
                      border: '1px solid rgba(56, 189, 248, 0.3)',
                      color: '#f8fafc',
                    }}
                  >
                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5}>
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 800, color: '#38bdf8' }}>
                          📡 Live GPS Broadcasting Active
                        </Typography>
                        <Typography variant="caption" sx={{ color: '#94a3b8', display: 'block' }}>
                          {lastLocationSent
                            ? `Broadcasting coordinates every 4s to customer • Lat: ${Number(lastLocationSent.latitude).toFixed(4)}, Lng: ${Number(lastLocationSent.longitude).toFixed(4)}`
                            : 'Acquiring GPS fix and broadcasting location to customer map...'}
                        </Typography>
                      </Box>
                      <Button
                        size="small"
                        variant="outlined"
                        onClick={() => {
                          const dest = `${data?.try_order?.address_text || ''}, ${data?.try_order?.city || ''}`;
                          window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`, '_blank', 'noopener,noreferrer');
                        }}
                        sx={{
                          color: '#38bdf8',
                          borderColor: 'rgba(56, 189, 248, 0.5)',
                          textTransform: 'none',
                          fontWeight: 700,
                          borderRadius: 2,
                          '&:hover': { borderColor: '#38bdf8', bgcolor: 'rgba(56, 189, 248, 0.1)' },
                        }}
                      >
                        🧭 Open Google Navigation
                      </Button>
                    </Stack>
                  </Paper>
                  <Button
                    disabled={busy}
                    variant="contained"
                    onClick={() => advance('Trial In Progress')}
                    sx={{ py: 1.5, fontWeight: 800, bgcolor: '#059669', '&:hover': { bgcolor: '#047857' }, borderRadius: 2.5, ...disabledDarkContainedSx }}
                  >
                    Arrived at Doorstep — Start 15-Minute Trial
                  </Button>
                </>
              )}

              {/* Home Trial Countdown Timer */}
              <Paper sx={{ p: 2.5, borderRadius: 3, bgcolor: 'rgba(15, 23, 42, 0.9)', border: '1px solid rgba(6, 182, 212, 0.3)', color: '#f8fafc', backdropFilter: 'blur(12px)' }}>
                <Typography variant="h6" sx={{ fontWeight: 800, color: '#38bdf8', mb: 1 }}>Home trial timer</Typography>
                <Typography variant="h4" sx={{ fontWeight: 900, fontFamily: 'monospace', letterSpacing: 2, color: remaining === 0 ? '#f87171' : '#34d399' }}>
                  {data.trial_completed_at ? 'Trial completed' : remaining === null ? 'Not started' : Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0')}
                </Typography>
                {remaining === 0 && (
                  <Typography sx={{ color: '#fbbf24', mt: 1, fontWeight: 600 }}>
                    Trial time elapsed. Confirm the customer selection; no automatic purchase is made.
                  </Typography>
                )}
                <Typography variant="caption" sx={{ color: '#64748b', display: 'block', mt: 0.5 }}>
                  The timer continues across refreshes.
                </Typography>
              </Paper>

              {stage === 'Trial In Progress' && (
                <Button
                  disabled={busy}
                  variant="contained"
                  onClick={() => advance('Trial Completed')}
                  sx={{ py: 1.5, fontWeight: 800, bgcolor: '#059669', '&:hover': { bgcolor: '#047857' }, borderRadius: 2.5, ...disabledDarkContainedSx }}
                >
                  Trial Completed — Open Customer Selection
                </Button>
              )}

              {['Trial Completed', 'Delivered'].includes(stage) && (
                <>
                  <Box sx={{ mt: 1 }}>
                    <Typography variant="h6" sx={{ fontWeight: 800, color: '#f8fafc' }}>
                      Step 4: Doorstep Selection by Customer
                    </Typography>
                    <Typography variant="body2" sx={{ color: '#94a3b8' }}>
                      Mark retained items as Purchased and handed-back items as Returned.
                    </Typography>
                  </Box>

                  {data.try_order.tryorderitem_set.map((item) => {
                    const isSelected = selected.includes(item.id);
                    const disabled = busy || stage !== 'Trial Completed' || item.status === 'RETURNED' || final?.payment_status === 'paid';
                    return (
                      <Paper
                        key={item.id}
                        sx={{
                          p: 2,
                          borderRadius: 2.5,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 1.5,
                          bgcolor: isSelected ? 'rgba(6, 78, 59, 0.4)' : 'rgba(30, 41, 59, 0.7)',
                          border: isSelected ? '1px solid rgba(52, 211, 153, 0.4)' : '1px solid rgba(255, 255, 255, 0.08)',
                          color: '#f8fafc',
                          transition: 'all 0.2s ease',
                        }}
                      >
                        <Box>
                          <FormControlLabel
                            control={
                              <Checkbox
                                checked={isSelected}
                                disabled={disabled}
                                onChange={() => {
                                  dirty.current = true;
                                  setSelected((ids) => isSelected ? ids.filter((id) => id !== item.id) : [...ids, item.id]);
                                }}
                                sx={{ color: '#64748b', '&.Mui-checked': { color: '#34d399' } }}
                              />
                            }
                            label={
                              <Box>
                                <Typography fontWeight={700} sx={{ color: '#f8fafc' }}>
                                  {item.product_name} · {item.size} · {item.color} · ₹{item.line_total}
                                </Typography>
                                {formatShopTag(item) && (
                                  <Typography variant="caption" sx={{ color: '#6ee7b7', display: 'block', fontWeight: 700 }}>
                                    🏪 {formatShopTag(item)}{item.sku ? ` · SKU: ${item.sku}` : ''}
                                  </Typography>
                                )}
                              </Box>
                            }
                          />
                        </Box>
                        <Stack direction="row" spacing={1} alignItems="center">
                          <Button
                            size="small"
                            variant={isSelected ? 'contained' : 'outlined'}
                            color="success"
                            disabled={disabled}
                            onClick={() => {
                              dirty.current = true;
                              if (!isSelected) setSelected((ids) => [...ids, item.id]);
                            }}
                            sx={{
                              fontWeight: 700,
                              color: isSelected ? '#ffffff' : '#6ee7b7',
                              borderColor: 'rgba(52, 211, 153, 0.55)',
                              ...(isSelected ? disabledDarkContainedSx : disabledDarkOutlinedSx),
                            }}
                          >
                            ✓ Purchased
                          </Button>
                          <Button
                            size="small"
                            variant={!isSelected ? 'contained' : 'outlined'}
                            color="warning"
                            disabled={disabled}
                            onClick={() => {
                              dirty.current = true;
                              if (isSelected) setSelected((ids) => ids.filter((id) => id !== item.id));
                            }}
                            sx={{
                              fontWeight: 700,
                              color: !isSelected ? '#0f172a' : '#fcd34d',
                              borderColor: 'rgba(251, 191, 36, 0.55)',
                              ...(!isSelected
                                ? { '&.Mui-disabled': { color: 'rgba(226, 232, 240, 0.82)', bgcolor: 'rgba(51, 65, 85, 0.85)', opacity: 1 } }
                                : disabledDarkOutlinedSx),
                            }}
                          >
                            ↺ Returned
                          </Button>
                        </Stack>
                      </Paper>
                    );
                  })}

                  <Button
                    variant="contained"
                    size="large"
                    disabled={busy || stage !== 'Trial Completed' || final?.payment_status === 'paid'}
                    onClick={generateBill}
                    aria-label="Send Selection for Customer Approval"
                    sx={{
                      py: 1.5,
                      fontWeight: 800,
                      borderRadius: 2.5,
                      bgcolor: '#059669',
                      '&:hover': { bgcolor: '#047857' },
                      boxShadow: '0 4px 14px rgba(5, 150, 105, 0.4)',
                      ...disabledDarkContainedSx,
                    }}
                  >
                    Generate Bill & Send for Customer Approval
                  </Button>
                </>
              )}

              {final && (
                <Paper sx={{ p: 2.5, borderRadius: 3, bgcolor: 'rgba(30, 41, 59, 0.85)', border: '1px solid rgba(255, 255, 255, 0.12)', color: '#f8fafc' }}>
                  <Stack spacing={1.5}>
                    <Typography variant="h6" sx={{ fontWeight: 800, color: '#f8fafc' }}>
                      {data.customer_approved ? 'Approved Bill' : 'Selection Awaiting Customer Approval'} · version {final.bill_revision}
                    </Typography>
                    {data.customer_approved && (
                      <Typography sx={{ color: '#e2e8f0' }}>
                        Items Total: ₹{final.items_total} − Upfront Trial Fee: ₹{final.wallet_credit} ={' '}
                        <strong style={{ color: '#34d399' }}>Final Cash Payable: ₹{final.final_payable}</strong>
                      </Typography>
                    )}
                    <Alert severity={final.payment_status === 'paid' || stage === 'Delivered' ? 'success' : data.customer_approved ? 'info' : 'warning'}>
                      {final.payment_status === 'paid' || stage === 'Delivered'
                        ? `Payment (${final.payment_mode === 'upi' ? 'UPI' : 'Cash'}) settled. Delivery complete.`
                        : data.customer_approved
                        ? 'Customer approved this bill in their app. Collect payment below.'
                        : 'Waiting for customer in-app approval on their phone...'}
                    </Alert>
                    <Typography sx={{ color: '#cbd5e1' }}>
                      Payment Mode:{' '}
                      <strong style={{ color: '#f8fafc' }}>
                        {final.payment_mode === 'upi' ? 'Dynamic UPI QR' : 'Cash on Delivery (COD)'}
                      </strong>{' '}
                      · Status: {final.payment_status}
                    </Typography>
                    {final.payment_status !== 'paid' && (
                      <Button
                        variant="contained"
                        size="large"
                        color="primary"
                        disabled={busy || !data.customer_approved}
                        onClick={() =>
                          action('final_payment_update', {
                            order_id: taskId,
                            bill_revision: final.bill_revision,
                            payment_mode: final.payment_mode === 'upi' ? 'upi' : 'cash',
                            payment_status: 'paid',
                          })
                        }
                        sx={{ py: 1.4, fontWeight: 800, borderRadius: 2.5, bgcolor: '#0284c7', '&:hover': { bgcolor: '#0369a1' }, ...disabledDarkContainedSx }}
                      >
                        {final.payment_mode === 'upi'
                          ? `Confirm ₹${final.final_payable} UPI Payment Received`
                          : `Confirm ₹${final.final_payable} Cash Physically Received`}
                      </Button>
                    )}
                  </Stack>
                </Paper>
              )}

              {final && pendingReturns.length > 0 && (
                <Paper sx={{ p: 2.5, borderRadius: 3, bgcolor: 'rgba(30, 41, 59, 0.85)', border: '1px solid rgba(255, 255, 255, 0.12)', color: '#f8fafc' }}>
                  <Typography variant="h6" sx={{ fontWeight: 800, color: '#f8fafc' }}>Collect unpurchased items</Typography>
                  <Typography sx={{ color: '#cbd5e1', mt: 0.5 }}>After customer approval, confirm each item physically received from the customer.</Typography>
                  {pendingReturns.map(item => (
                    <Stack key={item.id} spacing={1} sx={{ mt: 2 }}>
                      <Typography sx={{ fontWeight: 700, color: '#e2e8f0' }}>
                        {item.product_name} · {item.size} · {item.color}
                        {formatShopTag(item) ? ` · 🏪 Return to ${formatShopTag(item)}` : ''}
                      </Typography>
                      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                        {['Good', 'Damaged'].map(condition => (
                          <Button
                            key={condition}
                            variant="outlined"
                            disabled={busy || !!loadError || !data.customer_approved || dirty.current}
                            onClick={() => action('process_return', { try_order_item_id: item.id, condition })}
                            sx={{
                              color: condition === 'Damaged' ? '#fca5a5' : '#6ee7b7',
                              borderColor: condition === 'Damaged' ? 'rgba(248, 113, 113, 0.4)' : 'rgba(52, 211, 153, 0.4)',
                              fontWeight: 700,
                              textTransform: 'none',
                            }}
                          >
                            Confirm {item.product_name} {item.size} {item.color} collected — {condition}
                          </Button>
                        ))}
                      </Stack>
                    </Stack>
                  ))}
                </Paper>
              )}

              {returnedItems.length > 0 && (
                <Paper sx={{ p: 2.5, borderRadius: 3, bgcolor: 'rgba(30, 41, 59, 0.85)', border: '1px solid rgba(251, 191, 36, 0.3)', color: '#f8fafc' }}>
                  <Typography variant="h6" sx={{ fontWeight: 800, color: '#fcd34d', mb: 1 }}>
                    ↩️ Return-to-Shop Handback ({returnedItems.length})
                  </Typography>
                  <Stack spacing={0.75}>
                    {returnedItems.map((item) => (
                      <Typography key={item.id} variant="body2" sx={{ color: '#e2e8f0' }}>
                        • <strong>{item.product_name}</strong> ({item.size}, {item.color}) →{' '}
                        <span style={{ color: '#6ee7b7', fontWeight: 700 }}>
                          {formatShopTag(item) || 'Direct Store'}
                        </span>
                        {item.shop_phone ? ` (${item.shop_phone})` : ''}
                      </Typography>
                    ))}
                  </Stack>
                </Paper>
              )}

              {stage !== 'Delivered' && (
                <Button
                  variant="contained"
                  color="success"
                  size="large"
                  disabled={busy || !!loadError || pendingReturns.length > 0 || !data.customer_approved || final?.payment_status !== 'paid' || stage !== 'Trial Completed'}
                  onClick={() => advance('Delivered')}
                  sx={{ py: 1.5, fontWeight: 800, borderRadius: 2.5, bgcolor: '#059669', '&:hover': { bgcolor: '#047857' }, ...disabledDarkContainedSx }}
                >
                  Confirm Delivery (Mark as DELIVERED)
                </Button>
              )}

              {data.receipt_number && (
                <Button
                  variant="outlined"
                  component="a"
                  href={serverURL + '/api/receipt_download?order_id=' + encodeURIComponent(taskId)}
                  sx={{ color: '#38bdf8', borderColor: 'rgba(56, 189, 248, 0.4)' }}
                >
                  📄 Download Payment Receipt
                </Button>
              )}

              <Button
                variant="outlined"
                disabled={busy}
                onClick={load}
                sx={{
                  color: '#e2e8f0',
                  borderColor: 'rgba(148, 163, 184, 0.45)',
                  textTransform: 'none',
                  fontWeight: 700,
                  '&:hover': { color: '#ffffff', bgcolor: 'rgba(255, 255, 255, 0.08)', borderColor: '#cbd5e1' },
                  ...disabledDarkOutlinedSx,
                }}
              >
                Refresh verified status
              </Button>
            </>
          )}
        </Stack>
      </Box>
    </Shell>
  );
}

function EmbeddedShell({ children }) { return <div>{children}</div>; }
