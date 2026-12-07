import { Box, Container, Button, Stack, Typography } from '@mui/material';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import Header from '../components/Header';
import CustomerBill from '../../services/CustomerBill';

export default function MainCartDisplay() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const orderId = params.get('order') || location.state?.orderId;
  return (
    <Box sx={{ minHeight: '100vh', bgcolor: '#f8fafc' }}>
      <Header />
      <Container maxWidth="sm" sx={{ py: 4 }}>
        <Typography component="h1" variant="h5" sx={{ fontWeight: 800, color: '#0f172a', mb: 2 }}>
          Trial Bill & Settlement
        </Typography>
        {orderId ? <CustomerBill orderId={orderId} /> : <Typography sx={{ mb: 2, color: '#475569' }}>Select an order from your profile to view its bill.</Typography>}
        <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
          <Button variant="outlined" sx={{ borderColor: '#0f172a', color: '#0f172a', fontWeight: 700 }} onClick={() => navigate('/profile')}>Back to Orders</Button>
          <Button variant="text" sx={{ color: '#334155', fontWeight: 700 }} onClick={() => navigate('/home')}>Continue Shopping</Button>
        </Stack>
      </Container>
    </Box>
  );
}
