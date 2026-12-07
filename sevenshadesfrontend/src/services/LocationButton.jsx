import { useState } from 'react';
import { Button, Typography } from '@mui/material';
import { postData } from './FetchDjangoApiServices';
export default function LocationButton({ addressId, rider = false }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const share = () => {
    if (!navigator.geolocation) { setMessage('Location is unavailable in this browser. Manual assignment remains available.'); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(async position => {
      const result = await postData(rider ? 'rider_location' : 'address_location', { address_id: addressId, latitude: position.coords.latitude, longitude: position.coords.longitude });
      setMessage(result.message); setBusy(false);
    }, () => { setMessage('Location permission was not available. You can continue without sharing.'); setBusy(false); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
  };
  return (
    <>
      <Button
        variant="outlined"
        size="small"
        disabled={busy || (!rider && !addressId)}
        onClick={share}
        sx={{
          textTransform: 'none',
          fontWeight: 700,
          borderRadius: 2,
          borderColor: '#059669',
          color: '#065f46',
          bgcolor: '#ecfdf5',
          mb: 1,
          '&:hover': { bgcolor: '#d1fae5', borderColor: '#047857' },
        }}
      >
        {rider ? 'Share Current Rider Location' : 'I Am at This Address — Save Current Location'}
      </Button>
      {message && <Typography variant="caption" role="status" sx={{ display: 'block', mb: 1, color: '#065f46', fontWeight: 600 }}>{message}</Typography>}
    </>
  );
}
