require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const QRCode = require('qrcode');
const { startWhatsApp, sendWhatsAppOtp, sendWhatsAppMedia, reconnectWhatsApp, shutdownWhatsApp, getStatus } = require('./whatsapp.service');

const app = express();
const PORT = process.env.PORT || 5001;
const API_KEY = (process.env.WHATSAPP_SERVICE_API_KEY || '').trim();
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
);

if (!API_KEY) {
  console.warn(
    IS_PRODUCTION
      ? '[WhatsApp Service] CRITICAL: WHATSAPP_SERVICE_API_KEY is not set in production; protected endpoints will return 503.'
      : '[WhatsApp Service] WARNING: WHATSAPP_SERVICE_API_KEY is not set; local non-production mode allows unauthenticated requests.'
  );
}

function timingSafeMatches(expected, provided) {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(provided), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function requireApiKey(req, res, next) {
  if (!API_KEY) {
    if (IS_PRODUCTION) {
      return res.status(503).json({
        success: false,
        message: 'WhatsApp service API key is not configured.',
      });
    }
    return next();
  }
  const headerKey = req.get('x-api-key');
  const authHeader = req.get('authorization') || '';
  const bearerKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const provided = headerKey || bearerKey;
  if (!timingSafeMatches(API_KEY, provided)) {
    return res.status(401).json({
      success: false,
      message: 'Unauthorized.',
    });
  }
  return next();
}

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || ALLOWED_ORIGINS.has(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
  })
);
app.use(express.json({ limit: '25mb' }));

// Start WhatsApp Baileys engine
startWhatsApp().catch((err) => {
  console.error('[WhatsApp Service] Startup error:', err);
});

async function buildStatusPayload() {
  const status = getStatus();
  let qrDataUrl = null;
  if (status.currentQr && !status.isConnected) {
    try {
      qrDataUrl = await QRCode.toDataURL(status.currentQr, { width: 280, margin: 2 });
    } catch (_) {}
  }
  return {
    status: 'ok',
    ...status,
    qrDataUrl,
    nodeVersion: process.version,
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    diagnostics: globalThis.__waDiagnostics || null,
  };
}

// Protected status endpoint
app.get('/status', requireApiKey, async (req, res) => {
  res.json(await buildStatusPayload());
});

// Protected reconnect / session reset endpoint for Django Admin Panel
app.post('/reconnect', requireApiKey, async (req, res) => {
  try {
    const resetSession = Boolean(req.body?.resetSession);
    await reconnectWhatsApp({ resetSession });
    const payload = await buildStatusPayload();
    return res.json({
      success: true,
      message: resetSession
        ? 'WhatsApp session cleared. Scan the new QR code in Admin Panel to link.'
        : 'WhatsApp socket reconnect initiated.',
      ...payload,
    });
  } catch (err) {
    console.error('[WhatsApp Service] Error in /reconnect:', err.message);
    return res.status(500).json({
      success: false,
      message: `Failed to reconnect WhatsApp service: ${err.message}`,
    });
  }
});

// Minimal public healthcheck for container orchestration
app.get('/health', (req, res) => {
  const status = getStatus();
  res.json({
    status: status.isConnected ? 'connected' : 'waiting_qr',
    connected: Boolean(status.isConnected),
  });
});

