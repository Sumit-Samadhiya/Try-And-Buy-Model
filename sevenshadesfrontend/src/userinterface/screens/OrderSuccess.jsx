import { useEffect, useState } from 'react';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import NavigationRoundedIcon from '@mui/icons-material/NavigationRounded';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Container from '@mui/material/Container';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import Header from '../components/Header';
import LiveRiderTrackingMap from '../components/LiveRiderTrackingMap';
import { postData } from '../../services/FetchDjangoApiServices';
import { drapeyFeedback } from '../../services/drapeyFeedback';

export default function OrderSuccess() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const statePayload = location.state || {};
  const urlOrderId = searchParams.get('order') || '';
  const activeOrderId = statePayload.orderId || urlOrderId;
  const [fetchedPayload, setFetchedPayload] = useState(null);
  const [loadingOrder, setLoadingOrder] = useState(!statePayload.orderId && Boolean(urlOrderId));
  const [trackingOpen, setTrackingOpen] = useState(false);

  useEffect(() => {
    let active = true;
    if (statePayload.orderId || !urlOrderId) {
      setLoadingOrder(false);
      return undefined;
    }
    (async () => {
      setLoadingOrder(true);
      const result = await postData('settlement_detail', { order_id: urlOrderId });
      if (!active) return;
      if (result?.status && result?.data?.try_order) {
        const tryOrder = result.data.try_order;
        setFetchedPayload({
          orderId: tryOrder.order_id || urlOrderId,
          billingAmount: result.data.final_order?.final_payable ?? tryOrder.try_fee ?? 0,
          paymentMode: result.data.final_order?.payment_mode || tryOrder.try_payment_mode || 'COD / UPI',
          totalTryItems: tryOrder.total_try_items || 0,
        });
      }
      setLoadingOrder(false);
    })();
    return () => { active = false; };
  }, [statePayload.orderId, urlOrderId]);

  const payload = statePayload.orderId ? statePayload : (fetchedPayload || {});
  const orderId = payload.orderId || activeOrderId;
  const billingAmount = payload.billingAmount ?? 0;
  const paymentMode = (payload.paymentMode || 'Cash / UPI').toUpperCase();
  const totalItems = payload.totalTryItems ?? 0;

  useEffect(() => {
    if (payload.orderId) {
      drapeyFeedback('BOOM! 🎊 Order Placed! Party time! Humare rider bhaiya ready ho rahe hain aapke doorstep par aane ke liye! 🛵💨', 'order_success');
    }
  }, [payload.orderId]);

  if (loadingOrder) {
    return (
      <Box sx={{ minHeight: '100vh', bgcolor: '#f8fafc' }}>
        <Header />
        <Container maxWidth="sm" sx={{ py: 8 }}>
          <Paper elevation={0} sx={{ p: 4, borderRadius: 4, border: '1px solid #e5e7eb', textAlign: 'center' }}>
            <CircularProgress size={32} sx={{ color: '#0f172a', mb: 2 }} />
            <Typography component="h1" variant="h5" sx={{ fontWeight: 800 }}>Loading your order confirmation...</Typography>
          </Paper>
        </Container>
      </Box>
    );
  }

  if (!orderId) {
    return (
      <Box sx={{ minHeight: '100vh', bgcolor: '#f8fafc' }}>
        <Header />
        <Container maxWidth="sm" sx={{ py: 8 }}>
          <Paper elevation={0} sx={{ p: 4, borderRadius: 4, border: '1px solid #e5e7eb', textAlign: 'center' }}>
            <Typography component="h1" variant="h5" sx={{ fontWeight: 800 }}>No confirmed order to display</Typography>
            <Typography sx={{ mt: 1, color: '#475569' }}>Open your order history to view an existing trial, or return to the catalog.</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="center" sx={{ mt: 3 }}>
              <Button variant="contained" sx={{ bgcolor: '#0f172a' }} onClick={() => navigate('/profile')}>View Order History</Button>
              <Button variant="outlined" sx={{ borderColor: '#0f172a', color: '#0f172a' }} onClick={() => navigate('/home')}>Continue Shopping</Button>
            </Stack>
          </Paper>
        </Container>
      </Box>
    );
  }

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#f8fafc' }}>
      <Header />
      <Container maxWidth="sm" sx={{ py: { xs: 4, md: 7 } }}>
        <Paper elevation={0} sx={{ p: { xs: 3, sm: 4 }, borderRadius: 4, border: '1px solid #e5e7eb', textAlign: 'center' }}>
          <CheckCircleRoundedIcon sx={{ fontSize: 72, color: '#16a34a' }} />
          <Typography component="h1" variant="h4" sx={{ mt: 1, fontWeight: 800, color: '#111827' }}>
            Order Placed Successfully
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.75, fontWeight: 700, color: '#334155' }}>
            Order ID: {orderId}
          </Typography>
          <Typography variant="body1" sx={{ mt: 1, color: '#475569' }}>
            Aapka trial request confirm ho gaya hai. Delivery timing confirm karne ke liye jaldi call aayega.
          </Typography>

          <Stack direction="row" spacing={1} justifyContent="center" flexWrap="wrap" useFlexGap sx={{ mt: 2 }}>
            <Chip label={`Try Items: ${totalItems}`} />
            <Chip label={`Payable After Trial: ₹${billingAmount}`} color="success" />
            <Chip label={`Mode: ${paymentMode}`} variant="outlined" />
          </Stack>

          <Typography sx={{ mt: 2, color: '#475569' }}>Your assigned rider will record your selection after the trial.</Typography>

          <Stack spacing={1.5} sx={{ mt: 4 }}>
            <Button
              variant="outlined"
              fullWidth
              startIcon={<NavigationRoundedIcon />}
              sx={{
                py: 1.4,
                fontWeight: 700,
                borderColor: '#0369a1',
                color: '#0369a1',
                borderRadius: 2,
                '&:hover': { borderColor: '#075985', bgcolor: 'rgba(2, 132, 199, 0.08)' }
              }}
              onClick={() => setTrackingOpen(true)}
            >
              🗺️ Track Live Rider (Free Radar)
            </Button>

            <Button
              variant="outlined"
              fullWidth
              sx={{ py: 1.25, fontWeight: 700, borderColor: '#0f172a', color: '#0f172a', borderRadius: 2 }}
              onClick={() => navigate('/profile')}
            >
              View Order in Profile
            </Button>

            <Button
              variant="contained"
              fullWidth
              sx={{ py: 1.4, fontWeight: 700, bgcolor: '#111827', borderRadius: 2 }}
              onClick={() => navigate('/home')}
            >
              Continue Shopping
            </Button>
          </Stack>
        </Paper>

        {trackingOpen && (
          <LiveRiderTrackingMap
            orderId={orderId}
            open={trackingOpen}
            onClose={() => setTrackingOpen(false)}
          />
        )}
      </Container>
    </Box>
  );
}
