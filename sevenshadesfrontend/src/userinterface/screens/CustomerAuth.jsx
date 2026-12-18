import { drapeyFeedback } from '../../services/drapeyFeedback';
import BrandLogo from '../../userinterface/components/BrandLogo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { Alert, Box, Button, IconButton, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import ArrowBack from '@mui/icons-material/ArrowBack';
import WhatsApp from '@mui/icons-material/WhatsApp';
import Swal from 'sweetalert2';
import { postData, clearCachedAccounts, clearCsrfToken, prepareSession, warmBackend, warmWhatsApp } from '../../services/FetchDjangoApiServices';
import { markVerifiedSession } from '../../services/RequireSession';
import { validateFields } from '../../services/validation';
import { trackAuthEvent } from '../../services/analytics';
import DoordrapeLoader from '../../userinterface/components/DoordrapeLoader';
import './CustomerAuth.css';

function normalizeIndianMobile(rawValue) {
  let digits = String(rawValue || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  } else if (digits.length >= 12 && digits.startsWith('91')) {
    digits = digits.slice(-10);
  } else if (digits.length > 10) {
    digits = digits.slice(-10);
  }
  return digits;
}

async function postAuthWithCsrfRecovery(endpoint, payload) {
  let res = await postData(endpoint, payload);
  const msg = String(res?.message || '').toLowerCase();
  if (res?.httpStatus === 403 && (msg.includes('security token') || msg.includes('csrf'))) {
    clearCsrfToken?.();
    await prepareSession?.().catch(() => {});
    res = await postData(endpoint, payload);
  }
  return res;
}

function getCustomerFriendlyMessage(rawMessage, fallback = 'Something went wrong. Please try again.') {
  if (!rawMessage || typeof rawMessage !== 'string') return fallback;
  const msg = rawMessage.trim();
  const lower = msg.toLowerCase();

  if (lower.includes('invalid credentials') || (lower.includes('fail') && lower.includes('login'))) {
    return 'Incorrect mobile number or password. Please verify your details, or use "Forgot password?" to reset.';
  }
  if (lower.includes('no account found') || lower.includes('does not exist') || lower.includes('unregistered')) {
    return 'No account was found with this mobile number. Please check the number or create an account.';
  }
  if (lower.includes('already exists') || lower.includes('already registered')) {
    return 'An account already exists with this mobile number. Please sign in instead.';
  }
  if (lower.includes('email already exists') || (lower.includes('email') && lower.includes('exists'))) {
    return 'An account with this email address already exists. Please use a different email or sign in.';
  }
  if (lower.includes('too many') || lower.includes('rate limit') || lower.includes('attempts')) {
    return 'Too many attempts for your security. Please wait a few minutes before trying again.';
  }
  if (lower.includes('invalid or expired') || lower.includes('otp expired') || (lower.includes('otp') && lower.includes('expired'))) {
    return 'The verification code has expired or is invalid. Please request a new code.';
  }
  if (lower.includes('security token') || lower.includes('csrf')) {
    return 'Your session security token refreshed. Please tap the button once more to continue.';
  }
  if (lower.includes('not registered on whatsapp') || lower.includes('bad-request') || lower.includes('bad request')) {
    return 'Unable to send WhatsApp verification to this number. Please check that it is active on WhatsApp and try again.';
  }
  if (lower.includes('whatsapp') && (lower.includes('unreachable') || lower.includes('offline') || lower.includes('service') || lower.includes('unavailable'))) {
    return 'Our WhatsApp verification service is momentarily busy. Please try again in a few moments.';
  }
  if (lower.includes('network') || lower.includes('failed to fetch') || lower.includes('connection')) {
    return 'Unable to reach the server. Please check your internet connection and try again.';
  }
  if (lower.includes('passwords do not match')) {
    return 'Passwords do not match. Please ensure both passwords are identical.';
  }
  return msg;
}