// Web-based QR Code Display page for authenticated operators
app.get('/qr', requireApiKey, async (req, res) => {
  const status = getStatus();

  if (status.isConnected) {
    return res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>WhatsApp OTP Service - Connected</title>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #fff; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
            .card { background: #1e293b; padding: 2.5rem; border-radius: 16px; text-align: center; max-width: 420px; box-shadow: 0 10px 30px rgba(0,0,0,0.4); border: 1px solid #334155; }
            .badge { background: #059669; color: #fff; padding: 6px 16px; border-radius: 9999px; font-weight: 700; font-size: 14px; display: inline-block; margin-bottom: 1rem; }
            h2 { margin: 0 0 0.5rem; }
            p { color: #94a3b8; font-size: 14px; margin: 0.5rem 0 1.5rem; }
            .jid { font-family: monospace; background: #0f172a; padding: 8px 14px; border-radius: 8px; color: #34d399; font-size: 13px; }
          </style>
        </head>
        <body>
          <div class="card">
            <span class="badge">Connected</span>
            <h2>WhatsApp Engine Active</h2>
            <p>Your WhatsApp account is linked and ready to send OTP messages.</p>
            <div class="jid">Account: ${status.userJid || 'Linked'}</div>
          </div>
        </body>
      </html>
    `);
  }

  if (!status.currentQr) {
    return res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>WhatsApp OTP Service - Initializing</title>
          <meta http-equiv="refresh" content="3">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #fff; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
            .card { background: #1e293b; padding: 2.5rem; border-radius: 16px; text-align: center; max-width: 420px; box-shadow: 0 10px 30px rgba(0,0,0,0.4); border: 1px solid #334155; }
            .loader { border: 4px solid #334155; border-top: 4px solid #10b981; border-radius: 50%; width: 40px; height: 40px; animation: spin 1s linear infinite; margin: 1.5rem auto; }
            @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
            p { color: #94a3b8; font-size: 14px; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>Initializing Baileys...</h2>
            <div class="loader"></div>
            <p>Connecting to WhatsApp Web socket and generating QR code. This page will refresh automatically.</p>
          </div>
        </body>
      </html>
    `);
  }

  try {
    const qrDataUrl = await QRCode.toDataURL(status.currentQr, { width: 300, margin: 2 });
    res.send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Scan WhatsApp QR Code</title>
          <meta http-equiv="refresh" content="15">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; background: #022c22; color: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
            .card { background: #064e3b; padding: 2rem; border-radius: 20px; text-align: center; max-width: 420px; box-shadow: 0 20px 40px rgba(0,0,0,0.5); border: 1px solid rgba(255,255,255,0.15); }
            h2 { margin: 0 0 0.5rem; font-size: 22px; font-weight: 800; }
            p { color: #cbd5e1; font-size: 14px; margin: 0.5rem 0 1.5rem; line-height: 1.5; }
            .qr-box { background: #ffffff; padding: 16px; border-radius: 16px; display: inline-block; box-shadow: 0 8px 20px rgba(0,0,0,0.3); }
            .qr-box img { display: block; border-radius: 8px; }
            .steps { text-align: left; background: rgba(0,0,0,0.25); padding: 1rem; border-radius: 12px; margin-top: 1.5rem; font-size: 13px; color: #e2e8f0; }
            .steps ol { margin: 0; padding-left: 1.2rem; }
            .steps li { margin-bottom: 0.4rem; }
          </style>
        </head>
        <body>
          <div class="card">
            <h2>Link WhatsApp Number</h2>
            <p>Scan this QR code to activate the zero-cost WhatsApp OTP sender engine.</p>
            <div class="qr-box">
              <img src="${qrDataUrl}" alt="WhatsApp QR Code" width="280" height="280" />
            </div>
            <div class="steps">
              <ol>
                <li>Open WhatsApp on your phone</li>
                <li>Tap <strong>Settings</strong> or <strong>Menu (⋮)</strong> > <strong>Linked Devices</strong></li>
                <li>Tap <strong>Link a Device</strong> and point your camera at this QR code</li>
              </ol>
            </div>
          </div>
        </body>
      </html>
    `);
  } catch (err) {
    res.status(500).send('Error generating QR code image');
  }
});

// Send OTP endpoint (server-to-server only)
app.post('/send-otp', requireApiKey, async (req, res) => {
  const { phone, otp } = req.body;

  if (!phone || !otp) {
    return res.status(400).json({
      success: false,
      message: 'Both "phone" and "otp" are required.',
    });
  }

  try {
    const result = await sendWhatsAppOtp(phone, otp);
    return res.json({
      success: true,
      message: 'WhatsApp OTP message dispatched successfully.',
      data: result,
    });
  } catch (err) {
    console.error('[WhatsApp Service] Error in /send-otp:', err.message);
    const isDisconnected = err.code === 'WHATSAPP_DISCONNECTED';
    const statusCode = err.statusCode || (isDisconnected ? 503 : 500);
    const isBadRequest = statusCode === 400 || /bad-request/i.test(String(err.message || ''));
    const safeMessage = isDisconnected
      ? 'WhatsApp service is temporarily unavailable. Please scan QR or wait for connection.'
      : isBadRequest
      ? (err.statusCode === 400 ? err.message : 'Unable to send WhatsApp OTP to this number. Please check that it is active on WhatsApp.')
      : `Failed to send WhatsApp OTP: ${err.message}`;
    return res.status(statusCode === 500 && isBadRequest ? 400 : statusCode).json({
      success: false,
      message: safeMessage,
      error: err.code || (isBadRequest ? 'WHATSAPP_BAD_REQUEST' : 'SEND_FAILED'),
    });
  }
});

// Send media (Reel MP4 + caption) endpoint for automation / reel_studio (API-key protected)
app.post('/send-media', requireApiKey, async (req, res) => {
  const { phone, caption, mediaBase64, fileName, mimetype } = req.body || {};
  if (!phone || !mediaBase64) {
    return res.status(400).json({
      success: false,
      message: 'Both "phone" and "mediaBase64" are required.',
    });
  }
  try {
    const result = await sendWhatsAppMedia({
      phone,
      caption: String(caption || ''),
      mediaBase64,
      fileName: fileName || 'doordrape-reel.mp4',
      mimetype: mimetype || 'video/mp4',
    });
    return res.json({
      success: true,
      message: 'WhatsApp media dispatched successfully.',
      data: result,
    });
  } catch (err) {
    console.error('[WhatsApp Service] Error in /send-media:', err.message);
    const isDisconnected = err.code === 'WHATSAPP_DISCONNECTED';
    return res.status(err.statusCode || (isDisconnected ? 503 : 500)).json({
      success: false,
      message: err.message,
      error: err.code || 'MEDIA_SEND_FAILED',
    });
  }
});

const server = app.listen(PORT, () => {
  console.log(`\n🚀 [WhatsApp Service] Listening on http://localhost:${PORT}`);
  console.log(`👉 Open http://localhost:${PORT}/qr in your browser to scan the QR code!`);
});

let shuttingDown = false;
async function handleShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[WhatsApp Service] Received ${signal}. Closing socket and server...`);
  const forceExit = setTimeout(() => process.exit(0), 2000);
  forceExit.unref?.();
  try {
    server.close(() => {});
    await shutdownWhatsApp();
  } catch (_) {}
  process.exit(0);
}

process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGINT', () => handleShutdown('SIGINT'));
