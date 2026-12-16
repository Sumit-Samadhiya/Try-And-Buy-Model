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
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { getData, postData } from '../../services/FetchDjangoApiServices';
import DoordrapeLoader from '../../userinterface/components/DoordrapeLoader';

const RANGE_OPTIONS = [
  ['today', 'Today'],
  ['7d', 'Last 7 Days'],
  ['30d', 'Last 30 Days'],
  ['all', 'All Time'],
];

const formatDate = (isoStr) => {
  if (!isoStr) return '—';
  try {
    return new Date(isoStr).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return isoStr;
  }
};

export default function AdminAnalyticsTracking() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [banner, setBanner] = useState('');
  const [error, setError] = useState('');
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [filters, setFilters] = useState({
    range: '7d',
    scope: 'customer',
    from: '',
    to: '',
    event_type: '',
    q: '',
  });
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  const loadAnalytics = useCallback(async () => {
    setBusy(true);
    setError('');
    const params = new URLSearchParams();
    if (filters.range && !filters.from && !filters.to) params.set('range', filters.range);
    if (filters.scope) params.set('scope', filters.scope);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    if (filters.event_type) params.set('event_type', filters.event_type);
    if (filters.q) params.set('q', filters.q.trim());

    const query = params.toString() ? `?${params.toString()}` : '';
    const res = await getData(`admin_analytics_dashboard${query}`);
    setBusy(false);

    if (res?.status && res.data) {
      setData(res.data);
      setPage(0);
    } else {
      setError(res?.message || 'Unable to load analytics data.');
    }
  }, [filters]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleCleanup = async (mode, days = 7) => {
    setCleanupOpen(false);
    setCleaning(true);
    setBanner('');
    setError('');
    const payload = mode === 'older_than_days' ? { mode, days } : { mode };
    const res = await postData('admin_analytics_cleanup', payload);
    setCleaning(false);
    if (res?.status) {
      setBanner(res.message || 'Old analytics data removed cleanly.');
      loadAnalytics();
    } else {
      setError(res?.message || 'Unable to clean old analytics data.');
    }
  };

  const recentEvents = data?.recent_events || [];
  const pagedEvents = recentEvents.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);
  const funnel = data?.funnel || [];
  const funnelMax = funnel.length ? Math.max(...funnel.map((f) => f.count), 1) : 1;
  const maxPageViews = data?.top_pages?.length ? Math.max(...data.top_pages.map((p) => p.views), 1) : 1;
  const totalDeviceViews = data?.device_split?.reduce((acc, item) => acc + item.count, 0) || 1;

  const statCards = [
    {
      title: 'Visitors',
      value: data?.unique_sessions ?? 0,
      hint: `${data?.unique_users ?? 0} signed-in mobile accounts`,
      icon: <PeopleAltOutlinedIcon sx={{ color: '#8b5cf6', fontSize: 26 }} />,
      border: '#8b5cf6',
    },
    {
      title: 'Page Views',
      value: data?.page_views ?? 0,
      hint: filters.scope === 'customer' ? 'Customer storefront visits only' : 'All portals combined',
      icon: <VisibilityOutlinedIcon sx={{ color: '#10b981', fontSize: 26 }} />,
      border: '#10b981',
    },
    {
      title: 'Try Bag Adds',
      value: data?.bag_adds ?? 0,
      hint: `${data?.user_events ?? 0} total shopping actions`,
      icon: <ShoppingBagOutlinedIcon sx={{ color: '#3b82f6', fontSize: 26 }} />,
      border: '#3b82f6',
    },
    {
      title: 'Orders Placed',
      value: data?.orders_tracked ?? 0,
      hint: `${data?.conversion_rate ?? 0}% visitor conversion`,
      icon: <CheckCircleOutlineIcon sx={{ color: '#059669', fontSize: 26 }} />,
      border: '#059669',
    },
  ];

  return (
    <Stack spacing={2.5}>
      {/* Header */}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        justifyContent="space-between"
        alignItems={{ xs: 'flex-start', sm: 'center' }}
        gap={1.5}
      >
        <Box>
          <Typography variant="h5" fontWeight={900} color="#0f172a">
            Visitor Insights &amp; Tracking
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.3 }}>
            Simple view of real shoppers, shopping steps, popular items, and one-click old data cleanup.
          </Typography>
        </Box>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          <Button
            variant="outlined"
            color="warning"
            startIcon={<DeleteSweepOutlinedIcon />}
            disabled={cleaning || busy}
            onClick={() => setCleanupOpen(true)}
            sx={{ whiteSpace: 'nowrap' }}
          >
            Clean Old Data
          </Button>
          <Button
            variant="contained"
            startIcon={<RefreshIcon />}
            disabled={busy || cleaning}
            onClick={loadAnalytics}
            sx={{ bgcolor: '#064e3b', '&:hover': { bgcolor: '#047857' }, whiteSpace: 'nowrap' }}
          >
            Refresh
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

      {/* Simple Time + Scope Pills & Compact Search */}
      <Paper elevation={0} sx={{ p: 2, borderRadius: 3.5, border: '1px solid #e2e8f0', bgcolor: '#ffffff' }}>
        <Stack spacing={1.8}>
          <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={1.5}>
            <Stack direction="row" flexWrap="wrap" gap={0.8} alignItems="center">
              {RANGE_OPTIONS.map(([val, label]) => {
                const active = !filters.from && !filters.to && filters.range === val;
                return (
                  <Chip
                    key={val}
                    label={label}
                    clickable
                    color={active ? 'primary' : 'default'}
                    variant={active ? 'filled' : 'outlined'}
                    onClick={() => setFilters((prev) => ({ ...prev, range: val, from: '', to: '' }))}
                    sx={{ fontWeight: 700 }}
                  />
                );
              })}
            </Stack>

            <Stack direction="row" flexWrap="wrap" gap={0.8} alignItems="center">
              <Chip
                label="Customers Only"
                clickable
                color={filters.scope === 'customer' ? 'success' : 'default'}
                variant={filters.scope === 'customer' ? 'filled' : 'outlined'}
                onClick={() => setFilters((prev) => ({ ...prev, scope: 'customer' }))}
                sx={{ fontWeight: 700 }}
              />
              <Chip
                label="All Portals"
                clickable
                color={filters.scope === 'all' ? 'success' : 'default'}
                variant={filters.scope === 'all' ? 'filled' : 'outlined'}
                onClick={() => setFilters((prev) => ({ ...prev, scope: 'all' }))}
                sx={{ fontWeight: 700 }}
              />
              {data?.total_db_records !== undefined && (
                <Typography variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>
                  DB: {data.total_db_records} rows ({data.admin_noise_records || 0} internal)
                </Typography>
              )}
            </Stack>
          </Stack>

          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
            <TextField
              size="small"
              label="Search page, action, or mobile"
              value={filters.q}
              onChange={(e) => setFilters((prev) => ({ ...prev, q: e.target.value }))}
              sx={{ flex: 1 }}
            />
            <TextField
              select
              size="small"
              label="Activity Type"
              value={filters.event_type}
              onChange={(e) => setFilters((prev) => ({ ...prev, event_type: e.target.value }))}
              sx={{ minWidth: 160 }}
            >
              <MenuItem value="">All Activity</MenuItem>
              <MenuItem value="PAGE_VIEW">Page Visits</MenuItem>
              <MenuItem value="USER_EVENT">Shopping Actions</MenuItem>
            </TextField>
            <TextField
              type="date"
              size="small"
              label="From"
              InputLabelProps={{ shrink: true }}
              value={filters.from}
              onChange={(e) => setFilters((prev) => ({ ...prev, from: e.target.value }))}
            />
            <TextField
              type="date"
              size="small"
              label="To"
              InputLabelProps={{ shrink: true }}
              value={filters.to}
              onChange={(e) => setFilters((prev) => ({ ...prev, to: e.target.value }))}
            />
            {(filters.q || filters.event_type || filters.from || filters.to) && (
              <Button
                variant="text"
                size="small"
                onClick={() => setFilters({ range: '7d', scope: 'customer', from: '', to: '', event_type: '', q: '' })}
              >
                Reset
              </Button>
            )}
          </Stack>
        </Stack>
      </Paper>

      {busy && !data && <DoordrapeLoader variant="admin" text="Loading visitor insights…" size="medium" />}
      {(busy || cleaning) && data && <LinearProgress sx={{ borderRadius: 2 }} />}

      {data && (
        <>
          {/* 4 Simple Stat Cards */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', lg: 'repeat(4, 1fr)' }, gap: 2 }}>
            {statCards.map((card) => (
              <Paper
                key={card.title}
                elevation={0}
                sx={{
                  p: 2.2,
                  borderRadius: 3.5,
                  bgcolor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderTop: `4px solid ${card.border}`,
                }}
              >
                <Stack direction="row" justifyContent="space-between" alignItems="center">
                  <Typography variant="caption" sx={{ color: '#64748b', fontWeight: 800, textTransform: 'uppercase' }}>
                    {card.title}
                  </Typography>
                  {card.icon}
                </Stack>
                <Typography variant="h4" sx={{ fontWeight: 900, my: 0.75, color: '#0f172a' }}>
                  {Number(card.value).toLocaleString()}
                </Typography>
                <Typography variant="caption" sx={{ color: '#64748b', fontWeight: 600 }}>
                  {card.hint}
                </Typography>
              </Paper>
            ))}
          </Box>

          {/* Shopping Journey Funnel + Device & Traffic Sources */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.2fr 0.8fr' }, gap: 2.5 }}>
            <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3.5, border: '1px solid #e2e8f0', bgcolor: '#ffffff' }}>
              <Typography variant="h6" fontWeight={800} color="#0f172a" mb={0.4}>
                Shopping Journey (Funnel)
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
                How many sessions move from browsing to placing a Try-Before-You-Buy order.
              </Typography>
              <Stack spacing={1.6}>
                {funnel.map((step, index) => {
                  const pct = Math.round((step.count / funnelMax) * 100);
                  return (
                    <Box key={step.stage}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={0.4}>
                        <Typography variant="body2" fontWeight={700} color="#1e293b">
                          {index + 1}. {step.stage}
                        </Typography>
                        <Typography variant="body2" fontWeight={800} color="#065f46">
                          {step.count} ({pct}%)
                        </Typography>
                      </Stack>
                      <LinearProgress
                        variant="determinate"
                        value={Math.max(pct, step.count > 0 ? 4 : 0)}
                        sx={{
                          height: 8,
                          borderRadius: 4,
                          bgcolor: '#f1f5f9',
                          '& .MuiLinearProgress-bar': { bgcolor: index === funnel.length - 1 ? '#059669' : '#0ea5e9' },
                        }}
                      />
                    </Box>
                  );
                })}
              </Stack>
            </Paper>

            <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3.5, border: '1px solid #e2e8f0', bgcolor: '#ffffff' }}>
              <Typography variant="h6" fontWeight={800} color="#0f172a" mb={1.5}>
                Devices &amp; Traffic Sources
              </Typography>

              <Typography variant="caption" fontWeight={800} color="#64748b" sx={{ textTransform: 'uppercase' }}>
                Devices Used
              </Typography>
              <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 0.8, mb: 2.2 }}>
                {data.device_split?.length ? (
                  data.device_split.map((d) => {
                    const share = Math.round((d.count / totalDeviceViews) * 100);
                    return (
                      <Chip
                        key={d.device}
                        label={`${d.device}: ${share}% (${d.count})`}
                        sx={{ fontWeight: 700, bgcolor: '#f0fdf4', color: '#065f46', border: '1px solid #bbf7d0' }}
                      />
                    );
                  })
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No device data in this range.
                  </Typography>
                )}
              </Stack>

              <Typography variant="caption" fontWeight={800} color="#64748b" sx={{ textTransform: 'uppercase' }}>
                Where Visitors Came From
              </Typography>
              <Stack spacing={1} sx={{ mt: 0.8 }}>
                {data.traffic_sources?.length ? (
                  data.traffic_sources.map((src) => (
                    <Stack key={src.source} direction="row" justifyContent="space-between" alignItems="center">
                      <Typography variant="body2" fontWeight={600} color="#1e293b">
                        {src.source}
                      </Typography>
                      <Chip size="small" label={`${src.visits} views`} />
                    </Stack>
                  ))
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    No traffic source data yet.
                  </Typography>
                )}
              </Stack>
            </Paper>
          </Box>

          {/* Popular Pages + Top Products & Searches */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2.5 }}>
            <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3.5, border: '1px solid #e2e8f0', bgcolor: '#ffffff' }}>
              <Typography variant="h6" fontWeight={800} color="#0f172a" mb={1.8}>
                Most Visited Pages
              </Typography>
              {data.top_pages?.length ? (
                <Stack spacing={1.5}>
                  {data.top_pages.slice(0, 6).map((item) => (
                    <Box key={item.page_path}>
                      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={0.4} gap={1}>
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={700} color="#0f172a" noWrap>
                            {item.page_label || item.page_path}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                            {item.page_path}
                          </Typography>
                        </Box>
                        <Chip
                          label={`${item.views} visits`}
                          size="small"
                          sx={{ bgcolor: 'rgba(16, 185, 129, 0.12)', color: '#065f46', fontWeight: 700, flexShrink: 0 }}
                        />
                      </Stack>
                      <LinearProgress
                        variant="determinate"
                        value={(item.views / maxPageViews) * 100}
                        sx={{
                          height: 6,
                          borderRadius: 4,
                          bgcolor: '#f1f5f9',
                          '& .MuiLinearProgress-bar': { bgcolor: '#10b981' },
                        }}
                      />
                    </Box>
                  ))}
                </Stack>
              ) : (
                <Typography color="text.secondary">No page visits found in this range.</Typography>
              )}
            </Paper>

            <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3.5, border: '1px solid #e2e8f0', bgcolor: '#ffffff' }}>
              <Typography variant="h6" fontWeight={800} color="#0f172a" mb={1.8}>
                Top Products &amp; Searches
              </Typography>
              {data.top_products?.length ? (
                <Stack spacing={1} sx={{ mb: 2 }}>
                  {data.top_products.slice(0, 5).map((prod) => (
                    <Paper
                      key={prod.name}
                      variant="outlined"
                      sx={{ p: 1.2, borderRadius: 2.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, bgcolor: '#f8fafc' }}
                    >
                      <Typography variant="body2" fontWeight={700} noWrap>
                        {prod.name}
                      </Typography>
                      <Typography variant="caption" fontWeight={700} color="#065f46" sx={{ whiteSpace: 'nowrap' }}>
                        {prod.views} views · {prod.bag_adds} bag adds
                      </Typography>
                    </Paper>
                  ))}
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  No product interactions recorded in this range yet.
                </Typography>
              )}

              {data.top_searches?.length > 0 && (
                <>
                  <Typography variant="caption" fontWeight={800} color="#64748b" sx={{ textTransform: 'uppercase' }}>
                    Customer Searches
                  </Typography>
                  <Stack direction="row" flexWrap="wrap" gap={0.8} sx={{ mt: 0.8 }}>
                    {data.top_searches.map((term) => (
                      <Chip key={term.query} size="small" label={`"${term.query}" (${term.count})`} />
                    ))}
                  </Stack>
                </>
              )}
            </Paper>
          </Box>

          {/* Simple Activity Log */}
          <Paper elevation={0} sx={{ borderRadius: 3.5, border: '1px solid #e2e8f0', overflow: 'hidden', bgcolor: '#ffffff' }}>
            <Box sx={{ p: 2.2, borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
              <Box>
                <Typography variant="h6" fontWeight={800} color="#0f172a">
                  Recent Customer Activity
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Latest actions in plain language
                </Typography>
              </Box>
              <Chip label={`Showing ${recentEvents.length} latest`} size="small" />
            </Box>
            <TableContainer sx={{ maxHeight: 460 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 800 }}>Time</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Action</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Details</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Device</TableCell>
                    <TableCell sx={{ fontWeight: 800 }}>Customer</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {pagedEvents.length > 0 ? (
                    pagedEvents.map((row) => (
                      <TableRow key={row.id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                          {formatDate(row.created_at)}
                        </TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            label={row.event_label || row.event_name}
                            sx={{
                              fontSize: '0.72rem',
                              fontWeight: 700,
                              bgcolor: row.event_type === 'PAGE_VIEW' ? 'rgba(59, 130, 246, 0.1)' : 'rgba(16, 185, 129, 0.12)',
                              color: row.event_type === 'PAGE_VIEW' ? '#1d4ed8' : '#047857',
                            }}
                          />
                        </TableCell>
                        <TableCell sx={{ maxWidth: 280 }}>
                          <Typography variant="body2" fontWeight={600} color="#0f172a" noWrap>
                            {row.summary || row.page_label || row.page_path || '—'}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                            {row.page_path || '—'}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip size="small" variant="outlined" label={row.device_type || 'Unknown'} />
                        </TableCell>
                        <TableCell sx={{ fontSize: '0.82rem' }}>
                          {row.user_mobile ? <b>{row.user_mobile}</b> : <span style={{ color: '#94a3b8' }}>Guest</span>}
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={5} align="center" sx={{ py: 5, color: '#94a3b8' }}>
                        No visitor activity matches this filter.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              component="div"
              count={recentEvents.length}
              page={page}
              rowsPerPage={rowsPerPage}
              rowsPerPageOptions={[10, 20, 50]}
              onPageChange={(_, newPage) => setPage(newPage)}
              onRowsPerPageChange={(e) => {
                setRowsPerPage(parseInt(e.target.value, 10));
                setPage(0);
              }}
            />
          </Paper>
        </>
      )}

      {/* Simple One-Click Cleanup Dialog */}
      <Dialog open={cleanupOpen} onClose={() => setCleanupOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 800 }}>Clean Old Analytics Data</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Choose which old or test records to remove. Live orders and customer accounts are never touched.
          </Typography>
          <Stack spacing={1.2}>
            <Button variant="outlined" onClick={() => handleCleanup('admin_noise')}>
              Remove Admin &amp; Rider Test Visits ({data?.admin_noise_records ?? 0} rows)
            </Button>
            <Button variant="outlined" onClick={() => handleCleanup('before_today')}>
              Keep Only Today&apos;s Data (Remove Before Today)
            </Button>
            <Button variant="outlined" onClick={() => handleCleanup('older_than_days', 7)}>
              Remove Records Older Than 7 Days
            </Button>
            <Button variant="contained" color="error" onClick={() => handleCleanup('all')}>
              Reset All Analytics History (0 rows)
            </Button>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCleanupOpen(false)}>Cancel</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
