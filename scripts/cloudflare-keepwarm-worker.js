/**
 * Cloudflare Worker: DoorDrape Render Keep-Warm Cron
 * Schedule (UTC): every 12 minutes during UTC hours 2-17 ("*" + "/12 2-17 * * *")
 * Active Window (IST = UTC+5:30): 07:50 AM – 11:00 PM IST (~15.25 hrs/day ≈ 473 hrs/month)
 * Keeps doordrape-backend warm ahead of 8:00 AM IST opening and lets it sleep after 11:00 PM IST
 * so monthly runtime stays well within Render's 750 free hours/month.
 */

const BACKEND_HEALTH_URL = 'https://doordrape-backend.onrender.com/health/';
const BOOTSTRAP_WARM_URL = 'https://doordrape-backend.onrender.com/api/user_home_bootstrap';
const WHATSAPP_HEALTH_URL = 'https://doordrape-whatsapp.onrender.com/health';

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

async function pingEndpoint(url, timeoutMs = 45000) {
  const startedAt = Date.now();
  try {
    const resp = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': 'DoorDrape-CF-KeepWarm/1.1' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    return {
      status: resp.status,
      ok: resp.ok,
      ms: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      status: 'error',
      ok: false,
      ms: Date.now() - startedAt,
      error: String(err && err.message ? err.message : err),
    };
  }
}

async function pingServices(warmBootstrap = false) {
  const [backend, whatsapp] = await Promise.all([
    pingEndpoint(BACKEND_HEALTH_URL, 45000),
    pingEndpoint(WHATSAPP_HEALTH_URL, 45000),
  ]);

  let bootstrap = null;
  if (warmBootstrap && backend.ok) {
    bootstrap = await pingEndpoint(BOOTSTRAP_WARM_URL, 15000);
  }

  return { backend, whatsapp, bootstrap };
}

export default {
  async scheduled(event, env, ctx) {
    const { istTime, istMinutes, insideWindow } = getIstContext(new Date(event.scheduledTime || Date.now()));
    if (!insideWindow) {
      console.log(`[keepwarm] Skipping ping outside IST window (${istTime})`);
      return;
    }
    const isMorningWake = istMinutes < 8 * 60 + 20;
    const result = await pingServices(isMorningWake);
    console.log(
      `[keepwarm] ${istTime}: backend=${result.backend.status}(${result.backend.ms}ms) ` +
      `whatsapp=${result.whatsapp.status}(${result.whatsapp.ms}ms)`
    );
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { istTime, insideWindow } = getIstContext(new Date());
    if (url.searchParams.get('ping') === '1') {
      const result = await pingServices(true);
      return Response.json({ ok: true, istTime, insideWindow, ...result });
    }
    return Response.json({
      service: 'doordrape-render-keepwarm',
      targets: [BACKEND_HEALTH_URL, WHATSAPP_HEALTH_URL],
      scheduleUtc: '*/12 2-17 * * *',
      windowIst: '07:50-23:00 IST (~15.25h/day)',
      istTime,
      insideWindow,
    });
  },
};
