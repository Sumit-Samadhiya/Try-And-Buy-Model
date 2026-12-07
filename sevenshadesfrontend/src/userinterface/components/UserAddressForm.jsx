import { drapeyFeedback } from '../../services/drapeyFeedback';
import { validateFields } from '../../services/validation';
import { trackOrderPlaced } from '../../services/analytics';
import { deliverySlots, indiaDate, slotAvailable } from '../../services/deliverySchedule';
import LocationButton from '../../services/LocationButton';
import { detectAndReverseGeocode } from '../../services/reverseGeocodeService';
import LocationPickerModal from './LocationPickerModal';
import Avatar from '@mui/material/Avatar';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CssBaseline from '@mui/material/CssBaseline';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import IconButton from '@mui/material/IconButton';
import TextField from '@mui/material/TextField';
import CircularProgress from '@mui/material/CircularProgress';
import InputAdornment from '@mui/material/InputAdornment';
import Grid from '@mui/material/Grid';
import Box from '@mui/material/Box';
import Divider from '@mui/material/Divider';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import LocalShippingOutlinedIcon from '@mui/icons-material/LocalShippingOutlined';
import LocationOnOutlinedIcon from '@mui/icons-material/LocationOnOutlined';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import Typography from '@mui/material/Typography';
import Container from '@mui/material/Container';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { postData } from '../../services/FetchDjangoApiServices';
import { useDispatch, useSelector } from 'react-redux';
import { Link, useLocation, useNavigate } from 'react-router-dom';

const defaultTheme = createTheme({
  palette: {
    primary: { main: '#0f172a' },
  },
});