export default function CustomerAuth({ kind = 'login' }) {
  const navigate = useNavigate(), location = useLocation(), dispatch = useDispatch();
  const signup = kind === 'signup', reset = kind === 'reset';

  // WhatsApp OTP is only used for signup and reset; sign-in is strictly password-based
  const isWhatsApp = signup || reset;
  const method = isWhatsApp ? 'whatsapp' : 'password';

  const [form, setForm] = useState(() => ({
    mobileno: normalizeIndianMobile(location.state?.prefilledMobile || ''),
    fname: '',
    lname: '',
    emailid: '',
    password: '',
    confirm_password: '',
    otp: ''
  }));
  const [loginStep, setLoginStep] = useState('phone');
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState('');
  const [severity, setSeverity] = useState('error');
  const [challenge, setChallenge] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [now, setNow] = useState(Date.now());
  const pending = useRef(false);

  useEffect(() => {
    prepareSession?.()?.catch(() => {});
    warmBackend?.();
    if (isWhatsApp || kind === 'login') warmWhatsApp?.();
  }, [isWhatsApp, kind]);

  useEffect(() => {
    const prefilled = normalizeIndianMobile(location.state?.prefilledMobile || '');
    if (prefilled && !form.mobileno) {
      setForm(old => ({ ...old, mobileno: prefilled }));
    }
  }, [location.state?.prefilledMobile, form.mobileno]);

  // Performance optimization: only tick interval when an active challenge exists
  useEffect(() => {
    if (!challenge) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [challenge]);

  const cooldown = challenge ? Math.max(0, Math.ceil(((challenge.resendAt || 0) - now) / 1000)) : 0;
  const expired = challenge ? now >= challenge.expiresAt : false;

  useEffect(() => {
    const first = Object.values(errors).find(Boolean);
    if (first) drapeyFeedback(String(first), 'error');
  }, [errors]);

  useEffect(() => {
    if (message && severity === 'success') {
      drapeyFeedback('Your verification code was sent. Check WhatsApp and enter it here.', 'success');
    }
  }, [message, severity]);

  const change = useCallback(field => event => {
    const raw = event.target.value;
    const val = field === 'mobileno' ? normalizeIndianMobile(raw) : raw;
    setForm(old => ({ ...old, [field]: val }));
    setErrors(old => ({ ...old, [field]: '' }));
    setMessage('');
  }, []);

  const setResult = useCallback(result => {
    setSeverity('error');
    const userFriendly = getCustomerFriendlyMessage(result?.message, 'Please check your details and try again.');
    setMessage(userFriendly);
    setErrors(Object.fromEntries(Object.entries(result?.errors || {}).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join(' ') : value
    ])));
  }, []);

  const field = (name, label, options = {}) => {
    const isRequired = options.required !== undefined ? options.required : true;
    return (
      <TextField
        fullWidth
        required={isRequired}
        name={name}
        label={label}
        InputLabelProps={{ shrink: true, ...(options.InputLabelProps || {}) }}
        value={form[name]}
        onChange={change(name)}
        error={!!errors[name]}
        helperText={errors[name] || options.helperText}
        disabled={busy || (name === 'mobileno' && (!!challenge || (!isWhatsApp && loginStep === 'password')))}
        {...options}
      />
    );
  };

  const passwordField = (name, label, options = {}) => field(name, label, {
    type: showPassword ? 'text' : 'password',
    autoComplete: kind === 'login' ? 'current-password' : 'new-password',
    inputProps: { maxLength: 128 },
    InputLabelProps: { shrink: true },
    InputProps: {
      endAdornment: (
        <InputAdornment position="end">
          <IconButton
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            onClick={() => setShowPassword(value => !value)}
            edge="end"
            size="small"
          >
            {showPassword ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
          </IconButton>
        </InputAdornment>
      )
    },
    ...options
  });

  const run = async callback => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      await callback();
    } finally {
      setBusy(false);
      pending.current = false;
    }
  };

  // WhatsApp OTP Request (Sign-up and Forgot Password only)
  const requestWhatsAppOtp = () => run(async () => {
    const rawNumber = normalizeIndianMobile(form.mobileno);
    if (!/^[6-9]\d{9}$/.test(rawNumber)) {
      setErrors({ mobileno: 'Please enter a valid 10-digit mobile number.' });
      return;
    }

    if (signup) {
      const errs = {};
      if (!form.fname.trim()) errs.fname = 'First name is required.';
      if (form.emailid && form.emailid.trim() && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.emailid.trim()) || form.emailid.trim().length > 70)) {
        errs.emailid = 'Please enter a valid email address.';
      }
      if (!form.password) {
        errs.password = 'Password is required.';
      } else if (form.password.length < 8 || form.password.length > 128 || /^[0-9]+$/.test(form.password)) {
        errs.password = 'Use 8–128 characters and avoid a numeric-only password.';
      }
      if (form.password !== form.confirm_password) {
        errs.confirm_password = 'Passwords do not match.';
      }
      if (Object.keys(errs).length) {
        setErrors(errs);
        return;
      }
    }

    try {
      const purpose = signup ? 'signup' : 'reset';
      const res = await postAuthWithCsrfRecovery('auth/send-whatsapp-otp', { phone: rawNumber, purpose });
      if (!res || (!res.status && !res.success)) {
        setResult(res || { message: 'Failed to send WhatsApp verification code.' });
        return;
      }
      const timestamp = Date.now();
      const cooldownSec = res.cooldown || 60;
      const expiresSec = res.expiresIn || 300;
      setChallenge({
        id: 'whatsapp-auth',
        resendAt: timestamp + (cooldownSec * 1000),
        expiresAt: timestamp + (expiresSec * 1000),
        phone: rawNumber
      });
      setForm(old => ({ ...old, otp: '' }));
      setErrors({});
      setSeverity('success');
      setMessage(res.message || `Verification code sent to WhatsApp (+91 ${rawNumber}). Valid for 5 minutes.`);
    } catch (err) {
      console.error('WhatsApp OTP send error:', err);
      setSeverity('error');
      setMessage(getCustomerFriendlyMessage(err?.message, 'Verification service temporarily unavailable. Please try again in a few moments.'));
    }
  });

  // WhatsApp OTP Verification (Sign-up and Forgot Password only)
  const verifyWhatsAppOtp = () => run(async () => {
    const rawNumber = normalizeIndianMobile(form.mobileno);
    const rawOtp = form.otp.trim();
    if (!/^[0-9]{6}$/.test(rawOtp)) {
      setErrors({ otp: 'Please enter 6-digit WhatsApp OTP.' });
      return;
    }

    if (reset) {
      const errs = {};
      if (!form.password) {
        errs.password = 'New password is required.';
      } else if (form.password.length < 8 || form.password.length > 128 || /^[0-9]+$/.test(form.password)) {
        errs.password = 'Use 8–128 characters and avoid a numeric-only password.';
      }
      if (form.password !== form.confirm_password) {
        errs.confirm_password = 'Passwords do not match.';
      }
      if (Object.keys(errs).length) {
        setErrors(errs);
        return;
      }
    }

    try {
      const purpose = signup ? 'signup' : 'reset';
      const payload = {
        phone: rawNumber,
        otp: rawOtp,
        purpose,
        ...(signup ? {
          fname: form.fname.trim(),
          ...(form.lname.trim() ? { lname: form.lname.trim() } : {}),
          emailid: form.emailid.trim() || undefined,
          password: form.password,
          confirm_password: form.confirm_password
        } : {}),
        ...(reset ? {
          password: form.password,
          confirm_password: form.confirm_password
        } : {})
      };

      const res = await postAuthWithCsrfRecovery('auth/verify-whatsapp-otp', payload);
      if (!res || (!res.status && !res.success)) {
        setResult(res || { message: 'Verification failed. Please check the code and try again.' });
        return;
      }

      drapeyFeedback('You’re signed in! Let’s find your next favourite outfit.', 'success');
      clearCachedAccounts();
      if (res.token) {
        localStorage.setItem('sevenshades_token', res.token);
      }
      const user = res.user || (res.data && res.data[0]);
      if (user) {
        markVerifiedSession('customer', user);
        dispatch({ type: 'ADD_USER', payLoad: [user.mobileno, user] });
        trackAuthEvent(signup ? 'signup_success' : 'login_success', user.mobileno);
      }

      const destination = location.state?.redirectTo;
      navigate(
        typeof destination === 'string' && destination.startsWith('/') && !destination.startsWith('//')
          ? destination
          : '/home',
        { replace: true, state: location.state?.checkoutState }
      );
    } catch (err) {
      console.error('WhatsApp OTP verify error:', err);
      setSeverity('error');
      setMessage(getCustomerFriendlyMessage(err?.message, 'Verification failed. Please try again.'));
    }
  });

  // Step 1 of Unified Sign-In: check whether the entered mobile number already has an account
  const checkMobileAndContinue = () => run(async () => {
    const cleanMobile = normalizeIndianMobile(form.mobileno);
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      setErrors({ mobileno: 'Please enter a valid 10-digit Indian mobile number starting with 6–9.' });
      return;
    }

    const res = await postAuthWithCsrfRecovery('auth/check-mobile', { mobileno: cleanMobile });
    if (!res || !res.status) {
      setResult(res || { message: 'Unable to check mobile number right now. Please try again.' });
      return;
    }

    setErrors({});
    setMessage('');
    if (res.exists) {
      setForm(old => ({ ...old, mobileno: cleanMobile, password: '' }));
      setLoginStep('password');
      return;
    }

    navigate('/signupdisplay', {
      state: {
        ...(location.state || {}),
        prefilledMobile: cleanMobile,
        fromSignInCheck: true
      }
    });
  });

  // Main Submit Handler
  const submit = event => {
    event.preventDefault();

    if (isWhatsApp) {
      if (!challenge) {
        requestWhatsAppOtp();
      } else {
        verifyWhatsAppOtp();
      }
      return;
    }

    if (loginStep === 'phone') {
      checkMobileAndContinue();
      return;
    }

    // Direct password login flow for Sign-in
    run(async () => {
      const cleanMobile = normalizeIndianMobile(form.mobileno);
      const body = { mobileno: cleanMobile, password: form.password };
      const check = validateFields('check_costumer_login', body);
      if (Object.keys(check).length) {
        setErrors(check);
        return;
      }

      const result = await postAuthWithCsrfRecovery('check_costumer_login', body);
      if (!result || !result.status) {
        const friendly = getCustomerFriendlyMessage(result?.message, 'Incorrect mobile number or password. Please verify your details.');
        setSeverity('error');
        setMessage(friendly);
        if (result?.errors) {
          setErrors(Object.fromEntries(Object.entries(result.errors).map(([k, v]) => [k, Array.isArray(v) ? v.join(' ') : v])));
        }
        return;
      }

      const user = result.data[0];
      Swal.fire({
        icon: 'success',
        title: 'Welcome back!',
        text: `Glad to see you again, ${user?.fname || 'Customer'}!`,
        timer: 1400,
        showConfirmButton: false,
        timerProgressBar: true
      });

      drapeyFeedback('You’re signed in! Let’s find your next favourite outfit.', 'success');
      clearCachedAccounts();
      if (result.token) {
        localStorage.setItem('sevenshades_token', result.token);
      }
      markVerifiedSession('customer', user);
      dispatch({ type: 'ADD_USER', payLoad: [user.mobileno, user] });
      trackAuthEvent('login_success', user.mobileno);

      const destination = location.state?.redirectTo;
      navigate(
        typeof destination === 'string' && destination.startsWith('/') && !destination.startsWith('//')
          ? destination
          : '/home',
        { replace: true, state: location.state?.checkoutState }
      );
    });
  };

  return (
    <main className="customer-auth">
      <aside className="auth-story">
        <Link to="/home" className="auth-wordmark">
          <BrandLogo light size={36} /><span>TRY IT. LOVE IT. KEEP IT.</span>
        </Link>
        <div>
          <p className="auth-eyebrow">YOUR STYLE. YOUR SPACE.</p>
          <h1>Find your fit.<br /><em>At home.</em></h1>
          <p>Try your favourites at your doorstep.<br />Keep only what feels right.</p>
          <div className="auth-steps">
            <span>01 / Choose</span>
            <span>02 / Try</span>
            <span>03 / Keep</span>
          </div>
        </div>
        <p className="auth-footnote">A little more choice. A lot more you.</p>
      </aside>

      <section className="auth-form-side">
        <Box className="auth-card" sx={{ position: 'relative', overflow: 'hidden' }}>
          {busy && (
            <DoordrapeLoader
              overlay
              variant="session"
              text={
                challenge
                  ? 'Verifying WhatsApp code…'
                  : isWhatsApp && !challenge
                  ? 'Sending WhatsApp verification code…'
                  : loginStep === 'phone'
                  ? 'Checking your number…'
                  : 'Signing into your account…'
              }
              role="status"
            />
          )}

          <Button component={Link} to="/home" startIcon={<ArrowBack />} sx={{ color: '#64748b', alignSelf: 'flex-start', mb: 3, textTransform: 'none', fontWeight: 600 }}>
            Back to shopping
          </Button>

          <Typography variant="overline" sx={{ display: 'block', color: '#059669', letterSpacing: 2, fontWeight: 700 }}>
            YOUR DOORDRAPE ACCOUNT
          </Typography>
          <Typography component="h1" variant="h4" sx={{ fontWeight: 800, mt: 1, color: '#0f172a' }}>
            {signup
              ? 'Make yourself at home.'
              : reset
              ? 'A fresh start.'
              : loginStep === 'password'
              ? 'Welcome back.'
              : 'Sign in or get started.'}
          </Typography>
          <Typography sx={{ color: '#64748b', mt: 1, mb: 3, fontSize: '15px' }}>
            {signup
              ? 'Create your account with instant WhatsApp verification.'
              : reset
              ? 'Verify your WhatsApp to set a new password.'
              : loginStep === 'password'
              ? `Enter your password for +91 ${form.mobileno} to sign in.`
              : 'Enter your mobile number to continue.'}
          </Typography>

          <Stack component="form" noValidate onSubmit={submit} spacing={2.5}>
            {location.state?.authMessage && kind === 'login' && (
              <Alert severity="success" sx={{ borderRadius: 2 }}>{location.state.authMessage}</Alert>
            )}
            {signup && location.state?.fromSignInCheck && form.mobileno && !message && (
              <Alert severity="info" sx={{ borderRadius: 2 }}>
                New to DoorDrape! Finish creating your account for +91 {form.mobileno}.
              </Alert>
            )}
            {message && (
              <Alert
                severity={severity}
                role="status"
                sx={{ borderRadius: 2, '& .MuiAlert-message': { fontSize: '14px', lineHeight: 1.5 } }}
              >
                {message}
              </Alert>
            )}

            {signup && (
              <div className="auth-name-row">
                {field('fname', 'First name', {
                  placeholder: 'e.g. Rahul',
                  autoComplete: 'given-name',
                  autoFocus: Boolean(location.state?.fromSignInCheck),
                  inputProps: { maxLength: 70 }
                })}
                {field('lname', 'Last name (Optional)', {
                  required: false,
                  placeholder: 'e.g. Sharma',
                  autoComplete: 'family-name',
                  inputProps: { maxLength: 70 }
                })}
              </div>
            )}

            <Box>
              {field('mobileno', 'Mobile number', {
                type: 'tel',
                placeholder: '10-digit mobile number',
                autoComplete: 'tel-national',
                autoFocus: !signup && !reset && loginStep === 'phone',
                inputProps: { inputMode: 'numeric', maxLength: 15 },
                InputProps: { startAdornment: <InputAdornment position="start">+91</InputAdornment> }
              })}
              {!isWhatsApp && loginStep === 'password' && (
                <Box sx={{ mt: 0.75, textAlign: 'right' }}>
                  <Button
                    type="button"
                    size="small"
                    disabled={busy}
                    onClick={() => {
                      setLoginStep('phone');
                      setForm(old => ({ ...old, password: '' }));
                      setErrors({});
                      setMessage('');
                    }}
                    sx={{ textTransform: 'none', fontWeight: 600, color: '#047857', p: 0, minWidth: 0 }}
                  >
                    Change mobile number
                  </Button>
                </Box>
              )}
            </Box>

            {signup && field('emailid', 'Email address (Optional)', {
              required: false,
              type: 'email',
              placeholder: 'name@example.com',
              autoComplete: 'email',
              inputProps: { maxLength: 70 }
            })}

            {(signup || (reset && !!challenge) || (!isWhatsApp && loginStep === 'password')) && (
              passwordField('password', reset ? 'New password' : 'Password', {
                placeholder: 'At least 8 characters',
                autoFocus: !isWhatsApp && loginStep === 'password'
              })
            )}

            {(signup || (reset && !!challenge)) && (
              <>
                <Typography variant="caption" sx={{ color: '#475569', mt: -1, display: 'block' }}>
                  Use 8–128 characters. Avoid common or numeric-only passwords.
                </Typography>
                {passwordField('confirm_password', 'Confirm password', {
                  placeholder: 'Re-enter your password'
                })}
              </>
            )}

            {challenge && (
              <Box sx={{ mt: 1, p: 2, bgcolor: '#f0fdf4', borderRadius: 2.5, border: '1px solid #bbf7d0' }}>
                <Typography variant="subtitle2" sx={{ fontWeight: 700, color: '#166534', mb: 1.5 }}>
                  Enter WhatsApp Verification Code
                </Typography>
                {field('otp', '6-digit WhatsApp OTP', {
                  placeholder: 'e.g. 123456',
                  autoComplete: 'one-time-code',
                  inputProps: { inputMode: 'numeric', maxLength: 6 }
                })}
                <Typography variant="caption" sx={{ display: 'block', mt: 1, color: expired ? '#dc2626' : '#166534', fontWeight: 600 }}>
                  {expired
                    ? 'OTP expired. Please request a new code.'
                    : `Code valid for ${Math.max(0, Math.ceil((challenge.expiresAt - now) / 1000))}s.`}
                </Typography>
                <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.5 }}>
                  <Button
                    size="small"
                    disabled={busy || cooldown > 0}
                    onClick={requestWhatsAppOtp}
                    sx={{ textTransform: 'none', fontWeight: 700, color: '#166534' }}
                  >
                    {cooldown ? `Resend in ${cooldown}s` : 'Resend WhatsApp OTP'}
                  </Button>
                  <Button
                    size="small"
                    disabled={busy}
                    onClick={() => {
                      setChallenge(null);
                      setForm(old => ({ ...old, otp: '' }));
                    }}
                    sx={{ textTransform: 'none', color: '#64748b' }}
                  >
                    Change mobile
                  </Button>
                </Stack>
              </Box>
            )}

            {isWhatsApp && !challenge && (
              <Typography variant="caption" sx={{ color: '#047857', display: 'block', textAlign: 'center', fontWeight: 600 }}>
                ⚡ Instant verification via WhatsApp • ₹0 cost • No waiting for SMS
              </Typography>
            )}

            <Button
              type="submit"
              variant="contained"
              size="large"
              disabled={busy || (expired && !!challenge)}
              startIcon={isWhatsApp && !challenge ? <WhatsApp /> : null}
              sx={{
                bgcolor: isWhatsApp ? '#047857' : '#064e3b',
                color: '#ffffff',
                borderRadius: 2.5,
                py: 1.5,
                fontSize: '15px',
                fontWeight: 700,
                textTransform: 'none',
                boxShadow: isWhatsApp
                  ? '0 4px 14px rgba(4, 120, 87, 0.3)'
                  : '0 4px 14px rgba(6, 78, 59, 0.3)',
                '&:hover': { bgcolor: isWhatsApp ? '#065f46' : '#043629' }
              }}
            >
              {busy
                ? 'Please wait…'
                : isWhatsApp && !challenge
                ? 'Get OTP on WhatsApp'
                : signup
                ? 'Verify & create account'
                : reset
                ? 'Verify & reset password'
                : loginStep === 'phone'
                ? 'Continue'
                : 'Sign in'}
            </Button>
          </Stack>

          {!signup && !reset && loginStep === 'password' && (
            <Box sx={{ mt: 2, textAlign: 'right' }}>
              <Link
                className="auth-forgot"
                to="/forgotpassword"
                state={{ ...(location.state || {}), prefilledMobile: form.mobileno }}
              >
                Forgot password?
              </Link>
            </Box>
          )}

          <Typography sx={{ mt: 3, textAlign: 'center', color: '#64748b', fontSize: '14px' }}>
            {signup || reset ? 'Already have an account? ' : 'New to Doordrape? '}
            <Link
              className="auth-link"
              to={signup || reset ? '/signindisplay' : '/signupdisplay'}
              state={{ ...(location.state || {}), prefilledMobile: form.mobileno }}
            >
              {signup || reset ? 'Sign in' : 'Create an account'}
            </Link>
          </Typography>
        </Box>
      </section>
    </main>
  );
}
