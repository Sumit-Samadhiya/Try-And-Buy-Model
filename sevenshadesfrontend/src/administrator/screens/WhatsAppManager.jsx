import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  LinearProgress,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import QrCode2RoundedIcon from '@mui/icons-material/QrCode2Rounded';
import PowerSettingsNewRoundedIcon from '@mui/icons-material/PowerSettingsNewRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import LinkOffRoundedIcon from '@mui/icons-material/LinkOffRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import { Stats } from './AdminReports';
import { getData, postData } from '../../services/FetchDjangoApiServices';

function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export default function WhatsAppManager() {
  const [statusData, setStatusData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState('');
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testPurpose, setTestPurpose] = useState('signup');
  const [testResult, setTestResult] = useState(null);

  const loadStatus = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setBusy(true);
    const res = await getData('auth/whatsapp-status');
    if (!silent) setBusy(false);
    if (res && typeof res === 'object') {
      if (res.status || res.otp_stats) {
        setStatusData(res);
      }
      if (res.status) {
        setError('');
      } else {
        setError(res.message || 'WhatsApp server is asleep or unreachable. Click "Wake Up Server" to start it.');
      }
    } else {
      setError('Unable to reach backend for WhatsApp status.');
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  // Auto-poll every 5s when online but waiting for QR scan so linked state updates live
  useEffect(() => {
    if (!statusData?.service_online || statusData?.is_connected) return undefined;
    const timer = setInterval(() => {
      loadStatus({ silent: true });
    }, 5000);
    return () => clearInterval(timer);
  }, [statusData?.service_online, statusData?.is_connected, loadStatus]);

  const handleWake = async () => {
    setActionBusy('wake');
    setBanner('');
    setError('');
    const res = await postData('auth/whatsapp-wake', {});
    setActionBusy('');
    if (res && typeof res === 'object' && (res.status || res.otp_stats)) {
      setStatusData(res);
    }
    if (res?.status) {
      setBanner(res.message || `WhatsApp server awake (${res.wake_ms || 0} ms).`);
    } else {
      setError(res?.message || 'WhatsApp server is still booting. Wait 10 seconds and click Refresh.');
    }
  };

  const handleReconnect = async (resetSession) => {
    setResetDialogOpen(false);
    setActionBusy(resetSession ? 'reset' : 'reconnect');
    setBanner('');
    setError('');
    const res = await postData('auth/whatsapp-reconnect', { reset_session: resetSession });
    setActionBusy('');
    if (res && typeof res === 'object' && (res.status || res.otp_stats)) {
      setStatusData(res);
    }
    if (res?.status) {
      setBanner(res.message || (resetSession ? 'New QR code ready. Scan from WhatsApp Linked Devices.' : 'Socket reconnected.'));
    } else {
      setError(res?.message || 'Reconnect request failed.');
    }
  };

  const handleSendTestOtp = async (e) => {
    e.preventDefault();
    setTestResult(null);
    const cleaned = String(testPhone || '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(cleaned)) {
      setTestResult({ ok: false, message: 'Enter a valid 10-digit Indian mobile number (starts with 6-9).' });
      return;
    }
    setActionBusy('test');
    const res = await postData('auth/send-whatsapp-otp', { phone: cleaned, purpose: testPurpose });
    setActionBusy('');
    setTestResult({
      ok: Boolean(res?.status),
      message: res?.message || (res?.status ? 'Test OTP dispatched.' : 'Failed to send test OTP.'),
    });
    loadStatus({ silent: true });
  };

  const online = Boolean(statusData?.service_online);
  const connected = Boolean(statusData?.is_connected);
  const otpStats = statusData?.otp_stats || { total_24h: 0, verified_24h: 0, recent_otps: [] };
  const diagnostics = statusData?.diagnostics || {};
  const lastTrace = diagnostics.lastSendTrace;
  const prevDisconnect = diagnostics.previousDisconnect;
  const logs = Array.isArray(diagnostics.baileysLogs) ? diagnostics.baileysLogs.slice(-8).reverse() : [];

  return (
    <Box sx={{ display: 'grid', gap: 2.5 }}>
      <Paper
        elevation={0}
        sx={{
          p: { xs: 2, md: 3 },
          borderRadius: 4,
          border: '1px solid #e2e8f0',
          background: 'linear-gradient(135deg, #ffffff 0%, #f0fdf4 100%)',
        }}
      >
        <Stack
          direction={{ xs: 'column', md: 'row' }}
          justifyContent="space-between"
          alignItems={{ xs: 'flex-start', md: 'center' }}
          gap={2}
        >
          <Box>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5, flexWrap: 'wrap' }}>
              <Typography variant="h5" sx={{ fontWeight: 900, color: '#0f172a' }}>
                WhatsApp OTP Gateway
              </Typography>
              <Chip
                size="small"
                label={!online ? 'Sleeping / Offline' : connected ? 'Connected' : 'Waiting QR Scan'}
                color={!online ? 'error' : connected ? 'success' : 'warning'}
                sx={{ fontWeight: 800 }}
              />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              Wake the WhatsApp server if asleep, link via QR inside Admin Panel, and monitor live OTP delivery logs.
            </Typography>
          </Box>

          <Stack direction="row" flexWrap="wrap" gap={1}>
            <Button
              variant="contained"
              color="success"
              startIcon={<PowerSettingsNewRoundedIcon />}
              disabled={Boolean(actionBusy)}
              onClick={handleWake}
            >
              {actionBusy === 'wake' ? 'Waking Server...' : 'Wake Up Server'}
            </Button>
            <Button
              variant="outlined"
              startIcon={<RefreshRoundedIcon />}
              disabled={busy || Boolean(actionBusy)}
              onClick={() => loadStatus()}
            >
              Refresh
            </Button>
            <Button
              variant="outlined"
              startIcon={<RestartAltRoundedIcon />}
              disabled={!online || Boolean(actionBusy)}
              onClick={() => handleReconnect(false)}
            >
              {actionBusy === 'reconnect' ? 'Reconnecting...' : 'Reconnect'}
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<LinkOffRoundedIcon />}
              disabled={!online || Boolean(actionBusy)}
              onClick={() => setResetDialogOpen(true)}
            >
              Reset & New QR
            </Button>
          </Stack>
        </Stack>
        {(busy || actionBusy) && <LinearProgress sx={{ mt: 2, borderRadius: 2 }} />}
      </Paper>

      {banner && (
        <Alert severity="success" onClose={() => setBanner('')}>
          {banner}
        </Alert>
      )}
      {error && (
        <Alert severity="warning" onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      <Stats
        items={[
          ['Server State', !online ? 'Offline / Asleep' : connected ? 'Online & Linked' : 'Awake (Needs QR)'],
          ['Linked WhatsApp', statusData?.user_jid ? String(statusData.user_jid).split(':')[0] : 'Not Linked'],
          ['Auth Store / Memory', `${String(statusData?.auth_store_type || 'postgres').toUpperCase()} · ${statusData?.memory_mb ?? '—'} MB`],
          ['OTPs (Last 24h)', `${otpStats.verified_24h ?? 0} verified / ${otpStats.total_24h ?? 0} sent`],
        ]}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2.5 }}>
        {/* Left: QR Code / Linked Session Card */}
        <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
            <QrCode2RoundedIcon color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              Session & QR Linking
            </Typography>
          </Stack>

          {connected ? (
            <Box sx={{ p: 2.5, borderRadius: 3, bgcolor: '#ecfdf5', border: '1px solid #a7f3d0' }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 800, color: '#065f46', mb: 0.5 }}>
                WhatsApp Engine Connected
              </Typography>
              <Typography variant="body2" sx={{ color: '#047857', mb: 1.5 }}>
                OTP delivery is active. Your credentials are persisted in PostgreSQL so restarts reconnect automatically without rescanning.
              </Typography>
              <Stack spacing={0.5} sx={{ fontSize: 13, color: '#064e3b', fontFamily: 'monospace' }}>
                <div>JID: {statusData?.user_jid || '—'}</div>
                <div>WA Version: {Array.isArray(statusData?.wa_version) ? statusData.wa_version.join('.') : statusData?.wa_version || 'bundled'}</div>
                <div>Node: {statusData?.node_version || '—'}</div>
              </Stack>
            </Box>
          ) : statusData?.qr_data_url ? (
            <Box sx={{ textAlign: 'center', p: 2, borderRadius: 3, bgcolor: '#022c22', color: '#fff' }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 0.5 }}>
                Scan QR Code in WhatsApp
              </Typography>
              <Typography variant="caption" sx={{ color: '#cbd5e1', display: 'block', mb: 2 }}>
                WhatsApp → Settings / Menu (⋮) → Linked Devices → Link a Device (auto-refreshes every 5s)
              </Typography>
              <Box
                component="img"
                src={statusData.qr_data_url}
                alt="WhatsApp Link QR Code"
                sx={{ width: 240, height: 240, bgcolor: '#fff', p: 1.5, borderRadius: 3 }}
              />
            </Box>
          ) : (
            <Box sx={{ p: 2.5, borderRadius: 3, bgcolor: '#f8fafc', border: '1px dashed #cbd5e1' }}>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                {online
                  ? 'Socket is initializing or reconnecting. Click "Refresh" in a few seconds, or click "Reset & New QR" to link a fresh device.'
                  : 'WhatsApp microservice is currently sleeping or offline. Click "Wake Up Server" above to boot it cleanly.'}
              </Typography>
              <Button variant="contained" onClick={handleWake} disabled={Boolean(actionBusy)}>
                Wake Up WhatsApp Server
              </Button>
            </Box>
          )}
        </Paper>

        {/* Right: Send Test OTP & Diagnostics */}
        <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: '1px solid #e2e8f0' }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
            <SendRoundedIcon color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 800 }}>
              Test OTP Delivery & Health Trace
            </Typography>
          </Stack>

          <Box component="form" onSubmit={handleSendTestOtp} sx={{ display: 'flex', flexWrap: 'wrap', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.2, mb: 2 }}>
            <TextField
              size="small"
              label="10-digit WhatsApp Number"
              placeholder="e.g. 9084442791"
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              sx={{ flex: '1 1 180px' }}
            />
            <TextField
              select
              size="small"
              label="Purpose"
              value={testPurpose}
              onChange={(e) => setTestPurpose(e.target.value)}
              sx={{ minWidth: 115, flex: '0 0 auto' }}
            >
              <MenuItem value="signup">Signup</MenuItem>
              <MenuItem value="reset">Reset</MenuItem>
              <MenuItem value="login">Login</MenuItem>
            </TextField>
            <Button
              type="submit"
              variant="contained"
              disabled={!online || !connected || Boolean(actionBusy)}
              sx={{ whiteSpace: 'nowrap', flexShrink: 0, px: 2.5 }}
            >
              {actionBusy === 'test' ? 'Sending...' : 'Send Test OTP'}
            </Button>
          </Box>

          {testResult && (
            <Alert severity={testResult.ok ? 'success' : 'error'} sx={{ mb: 2 }}>
              {testResult.message}
            </Alert>
          )}

          <Divider sx={{ my: 1.5 }} />
          <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1 }}>
            Live Socket Diagnostics
          </Typography>
          <Stack spacing={0.75} sx={{ fontSize: 13, color: '#334155' }}>
            <div>
              <strong>Last Send:</strong>{' '}
              {lastTrace
                ? `${lastTrace.step} → ${lastTrace.targetJid || lastTrace.cleaned || '—'} (${formatTime(lastTrace.at)})`
                : 'No sends recorded since boot'}
            </div>
            <div>
              <strong>Previous Disconnect:</strong>{' '}
              {prevDisconnect
                ? `Code ${prevDisconnect.code ?? '—'}: ${prevDisconnect.error || 'Unknown'} (${formatTime(prevDisconnect.at)})`
                : 'None since boot'}
            </div>
            {diagnostics.lastFatalError && (
              <Alert severity="error" sx={{ py: 0.5 }}>
                {diagnostics.lastFatalError.type}: {diagnostics.lastFatalError.message}
              </Alert>
            )}
          </Stack>
        </Paper>
      </Box>

      {/* Masked Recent OTP Activity */}
      <Paper elevation={0} sx={{ borderRadius: 4, border: '1px solid #e2e8f0', overflow: 'hidden' }}>
        <Box sx={{ p: 2, borderBottom: '1px solid #f1f5f9' }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            Recent OTP Activity (Masked Privacy Log)
          </Typography>
        </Box>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Mobile (Masked)</TableCell>
                <TableCell>Requested At</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Attempts</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {otpStats.recent_otps?.length ? (
                otpStats.recent_otps.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell sx={{ fontFamily: 'monospace', fontWeight: 700 }}>{row.phone_masked}</TableCell>
                    <TableCell>{formatTime(row.created_at)}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={row.is_consumed ? 'Verified / Used' : row.is_expired ? 'Expired' : 'Active'}
                        color={row.is_consumed ? 'success' : row.is_expired ? 'default' : 'primary'}
                        variant="outlined"
                      />
                    </TableCell>
                    <TableCell>{row.attempts}</TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={4} align="center" sx={{ py: 3, color: '#64748b' }}>
                    No recent WhatsApp OTP records found.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      {logs.length > 0 && (
        <Paper elevation={0} sx={{ p: 2, borderRadius: 4, border: '1px solid #e2e8f0', bgcolor: '#0f172a', color: '#e2e8f0' }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 800, mb: 1, color: '#34d399' }}>
            Recent Engine Events
          </Typography>
          <Stack spacing={0.5} sx={{ fontFamily: 'monospace', fontSize: 12, maxHeight: 220, overflowY: 'auto' }}>
            {logs.map((entry, idx) => (
              <Box key={`${entry.at}-${idx}`} sx={{ wordBreak: 'break-word', color: entry.level === 'error' ? '#fca5a5' : '#cbd5e1' }}>
                [{formatTime(entry.at)}] [{entry.level}] {entry.text}
              </Box>
            ))}
          </Stack>
        </Paper>
      )}

      <Dialog open={resetDialogOpen} onClose={() => setResetDialogOpen(false)}>
        <DialogTitle sx={{ fontWeight: 800 }}>Unlink & Generate New QR?</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            This will disconnect the active WhatsApp session and clear the saved PostgreSQL credentials. Users will not receive OTPs until you scan the new QR code right here.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResetDialogOpen(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => handleReconnect(true)}>
            Reset Session & Show QR
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