export default function UserAddressForm() {
  const user = useSelector((state) => state.user);
  const userData = Object.values(user)[0] || {};
  const location = useLocation();
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const trialDetails = location.state || {};

  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [feedbackTone, setFeedbackTone] = useState('info');
  const [checkoutError, setCheckoutError] = useState('');
  const checkoutErrorRef = useRef(null);
  const notify = (text, tone = 'error') => { setFeedback(text); setFeedbackTone(tone); drapeyFeedback(text, tone); };
  const notifyCheckoutError = (text) => {
    setCheckoutError(text);
    setFeedback('');
    drapeyFeedback(text, 'error');
    setTimeout(() => checkoutErrorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 40);
  };
  const [country, setCountry] = useState('India');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [postcode, setPostCode] = useState('');
  const [addressType, setAddressType] = useState('Residential');
  const [fname, setFName] = useState(userData?.fname || '');
  const [lname, setLName] = useState(userData?.lname || '');
  const [mobileno, setMobileNo] = useState(userData?.mobileno || '');
  const [formError, setFormError] = useState({});
  const [addressList, setAddressList] = useState([]);
  const [selectedAddressIndex, setSelectedAddressIndex] = useState(-1);
  const [deliveryMode, setDeliveryMode] = useState('standard');
  const [clock, setClock] = useState(Date.now());
  const [deliveryDate, setDeliveryDate] = useState(() => {
    const todayIso = indiaDate();
    if (deliverySlots.some(slot => slotAvailable(todayIso, slot, Date.now()))) {
      return todayIso;
    }
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return indiaDate(tomorrow);
  });
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 30000); return () => clearInterval(timer); }, []);
  const resolvedDeliverySlot = useMemo(
    () => deliverySlots.find(slot => slotAvailable(deliveryDate, slot, clock)) || '',
    [deliveryDate, clock]
  );
  const [editingAddress, setEditingAddress] = useState(null);
  const [detectingLocation, setDetectingLocation] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [locationCandidate, setLocationCandidate] = useState(null);
  const [detectedCoords, setDetectedCoords] = useState({ latitude: null, longitude: null });
  const [pinLookup, setPinLookup] = useState({
    loading: false,
    checked: false,
    serviceable: null,
    message: '',
    areas: [],
    zoneName: '',
  });

  const handlePostcodeChange = useCallback(async (val) => {
    const cleanPin = String(val || '').replace(/\D/g, '').slice(0, 6);
    setPostCode(cleanPin);

    if (cleanPin.length === 6) {
      setPinLookup(prev => ({ ...prev, loading: true, message: 'Checking delivery serviceability...' }));
      const result = await postData('pincode_lookup', { pincode: cleanPin });
      if (result && result.status) {
        if (result.city) setCity(result.city);
        if (result.country) setCountry(result.country);
        setPinLookup({
          loading: false,
          checked: true,
          serviceable: result.serviceable,
          message: result.message,
          areas: result.areas || [],
          zoneName: result.zone_name || '',
        });
      } else {
        setPinLookup({
          loading: false,
          checked: true,
          serviceable: false,
          message: result?.message || 'Invalid PIN code.',
          areas: [],
          zoneName: '',
        });
      }
    } else {
      setPinLookup({
        loading: false,
        checked: false,
        serviceable: null,
        message: '',
        areas: [],
        zoneName: '',
      });
    }
  }, []);

  const handleSelectArea = (areaName) => {
    if (!areaName) return;
    if (!address) {
      setAddress(areaName);
    } else if (!address.toLowerCase().includes(areaName.toLowerCase())) {
      setAddress(`${address}, ${areaName}`);
    }
  };

  const handleDetectLocation = async () => {
    try {
      setDetectingLocation(true);
      notify('Requesting a fresh device location...', 'info');
      const info = await detectAndReverseGeocode();
      setLocationCandidate(info);
      setPickerOpen(true);
      notify(`Device accuracy: approximately ${Math.ceil(info.accuracy)} metres. Confirm your entrance on the map.`, 'info');
    } catch (err) {
      notify(err.message || 'Unable to detect location. Please type manually.', 'error');
    } finally {
      setDetectingLocation(false);
    }
  };

  const cartProduct = useSelector((state) => state.product) || {};
  const fallbackBagItems = useMemo(() => Object.values(cartProduct).map((item) => {
    const qty = Number(item?.qty || 1);
    const unitPrice = Number(item?.offerprice > 0 ? item.offerprice : item?.price || 0);
    return {
      id: item?.productdetailsid || item?.id,
      name: item?.productname || item?.name || 'Try Item',
      brand: item?.brandname || item?.brand || '',
      size: item?.size || '',
      qty,
      price: unitPrice * qty,
    };
  }), [cartProduct]);
  const billingItems = trialDetails.billingItems?.length ? trialDetails.billingItems : fallbackBagItems;
  const totalTryItemsCount = trialDetails.totalTryItems || billingItems.reduce((sum, item) => sum + Number(item?.qty || 1), 0);
  const computedReferenceValue = trialDetails.referenceValue ?? billingItems.reduce((sum, item) => sum + Number(item?.price || 0), 0);
  const isFirstOrder = trialDetails.isFirstOrder !== false;
  const selectedAddress = selectedAddressIndex >= 0 ? addressList[selectedAddressIndex] : null;
  const [confirmDeleteAddress, setConfirmDeleteAddress] = useState(null);

  // Calculate billing amount based on Delivery Mode & First Order status
  const currentTryFee = deliveryMode === 'emergency_sos' ? 99 : (isFirstOrder ? 0 : 49);

  const handleError = (errormessage, label) => {
    setFormError((prev) => ({ ...prev, [label]: errormessage }));
  };

  const fetchUserAddress = useCallback(async () => {
    if (!userData?.mobileno) return;
    const result = await postData('fetch_user_address', { mobile: userData.mobileno });
    if (result && result.status) {
      setAddressList(result.data || []);
      setSelectedAddressIndex(0);
    } else {
      setAddressList([]);
      setSelectedAddressIndex(-1);
    }
  }, [userData?.mobileno]);

  useEffect(() => {
    fetchUserAddress();
  }, [fetchUserAddress]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    setFormError({});
    let err = false;
    if (!fname) { handleError('Required', 'fname'); err = true; }
    if (!lname) { handleError('Required', 'lname'); err = true; }
    if (!mobileno) { handleError('Required', 'mobileno'); err = true; }
    if (!country) { handleError('Required', 'country'); err = true; }
    if (!address) { handleError('Required', 'address'); err = true; }
    if (!city) { handleError('Required', 'city'); err = true; }
    if (!postcode) { handleError('Required', 'postcode'); err = true; }

    const validation = validateFields(editingAddress ? 'address_update' : 'address_submit', { address, city, country, postcode, address_type: addressType, mobileno });
    Object.entries(validation).forEach(([field, message]) => handleError(message, field));
    if (err || Object.keys(validation).length) {
      notify(Object.values(validation)[0] || 'Please fill in your name, mobile number and complete delivery address.', 'error');
      return;
    }
    if (pinLookup.checked && pinLookup.serviceable === false) {
      notify(`Doorstep trial is not currently serviceable in PIN code ${postcode}. Please enter a supported address.`, 'error');
      return;
    }

    let result;
    if (editingAddress) {
      const updatePayload = {
        id: editingAddress.id,
        address_id: editingAddress.id,
        mobile: mobileno,
        old_address: editingAddress.address,
        old_city: editingAddress.city,
        old_postcode: editingAddress.postcode,
        old_country: editingAddress.country,
        address,
        city,
        postcode,
        country,
        address_type: addressType,
      };
      if (detectedCoords.latitude !== null && detectedCoords.longitude !== null) {
        updatePayload.latitude = detectedCoords.latitude;
        updatePayload.longitude = detectedCoords.longitude;
      }
      result = await postData('address_update', updatePayload);
    } else {
      const formData = new FormData();
      formData.append('country', country);
      formData.append('address', address);
      formData.append('city', city);
      formData.append('postcode', postcode);
      formData.append('mobileno', mobileno);
      formData.append('address_type', addressType);
      if (detectedCoords.latitude !== null && detectedCoords.longitude !== null) {
        formData.append('latitude', detectedCoords.latitude);
        formData.append('longitude', detectedCoords.longitude);
      }
      result = await postData('address_submit', formData);
    }

    if (result && result.status) {
      notify(editingAddress ? 'Your address has been updated!' : 'Address saved! Choose your delivery slot when you’re ready.', 'success');
      setAddress('');
      setCity('');
      setPostCode('');
      setAddressType('Residential');
      setEditingAddress(null);
      setDetectedCoords({ latitude: null, longitude: null });
      setPinLookup({ loading: false, checked: false, serviceable: null, message: '', areas: [], zoneName: '' });
      fetchUserAddress();
    } else {
      notify(result?.message || (editingAddress ? 'Unable to update address' : 'Unable to save address'));
    }
  };

  const handleStartEdit = (event, addressItem) => {
    event.stopPropagation();
    setEditingAddress(addressItem);
    setAddress(addressItem.address || '');
    setCity(addressItem.city || '');
    setPostCode(addressItem.postcode || '');
    setCountry(addressItem.country || 'India');
    setAddressType(addressItem.address_type || 'Residential');
    if (addressItem.latitude && addressItem.longitude) {
      setDetectedCoords({ latitude: addressItem.latitude, longitude: addressItem.longitude });
    } else {
      setDetectedCoords({ latitude: null, longitude: null });
    }
    if (addressItem.postcode && String(addressItem.postcode).length === 6) {
      handlePostcodeChange(addressItem.postcode);
    }
  };

  const handleDeleteAddress = (event, addressItem) => {
    event.stopPropagation();
    setConfirmDeleteAddress(addressItem);
  };

  const confirmDeleteSavedAddress = async () => {
    const addressItem = confirmDeleteAddress;
    if (!addressItem) return;
    setConfirmDeleteAddress(null);

    const result = await postData('address_delete', {
      id: addressItem.id,
      address_id: addressItem.id,
      mobile: mobileno,
      old_address: addressItem.address,
      old_city: addressItem.city,
      old_postcode: addressItem.postcode,
      old_country: addressItem.country,
    });

    if (result && result.status) {
      notify(result.message || 'Address deleted', 'success');
      fetchUserAddress();
      if (editingAddress && editingAddress.address === addressItem.address && editingAddress.postcode === addressItem.postcode) {
        setEditingAddress(null);
      setPinLookup({ loading: false, checked: false, serviceable: null, message: '', areas: [], zoneName: '' });
        setAddress('');
        setCity('');
        setPostCode('');
        setCountry('India');
        setAddressType('Residential');
      }
    } else {
      notify(result?.message || 'Unable to delete address');
    }
  };

  const handlePlaceOrder = () => {
    if (submittingRef.current) return;
    setCheckoutError('');
    if (deliveryMode === 'standard' && !resolvedDeliverySlot) {
      notifyCheckoutError('No delivery window remains for Today. Please choose Tomorrow or Next Day.');
      return;
    }
    if (!billingItems.length || billingItems.some(item => !item.size)) {
      notifyCheckoutError("Please return to your bag and select a size for each product.");
      return;
    }
    const selectedAddress = selectedAddressIndex >= 0 ? addressList[selectedAddressIndex] : null;

    if (!selectedAddress) {
      notifyCheckoutError('Please select a saved address or add a new address first.');
      return;
    }

    if (selectedAddress.address_type === 'Hostel/Commercial') {
      notifyCheckoutError('⚠️ Try & Buy Service is restricted at Hostel & Restricted Commercial locations (trial room access constraint). Please select a Residential or Gated Society address.');
      return;
    }

    const createTryOrder = async () => {
      submittingRef.current = true;
      setSubmitting(true);
      try {
      const payload = {
        mobileno: userData?.mobileno,
        address_id: selectedAddress.id,
        address: {
          address: selectedAddress.address,
          city: selectedAddress.city,
          country: selectedAddress.country,
          postcode: selectedAddress.postcode,
          address_type: selectedAddress.address_type || 'Residential',
        },
        delivery_mode: deliveryMode,
        delivery_slot: deliveryMode === 'emergency_sos' ? 'Immediate SOS Delivery (90-120 mins)' : resolvedDeliverySlot,
        delivery_date: deliveryDate,
        items: billingItems.map((item) => ({
          product_details_id: item.id,
          size: item.size,
          product_name: item.name,
          brand_name: item.brand,
          qty: item.qty,
          unit_price: item.qty > 0 ? Math.floor((item.price || 0) / item.qty) : item.price || 0,
        })),
      };

      const result = await postData('try_order_create', payload);
      if (result?.status && result?.data?.order_id) {
        notify('Your home trial is booked! Check the confirmation for your delivery details.', 'success');
        trackOrderPlaced(result.data.order_id, result.data.try_fee, result.data.total_try_items);
        billingItems.forEach((item) => {
          dispatch({ type: 'DELETE_PRODUCT', payLoad: [item.id] });
        });

        navigate(`/ordersuccess?order=${encodeURIComponent(result.data.order_id)}`, {
          state: {
            billingAmount: result.data.try_fee,
            paymentMode: result.data.try_payment_mode,
            totalTryItems: result.data.total_try_items,
            orderId: result.data.order_id,
            deliveryMode: result.data.delivery_mode,
            deliverySlot: result.data.delivery_slot,
          },
        });
      } else {
        notifyCheckoutError(result?.message || 'Unable to place try order right now.');
      }
      } catch (error) {
        notifyCheckoutError('Unable to confirm the order. Please check your orders before retrying.');
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    };

    createTryOrder();
  };

  return (
    <ThemeProvider theme={defaultTheme}>
      <Container component="main" maxWidth="lg" sx={{ py: { xs: 3, md: 5 }, pb: { xs: 14, md: 12 } }}>
        <CssBaseline />
        {feedback && <Alert severity={feedbackTone === 'error' ? 'error' : feedbackTone === 'warning' ? 'warning' : feedbackTone === 'success' ? 'success' : 'info'} role={feedbackTone === 'error' ? 'alert' : 'status'} sx={{ my: 2 }}>{feedback}</Alert>}
        {!billingItems.length && (
          <Alert
            severity="warning"
            sx={{ my: 2 }}
            action={
              <Button component={Link} to="/mybagdisplay" color="inherit" size="small" sx={{ fontWeight: 700 }}>
                Return to Try Bag
              </Button>
            }
          >
            Your Try Bag is empty. Add items and select a size before booking a home trial.
          </Alert>
        )}
        {selectedAddress && <LocationButton addressId={selectedAddress.id} />}
        <Typography sx={{ my: 2 }}>Try items at home before deciding. Once your purchase is finalized, returns and refunds are not available.</Typography>
        <Box sx={{ mb: 3 }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Avatar sx={{ bgcolor: '#111827', width: 52, height: 52 }}>
              <LocalShippingOutlinedIcon />
            </Avatar>
            <Box>
              <Typography component="h1" variant="h4" sx={{ fontWeight: 800, color: '#111827' }}>
                Hyperlocal Try & Buy Checkout
              </Typography>
              <Typography variant="body2" sx={{ color: '#6b7280' }}>
                Choose delivery address, speed (Standard vs SOS 90-Min), and preferred delivery day.
              </Typography>
            </Box>
          </Stack>
        </Box>

        <Grid container spacing={3}>
          <Grid item xs={12} md={7}>
            <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: '1px solid #e5e7eb', bgcolor: '#ffffff' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Box>
                  <Typography component="h2" variant="h6" sx={{ fontWeight: 800, color: '#111827' }}>
                    Saved Addresses
                  </Typography>
                  <Typography variant="body2" sx={{ color: '#6b7280' }}>
                    Select saved address or add a new one.
                  </Typography>
                </Box>
                <Chip label={`${addressList.length} saved`} size="small" sx={{ bgcolor: '#eef2ff', color: '#3730a3', fontWeight: 700 }} />
              </Stack>

              {addressList.length === 0 ? (
                <Paper elevation={0} sx={{ p: 2, borderRadius: 3, border: '1px dashed #cbd5e1', bgcolor: '#f8fafc' }}>
                  <Typography variant="body2" sx={{ color: '#64748b' }}>
                    No saved address found. Add a new address below to continue.
                  </Typography>
                </Paper>
              ) : (
                <Stack spacing={2}>
                  {addressList.map((item, index) => {
                    const isHostel = item.address_type === 'Hostel/Commercial';
                    return (
                      <Paper
                        key={`${item.address}-${item.postcode}-${index}`}
                        elevation={0}
                        role="radio"
                        tabIndex={0}
                        aria-checked={selectedAddressIndex === index}
                        onClick={() => setSelectedAddressIndex(index)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedAddressIndex(index);
                          }
                        }}
                        sx={{
                          p: 2,
                          borderRadius: 3,
                          border: selectedAddressIndex === index ? (isHostel ? '2px solid #ef4444' : '2px solid #111827') : '1px solid #e5e7eb',
                          bgcolor: selectedAddressIndex === index ? (isHostel ? '#fef2f2' : '#f8fafc') : '#ffffff',
                          cursor: 'pointer',
                          transition: 'all 0.2s ease',
                        }}
                      >
                        <Stack direction="row" justifyContent="space-between" spacing={2}>
                          <Stack direction="row" spacing={1.5} alignItems="flex-start">
                            <LocationOnOutlinedIcon sx={{ color: selectedAddressIndex === index ? (isHostel ? '#ef4444' : '#111827') : '#94a3b8', mt: 0.2 }} />
                            <Box>
                              <Stack direction="row" spacing={1} alignItems="center">
                                <Typography variant="body1" sx={{ fontWeight: 800, color: '#111827' }}>
                                  {userData?.fname} {userData?.lname}
                                </Typography>
                                <Chip
                                  label={item.address_type || 'Residential'}
                                  size="small"
                                  sx={{
                                    height: 20,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    bgcolor: isHostel ? '#fee2e2' : '#f1f5f9',
                                    color: isHostel ? '#991b1b' : '#334155',
                                  }}
                                />
                              </Stack>
                              <Typography variant="body2" sx={{ color: '#374151', mt: 0.5 }}>
                                {item.address}
                              </Typography>
                              <Typography variant="body2" sx={{ color: '#6b7280' }}>
                                {item.city}, {item.country} - {item.postcode}
                              </Typography>
                              {isHostel && (
                                <Typography variant="caption" sx={{ color: '#dc2626', fontWeight: 700, display: 'block', mt: 0.5 }}>
                                  ⚠️ Restricted Location for Try & Buy
                                </Typography>
                              )}
                              <Stack direction="row" spacing={0.5} sx={{ mt: 1 }}>
                                <IconButton
                                  aria-label={`Edit address ${item.address || index + 1}`}
                                  size="small"
                                  onClick={(event) => handleStartEdit(event, item)}
                                  sx={{ border: '1px solid #dbe2ea' }}
                                >
                                  <EditRoundedIcon fontSize="small" />
                                </IconButton>
                                <IconButton
                                  aria-label={`Delete address ${item.address || index + 1}`}
                                  size="small"
                                  onClick={(event) => handleDeleteAddress(event, item)}
                                  sx={{ border: '1px solid #f5d0d0', color: '#b91c1c' }}
                                >
                                  <DeleteOutlineRoundedIcon fontSize="small" />
                                </IconButton>
                              </Stack>
                            </Box>
                          </Stack>
                          {selectedAddressIndex === index && <CheckCircleRoundedIcon sx={{ color: isHostel ? '#ef4444' : '#16a34a' }} />}
                        </Stack>
                      </Paper>
                    );
                  })}
                </Stack>
              )}

              <Divider sx={{ my: 3 }} />

              <Box component="form" noValidate onSubmit={handleSubmit}>
                <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 2 }}>
                  <Box>
                    <Typography component="h2" variant="h6" sx={{ fontWeight: 800, color: '#111827', mb: 0.5 }}>
                      {editingAddress ? 'Edit Address' : 'Add New Address'}
                    </Typography>
                    <Typography variant="body2" sx={{ color: '#6b7280' }}>
                      Enter delivery address details or use 1-Click Auto-Detect.
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} flexWrap="nowrap" sx={{ mt: { xs: 1, sm: 0 }, flexShrink: 0 }}>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={detectingLocation}
                      onClick={handleDetectLocation}
                      startIcon={detectingLocation ? <CircularProgress size={16} /> : <LocationOnOutlinedIcon />}
                      sx={{
                        color: '#0284c7',
                        borderColor: '#38bdf8',
                        borderRadius: 2,
                        fontWeight: 700,
                        textTransform: 'none',
                        whiteSpace: 'nowrap',
                        '&:hover': { borderColor: '#0284c7', bgcolor: 'rgba(2, 132, 199, 0.05)' }
                      }}
                    >
                      {detectingLocation ? 'Detecting...' : '📍 Auto-Detect'}
                    </Button>
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => setPickerOpen(true)}
                      sx={{
                        bgcolor: '#0f172a',
                        color: '#ffffff',
                        borderRadius: 2,
                        fontWeight: 700,
                        textTransform: 'none',
                        whiteSpace: 'nowrap',
                        '&:hover': { bgcolor: '#1e293b' }
                      }}
                    >
                      🗺️ Pin on Map
                    </Button>
                  </Stack>
                </Stack>
                {detectedCoords.latitude !== null && (
                  <Chip
                    size="small"
                    label={`📍 Confirmed delivery pin (${Number(detectedCoords.latitude).toFixed(4)}, ${Number(detectedCoords.longitude).toFixed(4)})`}
                    sx={{ mb: 2, bgcolor: '#f0fdf4', color: '#166534', fontWeight: 700, border: '1px solid #86efac' }}
                  />
                )}

                <Grid container spacing={2}>
                  <Grid item xs={12} sm={6}>
                    <TextField fullWidth label="First Name" value={fname} onChange={(e) => setFName(e.target.value)} error={!!formError.fname} helperText={formError.fname} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField fullWidth label="Last Name" value={lname} onChange={(e) => setLName(e.target.value)} error={!!formError.lname} helperText={formError.lname} />
                  </Grid>
                  <Grid item xs={12}>
                    <TextField fullWidth label="Mobile Number" value={mobileno} onChange={(e) => setMobileNo(e.target.value)} error={!!formError.mobileno} helperText={formError.mobileno} />
                  </Grid>
                  <Grid item xs={12}>
                    <Typography variant="body2" sx={{ fontWeight: 700, mb: 1, color: '#374151' }}>
                      Address Type (Location Safety Category)
                    </Typography>
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                      {['Residential', 'Gated Society', 'Hostel/Commercial'].map((type) => (
                        <Button
                          key={type}
                          size="small"
                          variant={addressType === type ? 'contained' : 'outlined'}
                          onClick={() => setAddressType(type)}
                          sx={{
                            fontWeight: 700,
                            borderRadius: 2,
                            textTransform: 'none',
                            bgcolor: addressType === type ? (type === 'Hostel/Commercial' ? '#dc2626' : '#111827') : undefined,
                          }}
                        >
                          {type}
                        </Button>
                      ))}
                    </Stack>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    {/* Automated PIN Code & Address fields */}
                    <TextField
                      fullWidth
                      label="PIN Code"
                      placeholder="e.g. 110001"
                      value={postcode}
                      onChange={(e) => handlePostcodeChange(e.target.value)}
                      error={!!formError.postcode || (pinLookup.checked && pinLookup.serviceable === false)}
                      helperText={
                        formError.postcode || (pinLookup.checked && !pinLookup.serviceable ? 'Doorstep trial not yet active here' : 'Enter 6-digit PIN for auto-fill & hub check')
                      }
                      InputProps={{
                        endAdornment: pinLookup.loading ? (
                          <InputAdornment position="end">
                            <CircularProgress size={20} sx={{ color: '#111827' }} />
                          </InputAdornment>
                        ) : pinLookup.checked && pinLookup.serviceable ? (
                          <InputAdornment position="end">
                            <CheckCircleRoundedIcon sx={{ color: '#16a34a' }} />
                          </InputAdornment>
                        ) : null,
                      }}
                    />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField
                      fullWidth
                      label="City / District"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      error={!!formError.city}
                      helperText={formError.city || (pinLookup.checked && pinLookup.district ? `Auto-detected: ${pinLookup.district}` : '')}
                    />
                  </Grid>

                  {/* Real-time Serviceability Status Banner */}
                  {pinLookup.checked && (
                    <Grid item xs={12}>
                      <Paper
                        elevation={0}
                        sx={{
                          p: 1.5,
                          borderRadius: 2,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 1.5,
                          bgcolor: pinLookup.serviceable ? '#f0fdf4' : '#fef2f2',
                          border: pinLookup.serviceable ? '1px solid #86efac' : '1px solid #fca5a5',
                        }}
                      >
                        {pinLookup.serviceable ? (
                          <CheckCircleRoundedIcon sx={{ color: '#16a34a', fontSize: 22 }} />
                        ) : (
                          <Typography sx={{ fontSize: 18 }}>⚠️</Typography>
                        )}
                        <Box>
                          <Typography variant="body2" sx={{ fontWeight: 700, color: pinLookup.serviceable ? '#166534' : '#991b1b' }}>
                            {pinLookup.message}
                          </Typography>
                          <Typography variant="caption" sx={{ color: pinLookup.serviceable ? '#15803d' : '#b91c1c' }}>
                            {pinLookup.serviceable ? 'Zero RTO Guarantee: Address verified with India Post network.' : 'Please enter an address inside active DoorDrape delivery hubs.'}
                          </Typography>
                        </Box>
                      </Paper>
                    </Grid>
                  )}

                  {/* Quick Area / Locality Suggestions */}
                  {pinLookup.areas && pinLookup.areas.length > 0 && (
                    <Grid item xs={12}>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: '#4b5563', display: 'block', mb: 0.5 }}>
                        Select Your Locality / Colony (Click to add):
                      </Typography>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.8 }}>
                        {pinLookup.areas.slice(0, 8).map((area) => (
                          <Chip
                            key={area}
                            label={area}
                            size="small"
                            onClick={() => handleSelectArea(area)}
                            sx={{
                              bgcolor: '#f1f5f9',
                              color: '#1e293b',
                              fontWeight: 600,
                              fontSize: 12,
                              cursor: 'pointer',
                              '&:hover': { bgcolor: '#e2e8f0' }
                            }}
                          />
                        ))}
                      </Box>
                    </Grid>
                  )}

                  <Grid item xs={12}>
                    <TextField
                      fullWidth
                      label="Flat, Floor, House No., Building & Street"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      error={!!formError.address}
                      helperText={formError.address}
                      multiline
                      minRows={2}
                    />
                  </Grid>
                  <Grid item xs={12}>
                    <TextField fullWidth label="Country" value={country} onChange={(e) => setCountry(e.target.value)} error={!!formError.country} helperText={formError.country} />
                  </Grid>
                </Grid>

                <Button type="submit" fullWidth variant="outlined" sx={{ mt: 3, borderColor: '#111827', color: '#111827', py: 1.4, fontWeight: 700 }}>
                  {editingAddress ? 'Update Address' : 'Save New Address'}
                </Button>
                {editingAddress && (
                  <Button
                    type="button"
                    fullWidth
                    variant="text"
                    sx={{ mt: 1, py: 1.2, fontWeight: 700 }}
                    onClick={() => {
                      setEditingAddress(null);
      setPinLookup({ loading: false, checked: false, serviceable: null, message: '', areas: [], zoneName: '' });
                      setAddress('');
                      setCity('');
                      setPostCode('');
                      setCountry('India');
                      setAddressType('Residential');
                    }}
                  >
                    Cancel Edit
                  </Button>
                )}
              </Box>
            </Paper>
          </Grid>

          <Grid item xs={12} md={5}>
            <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: '1px solid #e5e7eb', bgcolor: '#ffffff', position: { md: 'sticky' }, top: 24 }}>
              <Typography component="h2" variant="h6" sx={{ fontWeight: 800, color: '#111827', mb: 1 }}>
                Select Delivery Mode
              </Typography>

              <Stack spacing={1.5} sx={{ mb: 3 }}>
                <Paper
                  elevation={0}
                  role="radio"
                  tabIndex={0}
                  aria-checked={deliveryMode === 'standard'}
                  onClick={() => setDeliveryMode('standard')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setDeliveryMode('standard');
                    }
                  }}
                  sx={{
                    p: 2,
                    borderRadius: 3,
                    border: deliveryMode === 'standard' ? '2px solid #111827' : '1px solid #e5e7eb',
                    bgcolor: deliveryMode === 'standard' ? '#f8fafc' : '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Box>
                      <Typography variant="body1" sx={{ fontWeight: 800, color: '#111827' }}>
                        🚚 Standard Try & Buy
                      </Typography>
                      <Typography variant="caption" sx={{ color: '#475569' }}>
                        Scheduled Day Delivery • ₹0 Upfront ({isFirstOrder ? 'FREE 1st Order' : '₹49 fee only if 0 items kept'})
                      </Typography>
                    </Box>
                    <Chip label={isFirstOrder ? 'FREE' : '₹49'} color="primary" size="small" sx={{ fontWeight: 800 }} />
                  </Stack>

                  {deliveryMode === 'standard' && (
                    <Box sx={{ mt: 1.5 }}>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: '#374151' }}>
                        Scheduled Delivery Day:
                      </Typography>
                      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                        {[0, 1, 2].map((offset) => {
                          const d = new Date();
                          d.setDate(d.getDate() + offset);
                          const iso = indiaDate(d);
                          const label = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : 'Next Day';
                          const dayHasSlot = deliverySlots.some(slot => slotAvailable(iso, slot, clock));
                          return (
                            <Button
                              key={iso}
                              size="small"
                              disabled={!dayHasSlot}
                              variant={deliveryDate === iso ? 'contained' : 'outlined'}
                              onClick={(e) => { e.stopPropagation(); setDeliveryDate(iso); }}
                              sx={{ fontSize: 12, minHeight: 40, fontWeight: 700, px: 2, py: 0.5, bgcolor: deliveryDate === iso ? '#111827' : undefined }}
                            >
                              {label}
                            </Button>
                          );
                        })}
                      </Stack>
                      {!resolvedDeliverySlot && (
                        <Typography variant="caption" role="status" sx={{ color: '#b91c1c', display: 'block', mt: 0.75, fontWeight: 600 }}>
                          Today’s delivery window has ended. Please select Tomorrow or Next Day.
                        </Typography>
                      )}
                    </Box>
                  )}
                </Paper>

                <Paper
                  elevation={0}
                  role="radio"
                  tabIndex={0}
                  aria-checked={deliveryMode === 'emergency_sos'}
                  onClick={() => setDeliveryMode('emergency_sos')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setDeliveryMode('emergency_sos');
                    }
                  }}
                  sx={{
                    p: 2,
                    borderRadius: 3,
                    border: deliveryMode === 'emergency_sos' ? '2px solid #dc2626' : '1px solid #e5e7eb',
                    bgcolor: deliveryMode === 'emergency_sos' ? '#fef2f2' : '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  <Stack direction="row" justifyContent="space-between" alignItems="center">
                    <Box>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography variant="body1" sx={{ fontWeight: 800, color: '#dc2626' }}>
                          ⚡ Emergency SOS (Instant Fit)
                        </Typography>
                        <Chip label="90-120 Min" size="small" color="error" sx={{ height: 20, fontSize: 10, fontWeight: 800 }} />
                      </Stack>
                      <Typography variant="caption" sx={{ color: '#991b1b' }}>
                        Point-to-Point Priority Fleet • ₹0 Upfront • ₹99 delivery fee if 0 items kept
                      </Typography>
                    </Box>
                    <Chip label="₹99" color="error" size="small" sx={{ fontWeight: 800 }} />
                  </Stack>
                </Paper>
              </Stack>

              <Divider sx={{ my: 2 }} />

              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography component="h2" variant="h6" sx={{ fontWeight: 800, color: '#111827' }}>
                  Order Summary
                </Typography>
                <Chip
                  label={deliveryMode === 'emergency_sos' ? 'SOS Mode: ₹99' : (isFirstOrder ? 'First Order: Free' : 'Standard: ₹49')}
                  size="small"
                  sx={{ bgcolor: deliveryMode === 'emergency_sos' ? '#fee2e2' : '#ecfdf5', color: deliveryMode === 'emergency_sos' ? '#991b1b' : '#047857', fontWeight: 700 }}
                />
              </Stack>

              <Stack spacing={1.2} sx={{ mb: 2 }}>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2" sx={{ color: '#475569' }}>Try Items</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>{totalTryItemsCount}</Typography>
                </Stack>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2" sx={{ color: '#475569' }}>Reference Value</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>₹{computedReferenceValue}</Typography>
                </Stack>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2" sx={{ color: '#475569' }}>Upfront Payment</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 800, color: '#047857' }}>₹0 (No Prepaid Charges)</Typography>
                </Stack>
                <Stack direction="row" justifyContent="space-between">
                  <Typography variant="body2" sx={{ color: '#475569' }}>Delivery Fee (if 0 items kept)</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, color: '#b45309' }}>₹{currentTryFee} (Waived if you keep ≥1 item)</Typography>
                </Stack>
              </Stack>

              <Box sx={{ mt: 2, mb: 2 }}>
                <Paper elevation={0} sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f0fdf4', border: '1px solid #bbf7d0' }}>
                  <Typography variant="body2" sx={{ fontWeight: 800, color: '#166534' }}>
                    Pay After Trial (Cash or UPI QR at Doorstep)
                  </Typography>
                  <Typography variant="caption" sx={{ color: '#166534' }}>
                    No prepaid charges needed. Try at home first, then pay for kept items via Cash or UPI QR.
                  </Typography>
                </Paper>
              </Box>

              <Paper elevation={0} sx={{ p: 2, borderRadius: 3, bgcolor: '#f8fafc', border: '1px solid #e2e8f0', mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 700, color: '#111827', mb: 0.75 }}>
                  Selected Delivery Address
                </Typography>
                {selectedAddress ? (
                  <>
                    <Typography variant="body2" sx={{ color: '#374151' }}>{selectedAddress.address}</Typography>
                    <Typography variant="body2" sx={{ color: '#6b7280' }}>{selectedAddress.city}, {selectedAddress.country} - {selectedAddress.postcode}</Typography>
                    <Chip label={selectedAddress.address_type || 'Residential'} size="small" sx={{ mt: 0.5, height: 20, fontSize: 10 }} />
                  </>
                ) : (
                  <Typography variant="body2" sx={{ color: '#6b7280' }}>
                    Please select a saved address or add a new one.
                  </Typography>
                )}
              </Paper>

              {checkoutError && (
                <Alert
                  ref={checkoutErrorRef}
                  severity="error"
                  role="alert"
                  onClose={() => setCheckoutError('')}
                  sx={{ mb: 2, fontWeight: 600, borderRadius: 2 }}
                >
                  {checkoutError}
                </Alert>
              )}

              <Button
                type="button"
                fullWidth
                variant="contained"
                color={deliveryMode === 'emergency_sos' ? 'error' : 'success'}
                sx={{ py: 1.5, fontWeight: 800, fontSize: 15 }}
                onClick={handlePlaceOrder}
                disabled={submitting || !billingItems.length}
              >
                Book Home Trial (Pay After Trial)
              </Button>
            </Paper>
          </Grid>
        </Grid>
      <Dialog open={Boolean(confirmDeleteAddress)} onClose={() => setConfirmDeleteAddress(null)}>
        <DialogTitle>Remove saved address?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirmDeleteAddress?.address ? `Delete "${confirmDeleteAddress.address}" from your saved addresses?` : 'Delete this saved address?'}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDeleteAddress(null)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={confirmDeleteSavedAddress}>Delete</Button>
        </DialogActions>
      </Dialog>
      <LocationPickerModal
        open={pickerOpen}
        onClose={() => { setPickerOpen(false); setLocationCandidate(null); }}
        initialLat={locationCandidate?.latitude ?? detectedCoords.latitude}
        initialLng={locationCandidate?.longitude ?? detectedCoords.longitude}
        initialCity={city}
        accuracy={locationCandidate?.accuracy}
        onConfirmLocation={(loc) => {
          if (loc.city) setCity(loc.city);
          if (loc.postcode) handlePostcodeChange(loc.postcode);
          if (loc.street) {
            setAddress((prev) => (prev ? `${prev}, ${loc.street}` : loc.street));
          }
          setDetectedCoords({ latitude: loc.latitude, longitude: loc.longitude });
          notify('Delivery pin confirmed. Please add your house/flat number and landmark.', 'success');
        }}
      />
      </Container>
    </ThemeProvider>
  );
}
