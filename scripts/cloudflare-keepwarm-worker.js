/**
 * Cloudflare Worker: DoorDrape Render Keep-Warm Cron
 * Schedule (UTC): every 12 minutes during UTC hours 2-17 ("*" + "/12 2-17 * * *")
 * Active Window (IST = UTC+5:30): 07:50 AM – 11:00 PM IST (~15.25 hrs/day ≈ 473 hrs/month)
 * Keeps doordrape-backend warm ahead of 8:00 AM IST opening and lets it sleep after 11:00 PM IST
 * so monthly runtime stays well within Render's 750 free hours/month.
 */

const HEALTH_URL = 'https://doordrape-backend.onrender.com/health/';
const BOOTSTRAP_WARM_URL = 'https://doordrape-backend.onrender.com/api/user_home_bootstrap';

const IST_OFFSET_MINUTES = 330; // +05:30
const WINDOW_START_IST_MIN = 7 * 60 + 50; // 07:50 AM IST (pre-warms before 08:00 AM)
const WINDOW_END_IST_MIN = 23 * 60;       // 11:00 PM IST

function getIstContext(now = new Date()) {
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const istMinutes = (utcMinutes + IST_OFFSET_MINUTES) % 1440;
  const hh = String(Math.floor(istMinutes / 60)).padStart(2, '0');
  const mm = String(istMinutes % 60).padStart(2, '0');
  const insideWindow = istMinutes >= WINDOW_START_IST_MIN && istMinutes <= WINDOW_END_IST_MIN;
  return { istTime: `${hh}:${mm} IST`, istMinutes, insideWindow };
}

async function pingBackend(warmBootstrap = false) {
  const startedAt = Date.now();
  const healthResp = await fetch(HEALTH_URL, {
    method: 'GET',
    headers: { 'User-Agent': 'DoorDrape-CF-KeepWarm/1.0' },
    signal: AbortSignal.timeout(45000),
  });
  const healthMs = Date.now() - startedAt;

  let bootstrapStatus = null;
  if (warmBootstrap && healthResp.ok) {
    try {
      const bResp = await fetch(BOOTSTRAP_WARM_URL, {
        method: 'GET',
        headers: { 'User-Agent': 'DoorDrape-CF-KeepWarm/1.0' },
        signal: AbortSignal.timeout(15000),
      });
      bootstrapStatus = bResp.status;
    } catch (_) {
      bootstrapStatus = 'timeout_or_error';
    }
  }

  return {
    healthStatus: healthResp.status,
    healthMs,
    bootstrapStatus,
  };
}

export default {
  async scheduled(event, env, ctx) {
    const { istTime, istMinutes, insideWindow } = getIstContext(new Date(event.scheduledTime || Date.now()));
    if (!insideWindow) {
      console.log(`[keepwarm] Skipping ping outside IST window (${istTime})`);
      return;
    }
    const isMorningWake = istMinutes < 8 * 60 + 20;
    const result = await pingBackend(isMorningWake);
    console.log(`[keepwarm] Pinged Render at ${istTime}: health=${result.healthStatus} (${result.healthMs}ms) bootstrap=${result.bootstrapStatus}`);
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { istTime, insideWindow } = getIstContext(new Date());
    if (url.searchParams.get('ping') === '1') {
      const result = await pingBackend(true);
      return Response.json({ ok: true, istTime, insideWindow, ...result });
    }
    return Response.json({
      service: 'doordrape-render-keepwarm',
      scheduleUtc: '*/12 2-17 * * *',
      windowIst: '07:50-23:00 IST (~15.25h/day)',
      istTime,
      insideWindow,
    });
  },
};
